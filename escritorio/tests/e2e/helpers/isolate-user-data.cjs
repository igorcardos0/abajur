// Preloaded into the Electron main process (`electron -r <this file> apps/desktop`) by launchApp().
//
// The app fixes its profile directory at %APPDATA%\Escritorio and derives the single-instance lock from it, so two
// test apps (or a test app and a running Escritório) would fight over one profile and one lock. Until the app reads
// ESCRITORIO_USER_DATA_DIR itself (docs/techlead/pedidos/O1-QA-00.md, P-1), this hook redirects `app.setPath(
// 'userData', ...)` to that directory. Nothing else of the app is touched: its own code still runs unchanged.
// Remove this file and the `-r` argument of launchApp() when P-1 lands.
'use strict';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- CommonJS preload, `require` is the only way
const { app } = require('electron');

const target = process.env.ESCRITORIO_USER_DATA_DIR;
if (target !== undefined && target !== '') {
  const original = app.setPath.bind(app);
  app.setPath = (name, value) => {
    original(name, name === 'userData' ? target : value);
  };
}
