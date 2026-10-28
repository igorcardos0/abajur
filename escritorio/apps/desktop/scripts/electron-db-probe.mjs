// Runs INSIDE Electron (never in Vitest/Node): opens the real database of @escritorio/db with better-sqlite3 and
// applies the migrations copied into dist/. Started by scripts/lib/db-probe.ts in two ways:
//   - `electron-node`: electron.exe with ELECTRON_RUN_AS_NODE=1 (Electron's Node, no Chromium, no window);
//   - `electron-main`: a real Electron main process (process.type === 'browser') that creates NO window, with
//     hardware acceleration off, userData in a temp folder, and exits with app.exit().
// Inputs (environment): PROBE_MIGRATIONS_DIR (copied migrations), PROBE_WORKDIR (temp folder for the file
// database), PROBE_OUT (file that receives the JSON result). Exit code 0 only if every step passed.
//
// The sources of packages/db are loaded by relative path: the desktop does not depend on @escritorio/db yet.
// Plain JavaScript (.mjs) on purpose: the TypeScript project of scripts/ must not type-check packages/db with its
// own settings (DOM lib), and Electron's main loader does not have to understand TypeScript. The shape of the
// result is `DbProbeReport` in scripts/lib/db-probe.ts.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  currentVersion,
  loadMigrationFiles,
  migrateDown,
  migrateUp,
  openDatabase,
} from '../../../packages/db/src/index.ts';

function requiredEnv(name) {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

function processType() {
  return process.type ?? 'node';
}

function runProbe() {
  const migrationsDir = requiredEnv('PROBE_MIGRATIONS_DIR');
  const workdir = requiredEnv('PROBE_WORKDIR');
  mkdirSync(workdir, { recursive: true });

  const files = loadMigrationFiles(migrationsDir);
  const latest = files.at(-1)?.version ?? 0;
  if (latest === 0) throw new Error(`no migrations in ${migrationsDir}`);

  // 1. :memory:
  const memory = openDatabase({ path: ':memory:', migrate: false });
  let memoryVersion;
  let sqliteVersion;
  try {
    migrateUp(memory, { migrationsDir });
    memoryVersion = currentVersion(memory);
    sqliteVersion = String(memory.sqlite.prepare('select sqlite_version() as v').pluck().get());
  } finally {
    memory.close();
  }

  // 2. file database: migrate up, close, reopen read-only, go down to 0 and up again (the down.sql copies work too).
  const file = path.join(workdir, 'probe.db');
  const db = openDatabase({ path: file, migrate: false });
  let fileVersion;
  let tables;
  let journalMode;
  try {
    migrateUp(db, { migrationsDir });
    fileVersion = currentVersion(db);
    tables = Number(
      db.sqlite
        .prepare(
          "select count(*) from sqlite_master where type = 'table' and name not like 'sqlite_%'",
        )
        .pluck()
        .get(),
    );
    journalMode = String(db.sqlite.pragma('journal_mode', { simple: true }));
  } finally {
    db.close();
  }
  const readOnly = openDatabase({ path: file, readonly: true });
  let reopenedReadOnlyVersion;
  try {
    reopenedReadOnlyVersion = currentVersion(readOnly);
  } finally {
    readOnly.close();
  }
  const again = openDatabase({ path: file, migrate: false });
  let roundTripVersion;
  try {
    migrateDown(again, { migrationsDir, to: 0 });
    if (currentVersion(again) !== 0) throw new Error('migrateDown did not reach version 0');
    migrateUp(again, { migrationsDir });
    roundTripVersion = currentVersion(again);
  } finally {
    again.close();
  }

  for (const [label, value] of [
    ['memory', memoryVersion],
    ['file', fileVersion],
    ['read-only reopen', reopenedReadOnlyVersion],
    ['down/up round trip', roundTripVersion],
  ]) {
    if (value !== latest) {
      throw new Error(`${label}: version ${String(value)}, expected ${String(latest)}`);
    }
  }
  if (journalMode !== 'wal') throw new Error(`journal_mode is "${journalMode}", expected wal`);
  if (tables < 2) throw new Error(`only ${String(tables)} tables after the migrations`);

  const electron = process.versions.electron ?? null;
  return {
    runtime: electron === null ? `node ${process.versions.node}` : `electron ${electron}`,
    processType: processType(),
    electron,
    node: process.versions.node,
    abi: process.versions.modules,
    sqliteVersion,
    migrations: files.length,
    latestVersion: latest,
    memoryVersion,
    fileVersion,
    reopenedReadOnlyVersion,
    roundTripVersion,
    tables,
    journalMode,
  };
}

function execute() {
  try {
    return { ok: true, report: runProbe() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function writeResult(result) {
  const out = process.env.PROBE_OUT;
  const text = JSON.stringify(result);
  if (out !== undefined && out !== '') writeFileSync(out, text);
  process.stdout.write(`${text}\n`);
}

if (processType() === 'browser') {
  // Real Electron main process: no BrowserWindow is ever created. GPU off, so no GPU process is needed either.
  // No top-level await here: an ESM main that is still evaluating blocks Electron's `ready` event.
  void import('electron').then(async ({ app }) => {
    app.disableHardwareAcceleration();
    app.setPath('userData', path.join(requiredEnv('PROBE_WORKDIR'), 'userData'));
    app.setPath('sessionData', path.join(requiredEnv('PROBE_WORKDIR'), 'sessionData'));
    await app.whenReady();
    const result = execute();
    writeResult(result);
    app.exit(result.ok ? 0 : 1);
  });
} else {
  const result = execute();
  writeResult(result);
  process.exitCode = result.ok ? 0 : 1;
}
