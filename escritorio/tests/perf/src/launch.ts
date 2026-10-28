// Launches Electron under Playwright (`_electron`, no browser download) for the two measurement targets:
//   page  the harness (harness/main.mjs) showing a test page from pages/, 1920x1080;
//   app   the built desktop app (apps/desktop, production mode, app:// protocol), ALWAYS inside a sandbox: a temporary
//         folder holds the Electron profile, LOCALAPPDATA, APPDATA, USERPROFILE and the Claude Code config folder, and
//         the launcher refuses to start when one of them resolves outside it (see sandbox.ts). The real
//         `~/.claude` and `%LOCALAPPDATA%\Escritorio` are never read or written.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { _electron, type ElectronApplication, type Page } from 'playwright-core';

import { RNF04 } from './frame-stats.ts';
import { DESKTOP_DIR, PERF_DIR, REPO_ROOT, WEB_OUT_DIR } from './paths.ts';
import {
  assertSandboxEnv,
  createSandbox,
  removeSandbox,
  sandboxEnv,
  type Sandbox,
} from './sandbox.ts';

export { DESKTOP_DIR, PERF_DIR, REPO_ROOT };

const require = createRequire(import.meta.url);

export const DEFAULT_PAGE = path.join(PERF_DIR, 'pages', 'canvas-benchmark.html');
const HARNESS_MAIN = path.join(PERF_DIR, 'harness', 'main.mjs');

/** State the scene reports through `window.__escritorioPerf` (docs/techlead/pedidos/O1-QA-00.md). */
export interface PerfHook {
  readonly ready: boolean;
  readonly agentCount?: number;
  readonly clock?: unknown;
  readonly page?: unknown;
}

declare global {
  interface Window {
    __escritorioPerf?: PerfHook;
  }
}

/** Chromium switches shared by both targets, see README ("Controlled conditions"). */
const CHROMIUM_SWITCHES = [
  // One CSS pixel = one device pixel, so 1080p is really 1920x1080 pixels on displays with scaling.
  '--force-device-scale-factor=1',
  // Keep rendering at full rate while the person uses other windows during a run.
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
] as const;

export interface LaunchedTarget {
  readonly app: ElectronApplication;
  readonly page: Page;
  /** Human-readable description of what is being measured. */
  readonly description: string;
  /** Closes the app and removes what it created (the sandbox, for the app target). Idempotent. */
  dispose(): Promise<void>;
}

export interface LaunchedApp extends LaunchedTarget {
  readonly sandbox: Sandbox;
  /** `performance.now()` just before `_electron.launch` (cold start is measured from here). */
  readonly launchStartedAt: number;
  /** Closes the app but keeps the sandbox, to open it again on the same data. */
  closeKeepingData(): Promise<void>;
}

/** Absolute path of the Electron executable of the `electron` package (downloaded on first use). */
export function electronExecutable(): string {
  const executable: unknown = require('electron');
  if (typeof executable !== 'string') {
    throw new Error('The electron package did not return an executable path.');
  }
  return executable;
}

/** Environment for the Electron child of the test page: the current one minus variables that change its behaviour. */
function electronEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env.ELECTRON_RUN_AS_NODE; // would turn Electron into plain Node
  delete env.ESCRITORIO_RENDERER_URL; // absent = production mode (app://)
  return env;
}

export interface PageTargetOptions {
  /** Absolute path of the .html file. */
  readonly pageFile: string;
  /** Query string parameters for the page (mode, n, burn, fx). */
  readonly query: Readonly<Record<string, string>>;
}

export async function launchPage(options: PageTargetOptions): Promise<LaunchedTarget> {
  if (!existsSync(options.pageFile)) throw new Error(`Page not found: ${options.pageFile}`);
  const query = new URLSearchParams(options.query).toString();
  const app = await _electron.launch({
    executablePath: electronExecutable(),
    args: [
      HARNESS_MAIN,
      `--perf-page=${options.pageFile}`,
      `--perf-query=${query}`,
      ...CHROMIUM_SWITCHES,
    ],
    cwd: PERF_DIR,
    env: electronEnv(),
    // Playwright adds --no-sandbox unless told otherwise: keep the real Chromium sandbox on.
    chromiumSandbox: true,
    timeout: 60_000,
  });
  try {
    const page = await app.firstWindow();
    return {
      app,
      page,
      description: `page ${path.relative(PERF_DIR, options.pageFile)}${query === '' ? '' : `?${query}`}`,
      async dispose() {
        await app.close().catch(() => undefined);
      },
    };
  } catch (error) {
    await app.close();
    throw error;
  }
}

export interface AppLaunchOptions {
  /** Window never shown (`ESCRITORIO_TEST_HIDE_WINDOW=1`). A frame-rate run needs a visible window: `false`. */
  readonly hidden: boolean;
  /** `ESCRITORIO_PERF=1`: the renderer installs `window.__escritorioPerf` (needed by the fps meter only). */
  readonly perfHook: boolean;
  /** Reuse a sandbox (reopen the app on the same data). The caller owns its removal. */
  readonly sandbox?: Sandbox;
  /** Prepares the sandbox before the first byte of the app runs (spool lines written with the app closed). */
  readonly beforeLaunch?: (sandbox: Sandbox) => Promise<void> | void;
  /** Extra variables of the app. They cannot leave the sandbox: the guard checks the final environment. */
  readonly env?: Readonly<Record<string, string>>;
}

