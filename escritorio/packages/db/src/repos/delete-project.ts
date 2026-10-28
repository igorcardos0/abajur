import { existsSync, statSync } from 'node:fs';
import type Database from 'better-sqlite3';
import type { EscritorioDb } from '../client.ts';
import { removeBackups } from '../backup.ts';
import { clearIngestCaches } from '../ingest/state.ts';
import { withSecureDelete } from '../ingest/secure-delete.ts';
import { RepoError } from './errors.ts';
import { prepared } from './event-reader.ts';

/*
 * "Apagar projeto" (RF-05, REC-15). The app asks for confirmation (nativeConfirmation 'always'); this function does
 * not, and it does not emit the `user_action delete_project` event: the app does that, and the event cannot live in a
 * session this very operation deletes (see docs/dados/ingestao.md).
 *
 * What it does, in order:
 *  1. `PRAGMA secure_delete = ON` on this connection (restored afterwards): freed pages are overwritten with zeros;
 *  2. `wal_checkpoint(TRUNCATE)`, then measures the files;
 *  3. per session, `DELETE ... WHERE seq IN (SELECT seq ... LIMIT n)` in short autocommit transactions (event_payloads
 *     and user_actions follow by ON DELETE CASCADE) so the WAL never holds the whole project, then the session row
 *     (cascade: agents, snapshots, aggregates, tasks, waves);
 *  4. the project row;
 *  5. `PRAGMA incremental_vacuum` (or a full `VACUUM`) and `wal_checkpoint(TRUNCATE)`: the file shrinks and the
 *     old text is not left in the `-wal` either; the backups made before migrations (`<db>.bak-v*`) are removed.
 * Interrupted half way (crash, error), the project still exists and calling it again finishes the job.
 */

export interface DeleteProgress {
  readonly phase: 'events' | 'session' | 'project' | 'checkpoint' | 'vacuum' | 'done';
  readonly sessionsDone: number;
  readonly sessionsTotal: number;
  readonly eventsDeleted: number;
  /** Sum of `sessions.event_count` when the operation started (an estimate while ingestion goes on). */
  readonly eventsTotal: number;
}

export type VacuumMode =
  /** Leave the free pages inside the file (zeroed). */
  | 'none'
  /** `PRAGMA incremental_vacuum`: free pages are cut off the end of the file. Fast. Default. */
  | 'incremental'
  /**
   * Full `VACUUM`: rewrites the whole file, which also drops stale content of pages freed earlier by other
   * operations. Needs free disk space of about the database size and takes about 10 s per GB. This is the mode that
   * satisfies REC-15 to the letter; the app should offer it for the destructive "apagar projeto" flow.
   */
  | 'full';

export interface DeleteProjectOptions {
  readonly vacuum?: VacuumMode;
  /** Events per `DELETE` statement. Default 5000. */
  readonly batchSize?: number;
  /** Called after each batch and each phase. If it throws, the operation stops (and can be resumed by calling again). */
  readonly onProgress?: (progress: DeleteProgress) => void;
}

export interface DeleteStats {
  readonly projectId: string;
  readonly sessionsDeleted: number;
  readonly eventsDeleted: number;
  readonly vacuum: VacuumMode;
  /** The `-wal` file was truncated to zero (`false`: a reader held it; call {@link truncateWal} later). */
  readonly walTruncated: boolean;
  /** Size of the database file plus its `-wal` after the first checkpoint, before deleting (0 for `:memory:`). */
  readonly fileBytesBefore: number;
  readonly fileBytesAfter: number;
  /** `max(0, fileBytesBefore - fileBytesAfter)`. */
  readonly bytesFreed: number;
  readonly elapsedMs: number;
}

/** Size of the database file plus its `-wal`; 0 for an in-memory database. */
export function databaseFileBytes(db: EscritorioDb): number {
  if (db.path === ':memory:' || db.path === '') return 0;
  let total = 0;
  for (const path of [db.path, `${db.path}-wal`]) {
    if (existsSync(path)) total += statSync(path).size;
  }
  return total;
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * `PRAGMA wal_checkpoint(TRUNCATE)`, retrying while a reader prevents it. Returns `true` when the WAL was truncated
 * (always `true` for `:memory:`). Old content survives in the `-wal` until this succeeds.
 */
export function truncateWal(db: EscritorioDb, retries = 20, waitMs = 100): boolean {
  if (db.path === ':memory:' || db.path === '') return true;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const row = (db.sqlite.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[])[0];
    if (row?.busy === 0) return true;
    if (attempt < retries) sleepMs(waitMs);
  }
  return false;
}

