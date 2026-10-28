// End-to-end of the main runtime without Electron (O2-BE-03c.3 §E): the real `escritorio-hook.exe observe` (child with
// windowsHide, temporary LOCALAPPDATA) writes the spool, the ingestor in worker mode takes it to the database, and the
// REAL IPC layer (`registerIpc` inside `startRuntime`, fake ipcMain/window that simulate the app's `senderFrame`) answers
// `listSessions`, `getSession` and `getSessionTimeline` valid by the contract and pushes `onEvents`. Also: RNF-02 (append
// -> push), RNF-03 (runtime killed in the middle and reopened), RNF-11 (hook with the app closed) and the API key canary.
// Every path is temporary; the numbers are printed on stdout as `[measure] ...` lines.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { IPC_CONTRACT, ipcChannel, resultSchema, type IpcMethodName } from '@escritorio/contracts';

import {
  pinnedHookExe,
  HOOK_FIXTURES,
  dayDir,
  dbCounts,
  percentile,
  removeDir,
  sessionId,
  spoolLine,
  tempDir,
  toolPayload,
  until,
} from '../../ingest/test-support.ts';
import { openDatabase } from '@escritorio/db';

import { startHarness, type Harness } from './harness.ts';

const MAIN_SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';
const ON_EVENTS = ipcChannel('onEvents');

const dirs: string[] = [];
const harnesses: Harness[] = [];
afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

function root(prefix: string): string {
  const dir = tempDir(prefix);
  dirs.push(dir);
  return dir;
}

async function harness(options: Parameters<typeof startHarness>[0]): Promise<Harness> {
  const h = await startHarness(options);
  harnesses.push(h);
  return h;
}

function measure(line: string): void {
  process.stdout.write(`[measure] ${line}\n`);
}

/** Env of the native hook: only what Windows needs, plus the temporary LOCALAPPDATA and the project folder. */
function hookEnv(localAppData: string, projectDir: string): NodeJS.ProcessEnv {
  return {
    SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
    LOCALAPPDATA: localAppData,
    CLAUDE_PROJECT_DIR: projectDir,
  };
}

/** Runs `escritorio-hook.exe observe` with the payload on stdin; resolves with the exit code and when it ended. */
function runHook(
  localAppData: string,
  projectDir: string,
  payload: Uint8Array,
): Promise<{ code: number | null; endedAt: number; durationMs: number; stdout: number }> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(pinnedHookExe(), ['observe'], {
      env: hookEnv(localAppData, projectDir),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let stdout = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.length;
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      const endedAt = performance.now();
      resolve({ code, endedAt, durationMs: endedAt - started, stdout });
    });
    child.stdin.end(Buffer.from(payload));
  });
}

function fixtures(): { name: string; bytes: Buffer }[] {
  return fs
    .readdirSync(HOOK_FIXTURES)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((name) => ({ name, bytes: fs.readFileSync(path.join(HOOK_FIXTURES, name)) }));
}

function valid(method: IpcMethodName, value: unknown): boolean {
  const spec = IPC_CONTRACT[method];
  if (spec.kind !== 'invoke') return false;
  return resultSchema(spec.output).safeParse(value).success;
}

function pushedEventIds(h: Harness): string[] {
  return h.pushes
    .filter((p) => p.channel === ON_EVENTS)
    .flatMap((p) =>
      (p.payload as { events: { event_id: string }[] }).events.map((e) => e.event_id),
    );
}

function spoolLineCount(dataDir: string): number {
  const spool = path.join(dataDir, 'spool');
  let n = 0;
  for (const entry of fs.readdirSync(spool, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
    const text = fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
    n += text.split('\n').filter((l) => l.trim() !== '').length;
  }
  return n;
}

function storedEventIds(databasePath: string): string[] {
  const db = openDatabase({ path: databasePath, readonly: true });
  try {
    return db.sqlite.prepare('SELECT event_id FROM events').pluck().all() as string[];
  } finally {
    db.close();
  }
}

/** The ingestor is live with nothing pending and the stored count did not move for 1 s (measured, not slept). */
async function settled(h: Harness): Promise<void> {
  let last = -1;
  let since = performance.now();
  await until(() => {
    const n = dbCounts(h.databasePath).events;
    const state = h.runtime.ingest.getState();
    if (n !== last) {
      last = n;
      since = performance.now();
      return false;
    }
    return (
      state.ingest === 'live' &&
      state.pendingEvents === 0 &&
      performance.now() - since >= 1_000 &&
      n > 0
    );
  }, 30_000);
}

function bytesContain(file: string, needle: string): boolean {
  if (!fs.existsSync(file)) return false;
  const bytes = fs.readFileSync(file);
  return (
    bytes.includes(Buffer.from(needle, 'utf8')) || bytes.includes(Buffer.from(needle, 'utf16le'))
  );
}

function treeContains(dir: string, needle: string): string[] {
  const hits: string[] = [];
  if (!fs.existsSync(dir)) return hits;
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    if (bytesContain(file, needle)) hits.push(path.relative(dir, file));
  }
  return hits;
}

