import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NormalizedEvent } from '@escritorio/contracts';
import { trustRedacted } from '@escritorio/core/trusted';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BACKUP_KEEP, backupDatabase, listBackups, removeBackups } from './backup.ts';
import { DatabaseOpenError, openDatabase, type EscritorioDb } from './client.ts';
import { DISK_CRITICAL_BYTES, DISK_LOW_BYTES, diskSpaceLevel, levelOf } from './disk.ts';
import { IngestError, ingestBatch } from './ingest/index.ts';
import { countRows, ingestTrusted, makeEvent, maskedPayload, maskedText } from './ingest/test-utils.ts';
import { loadMigrationFiles, migrateUp } from './migrate.ts';
import {
  PAYLOAD_STORE_MAX_BYTES,
  TRUNCATED_HEAD_CHARS,
  decodePayload,
  encodePayload,
} from './payload-codec.ts';
import { deleteProject } from './repos/delete-project.ts';
import { saveSnapshot } from './repos/snapshots.ts';
import { reprocessRedaction } from './reprocess/index.ts';

let work: string;
const opened: EscritorioDb[] = [];
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'escritorio-hardening-'));
});
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function mem(): EscritorioDb {
  const db = openDatabase({ path: ':memory:' });
  opened.push(db);
  return db;
}
function file(name: string): EscritorioDb {
  const db = openDatabase({ path: join(work, name) });
  opened.push(db);
  return db;
}
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the type parameter is the result type of this test helper
function one<T>(db: EscritorioDb, sql: string): T {
  return db.sqlite.prepare(sql).get() as T;
}
function sourceFiles(): { rel: string; text: string }[] {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const out: { rel: string; text: string }[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
        out.push({ rel: relative(root, full), text: readFileSync(full, 'utf8') });
      }
    }
  };
  walk(root);
  return out;
}

// ---------------------------------------------------------------------------------- SR-124 / SEC-040

