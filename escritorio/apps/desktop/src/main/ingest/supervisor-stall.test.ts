// QA-214 (O3-CORR-2.3): "the ingest stayed `stopped` for 45 s under load". The watchdog of the worker service
// judges the worker by the time since the last message it PROCESSED. When the supervisor (the main thread) is stalled
// by CPU starvation or a long synchronous task, the worker's heartbeats wait in the port behind the watchdog timer,
// the worker looks silent for the whole stall, it is killed (`worker_hang`), and three such kills in a minute use the
// restart budget up: `stopped` / `worker_crashed`, for good. A starved machine therefore ends the ingestion of a
// healthy worker.
//
// Evidence in this file: with the forgiveness switched off (`stallMs: Infinity`, the behaviour before the fix) a
// stalled supervisor kills a healthy worker; with it on (the default) the tick forgives the stall, the worker lives,
// and a REAL hang is still caught. Real worker threads; the stall is a real synchronous block of the test's thread.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { WorkerIngestService, type WorkerInternals } from './service.ts';
import { WORKER_ENTRY, removeDir, tempDir, until } from './test-support.ts';

const dirs: string[] = [];
const services: WorkerIngestService[] = [];
afterEach(async () => {
  for (const s of services.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) removeDir(d);
}, 30_000);

function serviceOf(workerPath: string, internals: WorkerInternals) {
  const dir = tempDir('stall');
  dirs.push(dir);
  const dataDir = path.join(dir, 'Escritorio');
  const warnings: string[] = [];
  const infos: string[] = [];
  const service = new WorkerIngestService(
    {
      dataDir,
      databasePath: path.join(dataDir, 'escritorio.db'),
      mode: 'worker',
      workerPath,
      warn: (code) => warnings.push(code),
      info: (line) => infos.push(line),
    },
    { dataAcl: null, ...internals },
  );
  services.push(service);
  return { service, warnings, infos, dir };
}

/** Blocks THIS thread for `ms` from a `setImmediate` callback: the next loop turn runs the timers before the port. */
function stallSupervisor(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(() => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      resolve();
    });
  });
}

/**
 * After `start()` the engine still declares its first idle jobs (aggregate refresh) for a moment, and while a job is
 * declared the hang check is not the one that decides. Waiting until it is idle makes the stall land on a quiet worker.
 */
async function settled(service: WorkerIngestService): Promise<void> {
  await service.start();
  await until(() => service.getState().ingest === 'live', 10_000);
  await new Promise((resolve) => setTimeout(resolve, 1_200));
}

/** A worker that answers `ready` and then never sends anything again, without a declared job: a real hang. */
function writeSilentWorker(dir: string, silentSpawns: number): string {
  const counter = path.join(dir, 'spawns.txt');
  const file = path.join(dir, 'silent-worker.mjs');
  fs.writeFileSync(
    file,
    `
import fs from 'node:fs';
import { workerData } from 'node:worker_threads';
const port = workerData.port;
const counter = ${JSON.stringify(counter)};
const spawn = (fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0) + 1;
fs.writeFileSync(counter, String(spawn));
if (spawn > ${String(silentSpawns)}) {
  await import(${JSON.stringify(pathToFileURL(WORKER_ENTRY).href)});
} else {
  port.on('message', (message) => {
    if (message.t !== 'init') return;
    port.postMessage({ t: 'ready' });
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  });
}
`,
  );
  return file;
}

/** A worker that never answers `init`: it stays alive and silent (a slow start that does not end). */
function writeNeverReadyWorker(dir: string): string {
  const file = path.join(dir, 'never-ready-worker.mjs');
  fs.writeFileSync(
    file,
    `
import { workerData } from 'node:worker_threads';
workerData.port.on('message', () => undefined);
setInterval(() => undefined, 1000);
`,
  );
  return file;
}

