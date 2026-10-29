// Production adapter of the main runtime (O2-BE-03c.3): the only file of the composition that imports `electron`. It
// resolves the paths of the real app and hands Electron's objects to `startRuntime` (runtime.ts), then owns the
// shutdown:
//   - closing the window waits for nothing: the shutdown runs on `will-quit`, after every window is gone;
//   - one idempotent routine (`preventDefault`, then `runtime.dispose()`, then `app.quit()` again) with a ceiling of
//     SHUTDOWN_LIMIT_MS, after which `app.exit(0)` (nothing is lost: the spool checkpoint only moves after a commit).
// Called from main/index.ts after `app.whenReady()`, the window and `registerControl()`. Never throws.
//
// QA-212: `prepareRuntime()` runs BEFORE the window is created: it registers every invoke channel at once through an
// IPC gate (ipc-gate.ts), so a call the renderer makes while the runtime is still starting waits for it (with a
// deadline) instead of failing with "No handler registered". Boot timings are logged without data:
// `[boot] ipc_registered +<ms>ms` and `[boot] runtime_ready +<ms>ms` (ms since the process started).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import {
  app,
  dialog,
  ipcMain,
  Notification,
  safeStorage,
  shell,
  type BrowserWindow,
} from 'electron';

import { createUuidV7Generator, ipcChannel } from '@escritorio/contracts';

import { attachCloseGuard } from '../close-guard.ts';
import { getControlApi, resolveControlDataDir } from '../control/index.ts';
import { resolveHideWindow, type RendererTarget } from '../env.ts';
import { resolveHooksLocation } from '../hooks-config/index.ts';
import { resolveHooksDataPaths, type HooksDataPaths } from '../hooks-data.ts';
import { resolveMigrationsDir } from '../migrations-dir.ts';
import type { NotificationFactoryLike } from '../notifications/index.ts';
import { initSessionHostBridge } from '../session-host-bridge.ts';
import { createIpcGate, type IpcGate } from './ipc-gate.ts';
import { INVOKE_METHODS } from './register.ts';
import { startRuntime, type Runtime } from './runtime.ts';
import { APP_DISPLAY_NAME, CANCEL_LABEL, c13CloseWithSessions } from './texts.ts';

/** Ceiling of the whole shutdown (host 15 s and ingestor 15 s each have their own limit inside). */
export const SHUTDOWN_LIMIT_MS = 20_000;
/** Bundle of the ingestor worker, next to the main bundle (dist/main/index.mjs -> dist/main/ingest-worker.mjs). */
export const INGEST_WORKER_FILE = 'ingest-worker.mjs';

function warn(code: string): void {
  console.warn(`[runtime] ${code}`);
}

/** `[boot] <step> +<ms>ms`: milliseconds since the process started; no data. */
function bootLog(step: 'ipc_registered' | 'runtime_ready' | 'runtime_failed'): void {
  console.warn(`[boot] ${step} +${String(Math.round(performance.now()))}ms`);
}

export interface PreparedRuntime {
  /** Starts the runtime on the window (its IPC dispatcher replaces the gate's waiting answers). */
  start(input: { readonly target: RendererTarget; readonly window: BrowserWindow }): void;
  /** No runtime will come (no window): early calls answer `HOST_UNAVAILABLE` and the handlers are removed at quit. */
  abort(): void;
}

/**
 * Registers every invoke channel before the window loads (QA-212). Call after `app.whenReady()` and before
 * `createMainWindow`; then `start` once the window exists.
 */
export function prepareRuntime(): PreparedRuntime {
  const gate = createIpcGate({
    ipcMain,
    channels: INVOKE_METHODS.map((m) => ipcChannel(m)),
    newId: createUuidV7Generator(),
    warn,
  });
  bootLog('ipc_registered');
  let used = false;
  return {
    start(input) {
      if (used) return;
      used = true;
      registerRuntime({ ...input, gate });
    },
    abort() {
      if (used) return;
      used = true;
      gate.fail();
      app.on('will-quit', () => {
        gate.dispose();
      });
    },
  };
}

function isAbsoluteLocal(value: string | undefined): value is string {
  return value !== undefined && path.win32.isAbsolute(value) && !/^[\\/]{2}/.test(value);
}

/** dist/migrations (built by scripts/copy-migrations.ts); not packaged, the sources of @escritorio/db as fallback. */
function migrationsDir(): string | undefined {
  const built = resolveMigrationsDir(app.getAppPath());
  if (existsSync(built)) return built;
  if (!app.isPackaged) {
    const sources = path.resolve(
      app.getAppPath(),
      '..',
      '..',
      'packages',
      'db',
      'src',
      'migrations',
    );
    if (existsSync(sources)) return sources;
  }
  warn('migrations_dir_missing');
  return undefined;
}

/** `CLAUDE_CONFIG_DIR` (absolute) or `%USERPROFILE%\.claude`: only read, never written. */
function claudeConfigDir(): string {
  const configured = process.env.CLAUDE_CONFIG_DIR?.trim();
  if (isAbsoluteLocal(configured)) return path.win32.normalize(configured);
  return path.join(app.getPath('home'), '.claude');
}

function knownFolders(): string[] {
  const out: string[] = [];
  for (const name of ['desktop', 'documents'] as const) {
    try {
      out.push(app.getPath(name));
    } catch {
      warn(`known_folder_unavailable:${name}`);
    }
  }
  return out;
}

