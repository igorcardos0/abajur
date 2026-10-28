// Main-process entry of the `electron-main` database probe (scripts/lib/db-probe.ts). Plain JavaScript on purpose:
// it must not depend on Electron's main loader understanding TypeScript, and it must never let an error reach
// Electron's default handler, which opens an error dialog (a window). Any failure ends the process with code 1.
import { app } from 'electron';

function fail(error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`electron-db-main: ${message}\n`);
  app.exit(1);
}

process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);

// No top-level await: an ESM main that is still evaluating blocks Electron's `ready` event.
import('./electron-db-probe.mjs').catch(fail);
