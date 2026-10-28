import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type BetterSqlite3 from 'better-sqlite3';
import type { EscritorioDb } from './client.ts';

/**
 * Reversible migrations (docs/dados/modelo.md, Migrations).
 *
 * Layout: `src/migrations/NNNN_name/{up,down}.sql`. Each migration runs inside one `BEGIN IMMEDIATE`
 * transaction together with its bookkeeping row in `schema_migrations`, so a failure leaves nothing behind.
 * The recorded checksum is the SHA-256 of `up.sql` (line endings normalized to LF): editing a migration that has
 * been applied is an error. Drizzle's own migrator is not used because it has no `down`.
 *
 * SQLite limits that shape the SQL you may put in a migration: `PRAGMA foreign_keys` is a no-op inside a
 * transaction (use `PRAGMA defer_foreign_keys = ON` for table rebuilds) and `CREATE INDEX` blocks writers while
 * it builds (seconds for millions of rows; there is no CONCURRENTLY).
 */

export const MIGRATIONS_TABLE = 'schema_migrations';

/** Directory with the migrations shipped with this package. */
export const DEFAULT_MIGRATIONS_DIR: string = fileURLToPath(
  new URL('./migrations/', import.meta.url),
);

export type MigrationErrorCode =
  | 'INVALID_MIGRATION_FILES'
  | 'CHECKSUM_MISMATCH'
  | 'UNKNOWN_APPLIED_VERSION'
  | 'OUT_OF_ORDER'
  | 'INVALID_TARGET'
  | 'MIGRATION_FAILED';

export class MigrationError extends Error {
  readonly code: MigrationErrorCode;
  readonly version: number | null;

  constructor(
    code: MigrationErrorCode,
    message: string,
    version: number | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'MigrationError';
    this.code = code;
    this.version = version;
  }
}

export interface MigrationFile {
  readonly version: number;
  readonly name: string;
  /** Folder name, e.g. `0001_init`. */
  readonly dir: string;
  readonly upSql: string;
  readonly downSql: string;
  /** SHA-256 (hex) of `upSql` with LF line endings. */
  readonly checksum: string;
}

export interface MigrateOptions {
  /** Folder with the `NNNN_name` migrations. Defaults to the ones shipped with the package. */
  readonly migrationsDir?: string;
  /** Clock for `applied_ms` (tests). */
  readonly now?: () => number;
}

export interface MigrateUpOptions extends MigrateOptions {
  /** Highest version to apply. Defaults to the newest one on disk. */
  readonly to?: number;
}

export interface MigrateDownOptions extends MigrateOptions {
  /** Version to go back to (0 = empty schema). Every applied version above it is reverted. */
  readonly to: number;
}

export interface MigrationStatus {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
  readonly applied: boolean;
  readonly appliedMs: number | null;
  /** False when the migration was applied with a different `up.sql` than the one on disk. */
  readonly checksumMatches: boolean;
  /** False when the version is recorded as applied but the folder is gone. */
  readonly onDisk: boolean;
}

export interface MigrationResult {
  readonly from: number;
  readonly to: number;
  readonly versions: readonly number[];
}

type DbLike = EscritorioDb | BetterSqlite3.Database;

function sqliteOf(db: DbLike): BetterSqlite3.Database {
  return 'sqlite' in db ? db.sqlite : db;
}

const DIR_PATTERN = /^(\d{4})_([a-z0-9_]+)$/;

function checksumOf(upSql: string): string {
  return createHash('sha256').update(upSql.replaceAll('\r\n', '\n'), 'utf8').digest('hex');
}

