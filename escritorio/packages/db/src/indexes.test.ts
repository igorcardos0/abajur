import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, type EscritorioDb } from './client.ts';
import {
  HOT_QUERIES,
  explain,
  scansEvents,
  stretchedSession,
  usesTempSort,
  type HotQueryName,
} from './evidence-queries.ts';
import { cloneSession, ingestForTest, readFixtureEvents, FIXTURE_NAMES } from './test-support.ts';

/*
 * Index evidence (docs/dados/modelo.md, Indexes): EXPLAIN QUERY PLAN of every hot query on a database with tens
 * of thousands of events, before and after ANALYZE (PRAGMA optimize at close creates statistics, which can change
 * plans). The same queries were measured on ~200 thousand events; see the document. The volume here is smaller
 * only to keep `pnpm test` fast: plans do not depend on it.
 */

const SETS = 6;
const BIG_PARTS = 3;
const BIG = 'bigsession-0000-0001';

let db: EscritorioDb;
let bigRef: number;
let params: Record<HotQueryName, Record<string, unknown>>;

beforeAll(() => {
  db = openDatabase({ path: ':memory:' });
  const sets = FIXTURE_NAMES.map((n) => readFixtureEvents(n));
  let copy = 0;
  for (let k = 0; k < SETS; k += 1) {
    for (const events of sets) {
      copy += 1;
      ingestForTest(db, cloneSession(events, copy));
    }
  }
  const medio = sets[2];
  if (!medio) throw new Error('fixture missing');
  for (let p = 1; p <= BIG_PARTS; p += 1) ingestForTest(db, stretchedSession(medio, p, BIG, 5000));

  bigRef = db.sqlite
    .prepare('SELECT id FROM sessions WHERE session_id = ?')
    .pluck()
    .get(BIG) as number;
  db.sqlite.prepare("INSERT INTO redact_versions (version) VALUES ('v2')").run();
  db.sqlite.prepare('UPDATE events SET redact_ref = 2 WHERE seq % 2 = 0').run();
  const anchors = db.sqlite
    .prepare('SELECT seq, ts_ms, event_id FROM events WHERE session_ref = ? ORDER BY ts_ms, seq')
    .all(bigRef) as { seq: number; ts_ms: number; event_id: string }[];
  const snap = db.sqlite.prepare('INSERT INTO replay_snapshots VALUES (?, ?, ?, ?, 1, 0, ?, 1)');
  for (let i = 499; i < anchors.length; i += 500) {
    const a = anchors[i];
    if (a) snap.run(bigRef, a.seq, a.ts_ms, a.event_id, Buffer.alloc(100, 1));
  }
  const cursor = anchors[5000];
  if (!cursor) throw new Error('big session too short');
  const agentRef = db.sqlite
    .prepare(
      "SELECT agent_ref FROM events WHERE session_ref = ? AND agent_ref IN (SELECT id FROM agents WHERE agent_id <> '') GROUP BY agent_ref ORDER BY count(*) DESC LIMIT 1",
    )
    .pluck()
    .get(bigRef) as number;
  params = {
    timelineFirst: { session: bigRef },
    timelinePage: { session: bigRef, ts: cursor.ts_ms, seq: cursor.seq },
    timelineRange: { session: bigRef, from: cursor.ts_ms, to: cursor.ts_ms + 3_600_000 },
    agentPage: { agent: agentRef, ts: cursor.ts_ms, seq: cursor.seq },
    agentInSessionPage: { session: bigRef, agent: agentRef, ts: cursor.ts_ms, seq: cursor.seq },
    kindsRare: { session: bigRef, ts: 0, seq: 0 },
    kindsCommon: { session: bigRef, ts: cursor.ts_ms, seq: cursor.seq },
    sessionLoad: { session: bigRef },
    snapshotAt: { session: bigRef, t: cursor.ts_ms },
    pendingBriefing: { current: 2, after: 1000 },
    pendingByVersionOrder: { current: 2, after: 1000 },
    pendingOneVersion: { version: 1, after: 1000 },
    pendingCount: { version: 1 },
    sessionsOfProject: { project: 1 },
    sessionsGlobal: {},
    sessionsGlobalPage: { ts: cursor.ts_ms, id: 0 },
    sessionsByStatus: { status: 'ended' },
    agentMetricsOfProject: { project: 1 },
    sessionByPublicId: { sid: BIG },
    snapshotByAnchor: { session: bigRef, seq: cursor.seq },
    byEventId: { id: cursor.event_id },
    byDedupKey: {
      key: db.sqlite
        .prepare('SELECT dedup_key FROM events WHERE dedup_key IS NOT NULL LIMIT 1 OFFSET 500')
        .pluck()
        .get(),
    },
    deleteBatch: { session: bigRef },
  };
}, 120_000);

