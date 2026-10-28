// Node client of the control protocol, for tests only: right or wrong key, invalid HELLO, oversized request, holding a
// connection, sending garbage. Not used in production.
import { randomBytes } from 'node:crypto';
import net from 'node:net';

import {
  buildHello,
  buildRequest,
  CHALLENGE_LEN,
  clientMac,
  HEADER_LEN,
  macEqual,
  NONCE_LEN,
  parseChallenge,
  parseHeader,
  responseMac,
  serverMac,
  T_RESPONSE,
} from '../protocol/frames.ts';

export class RawConnection {
  readonly socket: net.Socket;
  private buf: Buffer = Buffer.alloc(0);
  private waiters: (() => void)[] = [];
  private isClosed = false;
  readonly closed: Promise<void>;

  constructor(socket: net.Socket) {
    this.socket = socket;
    socket.on('data', (d: Buffer) => {
      this.buf = Buffer.concat([this.buf, d]);
      this.wake();
    });
    socket.on('error', () => {
      // Server closing the pipe under us is an expected outcome in these tests.
    });
    this.closed = new Promise((resolve) => {
      socket.once('close', () => {
        this.isClosed = true;
        this.wake();
        resolve();
      });
    });
  }

  private wake(): void {
    for (const w of this.waiters.splice(0)) w();
  }

  get received(): Buffer {
    return this.buf;
  }

  get hasClosed(): boolean {
    return this.isClosed;
  }

  write(data: Uint8Array): void {
    if (!this.socket.destroyed) this.socket.write(data);
  }

  /** Resolves with the first `n` bytes received, or null if the connection closed (or `ms` passed) before that. */
  async waitBytes(n: number, ms = 5_000): Promise<Buffer | null> {
    const deadline = performance.now() + ms;
    while (this.buf.length < n) {
      if (this.isClosed) return null;
      const left = deadline - performance.now();
      if (left <= 0) return null;
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, left);
        this.waiters.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    return this.buf.subarray(0, n);
  }

  /** Waits for the close; true if it happened within `ms`. */
  async waitClosed(ms = 5_000): Promise<boolean> {
    if (this.isClosed) return true;
    let t: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      t = setTimeout(() => {
        resolve(false);
      }, ms);
    });
    const r = await Promise.race([this.closed.then(() => true as const), timeout]);
    clearTimeout(t);
    return r;
  }

  destroy(): void {
    this.socket.destroy();
  }
}

/** Opens a connection (retrying on ERROR_PIPE_BUSY until `timeoutMs`). */
export async function connectRaw(pipeName: string, timeoutMs = 5_000): Promise<RawConnection> {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    try {
      const sock = await new Promise<net.Socket>((resolve, reject) => {
        const s = net.connect(pipeName);
        s.once('connect', () => {
          s.off('error', reject);
          resolve(s);
        });
        s.once('error', reject);
      });
      return new RawConnection(sock);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (
        performance.now() > deadline ||
        (code !== 'EBUSY' && code !== 'EAGAIN' && code !== 'ENOENT')
      )
        throw e;
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

export interface RawCallOptions {
  /** MAC key used by this client (a wrong one simulates a client without the key). Defaults to the real key. */
  readonly clientKey?: Uint8Array;
  /** Replaces the computed client MAC. */
  readonly mac?: Uint8Array;
  /** Declared length in the REQUEST header (defaults to the body length). */
  readonly declaredLen?: number;
  /** Bytes appended after the REQUEST (must be ignored by the server). */
  readonly trailing?: Uint8Array;
  /** How long to wait for the response. */
  readonly responseTimeoutMs?: number;
  /** An already open connection (e.g. to hold several calls). */
  readonly conn?: RawConnection;
}

export interface RawCallResult {
  readonly conn: RawConnection;
  /** The server MAC of the CHALLENGE verified with `key`. */
  readonly challengeOk: boolean;
  /** Response body (UTF-8) with a valid MAC, or null. */
  readonly body: string | null;
  /** Response received but its MAC did not verify. */
  readonly responseMacBad: boolean;
  /** The connection closed without any response bytes. */
  readonly closedWithoutResponse: boolean;
}

/** Full handshake + one request; `key` is the server key (to verify CHALLENGE/RESPONSE MACs). */
export async function rawCall(
  pipeName: string,
  key: Uint8Array,
  request: object | string | Uint8Array,
  opts: RawCallOptions = {},
): Promise<RawCallResult> {
  const conn = opts.conn ?? (await connectRaw(pipeName));
  const nc = randomBytes(NONCE_LEN);
  conn.write(buildHello(nc));
  const ch = await conn.waitBytes(CHALLENGE_LEN);
  const parsed = ch === null ? null : parseChallenge(ch);
  if (parsed === null) {
    return {
      conn,
      challengeOk: false,
      body: null,
      responseMacBad: false,
      closedWithoutResponse: true,
    };
  }
  const challengeOk = macEqual(parsed.mac, serverMac(key, nc, parsed.ns));
  const json =
    request instanceof Uint8Array
      ? Buffer.from(request)
      : Buffer.from(typeof request === 'string' ? request : JSON.stringify(request), 'utf8');
  const mac = opts.mac ?? clientMac(opts.clientKey ?? key, parsed.ns, nc);
  conn.write(buildRequest(mac, json, opts.declaredLen ?? json.length));
  if (opts.trailing !== undefined) conn.write(opts.trailing);
  const start = CHALLENGE_LEN;
  const header = await conn.waitBytes(start + HEADER_LEN, opts.responseTimeoutMs ?? 5_000);
  if (header === null) {
    const closedWithoutResponse = conn.received.length <= start;
    return { conn, challengeOk, body: null, responseMacBad: false, closedWithoutResponse };
  }
  const h = parseHeader(header.subarray(start), T_RESPONSE);
  if (h === null)
    return { conn, challengeOk, body: null, responseMacBad: true, closedWithoutResponse: false };
  const all = await conn.waitBytes(start + HEADER_LEN + h.len, opts.responseTimeoutMs ?? 5_000);
  if (all === null)
    return { conn, challengeOk, body: null, responseMacBad: true, closedWithoutResponse: false };
  const body = all.subarray(start + HEADER_LEN, start + HEADER_LEN + h.len);
  const ok = macEqual(h.mac, responseMac(key, nc, parsed.ns, body));
  return {
    conn,
    challengeOk,
    body: ok ? body.toString('utf8') : null,
    responseMacBad: !ok,
    closedWithoutResponse: false,
  };
}

/** Starts a call and returns once the request is written (the response is awaited by the caller with `result`). */
export function startRawCall(
  pipeName: string,
  key: Uint8Array,
  request: object | string,
  opts: RawCallOptions = {},
): Promise<RawCallResult> {
  return rawCall(pipeName, key, request, { responseTimeoutMs: 30_000, ...opts });
}

/** A request body exactly as the exe sends it. */
export function wireRequest(p: {
  session_id: string;
  agent_id?: string | null;
  agent_type?: string | null;
  tool_name?: string | null;
  tool_use_id?: string | null;
}): object {
  return {
    v: 1,
    hook_event_name: 'PreToolUse',
    session_id: p.session_id,
    agent_id: p.agent_id ?? null,
    agent_type: p.agent_type ?? null,
    tool_name: p.tool_name ?? 'Bash',
    tool_use_id: p.tool_use_id ?? 'toolu_raw',
    truncated: false,
    stdin_bytes: 100,
  };
}
