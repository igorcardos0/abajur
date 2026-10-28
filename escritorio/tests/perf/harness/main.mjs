// Electron main process of the perf harness: opens ONE window with a local test page, at a fixed content size.
// It is only used by src/measure-fps.ts (page mode). The real app is measured with its own main process.
//
//   electron harness/main.mjs --perf-page=<absolute .html path> [--perf-query=a=1&b=2]
//
// Hardening, even though the page is ours: sandbox + context isolation, no node integration, no preload,
// navigation and new windows denied, every permission request denied. The page is loaded with file:// (no
// listening socket is opened on the machine).
//
// No top-level await on purpose: Playwright's Electron launcher never finishes attaching to a main module
// that is still pending on a top-level await.
import path from 'node:path';

import { app, BrowserWindow, session } from 'electron';

const WIDTH = 1920;
const HEIGHT = 1080;

function argValue(name) {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found === undefined ? undefined : found.slice(prefix.length);
}

const pagePath = argValue('perf-page');
if (pagePath === undefined || !path.isAbsolute(pagePath) || !pagePath.endsWith('.html')) {
  console.error('harness: --perf-page=<absolute path of an .html file> is required');
  app.exit(2);
}
const query = Object.fromEntries(new URLSearchParams(argValue('perf-query') ?? ''));

// One CSS pixel = one device pixel, so "1080p" really is 1920x1080 pixels on displays with scaling.
app.commandLine.appendSwitch('force-device-scale-factor', '1');
// The window must keep rendering at full rate while the person uses other windows during a run.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

function openWindow() {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    useContentSize: true,
    show: true,
    backgroundColor: '#0f1220',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.removeMenu();
  win.setContentSize(WIDTH, HEIGHT);
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(pagePath, { query }).catch((error) => {
    console.error('harness: could not load the page', error);
    app.exit(3);
  });
}

void app.whenReady().then(openWindow);
