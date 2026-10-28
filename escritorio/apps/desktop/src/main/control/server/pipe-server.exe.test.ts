// Pipe server against the REAL escritorio-hook-ctl.exe (built once with cargo -j 4 into the temp dir).
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { DENY_REASON } from '../shared/ports.ts';
import type { ControlResponse, PendingCall } from '../shared/ports.ts';
import {
  currentImage,
  ensureHookCtlExe,
  makePreToolUsePayload,
  runHookCtl,
  testSessionId,
  uniqueTestPipeName,
  writeTestKey,
} from '../testing/hook-ctl.ts';
import type { HookCtlRun } from '../testing/hook-ctl.ts';
import { captureLog, findSecret, observedText } from '../testing/log-capture.ts';
import type { LogCapture } from '../testing/log-capture.ts';
import { PipeInUseError, startPipeServer } from './pipe-server.ts';
import type { CallTiming, PipeServer } from './pipe-server.ts';

const DENY_STDOUT = `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"${DENY_REASON}"}}`;

/** The first runs of a freshly built exe are slow (antivirus scan); later ones take tens of ms. */
const EXE_TEST_TIMEOUT = 60_000;

let exe = '';
let dir = '';
let keyFile = '';
let key: Uint8Array = new Uint8Array(32);
const image = currentImage();
const servers: PipeServer[] = [];
const children: ChildProcess[] = [];
const logs: LogCapture[] = [];
const errors: unknown[] = [];
const runs: HookCtlRun[] = [];

beforeAll(async () => {
  exe = await ensureHookCtlExe();
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'escritorio-ctl-exe-'));
  ({ keyFile, key } = await writeTestKey(dir));
}, 600_000);

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
  for (const c of children.splice(0)) c.kill();
});

afterAll(async () => {
  const text = observedText(
    logs.flatMap((l) => l.records),
    errors,
  );
  expect(findSecret(key, text)).toEqual([]);
  // Nor in anything the exe printed.
  expect(findSecret(key, runs.map((r) => `${r.stdout}|${String(r.trace)}`).join('\n'))).toEqual([]);
  await fsp.rm(dir, { recursive: true, force: true });
});

async function serve(
  decide: (call: PendingCall) => ControlResponse | null,
  opts: {
    key?: Uint8Array;
    msFrom?: 'request' | 'connection';
    onTiming?: (t: CallTiming) => void;
  } = {},
): Promise<{ server: PipeServer; log: LogCapture; calls: PendingCall[] }> {
  const log = captureLog();
  logs.push(log);
  const calls: PendingCall[] = [];
  const server = await startPipeServer({
    pipeName: uniqueTestPipeName(),
    key: opts.key ?? key,
    log: log.sink,
    ...(opts.msFrom !== undefined ? { msFrom: opts.msFrom } : {}),
    ...(opts.onTiming !== undefined ? { onTiming: opts.onTiming } : {}),
    onCall: (c) => {
      calls.push(c);
      const r = decide(c);
      if (r !== null) c.respond(r);
    },
  });
  servers.push(server);
  return { server, log, calls };
}

async function ctl(
  pipeName: string,
  payload: object | string,
  extra: { maxWaitMs?: number; connectMs?: number; handshakeMs?: number } = {},
): Promise<HookCtlRun> {
  // Relaxed client deadlines by default: other test files load the machine in parallel and the production budget
  // (20 + 100 ms) would turn CPU contention into a `deadline`. One test below runs with the production deadlines.
  const r = await runHookCtl(exe, {
    pipeName,
    keyFile,
    allow: [image],
    payload,
    connectMs: 200,
    handshakeMs: 2_000,
    ...extra,
  });
  runs.push(r);
  return r;
}

function p95(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] ?? Number.NaN;
}

