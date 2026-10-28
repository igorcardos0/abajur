import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AUTO_VACUUM_INCREMENTAL,
  BUSY_TIMEOUT_MS,
  CACHE_SIZE_KIB,
  DatabaseOpenError,
  JOURNAL_SIZE_LIMIT_BYTES,
  openDatabase,
} from './client.ts';
import { currentVersion, loadMigrationFiles } from './migrate.ts';
import { sessions } from './schema/index.ts';

let work: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'escritorio-client-'));
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function pragma(db: Database.Database, name: string): unknown {
  return db.pragma(name, { simple: true });
}

describe('openDatabase', () => {
  it('opens :memory:, migrated, with foreign keys on', () => {
    const db = openDatabase({ path: ':memory:' });
    expect(db.path).toBe(':memory:');
    expect(currentVersion(db)).toBe(loadMigrationFiles().length);
    expect(pragma(db.sqlite, 'foreign_keys')).toBe(1);
    expect(db.orm.select().from(sessions).all()).toEqual([]);
    db.close();
  });

  it('applies every PRAGMA of the model on a real file', () => {
    const file = join(work, 'e.db');
    const db = openDatabase({ path: file });
    expect(pragma(db.sqlite, 'journal_mode')).toBe('wal');
    expect(pragma(db.sqlite, 'auto_vacuum')).toBe(AUTO_VACUUM_INCREMENTAL);
    expect(pragma(db.sqlite, 'auto_vacuum')).toBe(2);
    expect(pragma(db.sqlite, 'synchronous')).toBe(1); // NORMAL
    expect(pragma(db.sqlite, 'foreign_keys')).toBe(1);
    expect(pragma(db.sqlite, 'busy_timeout')).toBe(BUSY_TIMEOUT_MS);
    expect(pragma(db.sqlite, 'cache_size')).toBe(CACHE_SIZE_KIB);
    expect(pragma(db.sqlite, 'temp_store')).toBe(2); // MEMORY
    expect(pragma(db.sqlite, 'journal_size_limit')).toBe(JOURNAL_SIZE_LIMIT_BYTES);
    expect(pragma(db.sqlite, 'wal_autocheckpoint')).toBe(1000);
    db.close();
  });

  it('keeps WAL and auto_vacuum when the file is reopened', () => {
    const file = join(work, 'r.db');
    openDatabase({ path: file }).close();
    const again = openDatabase({ path: file });
    expect(pragma(again.sqlite, 'journal_mode')).toBe('wal');
    expect(pragma(again.sqlite, 'auto_vacuum')).toBe(2);
    again.close();
  });

  it('does not change auto_vacuum of an existing database created without it', () => {
    const file = join(work, 'old.db');
    const legacy = new Database(file);
    legacy.exec('CREATE TABLE t (x)');
    legacy.close();
    const db = openDatabase({ path: file, migrate: false });
    expect(pragma(db.sqlite, 'auto_vacuum')).toBe(0);
    db.close();
  });

  it('creates missing parent folders', () => {
    const file = join(work, 'deep', 'er', 'x.db');
    const db = openDatabase({ path: file });
    expect(existsSync(file)).toBe(true);
    db.close();
  });

  it('lets a second handle (worker thread / utilityProcess) read what the first wrote', () => {
    const file = join(work, 'w.db');
    const writer = openDatabase({ path: file });
    const reader = openDatabase({ path: file, readonly: true });
    writer.sqlite.exec("INSERT INTO redact_versions (version) VALUES ('v1')");
    expect(reader.sqlite.prepare('SELECT version FROM redact_versions').all()).toEqual([
      { version: 'v1' },
    ]);
    reader.close();
    writer.close();
  });

  it('migrate: false leaves an empty database without schema', () => {
    const db = openDatabase({ path: ':memory:', migrate: false });
    expect(currentVersion(db)).toBe(0);
    expect(
      db.sqlite.prepare("SELECT count(*) FROM sqlite_master WHERE name = 'events'").pluck().get(),
    ).toBe(0);
    db.close();
  });

  it('is idempotent on close', () => {
    const db = openDatabase({ path: ':memory:' });
    db.close();
    expect(() => {
      db.close();
    }).not.toThrow();
    expect(db.sqlite.open).toBe(false);
  });
});

describe('read-only handles', () => {
  it('require an existing file and never create it', () => {
    const file = join(work, 'nope.db');
    expect(() => openDatabase({ path: file, readonly: true })).toThrow();
    expect(existsSync(file)).toBe(false);
  });

  it('refuse writes and refuse to migrate', () => {
    const file = join(work, 'ro.db');
    openDatabase({ path: file }).close();
    const ro = openDatabase({ path: file, readonly: true });
    expect(ro.readOnly).toBe(true);
    expect(() => ro.sqlite.exec("INSERT INTO redact_versions (version) VALUES ('x')")).toThrow(
      /readonly|read-only/i,
    );
    ro.close();
    expect(() => openDatabase({ path: file, readonly: true, migrate: true })).toThrow(
      DatabaseOpenError,
    );
  });
});

describe('failures never leave a handle open', () => {
  it('a file that is not a database', () => {
    const file = join(work, 'garbage.db');
    writeFileSync(file, Buffer.from('this is definitely not an sqlite database file '.repeat(30)));
    expect(() => openDatabase({ path: file })).toThrow();
    // On Windows an open handle would make the delete fail with EBUSY.
    expect(() => {
      rmSync(file);
    }).not.toThrow();
  });

  it('a migration error (tampered checksum) closes the handle', () => {
    const file = join(work, 'tampered.db');
    const ok = openDatabase({ path: file });
    ok.sqlite.exec("UPDATE schema_migrations SET checksum = 'bad'");
    ok.close();
    expect(() => openDatabase({ path: file })).toThrow(/edited after being applied/);
    expect(() => {
      rmSync(file);
      rmSync(`${file}-wal`, { force: true });
      rmSync(`${file}-shm`, { force: true });
    }).not.toThrow();
  });
});

describe('nativeBinding', () => {
  it('is handed to better-sqlite3 (a wrong path fails, the right one works)', () => {
    expect(() =>
      openDatabase({ path: ':memory:', nativeBinding: join(work, 'missing.node') }),
    ).toThrow();

    const require = createRequire(import.meta.url);
    const binding = join(
      dirname(require.resolve('better-sqlite3/package.json')),
      'build',
      'Release',
      'better_sqlite3.node',
    );
    if (!existsSync(binding)) return; // prebuilt layout differs: the failing half above already proves the option is used
    const db = openDatabase({ path: ':memory:', nativeBinding: binding });
    expect(pragma(db.sqlite, 'foreign_keys')).toBe(1);
    db.close();
  });
});
