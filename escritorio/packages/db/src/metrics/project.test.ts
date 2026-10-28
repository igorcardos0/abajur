import type Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EscritorioDb } from '../client.ts';
import { cloneSession, readFixtureEvents } from '../test-support.ts';
import { PROJECT_SQL, getBottlenecks, getProjectMetrics, getSessionMetrics } from './queries.ts';
import { markSessionsDirty, refreshDirtyAggregates } from './refresh.ts';
import { cloneDb, loadEvents, memoryDb, projectIdOf } from './testing/load-events.ts';
import type { AgentMetrics, SessionMetrics, Tokens } from './types.ts';

/*
 * Project roll-ups (metricas.md §4 `project`, M-15d) over two fixture sessions in the same project, and the proof
 * that the project read never touches `events` / `event_payloads` (RNF-07).
 */

let template: EscritorioDb;
let projectId: string;
let sessionIds: string[];

beforeAll(() => {
  template = memoryDb();
  // The landing moved into the folder of com-erro-e-correcao: one project, two sessions. The landing writes no file
  // of that folder, so the project corrections are exactly the ones of com-erro-e-correcao.
  const b = readFixtureEvents('com-erro-e-correcao');
  const dir = b[0]?.project_dir ?? null;
  const a = readFixtureEvents('landing-pequena').map((e) => ({ ...e, project_dir: dir }));
  sessionIds = [...loadEvents(template, a).sessionIds, ...loadEvents(template, b).sessionIds];
  refreshDirtyAggregates(template);
  projectId = projectIdOf(template, sessionIds[0] ?? '');
});
afterAll(() => {
  template.close();
});

function sessions(db: EscritorioDb): SessionMetrics[] {
  return sessionIds.map((id) => {
    const m = getSessionMetrics(db, id);
    if (m === null) throw new Error('missing');
    return m;
  });
}

function addTokens(a: Tokens | null, b: Tokens | null): Tokens | null {
  if (a === null) return b;
  if (b === null) return a;
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cache_creation: a.cache_creation + b.cache_creation,
    cache_read: a.cache_read + b.cache_read,
    total: a.total + b.total,
  };
}

/** Nearest rank, written again here (independent of definitions.ts). */
function nearestRank(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[Math.ceil((p / 100) * sorted.length) - 1] ?? null;
}