describe('E2E: real hook -> spool -> ingestor (worker) -> database -> real IPC', () => {
  it('listSessions / getSession / getSessionTimeline valid by the contract, onEvents pushed, foreign senders rejected', async () => {
    expect(fs.existsSync(pinnedHookExe())).toBe(true);
    const r = root('e2e');
    const h = await harness({ root: r });
    const projectDir = path.join(r, 'proj');
    fs.mkdirSync(projectDir);
    const all = fixtures();
    for (const f of all) {
      const run = await runHook(h.localAppData, projectDir, f.bytes);
      expect(run.code).toBe(0);
      expect(run.stdout).toBe(0);
    }
    // One spool line per hook run (37 fixtures), all of them stored once.
    await settled(h);
    const stored = storedEventIds(h.databasePath);
    expect(stored.length).toBe(all.length);
    expect(new Set(stored).size).toBe(stored.length);
    // Every stored event was pushed exactly once (duplicates are never re-broadcast).
    await until(() => pushedEventIds(h).length === stored.length, 10_000);
    expect([...pushedEventIds(h)].sort()).toEqual([...stored].sort());

    const list = await h.invoke('listSessions', { limit: 50 });
    expect(valid('listSessions', list)).toBe(true);
    const items = (
      list as { ok: true; data: { items: { sessionId: string; eventCount?: number }[] } }
    ).data.items;
    const main = items.find((s) => s.sessionId === MAIN_SESSION);
    expect(main).toBeDefined();
    expect(main?.eventCount).toBeGreaterThan(10);

    const one = await h.invoke('getSession', { sessionId: MAIN_SESSION });
    expect(valid('getSession', one)).toBe(true);
    expect((one as { ok: boolean }).ok).toBe(true);

    const timeline = await h.invoke('getSessionTimeline', { sessionId: MAIN_SESSION, limit: 200 });
    expect(valid('getSessionTimeline', timeline)).toBe(true);
    const kinds = (timeline as { ok: true; data: { items: { kind: string }[] } }).data.items.map(
      (e) => e.kind,
    );
    expect(kinds).toContain('agent_end');
    expect(kinds).toContain('tool_start');

    // Every onEvents push is valid by the contract payload.
    const eventPushes = h.pushes.filter((p) => p.channel === ON_EVENTS);
    expect(eventPushes.length).toBeGreaterThan(0);
    for (const p of eventPushes)
      expect(IPC_CONTRACT.onEvents.payload.safeParse(p.payload).success).toBe(true);

    // SR-074: the same invoke from another origin / another webContents is rejected before the handler.
    for (const rejected of [
      await h.invokeFromOtherOrigin('listSessions', { limit: 50 }),
      await h.invokeFromOtherWebContents('getSessionTimeline', { sessionId: MAIN_SESSION }),
    ]) {
      expect(rejected).toMatchObject({
        ok: false,
        error: { code: 'SENDER_REJECTED', status: 403 },
      });
      expect(JSON.stringify(rejected)).not.toContain(MAIN_SESSION);
    }
    expect(h.runtime.registration.stats().SENDER_REJECTED).toBe(2);
  }, 90_000);

  it('RNF-02: append in the spool -> onEvents push on the webContents, p95 <= 1 s and p99 <= 2 s', async () => {
    const r = root('rnf02');
    const appendedAt = new Map<string, number>();
    const latencies: number[] = [];
    const exeLatencies: number[] = [];
    const exeIds = new Set<string>();
    const h = await harness({
      root: r,
      onPush: (push) => {
        if (push.channel !== ON_EVENTS) return;
        for (const e of (push.payload as { events: { session_id: string; tool_use_id?: string }[] })
          .events) {
          const key = `${e.session_id}|${e.tool_use_id ?? ''}`;
          const at = appendedAt.get(key);
          if (at === undefined) continue;
          appendedAt.delete(key);
          (exeIds.has(key) ? exeLatencies : latencies).push(push.at - at);
        }
      },
    });
    const day = dayDir(h.dataDir);
    // 5 sessions x 25 events/s x 4 s = 500 events, appended like the hook does (one line per write).
    const perTick = 5;
    const tickMs = 40;
    const ticks = 100;
    for (let t = 0; t < ticks; t += 1) {
      for (let s = 1; s <= perTick; s += 1) {
        const payload = toolPayload(sessionId(s), t);
        const key = `${sessionId(s)}|${payload.tool_use_id as string}`;
        const file = path.join(day, `${sessionId(s)}.jsonl`);
        appendedAt.set(key, performance.now());
        fs.appendFileSync(file, spoolLine(payload));
      }
      await new Promise((resolve) => setTimeout(resolve, tickMs));
    }
    // 30 events through the real exe: the end of the hook process is taken as the append time (upper bound).
    const projectDir = path.join(r, 'proj');
    fs.mkdirSync(projectDir);
    for (let i = 0; i < 30; i += 1) {
      const payload = toolPayload(sessionId(9), 1000 + i);
      const key = `${sessionId(9)}|${payload.tool_use_id as string}`;
      exeIds.add(key);
      const run = await runHook(h.localAppData, projectDir, Buffer.from(JSON.stringify(payload)));
      expect(run.code).toBe(0);
      appendedAt.set(key, run.endedAt);
    }
    await until(() => latencies.length === ticks * perTick && exeLatencies.length === 30, 20_000);
    const stats = (values: number[]) => ({
      n: values.length,
      p50: Math.round(percentile(values, 50)),
      p95: Math.round(percentile(values, 95)),
      p99: Math.round(percentile(values, 99)),
      max: Math.round(Math.max(...values)),
    });
    const direct = stats(latencies);
    const exe = stats(exeLatencies);
    measure(`RNF-02 append->onEvents direct ${JSON.stringify(direct)} ms`);
    measure(`RNF-02 append->onEvents exe ${JSON.stringify(exe)} ms`);
    expect(direct.p95).toBeLessThanOrEqual(1_000);
    expect(direct.p99).toBeLessThanOrEqual(2_000);
    expect(exe.p95).toBeLessThanOrEqual(1_000);
    expect(exe.p99).toBeLessThanOrEqual(2_000);
  }, 90_000);

  it('RNF-03: 5 sessions, the runtime is killed in the middle (no dispose) and reopened: written = stored, 0 duplicates', async () => {
    const r = root('rnf03rt');
    const child = spawn(
      process.execPath,
      [path.join(import.meta.dirname, 'runtime-child.fixture.ts'), r],
      {
        env: {
          ...process.env,
          LOCALAPPDATA: path.join(r, 'local'),
          CLAUDE_CONFIG_DIR: path.join(r, 'claude'),
        },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    let ready = false;
    let pushed = 0;
    let exited = false;
    child.on('exit', () => {
      exited = true;
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) {
        if (line === 'ready') ready = true;
        const m = /^pushed (\d+)$/.exec(line);
        if (m !== null) pushed = Number(m[1]);
      }
    });
    await until(() => ready, 60_000);
    const dataDir = path.join(r, 'local', 'Escritorio');
    const day = dayDir(dataDir);
    const perSession = 120;
    let written = 0;
    let killedAt = -1;
    let pushedBeforeKill = 0;
    for (let i = 0; i < perSession; i += 1) {
      for (let s = 1; s <= 5; s += 1) {
        // Second half rotated (`-r2`), like the hook after 64 MiB.
        const name = i >= perSession / 2 ? `${sessionId(s)}-r2.jsonl` : `${sessionId(s)}.jsonl`;
        fs.appendFileSync(path.join(day, name), spoolLine(toolPayload(sessionId(s), i)));
        written += 1;
      }
      // ~5 lines every 20 ms: the ingestion runs while the lines arrive, so the kill lands in the middle of it.
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (killedAt < 0 && pushed >= 200) {
        pushedBeforeKill = pushed;
        killedAt = written;
        child.kill('SIGKILL'); // TerminateProcess: no dispose, no stop, the worker dies with it
        await until(() => exited, 10_000);
      }
    }
    if (killedAt < 0) {
      // The child was too slow to reach 200 pushes while writing: kill it now, still mid-way through the ingestion.
      pushedBeforeKill = pushed;
      killedAt = written;
      child.kill('SIGKILL');
      await until(() => exited, 10_000);
    }
    const afterKill = dbCounts(path.join(dataDir, 'escritorio.db'));
    expect(afterKill.events).toBeLessThan(written);

    const h = await harness({ root: r });
    await until(() => dbCounts(h.databasePath).events >= written, 30_000);
    // Give a late duplicate the chance to show up: the state must be live and the count stable.
    await until(() => h.runtime.ingest.getState().ingest === 'live', 10_000);
    const counts = dbCounts(h.databasePath);
    measure(
      `RNF-03 runtime kill: written=${String(written)} killedAtWritten=${String(killedAt)} pushedBeforeKill=${String(pushedBeforeKill)} storedAfterKill=${String(afterKill.events)} storedAfterReopen=${String(counts.events)} distinct=${String(counts.distinctIds)}`,
    );
    expect(counts.events).toBe(written);
    expect(counts.distinctIds).toBe(written);
    const list = await h.invoke('listSessions', { limit: 50 });
    expect(valid('listSessions', list)).toBe(true);
    const items = (
      list as { ok: true; data: { items: { sessionId: string; eventCount?: number }[] } }
    ).data.items;
    const total = items
      .filter((s) => /^00000000-0000-4000-8000-00000000000[1-5]$/.test(s.sessionId))
      .reduce((sum, s) => sum + (s.eventCount ?? 0), 0);
    expect(total).toBe(written);
  }, 120_000);

  it('RNF-11: with the app closed the hook writes and exits 0; the next opening ingests everything', async () => {
    const r = root('rnf11');
    const projectDir = path.join(r, 'proj');
    fs.mkdirSync(projectDir);
    const localAppData = path.join(r, 'local');
    fs.mkdirSync(localAppData);

    // (a) Never opened: no %LOCALAPPDATA%\Escritorio at all. The hook must still exit 0 and print nothing.
    const first = await runHook(
      localAppData,
      projectDir,
      Buffer.from(JSON.stringify(toolPayload(sessionId(7), 0))),
    );
    expect(first.code).toBe(0);
    expect(first.stdout).toBe(0);
    const createdByHook = fs.existsSync(path.join(localAppData, 'Escritorio', 'spool'));

    // (b) Opened once (folders created), then closed: nothing is reading the spool now.
    const opened = await harness({ root: r });
    const before = dbCounts(opened.databasePath).events;
    await opened.stop();
    harnesses.splice(harnesses.indexOf(opened), 1);

    const durations: number[] = [];
    let runs = 0;
    for (const f of fixtures()) {
      const run = await runHook(localAppData, projectDir, f.bytes);
      expect(run.code).toBe(0);
      durations.push(run.durationMs);
      runs += 1;
    }
    for (let i = 0; i < 60; i += 1) {
      const run = await runHook(
        localAppData,
        projectDir,
        Buffer.from(JSON.stringify(toolPayload(sessionId(8), i))),
      );
      expect(run.code).toBe(0);
      durations.push(run.durationMs);
      runs += 1;
    }
    const dataDir = path.join(localAppData, 'Escritorio');
    const lines = spoolLineCount(dataDir);

    const reopened = await harness({ root: r });
    const t0 = performance.now();
    await until(() => dbCounts(reopened.databasePath).events === lines, 30_000);
    const catchUpMs = Math.round(performance.now() - t0);
    const counts = dbCounts(reopened.databasePath);
    measure(
      `RNF-11 app closed: hookRuns=${String(runs)} exit0=${String(runs)} hookMs p50=${String(Math.round(percentile(durations, 50)))} p95=${String(Math.round(percentile(durations, 95)))} max=${String(Math.round(Math.max(...durations)))} spoolLines=${String(lines)} storedBefore=${String(before)} storedAfterReopen=${String(counts.events)} catchUpMs=${String(catchUpMs)} neverOpenedHookCreatedSpool=${String(createdByHook)}`,
    );
    expect(counts.events).toBe(lines);
    expect(counts.distinctIds).toBe(lines);
    expect(lines).toBeGreaterThanOrEqual(runs);
  }, 120_000);

  it('API key canary on the mounted runtime: set through the IPC, absent from logs, pushes, responses, database and spool', async () => {
    const r = root('canary');
    const h = await harness({ root: r });
    const key = `sk-ant-api03-CANARIO-${Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('hex')}`;
    const responses: unknown[] = [];
    responses.push(await h.invoke('getApiKeyStatus'));
    responses.push(await h.invoke('setApiKey', { apiKey: key }));
    expect(responses[1]).toEqual({ ok: true, data: { outcome: 'saved', configured: true } });
    responses.push(await h.invoke('getApiKeyStatus'));
    expect(responses[2]).toEqual({ ok: true, data: { configured: true } });
    // Only the main (session host) gets it back.
    expect(await h.runtime.apiKey.getApiKey()).toBe(key);
    responses.push(await h.invoke('setApiKey', { apiKey: `${key} with spaces` }));

    // A session prints the key (e.g. `env` in a tool output): hook -> spool -> worker -> database -> push.
    const projectDir = path.join(r, 'proj');
    fs.mkdirSync(projectDir);
    const payload = {
      session_id: sessionId(3),
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      tool_use_id: 'toolu_canary',
      tool_input: { command: 'env' },
      tool_response: { stdout: `ANTHROPIC_API_KEY=${key}\n` },
    };
    expect(
      (await runHook(h.localAppData, projectDir, Buffer.from(JSON.stringify(payload)))).code,
    ).toBe(0);
    await until(() => dbCounts(h.databasePath).events === 1, 20_000);
    await until(() => pushedEventIds(h).length === 1, 10_000);
    responses.push(await h.invoke('getSessionTimeline', { sessionId: sessionId(3) }));
    responses.push(await h.invoke('removeApiKey'));
    expect(responses.at(-1)).toMatchObject({
      ok: true,
      data: { outcome: 'removed', configured: false },
    });
    expect(await h.runtime.apiKey.getApiKey()).toBeNull();

    expect(h.logs.join('\n')).not.toContain(key);
    expect(JSON.stringify(h.pushes)).not.toContain(key);
    expect(JSON.stringify(responses)).not.toContain(key);
    expect(JSON.stringify(h.dialogs)).not.toContain(key);
    expect(treeContains(path.join(h.dataDir, 'spool'), key)).toEqual([]);
    await h.stop();
    harnesses.splice(harnesses.indexOf(h), 1);
    expect(bytesContain(h.databasePath, key)).toBe(false);
    expect(bytesContain(`${h.databasePath}-wal`, key)).toBe(false);
    expect(treeContains(h.dataDir, key)).toEqual([]);
    expect(treeContains(path.join(r, 'userData'), key)).toEqual([]);
  }, 90_000);
});

describe('SR-065 known secret and the ingestor worker (finding reported to the lead)', () => {
  /** A key with no recognisable pattern: only the known-secret registry can mask it. */
  const patternFreeKey = () =>
    `zq${Buffer.from(crypto.getRandomValues(new Uint8Array(20))).toString('hex')}`;

  async function leaks(mode: 'worker' | 'inline'): Promise<boolean> {
    const r = root(`sr065${mode}`);
    const h = await harness({ root: r, ingestMode: mode });
    const key = patternFreeKey();
    expect(await h.invoke('setApiKey', { apiKey: key })).toMatchObject({ ok: true });
    const day = dayDir(h.dataDir);
    fs.appendFileSync(
      path.join(day, `${sessionId(4)}.jsonl`),
      spoolLine({
        session_id: sessionId(4),
        hook_event_name: 'PostToolUse',
        tool_name: 'Bash',
        tool_use_id: 'toolu_known_secret',
        tool_input: { command: 'echo' },
        // No `KEY=` context: no pattern of the catalog recognises the value, only the known-secret registry can.
        tool_response: { stdout: `saida ${key} fim` },
      }),
    );
    await until(() => dbCounts(h.databasePath).events === 1, 20_000);
    await until(() => pushedEventIds(h).length === 1, 10_000);
    const pushedLeak = JSON.stringify(h.pushes).includes(key);
    await h.stop();
    harnesses.splice(harnesses.indexOf(h), 1);
    return (
      pushedLeak || bytesContain(h.databasePath, key) || bytesContain(`${h.databasePath}-wal`, key)
    );
  }

  it('inline ingestor: the registered key is masked before the database and the push', async () => {
    expect(await leaks('inline')).toBe(false);
  }, 60_000);

  // The registry lives in a module instance per thread: the runtime relays the key to the worker_thread
  // (`IngestService.setKnownSecrets`, lead correction of the gap found by this test).
  it('worker ingestor: the registered key is masked before the database and the push', async () => {
    expect(await leaks('worker')).toBe(false);
  }, 60_000);
});
