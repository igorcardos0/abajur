// ControlTransport over an Electron utilityProcess + MessageChannelMain. The Electron modules are injected (index.ts
// passes the real ones; the unit test passes fakes), so nothing here runs Electron by itself.
//
// - fork(<dist>/control-server.mjs) with a minimal environment allowlist and stdio ignored;
// - `init` (with the key) goes on the parentPort together with port2; everything else travels on port1;
// - restart with backoff on a crash (createRestartPolicy: 5 restarts in 60 s, then `failed`); no restart on the exit
//   codes of NO_RESTART_EXIT_CODES (pipe in use, invalid init);
// - `before-quit`: the quit is delayed until the server released every held call (shutdown, ≤ 1 s), then resumed.
import { existsSync } from 'node:fs';

import type { CtlKeyStatus } from '../key/ctl-key.ts';
import {
  HostCommandSchema,
  HostInitSchema,
  NO_RESTART_EXIT_CODES,
  TRANSPORT_COMMAND_ID,
  type HostCommand,
  type HostInit,
} from '../host/port-protocol.ts';
import { createRestartPolicy, type RestartPolicy } from './restart-policy.ts';
import { createEmitter, type ControlTransport, type TransportEvent } from './transport.ts';

/** Environment variables the control server may see (nothing else from the main's environment). */
export const CONTROL_ENV_ALLOWLIST = [
  'SystemRoot',
  'windir',
  'LOCALAPPDATA',
  'TEMP',
  'TMP',
  'USERNAME',
  'USERDOMAIN',
] as const;

export interface PortLike {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): unknown;
  start(): void;
  close(): void;
}
export interface ChildLike {
  postMessage(message: unknown, transfer?: PortLike[]): void;
  once(event: 'exit', listener: (code: number) => void): unknown;
  kill(): boolean;
}
export interface ElectronLike {
  readonly utilityProcess: {
    fork(
      modulePath: string,
      args: string[],
      options: { serviceName: string; env: Record<string, string>; stdio: 'ignore' },
    ): ChildLike;
  };
  readonly createChannel: () => { port1: PortLike; port2: PortLike };
  readonly app: {
    on(event: 'before-quit', listener: (event: { preventDefault(): void }) => void): unknown;
    quit(): void;
  };
}

export interface PreparedControl {
  readonly init: HostInit;
  readonly keyStatus: CtlKeyStatus | null;
}

export interface ElectronTransportOptions {
  readonly electron: ElectronLike;
  /** Absolute path of the bundled utility entry (dist/main/control-server.mjs). */
  readonly entryPath: string;
  /** Data dirs, SID, pipe name and key; runs once (on the first start). */
  readonly prepare: () => Promise<PreparedControl>;
  readonly env?: NodeJS.ProcessEnv;
  readonly restartPolicy?: RestartPolicy;
  readonly fileExists?: (file: string) => boolean;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code;
    if (typeof code === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(code)) return code;
  }
  return 'setup_failed';
}

export function minimalEnv(source: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of CONTROL_ENV_ALLOWLIST) {
    const value = source[name];
    if (typeof value === 'string' && value.length > 0) env[name] = value;
  }
  return env;
}

export function createElectronTransport(opts: ElectronTransportOptions): ControlTransport {
  const { electron } = opts;
  const emitter = createEmitter<TransportEvent>();
  const policy = opts.restartPolicy ?? createRestartPolicy();
  const fileExists = opts.fileExists ?? existsSync;
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h: unknown) => {
    clearTimeout(h as ReturnType<typeof setTimeout>);
  });

  let prepared: PreparedControl | undefined;
  let started = false;
  let stopping = false;
  let attempt = 0;
  let child: ChildLike | undefined;
  let port: PortLike | undefined;
  let restartTimer: unknown;
  let exitWaiters: (() => void)[] = [];
  let quitting = false;
  /** Read through a function: `stopping` changes while launch() awaits. */
  const isStopping = (): boolean => stopping;

  function fail(code: string): void {
    emitter.emit({ type: 'failed', code });
  }

  async function launch(): Promise<void> {
    if (stopping) return;
    attempt += 1;
    emitter.emit({ type: 'starting', attempt });
    if (prepared === undefined) {
      try {
        prepared = await opts.prepare();
      } catch (error) {
        fail(errorCode(error));
        return;
      }
      if (!HostInitSchema.safeParse(prepared.init).success) {
        prepared = undefined;
        fail('init_invalid');
        return;
      }
      emitter.emit({ type: 'setup', keyStatus: prepared.keyStatus });
    }
    if (isStopping()) return;
    if (!fileExists(opts.entryPath)) {
      fail('control_entry_missing');
      return;
    }
    let proc: ChildLike;
    let channel: { port1: PortLike; port2: PortLike };
    try {
      proc = electron.utilityProcess.fork(opts.entryPath, [], {
        serviceName: 'escritorio-control',
        env: minimalEnv(opts.env ?? process.env),
        stdio: 'ignore',
      });
      channel = electron.createChannel();
    } catch (error) {
      fail(errorCode(error));
      return;
    }
    child = proc;
    port = channel.port1;
    const myPort = channel.port1;
    myPort.on('message', (event) => {
      if (child === proc) emitter.emit({ type: 'message', data: event.data });
    });
    myPort.start();
    proc.once('exit', (code) => {
      onExit(proc, myPort, code);
    });
    try {
      proc.postMessage(prepared.init, [channel.port2]);
    } catch {
      proc.kill();
    }
  }

  function onExit(proc: ChildLike, exitedPort: PortLike, code: number): void {
    if (child !== proc) return;
    child = undefined;
    port = undefined;
    try {
      exitedPort.close();
    } catch {
      // ignore
    }
    const waiters = exitWaiters;
    exitWaiters = [];
    for (const w of waiters) w();
    if (stopping) {
      emitter.emit({ type: 'exited', code, willRestart: false });
      return;
    }
    if (NO_RESTART_EXIT_CODES.has(code)) {
      emitter.emit({ type: 'exited', code, willRestart: false });
      return;
    }
    const delay = policy.next();
    if (delay === null) {
      emitter.emit({ type: 'exited', code, willRestart: false });
      fail('restart_limit');
      return;
    }
    emitter.emit({ type: 'exited', code, willRestart: true });
    restartTimer = setTimer(() => {
      restartTimer = undefined;
      void launch();
    }, delay);
  }

  function shutdown(timeoutMs = 1_000): Promise<void> {
    stopping = true;
    if (restartTimer !== undefined) {
      clearTimer(restartTimer);
      restartTimer = undefined;
    }
    const proc = child;
    if (proc === undefined) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimer(timer);
        resolve();
      };
      exitWaiters.push(finish);
      const timer = setTimer(() => {
        try {
          proc.kill();
        } catch {
          // ignore
        }
        finish();
      }, timeoutMs);
      try {
        port?.postMessage({ type: 'command', id: TRANSPORT_COMMAND_ID, cmd: 'shutdown', args: {} });
      } catch {
        proc.kill();
      }
    });
  }

  electron.app.on('before-quit', (event) => {
    if (quitting || child === undefined) return;
    quitting = true;
    event.preventDefault();
    void shutdown(1_000).finally(() => {
      electron.app.quit();
    });
  });

  return {
    start() {
      if (started) return;
      started = true;
      void launch();
    },
    send(command: HostCommand) {
      if (port === undefined || stopping) return false;
      if (!HostCommandSchema.safeParse(command).success) return false;
      try {
        port.postMessage(command);
        return true;
      } catch {
        return false;
      }
    },
    subscribe: (listener) => emitter.subscribe(listener),
    shutdown,
  };
}
