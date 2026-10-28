// QA-240 / QA-230 on the ingestor facades, against real temporary folders and a real SQLite file:
//   - `submitAndConfirm` resolves `true` only once the events are in the database (inline and worker, also across a
//     worker restart), `false` when they were not stored (stopped, back-pressure, a write that keeps failing); an
//     invalid event counts as handled (a retry would not change it);
//   - `setNeedsAttention` / `clearHostedAttention` write the live "needs you" flag (`applied: false` without a row).
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { EVENT_SCHEMA_VERSION, uuidv7 } from '@escritorio/contracts';

import type { EngineTuning } from './engine.ts';
import { InlineIngestService, WorkerIngestService } from './service.ts';
import { WORKER_ENTRY, dbCounts, removeDir, sessionId, tempDir, until } from './test-support.ts';

const dirs: string[] = [];
const services: (InlineIngestService | WorkerIngestService)[] = [];
afterEach(async () => {
  for (const s of services.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

const FAST: Partial<EngineTuning> = {
  scanIntervalMs: 20,
  batchWindowMs: 10,
  idleJobDelayMs: 10,
  retryFirstMs: 20,
  retryMaxMs: 50,
};

function setup(): { dataDir: string; databasePath: string } {
  const dataDir = tempDir('confirm');
  dirs.push(dataDir);
  return { dataDir, databasePath: path.join(dataDir, 'escritorio.db') };
}

function inline(
  env: { dataDir: string; databasePath: string },
  engine: { tuning?: Partial<EngineTuning>; beforeBatch?: () => void } = {},
): InlineIngestService {
  const service = new InlineIngestService(
    { ...env, mode: 'inline', warn: () => undefined },
    {
      engine: {
        tuning: { ...FAST, ...engine.tuning },
        watch: false,
        ...(engine.beforeBatch === undefined ? {} : { beforeBatch: engine.beforeBatch }),
      },
      dataAcl: null,
    },
  );
  services.push(service);
  return service;
}

function worker(env: { dataDir: string; databasePath: string }): WorkerIngestService {
  const service = new WorkerIngestService(
    { ...env, mode: 'worker', workerPath: WORKER_ENTRY, warn: () => undefined },
    { dataAcl: null },
  );
  services.push(service);
  return service;
}

/** A user action of the app (origin `app`): the smallest event every facade accepts. */
function action(session: string): Record<string, unknown> {
  return {
    event_id: uuidv7(),
    schema_version: EVENT_SCHEMA_VERSION,
    source: 'app',
    kind: 'user_action',
    session_id: session,
    project_dir: 'C:\\proj\\confirm',
    ts: new Date().toISOString(),
    redact_version: 'control',
    payload: {},
    action: 'pause',
    outcome: 'applied',
    confirmation: 'none',
  };
}

/** The first event of a hosted session (origin `sdk`): the session becomes `hosted` in the database. */
function sdkStart(session: string): Record<string, unknown> {
  return {
    event_id: uuidv7(),
    schema_version: EVENT_SCHEMA_VERSION,
    source: 'sdk',
    kind: 'session_start',
    session_id: session,
    project_dir: 'C:\\proj\\hosted',
    ts: new Date().toISOString(),
    redact_version: 'sdk',
    payload: { session_id: session },
  };
}

describe('submitAndConfirm (QA-240)', () => {
  it('inline: true once the events are in the database; invalid ones count as handled', async () => {
    const env = setup();
    const service = inline(env);
    await service.start();
    expect(await service.submitAndConfirm([action(sessionId(1)), action(sessionId(1))], 'app')).toBe(
      true,
    );
    // Stored at the moment of the confirmation, not "soon".
    expect(dbCounts(env.databasePath).events).toBe(2);
    expect(await service.submitAndConfirm([{ nonsense: true }], 'app')).toBe(true);
    expect(await service.submitAndConfirm([], 'app')).toBe(true);
    expect(dbCounts(env.databasePath).events).toBe(2);
  });

  it('inline: false on back-pressure, for a batch that cannot be written before stop, and after stop', async () => {
    const env = setup();
    let failing = false;
    const service = inline(env, {
      tuning: { submitQueueMax: 1 },
      beforeBatch: () => {
        if (failing) throw new Error('io');
      },
    });
    await service.start();
    // Two events, room for one: the call as a whole was not stored.
    expect(await service.submitAndConfirm([action(sessionId(2)), action(sessionId(2))], 'app')).toBe(
      false,
    );
    await until(() => dbCounts(env.databasePath).events === 1);
    failing = true;
    const pending = service.submitAndConfirm([action(sessionId(2))], 'app');
    await service.stop();
    services.splice(services.indexOf(service), 1);
    expect(await pending).toBe(false);
    expect(await service.submitAndConfirm([action(sessionId(2))], 'app')).toBe(false);
  });

  it('worker: true once stored, also when the worker is killed in the middle (resent); false after stop', async () => {
    const env = setup();
    const service = worker(env);
    await service.start();
    expect(await service.submitAndConfirm([action(sessionId(3))], 'app')).toBe(true);
    expect(dbCounts(env.databasePath).events).toBe(1);
    // RNF-03: a crash of the worker does not lose a confirmation; the unacked chunk is sent again to the new worker.
    const across = service.submitAndConfirm([action(sessionId(3)), action(sessionId(3))], 'app');
    await service.terminateWorker();
    expect(await across).toBe(true);
    expect(dbCounts(env.databasePath).events).toBe(3);
    await service.stop();
    services.splice(services.indexOf(service), 1);
    expect(await service.submitAndConfirm([action(sessionId(3))], 'app')).toBe(false);
  }, 60_000);
});

describe('needs attention writes (QA-230)', () => {
  for (const mode of ['inline', 'worker'] as const) {
    it(`${mode}: applied only with a row; clearHostedAttention clears hosted sessions only`, async () => {
      const env = setup();
      const service = mode === 'inline' ? inline(env) : worker(env);
      await service.start();
      const hosted = sessionId(10);
      const external = sessionId(11);
      // No row yet: nothing written, the caller retries once the session is ingested.
      expect(await service.setNeedsAttention({ sessionId: hosted, needsAttention: true })).toEqual(
        { ok: true, data: { applied: false } },
      );
      expect(await service.submitAndConfirm([sdkStart(hosted)], 'sdk')).toBe(true);
      expect(await service.submitAndConfirm([action(external)], 'app')).toBe(true);
      expect(await service.setNeedsAttention({ sessionId: hosted, needsAttention: true })).toEqual(
        { ok: true, data: { applied: true } },
      );
      expect(
        await service.setNeedsAttention({ sessionId: external, needsAttention: true }),
      ).toEqual({ ok: true, data: { applied: true } });
      const read = async (id: string) => {
        const r = await service.queries.getSession({ sessionId: id });
        return r.ok ? r.data.needsAttention : null;
      };
      expect(await read(hosted)).toBe(true);
      // At start no hosted session is alive: only the hosted flag goes.
      expect(await service.clearHostedAttention()).toEqual({ ok: true, data: { cleared: 1 } });
      expect(await read(hosted)).toBe(false);
      expect(await read(external)).toBe(true);
      expect(await service.setNeedsAttention({ sessionId: 'x', needsAttention: true })).toMatchObject(
        { ok: false, error: { code: 'VALIDATION_FAILED' } },
      );
    }, 60_000);
  }
});