afterAll(() => {
  db.close();
});

/** Plan expected per query: regular expressions over the joined plan text. */
const EXPECTED: Record<Exclude<HotQueryName, 'pendingBriefing' | 'deleteBatch'>, RegExp> = {
  timelineFirst: /SEARCH events USING INDEX idx_events_session_ts \(session_ref=\?\)/,
  timelinePage: /SEARCH events USING INDEX idx_events_session_ts \(session_ref=\? AND ts_ms>\?\)/,
  timelineRange:
    /SEARCH events USING INDEX idx_events_session_ts \(session_ref=\? AND ts_ms>\? AND ts_ms<\?\)/,
  agentPage: /SEARCH events USING INDEX idx_events_agent_ts \(agent_ref=\? AND ts_ms>\?\)/,
  agentInSessionPage: /SEARCH events USING INDEX idx_events_(agent|session)_ts/,
  kindsRare: /SEARCH events USING INDEX idx_events_session_ts \(session_ref=\? AND ts_ms>\?\)/,
  kindsCommon: /SEARCH events USING INDEX idx_events_session_ts \(session_ref=\? AND ts_ms>\?\)/,
  sessionLoad: /SEARCH e USING INDEX idx_events_session_ts \(session_ref=\?\)/,
  snapshotAt:
    /SEARCH replay_snapshots USING INDEX idx_replay_snapshots_anchor \(session_ref=\? AND anchor_ts_ms<\?\)/,
  pendingByVersionOrder:
    /SEARCH events USING COVERING INDEX idx_events_redact \(redact_ref=\? AND seq>\?\)/,
  pendingOneVersion:
    /SEARCH events USING COVERING INDEX idx_events_redact \(redact_ref=\? AND seq>\?\)/,
  pendingCount: /SEARCH events USING COVERING INDEX idx_events_redact \(redact_ref=\?\)/,
  sessionsOfProject: /SEARCH sessions USING INDEX idx_sessions_project_last \(project_ref=\?\)/,
  sessionsGlobal: /SCAN sessions USING INDEX idx_sessions_last/,
  sessionsGlobalPage: /SEARCH sessions USING INDEX idx_sessions_last \(last_event_ms<\?\)/,
  sessionsByStatus: /SCAN sessions USING INDEX idx_sessions_last/,
  agentMetricsOfProject: /SEARCH m USING INDEX idx_agent_metrics_session \(session_ref=\?\)/,
  sessionByPublicId:
    /SEARCH sessions USING COVERING INDEX sqlite_autoindex_sessions_1 \(session_id=\?\)/,
  snapshotByAnchor:
    /SEARCH replay_snapshots USING (COVERING )?INDEX sqlite_autoindex_replay_snapshots_1 \(session_ref=\? AND anchor_seq=\?\)/,
  byEventId: /SEARCH events USING COVERING INDEX sqlite_autoindex_events_1 \(event_id=\?\)/,
  byDedupKey: /SEARCH events USING COVERING INDEX sqlite_autoindex_events_2 \(dedup_key=\?\)/,
};

const NO_SORT_NEEDED = (name: string): boolean => name !== 'pendingBriefing';

function checkPlans(): void {
  for (const [name, expected] of Object.entries(EXPECTED) as [keyof typeof EXPECTED, RegExp][]) {
    const plan = explain(db, name, params[name]);
    expect(scansEvents(plan), `${name} scans events: ${plan.join(' | ')}`).toBe(false);
    if (NO_SORT_NEEDED(name))
      expect(usesTempSort(plan), `${name} sorts: ${plan.join(' | ')}`).toBe(false);
    expect(plan.join(' | '), name).toMatch(expected);
  }
}

describe('hot queries use an index and never scan events', () => {
  it('plans before ANALYZE', () => {
    checkPlans();
  });

  it('plans after ANALYZE (statistics change what the planner picks)', () => {
    db.sqlite.exec('ANALYZE');
    checkPlans();
  });

  it('(f) literal briefing shape never scans events but may sort: the repos use the per-version shapes', () => {
    const plan = explain(db, 'pendingBriefing', params.pendingBriefing);
    expect(scansEvents(plan)).toBe(false);
    // Before statistics: covering index + TEMP B-TREE for ORDER BY seq. After ANALYZE: rowid range + bloom filter.
    expect(plan.join(' | ')).toMatch(
      /SEARCH events USING (COVERING INDEX idx_events_redact|INTEGER PRIMARY KEY)/,
    );
  });

  it('(i) the batch delete finds its rows through idx_events_session_ts and removes the children by rowid', () => {
    const plan = explain(db, 'deleteBatch', params.deleteBatch).join(' | ');
    expect(plan).toContain('idx_events_session_ts (session_ref=?)');
    expect(plan).toContain('SEARCH event_payloads USING INTEGER PRIMARY KEY');
    expect(plan).toContain('SEARCH user_actions USING INTEGER PRIMARY KEY');
  });

  it('every secondary index of the hot tables is used by at least one query (no dead index)', () => {
    const plans = (Object.keys(HOT_QUERIES) as HotQueryName[])
      .map((n) => explain(db, n, params[n]).join(' | '))
      .join('\n');
    const indexes = db.sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('events', 'sessions', 'replay_snapshots', 'agent_metrics') ORDER BY name",
      )
      .all() as { name: string }[];
    const unused = indexes.map((i) => i.name).filter((n) => !plans.includes(n));
    expect(unused).toEqual([]);
  });
});

