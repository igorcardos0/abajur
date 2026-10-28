// Named pipe server of the control channel (docs/contratos/controle-pipe.md §3–§6). Transport only: it authenticates
// the client by HMAC, validates the request and hands each valid call to `onCall` as a PendingCall. It never decides.
//
// Per connection: nothing is sent before a valid HELLO; CHALLENGE with a random ns; REQUEST checked for magic/type and
// the client MAC (constant time) before its JSON is read; one connection = one call. Every response goes through
// `encodeResponseBody` (the only way out). No global state: several servers can run in one process.
import { randomBytes } from 'node:crypto';
import net from 'node:net';

import { encodeResponseBody } from '../protocol/response-schema.ts';
import {
  buildChallenge,
  buildResponse,
  clientMac,
  HEADER_LEN,
  HELLO_LEN,
  KEY_LEN,
  macEqual,
  NONCE_LEN,
  parseHeader,
  parseHello,
  T_REQUEST,
} from '../protocol/frames.ts';
import { parseControlRequest } from '../protocol/request-schema.ts';
import { MAX_REQUEST_BYTES } from '../shared/ports.ts';
import type {
  ControlLogRecord,
  ControlLogSink,
  ControlRequest,
  ControlResponse,
  PendingCall,
} from '../shared/ports.ts';

export interface PipeServerOptions {
  readonly pipeName: string;
  /** 32 bytes; copied into memory owned by the server (zeroed on close); never logged. */
  readonly key: Uint8Array;
  readonly onCall: (call: PendingCall) => void;
  readonly log?: ControlLogSink;
  /** Default 2 000: a connection without a complete HELLO is closed. */
  readonly helloTimeoutMs?: number;
  /** Default 2 000: between CHALLENGE and a complete REQUEST. */
  readonly requestTimeoutMs?: number;
  /** Default 512 (SR-030). At the cap, the oldest unauthenticated connection is dropped to admit the new one. */
  readonly maxConnections?: number;
  /**
   * Base of `ms` in the per-call log: `request` (default) = request fully read → response written;
   * `connection` = connection accepted → response written (end-to-end server cost, for benchmarks).
   */
  readonly msFrom?: 'request' | 'connection';
  /** Default 2 000: an answered connection the client does not close in time is destroyed. */
  readonly lingerMs?: number;
  /** Per answered call, server-side timestamps (`performance.now()`) and the server's own CPU on the path (bench). */
  readonly onTiming?: (timing: CallTiming) => void;
}

export interface CallTiming {
  readonly acceptedAt: number;
  /** HELLO fully received. */
  readonly helloAt: number;
  /** REQUEST fully received (= PendingCall.receivedAt). */
  readonly requestAt: number;
  /** Response handed to the pipe. */
  readonly writtenAt: number;
  /** Time spent inside the server's own handlers (HELLO, REQUEST, response), excluding onCall and waiting. */
  readonly handlerMs: number;
}

export interface PipeServer {
  readonly pipeName: string;
  /** Calls handed to onCall and still without an answer. */
  readonly pendingCount: number;
  /** Stops accepting, answers {"action":"none"} to every pending call and closes everything in ≤ 1 s (SR-037). Idempotent. */
  close(): Promise<void>;
}

export class PipeInUseError extends Error {
  readonly code = 'PIPE_IN_USE';
  constructor() {
    super('control pipe name is already in use (possible hijack)');
    this.name = 'PipeInUseError';
  }
}

export class PipeServerError extends Error {
  readonly code: string;
  constructor(code: string) {
    super('control pipe server failed');
    this.name = 'PipeServerError';
    this.code = code;
  }
}

const DEFAULT_HELLO_TIMEOUT_MS = 2_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 2_000;
const DEFAULT_MAX_CONNECTIONS = 512;
const DEFAULT_LINGER_MS = 2_000;
/** close() resolves within this, destroying whatever did not finish (SR-037: ≤ 1 s). */
const CLOSE_BUDGET_MS = 900;
/** Flood-prone statuses are logged at most this many times per second each. */
const NOISY_PER_SECOND = 20;
const NOISY = new Set([
  'hello-timeout',
  'hello-invalid',
  'connection-evicted',
  'connection-limit',
  'request-timeout',
]);