/** Reads and validates the migration folders, ordered by version. */
export function loadMigrationFiles(dir: string = DEFAULT_MIGRATIONS_DIR): MigrationFile[] {
  if (!existsSync(dir)) {
    throw new MigrationError('INVALID_MIGRATION_FILES', `migrations folder not found: ${dir}`);
  }
  const files: MigrationFile[] = [];
  const seen = new Set<number>();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const match = DIR_PATTERN.exec(entry.name);
    if (!match) {
      throw new MigrationError(
        'INVALID_MIGRATION_FILES',
        `bad migration folder name: ${entry.name}`,
      );
    }
    const version = Number(match[1]);
    if (version < 1) {
      throw new MigrationError('INVALID_MIGRATION_FILES', 'migration numbers start at 0001');
    }
    if (seen.has(version)) {
      throw new MigrationError(
        'INVALID_MIGRATION_FILES',
        `two migrations with version ${String(version)}`,
        version,
      );
    }
    seen.add(version);
    const upPath = `${dir}/${entry.name}/up.sql`;
    const downPath = `${dir}/${entry.name}/down.sql`;
    if (!existsSync(upPath) || !existsSync(downPath)) {
      throw new MigrationError(
        'INVALID_MIGRATION_FILES',
        `${entry.name} needs both up.sql and down.sql`,
        version,
      );
    }
    const upSql = readFileSync(upPath, 'utf8');
    files.push({
      version,
      name: match[2] ?? '',
      dir: entry.name,
      upSql,
      downSql: readFileSync(downPath, 'utf8'),
      checksum: checksumOf(upSql),
    });
  }
  return files.sort((a, b) => a.version - b.version);
}

