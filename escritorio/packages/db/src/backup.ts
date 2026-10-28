import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import Database from 'better-sqlite3';

/*
 * Backup before a migration (SR-127, DB-06): a consistent copy (`VACUUM INTO`, only live pages, no free pages with
 * old text) next to the database file, verified with `quick_check`, at most {@link BACKUP_KEEP} kept. The path goes
 * in as a bound parameter, never into the SQL text (SR-124).
 *
 * The copy holds project content. EVERY purge path must also run {@link removeBackups}: `deleteProject` and
 * `reprocessRedaction` do (SR-125, DB-08, RX-22). A new operation that deletes or masks stored text has to do the
 * same, or the backups keep the old text.
 */

export const BACKUP_KEEP = 3;
const SUFFIX = '.bak-v';

export interface BackupResult {
  readonly path: string;
  readonly bytes: number;
  /** Older backups removed to stay within {@link BACKUP_KEEP}. */
  readonly pruned: readonly string[];
}

export class BackupError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'BackupError';
  }
}

/** Existing backups of `databasePath`, oldest first. */
export function listBackups(databasePath: string): string[] {
  const dir = dirname(databasePath);
  const prefix = `${basename(databasePath)}${SUFFIX}`;
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.startsWith(prefix) && !name.endsWith('-wal') && !name.endsWith('-shm'))
    .sort()
    .map((name) => join(dir, name));
}

/** Deletes every backup of `databasePath` (after "apagar projeto"). Returns how many were removed. */
export function removeBackups(databasePath: string): number {
  const all = listBackups(databasePath);
  for (const path of all) rmSync(path, { force: true });
  return all.length;
}

/**
 * Copies the open database to `<path>.bak-v<version>-<timestamp>` and checks the copy. Throws {@link BackupError}
 * (and removes the half-written copy) when the copy cannot be made or does not pass `quick_check`.
 */
export function backupDatabase(
  sqlite: Database.Database,
  databasePath: string,
  version: number,
  now: () => number = Date.now,
): BackupResult {
  const stamp = new Date(now()).toISOString().replaceAll(/[-:.]/g, '');
  const target = `${databasePath}${SUFFIX}${String(version).padStart(4, '0')}-${stamp}`;
  try {
    sqlite.prepare('VACUUM INTO ?').run(target);
    const copy = new Database(target, { readonly: true, fileMustExist: true });
    try {
      const rows = copy.pragma('quick_check') as { quick_check: string }[];
      if (rows.some((r) => r.quick_check !== 'ok')) throw new BackupError('backup failed quick_check');
    } finally {
      copy.close();
    }
  } catch (cause) {
    rmSync(target, { force: true });
    if (cause instanceof BackupError) throw cause;
    throw new BackupError('could not write a backup before the migration', { cause });
  }
  const all = listBackups(databasePath);
  const pruned = all.slice(0, Math.max(0, all.length - BACKUP_KEEP));
  for (const path of pruned) rmSync(path, { force: true });
  return { path: target, bytes: statSync(target).size, pruned };
}