describe('getProjectMetrics', () => {
  it('both clones landed in the same project', () => {
    expect(projectIdOf(template, sessionIds[1] ?? '')).toBe(projectId);
  });

  it('totals are the sum of the two sessions', () => {
    const db = cloneDb(template);
    const [s1, s2] = sessions(db);
    const p = getProjectMetrics(db, projectId);
    if (p === null || s1 === undefined || s2 === undefined) throw new Error('missing');
    expect(p.sessions).toBe(2);
    expect(p.sessions_without_metrics).toBe(0);
    expect(p.stale_sessions).toBe(0);
    expect(p.work_ms).toBe(s1.duration_ms + s2.duration_ms);
    expect(p.first_ts).toBe(s1.from < s2.from ? s1.from : s2.from);
    expect(p.last_ts).toBe(s1.to > s2.to ? s1.to : s2.to);
    expect(p.totals).toEqual({
      agents: s1.totals.agents + s2.totals.agents,
      team_agents: s1.totals.team_agents + s2.totals.team_agents,
      visitors: s1.totals.visitors + s2.totals.visitors,
      tool_calls: s1.totals.tool_calls + s2.totals.tool_calls,
      tool_errors: s1.totals.tool_errors + s2.totals.tool_errors,
      tokens: addTokens(s1.totals.tokens, s2.totals.tokens),
      tokens_coverage: 1,
      user_wait_ms: s1.totals.user_wait_ms + s2.totals.user_wait_ms,
    });
    expect(p.totals).toMatchObject({ agents: 25, tool_calls: 900, tool_errors: 5 });
    const waves = [...s1.waves, ...s2.waves];
    expect(p.waves).toEqual({
      count: 7,
      avg_duration_ms: Math.round(
        waves.reduce((s, w) => s + (w.duration_ms ?? 0), 0) / waves.length,
      ),
    });
    expect(p.user_actions).toEqual({ stop_agent: { applied: 1, queued: 1 } });
    expect(p.sessions_list.map((s) => s.session_id)).toEqual([s2.session_id, s1.session_id]);
    expect(p.sessions_list[0]).toMatchObject({
      events: s2.events,
      agents: 14,
      waves: 4,
      tokens_coverage: 1,
    });
    db.close();
  });

  it('tokens_coverage counts the agents with tokens over all agents of the project', () => {
    const db = cloneDb(template);
    // Remove the tokens of 3 agents of the first session: coverage = (25 - 3) / 25.
    const ref = db.sqlite
      .prepare('SELECT id FROM sessions WHERE session_id = ?')
      .pluck()
      .get(sessionIds[0]) as number;
    const victims = db.sqlite
      .prepare(
        "SELECT agent_ref FROM agent_metrics WHERE session_ref = ? AND role = 'sub' ORDER BY agent_ref LIMIT 3",
      )
      .pluck()
      .all(ref) as number[];
    for (const v of victims) {
      db.sqlite.prepare('DELETE FROM events WHERE agent_ref = ? AND kind = ?').run(v, 'usage');
    }
    db.sqlite
      .prepare(
        'UPDATE sessions SET event_count = (SELECT count(*) FROM events WHERE session_ref = ?) WHERE id = ?',
      )
      .run(ref, ref);
    markSessionsDirty(db, { sessionIds: [sessionIds[0] ?? ''] });
    const p = getProjectMetrics(db, projectId);
    expect(p?.totals.tokens_coverage).toBe(22 / 25);
    expect(p?.sessions_list.find((s) => s.session_id === sessionIds[0])?.tokens_coverage).toBe(
      8 / 11,
    );
    db.close();
  });

  it('by_agent_type: runs, total, avg and nearest-rank percentiles of the closed executions, and the share', () => {
    const db = cloneDb(template);
    const agents: AgentMetrics[] = sessions(db).flatMap((s) => Object.values(s.agents));
    const p = getProjectMetrics(db, projectId);
    if (p === null) throw new Error('missing');
    const team = agents.filter(
      (a) => a.agent_key !== 'main' && a.role !== 'visitor' && a.agent_type !== null,
    );
    const types = [...new Set(team.map((a) => a.agent_type ?? ''))].sort();
    expect(Object.keys(p.by_agent_type)).toEqual(types);
    const grand = team.reduce((s, a) => s + (a.duration_ms ?? 0), 0);
    for (const type of types) {
      const durations = team.filter((a) => a.agent_type === type).map((a) => a.duration_ms ?? 0);
      const total = durations.reduce((s, d) => s + d, 0);
      expect(p.by_agent_type[type], type).toEqual({
        runs: durations.length,
        total_ms: total,
        avg_ms: Math.round(total / durations.length),
        p50_ms: nearestRank(durations, 50),
        p95_ms: nearestRank(durations, 95),
        share: total / grand,
      });
    }
    // lead-frontend ran 3 times (1 in the landing, 2 in com-erro): literal check of the percentile convention.
    expect(p.by_agent_type['lead-frontend']).toMatchObject({
      runs: 3,
      p50_ms: 1_021_985,
      p95_ms: 1_372_960,
    });
    const shares = Object.values(p.by_agent_type).reduce((s, t) => s + (t.share ?? 0), 0);
    expect(shares).toBeCloseTo(1, 12);
    db.close();
  });

  it('by_area, by_model and corrections', () => {
    const db = cloneDb(template);
    const agents = sessions(db).flatMap((s) => Object.values(s.agents));
    const p = getProjectMetrics(db, projectId);
    if (p === null) throw new Error('missing');
    const areas = [
      ...new Set(agents.map((a) => a.area).filter((a): a is string => a !== null)),
    ].sort();
    expect(Object.keys(p.by_area)).toEqual(areas);
    for (const area of areas) {
      const list = agents.filter((a) => a.area === area);
      expect(p.by_area[area], area).toEqual({
        agents: list.length,
        tokens: list.reduce<Tokens | null>((s, a) => addTokens(s, a.tokens), null),
        tool_calls: list.reduce((s, a) => s + a.tool_calls, 0),
        tool_errors: list.reduce((s, a) => s + a.tool_errors, 0),
        duration_ms: list.reduce((s, a) => s + (a.duration_ms ?? 0), 0),
      });
    }
    const modelTotal = Object.values(p.by_model).reduce<Tokens | null>(
      (s, t) => addTokens(s, t),
      null,
    );
    expect(modelTotal).toEqual(p.totals.tokens);
    expect(p.corrections).toEqual({
      correction_tasks: 2,
      correction_files: 7,
      by_agent_type: {
        'lead-backend': {
          correction_files: 2,
          correction_edits: p.corrections.by_agent_type['lead-backend']?.correction_edits,
          correction_tasks: 1,
        },
        'lead-frontend': {
          correction_files: 5,
          correction_edits: p.corrections.by_agent_type['lead-frontend']?.correction_edits,
          correction_tasks: 1,
        },
      },
    });
    const edits = agents.reduce((s, a) => s + a.correction_edits, 0);
    expect(
      (p.corrections.by_agent_type['lead-backend']?.correction_edits ?? 0) +
        (p.corrections.by_agent_type['lead-frontend']?.correction_edits ?? 0),
    ).toBe(edits);
    db.close();
  });

  it('rankings are deterministic: value desc, then error_rate, then key (code units)', () => {
    const db = cloneDb(template);
    const p = getProjectMetrics(db, projectId);
    if (p === null) throw new Error('missing');
    const errors = p.bottlenecks.most_errors;
    expect(errors.map((e) => e.value)).toEqual(
      [...errors.map((e) => e.value)].sort((a, b) => b - a),
    );
    expect(errors.reduce((s, e) => s + e.value, 0)).toBe(5);
    for (let i = 1; i < errors.length; i += 1) {
      const prev = errors[i - 1];
      const cur = errors[i];
      if (prev === undefined || cur?.value !== prev.value) continue;
      const rate = (r: typeof cur): number => Number(r.detail?.error_rate ?? 0);
      expect(rate(prev)).toBeGreaterThanOrEqual(rate(cur));
      if (rate(prev) === rate(cur)) expect(prev.key < cur.key).toBe(true);
    }
    expect(p.bottlenecks.most_corrected.map((r) => [r.label, r.value])).toEqual([
      ['lead-frontend', 5],
      ['lead-backend', 2],
    ]);
    expect(getBottlenecks(db, { projectId }, { top: 1 })).toMatchObject({
      most_corrected: [{ label: 'lead-frontend', value: 5 }],
    });
    // the same input always gives the same order
    expect(getProjectMetrics(db, projectId)?.bottlenecks).toEqual(p.bottlenecks);
    db.close();
  });

  it('unknown project is null; refresh none reports sessions without metrics', () => {
    const db = memoryDb();
    loadEvents(db, cloneSession(readFixtureEvents('landing-pequena'), 3, 1));
    const id = projectIdOf(db, '00000003-0000-4000-8000-000000000003');
    expect(getProjectMetrics(db, '00000000-0000-7000-8000-000000000000')).toBeNull();
    const none = getProjectMetrics(db, id, { refresh: 'none' });
    expect([none?.sessions, none?.sessions_without_metrics, none?.totals.agents]).toEqual([
      0, 1, 0,
    ]);
    expect(getProjectMetrics(db, id)?.sessions).toBe(1);
    db.close();
  });
});

