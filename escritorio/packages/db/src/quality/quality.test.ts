import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EscritorioDb } from '../client.ts';
import { markSessionsDirty, refreshDirtyAggregates } from '../metrics/refresh.ts';
import {
  cloneDb,
  loadEvents,
  loadFixture,
  memoryDb,
  synth,
} from '../metrics/testing/load-events.ts';
import { FIXTURE_NAMES } from '../test-support.ts';
import { checkIntegrity, freshnessReport, verifyAggregates, type FindingCode } from './index.ts';

let template: EscritorioDb;
let db: EscritorioDb;
let sessions: string[];

beforeAll(() => {
  template = memoryDb();
  sessions = FIXTURE_NAMES.flatMap((name) => [...loadFixture(template, name).sessionIds]);
});
afterAll(() => {
  template.close();
});
beforeEach(() => {
  db = cloneDb(template);
});
afterEach(() => {
  db.close();
});

const codes = (opts: Parameters<typeof checkIntegrity>[1] = {}): FindingCode[] =>
  checkIntegrity(db, opts).findings.map((f) => f.code);

function sessionRef(id: string): number {
  return db.sqlite
    .prepare('SELECT id FROM sessions WHERE session_id = ?')
    .pluck()
    .get(id) as number;
}

describe('a freshly loaded database', () => {
  it('has no integrity finding at all once refreshed (dirty sessions are the only info before)', () => {
    expect(codes()).toEqual(['session_dirty']);
    expect(checkIntegrity(db).ok).toBe(true);
    refreshDirtyAggregates(db);
    expect(checkIntegrity(db)).toEqual({ ok: true, findings: [] });
    for (const id of sessions) expect(checkIntegrity(db, { sessionId: id }).findings).toEqual([]);
  });

  it('verifyAggregates is equal for every fixture session, also after a second refresh', () => {
    refreshDirtyAggregates(db);
    for (const id of sessions) expect(verifyAggregates(db, id)).toEqual({ equal: true, diffs: [] });
    markSessionsDirty(db, { all: true });
    refreshDirtyAggregates(db);
    for (const id of sessions) expect(verifyAggregates(db, id)).toEqual({ equal: true, diffs: [] });
  });
});

describe('verifyAggregates detects a materialized value that does not match the events', () => {
  it('reports the table, the row and the column', () => {
    refreshDirtyAggregates(db);
    const id = sessions[0] ?? '';
    const ref = sessionRef(id);
    const agent = db.sqlite
      .prepare('SELECT agent_ref FROM agent_metrics WHERE session_ref = ? AND internal = 0 LIMIT 1')
      .pluck()
      .get(ref) as number;
    db.sqlite
      .prepare('UPDATE agent_metrics SET tool_calls = tool_calls + 1 WHERE agent_ref = ?')
      .run(agent);
    db.sqlite.prepare("UPDATE waves SET wave_id = 'X' WHERE session_ref = ? AND idx = 1").run(ref);
    db.sqlite
      .prepare(
        'DELETE FROM tasks WHERE session_ref = ? AND id = (SELECT min(id) FROM tasks WHERE session_ref = ?)',
      )
      .run(ref, ref);
    const result = verifyAggregates(db, id);
    expect(result.equal).toBe(false);
    expect(result.diffs.map((d) => `${d.table}.${d.column}`).sort()).toEqual([
      'agent_metrics.tool_calls',
      'tasks.*',
      'waves.wave_id',
    ]);
  });

  it('a session without aggregates is not equal', () => {
    const id = sessions[1] ?? '';
    const result = verifyAggregates(db, id);
    expect(result.equal).toBe(false);
    expect(result.diffs.some((d) => d.table === 'session_aggregates' && d.column === '*')).toBe(
      true,
    );
  });
});

