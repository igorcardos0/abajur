// Launches the real desktop app (production mode: the static export served by `app://`) with Playwright for
// Electron. No browser download is involved: `_electron` drives the binary of the `electron` package.
//
// Every launch gets its own sandbox (helpers/sandbox.ts): Electron profile, LOCALAPPDATA, APPDATA, USERPROFILE, Claude
// config folder, settings.json and hook folder all live in one temporary folder, and the launcher refuses to start when
// any of them would resolve outside it (the trava). `beforeLaunch` lets a test prepare the sandbox (spool written with
// the app closed, a settings.json with user hooks...) before the first byte of the app runs.
import type { ElectronApplication, Page } from '@playwright/test';
import { _electron } from '@playwright/test';

import { installCspRecorder, readCspViolations } from './csp.ts';
import { MainLog } from './main-log.ts';
import { APP_URL_PREFIX, assertBuilt, DESKTOP_DIR, electronExecutable } from './paths.ts';
import {
  assertSandboxEnv,
  createSandbox,
  removeSandbox,
  sandboxEnv,
  type Sandbox,
} from './sandbox.ts';

declare global {
  interface Window {
    /** `ingest` values seen by the renderer since the document started (initial read plus every push), in order. */
    __e2eIngestTrail?: string[];
  }
}

/**
 * Records the states of the ingestor the renderer sees, from the first byte of every document: the catch-up banner of an
 * app opened over a backlog (G6) lasts about a second, shorter than a poll interval.
 */
async function installIngestTrail(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__e2eIngestTrail = [];
    interface Api {
      getConnectionState?: () => Promise<{ ok: boolean; data?: { ingest?: string } }>;
      onConnectionState?: (listener: (state: { ingest?: string }) => void) => unknown;
    }
    const note = (value: string | undefined): void => {
      const trail = window.__e2eIngestTrail;
      if (value !== undefined && trail !== undefined && trail.at(-1) !== value) trail.push(value);
    };
    // The preload may expose `window.escritorio` a moment after this script: subscribe as soon as it is there.
    let attempts = 0;
    const attach = (): void => {
      const api = (window as unknown as { escritorio?: Api }).escritorio;
      if (api?.onConnectionState === undefined || api.getConnectionState === undefined) {
        attempts += 1;
        if (attempts < 500) setTimeout(attach, 4);
        return;
      }
      api.onConnectionState((state) => {
        note(state.ingest);
      });
      void api.getConnectionState().then((result) => {
        if (result.ok) note(result.data?.ingest);
      });
    };
    attach();
  });
}

/** A running app plus everything collected from it. */
export interface AppHandle {
  readonly app: ElectronApplication;
  /** The main window, already loaded (and reloaded once with the CSP recorder installed). */
  readonly page: Page;
  readonly mainLog: MainLog;
  /** `console.*` lines and page errors of the renderer, as `type: text`. */
  readonly consoleLines: readonly string[];
  /** Everything the app can write or read of the user's state lives under `sandbox.root`. */
  readonly sandbox: Sandbox;
  /** Electron profile (`userData`) of this app: `sandbox.userData`. */
  readonly userDataDir: string;
  /** Closes the app (gracefully) and, when this launch created the sandbox, removes it. Idempotent. */
  close(): Promise<void>;
  /** Closes the app but KEEPS the sandbox (to reopen on the same data: `reopenApp`). */
  closeKeepingData(): Promise<void>;
}

export interface LaunchOptions {
  /** Extra environment variables for the app (failure injection, deterministic mode...). They cannot leave the sandbox. */
  readonly env?: Readonly<Record<string, string>>;
  /** Extra command-line arguments after the app directory. */
  readonly args?: readonly string[];
  /** Directory under which the sandbox is created. Defaults to the OS temp dir. */
  readonly userDataRoot?: string;
  /** Prepares the sandbox before the app starts (spool lines, settings.json, hook executables). */
  readonly beforeLaunch?: (sandbox: Sandbox) => Promise<void> | void;
  /** Reuse a sandbox (reopen the app on the same data). The caller owns its removal. */
  readonly sandbox?: Sandbox;
}

/**
 * Environment of the Electron child: the current environment minus variables that change its behaviour
 * (ELECTRON_RUN_AS_NODE would turn it into plain Node; ESCRITORIO_RENDERER_URL would select the dev renderer), plus the hidden-window
 * switch (default; `E2E_VISIBLE=1` shows the window), plus the
 * sandbox variables, plus the test's own extras (which cannot override the isolation: `assertSandboxEnv` checks the result).
 */
