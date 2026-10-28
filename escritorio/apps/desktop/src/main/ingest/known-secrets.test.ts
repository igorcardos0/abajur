// SR-065 in the worker: the redact registry is per thread, so the main hands the known secrets to the ingestion
// worker (`setKnownSecrets`), in `init` (survives restarts) and live. Lead correction of O2-BE-03c (finding of .3).
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createKnownSecretsApplier, type KnownSecretSink } from './known-secrets.ts';
import type { IngestedBatch } from './ports.ts';
import { WorkerIngestService } from './service.ts';
import {
  WORKER_ENTRY,
  dayDir,
  removeDir,
  sessionId,
  spoolLine,
  tempDir,
  toolPayload,
  until,
} from './test-support.ts';

/** A value no rule of the catalog recognises: only the known-secret path can mask it. */
const CANARY = 'zq7Kw2mPx9Lr4Tn8Vb3Hc6Jd1Fg5Sa0';

function fakeSink(): KnownSecretSink & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    register: (value, type) => {
      if (value.length < 8) throw new TypeError('short');
      values.set(value, type);
    },
    unregister: (value) => {
      values.delete(value);
    },
  };
}

describe('createKnownSecretsApplier', () => {
  it('keeps the registry equal to the last set and counts a refused value by code only', () => {
    const sink = fakeSink();
    const warnings: string[] = [];
    const applier = createKnownSecretsApplier((c) => warnings.push(c), sink);
    applier.apply([
      { value: 'aaaaaaaaaaaa', type: 'chave_api' },
      { value: 'short', type: 'chave_api' },
    ]);
    expect([...sink.values.keys()]).toEqual(['aaaaaaaaaaaa']);
    expect(warnings).toEqual(['known_secret_rejected']);
    expect(warnings.join()).not.toContain('short');
    applier.apply([{ value: 'bbbbbbbbbbbb', type: 'chave_api' }]);
    expect([...sink.values.keys()]).toEqual(['bbbbbbbbbbbb']);
    applier.apply([]);
    expect(sink.values.size).toBe(0);
    expect(applier.size()).toBe(0);
  });
});

const dirs: string[] = [];
const services: WorkerIngestService[] = [];
afterEach(async () => {
  for (const s of services.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

function leakPayload(session: string, n: number): Record<string, unknown> {
  return { ...toolPayload(session, n), tool_input: { command: `curl -d ${CANARY} x` } };
}

function bytesContain(file: string, needle: string): boolean {
  return fs.existsSync(file) && fs.readFileSync(file).includes(Buffer.from(needle));
}

describe('WorkerIngestService.setKnownSecrets', () => {
  it('masks a known secret set live and keeps it after a worker restart', async () => {
    const dataDir = tempDir('known-secrets-');
    dirs.push(dataDir);
    const databasePath = path.join(dataDir, 'escritorio.db');
    const service = new WorkerIngestService({
      dataDir,
      databasePath,
      mode: 'worker',
      workerPath: WORKER_ENTRY,
      warn: () => undefined,
    });
    services.push(service);
    const batches: IngestedBatch[] = [];
    service.onIngested((b) => batches.push(b));
    await service.start();
    service.setKnownSecrets([{ value: CANARY, type: 'chave_api' }]);

    const file = path.join(dayDir(dataDir), `${sessionId(1)}.jsonl`);
    fs.appendFileSync(file, spoolLine(leakPayload(sessionId(1), 1)));
    await until(() => batches.some((b) => b.events.length > 0), 15_000);

    // Restart of the worker only (watchdog path): the set travels again in `init`.
    const internal = service as unknown as { worker: { terminate(): Promise<number> } | null };
    await internal.worker?.terminate();
    fs.appendFileSync(file, spoolLine(leakPayload(sessionId(1), 2)));
    await until(() => batches.reduce((n, b) => n + b.events.length, 0) >= 2, 30_000);

    const pushed = JSON.stringify(batches);
    expect(pushed).not.toContain(CANARY);
    expect(pushed).toContain('[REDACTED:chave_api]');
    await service.stop();
    services.splice(services.indexOf(service), 1);
    expect(bytesContain(databasePath, CANARY)).toBe(false);
    expect(bytesContain(`${databasePath}-wal`, CANARY)).toBe(false);
  }, 60_000);
});
