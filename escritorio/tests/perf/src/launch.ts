// Launches Electron under Playwright (`_electron`, no browser download) for the two measurement targets:
//   page  the harness (harness/main.mjs) showing a test page from pages/, 1920x1080;
//   app   the built desktop app (apps/desktop, production mode, app:// protocol).
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { _electron, type ElectronApplication, type Page } from 'playwright-core';

import { RNF04 } from './frame-stats.ts';

const require = createRequire(import.meta.url);

export const PERF_DIR = path.resolve(import.meta.dirname, '..');
export const REPO_ROOT = path.resolve(PERF_DIR, '..', '..');
export const DESKTOP_DIR = path.join(REPO_ROOT, 'apps', 'desktop');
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
}

/** Absolute path of the Electron executable of the `electron` package (downloaded on first use). */
export function electronExecutable(): string {
  const executable: unknown = require('electron');
  if (typeof executable !== 'string') {
    throw new Error('The electron package did not return an executable path.');
  }
  return executable;
}

/** Environment for the Electron child: the current one minus variables that change its behaviour. */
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
    };
  } catch (error) {
    await app.close();
    throw error;
  }
}

/** The built desktop app (production mode). Needs `pnpm build` first. */
export async function launchApp(): Promise<LaunchedTarget> {
  const mainFile = path.join(DESKTOP_DIR, 'dist', 'main', 'index.mjs');
  const rendererDir = path.join(REPO_ROOT, 'apps', 'web', 'out');
  for (const required of [mainFile, rendererDir]) {
    if (!existsSync(required)) {
      throw new Error(
        `Missing ${path.relative(REPO_ROOT, required)}. Build the app first: pnpm build (repo root).`,
      );
    }
  }
  const app = await _electron.launch({
    executablePath: electronExecutable(),
    args: [DESKTOP_DIR, ...CHROMIUM_SWITCHES],
    cwd: DESKTOP_DIR,
    env: electronEnv(),
    chromiumSandbox: true,
    timeout: 60_000,
  });
  try {
    const page = await app.firstWindow();
    return { app, page, description: 'built desktop app (apps/desktop, production mode)' };
  } catch (error) {
    await app.close();
    throw error;
  }
}

export interface ReadyScene {
  readonly agentCount: number | undefined;
  /** Whether the content area could be put at 1920x1080. */
  readonly viewport: { readonly width: number; readonly height: number };
}

/**
 * Waits for `window.__escritorioPerf.ready === true` (the hook the scene must expose), sets the content area
 * to 1080p and returns what the scene reported. Rejects with an actionable message when the hook never shows.
 */
export async function waitForScene(
  target: LaunchedTarget,
  options: { readonly readyTimeoutMs: number; readonly resizeWindow: boolean },
): Promise<ReadyScene> {
  const { app, page } = target;
  try {
    await page.waitForFunction(() => window.__escritorioPerf?.ready === true, undefined, {
      timeout: options.readyTimeoutMs,
    });
  } catch (error) {
    throw new Error(
      `window.__escritorioPerf.ready did not become true within ${String(options.readyTimeoutMs)} ms. ` +
        'The scene must expose that hook (see docs/techlead/pedidos/O1-QA-00.md).',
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
