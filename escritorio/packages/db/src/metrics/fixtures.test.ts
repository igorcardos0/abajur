import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizePath } from '../project-key.ts';
import { FIXTURE_NAMES, readFixtureEvents, type FixtureName } from '../test-support.ts';
import { oracleSession } from './oracle.ts';
import { getSessionMetrics } from './queries.ts';
import { refreshSessionAggregates } from './refresh.ts';
import { EXPECTED, type ExpectedFixture } from './testing/expected-literals.ts';
import { REFERENCE } from './testing/reference-literals.ts';
import { loadFixture, memoryDb } from './testing/load-events.ts';
import type { SessionMetrics } from './types.ts';

/*
 * The 3 contract fixtures, field by field, against the LITERAL numbers of expected.json (testing/expected-literals.ts)
 * and against the independent oracle (oracle.ts) for what expected.json does not cover.
 */

const FIXTURE_DIR = new URL('../../../../tests/fixtures/events/', import.meta.url);

function onDisk(name: FixtureName): ExpectedFixture {
  const full = JSON.parse(
    readFileSync(new URL(`${name}.expected.json`, FIXTURE_DIR), 'utf8'),
  ) as Record<string, unknown>;
  const literal = EXPECTED[name];
  const picked: Record<string, unknown> = { usage_duplicates: literal.usage_duplicates };
  for (const key of Object.keys(literal)) if (key !== 'usage_duplicates') picked[key] = full[key];
  return picked as unknown as ExpectedFixture;
}

function load(name: FixtureName): { metrics: SessionMetrics; sessionId: string } {
  const db = memoryDb();
  const { sessionIds } = loadFixture(db, name);
  const sessionId = sessionIds[0] ?? '';
  refreshSessionAggregates(db, sessionId, { asOfMs: 1 });
  const metrics = getSessionMetrics(db, sessionId, { refresh: 'none' });
  db.close();
  if (metrics === null) throw new Error('no metrics');
  return { metrics, sessionId };
}

const tok4 = (
  t: { input: number; output: number; cache_creation: number; cache_read: number } | null,
) =>
  t === null
    ? null
    : {
        input: t.input,
        output: t.output,
        cache_creation: t.cache_creation,
        cache_read: t.cache_read,
      };

describe.each(FIXTURE_NAMES)('fixture %s', (name) => {
  const expected = EXPECTED[name];
  const { metrics } = load(name);
  const oracleResult = oracleSession(readFixtureEvents(name));

  it('the literal numbers in this test are still the ones of the expected.json on disk', () => {
    expect(onDisk(name)).toEqual(expected);
  });

  it('events, kinds and sources: the file minus the repeated usage events (dedup)', () => {
    const dups = expected.usage_duplicates;
    expect(metrics.events).toBe(expected.events - dups);
    expect(metrics.events_by_kind).toEqual({
      ...expected.kinds,
      usage: (expected.kinds.usage ?? 0) - dups,
    });
    expect(metrics.events_by_source).toEqual({
      ...expected.sources,
      transcript: (expected.sources.transcript ?? 0) - dups,
    });
  });

  it('every agent, field by field', () => {
    expect(Object.keys(metrics.agents).sort()).toEqual(Object.keys(expected.agents).sort());
    for (const [key, want] of Object.entries(expected.agents)) {
      const got = metrics.agents[key];
      expect(got, key).toBeDefined();
      if (got === undefined) continue;
      expect(
        {
          agent_id: got.agent_id,
          agent_type: got.agent_type,
          name: got.name,
          role: got.role,
          parent: got.parent,
          start: got.start,
          end: got.end,
          duration_ms: got.duration_ms,
          tool_calls: got.tool_calls,
          tool_errors: got.tool_errors,
          messages: got.messages,
          tokens: tok4(got.tokens),
          files_written: got.files_written,
          files_read: got.files_read,
        },
        key,
      ).toEqual({
        ...want,
        // agent_files.path keeps the comparison form of convention 9 (modelo.md, desvio 6).
        files_written: [...new Set(want.files_written.map(normalizePath))].sort(),
      });
      const t = got.tokens;
      if (t !== null) expect(t.total).toBe(t.input + t.output + t.cache_creation + t.cache_read);
      expect(got.open).toBe(false);
    }
  });

  it('waves', () => {
    expect(
      metrics.waves.map((w) => ({
        index: w.index,
        id: w.id,
        leads: w.leads,
        start: w.start,
        end: w.end,
        duration_ms: w.duration_ms,
      })),
    ).toEqual(expected.waves);
  });

  it('corrections, reverifications, unfinished tool calls, internal agents', () => {
    expect(metrics.corrections).toEqual(
      expected.corrections.map((c) => ({ ...c, files: c.files.map(normalizePath).sort() })),
    );
    expect(metrics.reverifications).toEqual(expected.reverifications);
    expect(metrics.unfinished_tool_calls).toBe(expected.pending_tool_uses.length);
    expect(metrics.internal_agents).toEqual(expected.internal_agents);
  });

  it('totals', () => {
    const { tokens, ...rest } = metrics.totals;
    expect({
      agents: rest.agents,
      team_agents: rest.team_agents,
      visitors: rest.visitors,
      tool_calls: rest.tool_calls,
      tool_errors: rest.tool_errors,
      tokens: tok4(tokens),
    }).toEqual(expected.totals);
    expect(rest.tokens_coverage).toBe(1);
  });

  it('the independent oracle agrees with the database on everything it computes', () => {
    const oracle = oracleResult;
    const { bottlenecks, freshness, as_of: _asOf, ...db } = metrics;
    expect(db).toEqual(omitSlow(oracle));
    expect(bottlenecks.slowest_tools).toEqual(oracle.slowest_tools);
    expect(freshness.stale).toBe(false);
  });

  it('extension values (tasks, waves, waits, pauses, gaps, subtree, categories) match the literal reference', () => {
    expect(reference(metrics)).toEqual(REFERENCE[name]);
    const oracle = oracleResult;
    const { slowest_tools, ...rest } = oracle;
    expect(reference({ ...rest, bottlenecks: { ...metrics.bottlenecks, slowest_tools } })).toEqual(
      REFERENCE[name],
    );
  });
});

