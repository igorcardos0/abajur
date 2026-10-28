// The production path: engine in a worker_thread (the .ts entry, types stripped by Node 24), the real native hook,
// the watchdog, RNF-03 (kill in the middle, worker and whole process) and RNF-02 (append -> onIngested latency).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { openDatabase } from '@escritorio/db';

import type { IngestedBatch } from './ports.ts';
import { WorkerIngestService, buildIngestService, type WorkerInternals } from './service.ts';
import {
  pinnedHookExe,
  HOOK_FIXTURES,
  WORKER_ENTRY,
  dayDir,
  dbCounts,
  percentile,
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
});

function workerService(dataDir: string, internals: WorkerInternals = {}) {
  const warnings: string[] = [];
  const service = new WorkerIngestService(
    {
      dataDir,
      databasePath: path.join(dataDir, 'escritorio.db'),
      mode: 'worker',
      workerPath: WORKER_ENTRY,
      warn: (code) => warnings.push(code),
    },
    internals,
  );
  services.push(service);
  return { service, warnings };
}

/** Env of the native hook: only what Windows needs, plus LOCALAPPDATA pointing at the temporary folder. */
function hookEnv(localAppData: string, projectDir: string): NodeJS.ProcessEnv {
  return {
    SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
    LOCALAPPDATA: localAppData,
    CLAUDE_PROJECT_DIR: projectDir,
  };
}

/**
 * 5 sessions append interleaved lines (round robin, a few per tick) until `perSession` each. With `rotate`, the second
 * half of each session goes to `<session>-r2.jsonl`, like the hook after 64 MiB.
 */
async function writeSessions(
  dataDir: string,
  perSession: number,
  rotate: boolean,
  onTick?: (written: number) => Promise<void>,
): Promise<number> {
  const day = dayDir(dataDir);
  let written = 0;
  for (let i = 0; i < perSession; i += 1) {
    for (let s = 1; s <= 5; s += 1) {
      const name =
        rotate && i >= perSession / 2 ? `${sessionId(s)}-r2.jsonl` : `${sessionId(s)}.jsonl`;
      fs.appendFileSync(path.join(day, name), spoolLine(toolPayload(sessionId(s), i)));
      written += 1;
    }
    if (i % 10 === 9) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      await onTick?.(written);
    }
  }
  return written;
}