function buildEnv(
  sandbox: Sandbox,
  extra: Readonly<Record<string, string>>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ESCRITORIO_RENDERER_URL;
  delete env.ESCRITORIO_TEST_HIDE_WINDOW;
  delete env.ESCRITORIO_PERF;
  // No credential of this machine ever reaches the app under test (a hosted session would otherwise be able to use it).
  for (const key of Object.keys(env)) {
    if (key.startsWith('ANTHROPIC_') || key.startsWith('CLAUDE_CODE_'))
      Reflect.deleteProperty(env, key);
  }
  // The window is created hidden (`show: false`, never shown) unless a human asks to watch with E2E_VISIBLE=1:
  // the machine is shared, and a window stealing focus while someone works is a cost the suite should not impose.
  if (process.env.E2E_VISIBLE !== '1') env.ESCRITORIO_TEST_HIDE_WINDOW = '1';
  return { ...env, ...sandboxEnv(sandbox), ...extra };
}

async function launchElectron(
  options: LaunchOptions,
  env: Record<string, string>,
): Promise<ElectronApplication> {
  try {
    return await _electron.launch({
      executablePath: electronExecutable(),
      args: [DESKTOP_DIR, ...(options.args ?? [])],
      cwd: DESKTOP_DIR,
      env,
      // Playwright adds --no-sandbox unless told otherwise: keep the real Chromium sandbox on.
      chromiumSandbox: true,
      timeout: 60_000,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      'The desktop app did not start. If another Escritório is open (the single-instance lock and the control pipe ' +
        `are per user), close it and run again. Original error: ${reason}`,
      { cause: error },
    );
  }
}

/**
 * Starts `apps/desktop` in production mode and waits for the first window to finish loading. The page is
 * reloaded once after the CSP recorder is installed, so the recorder sees a complete document load.
 *
 * Fails with a clear message when `apps/desktop/dist` or `apps/web/out` is missing, and refuses to start (before any
 * process is created) when an isolation variable resolves outside the sandbox.
 */
export async function launchApp(options: LaunchOptions = {}): Promise<AppHandle> {
  assertBuilt();
  const ownsSandbox = options.sandbox === undefined;
  const sandbox = options.sandbox ?? createSandbox(options.userDataRoot);
  let app: ElectronApplication | undefined;
  try {
    await options.beforeLaunch?.(sandbox);
    const env = buildEnv(sandbox, options.env ?? {});
    assertSandboxEnv(env, sandbox.root);
    app = await launchElectron(options, env);
  } catch (error) {
    if (ownsSandbox) await removeSandbox(sandbox);
    throw error;
  }

  const mainLog = new MainLog();
  mainLog.attach(app);

  const consoleLines: string[] = [];
  const page = await app.firstWindow();
  page.on('console', (message) => consoleLines.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => consoleLines.push(`pageerror: ${error.message}`));
  await installCspRecorder(page);
  await installIngestTrail(page);
  // Reload only after the main process finished the initial loadURL: reloading earlier aborts it and the
  // main process logs "[window] failed to load ... ERR_ABORTED", a false error that made the log flaky.
  await app.evaluate(
    ({ BrowserWindow }) =>
      new Promise<void>((resolve) => {
        const contents = BrowserWindow.getAllWindows()[0]?.webContents;
        if (!contents?.isLoading()) resolve();
        else
          contents.once('did-finish-load', () => {
            resolve();
          });
      }),
  );
  await page.reload({ waitUntil: 'load' });

  let closed = false;
  const closeApp = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await app.close().catch(() => undefined);
  };
  const handle: AppHandle = {
    app,
    page,
    mainLog,
    consoleLines,
    sandbox,
    userDataDir: sandbox.userData,
    async close() {
      await closeApp();
      if (ownsSandbox) await removeSandbox(sandbox);
    },
    async closeKeepingData() {
      await closeApp();
    },
  };

  // A blocked inline script at load means the CSP manifest in apps/desktop/dist no longer matches the export in
  // apps/web/out (the web app was rebuilt without rebuilding the desktop app). The page then never hydrates and
  // every test would fail with a misleading timeout: say what is wrong instead.
  const atLoad = await readCspViolations(page);
  const staleBuild = atLoad.some(
    (violation) => violation.directive.startsWith('script-src') && violation.blocked === 'inline',
  );
  if (staleBuild) {
    await handle.close();
    throw new Error(
      'The renderer blocked its own inline script at load: the CSP manifest (apps/desktop/dist/renderer-csp.json) ' +
        'does not match apps/web/out. Run "pnpm build" at the repository root and try again.',
    );
  }
  return handle;
}

/** True when the URL is inside the app origin (`app://escritorio/...`). */
export function isAppUrl(url: string): boolean {
  return url.startsWith(APP_URL_PREFIX);
}

/**
 * Waits until React has hydrated the page (a fiber is attached to the <h1>). A web-first wait on a state,
 * never a fixed delay.
 */
export async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const h1 = document.querySelector('h1');
    return h1 !== null && Object.keys(h1).some((key) => key.startsWith('__reactFiber'));
  });
}
