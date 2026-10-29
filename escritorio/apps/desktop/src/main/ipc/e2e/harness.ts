// Harness of the end-to-end tests of the runtime (O2-BE-03c.3 §E): the REAL composition (`startRuntime`: ingestor in
// worker mode, transcripts, documents, API key store, hooks configuration, notifier, IPC) with fake Electron objects
// that behave like the real ones where the IPC layer looks (`senderFrame` of the app's main frame, `webContents.send`).
// No Electron, no window, no real profile: every path is under one temporary folder. No vitest import here, so the
// child process of the kill test (runtime-child.fixture.ts) uses it too.
import fs from 'node:fs';
import path from 'node:path';

import { createUuidV7Generator, ipcChannel, type IpcMethodName } from '@escritorio/contracts';

import type { NotificationFactoryLike } from '../../notifications/index.ts';
import type { SafeStorageLike } from '../../secrets/index.ts';
import { WORKER_ENTRY } from '../../ingest/test-support.ts';
import { startRuntime, type Runtime, type RuntimeOptions } from '../runtime.ts';
import type {
  BrowserWindowLike,
  IpcInvokeEventLike,
  IpcInvokeListener,
  MessageBoxOptionsLike,
  WebContentsLike,
  WebFrameLike,
} from '../types.ts';

export const APP_ORIGIN = 'app://escritorio';

export interface Push {
  readonly channel: string;
  readonly payload: unknown;
  /** `performance.now()` when the main called `webContents.send`. */
  readonly at: number;
}

export interface HarnessOptions {
  /**
   * Temporary root: `<root>\local` is LOCALAPPDATA, `<root>\claude` the Claude config folder, `<root>\profile` the
   * USERPROFILE (so `<root>\profile\.abajur` the hooks folder, USO-01), etc.
   */
  readonly root: string;
  readonly ingestMode?: 'worker' | 'inline';
  /** Called synchronously for every push (timing of RNF-02). */
  readonly onPush?: (push: Push) => void;
  /** Answer of the native confirmations (0 = confirm). Default 0. */
  readonly dialogResponse?: number;
  /** What the native folder picker returns (`pickProjectFolder`). Default: the user cancels. */
  readonly pickFolder?: string;
  /** Replaces options of `startRuntime` (control API, session host, hooks paths...). */
  readonly overrides?: Partial<RuntimeOptions>;
}

export interface Harness {
  readonly root: string;
  /** `<root>\local`: what LOCALAPPDATA is for the hook and for the app. */
  readonly localAppData: string;
  readonly dataDir: string;
  /** USO-01: `<root>\profile\.abajur` (what `%USERPROFILE%\.abajur` is for the hook and for the app). */
  readonly hooksDir: string;
  readonly databasePath: string;
  readonly runtime: Runtime;
  readonly pushes: Push[];
  /** Every diagnostic code and IPC log record the runtime produced (searched by the canary tests). */
  readonly logs: string[];
  readonly dialogs: MessageBoxOptionsLike[];
  /** `ipcRenderer.invoke` as the app's main frame would do it. */
  invoke(method: IpcMethodName, input?: unknown): Promise<unknown>;
  /** The same call from a frame at another origin (`https://evil.example`): must be rejected. */
  invokeFromOtherOrigin(method: IpcMethodName, input?: unknown): Promise<unknown>;
  /** The same call from another webContents (a second window, a devtools page...). */
  invokeFromOtherWebContents(method: IpcMethodName, input?: unknown): Promise<unknown>;
  stop(): Promise<void>;
}

/** Reversible stand-in for DPAPI: the ciphertext never contains the plaintext. */
export function fakeSafeStorage(): SafeStorageLike {
  const mask = (b: Uint8Array) => Buffer.from(b.map((x) => x ^ 0x5a));
  return {
    isAsyncEncryptionAvailable: () => Promise.resolve(true),
    encryptStringAsync: (plain) =>
      Promise.resolve(Buffer.concat([Buffer.from('E2E1'), mask(Buffer.from(plain))])),
    decryptStringAsync: (sealed) =>
      Promise.resolve({
        result: mask(sealed.subarray(4)).toString('utf8'),
        shouldReEncrypt: false,
      }),
  };
}

const NO_NOTIFICATIONS: NotificationFactoryLike = {
  isSupported: () => false,
  create: () => {
    throw new Error('not supported');
  },
};

