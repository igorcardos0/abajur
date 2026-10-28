import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_MIGRATIONS_DIR,
  MigrationError,
  currentVersion,
  listMigrations,
  loadMigrationFiles,
  migrateDown,
  migrateUp,
} from './migrate.ts';

const EXPECTED_TABLES = [
  'agent_files',
  'agent_metrics',
  'agent_model_tokens',
  'agent_tool_stats',
  'agents',
  'event_payloads',
  'events',
  'projects',
  'redact_versions',
  'replay_snapshots',
  'session_aggregates',
  'sessions',
  'tasks',
  'user_actions',
  'waves',
];

let work: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'escritorio-migrate-'));
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function memory(): Database.Database {
  return new Database(':memory:');
}

/** Everything the schema consists of, comparable between two databases. */
function schemaOf(db: Database.Database): string[] {
  const rows = db
    .prepare(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations' ORDER BY type, name",
    )
    .all() as { type: string; name: string; tbl_name: string; sql: string }[];
  return rows.map((r) => `${r.type}|${r.name}|${r.tbl_name}|${r.sql}`);
}

function tablesOf(db: Database.Database): string[] {
  return (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations' ORDER BY name",
      )
      .all() as { name: string }[]
  ).map((r) => r.name);
}

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof MigrationError) return e.code;
    throw e;
  }
  return 'NO_ERROR';
}

/** A migrations folder: the real 0001 plus two synthetic ones that exercise ordering and isolation. */
function makeDir(name = 'migrations', extra = true): string {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  cpSync(join(DEFAULT_MIGRATIONS_DIR, '0001_init'), join(dir, '0001_init'), { recursive: true });
  if (extra) {
    mkdirSync(join(dir, '0002_notes'));
    writeFileSync(
      join(dir, '0002_notes', 'up.sql'),
      'CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL) STRICT;\nCREATE INDEX idx_notes_body ON notes (body);\n',
    );
    writeFileSync(join(dir, '0002_notes', 'down.sql'), 'DROP TABLE notes;\n');
    mkdirSync(join(dir, '0003_notes_flag'));
    writeFileSync(
      join(dir, '0003_notes_flag', 'up.sql'),
      'ALTER TABLE notes ADD COLUMN flag INTEGER;\nCREATE TABLE tags (id INTEGER PRIMARY KEY) STRICT;\n',
    );
    writeFileSync(
      join(dir, '0003_notes_flag', 'down.sql'),
      'DROP TABLE tags;\nDROP INDEX idx_notes_body;\nALTER TABLE notes DROP COLUMN flag;\nCREATE INDEX idx_notes_body ON notes (body);\n',
    );
  }
  return dir;
}