describe('checkIntegrity: each check fires on the defect it looks for', () => {
  beforeEach(() => {
    refreshDirtyAggregates(db);
  });

  const firstSeq = (kind: string): number =>
    db.sqlite.prepare('SELECT min(seq) FROM events WHERE kind = ?').pluck().get(kind) as number;

  it('missing payload, wrong counters, wrong time ranges', () => {
    db.sqlite.prepare('DELETE FROM event_payloads WHERE seq = ?').run(firstSeq('prompt'));
    const ref = sessionRef(sessions[0] ?? '');
    db.sqlite
      .prepare(
        'UPDATE sessions SET event_count = event_count + 1, started_ms = started_ms - 1 WHERE id = ?',
      )
      .run(ref);
    db.sqlite
      .prepare('UPDATE agents SET last_ms = last_ms + 5 WHERE id = (SELECT min(id) FROM agents)')
      .run();
    const found = codes();
    expect(found).toContain('event_payload_missing');
    expect(found).toContain('session_event_count_mismatch');
    expect(found).toContain('session_time_range_mismatch');
    expect(found).toContain('agent_time_range_mismatch');
    expect(found).toContain('aggregate_event_count_mismatch');
    expect(checkIntegrity(db).ok).toBe(false);
  });

  it('dedup_key that does not follow the contract rule (NULL where a key exists)', () => {
    db.sqlite.prepare('UPDATE events SET dedup_key = NULL WHERE seq = ?').run(firstSeq('usage'));
    const report = checkIntegrity(db);
    const finding = report.findings.find((f) => f.code === 'dedup_key_mismatch');
    expect(finding).toEqual({
      code: 'dedup_key_mismatch',
      severity: 'error',
      count: 1,
      sample: [firstSeq('usage')],
    });
  });

  it('event pointing to an agent of another session', () => {
    const other = db.sqlite
      .prepare('SELECT id FROM agents WHERE session_ref = ? LIMIT 1')
      .pluck()
      .get(sessionRef(sessions[1] ?? '')) as number;
    db.sqlite
      .prepare(
        'UPDATE events SET agent_ref = ? WHERE seq = (SELECT min(seq) FROM events WHERE session_ref = ?)',
      )
      .run(other, sessionRef(sessions[0] ?? ''));
    expect(codes()).toContain('event_agent_other_session');
  });

  it('user_actions rows and user_action events out of step', () => {
    // Simulated damage: the append-only trigger (SR-128) is what normally forbids this delete.
    db.sqlite.exec('DROP TRIGGER trg_user_actions_no_direct_delete');
    db.sqlite.prepare('DELETE FROM user_actions WHERE seq = ?').run(firstSeq('user_action'));
    db.sqlite
      .prepare(
        "INSERT INTO user_actions (seq, action, outcome, confirmation) VALUES (?, 'pause', 'applied', 'none')",
      )
      .run(firstSeq('usage'));
    const found = codes();
    expect(found).toContain('user_action_event_without_row');
    expect(found).toContain('user_action_row_without_event');
  });

  it('replay snapshots with a missing or inconsistent anchor', () => {
    const ref = sessionRef(sessions[0] ?? '');
    const anchor = db.sqlite
      .prepare('SELECT seq, ts_ms, event_id FROM events WHERE session_ref = ? ORDER BY seq LIMIT 1')
      .get(ref) as { seq: number; ts_ms: number; event_id: string };
    const insert = db.sqlite.prepare(
      'INSERT INTO replay_snapshots (session_ref, anchor_seq, anchor_ts_ms, event_id, state_version, enc, state, created_ms) VALUES (?, ?, ?, ?, 1, 0, ?, 0)',
    );
    insert.run(ref, anchor.seq, anchor.ts_ms, anchor.event_id, Buffer.from('{}'));
    expect(codes()).not.toContain('snapshot_anchor_mismatch');
    insert.run(ref, 999_999_999, anchor.ts_ms, anchor.event_id, Buffer.from('{}'));
    db.sqlite
      .prepare('UPDATE replay_snapshots SET anchor_ts_ms = anchor_ts_ms + 1 WHERE anchor_seq = ?')
      .run(anchor.seq);
    const found = codes();
    expect(found).toContain('snapshot_anchor_missing');
    expect(found).toContain('snapshot_anchor_mismatch');
  });

  it('a session marked fresh while events arrived after its aggregate, or without aggregate', () => {
    const [extra] = synth(
      { sessionId: sessions[0] ?? '', projectDir: 'C:\\Users\\usuario\\projetos\\cafe-aurora' },
      [{ at: 0, kind: 'notification', target: 'idle_prompt' }],
    );
    if (extra === undefined) throw new Error('synth');
    loadEvents(db, [extra]);
    db.sqlite.prepare("UPDATE sessions SET agg_state = 'fresh'").run();
    db.sqlite
      .prepare('DELETE FROM session_aggregates WHERE session_ref = ?')
      .run(sessionRef(sessions[1] ?? ''));
    const found = codes();
    expect(found).toContain('fresh_aggregate_behind_events');
    expect(found).toContain('fresh_session_without_aggregate');
  });

  it('aggregates of another metrics version (warn) and dirty sessions (info)', () => {
    db.sqlite.prepare('UPDATE session_aggregates SET metrics_version = 7').run();
    markSessionsDirty(db, { sessionIds: [sessions[0] ?? ''] });
    const report = checkIntegrity(db);
    expect(report.ok).toBe(true);
    expect(report.findings.map((f) => [f.code, f.severity, f.count])).toEqual([
      ['aggregate_outdated_version', 'warn', 3],
      ['session_dirty', 'info', 1],
    ]);
    expect(checkIntegrity(db, { includeInfo: false }).findings.map((f) => f.code)).toEqual([
      'aggregate_outdated_version',
    ]);
  });

  it('foreign key violations (written with foreign_keys off)', () => {
    db.sqlite.pragma('foreign_keys = OFF');
    db.sqlite.prepare('DELETE FROM agents WHERE id = (SELECT max(id) FROM agents)').run();
    db.sqlite.pragma('foreign_keys = ON');
    const report = checkIntegrity(db);
    expect(report.findings.find((f) => f.code === 'foreign_key_violation')?.count).toBeGreaterThan(
      0,
    );
    expect(report.ok).toBe(false);
  });

  it('never puts event content in a finding (only internal ids)', () => {
    db.sqlite.prepare('DELETE FROM event_payloads').run();
    db.sqlite.prepare('UPDATE events SET dedup_key = NULL WHERE kind = ?').run('usage');
    const text = JSON.stringify(checkIntegrity(db));
    expect(text).not.toContain('C:\\\\Users');
    expect(text).not.toContain('toolu_');
    for (const f of checkIntegrity(db).findings) expect(f.sample.length).toBeLessThanOrEqual(5);
  });
});

