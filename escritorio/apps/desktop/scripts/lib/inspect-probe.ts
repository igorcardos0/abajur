// Probes a TCP port the way the SEC-053 test needs (task O4-IN-02.2, item 5): the Node inspector, if it ever opened,
// would listen on 127.0.0.1:<port> and answer `/json/version`. Pure of Electron; the orchestration (launch the exe
// with --inspect*, run this, kill the process) lives in the smoke. Tested by src/main/inspect-probe.test.ts.
import net from 'node:net';

export interface PortProbeResult {
  /** True if a TCP connection to the port ever succeeded in the window. */
  readonly everOpen: boolean;
  /** True if `http://127.0.0.1:<port>/json/version` answered (the inspector's HTTP endpoint). */
  readonly inspectorAnswered: boolean;
  readonly attempts: number;
  readonly firstOpenMs: number | null;
}

/** One TCP connect attempt to `127.0.0.1:port`; resolves true on connect, false on refusal/timeout. */
export function tcpConnectOnce(port: number, timeoutMs = 250): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (open: boolean): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      done(true);
    });
    socket.once('timeout', () => {
      done(false);
    });
    socket.once('error', () => {
      done(false);
    });
    socket.connect(port, '127.0.0.1');
  });
}

/** Queries the inspector's `/json/version`; true only if it answers with HTTP (any status). */
export async function queryInspectorVersion(port: number, timeoutMs = 1000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/json/version`, {
      signal: controller.signal,
    });
    await response.text().catch(() => '');
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export interface ProbePortOptions {
  readonly port: number;
  /** Total window (default 5 s). */
  readonly durationMs?: number;
  /** Gap between TCP attempts (default 100 ms). */
  readonly intervalMs?: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly connect?: (port: number) => Promise<boolean>;
  readonly queryVersion?: (port: number) => Promise<boolean>;
}

/**
 * Probes the port every `intervalMs` for `durationMs`. Stops early the first time the port opens (and then also asks
 * `/json/version`). On a hardened exe the port never opens, so it runs the whole window and returns `everOpen: false`.
 */
export async function probePort(options: ProbePortOptions): Promise<PortProbeResult> {
  const duration = options.durationMs ?? 5000;
  const interval = options.intervalMs ?? 100;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const connect = options.connect ?? ((port: number) => tcpConnectOnce(port));
  const queryVersion = options.queryVersion ?? ((port: number) => queryInspectorVersion(port));

  const start = now();
  let attempts = 0;
  while (now() - start < duration) {
    attempts++;
    const open = await connect(options.port);
    if (open) {
      const inspectorAnswered = await queryVersion(options.port);
      return { everOpen: true, inspectorAnswered, attempts, firstOpenMs: now() - start };
    }
    await sleep(interval);
  }
  return { everOpen: false, inspectorAnswered: false, attempts, firstOpenMs: null };
}