type Stage = 'hello' | 'request' | 'pending' | 'done';

interface Conn {
  readonly sock: net.Socket;
  readonly acceptedAt: number;
  helloAt: number;
  /** Accumulated time inside this connection's handlers. */
  handlerMs: number;
  stage: Stage;
  buf: Buffer;
  nc: Buffer | null;
  ns: Buffer | null;
  timer: NodeJS.Timeout | null;
  call: Call | null;
}

interface Call extends PendingCall {
  /** Server-side release on close(): answers none if still open. */
  release(): void;
  /** Socket closed by the peer. */
  gone(): void;
}

function positive(v: number | undefined, def: number): number {
  return v !== undefined && Number.isFinite(v) && v > 0 ? v : def;
}

function errorCode(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : 'UNKNOWN';
}

export function startPipeServer(opts: PipeServerOptions): Promise<PipeServer> {
  if (opts.key.length !== KEY_LEN) return Promise.reject(new TypeError('key must be 32 bytes'));
  const key = Buffer.alloc(KEY_LEN);
  key.set(opts.key);
  const helloTimeoutMs = positive(opts.helloTimeoutMs, DEFAULT_HELLO_TIMEOUT_MS);
  const requestTimeoutMs = positive(opts.requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS);
  const maxConnections = Math.floor(positive(opts.maxConnections, DEFAULT_MAX_CONNECTIONS));
  const lingerMs = positive(opts.lingerMs, DEFAULT_LINGER_MS);
  const msFromConnection = opts.msFrom === 'connection';
  const sink = opts.log;
  const onCall = opts.onCall;
  const onTiming = opts.onTiming;

  /** Insertion order = acceptance order (oldest first), used for eviction. */
  const conns = new Set<Conn>();
  let pending = 0;
  let closing = false;
  const noisy = new Map<string, { second: number; n: number }>();

  function log(rec: Omit<ControlLogRecord, 'ts'>): void {
    if (sink === undefined) return;
    if (NOISY.has(rec.status)) {
      const second = Math.floor(performance.now() / 1000);
      const c = noisy.get(rec.status);
      if (c?.second === second) {
        if (c.n >= NOISY_PER_SECOND) return;
        c.n += 1;
      } else noisy.set(rec.status, { second, n: 1 });
    }
    try {
      sink({ ts: new Date().toISOString(), ...rec });
    } catch {
      // A failing sink never breaks the transport.
    }
  }

  function meta(
    r: ControlRequest,
  ): Pick<ControlLogRecord, 'hook_event_name' | 'tool_name' | 'session_id' | 'agent_id'> {
    return {
      hook_event_name: r.hook_event_name,
      tool_name: r.tool_name,
      session_id: r.session_id,
      agent_id: r.agent_id,
    };
  }

  function clearTimer(c: Conn): void {
    if (c.timer !== null) {
      clearTimeout(c.timer);
      c.timer = null;
    }
  }

  function arm(c: Conn, ms: number, stage: Stage, status: string): void {
    clearTimer(c);
    c.timer = setTimeout(() => {
      c.timer = null;
      if (c.stage !== stage) return;
      log({ status });
      drop(c);
    }, ms);
  }

  /** Closes without answering (unauthenticated or protocol violation). */
  function drop(c: Conn): void {
    clearTimer(c);
    c.stage = 'done';
    c.buf = Buffer.alloc(0);
    c.sock.destroy();
  }

  /** Writes message 4 and ends the connection; a client that does not close is destroyed after `lingerMs`. */
  function writeResponse(c: Conn, body: Buffer): void {
    const nc = c.nc;
    const ns = c.ns;
    if (nc === null || ns === null) return;
    c.stage = 'done';
    c.sock.end(buildResponse(key, nc, ns, body));
    const t = setTimeout(() => {
      c.sock.destroy();
    }, lingerMs);
    t.unref();
    c.sock.once('close', () => {
      clearTimeout(t);
    });
  }

  function makeCall(c: Conn, request: ControlRequest): Call {
    const receivedAt = performance.now();
    let answered = false;
    let peerGone = false;
    const listeners: (() => void)[] = [];

    const fire = (l: () => void): void => {
      try {
        l();
      } catch {
        // A failing listener never breaks the transport.
      }
    };

    const respond = (response: ControlResponse): boolean => {
      if (answered || peerGone || c.sock.destroyed || !c.sock.writable) return false;
      const t0 = performance.now();
      answered = true;
      pending -= 1;
      const enc = encodeResponseBody(response);
      writeResponse(c, enc.body);
      const writtenAt = performance.now();
      c.handlerMs += writtenAt - t0;
      if (onTiming !== undefined) {
        const timing: CallTiming = {
          acceptedAt: c.acceptedAt,
          helloAt: c.helloAt,
          requestAt: receivedAt,
          writtenAt,
          handlerMs: c.handlerMs,
        };
        try {
          onTiming(timing);
        } catch {
          // Bench hook only.
        }
      }
      const base = msFromConnection ? c.acceptedAt : receivedAt;
      if (enc.fallback) log({ status: 'response-invalid', ...meta(request) });
      log({
        status: enc.action,
        ms: Math.round((performance.now() - base) * 1000) / 1000,
        ...meta(request),
      });
      return true;
    };

    return {
      request,
      receivedAt,
      get closed() {
        return answered || peerGone;
      },
      respond,
      onClose(listener: () => void): void {
        if (answered) return;
        if (peerGone) {
          queueMicrotask(() => {
            fire(listener);
          });
          return;
        }
        listeners.push(listener);
      },
      release(): void {
        if (!answered && !peerGone) respond({ action: 'none' });
      },
      gone(): void {
        if (answered || peerGone) return;
        peerGone = true;
        pending -= 1;
        log({
          status: 'client-closed',
          ms: Math.round(performance.now() - receivedAt),
          ...meta(request),
        });
        for (const l of listeners.splice(0)) fire(l);
      },
    };
  }

  function onRequestBody(c: Conn, body: Buffer, t0: number): void {
    c.stage = 'pending';
    clearTimer(c);
    c.buf = Buffer.alloc(0);
    const request = parseControlRequest(body);
    if (request === null) {
      log({ status: 'request-invalid', len: body.length });
      writeResponse(c, encodeResponseBody({ action: 'none' }).body);
      return;
    }
    const call = makeCall(c, request);
    c.call = call;
    pending += 1;
    // Server time of the request phase ends here; onCall (the decision) is not the transport's cost.
    c.handlerMs += performance.now() - t0;
    try {
      onCall(call);
    } catch {
      log({ status: 'oncall-error', ...meta(request) });
      call.release();
    }
  }

  function onData(c: Conn, chunk: Buffer): void {
    // After the request is complete, extra bytes or a second REQUEST are ignored (one connection = one call).
    if (c.stage === 'pending' || c.stage === 'done') return;
    let t0 = performance.now();
    c.buf = c.buf.length === 0 ? chunk : Buffer.concat([c.buf, chunk]);

    if (c.stage === 'hello') {
      if (c.buf.length < HELLO_LEN) return;
      const nc = parseHello(c.buf);
      if (nc === null) {
        log({ status: 'hello-invalid' });
        drop(c);
        return;
      }
      c.helloAt = performance.now();
      c.nc = nc;
      c.ns = randomBytes(NONCE_LEN);
      c.buf = c.buf.subarray(HELLO_LEN);
      c.stage = 'request';
      arm(c, requestTimeoutMs, 'request', 'request-timeout');
      c.sock.write(buildChallenge(key, nc, c.ns));
      const t1 = performance.now();
      c.handlerMs += t1 - t0;
      t0 = t1;
    }

    // Here the stage is 'request' (HELLO just accepted or accepted earlier).
    if (c.buf.length < HEADER_LEN) return;
    const header = parseHeader(c.buf, T_REQUEST);
    if (header === null) {
      log({ status: 'request-header-invalid' });
      drop(c);
      return;
    }
    const nc = c.nc;
    const ns = c.ns;
    if (nc === null || ns === null || !macEqual(header.mac, clientMac(key, ns, nc))) {
      log({ status: 'client-hmac-mismatch' });
      drop(c);
      return;
    }
    if (header.len > MAX_REQUEST_BYTES) {
      log({ status: 'request-too-big', len: header.len });
      drop(c);
      return;
    }
    if (c.buf.length < HEADER_LEN + header.len) return;
    onRequestBody(c, Buffer.from(c.buf.subarray(HEADER_LEN, HEADER_LEN + header.len)), t0);
  }

  /** At the cap: drop the oldest connection without a pending call (unauthenticated or already answered). */
  function makeRoom(): boolean {
    if (conns.size < maxConnections) return true;
    for (const c of conns) {
      if (c.stage !== 'pending') {
        log({ status: 'connection-evicted' });
        drop(c);
        conns.delete(c);
        return true;
      }
    }
    return false;
  }

  function onConnection(sock: net.Socket): void {
    sock.on('error', () => {
      // Client went away mid-write (EPIPE/ECONNRESET): handled by 'close'.
    });
    if (closing) {
      sock.destroy();
      return;
    }
    if (!makeRoom()) {
      log({ status: 'connection-limit' });
      sock.destroy();
      return;
    }
    const c: Conn = {
      sock,
      acceptedAt: performance.now(),
      helloAt: 0,
      handlerMs: 0,
      stage: 'hello',
      buf: Buffer.alloc(0),
      nc: null,
      ns: null,
      timer: null,
      call: null,
    };
    conns.add(c);
    arm(c, helloTimeoutMs, 'hello', 'hello-timeout');
    sock.on('data', (chunk: Buffer) => {
      try {
        onData(c, chunk);
      } catch {
        log({ status: 'connection-error' });
        drop(c);
      }
    });
    sock.on('close', () => {
      clearTimer(c);
      conns.delete(c);
      // A connection closed before HELLO (e.g. the PowerShell ACL helper) is a normal close: not logged.
      c.call?.gone();
      c.stage = 'done';
    });
  }

  const server = net.createServer({ allowHalfOpen: false }, onConnection);

  let closed: Promise<void> | null = null;
  const api: PipeServer = {
    pipeName: opts.pipeName,
    get pendingCount() {
      return pending;
    },
    close(): Promise<void> {
      closed ??= new Promise<void>((done) => {
        closing = true;
        const started = performance.now();
        let finished = false;
        const finish = (): void => {
          if (finished) return;
          finished = true;
          clearTimeout(budget);
          for (const c of conns) c.sock.destroy();
          conns.clear();
          key.fill(0);
          log({ status: 'closed', ms: Math.round(performance.now() - started) });
          done();
        };
        const budget = setTimeout(finish, CLOSE_BUDGET_MS);
        server.close(() => {
          finish();
        });
        for (const c of [...conns]) {
          if (c.call !== null) c.call.release();
          else if (c.stage !== 'done') drop(c);
        }
      });
      return closed;
    },
  };

  return new Promise<PipeServer>((resolve, reject) => {
    const onListenError = (e: unknown): void => {
      const code = errorCode(e);
      key.fill(0);
      if (code === 'EADDRINUSE') {
        log({ status: 'pipe-in-use', code });
        reject(new PipeInUseError());
      } else {
        log({ status: 'listen-error', code });
        reject(new PipeServerError(code));
      }
    };
    server.once('error', onListenError);
    try {
      server.listen(opts.pipeName, () => {
        server.off('error', onListenError);
        server.on('error', (e: unknown) => {
          log({ status: 'server-error', code: errorCode(e) });
        });
        log({ status: 'listening' });
        resolve(api);
      });
    } catch (e) {
      onListenError(e);
    }
  });
}
