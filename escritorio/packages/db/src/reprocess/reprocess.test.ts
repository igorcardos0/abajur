import type { JsonObject, JsonValue } from '@escritorio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type EscritorioDb } from '../client.ts';
import { maskedPayload, maskedText, stateOf,
  ingestTrusted as ingestBatch,
  counterIds,
  digestDb,
  fileContains,
  makeEvent,
  sessionId,
  tempDb,
  type TempDb,
} from '../ingest/test-utils.ts';
import { RepoError } from '../repos/errors.ts';
import { iterateTimeline } from '../repos/timeline.ts';
import { saveSnapshot } from '../repos/snapshots.ts';
import { getSession } from '../repos/sessions.ts';
import { countPendingRedaction, pendingRedactionByVersion, reprocessRedaction } from './index.ts';
import { REPROCESS_BATCH_SQL, type RedactFn, type RedactInput } from './reprocess.ts';

// Fixture-sized tests; the machine is shared with other builds, so leave room beyond vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const MARKER = 'SEGREDO-XYZ';
const MASK = '[REDACTED:secret]';

const opened: EscritorioDb[] = [];
const temps: TempDb[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  for (const t of temps.splice(0)) t.cleanup();
});

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof RepoError) return error.code;
    throw error;
  }
  return 'NO_ERROR';
}

function maskText(text: string): string {
  return text.replaceAll(MARKER, MASK);
}

function maskValue(value: JsonValue): JsonValue {
  if (typeof value === 'string') return maskText(value);
  if (Array.isArray(value)) return value.map(maskValue);
  if (value !== null && typeof value === 'object') {
    const out: JsonObject = {};
    for (const [k, v] of Object.entries(value)) out[k] = maskValue(v);
    return out;
  }
  return value;
}

/** The "new rules": mask the marker in the target and everywhere in the payload. */
const redact: RedactFn = ({ target, payload }) => ({
  target: target === null ? null : maskedText(maskText(target)),
  payload: maskedPayload(maskValue(payload) as JsonObject),
});

interface World {
  readonly t: TempDb;
  readonly db: EscritorioDb;
}

const OPTS = () => ({ newId: counterIds(), now: () => 1_800_000_000_000 });

/**
 * S1: marker in the first prompt, a target and a payload. S2: marker in one payload only. S3: clean, with a prompt.
 * All stored with version v1 (60 events each, 3 projects). S4: already at v2. Every session is `fresh` and S1..S3 have
 * a snapshot, as if the refresh and the replay had already run.
 */
function world(): World {
  const t = tempDb();
  temps.push(t);
  const db = t.open();
  opened.push(db);
  const opts = OPTS();
  const filler = (session: number, from: number, to: number, version: string) =>
    Array.from({ length: to - from }, (_, i) =>
      makeEvent({
        n: session * 1000 + from + i,
        session,
        project_dir: `C:\\p\\proj${String(session)}`,
        atMs: (from + i) * 10,
        redact_version: version,
        tool: 'Read',
        target: `C:\\p\\proj${String(session)}\\f${String(i)}.ts`,
        payload: { i, note: 'sem segredo' },
      }),
    );
  const sessionStart = (session: number, version = 'v1') =>
    makeEvent({
      n: session * 1000,
      session,
      project_dir: `C:\\p\\proj${String(session)}`,
      kind: 'session_start',
      atMs: 0,
      redact_version: version,
    });
  ingestBatch(
    db,
    [
      sessionStart(1),
      makeEvent({
        n: 1001,
        session: 1,
        project_dir: 'C:\\p\\proj1',
        kind: 'prompt',
        atMs: 1,
        redact_version: 'v1',
        payload: { prompt: `${MARKER} faça isto` },
      }),
      makeEvent({
        n: 1002,
        session: 1,
        project_dir: 'C:\\p\\proj1',
        kind: 'tool_start',
        atMs: 2,
        redact_version: 'v1',
        tool: 'Bash',
        target: `cat ${MARKER}.txt`,
        payload: { cmd: `cat ${MARKER}.txt` },
      }),
      ...filler(1, 3, 60, 'v1'),
      sessionStart(2),
      makeEvent({
        n: 2001,
        session: 2,
        project_dir: 'C:\\p\\proj2',
        kind: 'tool_end',
        atMs: 5,
        redact_version: 'v1',
        payload: { out: { nested: [MARKER, 'ok'] } },
      }),
      ...filler(2, 2, 60, 'v1'),
      sessionStart(3),
      makeEvent({
        n: 3001,
        session: 3,
        project_dir: 'C:\\p\\proj3',
        kind: 'prompt',
        atMs: 1,
        redact_version: 'v1',
        payload: { prompt: 'inocente' },
      }),
      ...filler(3, 2, 60, 'v1'),
      sessionStart(4, 'v2'),
      ...filler(4, 1, 60, 'v2'),
    ],
    opts,
  );
  for (const s of [1, 2, 3]) {
    const first = db.sqlite
      .prepare(
        'SELECT e.seq FROM events e JOIN sessions s ON s.id = e.session_ref WHERE s.session_id = ? ORDER BY e.ts_ms, e.seq LIMIT 1',
      )
      .pluck()
      .get(sessionId(s)) as number;
    saveSnapshot(db, {
      sessionId: sessionId(s),
      anchorSeq: first,
      state: stateOf({ sess: s, note: s === 1 ? MARKER : 'limpo' }),
      stateVersion: 1,
      nowMs: 42,
    });
  }
  db.sqlite.exec("UPDATE sessions SET agg_state = 'fresh'");
  return { t, db };
}

