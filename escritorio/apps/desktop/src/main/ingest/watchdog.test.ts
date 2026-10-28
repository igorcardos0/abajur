// SR-047 (decision: 8 s for a batch). Three things are proved here: the invariant between the watchdog of the batch and
// the `busy_timeout` of the database; that the limit applied WITHOUT any override is 8 s; and that a batch ended by the
// watchdog is stored fail-closed (metadata only, SR-061) while the ingestion that follows goes on.
//
// A real hang of the batch cannot be produced with a lock (SQLite gives up after `busy_timeout` = 5 s with a typed
// BUSY, below the limit, which is exactly the point of the 8 s) and the worker has no test hook for a slow batch. So the
// stuck worker is a small fixture written to a temporary folder: for its first spawns it answers `init`, declares a
// `batch` job on the line it was asked to store and then blocks its thread (like a runaway rule); from the next spawn on
// it loads the REAL worker entry. The watchdog, the strike counting, the restart and the fail-closed storage are the
// production ones.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { BUSY_TIMEOUT_MS, openDatabase } from '@escritorio/db';

import {
  BATCH_JOB_LIMIT_MS,
  DB_BUSY_TIMEOUT_MS,
  HANG_TIMEOUT_MS,
  JOB_LIMIT_MS,
  MAX_RESTARTS_PER_MINUTE,
} from './constants.ts';
import { WorkerIngestService, type WorkerInternals } from './service.ts';
import {
  WORKER_ENTRY,
  dayDir,
  dbCounts,
  removeDir,
  sessionId,
  spoolLine,
  tempDir,
  toolPayload,
  until,
} from './test-support.ts';

const dirs: string[] = [];
const services: WorkerIngestService[] = [];
afterEach(async () => {
  for (const s of services.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) removeDir(d);
}, 30_000);

interface Warning {
  readonly code: string;
  readonly at: number;
}

function stuckService(
  dataDir: string,
  workerPath: string,
  internals: WorkerInternals = {},
): { service: WorkerIngestService; warnings: Warning[] } {
  const warnings: Warning[] = [];
  const service = new WorkerIngestService(
    {
      dataDir,
      databasePath: path.join(dataDir, 'escritorio.db'),
      mode: 'worker',
      workerPath,
      warn: (code) => warnings.push({ code, at: Date.now() }),
    },
    internals,
  );
  services.push(service);
  return { service, warnings };
}

interface FixtureOptions {
  /** How many spawns get stuck on the batch; the following ones run the real worker. */
  readonly stuckSpawns: number;
  /** The range (spool file key and byte offsets) the stuck batch declares. */
  readonly range: { readonly key: string; readonly start: number; readonly end: number };
}

/** Writes the fixture worker and returns its path. The spawn counter lives in a file next to it. */
function writeStuckWorker(dir: string, options: FixtureOptions): string {
  const counter = path.join(dir, 'spawns.txt');
  const file = path.join(dir, 'stuck-worker.mjs');
  const source = `
import fs from 'node:fs';
import { workerData } from 'node:worker_threads';

const port = workerData.port;
const counter = ${JSON.stringify(counter)};
const spawn = (fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0) + 1;
fs.writeFileSync(counter, String(spawn));

if (spawn > ${String(options.stuckSpawns)}) {
  await import(${JSON.stringify(pathToFileURL(WORKER_ENTRY).href)});
} else {
  port.on('message', (message) => {
    if (message.t !== 'init') return;
    const strikes = Math.max(0, ...message.quarantine.map((q) => q.strikes));
    port.postMessage({ t: 'ready' });
    port.postMessage({ t: 'warn', code: 'stuck_spawn_' + spawn + '_init_strikes_' + strikes });
    const range = ${JSON.stringify(options.range)};
    port.postMessage({ t: 'busy', job: 'batch', ranges: [{ ...range, strikes }] });
    // The thread stops here, no heartbeat, no idle: only terminate() ends it.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  });
}
`;
  fs.writeFileSync(file, source);
  return file;
}

/**
 * Events stored so far. The file may not exist yet, or exist before the worker ran the migrations ("no such table"):
 * both read as 0 and the caller keeps polling.
 */
