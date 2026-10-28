// Bridge between the Electron main process and the session host (O2-BE-03a). It wires the manager and the typed
// API, and holds the ONLY code of the session host that touches Electron: `initSessionHostBridge` loads
// `electron` with a dynamic `import()` and adapts `utilityProcess` / `MessageChannelMain` to the small
// `ForkFn` / `HostPort` interfaces the manager uses. Everything else is unit-tested without Electron.
//
// Wiring (O2-BE-03c, `src/main/index.ts`): after `app.whenReady()`, call `initSessionHostBridge({ getApiKey,
// logger })`, pass `bridge.api` to the IPC handlers, forward `bridge.subscribe(...)` events to the ingestion
// pipeline, and `await bridge.dispose()` on `before-quit` (SR-095). This file does not register anything on
// `app` by itself.
import path from 'node:path';

import { uuidv7, type Unsubscribe } from '@escritorio/contracts';

import { createSessionHostApi, type SessionHostApi } from '../session-host/api.ts';
import type { SourceEnv } from '../session-host/env.ts';
import type { Logger } from '../session-host/logger.ts';
import {
  createSessionHostManager,
  type ForkFn,
  type HostChannel,
  type HostPort,
  type ManagerListener,
  type SessionHostManager,
  type SessionHostManagerDeps,
  type SessionHostTestHooks,
  type SessionInfo,
} from '../session-host/manager.ts';
import { resolveTestSessionHost } from './env.ts';

export interface SessionHostBridge {
  /** Typed, validated API for the IPC handlers. */
  readonly api: SessionHostApi;
  /** Events of every hosted session (`event`, `interaction`, `status`...); returns the unsubscribe. */
  readonly subscribe: (listener: ManagerListener) => Unsubscribe;
  /** Sessions known to the manager (used to count the ones still on a replaced API key, SR-101). */
  readonly list: () => readonly SessionInfo[];
  /** App shutdown: stops all sessions in parallel within a time limit and kills what is left. */
  readonly dispose: () => Promise<void>;
}

/** Testable core: every dependency injected. */
export function createSessionHostBridge(deps: SessionHostManagerDeps): SessionHostBridge {
  const manager: SessionHostManager = createSessionHostManager(deps);
  return {
    api: createSessionHostApi(manager),
    subscribe: (listener) => manager.subscribe(listener),
    list: () => manager.list(),
    dispose: () => manager.dispose(),
  };
}

// ---------------------------------------------------------------------------- Electron adapters

/** The slice of `MessagePortMain` the adapter uses. */
export interface MessagePortMainLike {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): unknown;
  start(): void;
  close(): void;
}

/** The slice of `UtilityProcess` the adapter uses. */
export interface UtilityProcessLike {
  readonly stdout: { resume(): unknown } | null;
  readonly stderr: { resume(): unknown } | null;
  postMessage(message: unknown, transfer?: MessagePortMainLike[]): void;
  kill(): boolean;
  on(event: 'exit', listener: (code: number) => void): unknown;
  on(event: 'error', listener: () => void): unknown;
}

/** The slice of the `electron` module the adapter uses. */
export interface ElectronLike {
  /** `app.isPackaged` gates the test switches; a module without `app` counts as packaged (fail closed). */
  readonly app?: { readonly isPackaged: boolean };
  readonly utilityProcess: {
    fork(
      modulePath: string,
      args: string[],
      options: { env: Record<string, string>; serviceName: string; stdio: 'pipe' },
    ): UtilityProcessLike;
  };
  readonly MessageChannelMain: new () => {
    readonly port1: MessagePortMainLike;
    readonly port2: MessagePortMainLike;
  };
}

function adaptPort(port: MessagePortMainLike): HostPort {
  let started = false;
  return {
    postMessage: (message) => {
      port.postMessage(message);
    },
    on: (_event, listener) => {
      port.on('message', (event) => {
        listener(event.data);
      });
      // A MessagePortMain delivers nothing until started, and only after a listener is attached.
      if (!started) {
        started = true;
        port.start();
      }
    },
    close: () => {
      port.close();
    },
  };
}

/** Adapts `utilityProcess.fork` and `MessageChannelMain` to the manager's interfaces. */
export function createElectronAdapters(electron: ElectronLike): {
  readonly fork: ForkFn;
  readonly createChannel: () => HostChannel;
} {
  return {
    fork: ({ workerPath, env, serviceName }) => {
      // `stdio: "pipe"` and then drained and thrown away: the child's raw output may contain anything and is
      // never logged (SR-102). The `env` is the explicit allowlist (SR-099).
      const child = electron.utilityProcess.fork(workerPath, [], {
        env,
        serviceName,
        stdio: 'pipe',
      });
      child.stdout?.resume();
      child.stderr?.resume();
      // Electron emits `error` for fatal V8 errors, then `exit`; an unhandled `error` would throw.
      child.on('error', () => undefined);
      return {
        postMessage: (message, transfer) => {
          child.postMessage(message, transfer as MessagePortMainLike[] | undefined);
        },
        kill: () => child.kill(),
        on: (_event, listener) => {
          child.on('exit', listener);
        },
      };
    },
    createChannel: () => {
      const channel = new electron.MessageChannelMain();
      return { port1: adaptPort(channel.port1), port2: channel.port2 };
    },
  };
}