function markerInFiles(db: EscritorioDb): boolean {
  return fileContains(db.path, MARKER) || fileContains(`${db.path}-wal`, MARKER);
}

function count(db: EscritorioDb, sql: string, ...params: unknown[]): number {
  return db.sqlite
    .prepare(sql)
    .pluck()
    .get(...params) as number;
}

describe('reprocessRedaction', () => {
  it('masks only what the new version changes, updates the version, and leaves no trace of the old text in the file or the WAL', () => {
    const { db } = world();
    expect(markerInFiles(db)).toBe(true); // the scan can see it before
    const v1Events = count(
      db,
      "SELECT count(*) FROM events WHERE redact_ref = (SELECT id FROM redact_versions WHERE version = 'v1')",
    );
    expect(v1Events).toBe(180);
    expect(countPendingRedaction(db, 'v2')).toBe(v1Events);
    expect(countPendingRedaction(db, 'v1')).toBe(60); // seen from the other side: S4 is "old"
    expect(pendingRedactionByVersion(db, 'v2')).toEqual([{ version: 'v1', events: v1Events }]);
    expect(pendingRedactionByVersion(db, 'v1')).toEqual([{ version: 'v2', events: 60 }]);
    expect(pendingRedactionByVersion(db, 'v3')).toEqual([
      { version: 'v1', events: v1Events },
      { version: 'v2', events: 60 },
    ]);

    const seen: RedactInput[] = [];
    const stats = reprocessRedaction(db, {
      currentVersion: 'v2',
      batchSize: 7,
      redact: (input) => {
        if (seen.length < 3) seen.push({ ...input, payload: structuredClone(input.payload) });
        return redact(input);
      },
    });

    expect(stats).toMatchObject({
      currentVersion: 'v2',
      pendingBefore: v1Events,
      pendingAfter: 0,
      processed: v1Events,
      changed: 3, // the prompt and the Bash event of S1, the tool_end of S2
      failed: 0,
      gone: 0,
      sessionsAffected: 2,
      snapshotsDeleted: 2,
      stopped: false,
      walTruncated: true,
    });
    expect(stats.batches).toBe(Math.ceil(v1Events / 7));
    expect(seen.every((i) => i.redactVersion === 'v1' && i.currentVersion === 'v2')).toBe(true);

    // content: no marker left anywhere, and the replacement is in place
    expect(count(db, 'SELECT count(*) FROM events WHERE target LIKE ?', `%${MARKER}%`)).toBe(0);
    expect(
      count(db, "SELECT count(*) FROM events WHERE target = 'cat [REDACTED:secret].txt'"),
    ).toBe(1);
    const events = [
      ...iterateTimeline(db, { sessionId: sessionId(1) }),
      ...iterateTimeline(db, { sessionId: sessionId(2) }),
    ];
    expect(JSON.stringify(events)).not.toContain(MARKER);
    expect(JSON.stringify(events)).toContain(MASK);
    expect(events.every((e) => e.redact_version === 'v2')).toBe(true);
    expect(
      db.sqlite
        .prepare(
          'SELECT version FROM redact_versions WHERE id IN (SELECT DISTINCT redact_ref FROM events)',
        )
        .pluck()
        .all(),
    ).toEqual(['v2']);
    expect(countPendingRedaction(db, 'v2')).toBe(0);

    // derived data of the touched sessions is invalidated; the untouched ones are left alone
    expect(getSession(db, sessionId(1))?.title).toBe(`${MASK} faça isto`);
    const agg = Object.fromEntries(
      (
        db.sqlite.prepare('SELECT session_id, agg_state FROM sessions').all() as {
          session_id: string;
          agg_state: string;
        }[]
      ).map((r) => [r.session_id, r.agg_state]),
    );
    expect(agg).toEqual({
      [sessionId(1)]: 'dirty',
      [sessionId(2)]: 'dirty',
      [sessionId(3)]: 'fresh',
      [sessionId(4)]: 'fresh',
    });
    const snaps = db.sqlite
      .prepare(
        'SELECT s.session_id FROM replay_snapshots r JOIN sessions s ON s.id = r.session_ref ORDER BY 1',
      )
      .pluck()
      .all();
    expect(snaps).toEqual([sessionId(3)]);

    expect(markerInFiles(db)).toBe(false);
    expect(db.sqlite.pragma('secure_delete', { simple: true })).toBe(2); // back to FAST, which the ingestion keeps on
    expect(db.sqlite.pragma('integrity_check', { simple: true })).toBe('ok');
  });

  it('is idempotent: a second run finds no pendency and changes nothing', () => {
    const { db } = world();
    reprocessRedaction(db, { currentVersion: 'v2', redact });
    const digest = digestDb(db);
    let called = 0;
    const again = reprocessRedaction(db, {
      currentVersion: 'v2',
      redact: (i) => {
        called += 1;
        return redact(i);
      },
    });
    expect(again).toMatchObject({
      pendingBefore: 0,
      pendingAfter: 0,
      processed: 0,
      changed: 0,
      batches: 0,
      stopped: false,
    });
    expect(called).toBe(0);
    expect(digestDb(db)).toBe(digest);
  });

  it('is resumable: paused by shouldStop and resumed gives the same database as one uninterrupted run', () => {
    const one = world();
    reprocessRedaction(one.db, { currentVersion: 'v2', batchSize: 7, redact });

    const split = world();
    let batches = 0;
    const first = reprocessRedaction(split.db, {
      currentVersion: 'v2',
      batchSize: 7,
      redact,
      onProgress: (p) => {
        batches = p.batches;
      },
      shouldStop: () => batches >= 5,
    });
    expect(first).toMatchObject({ stopped: true, batches: 5, processed: 35 });
    expect(first.pendingAfter).toBe(first.pendingBefore - 35);
    // "the process died": a brand new handle on the same file picks up from what is still pending
    split.db.close();
    opened.splice(opened.indexOf(split.db), 1);
    const reopened = split.t.open();
    opened.push(reopened);
    expect(countPendingRedaction(reopened, 'v2')).toBe(first.pendingAfter);
    const second = reprocessRedaction(reopened, { currentVersion: 'v2', batchSize: 7, redact });
    expect(second).toMatchObject({
      stopped: false,
      pendingAfter: 0,
      processed: first.pendingAfter,
    });
    expect(first.changed + second.changed).toBe(3);

    expect(digestDb(reopened)).toBe(digestDb(one.db));
    expect(markerInFiles(reopened)).toBe(false);
  });

  it('a redact that throws skips THAT event (failed++), commits the rest of the batch, never writes the new version for it, and the next run retries', () => {
    const { db } = world();
    const poison = makeEvent({
      n: 9999,
      session: 3,
      project_dir: 'C:\\p\\proj3',
      atMs: 700,
      redact_version: 'v1',
      payload: { poison: true, secret: MARKER },
    });
    ingestBatch(db, [poison], OPTS());
    db.sqlite.exec("UPDATE sessions SET agg_state = 'fresh'"); // the ingestion marked S3 dirty; pretend the refresh ran
    const progress: number[] = [];
    const stats = reprocessRedaction(db, {
      currentVersion: 'v2',
      batchSize: 50,
      onProgress: (p) => progress.push(p.failed),
      redact: (input) => {
        if (input.payload.poison === true) throw new Error(`falhou com ${MARKER}`);
        return redact(input);
      },
    });
    expect(stats).toMatchObject({ failed: 1, pendingAfter: 1, changed: 3 });
    expect(stats.failures).toEqual([{ eventId: poison.event_id, code: 'REDACT_THREW' }]);
    expect(JSON.stringify(stats)).not.toContain(MARKER); // no content, not even from the error message
    expect(progress.at(-1)).toBe(1);
    // that event is untouched: still v1, still with its old payload; all the others are v2
    const row = db.sqlite
      .prepare(
        'SELECT r.version FROM events e JOIN redact_versions r ON r.id = e.redact_ref WHERE e.event_id = ?',
      )
      .pluck()
      .get(poison.event_id);
    expect(row).toBe('v1');
    expect(
      [...iterateTimeline(db, { sessionId: sessionId(3) })].find(
        (e) => e.event_id === poison.event_id,
      )?.payload,
    ).toEqual({ poison: true, secret: MARKER });
    expect(
      count(
        db,
        "SELECT count(*) FROM events WHERE redact_ref = (SELECT id FROM redact_versions WHERE version = 'v1')",
      ),
    ).toBe(1);
    // S3 only has the poison event pending; its snapshot and freshness were not touched by the failure
    expect(getSession(db, sessionId(3))).not.toBeNull();
    expect(
      count(
        db,
        "SELECT count(*) FROM sessions WHERE session_id = ? AND agg_state = 'fresh'",
        sessionId(3),
      ),
    ).toBe(1);

    // fixed rules: the next run finishes the job
    const retry = reprocessRedaction(db, { currentVersion: 'v2', redact });
    expect(retry).toMatchObject({ processed: 1, changed: 1, failed: 0, pendingAfter: 0 });
    expect(markerInFiles(db)).toBe(false);
  });

  it('counts unusable output and unreadable payloads as failures too, and truncates a mask that outgrew the target column', () => {
    const { db } = world();
    ingestBatch(
      db,
      [
        makeEvent({
          n: 9001,
          session: 3,
          project_dir: 'C:\\p\\proj3',
          atMs: 800,
          redact_version: 'v1',
          payload: { kind: 'bad-shape' },
        }),
        makeEvent({
          n: 9002,
          session: 3,
          project_dir: 'C:\\p\\proj3',
          atMs: 801,
          redact_version: 'v1',
          payload: { kind: 'array' },
        }),
        makeEvent({
          n: 9003,
          session: 3,
          project_dir: 'C:\\p\\proj3',
          atMs: 802,
          redact_version: 'v1',
          payload: { kind: 'no-payload-row' },
        }),
        makeEvent({
          n: 9004,
          session: 3,
          project_dir: 'C:\\p\\proj3',
          atMs: 803,
          redact_version: 'v1',
          target: 'curto',
          payload: { kind: 'grow' },
        }),
      ],
      OPTS(),
    );
    const orphan = count(
      db,
      'SELECT seq FROM events WHERE event_id = ?',
      makeEvent({ n: 9003 }).event_id,
    );
    db.sqlite.prepare('DELETE FROM event_payloads WHERE seq = ?').run(orphan);
    const stats = reprocessRedaction(db, {
      currentVersion: 'v2',
      redact: (input) => {
        if (input.payload.kind === 'bad-shape')
          return { target: 5, payload: {} } as unknown as ReturnType<RedactFn>;
        if (input.payload.kind === 'array')
          return { target: null, payload: [] } as unknown as ReturnType<RedactFn>;
        if (input.payload.kind === 'grow')
          return { target: maskedText('x'.repeat(1500)), payload: maskedPayload(input.payload) };
        return redact(input);
      },
    });
    expect(stats.failures.map((f) => f.code).sort()).toEqual([
      'INVALID_OUTPUT',
      'INVALID_OUTPUT',
      'PAYLOAD_UNREADABLE',
    ]);
    expect(stats).toMatchObject({ failed: 3, pendingAfter: 3 });
    const grown = db.sqlite
      .prepare('SELECT length(target) FROM events WHERE event_id = ?')
      .pluck()
      .get(makeEvent({ n: 9004 }).event_id);
    expect(grown).toBe(1000);
  });

  it('a database error in a batch rolls that batch back and throws; earlier batches stay and a later run completes', () => {
    const { db } = world();
    // fails when the payload row of a given event is rewritten (S4 is already current: pick an S2 event)
    const victim = count(
      db,
      'SELECT seq FROM events WHERE event_id = ?',
      makeEvent({ n: 2001 }).event_id,
    );
    db.sqlite
      .exec(`CREATE TEMP TRIGGER boom BEFORE UPDATE ON main.event_payloads WHEN NEW.seq = ${String(victim)}
      BEGIN SELECT RAISE(ABORT, 'disco cheio simulado'); END`);
    expect(() => reprocessRedaction(db, { currentVersion: 'v2', batchSize: 20, redact })).toThrow(
      'disco cheio simulado',
    );
    expect(db.sqlite.inTransaction).toBe(false);
    // the batch holding the victim is whole old; the batches before it are whole new
    const left = count(
      db,
      "SELECT count(*) FROM events WHERE redact_ref = (SELECT id FROM redact_versions WHERE version = 'v1')",
    );
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(180);
    const half = count(
      db,
      'SELECT count(*) FROM events e JOIN redact_versions r ON r.id = e.redact_ref WHERE r.version = ? AND e.seq >= ? AND e.seq < ?',
      'v2',
      victim - 5,
      victim + 5,
    );
    expect(half).toBeLessThan(10); // not a mix of the failed batch
    db.sqlite.exec('DROP TRIGGER boom');
    const done = reprocessRedaction(db, { currentVersion: 'v2', batchSize: 20, redact });
    expect(done).toMatchObject({ pendingAfter: 0, failed: 0 });
    expect(markerInFiles(db)).toBe(false);
  });

  it('the batch query uses idx_events_redact, in seq order, without sorting, before and after ANALYZE', () => {
    const { db } = world();
    const plan = () =>
      (
        db.sqlite.prepare(`EXPLAIN QUERY PLAN ${REPROCESS_BATCH_SQL}`).all(1, 0, 500) as {
          detail: string;
        }[]
      ).map((r) => r.detail);
    for (const when of ['before ANALYZE', 'after ANALYZE']) {
      const lines = plan();
      expect(lines.join('\n'), when).toContain('idx_events_redact');
      expect(lines.join('\n'), when).not.toContain('TEMP B-TREE');
      expect(lines.join('\n'), when).not.toMatch(/SCAN e\b/);
      db.sqlite.exec('ANALYZE');
    }
  });

  it('argument errors are typed and nothing is touched', () => {
    const { db, t } = world();
    const digest = digestDb(db);
    expect(code(() => reprocessRedaction(db, { currentVersion: '', redact }))).toBe(
      'INVALID_ARGUMENT',
    );
    expect(code(() => reprocessRedaction(db, { currentVersion: 'x'.repeat(65), redact }))).toBe(
      'INVALID_ARGUMENT',
    );
    expect(code(() => reprocessRedaction(db, { currentVersion: 'v2', redact, batchSize: 0 }))).toBe(
      'INVALID_ARGUMENT',
    );
    expect(code(() => countPendingRedaction(db, ''))).toBe('INVALID_ARGUMENT');
    db.sqlite.exec('BEGIN');
    expect(code(() => reprocessRedaction(db, { currentVersion: 'v2', redact }))).toBe(
      'IN_TRANSACTION',
    );
    db.sqlite.exec('ROLLBACK');
    const ro = openDatabase({ path: t.path, readonly: true });
    opened.push(ro);
    expect(code(() => reprocessRedaction(ro, { currentVersion: 'v2', redact }))).toBe('READ_ONLY');
    expect(countPendingRedaction(ro, 'v2')).toBeGreaterThan(0); // counting works read-only
    expect(digestDb(db)).toBe(digest);
  });

  it("vacuum: 'full' after the run rewrites the file and keeps the guarantees", () => {
    const { db } = world();
    const stats = reprocessRedaction(db, { currentVersion: 'v2', redact, vacuum: 'full' });
    expect(stats).toMatchObject({ pendingAfter: 0, walTruncated: true });
    expect(db.sqlite.pragma('temp_store', { simple: true })).toBe(2);
    expect(markerInFiles(db)).toBe(false);
    expect(db.sqlite.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(count(db, 'SELECT count(*) FROM events')).toBe(240);
  });
});