describe('0001_init as shipped', () => {
  it('has well-formed folders: both files, unique contiguous numbering from 0001', () => {
    const files = loadMigrationFiles();
    expect(files.length).toBeGreaterThanOrEqual(1);
    expect(files[0]?.dir).toBe('0001_init');
    files.forEach((f, i) => {
      expect(f.version).toBe(i + 1);
      expect(f.upSql.trim()).not.toBe('');
      expect(f.downSql.trim()).not.toBe('');
      expect(f.checksum).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  it('creates the whole schema on an empty database, all tables STRICT', () => {
    const db = memory();
    const result = migrateUp(db);
    expect(result.from).toBe(0);
    expect(result.to).toBe(loadMigrationFiles().length);
    expect(result.versions[0]).toBe(1);
    expect(tablesOf(db)).toEqual(EXPECTED_TABLES);
    const lax = db
      .prepare(
        "SELECT name FROM pragma_table_list WHERE schema = 'main' AND strict = 0 AND name NOT LIKE 'sqlite_%'",
      )
      .all() as { name: string }[];
    expect(lax.map((r) => r.name)).toEqual([]);
    db.close();
  });

  it('is idempotent: a second run applies nothing', () => {
    const db = memory();
    migrateUp(db);
    const before = schemaOf(db);
    const again = migrateUp(db);
    expect(again.versions).toEqual([]);
    expect(again.from).toBe(again.to);
    expect(schemaOf(db)).toEqual(before);
    db.close();
  });

  it('up -> down(0) -> up yields exactly the same sqlite_master', () => {
    const db = memory();
    migrateUp(db);
    const first = schemaOf(db);
    const down = migrateDown(db, { to: 0 });
    expect(down.to).toBe(0);
    expect(currentVersion(db)).toBe(0);
    expect(tablesOf(db)).toEqual([]);
    expect(schemaOf(db)).toEqual([]);
    migrateUp(db);
    expect(schemaOf(db)).toEqual(first);
    db.close();
  });

  it('down leaves no object behind (indexes included)', () => {
    const db = memory();
    migrateUp(db);
    migrateDown(db, { to: 0 });
    const left = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations'",
      )
      .all();
    expect(left).toEqual([]);
    db.close();
  });

  it('records name, SHA-256 of up.sql and the time', () => {
    const db = memory();
    migrateUp(db, { now: () => 1_700_000_000_000 });
    const row = db.prepare('SELECT * FROM schema_migrations WHERE version = 1').get() as {
      name: string;
      checksum: string;
      applied_ms: number;
    };
    expect(row.name).toBe('init');
    expect(row.checksum).toBe(loadMigrationFiles()[0]?.checksum);
    expect(row.applied_ms).toBe(1_700_000_000_000);
    db.close();
  });
});

describe('versions in isolation (synthetic 0002 and 0003)', () => {
  it('each down restores exactly the schema of the previous version', () => {
    const dir = makeDir();
    const snapshots: string[][] = [];
    for (let v = 0; v <= 3; v += 1) {
      const db = memory();
      if (v > 0) migrateUp(db, { migrationsDir: dir, to: v });
      snapshots.push(schemaOf(db));
      db.close();
    }
    for (let v = 3; v >= 1; v -= 1) {
      const db = memory();
      migrateUp(db, { migrationsDir: dir });
      migrateDown(db, { migrationsDir: dir, to: v - 1 });
      expect(currentVersion(db)).toBe(v - 1);
      expect(schemaOf(db), `down from 3 to ${String(v - 1)}`).toEqual(snapshots[v - 1]);
      db.close();
    }
  });

  it('a single-step down only reverts the newest migration', () => {
    const dir = makeDir();
    const db = memory();
    migrateUp(db, { migrationsDir: dir });
    const result = migrateDown(db, { migrationsDir: dir, to: 2 });
    expect(result).toEqual({ from: 3, to: 2, versions: [3] });
    expect(tablesOf(db)).toContain('notes');
    expect(tablesOf(db)).not.toContain('tags');
    db.close();
  });

  it('migrateUp honors `to`', () => {
    const dir = makeDir();
    const db = memory();
    expect(migrateUp(db, { migrationsDir: dir, to: 2 }).versions).toEqual([1, 2]);
    expect(currentVersion(db)).toBe(2);
    expect(migrateUp(db, { migrationsDir: dir }).versions).toEqual([3]);
    db.close();
  });

  it('rejects impossible targets', () => {
    const dir = makeDir();
    const db = memory();
    migrateUp(db, { migrationsDir: dir, to: 2 });
    expect(code(() => migrateUp(db, { migrationsDir: dir, to: 9 }))).toBe('INVALID_TARGET');
    expect(code(() => migrateDown(db, { migrationsDir: dir, to: 5 }))).toBe('INVALID_TARGET');
    expect(code(() => migrateDown(db, { migrationsDir: dir, to: -1 }))).toBe('INVALID_TARGET');
    db.close();
  });

  it('keeps the data of the migrations that stay applied', () => {
    const dir = makeDir();
    const db = memory();
    migrateUp(db, { migrationsDir: dir, to: 2 });
    db.prepare("INSERT INTO notes (body) VALUES ('keep me')").run();
    migrateUp(db, { migrationsDir: dir });
    migrateDown(db, { migrationsDir: dir, to: 2 });
    expect(db.prepare('SELECT body FROM notes').all()).toEqual([{ body: 'keep me' }]);
    db.close();
  });
});

describe('checksum, order and failures', () => {
  it('refuses to run when an applied up.sql was edited', () => {
    const dir = makeDir();
    const db = memory();
    migrateUp(db, { migrationsDir: dir });
    writeFileSync(
      join(dir, '0002_notes', 'up.sql'),
      'CREATE TABLE notes (id INTEGER PRIMARY KEY) STRICT;\n',
    );
    expect(code(() => migrateUp(db, { migrationsDir: dir }))).toBe('CHECKSUM_MISMATCH');
    expect(code(() => migrateDown(db, { migrationsDir: dir, to: 0 }))).toBe('CHECKSUM_MISMATCH');
    expect(
      listMigrations(db, { migrationsDir: dir }).find((m) => m.version === 2)?.checksumMatches,
    ).toBe(false);
    db.close();
  });

  it('refuses to run when the recorded checksum was tampered with', () => {
    const db = memory();
    migrateUp(db);
    db.prepare("UPDATE schema_migrations SET checksum = 'deadbeef' WHERE version = 1").run();
    expect(code(() => migrateUp(db))).toBe('CHECKSUM_MISMATCH');
    db.close();
  });

  it('ignores line-ending differences (CRLF checkout) in the checksum', () => {
    const dir = makeDir('crlf', false);
    const db = memory();
    migrateUp(db, { migrationsDir: dir });
    const up = readFileSync(join(dir, '0001_init', 'up.sql'), 'utf8').replaceAll('\r\n', '\n');
    writeFileSync(join(dir, '0001_init', 'up.sql'), up.replaceAll('\n', '\r\n'));
    expect(() => migrateUp(db, { migrationsDir: dir })).not.toThrow();
    db.close();
  });

  it('refuses a database written by a newer app (unknown applied version)', () => {
    const db = memory();
    migrateUp(db);
    db.prepare("INSERT INTO schema_migrations VALUES (99, 'future', 'abc', 1)").run();
    expect(code(() => migrateUp(db))).toBe('UNKNOWN_APPLIED_VERSION');
    expect(listMigrations(db).find((m) => m.version === 99)?.onDisk).toBe(false);
    db.close();
  });

  it('refuses a migration numbered below the newest applied one', () => {
    const dir = makeDir('ooo', false);
    mkdirSync(join(dir, '0003_late'));
    writeFileSync(
      join(dir, '0003_late', 'up.sql'),
      'CREATE TABLE late (id INTEGER PRIMARY KEY) STRICT;\n',
    );
    writeFileSync(join(dir, '0003_late', 'down.sql'), 'DROP TABLE late;\n');
    const db = memory();
    migrateUp(db, { migrationsDir: dir });
    mkdirSync(join(dir, '0002_gap'));
    writeFileSync(
      join(dir, '0002_gap', 'up.sql'),
      'CREATE TABLE gap (id INTEGER PRIMARY KEY) STRICT;\n',
    );
    writeFileSync(join(dir, '0002_gap', 'down.sql'), 'DROP TABLE gap;\n');
    expect(code(() => migrateUp(db, { migrationsDir: dir }))).toBe('OUT_OF_ORDER');
    db.close();
  });

  it('rolls back a failing migration completely', () => {
    const dir = makeDir('bad', false);
    mkdirSync(join(dir, '0002_bad'));
    writeFileSync(
      join(dir, '0002_bad', 'up.sql'),
      'CREATE TABLE half (id INTEGER PRIMARY KEY) STRICT;\nCREATE TABLE half (id INTEGER) STRICT;\n',
    );
    writeFileSync(join(dir, '0002_bad', 'down.sql'), 'DROP TABLE half;\n');
    const db = memory();
    expect(code(() => migrateUp(db, { migrationsDir: dir }))).toBe('MIGRATION_FAILED');
    expect(currentVersion(db)).toBe(1);
    expect(tablesOf(db)).not.toContain('half');
    db.close();
  });

  it('rolls back a failing down completely', () => {
    const dir = makeDir('baddown', false);
    mkdirSync(join(dir, '0002_x'));
    writeFileSync(
      join(dir, '0002_x', 'up.sql'),
      'CREATE TABLE x (id INTEGER PRIMARY KEY) STRICT;\n',
    );
    writeFileSync(join(dir, '0002_x', 'down.sql'), 'DROP TABLE x;\nDROP TABLE does_not_exist;\n');
    const db = memory();
    migrateUp(db, { migrationsDir: dir });
    expect(code(() => migrateDown(db, { migrationsDir: dir, to: 1 }))).toBe('MIGRATION_FAILED');
    expect(currentVersion(db)).toBe(2);
    expect(tablesOf(db)).toContain('x');
    db.close();
  });

  it('validates the folder layout', () => {
    const missingDown = join(work, 'nodown');
    mkdirSync(join(missingDown, '0001_a'), { recursive: true });
    writeFileSync(join(missingDown, '0001_a', 'up.sql'), 'SELECT 1;');
    expect(code(() => loadMigrationFiles(missingDown))).toBe('INVALID_MIGRATION_FILES');

    const badName = join(work, 'badname');
    mkdirSync(join(badName, 'init'), { recursive: true });
    expect(code(() => loadMigrationFiles(badName))).toBe('INVALID_MIGRATION_FILES');

    const dup = join(work, 'dup');
    for (const name of ['0001_a', '0001_b']) {
      mkdirSync(join(dup, name), { recursive: true });
      writeFileSync(join(dup, name, 'up.sql'), 'SELECT 1;');
      writeFileSync(join(dup, name, 'down.sql'), 'SELECT 1;');
    }
    expect(code(() => loadMigrationFiles(dup))).toBe('INVALID_MIGRATION_FILES');
    expect(code(() => loadMigrationFiles(join(work, 'missing')))).toBe('INVALID_MIGRATION_FILES');
  });
});

describe('existing database file', () => {
  it('reopening a migrated file applies nothing and keeps the data', () => {
    const file = join(work, 'a.db');
    const first = new Database(file);
    migrateUp(first);
    first.exec("INSERT INTO redact_versions (version) VALUES ('v1')");
    first.close();

    const second = new Database(file);
    expect(migrateUp(second).versions).toEqual([]);
    expect(second.prepare('SELECT version FROM redact_versions').all()).toEqual([
      { version: 'v1' },
    ]);
    second.close();
  });

  it('a second connection migrating the same file finds nothing pending', () => {
    const file = join(work, 'b.db');
    const a = new Database(file);
    const b = new Database(file);
    expect(migrateUp(a).versions).toEqual(loadMigrationFiles().map((f) => f.version));
    expect(migrateUp(b).versions).toEqual([]);
    a.close();
    b.close();
  });

  it('listMigrations reports applied and pending', () => {
    const dir = makeDir();
    const db = memory();
    migrateUp(db, { migrationsDir: dir, to: 1 });
    const list = listMigrations(db, { migrationsDir: dir });
    expect(list.map((m) => [m.version, m.applied])).toEqual([
      [1, true],
      [2, false],
      [3, false],
    ]);
    expect(currentVersion(memory())).toBe(0);
    db.close();
  });
});