describe('results behind the plans', () => {
  it('keyset pagination by (ts_ms, seq) neither skips nor repeats rows that share a timestamp', () => {
    const local = openDatabase({ path: ':memory:' });
    const events = readFixtureEvents('landing-pequena')
      .slice(0, 40)
      .map((e, i) => ({
        ...e,
        ts: new Date(
          Date.parse('2026-10-19T12:00:00.000Z') + Math.floor(i / 10) * 1000,
        ).toISOString(),
      }));
    ingestForTest(local, events);
    const ref = local.sqlite.prepare('SELECT id FROM sessions').pluck().get() as number;
    const all = local.sqlite
      .prepare('SELECT seq FROM events WHERE session_ref = ? ORDER BY ts_ms, seq')
      .pluck()
      .all(ref) as number[];
    expect(all.length).toBeGreaterThan(30);
    const page = local.sqlite.prepare(
      'SELECT seq, ts_ms FROM events WHERE session_ref = @s AND (ts_ms, seq) > (@ts, @seq) ORDER BY ts_ms, seq LIMIT 7',
    );
    const seen: number[] = [];
    let cursor = { ts: -1, seq: -1 };
    for (;;) {
      const rows = page.all({ s: ref, ts: cursor.ts, seq: cursor.seq }) as {
        seq: number;
        ts_ms: number;
      }[];
      if (rows.length === 0) break;
      seen.push(...rows.map((r) => r.seq));
      const last = rows[rows.length - 1];
      if (!last) break;
      cursor = { ts: last.ts_ms, seq: last.seq };
    }
    expect(seen).toEqual(all);
    local.close();
  });

  it('the recommended reprocessing loop visits every pending event exactly once, in seq order', () => {
    const pending = db.sqlite
      .prepare('SELECT seq FROM events WHERE redact_ref = 1 ORDER BY seq')
      .pluck()
      .all() as number[];
    const stmt = db.sqlite.prepare(HOT_QUERIES.pendingOneVersion);
    const seen: number[] = [];
    let after = 0;
    for (;;) {
      const rows = stmt.all({ version: 1, after }) as { seq: number }[];
      if (rows.length === 0) break;
      seen.push(...rows.map((r) => r.seq));
      after = rows[rows.length - 1]?.seq ?? after;
    }
    expect(seen).toEqual(pending);
  });

  it('(e) the snapshot lookup returns the latest anchor at or before t', () => {
    const rows = db.sqlite
      .prepare(
        'SELECT anchor_ts_ms FROM replay_snapshots WHERE session_ref = ? ORDER BY anchor_ts_ms',
      )
      .pluck()
      .all(bigRef) as number[];
    const target = rows[3];
    if (target === undefined) throw new Error('not enough snapshots');
    const hit = db.sqlite
      .prepare(HOT_QUERIES.snapshotAt)
      .get({ session: bigRef, t: target + 1 }) as { anchor_ts_ms: number };
    expect(hit.anchor_ts_ms).toBe(target);
    expect(
      db.sqlite.prepare(HOT_QUERIES.snapshotAt).get({ session: bigRef, t: -1 }),
    ).toBeUndefined();
  });

  it('(i) deleting a session in batches and then the row leaves no orphan', () => {
    const stmt = db.sqlite.prepare(HOT_QUERIES.deleteBatch);
    let batches = 0;
    while (stmt.run({ session: bigRef }).changes > 0) batches += 1;
    expect(batches).toBeGreaterThanOrEqual(1);
    db.sqlite.prepare('DELETE FROM sessions WHERE id = ?').run(bigRef);
    expect(db.sqlite.pragma('foreign_key_check')).toEqual([]);
    expect(
      db.sqlite.prepare('SELECT count(*) FROM events WHERE session_ref = ?').pluck().get(bigRef),
    ).toBe(0);
  });
});