describe('the project read never touches events or event_payloads', () => {
  const TOUCHES_EVENTS = /\b(?:FROM|JOIN)\s+(?:events|event_payloads)\b/i;

  function record(db: EscritorioDb, fn: () => unknown): string[] {
    const sqlite = db.sqlite as unknown as { prepare: (source: string) => Database.Statement };
    const original = sqlite.prepare.bind(sqlite);
    const seen: string[] = [];
    sqlite.prepare = (source: string) => {
      seen.push(source);
      return original(source);
    };
    try {
      fn();
    } finally {
      sqlite.prepare = original;
    }
    return seen;
  }

  it('records every prepared statement of getProjectMetrics (fresh aggregates): none reads events', () => {
    const db = cloneDb(template);
    for (const mode of ['dirty', 'none'] as const) {
      const statements = record(db, () => getProjectMetrics(db, projectId, { refresh: mode }));
      expect(statements.length).toBeGreaterThanOrEqual(Object.keys(PROJECT_SQL).length);
      expect(statements.filter((s) => TOUCHES_EVENTS.test(s))).toEqual([]);
    }
    // The recorder works: a dirty session makes the same call go through the refresh, which reads events.
    markSessionsDirty(db, { sessionIds: [sessionIds[0] ?? ''] });
    const withRefresh = record(db, () => getProjectMetrics(db, projectId));
    expect(withRefresh.some((s) => TOUCHES_EVENTS.test(s))).toBe(true);
    db.close();
  });

  it('EXPLAIN QUERY PLAN of each project statement: indexed access to the per-session aggregates', () => {
    const db = cloneDb(template);
    const ref = db.sqlite
      .prepare('SELECT id FROM projects WHERE project_id = ?')
      .pluck()
      .get(projectId) as number;
    const plans: Record<string, string[]> = {};
    for (const [name, sql] of Object.entries(PROJECT_SQL)) {
      const rows = db.sqlite
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(name === 'project' ? projectId : ref) as {
        detail: string;
      }[];
      plans[name] = rows.map((r) => r.detail);
    }
    process.stdout.write(`[plans] ${JSON.stringify(plans)}\n`);
    for (const [name, details] of Object.entries(plans)) {
      for (const d of details) {
        expect(d, name).not.toMatch(/\bevents\b|event_payloads/);
        // the only full scans allowed are none: every table is reached by an index or the primary key
        expect(d, `${name}: ${d}`).not.toMatch(/^SCAN (?!.*USING)/);
      }
    }
    expect(plans.sessions?.join(' ')).toContain('idx_sessions_project_last');
    expect(plans.agents?.join(' ')).toContain('idx_agent_metrics_session');
    db.close();
  });
});
