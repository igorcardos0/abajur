// Pipe server against the raw Node client (no exe): authentication, limits, timeouts, close() and log hygiene.
import { randomBytes } from 'node:crypto';

import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { buildHello, HELLO_LEN } from '../protocol/frames.ts';
import type { PendingCall } from '../shared/ports.ts';
import { captureLog, findSecret, observedText } from '../testing/log-capture.ts';
import type { LogCapture } from '../testing/log-capture.ts';
import { testSessionId, uniqueTestPipeName } from '../testing/hook-ctl.ts';
import { connectRaw, rawCall, wireRequest } from '../testing/raw-client.ts';
import type { RawConnection } from '../testing/raw-client.ts';
import { PipeInUseError, startPipeServer } from './pipe-server.ts';
import type { PipeServer, PipeServerOptions } from './pipe-server.ts';

const NONE = '{"action":"none"}';

const servers: PipeServer[] = [];
const conns: RawConnection[] = [];
/** Every key, log and error of this file, checked for leaks at the end. */
const keys: Uint8Array[] = [];
const logs: LogCapture[] = [];
const errors: unknown[] = [];

interface Started {
  server: PipeServer;
  key: Buffer;
  log: LogCapture;
  calls: PendingCall[];
  pipeName: string;
}

async function start(opts: Partial<PipeServerOptions> = {}): Promise<Started> {
  const key = randomBytes(32);
  keys.push(key);
  const log = captureLog();
  logs.push(log);
  const calls: PendingCall[] = [];
  const pipeName = opts.pipeName ?? uniqueTestPipeName();
  const server = await startPipeServer({
    pipeName,
    key,
    log: log.sink,
    onCall: (c) => {
      calls.push(c);
    },
    ...opts,
  });
  servers.push(server);
  return { server, key, log, calls, pipeName };
}

async function track(p: Promise<RawConnection>): Promise<RawConnection> {
  const c = await p;
  conns.push(c);
  return c;
}

async function until(pred: () => boolean, ms = 5_000): Promise<void> {
  const deadline = performance.now() + ms;
  while (!pred()) {
    if (performance.now() > deadline) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 5));
  }
}

