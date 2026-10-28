// Copy of the database migrations (packages/db/src/migrations/NNNN_name/{up,down}.sql) into the desktop `dist/`.
//
// Why: `migrate.ts` of @escritorio/db reads the .sql files from disk, relative to `import.meta.url`
// (DEFAULT_MIGRATIONS_DIR). Once the package is bundled into dist/main/*.mjs that URL points at
// dist/main/migrations/, where nothing exists. The build copies the folder to dist/migrations/ and the consumer
// passes it explicitly: `migrateUp(db, { migrationsDir })` (docs/infra/runbook.md §12.3).
//
// The files are copied byte for byte (no line-ending conversion): the checksum recorded by the migrator is the
// SHA-256 of up.sql, and a copy that differs would be reported as CHECKSUM_MISMATCH on existing databases.
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';

// Folder name inside `dist/`: the convention exported to the consumers lives in src/main/migrations-dir.ts.
export { MIGRATIONS_DIST_DIRNAME } from '../../src/main/migrations-dir.ts';

/** `NNNN_name`, the same pattern as DIR_PATTERN in packages/db/src/migrate.ts. */
const MIGRATION_DIR_PATTERN = /^\d{4}_[a-z0-9_]+$/;
const MIGRATION_FILES = ['up.sql', 'down.sql'] as const;

export class MigrationsCopyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationsCopyError';
  }
}

/** SHA-256 (hex) of every file below `dir`, keyed by the POSIX relative path. Sorted by key. */
export async function hashTree(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(current: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        const relative = path.relative(dir, full).split(path.sep).join('/');
        out[relative] = createHash('sha256')
          .update(await readFile(full))
          .digest('hex');
      }
    }
  }
  await walk(dir);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** Throws unless `source` holds at least one `NNNN_name` folder and each has exactly up.sql and down.sql. */
export async function assertValidMigrationsTree(source: string): Promise<void> {
  const entries = await readdir(source, { withFileTypes: true });
  const dirs = entries.filter((entry) => entry.isDirectory());
  if (dirs.length === 0) throw new MigrationsCopyError(`no migration folders in ${source}`);
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      throw new MigrationsCopyError(`unexpected file in the migrations folder: ${entry.name}`);
    }
    if (!MIGRATION_DIR_PATTERN.test(entry.name)) {
      throw new MigrationsCopyError(`bad migration folder name: ${entry.name}`);
    }
    const files = (await readdir(path.join(source, entry.name))).sort();
    const expected = [...MIGRATION_FILES].sort();
    if (files.join('|') !== expected.join('|')) {
      throw new MigrationsCopyError(
        `${entry.name} must contain exactly ${expected.join(' and ')} (found: ${files.join(', ') || 'nothing'})`,
      );
    }
  }
}

export interface CopyMigrationsResult {
  /** POSIX relative paths copied, sorted. */
  readonly files: readonly string[];
}

/**
 * Replaces `dest` with a copy of `source` and checks that every file has the same SHA-256 afterwards.
 * `dest` is removed first (a migration deleted at the source must not survive in dist).
 */
export async function copyMigrations(source: string, dest: string): Promise<CopyMigrationsResult> {
  await assertValidMigrationsTree(source);
  await rm(dest, { recursive: true, force: true });
  await mkdir(path.dirname(dest), { recursive: true });
  await cp(source, dest, { recursive: true });
  const [fromHashes, toHashes] = [await hashTree(source), await hashTree(dest)];
  const diff = diffHashes(fromHashes, toHashes);
  if (diff.length > 0) {
    throw new MigrationsCopyError(`the copy differs from the source: ${diff.join('; ')}`);
  }
  return { files: Object.keys(toHashes) };
}

/** Human-readable differences between two hash maps (empty = identical). */
export function diffHashes(
  expected: Readonly<Record<string, string>>,
  actual: Readonly<Record<string, string>>,
): string[] {
  const problems: string[] = [];
  for (const [file, hash] of Object.entries(expected)) {
    const other = actual[file];
    if (other === undefined) problems.push(`missing ${file}`);
    else if (other !== hash) problems.push(`different content in ${file}`);
  }
  for (const file of Object.keys(actual)) {
    if (!(file in expected)) problems.push(`extra ${file}`);
  }
  return problems;
}
