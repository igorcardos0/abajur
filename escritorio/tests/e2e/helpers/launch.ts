// Launches the real desktop app (production mode: the static export served by `app://`) with Playwright for
// Electron. No browser download is involved: `_electron` drives the binary of the `electron` package.
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { _electron, type ElectronApplication, type Page } from '@playwright/test';

import { installCspRecorder, readCspViolations } from './csp.ts';
import { MainLog } from './main-log.ts';
import { APP_URL_PREFIX, assertBuilt, DESKTOP_DIR, electronExecutable } from './paths.ts';

/** CommonJS preload that gives each app its own userData directory (see the file for why). */
const ISOLATE_USER_DATA_HOOK = path.join(import.meta.dirname, 'isolate-user-data.cjs');

/** A running app plus everything collected from it. */
export interface AppHandle {
  readonly app: ElectronApplication;
  /** The main window, already loaded (and reloaded once with the CSP recorder installed). */
  readonly page: Page;
  readonly mainLog: MainLog;
  /** `console.*` lines and page errors of the renderer, as `type: text`. */
  readonly consoleLines: readonly string[];
  /**
   * userData directory of this app (a fresh temp dir). The app does not read it by itself yet: the preload
   * helpers/isolate-user-data.cjs redirects `app.setPath('userData')` to it (pedido P-1 asks for the real
   * ESCRITORIO_USER_DATA_DIR in the main process).
   */
  readonly userDataDir: string;
  close(): Promise<void>;
}

export interface LaunchOptions {
  /** Extra environment variables for the app (failure injection, deterministic mode...). */
  readonly env?: Readonly<Record<string, string>>;
  /** Extra command-line arguments after the app directory. */
  readonly args?: readonly string[];
  /** Directory under which the per-test user data dir is created. Defaults to the OS temp dir. */
  readonly userDataRoot?: string;
}

/**
 * Environment of the Electron child: the current environment minus variables that change its behaviour
 * (ELECTRON_RUN_AS_NODE would turn it into plain Node; ESCRITORIO_RENDERER_URL would select the dev
 * renderer), so the app always starts in production mode unless a test asks otherwise.
 */
function buildEnv(
  userDataDir: string,
  extra: Readonly<Record<string, string>>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ESCRITORIO_RENDERER_URL;
  env.ESCRITORIO_USER_DATA_DIR = userDataDir;
  return { ...env, ...extra };
}

async function launchElectron(
  options: LaunchOptions,
  userDataDir: string,
): Promise<ElectronApplication> {
  try {
    return await _electron.launch({
      executablePath: electronExecutable(),
      args: ['-r', ISOLATE_USER_DATA_HOOK, DESKTOP_DIR, ...(options.args ?? [])],
      cwd: DESKTOP_DIR,
      env: buildEnv(userDataDir, options.env ?? {}),
      // Playwright adds --no-sandbox unless told otherwise: keep the real Chromium sandbox on.
      chromiumSandbox: true,
      timeout: 60_000,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      'The desktop app did not start. If another Escritório is open (the single-instance lock is keyed by ' +
        `its user data directory), close it and run again. Original error: ${reason}`,
      { cause: error },
    );
  }
}

/**
 * Starts `apps/desktop` in production mode and waits for the first window to finish loading. The page is
 * reloaded once after the CSP recorder is installed, so the recorder sees a complete document load.
 *
 * Fails with a clear message when `apps/desktop/dist` or `apps/web/out` is missing.
 */
export async function launchApp(options: LaunchOptions = {}): Promise<AppHandle> {
  assertBuilt();
  const root = options.userDataRoot ?? tmpdir();
  await mkdir(root, { recursive: true });
  const userDataDir = await mkdtemp(path.join(root, 'escritorio-e2e-'));

  const app = await launchElectron(options, userDataDir);
  const mainLog = new MainLog();
  mainLog.attach(app);

  const consoleLines: string[] = [];
  const page = await app.firstWindow();
  page.on('console', (message) => consoleLines.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => consoleLines.push(`pageerror: ${error.message}`));
  await installCspRecorder(page);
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

  const handle: AppHandle = {
    app,
    page,
    mainLog,
    consoleLines,
    userDataDir,
    async close() {
      await app.close().catch(() => undefined);
      await rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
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
