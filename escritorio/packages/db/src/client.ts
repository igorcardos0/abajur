import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrateUp } from './migrate.ts';
import * as schema from './schema/index.ts';

/**
 * Opening the Escritorio database (docs/dados/modelo.md, PRAGMAs).
 *
 * THREADS: a better-sqlite3 handle belongs to the thread that opened it and cannot be passed to another one.
 * The ingestion and the control server run in a worker / utilityProcess (REC-02): each of them calls
 * `openDatabase({ path })` for its own handle. WAL lets those handles read while one of them writes; writers
 * queue on `busy_timeout`. Never share an `EscritorioDb` across threads; share the path.
 */

export type EscritorioOrm = BetterSQLite3Database<typeof schema>;

export interface EscritorioDb {
  /** The raw better-sqlite3 handle: prepared statements for hot paths. */
  readonly sqlite: Database.Database;
  /** Drizzle on the same handle (typed queries for the cold paths). */
  readonly orm: EscritorioOrm;
  /** Path given to {@link openDatabase} (`:memory:` stays `:memory:`). */
  readonly path: string;
  /** True when opened with `readonly: true`. */
  readonly readOnly: boolean;
  /** Runs `PRAGMA optimize` (writable handles) and closes the handle. Safe to call twice. */
  close(): void;
}

export interface OpenDatabaseOptions {
  /** File path, or `:memory:` (tests). The caller resolves `%LOCALAPPDATA%\Escritorio\escritorio.db`. */
  readonly path: string;
  /** Opens the file read-only (no migrations, no writes; the file must exist). */
  readonly readonly?: boolean;
  /** Path of `better_sqlite3.node` when the module cannot find it (Electron, packaged app; runbook 11.6). */
  readonly nativeBinding?: string;
  /** Apply pending migrations after opening. Defaults to `true`, and to `false` for a read-only handle. */
  readonly migrate?: boolean;
}

export class DatabaseOpenError extends Error {
  readonly code: 'WAL_UNAVAILABLE' | 'MIGRATE_READONLY';

  constructor(code: 'WAL_UNAVAILABLE' | 'MIGRATE_READONLY', message: string) {
    super(message);
    this.name = 'DatabaseOpenError';
    this.code = code;
  }
}

/** `auto_vacuum` values: 0 NONE, 1 FULL, 2 INCREMENTAL. */
export const AUTO_VACUUM_INCREMENTAL = 2;
export const BUSY_TIMEOUT_MS = 5000;
/** Negative = KiB: 64 MiB of page cache per handle. */
export const CACHE_SIZE_KIB = -65536;
/** Upper bound the WAL file is truncated to after a checkpoint (64 MiB). */
export const JOURNAL_SIZE_LIMIT_BYTES = 64 * 1024 * 1024;

function isTransient(path: string): boolean {
  return path === ':memory:' || path === '';
}

function configure(sqlite: Database.Database, path: string, readOnly: boolean): void {
  sqlite.pragma(`busy_timeout = ${String(BUSY_TIMEOUT_MS)}`);
  if (!readOnly) {
    // auto_vacuum only takes effect while the file has no tables: a new file is the one chance to get it.
    const empty = sqlite.prepare('SELECT count(*) FROM sqlite_master').pluck().get() === 0;
    if (empty) sqlite.pragma(`auto_vacuum = ${String(AUTO_VACUUM_INCREMENTAL)}`);
    const mode = sqlite.pragma('journal_mode = WAL', { simple: true });
    if (!isTransient(path) && mode !== 'wal') {
      throw new DatabaseOpenError(
        'WAL_UNAVAILABLE',
        `could not enable WAL on ${path} (got "${String(mode)}"): is it on a network drive?`,
      );
    }
    sqlite.pragma('synchronous = NORMAL');
    sqlite.pragma(`journal_size_limit = ${String(JOURNAL_SIZE_LIMIT_BYTES)}`);
  } else {
    sqlite.pragma('query_only = ON');
  }
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma(`cache_size = ${String(CACHE_SIZE_KIB)}`);
  sqlite.pragma('temp_store = MEMORY');
}

/**
 * Opens (and by default migrates) the database. On any failure the handle is closed before the error
 * propagates, so a failed open never leaves a file locked.
 */
export function openDatabase(options: OpenDatabaseOptions): EscritorioDb {
  const readOnly = options.readonly ?? false;
  const shouldMigrate = options.migrate ?? !readOnly;
  if (readOnly && shouldMigrate) {
    throw new DatabaseOpenError('MIGRATE_READONLY', 'a read-only handle cannot run migrations');
  }
  const { path } = options;
  if (!readOnly && !isTransient(path) && !existsSync(dirname(path))) {
    mkdirSync(dirname(path), { recursive: true });
  }

  const sqlite = new Database(path, {
    readonly: readOnly,
    fileMustExist: readOnly,
    ...(options.nativeBinding === undefined ? {} : { nativeBinding: options.nativeBinding }),
  });
  try {
    configure(sqlite, path, readOnly);
    if (shouldMigrate) migrateUp(sqlite);
    const orm = drizzle({ client: sqlite, schema });
    let closed = false;
    return {
      sqlite,
      orm,
      path,
      readOnly,
      close() {
        if (closed) return;
        closed = true;
        if (!readOnly && sqlite.open) {
          try {
            // Refresh planner statistics on large tables without scanning them entirely.
            sqlite.pragma('analysis_limit = 1000');
            sqlite.pragma('optimize');
          } catch {
            // Closing must not fail because statistics could not be refreshed (e.g. the disk is full).
          }
        }
        sqlite.close();
      },
    };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}
