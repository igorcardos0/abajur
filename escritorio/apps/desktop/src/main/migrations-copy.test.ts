import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  assertValidMigrationsTree,
  copyMigrations,
  diffHashes,
  hashTree,
  MIGRATIONS_DIST_DIRNAME,
  MigrationsCopyError,
} from '../../scripts/lib/migrations.ts';
import { MIGRATIONS_DIST_DIRNAME as CONVENTION, resolveMigrationsDir } from './migrations-dir.ts';

const SOURCE = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  'packages',
  'db',
  'src',
  'migrations',
);

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'esc-mig-test-'));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('copy of the database migrations into dist/', () => {
  it('copies every migration of packages/db with the same SHA-256 for up.sql and down.sql', async () => {
    const dest = path.join(tmp, 'dist', 'migrations');
    const { files } = await copyMigrations(SOURCE, dest);

    const [from, to] = [await hashTree(SOURCE), await hashTree(dest)];
    expect(files.length).toBeGreaterThan(0);
    expect(Object.keys(to)).toEqual(Object.keys(from));
    expect(to).toEqual(from);
    expect(files.every((file) => /^\d{4}_[a-z0-9_]+\/(up|down)\.sql$/.test(file))).toBe(true);
    // Both sides of every migration are there (the migrator refuses a folder without one of them).
    const dirs = new Set(files.map((file) => file.split('/')[0] ?? ''));
    for (const dir of dirs) {
      expect(files).toContain(`${dir}/up.sql`);
      expect(files).toContain(`${dir}/down.sql`);
    }
  });

  it('is byte for byte (line endings untouched, so the recorded checksum of up.sql still matches)', async () => {
    const source = path.join(tmp, 'source');
    await mkdir(path.join(source, '0001_crlf'), { recursive: true });
    const crlf = Buffer.from('CREATE TABLE t (x INTEGER);\r\n-- comment\r\n');
    await writeFile(path.join(source, '0001_crlf', 'up.sql'), crlf);
    await writeFile(path.join(source, '0001_crlf', 'down.sql'), 'DROP TABLE t;\n');
    const dest = path.join(tmp, 'out');
    await copyMigrations(source, dest);
    expect(Buffer.compare(await readFile(path.join(dest, '0001_crlf', 'up.sql')), crlf)).toBe(0);
  });

  it('replaces a previous copy: a migration removed at the source does not survive', async () => {
    const dest = path.join(tmp, 'dist', 'migrations');
    await mkdir(path.join(dest, '9999_stale'), { recursive: true });
    await writeFile(path.join(dest, '9999_stale', 'up.sql'), 'SELECT 1;');
    await writeFile(path.join(dest, '9999_stale', 'down.sql'), 'SELECT 1;');
    await copyMigrations(SOURCE, dest);
    expect(Object.keys(await hashTree(dest)).some((file) => file.startsWith('9999_stale'))).toBe(
      false,
    );
  });

  it('refuses a source that is not a valid migrations tree', async () => {
    const empty = path.join(tmp, 'empty');
    await mkdir(empty);
    await expect(assertValidMigrationsTree(empty)).rejects.toThrow(MigrationsCopyError);

    const missingDown = path.join(tmp, 'missing-down');
    await mkdir(path.join(missingDown, '0001_init'), { recursive: true });
    await writeFile(path.join(missingDown, '0001_init', 'up.sql'), 'SELECT 1;');
    await expect(copyMigrations(missingDown, path.join(tmp, 'o1'))).rejects.toThrow(
      /exactly down.sql and up.sql/,
    );

    const badName = path.join(tmp, 'bad-name');
    await mkdir(path.join(badName, 'init'), { recursive: true });
    await expect(copyMigrations(badName, path.join(tmp, 'o2'))).rejects.toThrow(
      /bad migration folder name/,
    );
  });

  it('detects a tampered, missing or extra file', () => {
    const expected = { '0001_init/up.sql': 'aa', '0001_init/down.sql': 'bb' };
    expect(diffHashes(expected, expected)).toEqual([]);
    expect(diffHashes(expected, { ...expected, '0001_init/up.sql': 'cc' })).toEqual([
      'different content in 0001_init/up.sql',
    ]);
    expect(diffHashes(expected, { '0001_init/up.sql': 'aa' })).toEqual([
      'missing 0001_init/down.sql',
    ]);
    expect(diffHashes(expected, { ...expected, '0002_x/up.sql': 'dd' })).toEqual([
      'extra 0002_x/up.sql',
    ]);
  });
});

describe('convention exported to the consumers', () => {
  it('is dist/migrations below app.getAppPath(), the same folder the build copies to', () => {
    expect(CONVENTION).toBe('migrations');
    expect(MIGRATIONS_DIST_DIRNAME).toBe(CONVENTION);
    expect(resolveMigrationsDir('C:\\app\\resources\\app.asar')).toBe(
      path.join('C:\\app\\resources\\app.asar', 'dist', 'migrations'),
    );
  });
});