/**
 * Environment of the app under test: the current one minus the variables that change its behaviour, plus the sandbox,
 * the window switch and the perf switch, plus the caller's extras. Pure; `assertSandboxEnv` checks the result.
 */
export function buildAppEnv(
  base: Readonly<Record<string, string | undefined>>,
  sandbox: Sandbox,
  options: Pick<AppLaunchOptions, 'hidden' | 'perfHook' | 'env'>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined) env[key] = value;
  }
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ESCRITORIO_RENDERER_URL;
  delete env.ESCRITORIO_TEST_HIDE_WINDOW;
  delete env.ESCRITORIO_PERF;
  if (options.hidden) env.ESCRITORIO_TEST_HIDE_WINDOW = '1';
  if (options.perfHook) env.ESCRITORIO_PERF = '1';
  return { ...env, ...sandboxEnv(sandbox), ...options.env };
}

/** Throws a clear message when the build the app needs is not there. */
export function assertBuilt(): void {
  const mainFile = path.join(DESKTOP_DIR, 'dist', 'main', 'index.mjs');
  for (const required of [mainFile, path.join(WEB_OUT_DIR, 'index.html')]) {
    if (!existsSync(required)) {
      throw new Error(
        `Missing ${path.relative(REPO_ROOT, required)}. Build the app first: pnpm build (repo root).`,
      );
    }
  }
}

/** The built desktop app (production mode) inside a fresh sandbox. Needs the build; never rebuilds it. */
export async function launchApp(options: AppLaunchOptions): Promise<LaunchedApp> {
  assertBuilt();
  const ownsSandbox = options.sandbox === undefined;
  const sandbox = options.sandbox ?? createSandbox();
  let app: ElectronApplication;
  const launchStartedAt = performance.now();
  try {
    await options.beforeLaunch?.(sandbox);
    const env = buildAppEnv(process.env, sandbox, options);
    assertSandboxEnv(env, sandbox.root);
    app = await _electron.launch({
      executablePath: electronExecutable(),
      args: [DESKTOP_DIR, ...CHROMIUM_SWITCHES],
      cwd: DESKTOP_DIR,
      env,
      chromiumSandbox: true,
      timeout: 60_000,
    });
  } catch (error) {
    if (ownsSandbox) await removeSandbox(sandbox);
    throw error;
  }
  let closed = false;
  const closeApp = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await app.close().catch(() => undefined);
  };
  try {
    const page = await app.firstWindow();
    return {
      app,
      page,
      sandbox,
      launchStartedAt,
      description: `built desktop app (apps/desktop, production mode, ${options.hidden ? 'window hidden' : 'window visible'}, sandbox)`,
      async dispose() {
        await closeApp();
        if (ownsSandbox) await removeSandbox(sandbox);
      },
      async closeKeepingData() {
        await closeApp();
      },
    };
  } catch (error) {
    await closeApp();
    if (ownsSandbox) await removeSandbox(sandbox);
    throw error;
  }
}

export interface ReadyScene {
  readonly agentCount: number | undefined;
  /** Whether the content area could be put at 1920x1080. */
  readonly viewport: { readonly width: number; readonly height: number };
}

/**
 * Waits for `window.__escritorioPerf.ready === true` (the hook the scene must expose) and, when `expectedAgents` is
 * given, for `agentCount` to reach it. Then sets the content area to 1080p and returns what the scene reported.
 * Rejects with an actionable message when the hook never shows.
 */
export async function waitForScene(
  target: LaunchedTarget,
  options: {
    readonly readyTimeoutMs: number;
    readonly resizeWindow: boolean;
    readonly expectedAgents?: number;
  },
): Promise<ReadyScene> {
  const { app, page } = target;
  try {
    await page.waitForFunction(
      (expected) => {
        const hook = window.__escritorioPerf;
        if (hook?.ready !== true) return false;
        return expected === undefined || hook.agentCount === expected;
      },
      options.expectedAgents,
      { timeout: options.readyTimeoutMs, polling: 250 },
    );
  } catch (error) {
    const seen = await page
      .evaluate(() => ({
        hook: window.__escritorioPerf === undefined ? 'absent' : 'present',
        ready: window.__escritorioPerf?.ready,
        agentCount: window.__escritorioPerf?.agentCount,
        url: window.location.href,
      }))
      .catch(() => undefined);
    const wanted =
      options.expectedAgents === undefined ? '' : ` with ${String(options.expectedAgents)} agents`;
    throw new Error(
      `window.__escritorioPerf did not reach ready=true${wanted} within ${String(options.readyTimeoutMs)} ms ` +
        `(last seen: ${JSON.stringify(seen)}). The scene must expose that hook (docs/techlead/pedidos/O1-QA-00.md).`,
      { cause: error },
    );
  }
  if (options.resizeWindow) {
    await app.evaluate(({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win === undefined) return;
      if (win.isMaximized()) win.unmaximize();
      if (win.isFullScreen()) win.setFullScreen(false);
      win.setContentSize(size.width, size.height);
    }, RNF04.viewport);
    // The renderer learns the new size asynchronously; a viewport that never gets there is reported, not fatal.
    await page
      .waitForFunction(
        (size) => window.innerWidth === size.width && window.innerHeight === size.height,
        RNF04.viewport,
        { timeout: 5000 },
      )
      .catch(() => undefined);
  }
  return page.evaluate(() => ({
    agentCount:
      typeof window.__escritorioPerf?.agentCount === 'number'
        ? window.__escritorioPerf.agentCount
        : undefined,
    viewport: { width: window.innerWidth, height: window.innerHeight },
  }));
}