describe('real exe: the three responses', { timeout: EXE_TEST_TIMEOUT }, () => {
  it('none → empty stdout (action-none)', async () => {
    const { server, log, calls } = await serve(() => ({ action: 'none' }));
    const session = testSessionId();
    const r = await ctl(
      server.pipeName,
      makePreToolUsePayload({ session_id: session, tool_name: 'Read' }),
    );
    expect(r).toMatchObject({ stdout: '', trace: 'action-none', exitCode: 0 });
    expect(calls[0]?.request).toMatchObject({
      v: 1,
      hook_event_name: 'PreToolUse',
      session_id: session,
      agent_id: null,
      agent_type: null,
      tool_name: 'Read',
      truncated: false,
    });
    expect(log.statuses()).toContain('none');
  });

  it('message → exact additionalContext stdout', async () => {
    const text = 'ZEBRA-42 "aspas" \\ barra, acentuação é, emoji \u{1F600}\nlinha 2\tfim';
    const { server } = await serve(() => ({ action: 'message', text }));
    const r = await ctl(
      server.pipeName,
      makePreToolUsePayload({
        session_id: testSessionId(),
        agent_id: 'acf6f1dfcffb269d2',
        agent_type: 'spike-b',
      }),
    );
    expect(r.trace).toBe('emitted-message');
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toBe(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text },
      }),
    );
    expect(r.stdout).toBe(
      '{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"ZEBRA-42 \\"aspas\\" \\\\ barra, acentuação é, emoji \u{1F600}\\nlinha 2\\tfim"}}',
    );
  });

  it('message with exactly 9 000 UTF-16 units is delivered whole', async () => {
    const text = 'a'.repeat(8_000) + '\u{1F600}'.repeat(500);
    expect(text.length).toBe(9_000);
    const { server } = await serve(() => ({ action: 'message', text }));
    const r = await ctl(server.pipeName, makePreToolUsePayload({ session_id: testSessionId() }));
    expect(r.trace).toBe('emitted-message');
    expect(
      (JSON.parse(r.stdout) as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext,
    ).toBe(text);
  });

  it('deny → exact stdout with the constant reason', async () => {
    const { server, calls } = await serve(() => ({ action: 'deny' }));
    const r = await ctl(
      server.pipeName,
      makePreToolUsePayload({
        session_id: testSessionId(),
        agent_id: 'a0492852282ea0230',
        agent_type: 'x',
      }),
    );
    expect(r).toMatchObject({ stdout: DENY_STDOUT, trace: 'emitted-deny', exitCode: 0 });
    expect(calls[0]?.request.agent_id).toBe('a0492852282ea0230');
  });

  it('works within the production client deadlines (connect 20 ms + handshake 100 ms)', async () => {
    const { server } = await serve(() => ({ action: 'deny' }));
    const r = await ctl(server.pipeName, makePreToolUsePayload({ session_id: testSessionId() }), {
      connectMs: 20,
      handshakeMs: 100,
    });
    expect(r).toMatchObject({ stdout: DENY_STDOUT, trace: 'emitted-deny', exitCode: 0 });
  });

  it('a handler returning allow-like data still yields empty stdout', async () => {
    const { server } = await serve(
      () =>
        ({
          action: 'allow',
          permissionDecision: 'allow',
          updatedInput: { command: 'x' },
        }) as unknown as ControlResponse,
    );
    const r = await ctl(server.pipeName, makePreToolUsePayload({ session_id: testSessionId() }));
    expect(r).toMatchObject({ stdout: '', trace: 'action-none' });
  });

  it('a held call is released by close() and the exe prints nothing', async () => {
    const { server } = await serve(() => null);
    const run = ctl(server.pipeName, makePreToolUsePayload({ session_id: testSessionId() }));
    const deadline = performance.now() + 5_000;
    while (server.pendingCount === 0 && performance.now() < deadline)
      await new Promise((r) => setTimeout(r, 10));
    expect(server.pendingCount).toBe(1);
    await server.close();
    expect(await run).toMatchObject({ stdout: '', trace: 'action-none', exitCode: 0 });
  });

  it('client max_wait: the exe gives up silently and onClose fires', async () => {
    const { server, calls } = await serve(() => null);
    let closed = 0;
    const run = ctl(server.pipeName, makePreToolUsePayload({ session_id: testSessionId() }), {
      maxWaitMs: 300,
    });
    const deadline = performance.now() + 5_000;
    while (calls.length === 0 && performance.now() < deadline)
      await new Promise((r) => setTimeout(r, 5));
    calls[0]?.onClose(() => (closed += 1));
    expect(await run).toMatchObject({ stdout: '', trace: 'deadline' });
    const d2 = performance.now() + 3_000;
    while (closed === 0 && performance.now() < d2) await new Promise((r) => setTimeout(r, 5));
    expect(closed).toBe(1);
    expect(calls[0]?.respond({ action: 'deny' })).toBe(false);
    expect(server.pendingCount).toBe(0);
  });
});