function ensureTable(sqlite: BetterSqlite3.Database): void {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_ms INTEGER NOT NULL
  ) STRICT`);
}

function hasTable(sqlite: BetterSqlite3.Database): boolean {
  return (
    sqlite
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(MIGRATIONS_TABLE) !== undefined
  );
}

interface AppliedRow {
  version: number;
  name: string;
  checksum: string;
  applied_ms: number;
}

function appliedRows(sqlite: BetterSqlite3.Database): AppliedRow[] {
  if (!hasTable(sqlite)) return [];
  return sqlite
    .prepare(`SELECT version, name, checksum, applied_ms FROM ${MIGRATIONS_TABLE} ORDER BY version`)
    .all() as AppliedRow[];
}

/** Highest applied version; 0 for a database without migrations. Read-only. */
export function currentVersion(db: DbLike): number {
  const rows = appliedRows(sqliteOf(db));
  return rows.at(-1)?.version ?? 0;
}

/** Disk and database side by side. Read-only; never throws for checksum differences (see `checksumMatches`). */
export function listMigrations(db: DbLike, options: MigrateOptions = {}): MigrationStatus[] {
  const files = loadMigrationFiles(options.migrationsDir);
  const applied = new Map(appliedRows(sqliteOf(db)).map((r) => [r.version, r]));
  const out: MigrationStatus[] = files.map((f) => {
    const row = applied.get(f.version);
    return {
      version: f.version,
      name: f.name,
      checksum: f.checksum,
      applied: row !== undefined,
      appliedMs: row?.applied_ms ?? null,
      checksumMatches: row === undefined || row.checksum === f.checksum,
      onDisk: true,
    };
  });
  const known = new Set(files.map((f) => f.version));
  for (const row of applied.values()) {
    if (known.has(row.version)) continue;
    out.push({
      version: row.version,
      name: row.name,
      checksum: row.checksum,
      applied: true,
      appliedMs: row.applied_ms,
      checksumMatches: true,
      onDisk: false,
    });
  }
  return out.sort((a, b) => a.version - b.version);
}

/** Every applied migration must exist on disk with the recorded checksum. */
function verifyApplied(rows: readonly AppliedRow[], files: readonly MigrationFile[]): void {
  const byVersion = new Map(files.map((f) => [f.version, f]));
  for (const row of rows) {
    const file = byVersion.get(row.version);
    if (!file) {
      throw new MigrationError(
        'UNKNOWN_APPLIED_VERSION',
        `database has migration ${String(row.version)} (${row.name}) that this build does not know: ` +
          'the database was written by a newer version of the app',
        row.version,
      );
    }
    if (file.checksum !== row.checksum) {
      throw new MigrationError(
        'CHECKSUM_MISMATCH',
        `migration ${file.dir} was edited after being applied (recorded ${row.checksum.slice(0, 12)}, ` +
          `on disk ${file.checksum.slice(0, 12)}); create a new migration instead`,
        row.version,
      );
    }
  }
}

/** Runs `body` in a BEGIN IMMEDIATE transaction; a failure rolls everything back and becomes a MigrationError. */
function runInTransaction<T>(
  sqlite: BetterSqlite3.Database,
  file: MigrationFile,
  body: () => T,
): T {
  try {
    return sqlite.transaction(body).immediate();
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new MigrationError(
      'MIGRATION_FAILED',
      `migration ${file.dir} failed and was rolled back: ${reason}`,
      file.version,
      { cause },
    );
  }
}

/**
 * Applies the pending migrations (versions above the current one, up to `to`), each in its own transaction.
 * Idempotent: with nothing pending it only verifies checksums. Safe against two processes opening the same file
 * at the same time (the second waits for the write lock, then finds nothing pending).
 */
export function migrateUp(db: DbLike, options: MigrateUpOptions = {}): MigrationResult {
  const sqlite = sqliteOf(db);
  const files = loadMigrationFiles(options.migrationsDir);
  const target = options.to ?? files.at(-1)?.version ?? 0;
  if (target !== 0 && !files.some((f) => f.version === target)) {
    throw new MigrationError(
      'INVALID_TARGET',
      `no migration with version ${String(target)}`,
      target,
    );
  }
  ensureTable(sqlite);
  const now = options.now ?? Date.now;
  const from = currentVersion(sqlite);
  const applied: number[] = [];
  for (const file of files) {
    if (file.version > target) break;
    // Re-read inside the loop: another process may have applied it meanwhile.
    const rows = appliedRows(sqlite);
    verifyApplied(rows, files);
    const current = rows.at(-1)?.version ?? 0;
    if (file.version <= current) {
      if (!rows.some((r) => r.version === file.version)) {
        throw new MigrationError(
          'OUT_OF_ORDER',
          `migration ${file.dir} is older than the newest applied one (${String(current)}) and was never applied`,
          file.version,
        );
      }
      continue;
    }
    const ran = runInTransaction(sqlite, file, () => {
      // Under the write lock: another process may have applied it since the read above.
      const done = sqlite
        .prepare(`SELECT 1 FROM ${MIGRATIONS_TABLE} WHERE version = ?`)
        .get(file.version);
      if (done !== undefined) return false;
      sqlite.exec(file.upSql);
      sqlite
        .prepare(
          `INSERT INTO ${MIGRATIONS_TABLE} (version, name, checksum, applied_ms) VALUES (?, ?, ?, ?)`,
        )
        .run(file.version, file.name, file.checksum, now());
      return true;
    });
    if (ran) applied.push(file.version);
  }
  return { from, to: currentVersion(sqlite), versions: applied };
}

/**
 * Reverts, newest first, every applied migration above `to`, each in its own transaction. Destroys data of the
 * reverted migrations: callers must copy the database file first.
 */
export function migrateDown(db: DbLike, options: MigrateDownOptions): MigrationResult {
  const sqlite = sqliteOf(db);
  const files = loadMigrationFiles(options.migrationsDir);
  ensureTable(sqlite);
  const rows = appliedRows(sqlite);
  verifyApplied(rows, files);
  const from = rows.at(-1)?.version ?? 0;
  if (!Number.isInteger(options.to) || options.to < 0 || options.to > from) {
    throw new MigrationError(
      'INVALID_TARGET',
      `cannot go down to ${String(options.to)} from version ${String(from)}`,
      options.to,
    );
  }
  if (options.to !== 0 && !rows.some((r) => r.version === options.to)) {
    throw new MigrationError(
      'INVALID_TARGET',
      `version ${String(options.to)} is not applied`,
      options.to,
    );
  }
  const byVersion = new Map(files.map((f) => [f.version, f]));
  const reverted: number[] = [];
  for (const row of [...rows].reverse()) {
    if (row.version <= options.to) break;
    const file = byVersion.get(row.version);
    if (!file) continue; // unreachable: verifyApplied already rejected unknown versions
    runInTransaction(sqlite, file, () => {
      sqlite.exec(file.downSql);
      sqlite.prepare(`DELETE FROM ${MIGRATIONS_TABLE} WHERE version = ?`).run(file.version);
    });
    reverted.push(file.version);
  }
  return { from, to: currentVersion(sqlite), versions: reverted };
}
