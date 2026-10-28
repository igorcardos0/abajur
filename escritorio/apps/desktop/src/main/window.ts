// Main window. Every security-relevant webPreference is written explicitly, even when it matches the
// Electron default, so a review (or a future default change) never depends on implicit values.
import { app, BrowserWindow } from 'electron';

import {
  deterministicAdditionalArguments,
  perfAdditionalArguments,
} from '../preload/shell-info.ts';
import { TEST_BUILD } from './build-mode.ts';
import { resolveHideWindow } from './env.ts';
import { createTrustedRegistry, webPreferencesViolations } from './webcontents-guard.ts';

/**
 * Windows made by this factory (SEC-028 / SR-079): the `web-contents-created` guard of index.ts destroys any
 * WebContents whose window is not here.
 */
export const factoryWindows = createTrustedRegistry<BrowserWindow>();

export interface MainWindowOptions {
  readonly entryUrl: string;
  readonly preloadPath: string;
  /** DevTools only in development. */
  readonly devTools: boolean;
  /**
   * Keep the window hidden: created with `show: false` and `show()` is never called (also when loading fails).
   * Default: ESCRITORIO_TEST_HIDE_WINDOW (honoured only when the app is not packaged, see `resolveHideWindow`).
   * Test-only: a hidden window cannot be used by a person.
   */
  readonly hidden?: boolean;
}

/** Painted before the renderer: keep it equal to the page background (apps/web globals.css, today white). */
const BACKGROUND_COLOR = '#ffffff';

/** Reads ESCRITORIO_TEST_HIDE_WINDOW once per window; a packaged app ignores it and says so in the log. */
function resolveHidden(options: MainWindowOptions): boolean {
  if (options.hidden !== undefined) return options.hidden;
  const { hide, warning } = resolveHideWindow(process.env, app.isPackaged);
  if (warning !== undefined) console.warn(`[window] ${warning}`);
  return hide;
}

export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const hidden = resolveHidden(options);
  const webPreferences = {
    preload: options.preloadPath,
    // `--escritorio-perf=1` only with ESCRITORIO_PERF=1: the preload turns it into `escritorioShell.perfHook` (O2-BE-03d 2.1).
    // QA-220 (P-312): `--escritorio-deterministic=<seed>:<minute>` only in a hidden test window.
    additionalArguments: [
      ...perfAdditionalArguments(process.env),
      ...deterministicAdditionalArguments(process.env, {
        hidden,
        allowed: !app.isPackaged || TEST_BUILD,
      }),
    ],
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    experimentalFeatures: false,
    navigateOnDragDrop: false,
    safeDialogs: true,
    spellcheck: false,
    enableWebSQL: false,
    devTools: options.devTools,
    // A hidden window is not "visible" to Chromium: without this its timers and animation frames are throttled,
    // which would stall the automated run that asked for it. Visible windows keep the default.
    ...(hidden ? { backgroundThrottling: false } : {}),
  };
  // SR-079: the factory never builds a window outside the table (a future edit that weakens it fails here).
  // SEC-065: packaged, the preload must be inside OUR ASAR (`<resourcesPath>/app.asar/`), not any `app.asar`.
  const violations = webPreferencesViolations(webPreferences, {
    isPackaged: app.isPackaged,
    resourcesPath: app.isPackaged ? process.resourcesPath : undefined,
  });
  if (violations.length > 0) throw new Error(`unsafe webPreferences: ${violations.join(', ')}`);
  const window = new BrowserWindow({
    title: 'Escritório',
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: BACKGROUND_COLOR,
    webPreferences,
  });
  factoryWindows.add(window);

  // Shown once the first frame is ready (no blank flash); also when loading fails, so the app never
  // keeps running without a visible window. A hidden window (test-only) is never shown.
  if (!hidden) {
    window.once('ready-to-show', () => {
      window.show();
    });
    window.webContents.once('did-fail-load', () => {
      if (!window.isDestroyed() && !window.isVisible()) window.show();
    });
  }

  void window.loadURL(options.entryUrl).catch((error: unknown) => {
    console.error(`[window] failed to load ${options.entryUrl}`, error);
  });

  return window;
}