const notifications: NotificationFactoryLike = {
  isSupported: () => Notification.isSupported(),
  create: ({ title, body, silent }) => {
    const toast = new Notification({ title, body, silent });
    return {
      show: () => {
        toast.show();
      },
      on: (event, listener) => {
        const run = (): void => {
          listener();
        };
        if (event === 'click') toast.on('click', run);
        else if (event === 'close') toast.on('close', run);
        else toast.on('failed', run);
        return undefined;
      },
    };
  },
};

export function registerRuntime(input: {
  readonly target: RendererTarget;
  readonly window: BrowserWindow;
  /** The early registration of prepareRuntime(); absent = the handlers are registered when the runtime is ready. */
  readonly gate?: IpcGate;
}): void {
  const { gate } = input;
  let dataDir: string;
  try {
    dataDir = resolveControlDataDir(process.env);
  } catch {
    warn('localappdata_invalid');
    gate?.fail();
    return;
  }
  // USO-01: `%USERPROFILE%\.abajur` (spool and key of the hooks) and `%LOCALAPPDATA%\Packages` (MSIX import).
  let hooksData: HooksDataPaths;
  try {
    hooksData = resolveHooksDataPaths(process.env);
  } catch {
    warn('hooks_dir_invalid');
    gate?.fail();
    return;
  }
  const { window } = input;
  const getMainWindow = (): BrowserWindow | null => (window.isDestroyed() ? null : window);
  const hidden = (() => {
    try {
      return resolveHideWindow(process.env, app.isPackaged).hide;
    } catch {
      return false;
    }
  })();

  let hooks: {
    settingsPath: string;
    binDir: string;
    sourceDir: string;
    appExePath: string;
    packaged: boolean;
  } | null;
  try {
    const location = resolveHooksLocation({
      env: process.env,
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
      exists: existsSync,
    });
    hooks = {
      settingsPath: location.settingsPath,
      binDir: location.binDir,
      sourceDir: location.sourceDir,
      appExePath: process.execPath,
      packaged: app.isPackaged,
    };
  } catch {
    warn('hooks_location_invalid');
    hooks = null;
  }

  const workerPath = path.join(import.meta.dirname, INGEST_WORKER_FILE);
  const workerExists = existsSync(workerPath);
  if (!workerExists) warn('ingest_worker_missing');
  const migrations = migrationsDir();

  const started: Promise<Runtime | undefined> = startRuntime<BrowserWindow>({
    dataDir,
    hooksDir: hooksData.hooksDir,
    ...(hooksData.packagesDir === undefined ? {} : { packagesDir: hooksData.packagesDir }),
    ...(migrations === undefined ? {} : { migrationsDir: migrations }),
    ingestMode: workerExists ? 'worker' : 'inline',
    workerPath,
    claudeConfigDir: claudeConfigDir(),
    hooks,
    electron: { ipcMain: gate?.ipcMain ?? ipcMain, dialog, shell, safeStorage, notifications },
    getMainWindow,
    isWindowFocused: () => {
      const w = getMainWindow();
      return w !== null && w.isVisible() && !w.isMinimized() && w.isFocused();
    },
    focusWindow: () => {
      const w = getMainWindow();
      // A test window (ESCRITORIO_TEST_HIDE_WINDOW) is never shown.
      if (w === null || hidden) return;
      if (w.isMinimized()) w.restore();
      w.show();
      w.focus();
    },
    allowedOrigins: [input.target.origin],
    settingsDir: app.getPath('userData'),
    // Electron 45 is inside the upstream support window today; the EOL table belongs to infra/security (SR-089).
    electronSupport: 'supported',
    knownFolders: knownFolders(),
    getControlApi,
    initSessionHost: (options) => initSessionHostBridge(options),
    newId: createUuidV7Generator(),
    warn,
  }).then(
    (runtime) => {
      bootLog('runtime_ready');
      return runtime;
    },
    () => {
      warn('start_failed');
      bootLog('runtime_failed');
      gate?.fail();
      return undefined;
    },
  );

  // USO-03: closing the window with a hosted session in progress asks first (native confirmation, close-guard.ts).
  let runtime: Runtime | undefined;
  void started.then((r) => {
    runtime = r;
  });
  attachCloseGuard({
    window,
    app,
    activeHostedSessions: () =>
      runtime
        ?.sessionHost()
        ?.list()
        .filter((s) => s.state === 'running' || s.state === 'stopping').length ?? 0,
    confirmClose: async (count) => {
      if (window.isDestroyed()) return true;
      const text = c13CloseWithSessions({ count });
      // `dialog` is read at the moment of use (the E2E stub replaces its methods).
      const { response } = await dialog.showMessageBox(window, {
        type: text.type,
        title: APP_DISPLAY_NAME,
        message: text.message,
        detail: text.detail,
        buttons: [text.action, CANCEL_LABEL],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      return response === 0;
    },
    warn,
  });

  let phase: 'running' | 'stopping' | 'done' = 'running';
  app.on('will-quit', (event) => {
    if (phase === 'done') return;
    event.preventDefault();
    if (phase === 'stopping') return;
    phase = 'stopping';
    const ceiling = setTimeout(() => {
      warn('shutdown_timeout');
      phase = 'done';
      app.exit(0);
    }, SHUTDOWN_LIMIT_MS);
    void started
      .then((runtime) => runtime?.dispose())
      .catch(() => {
        warn('shutdown_failed');
      })
      .finally(() => {
        clearTimeout(ceiling);
        gate?.dispose();
        if (phase === 'done') return;
        phase = 'done';
        app.quit();
      });
  });
}
