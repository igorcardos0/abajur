// Main window. Every security-relevant webPreference is written explicitly, even when it matches the
// Electron default, so a review (or a future default change) never depends on implicit values.
import { BrowserWindow } from 'electron';

export interface MainWindowOptions {
  readonly entryUrl: string;
  readonly preloadPath: string;
  /** DevTools only in development. */
  readonly devTools: boolean;
}

/** Painted before the renderer: keep it equal to the page background (apps/web globals.css, today white). */
const BACKGROUND_COLOR = '#ffffff';

export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const window = new BrowserWindow({
    title: 'Escritório',
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: BACKGROUND_COLOR,
    webPreferences: {
      preload: options.preloadPath,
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
      devTools: options.devTools,
    },
  });

  // Shown once the first frame is ready (no blank flash); also when loading fails, so the app never
  // keeps running without a visible window.
  window.once('ready-to-show', () => {
    window.show();
  });
  window.webContents.once('did-fail-load', () => {
    if (!window.isDestroyed() && !window.isVisible()) window.show();
  });

  void window.loadURL(options.entryUrl).catch((error: unknown) => {
    console.error(`[window] failed to load ${options.entryUrl}`, error);
  });

  return window;
}