const eventsIn = (databasePath: string): number => {
  if (!fs.existsSync(databasePath)) return 0;
  try {
    return dbCounts(databasePath).events;
  } catch {
    return 0;
  }
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe('SR-047: the watchdog of the batch (8 s) and the busy_timeout of the database', () => {
  it('invariant: the batch limit is 8 s and stays above busy_timeout', () => {
    expect(JOB_LIMIT_MS.batch).toBe(8_000);
    expect(BATCH_JOB_LIMIT_MS).toBe(8_000);
    expect(JOB_LIMIT_MS.batch).toBeGreaterThan(DB_BUSY_TIMEOUT_MS);
    // Room for the redact and the transaction on top of a full wait for the lock.
    expect(JOB_LIMIT_MS.batch - DB_BUSY_TIMEOUT_MS).toBeGreaterThanOrEqual(2_000);
    // A silent worker outside a declared job is judged by the hang timeout, never before a batch could finish.
    expect(HANG_TIMEOUT_MS).toBeGreaterThan(JOB_LIMIT_MS.batch);
    expect(MAX_RESTARTS_PER_MINUTE).toBeGreaterThanOrEqual(2);
  });

  it('the mirrored busy_timeout is the one of @escritorio/db and of a real connection', () => {
    expect(DB_BUSY_TIMEOUT_MS).toBe(BUSY_TIMEOUT_MS);
    const dir = tempDir('watchdog-pragma');
    dirs.push(dir);
    const db = openDatabase({ path: path.join(dir, 'escritorio.db') });
    try {
      const effective = db.sqlite.pragma('busy_timeout', { simple: true });
      expect(effective).toBe(BUSY_TIMEOUT_MS);
      expect(JOB_LIMIT_MS.batch).toBeGreaterThan(effective as number);
    } finally {
      db.close();
    }
  });

  it('with no override a batch is ended at 8 s (not before), the lines are strike 1, and the next worker goes on', async () => {
    const dataDir = tempDir('watchdog-default');
    dirs.push(dataDir);
    const day = dayDir(dataDir);
    const session = sessionId(21);
    const file = path.join(day, `${session}.jsonl`);
    const first = spoolLine(toolPayload(session, 0));
    fs.writeFileSync(file, first);
    const worker = writeStuckWorker(dataDir, {
      stuckSpawns: 1,
      range: {
        key: `${path.basename(day)}/${session}.jsonl`,
        start: 0,
        end: Buffer.byteLength(first),
      },
    });
    // No `WorkerInternals` at all: the limits are the production ones.
    const { service, warnings } = stuckService(dataDir, worker);
    await service.start();
    await until(() => warnings.some((w) => w.code.startsWith('stuck_spawn_1')), 15_000);
    const declaredAt = warnings.find((w) => w.code.startsWith('stuck_spawn_1'))?.at ?? 0;

    // Well inside the limit (and past the 2 s of the requirement): the worker is still alive.
    await sleep(Math.max(0, declaredAt + 5_500 - Date.now()));
    expect(warnings.map((w) => w.code)).not.toContain('worker_job_timeout_batch');
    expect(service.getState().ingest).not.toBe('stopped');

    await until(() => warnings.some((w) => w.code === 'worker_job_timeout_batch'), 12_000);
    const killedAt = warnings.find((w) => w.code === 'worker_job_timeout_batch')?.at ?? 0;
    const elapsed = killedAt - declaredAt;
    // `JOB_LIMIT_MS.batch` plus up to one tick (250 ms) of the watchdog, plus scheduling noise.
    expect(elapsed).toBeGreaterThanOrEqual(BATCH_JOB_LIMIT_MS - 100);
    expect(elapsed).toBeLessThan(BATCH_JOB_LIMIT_MS + 2_500);

    // The worker is recreated; the one after the kill is the real one and stores the line it had been stuck on.
    await until(() => eventsIn(path.join(dataDir, 'escritorio.db')) === 1, 30_000);
    expect(warnings.map((w) => w.code)).toContain('worker_restarted');
    expect(service.getState().ingest).not.toBe('stopped');
  }, 60_000);

  it('a batch ended twice by the watchdog is stored fail-closed (metadata only), and the ingestion that follows goes on', async () => {
    const dataDir = tempDir('watchdog-closed');
    dirs.push(dataDir);
    const day = dayDir(dataDir);
    const session = sessionId(22);
    const file = path.join(day, `${session}.jsonl`);
    const databasePath = path.join(dataDir, 'escritorio.db');
    const suspect = spoolLine({
      ...toolPayload(session, 0),
      tool_input: { command: 'conteudo-suspeito-do-lote-travado' },
    });
    fs.writeFileSync(file, suspect + spoolLine(toolPayload(session, 1)));
    const worker = writeStuckWorker(dataDir, {
      stuckSpawns: 2,
      range: {
        key: `${path.basename(day)}/${session}.jsonl`,
        start: 0,
        end: Buffer.byteLength(suspect),
      },
    });
    // Only the duration of the limit is shortened (the 8 s itself is proved above); everything else is production.
    const { service, warnings } = stuckService(dataDir, worker, { jobLimitMs: { batch: 600 } });
    await service.start();

    // Two kills, then the real worker comes up with the suspect lines at strike 2 and the others untouched.
    await until(() => eventsIn(databasePath) === 2, 40_000);
    const codes = warnings.map((w) => w.code);
    expect(codes.filter((c) => c === 'worker_job_timeout_batch')).toHaveLength(2);
    expect(codes).toContain('stuck_spawn_1_init_strikes_0');
    expect(codes).toContain('stuck_spawn_2_init_strikes_1');
    expect(codes).not.toContain('worker_crashed');

    const page = await service.queries.getSessionTimeline({ sessionId: session });
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    const [stuck, normal] = page.data.items;
    expect(stuck?.payload).toMatchObject({ payload_omitted: true, payload_error: 'redact_failed' });
    expect(normal?.payload).toHaveProperty('tool_input');
    // SR-061: nothing of the original content in the stored events or anywhere in the data folder.
    expect(JSON.stringify(page.data.items)).not.toContain('conteudo-suspeito');
    const database = fs.readFileSync(databasePath);
    expect(database.includes('conteudo-suspeito-do-lote-travado')).toBe(false);
    const ingestDir = path.join(dataDir, 'ingest');
    if (fs.existsSync(ingestDir)) {
      for (const name of fs.readdirSync(ingestDir)) {
        expect(fs.readFileSync(path.join(ingestDir, name), 'utf8')).not.toContain(
          'conteudo-suspeito',
        );
      }
    }

    // The ingestion after the failure keeps working: a new event appended later enters.
    fs.appendFileSync(file, spoolLine(toolPayload(session, 2)));
    await until(() => eventsIn(databasePath) === 3, 15_000);
    expect(service.getState().ingest).not.toBe('stopped');
  }, 90_000);
});