function pragmaValue(sqlite: Database.Database, name: string): number {
  return sqlite.pragma(name, { simple: true }) as number;
}

/** Runs the vacuum step. `temp_store` goes to FILE for a full VACUUM: it would otherwise copy the database into RAM. */
export function runVacuum(db: EscritorioDb, mode: VacuumMode): void {
  if (mode === 'none') return;
  const sqlite = db.sqlite;
  if (mode === 'incremental') {
    sqlite.pragma('incremental_vacuum');
    return;
  }
  const tempStore = pragmaValue(sqlite, 'temp_store');
  sqlite.pragma('temp_store = FILE');
  try {
    sqlite.exec('VACUUM');
  } finally {
    sqlite.pragma(`temp_store = ${String(tempStore)}`);
  }
}

/**
 * Deletes a project with every session, event, payload, snapshot and aggregate under it. Other projects are not
 * touched. Throws `PROJECT_NOT_FOUND`. Do not run ingestion for this project meanwhile (events that arrive during the
 * operation would re-create it); pause its sessions in the app first.
 */
export function deleteProject(
  db: EscritorioDb,
  projectId: string,
  options: DeleteProjectOptions = {},
): DeleteStats {
  if (db.readOnly) throw new RepoError('READ_ONLY', 'cannot write through a read-only handle');
  const sqlite = db.sqlite;
  if (sqlite.inTransaction) {
    throw new RepoError(
      'IN_TRANSACTION',
      'deleteProject runs its own transactions; none may be open',
    );
  }
  const batchSize = options.batchSize ?? 5000;
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new RepoError('INVALID_ARGUMENT', 'batchSize must be a positive integer');
  }
  const vacuum = options.vacuum ?? 'incremental';
  const started = performance.now();
  const projectRef = prepared(sqlite, 'SELECT id FROM projects WHERE project_id = ?')
    .pluck()
    .get(projectId) as number | undefined;
  if (projectRef === undefined) throw new RepoError('PROJECT_NOT_FOUND', 'project not found');

  const sessions = prepared(
    sqlite,
    'SELECT id, event_count FROM sessions WHERE project_ref = ? ORDER BY id',
  ).all(projectRef) as { id: number; event_count: number }[];
  const eventsTotal = sessions.reduce((sum, s) => sum + s.event_count, 0);
  let eventsDeleted = 0;
  let sessionsDone = 0;
  const report = (phase: DeleteProgress['phase']): void => {
    options.onProgress?.({
      phase,
      sessionsDone,
      sessionsTotal: sessions.length,
      eventsDeleted,
      eventsTotal,
    });
  };

  // The caches of the ingestion point at rows that are about to disappear.
  clearIngestCaches(db);
  try {
    return withSecureDelete(sqlite, () => {
      truncateWal(db);
      const fileBytesBefore = databaseFileBytes(db);

      const deleteBatch = prepared(
        sqlite,
        'DELETE FROM events WHERE seq IN (SELECT seq FROM events WHERE session_ref = ? LIMIT ?)',
      );
      const remaining = prepared(
        sqlite,
        'SELECT count(*) FROM events WHERE session_ref = ?',
      ).pluck();
      const deleteSession = prepared(sqlite, 'DELETE FROM sessions WHERE id = ?');
      for (const session of sessions) {
        for (;;) {
          const deleted = deleteBatch.run(session.id, batchSize).changes;
          eventsDeleted += deleted;
          report('events');
          if (deleted < batchSize) break;
        }
        // Whatever arrived in the meantime goes with the session row (cascade).
        eventsDeleted += remaining.get(session.id) as number;
        deleteSession.run(session.id);
        sessionsDone += 1;
        report('session');
      }
      prepared(sqlite, 'DELETE FROM projects WHERE id = ?').run(projectRef);
      report('project');

      runVacuum(db, vacuum);
      report('vacuum');
      // The copies made before migrations (SR-127) hold the deleted project too (SR-125, DB-08).
      if (db.path !== ':memory:' && db.path !== '') removeBackups(db.path);
      const walTruncated = truncateWal(db);
      report('checkpoint');

      const fileBytesAfter = databaseFileBytes(db);
      report('done');
      return {
        projectId,
        sessionsDeleted: sessions.length,
        eventsDeleted,
        vacuum,
        walTruncated,
        fileBytesBefore,
        fileBytesAfter,
        bytesFreed: Math.max(0, fileBytesBefore - fileBytesAfter),
        elapsedMs: performance.now() - started,
      };
    });
  } finally {
    clearIngestCaches(db);
  }
}