function frame(url: string, processId: number, routingId: number): WebFrameLike {
  return { url, processId, routingId };
}

export async function startHarness(options: HarnessOptions): Promise<Harness> {
  const root = options.root;
  const localAppData = path.join(root, 'local');
  const dataDir = path.join(localAppData, 'Escritorio');
  const claudeDir = path.join(root, 'claude');
  const userData = path.join(root, 'userData');
  const profile = path.join(root, 'profile');
  const hooksDir = options.overrides?.hooksDir ?? path.join(profile, '.abajur');
  for (const dir of [localAppData, claudeDir, userData, profile])
    fs.mkdirSync(dir, { recursive: true });

  const pushes: Push[] = [];
  const logs: string[] = [];
  const dialogs: MessageBoxOptionsLike[] = [];
  const mainFrame = frame(`${APP_ORIGIN}/index.html`, 7, 1);
  const webContents: WebContentsLike = {
    mainFrame,
    isDestroyed: () => false,
    send: (channel, ...args) => {
      const push: Push = { channel, payload: args[0], at: performance.now() };
      pushes.push(push);
      options.onPush?.(push);
    },
  };
  const window: BrowserWindowLike = {
    webContents,
    isDestroyed: () => false,
    isFocused: () => true,
  };
  const otherContents: WebContentsLike = {
    mainFrame: frame(`${APP_ORIGIN}/index.html`, 9, 1),
    isDestroyed: () => false,
    send: () => undefined,
  };
  const handlers = new Map<string, IpcInvokeListener>();

  const runtime = await startRuntime({
    dataDir,
    hooksDir,
    ingestMode: options.ingestMode ?? 'worker',
    workerPath: WORKER_ENTRY,
    claudeConfigDir: claudeDir,
    hooks: {
      settingsPath: path.join(claudeDir, 'settings.json'),
      binDir: path.join(root, 'bin'),
      appExePath: path.join(root, 'app', 'Escritorio.exe'),
    },
    electron: {
      ipcMain: {
        handle: (channel, listener) => {
          handlers.set(channel, listener);
        },
        removeHandler: (channel) => {
          handlers.delete(channel);
        },
      },
      dialog: {
        showMessageBox: (_w, box) => {
          dialogs.push(box);
          return Promise.resolve({ response: options.dialogResponse ?? 0 });
        },
        showOpenDialog: () =>
          Promise.resolve(
            options.pickFolder === undefined
              ? { canceled: true, filePaths: [] }
              : { canceled: false, filePaths: [options.pickFolder] },
          ),
      },
      shell: { openExternal: () => Promise.resolve() },
      safeStorage: fakeSafeStorage(),
      notifications: NO_NOTIFICATIONS,
    },
    getMainWindow: () => window,
    isWindowFocused: () => true,
    focusWindow: () => undefined,
    allowedOrigins: [APP_ORIGIN],
    settingsDir: userData,
    electronSupport: 'supported',
    getControlApi: () => undefined,
    env: { USERPROFILE: profile, CLAUDE_CONFIG_DIR: claudeDir },
    newId: createUuidV7Generator(),
    warn: (code) => logs.push(code),
    ipcLog: (r) => logs.push(`${r.method} ${r.code}`),
    ...options.overrides,
  });

  async function call(
    event: IpcInvokeEventLike,
    method: IpcMethodName,
    input: unknown,
  ): Promise<unknown> {
    const handler = handlers.get(ipcChannel(method));
    if (handler === undefined) throw new Error(`no handler for ${method}`);
    return input === undefined ? handler(event) : handler(event, input);
  }

  return {
    root,
    localAppData,
    dataDir,
    hooksDir,
    databasePath: path.join(dataDir, 'escritorio.db'),
    runtime,
    pushes,
    logs,
    dialogs,
    invoke: (method, input) => call({ sender: webContents, senderFrame: mainFrame }, method, input),
    invokeFromOtherOrigin: (method, input) =>
      call(
        { sender: webContents, senderFrame: { ...mainFrame, url: 'https://evil.example/x' } },
        method,
        input,
      ),
    invokeFromOtherWebContents: (method, input) =>
      call({ sender: otherContents, senderFrame: otherContents.mainFrame }, method, input),
    stop: () => runtime.dispose(),
  };
}
