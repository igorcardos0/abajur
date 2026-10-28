// Electron main process of the package's measurement windows (bench and visual test). Same hardening as the
// QA harness (tests/perf/harness/main.mjs): sandbox + context isolation, no node integration, no preload,
// navigation and new windows denied, every permission denied, page loaded from file:// (no socket opened).
//
//   electron test/electron/main.mjs --page=<absolute .html> [--query=a=1&b=2] [--width=1920] [--height=1080]
//     [--hidden=1]   window never shown (visual test; _regras-paralelo.md §4.1). The fps bench stays visible:
//                    a hidden window does not get real vsync frames.
//
// No top-level await: Playwright's Electron launcher never finishes attaching to a pending main module.
import path from 'node:path';

import { app, BrowserWindow, session } from 'electron';

function argValue(name) {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found === undefined ? undefined : found.slice(prefix.length);
}

const pagePath = argValue('page');
if (pagePath === undefined || !path.isAbsolute(pagePath) || !pagePath.endsWith('.html')) {
  console.error('office-engine: --page=<absolute path of an .html file> is required');
  app.exit(2);
}
const width = Number(argValue('width') ?? 1920);
const height = Number(argValue('height') ?? 1080);
const hidden = argValue('hidden') === '1';
const query = Object.fromEntries(new URLSearchParams(argValue('query') ?? ''));

// One CSS pixel = one device pixel: 1080p really is 1920 × 1080 physical pixels on scaled displays.
app.commandLine.appendSwitch('force-device-scale-factor', '1');
// Keep rendering at full rate while the person uses other windows during a run.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

function openWindow() {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  const win = new BrowserWindow({
    width,
    height,
    useContentSize: true,
    show: !hidden,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#18120e',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.removeMenu();
  win.setContentSize(width, height);
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(pagePath, { query }).catch((error) => {
    console.error('office-engine: could not load the page', error);
    app.exit(3);
  });
}

void app.whenReady().then(openWindow);