describe('freshnessReport', () => {
  it('counts dirty, missing, outdated and the pending events', () => {
    expect(freshnessReport(db, { nowMs: 10 })).toEqual({
      sessions: 3,
      fresh: 0,
      dirty: 3,
      missing: 3,
      outdated_version: 0,
      pending_events: 1128 + 1546 + 4295,
      oldest_computed_ms: null,
      max_age_ms: null,
    });
    refreshDirtyAggregates(db, { asOfMs: 1000 });
    expect(freshnessReport(db, { nowMs: 5000 })).toEqual({
      sessions: 3,
      fresh: 3,
      dirty: 0,
      missing: 0,
      outdated_version: 0,
      pending_events: 0,
      oldest_computed_ms: 1000,
      max_age_ms: 4000,
    });
    markSessionsDirty(db, { sessionIds: [sessions[2] ?? ''] });
    db.sqlite
      .prepare('UPDATE session_aggregates SET metrics_version = 3 WHERE session_ref = ?')
      .run(sessionRef(sessions[0] ?? ''));
    const r = freshnessReport(db, { nowMs: 5000 });
    expect([r.fresh, r.dirty, r.outdated_version, r.pending_events]).toEqual([
      1,
      1,
      1,
      4295 + 1128,
    ]);
  });
});