afterEach(async () => {
  for (const c of conns.splice(0)) c.destroy();
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

afterAll(() => {
  const text = observedText(
    logs.flatMap((l) => l.records),
    errors,
  );
  for (const k of keys) expect(findSecret(k, text)).toEqual([]);
});

describe('valid calls', () => {
  it('delivers a PendingCall and sends the encoded response with a valid MAC', async () => {
    const s = await start({ onCall: (c) => c.respond({ action: 'message', text: 'olá "mundo"' }) });
    const session = testSessionId();
    const r = await rawCall(
      s.pipeName,
      s.key,
      wireRequest({ session_id: session, agent_id: 'a1', agent_type: 't' }),
    );
    expect(r.challengeOk).toBe(true);
    expect(r.body).toBe('{"action":"message","text":"olá \\"mundo\\""}');
    await r.conn.waitClosed();
    const rec = s.log.records.find((x) => x.status === 'message');
    expect(rec).toBeDefined();
    expect(Object.keys(rec ?? {}).sort()).toEqual(
      ['agent_id', 'hook_event_name', 'ms', 'session_id', 'status', 'tool_name', 'ts'].sort(),
    );
    expect(rec).toMatchObject({
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      session_id: session,
      agent_id: 'a1',
    });
    expect(s.server.pendingCount).toBe(0);
  });

  it('exposes the validated request, receivedAt, closed and one-shot respond', async () => {
    const s = await start();
    const session = testSessionId();
    const p = rawCall(s.pipeName, s.key, wireRequest({ session_id: session }));
    await until(() => s.calls.length === 1);
    const call = s.calls[0];
    if (call === undefined) throw new Error('no call');
    expect(call.request).toEqual(wireRequest({ session_id: session }));
    expect(call.receivedAt).toBeLessThanOrEqual(performance.now());
    expect(call.closed).toBe(false);
    expect(s.server.pendingCount).toBe(1);
    let closes = 0;
    call.onClose(() => (closes += 1));
    expect(call.respond({ action: 'deny' })).toBe(true);
    expect(call.respond({ action: 'none' })).toBe(false);
    expect(call.closed).toBe(true);
    expect((await p).body).toBe('{"action":"deny"}');
    await new Promise((r) => setTimeout(r, 50));
    expect(closes).toBe(0);
    expect(s.server.pendingCount).toBe(0);
  });

  it('an invalid response from the handler goes out as none (fallback logged)', async () => {
    const s = await start({
      onCall: (c) =>
        c.respond({ action: 'allow', updatedInput: {} } as unknown as { action: 'none' }),
    });
    const r = await rawCall(s.pipeName, s.key, wireRequest({ session_id: testSessionId() }));
    expect(r.body).toBe(NONE);
    expect(s.log.statuses()).toContain('response-invalid');
  });

  it('a handler that throws makes the call answer none', async () => {
    const s = await start({
      onCall: () => {
        throw new Error('handler bug');
      },
    });
    const r = await rawCall(s.pipeName, s.key, wireRequest({ session_id: testSessionId() }));
    expect(r.body).toBe(NONE);
    expect(s.log.statuses()).toContain('oncall-error');
  });

  it('onClose fires once when the client leaves before the answer; respond then returns false', async () => {
    const s = await start();
    const conn = await track(connectRaw(s.pipeName));
    void rawCall(s.pipeName, s.key, wireRequest({ session_id: testSessionId() }), {
      conn,
      responseTimeoutMs: 10_000,
    });
    await until(() => s.calls.length === 1);
    const call = s.calls[0];
    if (call === undefined) throw new Error('no call');
    let fired = 0;
    call.onClose(() => (fired += 1));
    conn.destroy();
    await until(() => fired === 1);
    expect(call.closed).toBe(true);
    expect(call.respond({ action: 'deny' })).toBe(false);
    expect(s.server.pendingCount).toBe(0);
    // A listener registered after the close still runs (once).
    let late = 0;
    call.onClose(() => (late += 1));
    await until(() => late === 1);
    await new Promise((r) => setTimeout(r, 30));
    expect(fired).toBe(1);
    expect(s.log.statuses()).toContain('client-closed');
  });

  it('extra bytes and a second REQUEST on the same connection are ignored', async () => {
    let n = 0;
    const s = await start({
      onCall: (c) => {
        n += 1;
        setTimeout(() => c.respond({ action: 'none' }), 50);
      },
    });
    const r = await rawCall(s.pipeName, s.key, wireRequest({ session_id: testSessionId() }), {
      trailing: Buffer.concat([Buffer.from('ESC1'), Buffer.from([3]), randomBytes(200)]),
    });
    expect(r.body).toBe(NONE);
    await new Promise((res) => setTimeout(res, 50));
    expect(n).toBe(1);
  });

  it('accepts a request of exactly 64 KiB', async () => {
    const s = await start({ onCall: (c) => c.respond({ action: 'deny' }) });
    const json = JSON.stringify(wireRequest({ session_id: testSessionId() }));
    const padded = Buffer.from(json + ' '.repeat(64 * 1024 - Buffer.byteLength(json)));
    expect(padded.length).toBe(64 * 1024);
    const r = await rawCall(s.pipeName, s.key, padded);
    expect(r.body).toBe('{"action":"deny"}');
  });

  it('copies the key: changing the caller buffer later does not affect the server', async () => {
    const key = randomBytes(32);
    const original = Buffer.from(key);
    keys.push(original);
    const log = captureLog();
    logs.push(log);
    const server = await startPipeServer({
      pipeName: uniqueTestPipeName(),
      key,
      log: log.sink,
      onCall: (c) => c.respond({ action: 'deny' }),
    });
    servers.push(server);
    key.fill(0);
    const r = await rawCall(
      server.pipeName,
      original,
      wireRequest({ session_id: testSessionId() }),
    );
    expect(r.challengeOk).toBe(true);
    expect(r.body).toBe('{"action":"deny"}');
  });

  it('several servers run side by side in one process', async () => {
    const a = await start({ onCall: (c) => c.respond({ action: 'deny' }) });
    const b = await start({ onCall: (c) => c.respond({ action: 'message', text: 'b' }) });
    const [ra, rb] = await Promise.all([
      rawCall(a.pipeName, a.key, wireRequest({ session_id: testSessionId() })),
      rawCall(b.pipeName, b.key, wireRequest({ session_id: testSessionId() })),
    ]);
    expect(ra.body).toBe('{"action":"deny"}');
    expect(rb.body).toBe('{"action":"message","text":"b"}');
    // Keys are not shared: a's key does not authenticate b.
    const cross = await rawCall(b.pipeName, a.key, wireRequest({ session_id: testSessionId() }));
    expect(cross.challengeOk).toBe(false);
  });

  it('msFrom connection measures from accept', async () => {
    const s = await start({
      msFrom: 'connection',
      onCall: (c) => {
        setTimeout(() => c.respond({ action: 'none' }), 30);
      },
    });
    const conn = await track(connectRaw(s.pipeName));
    await new Promise((r) => setTimeout(r, 80));
    const r = await rawCall(s.pipeName, s.key, wireRequest({ session_id: testSessionId() }), {
      conn,
    });
    expect(r.body).toBe(NONE);
    const ms = s.log.records.find((x) => x.status === 'none')?.ms ?? 0;
    expect(ms).toBeGreaterThanOrEqual(100);
  });
});

describe('rejections', () => {
  it('client with the wrong key: closed without a response, log only {ts,status}', async () => {
    const s = await start();
    const r = await rawCall(s.pipeName, s.key, wireRequest({ session_id: testSessionId() }), {
      clientKey: randomBytes(32),
    });
    expect(r.challengeOk).toBe(true);
    expect(r.body).toBeNull();
    expect(r.closedWithoutResponse).toBe(true);
    expect(r.conn.received.length).toBe(69);
    expect(s.calls).toHaveLength(0);
    const rec = s.log.records.find((x) => x.status === 'client-hmac-mismatch');
    expect(Object.keys(rec ?? {}).sort()).toEqual(['status', 'ts']);
  });

  it('wrong MAC is rejected even when the declared length is huge (MAC checked first)', async () => {
    const s = await start();
    const r = await rawCall(s.pipeName, s.key, '{}', {
      mac: Buffer.alloc(32),
      declaredLen: 10_000_000,
    });
    expect(r.closedWithoutResponse).toBe(true);
    expect(s.log.statuses()).toContain('client-hmac-mismatch');
    expect(s.log.statuses()).not.toContain('request-too-big');
  });

  it('nothing is sent before HELLO; an invalid HELLO closes the connection', async () => {
    const s = await start();
    const conn = await track(connectRaw(s.pipeName));
    await new Promise((r) => setTimeout(r, 150));
    expect(conn.received.length).toBe(0);
    const bad = buildHello(randomBytes(32));
    bad[4] = 2;
    conn.write(bad);
    expect(await conn.waitClosed(2_000)).toBe(true);
    expect(conn.received.length).toBe(0);
    expect(s.log.statuses()).toContain('hello-invalid');
  });

  it.each([
    ['garbage', randomBytes(HELLO_LEN)],
    ['wrong magic', Buffer.concat([Buffer.from('ESC2'), Buffer.from([1]), randomBytes(32)])],
  ])('HELLO with %s closes without sending anything', async (_name, bytes) => {
    const s = await start();
    const conn = await track(connectRaw(s.pipeName));
    conn.write(bytes);
    expect(await conn.waitClosed(2_000)).toBe(true);
    expect(conn.received.length).toBe(0);
  });

  it('request above 64 KiB: closed, log request-too-big with len', async () => {
    const s = await start();
    const big = Buffer.alloc(64 * 1024 + 1, 0x20);
    const r = await rawCall(s.pipeName, s.key, big);
    expect(r.closedWithoutResponse).toBe(true);
    const rec = s.log.records.find((x) => x.status === 'request-too-big');
    expect(rec?.len).toBe(64 * 1024 + 1);
    expect(s.calls).toHaveLength(0);
  });

  it.each([
    ['not JSON', 'nope'],
    [
      'unknown key',
      { ...wireRequest({ session_id: 'sess-0123456789' }), tool_input: { command: 'x' } },
    ],
    ['bad session', wireRequest({ session_id: '../x' })],
    [
      'PostToolUse',
      { ...wireRequest({ session_id: 'sess-0123456789' }), hook_event_name: 'PostToolUse' },
    ],
    [
      'allow in request',
      { ...wireRequest({ session_id: 'sess-0123456789' }), permissionDecision: 'allow' },
    ],
  ])('request out of schema (%s) → none, log request-invalid with len only', async (_name, req) => {
    const s = await start();
    const r = await rawCall(s.pipeName, s.key, req);
    expect(r.body).toBe(NONE);
    expect(s.calls).toHaveLength(0);
    const rec = s.log.records.find((x) => x.status === 'request-invalid');
    expect(Object.keys(rec ?? {}).sort()).toEqual(['len', 'status', 'ts']);
  });

  it('connection without HELLO is closed after helloTimeoutMs', async () => {
    const s = await start({ helloTimeoutMs: 300 });
    const conn = await track(connectRaw(s.pipeName));
    const t0 = performance.now();
    expect(await conn.waitClosed(3_000)).toBe(true);
    const dt = performance.now() - t0;
    expect(dt).toBeGreaterThanOrEqual(250);
    expect(dt).toBeLessThan(1_500);
    expect(s.log.statuses()).toContain('hello-timeout');
  });

  it('HELLO without REQUEST is closed after requestTimeoutMs', async () => {
    const s = await start({ requestTimeoutMs: 300 });
    const conn = await track(connectRaw(s.pipeName));
    conn.write(buildHello(randomBytes(32)));
    expect(await conn.waitBytes(69, 2_000)).not.toBeNull();
    expect(await conn.waitClosed(3_000)).toBe(true);
    expect(s.log.statuses()).toContain('request-timeout');
  });

  it('a client that closes before HELLO is a quiet normal close', async () => {
    const s = await start();
    const conn = await track(connectRaw(s.pipeName));
    conn.destroy();
    await new Promise((r) => setTimeout(r, 100));
    expect(s.log.statuses()).toEqual(['listening']);
  });

  it('a second server on the same name rejects with PipeInUseError (no other name tried)', async () => {
    const s = await start();
    const err = await startPipeServer({
      pipeName: s.pipeName,
      key: randomBytes(32),
      onCall: () => undefined,
    }).catch((e: unknown) => e);
    errors.push(err);
    expect(err).toBeInstanceOf(PipeInUseError);
    expect((err as PipeInUseError).code).toBe('PIPE_IN_USE');
    // The first server is unaffected.
    const ok = await rawCall(s.pipeName, s.key, wireRequest({ session_id: testSessionId() }), {
      responseTimeoutMs: 200,
    });
    expect(ok.challengeOk).toBe(true);
  });

  it('a key that is not 32 bytes is refused', async () => {
    const err = await startPipeServer({
      pipeName: uniqueTestPipeName(),
      key: new Uint8Array(31),
      onCall: () => undefined,
    }).catch((e: unknown) => e);
    errors.push(err);
    expect(err).toBeInstanceOf(TypeError);
  });
});

describe('capacity and shutdown', () => {
  it('close() with 10 pending calls answers none to all of them in ≤ 1 s', async () => {
    const s = await start();
    const results = Array.from({ length: 10 }, () =>
      rawCall(s.pipeName, s.key, wireRequest({ session_id: testSessionId() }), {
        responseTimeoutMs: 10_000,
      }),
    );
    await until(() => s.server.pendingCount === 10);
    const t0 = performance.now();
    await s.server.close();
    const all = await Promise.all(results);
    const dt = performance.now() - t0;
    expect(all.map((r) => r.body)).toEqual(Array.from({ length: 10 }, () => NONE));
    expect(dt).toBeLessThanOrEqual(1_000);
    expect(s.server.pendingCount).toBe(0);
    expect(s.calls.every((c) => c.closed)).toBe(true);
    // Idempotent; stopped accepting.
    await s.server.close();
    await expect(connectRaw(s.pipeName, 200)).rejects.toBeDefined();
  });

  it('600 idle connections do not prevent a valid call (oldest unauthenticated are evicted)', async () => {
    const s = await start({ helloTimeoutMs: 60_000, onCall: (c) => c.respond({ action: 'deny' }) });
    const idle: RawConnection[] = [];
    for (let i = 0; i < 600; i += 1) idle.push(await track(connectRaw(s.pipeName, 10_000)));
    await until(() => idle.filter((c) => c.hasClosed).length >= 600 - 512, 10_000);
    const t0 = performance.now();
    const r = await rawCall(s.pipeName, s.key, wireRequest({ session_id: testSessionId() }));
    const dt = performance.now() - t0;
    expect(r.body).toBe('{"action":"deny"}');
    expect(dt).toBeLessThan(1_000);
    // Evictions are logged, but rate-limited (no log flood).
    expect(s.log.count('connection-evicted')).toBeGreaterThan(0);
    expect(s.log.count('connection-evicted')).toBeLessThanOrEqual(40);
  }, 60_000);

  it('authenticated pending calls are never evicted; at the cap with only pending calls, new connections are refused', async () => {
    const s = await start({ maxConnections: 3 });
    const pending = Array.from({ length: 3 }, () =>
      rawCall(s.pipeName, s.key, wireRequest({ session_id: testSessionId() }), {
        responseTimeoutMs: 10_000,
      }),
    );
    await until(() => s.server.pendingCount === 3);
    const extra = await track(connectRaw(s.pipeName));
    expect(await extra.waitClosed(2_000)).toBe(true);
    expect(s.server.pendingCount).toBe(3);
    expect(s.log.statuses()).toContain('connection-limit');
    for (const c of s.calls) c.respond({ action: 'deny' });
    expect((await Promise.all(pending)).map((r) => r.body)).toEqual(
      Array.from({ length: 3 }, () => '{"action":"deny"}'),
    );
  });
});
