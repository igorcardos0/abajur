import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openDatabase, type EscritorioDb } from '../client.ts';
import { ingestBatch } from '../ingest/index.ts';
import { handleState } from '../ingest/state.ts';
import { counterIds, must } from '../ingest/test-utils.ts';
import { cloneSession, readFixtureEvents } from '../test-support.ts';
import { buildEventsSql, sessionContext, type EventQuery } from './event-reader.ts';
import { SESSION_SELECT } from './sessions.ts';

// The hot queries of the repositories and of the ingestion, with the plan SQLite chooses for each one, before and
// after ANALYZE (the `close()` of a handle runs `PRAGMA optimize`, which can change plans: docs/dados/modelo.md D-17).
// A plan with `SCAN events` (or a sort) for a query that runs per page, per batch or per session list is a failure.

vi.setConfig({ testTimeout: 60_000 });

const db: EscritorioDb = openDatabase({ path: ':memory:' });
let sid = '';

beforeAll(() => {
  const opts = { newId: counterIds(), now: () => 1_800_000_000_000 };
  const base = readFixtureEvents('com-erro-e-correcao');
  for (let copy = 1; copy <= 4; copy += 1) ingestBatch(db, cloneSession(base, copy, 2), opts);
  sid = must(cloneSession(base, 1, 2)[0]).session_id;
});
afterAll(() => {
  db.close();
});

function plan(sql: string, params: unknown[]): string {
  return (db.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[])
    .map((r) => r.detail)
    .join('\n');
}

function eventsPlan(
  q: Omit<EventQuery, 'ctx'>,
  filters: { agent: boolean; kinds: number },
  params: unknown[],
): string {
  const ctx = sessionContext(db, sid);
  return plan(buildEventsSql({ ...q, ctx }, filters), params);
}

const NEVER = [/SCAN e\b/, /SCAN events\b/, /TEMP B-TREE/];

describe.each(['before ANALYZE', 'after ANALYZE'])('query plans %s', (when) => {
  if (when === 'after ANALYZE') {
    beforeAll(() => {
      db.sqlite.exec('ANALYZE');
    });
  }

  it('timeline pages use idx_events_session_ts without sorting; the agent filter uses idx_events_agent_ts', () => {
    const first = eventsPlan({ limit: 50, withPayload: true }, { agent: false, kinds: 0 }, [1, 51]);
    expect(first).toContain('USING INDEX idx_events_session_ts');
    const next = eventsPlan(
      { limit: 50, withPayload: true, after: { tsMs: 1, seq: 1 } },
      { agent: false, kinds: 0 },
      [1, 1, 1, 51],
    );
    expect(next).toContain('idx_events_session_ts (session_ref=? AND ts_ms>?)');
    const range = eventsPlan(
      { limit: 50, withPayload: false, fromMs: 1, toMs: 2 },
      { agent: false, kinds: 0 },
      [1, 1, 2, 51],
    );
    expect(range).toContain('idx_events_session_ts (session_ref=? AND ts_ms>? AND ts_ms<?)');
    const kinds = eventsPlan({ limit: 50, withPayload: true }, { agent: false, kinds: 2 }, [
      1,
      'a',
      'b',
      51,
    ]);
    expect(kinds).toContain('idx_events_session_ts');
    const agent = eventsPlan(
      { limit: 50, withPayload: true, after: { tsMs: 1, seq: 1 } },
      { agent: true, kinds: 0 },
      [1, 1, 1, 1, 51],
    );
    expect(agent).toContain('idx_events_agent_ts');
    for (const p of [first, next, range, kinds, agent])
      for (const never of NEVER) expect(p).not.toMatch(never);
    // payload and user action are rowid lookups
    expect(first).toContain('SEARCH p USING INTEGER PRIMARY KEY');
  });

  it('the seek reads one snapshot by idx_replay_snapshots_anchor; the late-event invalidation deletes through it', () => {
    const at = plan(
      'SELECT anchor_seq, anchor_ts_ms, event_id, state_version, enc, state FROM replay_snapshots WHERE session_ref = ? AND anchor_ts_ms <= ? ORDER BY anchor_ts_ms DESC, anchor_seq DESC LIMIT 1',
      [1, 1],
    );
    expect(at).toContain('idx_replay_snapshots_anchor');
    expect(at).not.toContain('TEMP B-TREE');
    expect(plan(handleState(db).stmts.delSnapshotsAfter.source, [1, 1])).toContain(
      'idx_replay_snapshots_anchor',
    );
  });

  it('the ingestion looks events up by their unique indexes, and the first-prompt recompute walks the session range', () => {
    expect(plan(handleState(db).stmts.eventIdExists.source, ['x'])).toContain(
      'COVERING INDEX sqlite_autoindex_events_1 (event_id=?)',
    );
    expect(plan(handleState(db).stmts.selSession.source, ['x'])).toContain(
      'sqlite_autoindex_sessions_1 (session_id=?)',
    );
    expect(plan(handleState(db).stmts.selProject.source, ['x'])).toContain('(dir_key=?)');
    expect(plan(handleState(db).stmts.selAgent.source, [1, 'x'])).toContain(
      '(session_ref=? AND agent_id=?)',
    );
    const prompts = plan(handleState(db).stmts.mainPrompts.source, [1]);
    expect(prompts).toContain('idx_events_session_ts (session_ref=?)');
    expect(prompts).not.toMatch(/SCAN e\b/);
    expect(prompts).not.toContain('TEMP B-TREE');
  });

  it('listSessions answers activeAgents from the dedup_key unique index (no scan of events) and orders by idx_sessions_last', () => {
    const list = plan(`${SESSION_SELECT} ORDER BY s.last_event_ms DESC, s.id LIMIT ?`, [51]);
    expect(list).toContain('COVERING INDEX sqlite_autoindex_events_2 (dedup_key=?)');
    expect(list).not.toMatch(/SCAN e\b/);
    expect(list).not.toMatch(/SCAN events/);
    expect(list).toContain('idx_sessions_last');
    expect(list).not.toContain('TEMP B-TREE FOR ORDER BY');
    const one = plan(
      `${SESSION_SELECT} WHERE s.project_ref = ? ORDER BY s.last_event_ms DESC, s.id LIMIT ?`,
      [1, 51],
    );
    expect(one).toContain('idx_sessions_project_last');
  });

  it('the audit trail and the count of events use the session index', () => {
    const trail = plan(
      `SELECT e.ts_ms, e.seq, e.event_id, a.agent_id, u.action FROM events e JOIN user_actions u ON u.seq = e.seq
        JOIN agents a ON a.id = e.agent_ref WHERE e.session_ref = ? AND e.kind = 'user_action' AND (e.ts_ms, e.seq) > (?, ?)
        ORDER BY e.ts_ms, e.seq LIMIT ?`,
      [1, 1, 1, 51],
    );
    // Without statistics: the session range of events. With them: the planner starts from `user_actions`, a table of a
    // few hundred rows in a year, and looks events up by rowid (cheaper, with a sort of a handful of rows).
    expect(trail).toMatch(/idx_events_session_ts|SCAN u\b/);
    expect(trail).not.toMatch(/SCAN e\b/);
    const count = plan('SELECT count(*) FROM events e WHERE e.session_ref = ?', [1]);
    expect(count).toContain('idx_events_session_ts');
  });
});