function omitSlow(
  o: ReturnType<typeof oracleSession>,
): Omit<ReturnType<typeof oracleSession>, 'slowest_tools'> {
  const { slowest_tools: _s, ...rest } = o;
  return rest;
}

/** Compact view of the extension values (used against REFERENCE for both the database and the oracle). */
function reference(m: Omit<SessionMetrics, 'freshness' | 'as_of'>) {
  const agents = Object.values(m.agents);
  const cat: Record<string, number> = {};
  for (const a of agents)
    for (const [k, v] of Object.entries(a.by_category)) cat[k] = (cat[k] ?? 0) + v;
  const count = (f: (t: SessionMetrics['tasks'][number]) => string) => {
    const o: Record<string, number> = {};
    for (const t of m.tasks) o[f(t)] = (o[f(t)] ?? 0) + 1;
    return o;
  };
  return {
    events: m.events,
    tasks: m.tasks.length,
    tasks_by_level: count((t) => t.level),
    tasks_by_status: count((t) => t.status),
    tasks_without_id: m.tasks.filter((t) => t.task_id === null).length,
    slowest_task: m.bottlenecks.slowest_tasks[0]
      ? [m.bottlenecks.slowest_tasks[0].label, m.bottlenecks.slowest_tasks[0].value]
      : null,
    waves: m.waves.map((w) => ({
      id: w.id,
      tasks: w.tasks,
      work_ms: w.work_ms,
      critical_path: w.critical_path,
      tokens_total: w.tokens?.total ?? null,
    })),
    user_wait_ms: m.totals.user_wait_ms,
    waits: agents
      .filter((a) => a.user_waits + a.open_waits > 0)
      .map((a) => [a.agent_key, a.user_wait_ms, a.user_waits, a.open_waits]),
    paused: agents.filter((a) => a.paused_ms > 0).map((a) => [a.agent_key, a.paused_ms]),
    stopped: agents.filter((a) => a.stopped_by_user).map((a) => a.agent_key),
    largest_gap: m.bottlenecks.largest_gaps[0]
      ? [m.bottlenecks.largest_gaps[0].key, m.bottlenecks.largest_gaps[0].value]
      : null,
    lead_subtree_total: Object.fromEntries(
      agents
        .filter((a) => a.role === 'lead')
        .map((a) => [a.agent_key, a.tokens_subtree?.total ?? null]),
    ),
    main_subtree_total: m.agents.main?.tokens_subtree?.total ?? null,
    by_category: cat,
    interrupts: agents.reduce((s, a) => s + a.interrupts, 0),
    user_actions: m.user_actions,
    messages_delivered_ratio: m.messages_delivered_ratio,
    unfinished_tool_calls: m.unfinished_tool_calls,
    slowest_tool: m.bottlenecks.slowest_tools[0]
      ? [m.bottlenecks.slowest_tools[0].label, m.bottlenecks.slowest_tools[0].value]
      : null,
  };
}