export interface InitSessionHostBridgeOptions {
  /** Decrypts the stored API key on demand (`safeStorage`, another task); `null` when none. */
  readonly getApiKey: () => Promise<string | null>;
  /** The app's logger (structured, allowlisted fields: the bridge sanitises again). */
  readonly logger: Logger;
  /** Bundled host entry. Default: `dist/session-host/index.mjs`, next to `dist/main/index.mjs`. */
  readonly workerPath?: string;
  /** Environment to take the allowlist from. Default: `process.env`. */
  readonly env?: SourceEnv;
  readonly maxSessions?: number;
  readonly ackTimeoutMs?: number;
  readonly exitGraceMs?: number;
  readonly disposeTimeoutMs?: number;
  /** Test seam: where `electron` comes from. Default: `import("electron")`. */
  readonly loadElectron?: () => Promise<ElectronLike>;
  /** Default `electron.app.isPackaged` (`true` when unknown). Only gates the test switches below. */
  readonly isPackaged?: boolean;
}

/**
 * The test switches of the session host (QA-211), decided HERE, in the main: `ESCRITORIO_TEST_SDK_SCRIPT` and
 * `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS` count only when the app is not packaged and the test window is hidden.
 * Ignored variables are logged by name and reason, never by value. An invalid value with the switches active throws
 * (the bridge does not start: a test that asked for the scripted SDK never falls back to the real one).
 */
export function resolveSessionHostTestHooks(
  env: SourceEnv,
  isPackaged: boolean,
  logger: Logger,
): SessionHostTestHooks | undefined {
  const resolved = resolveTestSessionHost(env, isPackaged);
  for (const ignored of resolved.ignored) {
    logger.warn('test_switch_ignored', { kind: ignored.variable, code: ignored.reason });
  }
  const hooks: { sdkScriptPath?: string; interactionTimeoutMs?: number } = {};
  if (resolved.sdkScriptPath !== undefined) {
    hooks.sdkScriptPath = resolved.sdkScriptPath;
    // A warning on purpose: a scripted SDK must never go unnoticed in a log. The path itself is not logged.
    logger.warn('test_sdk_script_enabled', { kind: 'sdk_script' });
  }
  if (resolved.interactionTimeoutMs !== undefined) {
    hooks.interactionTimeoutMs = resolved.interactionTimeoutMs;
    logger.warn('test_interaction_timeout_enabled', {
      kind: 'interaction_timeout',
      durationMs: resolved.interactionTimeoutMs,
    });
  }
  return Object.keys(hooks).length === 0 ? undefined : hooks;
}

/** Layout of `dist/`: the main bundle is `dist/main/index.mjs`, the host entry `dist/session-host/index.mjs`. */
export function defaultWorkerPath(mainDir: string): string {
  return path.join(mainDir, '..', 'session-host', 'index.mjs');
}

async function loadElectronModule(): Promise<ElectronLike> {
  // Checked at compile time: the real module satisfies the slice of it the adapters use.
  const electron: ElectronLike = await import('electron');
  return electron;
}

/**
 * Production entry: loads Electron lazily, so nothing else in the session host depends on it. Must be called
 * after `app.whenReady()` (`utilityProcess.fork` requires it).
 */
export async function initSessionHostBridge(
  options: InitSessionHostBridgeOptions,
): Promise<SessionHostBridge> {
  const electron = await (options.loadElectron ?? loadElectronModule)();
  const adapters = createElectronAdapters(electron);
  const env = options.env ?? process.env;
  const testHooks = resolveSessionHostTestHooks(
    env,
    options.isPackaged ?? electron.app?.isPackaged ?? true,
    options.logger,
  );
  return createSessionHostBridge({
    ...adapters,
    getApiKey: options.getApiKey,
    workerPath: options.workerPath ?? defaultWorkerPath(import.meta.dirname),
    env,
    ...(testHooks === undefined ? {} : { testHooks }),
    now: Date.now,
    uuid: uuidv7,
    logger: options.logger,
    ...(options.maxSessions === undefined ? {} : { maxSessions: options.maxSessions }),
    ...(options.ackTimeoutMs === undefined ? {} : { ackTimeoutMs: options.ackTimeoutMs }),
    ...(options.exitGraceMs === undefined ? {} : { exitGraceMs: options.exitGraceMs }),
    ...(options.disposeTimeoutMs === undefined ? {} : { disposeTimeoutMs: options.disposeTimeoutMs }),
  });
}