describe('SR-124: trusted_schema OFF, no raw SQL, no extensions', () => {
  it('every connection (memory, file, read-only) runs with trusted_schema = 0', () => {
    expect(mem().sqlite.pragma('trusted_schema', { simple: true })).toBe(0);
    const rw = file('t.db');
    expect(rw.sqlite.pragma('trusted_schema', { simple: true })).toBe(0);
    rw.close();
    const ro = openDatabase({ path: join(work, 't.db'), readonly: true });
    opened.push(ro);
    expect(ro.sqlite.pragma('trusted_schema', { simple: true })).toBe(0);
  });

  it('no source file uses sql.raw or loadExtension (grep gate)', () => {
    const offenders = sourceFiles()
      .filter((f) => /\bsql\.raw\b|\bloadExtension\b/.test(f.text))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it('hostile text in event fields is stored literally and drops nothing', () => {
    const db = mem();
    const tables = countRows(db, "sqlite_master WHERE type = 'table'");
    const hostile = ["'); DROP TABLE events;--", '" OR 1=1 --', "x'; DELETE FROM sessions; --"];
    ingestTrusted(
      db,
      hostile.map((text, i) =>
        makeEvent({ n: 9_100 + i, atMs: i, tool: text, target: text, payload: { text } }),
      ),
    );
    expect(countRows(db, "sqlite_master WHERE type = 'table'")).toBe(tables);
    expect(countRows(db, 'events')).toBe(3);
    expect(db.sqlite.prepare('SELECT tool FROM events ORDER BY seq').pluck().all()).toEqual(hostile);
  });
});

// ---------------------------------------------------------------------------------- SR-129 / SEC-041

describe('SR-129: ingestBatch only takes verified RedactedEvent', () => {
  it('a raw NormalizedEvent does not compile', () => {
    const db = mem();
    const raw: NormalizedEvent = makeEvent();
    // @ts-expect-error SR-129: a NormalizedEvent that did not go through redact is not a RedactedEvent
    expect(() => ingestBatch(db, [raw])).toThrow(IngestError);
  });

  it('a cast raw event is refused at runtime (NOT_REDACTED) and nothing is written', () => {
    const db = mem();
    const raw = makeEvent({ payload: { cmd: 'curl -H "Authorization: Bearer abc"' } });
    let error: unknown;
    try {
      ingestBatch(db, [trustRedacted(makeEvent({ n: 9_200 }), 'fixture'), raw as never]);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(IngestError);
    expect((error as IngestError).code).toBe('NOT_REDACTED');
    expect((error as IngestError).index).toBe(1);
    expect(countRows(db, 'events')).toBe(0);
    expect(countRows(db, 'sessions')).toBe(0);
    expect(countRows(db, 'event_payloads')).toBe(0);
  });

  it('a forged copy of a verified event (spread) is refused too', () => {
    const db = mem();
    const verified = trustRedacted(makeEvent({ n: 9_201 }), 'fixture');
    const forged = { ...verified, payload: { leaked: 'sk-live-0000' } };
    expect(() => ingestBatch(db, [forged as never])).toThrow(/not masked/);
    expect(countRows(db, 'events')).toBe(0);
  });

  it('the error message carries the index, never event content', () => {
    const db = mem();
    const secret = 'SEGREDO-CANARIO-9f3a';
    let message = '';
    try {
      ingestBatch(db, [makeEvent({ target: secret, payload: { secret } }) as never]);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).not.toBe('');
    expect(message).not.toContain(secret);
  });
});

describe('SR-129 / SEC-054: saveSnapshot only takes RedactedState', () => {
  it('a plain JSON object as the state does not compile, and fails closed at runtime (NOT_REDACTED)', () => {
    const db = mem();
    ingestTrusted(db, [makeEvent({ n: 9_600, atMs: 0 })]);
    const seq = one<{ seq: number }>(db, 'SELECT seq FROM events').seq;
    const sid = one<{ session_id: string }>(db, 'SELECT session_id FROM sessions').session_id;
    expect(() =>
      saveSnapshot(db, {
        sessionId: sid,
        anchorSeq: seq,
        stateVersion: 1,
        // @ts-expect-error SR-129: a raw object is not a RedactedState (only createSnapshot of core makes one)
        state: { texto: 'cru' },
      }),
    ).toThrow(expect.objectContaining({ code: 'NOT_REDACTED' }));
  });
});

// ---------------------------------------------------------------------------------- SR-049 / SEC-046

describe('SR-049: only sdk and app events move the status of a hosted session', () => {
  const status = (db: EscritorioDb): string =>
    one<{ status: string }>(db, 'SELECT status FROM sessions').status;

  it('a spool session_end naming a hosted session does not end it; an sdk one does', () => {
    const db = mem();
    ingestTrusted(db, [makeEvent({ kind: 'session_start', source: 'sdk', atMs: 0 })]);
    expect(one<{ origin: string }>(db, 'SELECT origin FROM sessions').origin).toBe('hosted');
    ingestTrusted(db, [makeEvent({ kind: 'session_end', source: 'hook', atMs: 100 })]);
    expect(status(db)).toBe('active');
    ingestTrusted(db, [makeEvent({ kind: 'session_end', source: 'transcript', atMs: 150 })]);
    expect(status(db)).toBe('active');
    ingestTrusted(db, [makeEvent({ kind: 'session_end', source: 'sdk', atMs: 200 })]);
    expect(status(db)).toBe('ended');
  });

  it('the forged event is still stored with its source (the unconfirmed mark is `source`)', () => {
    const db = mem();
    ingestTrusted(db, [
      makeEvent({ kind: 'session_start', source: 'sdk', atMs: 0 }),
      makeEvent({ kind: 'session_end', source: 'hook', atMs: 100 }),
    ]);
    const forged = db.sqlite
      .prepare("SELECT count(*) FROM events WHERE kind = 'session_end' AND source = 'hook'")
      .pluck()
      .get();
    expect(forged).toBe(1);
  });

  it('the same batch gives the same status in any order', () => {
    const evs = [
      makeEvent({ kind: 'session_start', source: 'sdk', atMs: 0 }),
      makeEvent({ kind: 'session_end', source: 'hook', atMs: 100 }),
    ];
    const a = mem();
    ingestTrusted(a, evs);
    const b = mem();
    ingestTrusted(b, [...evs].reverse());
    expect([status(a), status(b)]).toEqual(['active', 'active']);
  });

  it('an untrusted source with a ts in the future cannot freeze the status of a hosted session', () => {
    const db = mem();
    ingestTrusted(db, [makeEvent({ kind: 'session_start', source: 'sdk', atMs: 0 })]);
    const tenYears = 10 * 365 * 24 * 3600 * 1000;
    ingestTrusted(db, [makeEvent({ kind: 'tool_end', source: 'hook', atMs: tenYears })]);
    ingestTrusted(db, [makeEvent({ kind: 'session_end', source: 'sdk', atMs: 200 })]);
    expect(status(db)).toBe('ended');
    // status_ms follows only trusted statuses.
    expect(one<{ status_ms: number }>(db, 'SELECT status_ms FROM sessions').status_ms).toBeLessThan(
      Date.parse('2026-12-31'),
    );
  });

  it('a hosted status older than the last trusted one is still ignored', () => {
    const db = mem();
    ingestTrusted(db, [makeEvent({ kind: 'session_end', source: 'sdk', atMs: 500 })]);
    ingestTrusted(db, [makeEvent({ kind: 'session_start', source: 'sdk', atMs: 100 })]);
    expect(status(db)).toBe('ended');
  });

  it('a session that is not hosted keeps taking the status from any source', () => {
    const db = mem();
    ingestTrusted(db, [
      makeEvent({ kind: 'session_start', atMs: 0 }),
      makeEvent({ kind: 'session_end', atMs: 100 }),
    ]);
    expect(status(db)).toBe('ended');
  });
});

// ---------------------------------------------------------------------------------- SR-126

describe('SR-126: payload cap, disk levels, metadata-only mode', () => {
  it('a 5 MiB payload is stored truncated, with a marker and its original size', () => {
    const big = 'x'.repeat(5 * 1024 * 1024);
    const encoded = encodePayload({ blob: big }, { maxBytes: PAYLOAD_STORE_MAX_BYTES });
    const decoded = decodePayload(encoded.enc, encoded.data) as {
      _truncated: boolean;
      original_bytes: number;
      head: string;
    };
    expect(decoded._truncated).toBe(true);
    expect(decoded.original_bytes).toBe(Buffer.byteLength(JSON.stringify({ blob: big })));
    expect(decoded.head.length).toBe(TRUNCATED_HEAD_CHARS);
    expect(encoded.data.length).toBeLessThan(PAYLOAD_STORE_MAX_BYTES);
  });

  it('without maxBytes (snapshots) nothing is truncated', () => {
    const big = 'x'.repeat(3 * 1024 * 1024);
    const encoded = encodePayload({ blob: big });
    expect(decodePayload(encoded.enc, encoded.data)).toEqual({ blob: big });
  });

  it('a payload just under the cap is stored whole', () => {
    const body = 'y'.repeat(PAYLOAD_STORE_MAX_BYTES - 64);
    const encoded = encodePayload({ blob: body }, { maxBytes: PAYLOAD_STORE_MAX_BYTES });
    expect(decodePayload(encoded.enc, encoded.data)).toEqual({ blob: body });
  });

  it('ingestion applies the cap to the stored row', () => {
    const db = mem();
    ingestTrusted(db, [makeEvent({ payload: { blob: 'z'.repeat(5 * 1024 * 1024) } })]);
    const row = one<{ enc: number; data: Buffer }>(db, 'SELECT enc, data FROM event_payloads');
    expect((decodePayload(row.enc, row.data) as { _truncated?: boolean })._truncated).toBe(true);
  });

  it('levels: ok at 2 GiB or more, low below 2 GiB, critical below 500 MiB', () => {
    expect(levelOf(DISK_LOW_BYTES)).toBe('ok');
    expect(levelOf(DISK_LOW_BYTES - 1)).toBe('low');
    expect(levelOf(DISK_CRITICAL_BYTES)).toBe('low');
    expect(levelOf(DISK_CRITICAL_BYTES - 1)).toBe('critical');
    expect(diskSpaceLevel('x/y.db', { freeBytes: () => 100 })).toEqual({
      level: 'critical',
      freeBytes: 100,
    });
    expect(diskSpaceLevel(join(work, 'real.db')).freeBytes).toBeGreaterThan(0);
  });

  it('metadataOnly stores the event without payload text and without the first prompt', () => {
    const db = mem();
    ingestTrusted(
      db,
      [
        makeEvent({ kind: 'prompt', atMs: 0, payload: { prompt: 'texto do prompt CANARIO' } }),
        makeEvent({ kind: 'tool_end', atMs: 10, payload: { out: 'saida CANARIO' } }),
      ],
      { metadataOnly: true },
    );
    expect(countRows(db, 'events')).toBe(2);
    const rows = db.sqlite.prepare('SELECT enc, data FROM event_payloads').all() as {
      enc: number;
      data: Buffer;
    }[];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const p = decodePayload(row.enc, row.data) as { _metadata_only?: boolean };
      expect(p._metadata_only).toBe(true);
      expect(JSON.stringify(p)).not.toContain('CANARIO');
    }
    expect(
      one<{ first_prompt: string | null }>(db, 'SELECT first_prompt FROM sessions').first_prompt,
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------------- SR-127

describe('SR-127: quick_check on open and backup before a migration', () => {
  it('a damaged file is refused with INTEGRITY_CHECK_FAILED and left untouched', () => {
    const path = join(work, 'bad.db');
    const db = openDatabase({ path });
    ingestTrusted(
      db,
      Array.from({ length: 300 }, (_, i) =>
        makeEvent({ n: 9_300 + i, atMs: i, payload: { v: `valor-${String(i * 7919)}` } }),
      ),
    );
    db.sqlite.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
    const bytes = readFileSync(path);
    expect(bytes.length).toBeGreaterThan(16_384);
    for (let i = 8192; i < 8192 + 2048; i += 1) bytes[i] = 0xab;
    writeFileSync(path, bytes);
    const before = readFileSync(path);
    let error: unknown;
    try {
      openDatabase({ path });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect((error as DatabaseOpenError).code).toBe('INTEGRITY_CHECK_FAILED');
    expect(readFileSync(path).equals(before)).toBe(true);
  });

  it('quickCheck: false lets a worker open the file (opt out)', () => {
    const path = join(work, 'ok.db');
    openDatabase({ path }).close();
    const db = openDatabase({ path, quickCheck: false });
    opened.push(db);
    expect(db.sqlite.open).toBe(true);
  });

  it('opening an old database with a newer app leaves a verified backup first', () => {
    const path = join(work, 'old.db');
    const old = new Database(path);
    migrateUp(old, { to: 1 });
    old.exec("INSERT INTO redact_versions (version) VALUES ('antes-da-migracao')");
    old.close();
    expect(loadMigrationFiles().length).toBeGreaterThanOrEqual(2);
    const db = openDatabase({ path });
    opened.push(db);
    const backups = listBackups(path);
    expect(backups).toHaveLength(1);
    const copy = new Database(backups[0] ?? '', { readonly: true });
    expect(copy.prepare('SELECT version FROM redact_versions').pluck().all()).toEqual([
      'antes-da-migracao',
    ]);
    expect(copy.prepare('SELECT max(version) FROM schema_migrations').pluck().get()).toBe(1);
    copy.close();
    db.close();
    openDatabase({ path }).close();
    expect(listBackups(path)).toHaveLength(1);
  });

  it('a new database (nothing to protect) makes no backup', () => {
    const path = join(work, 'new.db');
    openDatabase({ path }).close();
    expect(listBackups(path)).toEqual([]);
  });

  it('keeps at most 3 backups and removeBackups clears them', () => {
    const path = join(work, 'many.db');
    const db = openDatabase({ path });
    opened.push(db);
    for (let i = 0; i < 5; i += 1) {
      backupDatabase(db.sqlite, path, 1, () => 1_800_000_000_000 + i * 1000);
    }
    const left = listBackups(path);
    expect(left).toHaveLength(BACKUP_KEEP);
    expect(statSync(left[0] ?? '').size).toBeGreaterThan(0);
    expect(removeBackups(path)).toBe(BACKUP_KEEP);
    expect(listBackups(path)).toEqual([]);
  });

  it('reprocessRedaction removes the backups that keep the old text (RX-22)', () => {
    const path = join(work, 'rep.db');
    const db = openDatabase({ path });
    opened.push(db);
    ingestTrusted(db, [
      makeEvent({ n: 9_450, atMs: 0, redact_version: 'v1', target: 'ANTIGO', payload: { a: 'ANTIGO' } }),
    ]);
    backupDatabase(db.sqlite, path, 1);
    expect(listBackups(path)).toHaveLength(1);
    const stats = reprocessRedaction(db, {
      currentVersion: 'v2',
      redact: (input) => ({
        target: input.target === null ? null : maskedText(input.target),
        payload: maskedPayload({ a: 'novo' }),
      }),
    });
    expect(stats.changed).toBe(1);
    expect(listBackups(path)).toEqual([]);
  });

  it('deleteProject removes the backups that may hold the deleted project (DB-08)', () => {
    const path = join(work, 'del.db');
    const db = openDatabase({ path });
    opened.push(db);
    ingestTrusted(db, [makeEvent({ n: 9_400, atMs: 0 })]);
    backupDatabase(db.sqlite, path, 1);
    expect(listBackups(path)).toHaveLength(1);
    const projectId = one<{ project_id: string }>(db, 'SELECT project_id FROM projects').project_id;
    deleteProject(db, projectId);
    expect(listBackups(path)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------- SR-128

describe('SR-128: the audit trail is insert-only', () => {
  function withAction(db: EscritorioDb): void {
    ingestTrusted(db, [
      makeEvent({ n: 9_500, kind: 'user_action', action: 'pause', outcome: 'applied', atMs: 0 }),
    ]);
  }

  it('UPDATE on user_actions fails', () => {
    const db = mem();
    withAction(db);
    expect(() => db.sqlite.exec("UPDATE user_actions SET outcome = 'failed'")).toThrow(
      /append-only/,
    );
    expect(one<{ outcome: string }>(db, 'SELECT outcome FROM user_actions').outcome).toBe(
      'applied',
    );
  });

  it('a direct DELETE on user_actions fails', () => {
    const db = mem();
    withAction(db);
    expect(() => db.sqlite.exec('DELETE FROM user_actions')).toThrow(/append-only/);
    expect(countRows(db, 'user_actions')).toBe(1);
  });

  it('deleting the project removes the rows (the cascade is the only way out)', () => {
    const db = mem();
    withAction(db);
    const projectId = one<{ project_id: string }>(db, 'SELECT project_id FROM projects').project_id;
    deleteProject(db, projectId);
    expect(countRows(db, 'user_actions')).toBe(0);
    expect(countRows(db, 'events')).toBe(0);
  });

  it('no source file updates or deletes the trail', () => {
    const hits = sourceFiles()
      .filter((f) => /(UPDATE|DELETE FROM)\s+user_actions/i.test(f.text))
      .map((f) => f.rel);
    expect(hits).toEqual([]);
  });

  it('migration 0002 installs the two triggers', () => {
    const db = new Database(':memory:');
    migrateUp(db);
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
      .pluck()
      .all();
    expect(names).toEqual(['trg_user_actions_no_direct_delete', 'trg_user_actions_no_update']);
    db.close();
  });
});