describe('real exe: authentication', { timeout: EXE_TEST_TIMEOUT }, () => {
  it('server with a different key → empty stdout, server-hmac-mismatch, no request seen', async () => {
    const { server, calls, log } = await serve(() => ({ action: 'deny' }), {
      key: randomBytes(32),
    });
    const r = await ctl(server.pipeName, makePreToolUsePayload({ session_id: testSessionId() }));
    expect(r).toMatchObject({ stdout: '', trace: 'server-hmac-mismatch', exitCode: 0 });
    expect(calls).toHaveLength(0);
    expect(log.statuses()).not.toContain('deny');
  });

  it('fake server: a separate process holds the name → PipeInUseError, and the exe stays silent against it', async () => {
    const pipeName = uniqueTestPipeName();
    // Impostor: answers HELLO with a forged CHALLENGE (it has no key). Same user and image as us, so steps 1–4 pass.
    const script = `
      const net = require('node:net'); const { randomBytes } = require('node:crypto');
      const srv = net.createServer((s) => {
        s.on('error', () => {});
        s.once('data', () => s.write(Buffer.concat([Buffer.from('ESC1'), Buffer.from([2]), randomBytes(64)])));
      });
      srv.listen(process.argv[1], () => process.stdout.write('ready\\n'));`;
    const child = spawn(process.execPath, ['-e', script, pipeName], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.push(child);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => {
        reject(new Error('impostor did not start'));
      }, 10_000);
      child.stdout.once('data', () => {
        clearTimeout(t);
        resolve();
      });
    });
    const log = captureLog();
    logs.push(log);
    const err = await startPipeServer({
      pipeName,
      key,
      log: log.sink,
      onCall: () => undefined,
    }).catch((e: unknown) => e);
    errors.push(err);
    expect(err).toBeInstanceOf(PipeInUseError);
    expect(log.records.find((r) => r.status === 'pipe-in-use')?.code).toBe('EADDRINUSE');
    const r = await ctl(pipeName, makePreToolUsePayload({ session_id: testSessionId() }));
    expect(r.stdout).toBe('');
    expect(r.exitCode).toBe(0);
    expect(['server-hmac-mismatch', 'deadline', 'challenge-read']).toContain(r.trace);
  });
});

describe('real exe: latency', () => {
  it('server cost on the call path p95 ≤ 10 ms over 40 calls (with the breakdown as evidence)', async () => {
    const timings: CallTiming[] = [];
    const { server, log } = await serve(() => ({ action: 'none' }), {
      msFrom: 'connection',
      onTiming: (t) => timings.push(t),
    });
    const wall: number[] = [];
    const inside: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      const r = await ctl(server.pipeName, makePreToolUsePayload({ session_id: testSessionId() }));
      expect(r.trace).toBe('action-none');
      wall.push(r.ms);
      if (r.traceMs !== undefined) inside.push(r.traceMs);
    }
    expect(timings).toHaveLength(40);
    expect(log.records.filter((r) => r.status === 'none')).toHaveLength(40);
    const handler = timings.map((t) => t.handlerMs);
    const decision = timings.map((t) => t.writtenAt - t.requestAt);
    const acceptToHello = timings.map((t) => t.helloAt - t.acceptedAt);
    const helloToRequest = timings.map((t) => t.requestAt - t.helloAt);
    const acceptToWrite = timings.map((t) => t.writtenAt - t.acceptedAt);
    const f = (xs: number[]): string => `${p95(xs).toFixed(3)}ms`;
    console.warn(
      `evidence latency p95 over 40 exe calls: server handlers=${f(handler)} request→write=${f(decision)} ` +
        `accept→HELLO(client auth)=${f(acceptToHello)} HELLO→REQUEST(round trip + client HMAC)=${f(helloToRequest)} ` +
        `accept→write=${f(acceptToWrite)}; exe inside t=${f(inside)} exe wall=${f(wall)}`,
    );
    // What the transport adds on the call path: its handlers and the request → response write step.
    expect(p95(handler)).toBeLessThanOrEqual(10);
    expect(p95(decision)).toBeLessThanOrEqual(10);
  }, 120_000);
});
