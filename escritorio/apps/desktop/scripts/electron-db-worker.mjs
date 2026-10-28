// worker_thread of the database probe (O2-IN-05.1, O2-BE-03c §1.8): runs INSIDE Electron, started by
// scripts/electron-db-probe.mjs. It does what the ingestor worker does in the app: opens the real database of
// @escritorio/db (better-sqlite3, a native addon loaded in a worker thread) from a thread that is not the main one,
// applies the migrations, writes and reads back. Plain JavaScript on purpose (see the probe).
// Input (workerData): { file, migrationsDir }. Output (postMessage): the result object below; any failure is posted
// as { ok: false, error } so the main thread never has to guess why the thread died.
import { isMainThread, parentPort, threadId, workerData } from 'node:worker_threads';

import {
  currentVersion,
  loadMigrationFiles,
  migrateUp,
  openDatabase,
} from '../../../packages/db/src/index.ts';

function run() {
  if (isMainThread || parentPort === null) throw new Error('this file must run as a worker_thread');
  const { file, migrationsDir } = workerData;
  const latest = loadMigrationFiles(migrationsDir).at(-1)?.version ?? 0;
  if (latest === 0) throw new Error(`no migrations in ${migrationsDir}`);

  const db = openDatabase({ path: file, migrate: false });
  try {
    migrateUp(db, { migrationsDir });
    const version = currentVersion(db);
    const journalMode = String(db.sqlite.pragma('journal_mode', { simple: true }));
    const sqliteVersion = String(db.sqlite.prepare('select sqlite_version() as v').pluck().get());
    // A write and a read back through the same addon, from this thread.
    db.sqlite.exec(
      'create table if not exists worker_probe (id integer primary key, thread integer)',
    );
    db.sqlite.prepare('insert into worker_probe (thread) values (?)').run(threadId);
    const rows = Number(db.sqlite.prepare('select count(*) from worker_probe').pluck().get());
    return {
      ok: true,
      threadId,
      isMainThread,
      processType: process.type ?? 'node',
      abi: process.versions.modules,
      electron: process.versions.electron ?? null,
      latestVersion: latest,
      version,
      journalMode,
      sqliteVersion,
      writtenRows: rows,
    };
  } finally {
    db.close();
  }
}

try {
  parentPort?.postMessage(run());
} catch (error) {
  parentPort?.postMessage({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  });
}