describe('worker mode', () => {
  it('real escritorio-hook.exe observe -> spool -> worker -> database -> listSessions/getSessionTimeline', async () => {
    expect(fs.existsSync(pinnedHookExe())).toBe(true);
    const local = tempDir('hook');
    dirs.push(local);
    const dataDir = path.join(local, 'Escritorio');
    const projectDir = path.join(local, 'proj');
    fs.mkdirSync(projectDir);
    const { service } = workerService(dataDir);
    await service.start();
    expect(fs.existsSync(path.join(dataDir, 'spool'))).toBe(true);
    const fixtures = fs.readdirSync(HOOK_FIXTURES).filter((f) => f.endsWith('.json'));
    for (const fixture of fixtures) {
      const r = spawnSync(pinnedHookExe(), ['observe'], {
        input: fs.readFileSync(path.join(HOOK_FIXTURES, fixture)),
        env: hookEnv(local, projectDir),
        windowsHide: true,
        timeout: 10_000,
      });
      expect(r.status).toBe(0);
      expect(r.stdout.length).toBe(0);
    }
    await until(
      () => dbCounts(path.join(dataDir, 'escritorio.db')).events === fixtures.length,
      20_000,
    );
    const sessions = await service.queries.listSessions({ limit: 50 });
    expect(sessions.ok).toBe(true);
    if (!sessions.ok) return;
    const main = sessions.data.items.find(
      (s) => s.sessionId === '2420a440-4efe-4f52-ba7b-770525fb8b92',
    );
    expect(main).toBeDefined();
    expect(main?.eventCount).toBeGreaterThan(10);
    const timeline = await service.queries.getSessionTimeline({
      sessionId: '2420a440-4efe-4f52-ba7b-770525fb8b92',
      limit: 200,
    });
    expect(timeline.ok).toBe(true);
    if (!timeline.ok) return;
    expect(timeline.data.items.map((e) => e.kind)).toContain('agent_end');
    const ctx = await service.queries.getSessionContext({
      sessionId: '2420a440-4efe-4f52-ba7b-770525fb8b92',
    });
    expect(ctx).toMatchObject({ ok: true, data: { projectDir } });
  }, 60_000);

  for (const rotate of [false, true]) {
    it(`RNF-03: worker terminate() in the middle and restart, 5 sessions${rotate ? ', with -r2' : ''}: 0 lost, 0 duplicated`, async () => {
      const dataDir = tempDir('rnf03w');
      dirs.push(dataDir);
      const db = path.join(dataDir, 'escritorio.db');
      const { service, warnings } = workerService(dataDir);
      const seen = new Set<string>();
      let repeated = 0;
      service.onIngested((b: IngestedBatch) => {
        for (const e of b.events) {
          if (seen.has(e.event_id)) repeated += 1;
          seen.add(e.event_id);
        }
      });
      await service.start();
      let killed = 0;
      const written = await writeSessions(dataDir, 120, rotate, async (n) => {
        if (killed < 2 && n >= (killed + 1) * 200) {
          killed += 1;
          await service.terminateWorker();
        }
      });
      await until(() => dbCounts(db).events === written, 30_000);
      await until(() => service.getState().ingest === 'live', 10_000);
      expect(killed).toBe(2);
      expect(warnings).toContain('worker_restarted');
      expect(dbCounts(db)).toMatchObject({ events: written, distinctIds: written, sessions: 5 });
      expect(repeated).toBe(0);
    }, 60_000);
  }

  for (const rotate of [false, true]) {
    it(`RNF-03: whole process killed (TerminateProcess) and started again${rotate ? ', with -r2' : ''}`, async () => {
      const dataDir = tempDir('rnf03p');
      dirs.push(dataDir);
      const db = path.join(dataDir, 'escritorio.db');
      const child = path.join(import.meta.dirname, 'child-ingest.fixture.ts');
      const launch = async () => {
        const proc = spawn(process.execPath, [child, dataDir], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        let out = '';
        proc.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8');
        });
        await until(() => out.includes('ready'), 20_000);
        return proc;
      };
      let proc = await launch();
      let killedAt = -1;
      const written = await writeSessions(dataDir, 100, rotate, async (n) => {
        if (killedAt === -1 && n >= 250) {
          proc.kill('SIGKILL');
          killedAt = n;
          await new Promise((resolve) => proc.once('exit', resolve));
          proc = await launch();
        }
      });
      await until(() => fs.existsSync(db) && dbCounts(db).events === written, 30_000);
      proc.kill('SIGKILL');
      await new Promise((resolve) => proc.once('exit', resolve));
      expect(killedAt).toBeGreaterThan(0);
      expect(dbCounts(db)).toMatchObject({ events: written, distinctIds: written, sessions: 5 });
    }, 90_000);
  }

  it('watchdog: a batch over its limit restarts the worker, and over the restart budget the service stops (worker_crashed)', async () => {
    const dataDir = tempDir('watchdog');
    dirs.push(dataDir);
    const { service, warnings } = workerService(dataDir, {
      jobLimitMs: { batch: 1000 },
      maxRestartsPerMinute: 1,
    });
    await service.start();
    // Another connection holds the write lock: the batch waits inside SQLite (busy_timeout 5 s) = a stuck batch.
    const locker = openDatabase({ path: path.join(dataDir, 'escritorio.db') });
    locker.sqlite.exec('BEGIN EXCLUSIVE');
    try {
      const file = path.join(dayDir(dataDir), `${sessionId(1)}.jsonl`);
      for (let i = 0; i < 20; i += 1)
        fs.appendFileSync(file, spoolLine(toolPayload(sessionId(1), i)));
      await until(() => service.getState().lastErrorCode === 'worker_crashed', 30_000);
    } finally {
      locker.sqlite.exec('ROLLBACK');
      locker.close();
    }
    expect(service.getState().ingest).toBe('stopped');
    expect(warnings).toContain('worker_job_timeout_batch');
    expect(await service.queries.listSessions({})).toMatchObject({
      ok: false,
      error: { code: 'HOST_UNAVAILABLE' },
    });
  }, 60_000);

  it('falls back to inline when the worker bundle is missing (worker_entry_missing)', async () => {
    const dataDir = tempDir('fallback');
    dirs.push(dataDir);
    const warnings: string[] = [];
    const service = buildIngestService({
      dataDir,
      databasePath: path.join(dataDir, 'escritorio.db'),
      mode: 'worker',
      workerPath: path.join(dataDir, 'nope.mjs'),
      warn: (code) => warnings.push(code),
    });
    expect(warnings).toEqual(['worker_entry_missing']);
    await service.start();
    await service.stop();
  });

  it('RNF-02: append in the spool -> onIngested, p95 <= 1 s and p99 <= 2 s (5 sessions, real worker)', async () => {
    const dataDir = tempDir('rnf02');
    dirs.push(dataDir);
    const { service } = workerService(dataDir);
    const appendedAt = new Map<string, number>();
    const latencies: number[] = [];
    service.onIngested((b) => {
      const at = performance.now();
      for (const e of b.events) {
        const t0 = appendedAt.get(e.event_id);
        if (t0 !== undefined) latencies.push(at - t0);
      }
    });
    await service.start();
    const day = dayDir(dataDir);
    const total = 5 * 100;
    // 5 sessions x 25 events/s for 4 s, one append at a time (as the hooks do), timestamps by the clock.
    const started = performance.now();
    for (let i = 0; i < 100; i += 1) {
      for (let s = 1; s <= 5; s += 1) {
        const line = spoolLine(toolPayload(sessionId(s), i));
        const id = (JSON.parse(line) as { event_id: string }).event_id;
        fs.appendFileSync(path.join(day, `${sessionId(s)}.jsonl`), line);
        appendedAt.set(id, performance.now());
      }
      const due = started + (i + 1) * 40;
      const wait = due - performance.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    }
    // Plus 30 events through the real hook (append time = exit of the process, an upper bound of the write).
    const local = path.join(dataDir, 'hooklocal');
    fs.mkdirSync(local);
    const exeLatencies: number[] = [];
    const exeData = path.join(local, 'Escritorio');
    const exeService = workerService(exeData).service;
    const exeAt = new Map<string, number>();
    exeService.onIngested((b) => {
      const at = performance.now();
      for (const e of b.events) {
        const t0 = exeAt.get(e.session_id + (e.tool_use_id ?? ''));
        if (t0 !== undefined) exeLatencies.push(at - t0);
      }
    });
    await exeService.start();
    for (let i = 0; i < 30; i += 1) {
      const payload = toolPayload(sessionId(50 + (i % 5)), i);
      spawnSync(pinnedHookExe(), ['observe'], {
        input: JSON.stringify(payload),
        env: hookEnv(local, local),
        windowsHide: true,
      });
      exeAt.set(String(payload.session_id) + String(payload.tool_use_id), performance.now());
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    await until(() => latencies.length === total && exeLatencies.length === 30, 20_000);
    const result = {
      appended: {
        n: latencies.length,
        p50: percentile(latencies, 50),
        p95: percentile(latencies, 95),
        p99: percentile(latencies, 99),
        max: Math.max(...latencies),
      },
      hookExe: {
        n: exeLatencies.length,
        p50: percentile(exeLatencies, 50),
        p95: percentile(exeLatencies, 95),
        p99: percentile(exeLatencies, 99),
        max: Math.max(...exeLatencies),
      },
      machine: {
        cpus: os.cpus().length,
        model: os.cpus()[0]?.model ?? '?',
        totalMemGb: Math.round(os.totalmem() / 2 ** 30),
        node: process.version,
      },
    };
    const out = process.env.RNF02_OUT;
    if (out !== undefined && out !== '') fs.writeFileSync(out, JSON.stringify(result, null, 2));
    expect(result.appended.p95).toBeLessThanOrEqual(1000);
    expect(result.appended.p99).toBeLessThanOrEqual(2000);
    expect(result.hookExe.p95).toBeLessThanOrEqual(1000);
  }, 60_000);
});
