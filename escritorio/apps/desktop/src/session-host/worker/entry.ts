// Entry of the session-host utilityProcess (bundled as `dist/session-host/index.mjs`). The ONLY file of the host that
// touches `process.parentPort`, typed locally here: nothing in `worker/` imports `electron`.
//
//   parentPort 'message' { data: {v:1,type:'attach'}, ports: [port] }  ->  port.start()  ->  `ready`  ->  host core
//
// Anything but a valid `attach` with exactly one port is ignored (the main times out and kills the process). The
// first valid attach wins; later ones are ignored. Uncaught errors end the host with `fatal` + `exited(1)`.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { uuidv7 } from '@escritorio/contracts';

import type { HostPort } from '../manager.ts';
import { resolveBundledClaudeExecutable } from '../options.ts';
import { parseAttachMessage, PROTOCOL_VERSION } from '../protocol.ts';
import {
  createSessionHostWorker,
  type SessionHostWorker,
  type SessionHostWorkerDeps,
} from './host.ts';

/** The slice of Electron's `MessagePortMain` used here. */
export interface WorkerMessagePort {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): unknown;
  start(): void;
  close(): void;
}

/** The slice of Electron's `process.parentPort` used here. */
export interface ParentPortLike {
  on(
    event: 'message',
    listener: (event: { data: unknown; ports: readonly unknown[] }) => void,
  ): unknown;
}

export interface WorkerEntryDeps {
  readonly parentPort: ParentPortLike;
  /** Builds the core once the port is known (tests inject a fake SDK here). */
  readonly createWorker: (port: HostPort) => SessionHostWorker;
}

function isWorkerPort(value: unknown): value is WorkerMessagePort {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Record<string, unknown>;
  return (
    typeof p.postMessage === 'function' &&
    typeof p.on === 'function' &&
    typeof p.start === 'function' &&
    typeof p.close === 'function'
  );
}

/** Adapts a `MessagePortMain` to the `HostPort` the core uses (`data` unwrapped, started once). */
export function adaptWorkerPort(port: WorkerMessagePort): HostPort {
  return {
    postMessage: (message) => {
      port.postMessage(message);
    },
    on: (_event, listener) => {
      port.on('message', (event) => {
        listener(event.data);
      });
    },
    close: () => {
      port.close();
    },
  };
}

/**
 * Waits for the `attach` on the parent port, starts the port, answers `ready` and installs the host. Resolves with
 * the worker once attached (never rejects).
 */
export function attachWorker(deps: WorkerEntryDeps): Promise<SessionHostWorker> {
  return new Promise((resolve) => {
    let attached = false;
    deps.parentPort.on('message', (event) => {
      if (attached) return;
      if (!parseAttachMessage(event.data).ok) return;
      const raw = event.ports.length === 1 ? event.ports[0] : undefined;
      if (!isWorkerPort(raw)) return;
      attached = true;
      const port = adaptWorkerPort(raw);
      // Listener first (the core installs it), then start: a MessagePortMain queues until started.
      const worker = deps.createWorker(port);
      raw.start();
      port.postMessage({ v: PROTOCOL_VERSION, type: 'ready' });
      resolve(worker);
    });
  });
}

/** Minimal process surface for the crash guards. */
export interface ProcessLike {
  on(event: 'uncaughtException' | 'unhandledRejection', listener: () => void): unknown;
}

/** On an uncaught error the host reports `fatal` (no detail) and exits 1 instead of dying silently. */
export function installCrashGuards(
  proc: ProcessLike,
  current: () => SessionHostWorker | undefined,
  exit: (code: number) => void,
): void {
  const onCrash = (): void => {
    const worker = current();
    if (worker === undefined) exit(1);
    else worker.crash();
  };
  proc.on('uncaughtException', onCrash);
  proc.on('unhandledRejection', onCrash);
}

/** Delay between `exited` and `process.exit`, so the last messages leave the port. */
const EXIT_DELAY_MS = 100;

function realDeps(port: HostPort): SessionHostWorkerDeps {
  return {
    port,
    query,
    now: Date.now,
    uuid: uuidv7,
    exit: (code) => {
      setTimeout(() => process.exit(code), EXIT_DELAY_MS);
    },
    sourceEnv: process.env,
    resolveBundled: resolveBundledClaudeExecutable,
  };
}

function readParentPort(): ParentPortLike | undefined {
  // Electron adds `parentPort` to `process` inside a utilityProcess; it is absent under plain Node and Vitest.
  const candidate = (process as unknown as { parentPort?: unknown }).parentPort;
  if (typeof candidate !== 'object' || candidate === null) return undefined;
  return typeof (candidate as { on?: unknown }).on === 'function'
    ? (candidate as ParentPortLike)
    : undefined;
}

const parentPort = readParentPort();
if (parentPort !== undefined) {
  let worker: SessionHostWorker | undefined;
  installCrashGuards(
    process,
    () => worker,
    (code) => process.exit(code),
  );
  void attachWorker({
    parentPort,
    createWorker: (port) => createSessionHostWorker(realDeps(port)),
  }).then((w) => {
    worker = w;
  });
}