describe('a stalled supervisor is not a hung worker (QA-214)', () => {
  it('EVIDENCE: without the forgiveness (the old behaviour) a stall kills a healthy worker', async () => {
    const { service, warnings } = serviceOf(WORKER_ENTRY, {
      hangTimeoutMs: 1_500,
      stallMs: Number.POSITIVE_INFINITY,
    });
    await settled(service);
    await stallSupervisor(3_500);
    await until(() => warnings.includes('worker_hang'), 5_000);
    await until(() => warnings.includes('worker_restarted'), 5_000);
    expect(warnings).not.toContain('supervisor_stalled');
  }, 30_000);

  it('the same stall is forgiven by default: the worker is not killed and keeps answering', async () => {
    const { service, warnings } = serviceOf(WORKER_ENTRY, { hangTimeoutMs: 1_500 });
    await settled(service);
    await stallSupervisor(3_500);
    await until(() => warnings.includes('supervisor_stalled'), 5_000);
    // Long enough for a wrongly judged silence to be acted on.
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(warnings).toEqual(['supervisor_stalled']);
    const projects = await service.queries.listProjects({});
    expect(projects.ok).toBe(true);
  }, 30_000);

  it('three stalls in a minute do not use the restart budget up (no worker_crashed)', async () => {
    const { service, warnings } = serviceOf(WORKER_ENTRY, { hangTimeoutMs: 1_500 });
    await settled(service);
    for (let i = 0; i < 3; i += 1) {
      await stallSupervisor(3_000);
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    expect(warnings.filter((w) => w === 'supervisor_stalled')).toHaveLength(3);
    expect(warnings).not.toContain('worker_hang');
    expect(warnings).not.toContain('worker_restarted');
    expect(warnings).not.toContain('worker_crashed');
    expect(service.getState().ingest).not.toBe('stopped');
  }, 30_000);

  it('a real hang is still caught after the stall is forgiven, and the restarted worker is the real one', async () => {
    const dir = tempDir('stall-fixture');
    dirs.push(dir);
    const { service, warnings } = serviceOf(writeSilentWorker(dir, 1), { hangTimeoutMs: 1_200 });
    const started = service.start();
    await started;
    await until(() => warnings.includes('worker_hang'), 10_000);
    await until(() => warnings.includes('worker_restarted'), 10_000);
    expect(warnings).not.toContain('supervisor_stalled');
    // The second spawn is the real worker: it answers queries.
    const projects = await service.queries.listProjects({});
    expect(projects.ok).toBe(true);
  }, 40_000);

  it('a start that never ends is still killed at the ready deadline, but the stall does not count against it', async () => {
    const dir = tempDir('stall-ready');
    dirs.push(dir);
    const { service, warnings } = serviceOf(writeNeverReadyWorker(dir), {
      readyTimeoutMs: 2_000,
      maxRestartsPerMinute: 0,
    });
    const startedAt = Date.now();
    const started = service.start();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await stallSupervisor(3_000);
    await until(() => warnings.includes('worker_ready_timeout'), 10_000);
    const elapsed = Date.now() - startedAt;
    // 2 s of ready deadline plus the 3 s that were forgiven: well after the stall, not 2 s after the start.
    expect(elapsed).toBeGreaterThanOrEqual(2_000 + 3_000 - 500);
    await started;
    expect(service.getState().lastErrorCode).toBe('worker_crashed');
  }, 40_000);
});

describe('boot timing log (QA-214)', () => {
  it('logs `worker_ready +Nms` once per spawn, without any data', async () => {
    const { service, infos, dir } = serviceOf(WORKER_ENTRY, {});
    const before = Date.now();
    await service.start();
    const elapsed = Date.now() - before;
    expect(infos).toHaveLength(1);
    const match = /^worker_ready \+(\d+)ms$/.exec(infos[0] ?? '');
    expect(match).not.toBeNull();
    expect(Number(match?.[1])).toBeLessThanOrEqual(elapsed + 50);
    expect(infos[0]).not.toContain(dir);
  }, 30_000);

  it('a restarted worker logs its own start time too', async () => {
    const { service, infos, warnings } = serviceOf(WORKER_ENTRY, {});
    await service.start();
    await service.terminateWorker();
    await until(() => infos.length === 2 && warnings.includes('worker_restarted'), 20_000);
    for (const line of infos) expect(line).toMatch(/^worker_ready \+\d+ms$/);
  }, 40_000);

  it('the default sink prints `[ingest] worker_ready +Nms` on the console (stderr)', async () => {
    const info = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const dir = tempDir('stall-default');
      dirs.push(dir);
      const dataDir = path.join(dir, 'Escritorio');
      const service = new WorkerIngestService(
        {
          dataDir,
          databasePath: path.join(dataDir, 'escritorio.db'),
          mode: 'worker',
          workerPath: WORKER_ENTRY,
          warn: () => undefined,
        },
        { dataAcl: null },
      );
      services.push(service);
      await service.start();
      expect(info).toHaveBeenCalledTimes(1);
      expect(String(info.mock.calls[0]?.[0])).toMatch(/^\[ingest\] worker_ready \+\d+ms$/);
    } finally {
      info.mockRestore();
    }
  }, 30_000);
});
