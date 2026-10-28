import type { NormalizedEvent } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';
import type { EscritorioDb } from '../client.ts';
import { verifyAggregates } from '../quality/verify.ts';
import { oracleSession } from './oracle.ts';
import { isCorrectionPath } from './compute.ts';
import { getProjectMetrics, getSessionMetrics } from './queries.ts';
import { METRICS_VERSION } from './definitions.ts';
import { refreshSessionAggregates } from './refresh.ts';
import {
  T0,
  loadEvents,
  memoryDb,
  projectIdOf,
  synth,
  type Ev,
  type SessionSpec,
} from './testing/load-events.ts';
import type { SessionMetrics } from './types.ts';

/*
 * The 11 edge cases of metricas.md §8 plus the extras of the briefing, on minimal synthetic sessions. Every case
 * also checks that the database and the independent oracle agree on the whole result.
 */

const DIR = 'C:\\Users\\usuario\\projetos\\demo';
const SID = 'synthetic-session-0001';

/** A techlead session: main -> lead-frontend (L1) -> frontend-ui (S1). */
function base(): Ev[] {
  return [
    { at: 0, kind: 'session_start' },
    { at: 100, kind: 'prompt', payload: { prompt: '/techlead faça a landing' } },
    {
      at: 1000,
      kind: 'tool_start',
      tool: 'Agent',
      target: 'lead-frontend',
      toolUseId: 'tu_lead',
      payload: {
        tool_input: {
          description: 'O1-FE-01 Web',
          prompt: 'Leia docs/techlead/tarefas/O1-FE-01-lead-frontend.md',
        },
      },
    },
    { at: 1100, kind: 'agent_start', agent: 'L1', agentType: 'lead-frontend' },
    {
      at: 2000,
      kind: 'tool_start',
      agent: 'L1',
      agentType: 'lead-frontend',
      tool: 'Agent',
      target: 'frontend-ui',
      toolUseId: 'tu_sub',
      payload: { tool_input: { description: 'O1-FE-01.1 UI', prompt: 'x' } },
    },
    { at: 2100, kind: 'agent_start', agent: 'S1', agentType: 'frontend-ui' },
    {
      at: 3000,
      kind: 'tool_start',
      agent: 'S1',
      tool: 'Read',
      target: `${DIR}\\src\\a.ts`,
      toolUseId: 'tu_r1',
    },
    {
      at: 3200,
      kind: 'tool_end',
      agent: 'S1',
      tool: 'Read',
      target: `${DIR}\\src\\a.ts`,
      toolUseId: 'tu_r1',
      duration: 200,
    },
    {
      at: 3500,
      kind: 'usage',
      agent: 'S1',
      messageId: 'm1',
      usage: { i: 1, o: 10, cc: 100, cr: 1000, model: 'claude-x' },
    },
    {
      at: 3600,
      kind: 'usage',
      agent: 'S1',
      messageId: 'm1',
      usage: { i: 1, o: 10, cc: 100, cr: 1000, model: 'claude-x' },
    },
    { at: 4000, kind: 'agent_end', agent: 'S1' },
    {
      at: 4050,
      kind: 'tool_end',
      agent: 'L1',
      tool: 'Agent',
      target: 'frontend-ui',
      toolUseId: 'tu_sub',
      spawned: 'S1',
      payload: { tool_response: { status: 'completed' } },
    },
    {
      at: 5000,
      kind: 'tool_start',
      agent: 'L1',
      tool: 'Edit',
      target: `${DIR}\\src\\fix.ts`,
      toolUseId: 'tu_e1',
    },
    {
      at: 5100,
      kind: 'tool_end',
      agent: 'L1',
      tool: 'Edit',
      target: `${DIR}\\src\\fix.ts`,
      toolUseId: 'tu_e1',
      duration: 80,
    },
    {
      at: 5500,
      kind: 'usage',
      agent: 'L1',
      messageId: 'm2',
      usage: { i: 2, o: 20, cc: 200, cr: 2000 },
    },
    { at: 6000, kind: 'agent_end', agent: 'L1' },
    {
      at: 6050,
      kind: 'tool_end',
      tool: 'Agent',
      target: 'lead-frontend',
      toolUseId: 'tu_lead',
      spawned: 'L1',
      payload: { tool_response: { status: 'completed' } },
    },
    { at: 7000, kind: 'session_end' },
  ];
}

interface Run {
  readonly db: EscritorioDb;
  readonly metrics: SessionMetrics;
  readonly events: NormalizedEvent[];
}

function run(evs: readonly Ev[], spec: SessionSpec = {}, asOfMs?: number): Run {
  const events = synth({ sessionId: SID, projectDir: DIR, ...spec }, evs);
  const db = memoryDb();
  loadEvents(db, events);
  const options = asOfMs === undefined ? {} : { asOfMs };
  const metrics = getSessionMetrics(db, spec.sessionId ?? SID, options);
  if (metrics === null) throw new Error('no metrics');
  return { db, metrics, events };
}

/** The database and the oracle agree on the whole result (bottlenecks/freshness are read-time extras). */
function agreeWithOracle(r: Run, asOfMs?: number): void {
  const { bottlenecks, freshness: _f, as_of: _a, ...db } = r.metrics;
  const { slowest_tools, ...oracle } = oracleSession(r.events, asOfMs);
  expect(db).toEqual(oracle);
  expect(bottlenecks.slowest_tools).toEqual(slowest_tools);
}

function withoutFreshness(m: SessionMetrics): Omit<SessionMetrics, 'freshness'> {
  const { freshness: _f, ...rest } = m;
  return rest;
}

const without = (evs: Ev[], pred: (e: Ev) => boolean): Ev[] => evs.filter((e) => !pred(e));

describe('base scenario', () => {
  it('computes the hierarchy, the tasks, the wave and the correction', () => {
    const r = run(base());
    const m = r.metrics;
    expect(Object.keys(m.agents)).toEqual(['main', 'L1', 'S1']);
    expect(m.agents.main?.role).toBe('techlead');
    expect(m.agents.L1?.parent).toBe('main');
    expect(m.agents.S1?.parent).toBe('L1');
    expect(m.agents.S1?.messages).toBe(1);
    expect(m.agents.S1?.tokens).toEqual({
      input: 1,
      output: 10,
      cache_creation: 100,
      cache_read: 1000,
      total: 1111,
    });
    expect(m.agents.L1?.tokens_subtree?.total).toBe(1111 + 2222);
    expect(m.agents.L1?.correction_files).toBe(1);
    expect(m.corrections).toEqual([
      {
        agent: 'L1',
        agent_type: 'lead-frontend',
        files: ['c:/users/usuario/projetos/demo/src/fix.ts'],
      },
    ]);
    expect(
      m.tasks.map((t) => [t.task_key, t.task_id, t.level, t.executor, t.status, t.duration_ms]),
    ).toEqual([
      ['tu_lead', 'O1-FE-01', 'lead', 'L1', 'completed', 5050],
      ['tu_sub', 'O1-FE-01.1', 'sub', 'S1', 'completed', 2050],
    ]);
    expect(m.waves).toEqual([
      {
        index: 1,
        id: 'O1',
        leads: ['lead-frontend'],
        tasks: 1,
        start: new Date(T0 + 1000).toISOString(),
        end: new Date(T0 + 6050).toISOString(),
        duration_ms: 5050,
        work_ms: 5050,
        parallelism: 1,
        critical_lead: 'L1',
        critical_path: ['L1', 'S1'],
        tokens: { input: 3, output: 30, cache_creation: 300, cache_read: 3000, total: 3333 },
      },
    ]);
    expect(m.agents.L1?.by_category.delegacao).toBe(1);
    expect(m.agents.L1?.by_category.escrita).toBe(1);
    expect(m.agents.S1?.by_tool.Read).toEqual({ calls: 1, errors: 0, total_ms: 200, max_ms: 200 });
    agreeWithOracle(r);
    expect(verifyAggregates(r.db, SID).equal).toBe(true);
  });
});

describe('metricas.md §8 edge cases', () => {
  it('1. the same batch twice gives the same metrics (idempotent ingestion and refresh)', () => {
    const once = run(base());
    const events = once.events;
    const db = memoryDb();
    loadEvents(db, events);
    const second = loadEvents(db, events);
    expect(second.inserted).toBe(0);
    expect(second.duplicates).toBe(events.length);
    const twice = getSessionMetrics(db, SID);
    refreshSessionAggregates(db, SID);
    expect(verifyAggregates(db, SID)).toEqual({ equal: true, diffs: [] });
    expect(twice === null ? null : withoutFreshness(twice)).toEqual(withoutFreshness(once.metrics));
  });

  it('2. an event that arrives out of order gives the metrics of the chronological order', () => {
    const inOrder = run(base());
    const late = inOrder.events.find((e) => e.kind === 'usage' && e.agent_id === 'L1');
    if (late === undefined) throw new Error('fixture');
    const shuffled = [...inOrder.events.filter((e) => e !== late), late];
    const db = memoryDb();
    loadEvents(db, shuffled.slice(0, -1));
    expect(getSessionMetrics(db, SID)?.agents.L1?.tokens).toBeNull();
    loadEvents(db, [late]); // marks the session dirty; the read recomputes it from events
    const m = getSessionMetrics(db, SID);
    expect(m === null ? null : withoutFreshness(m)).toEqual(withoutFreshness(inOrder.metrics));
    agreeWithOracle({ db, metrics: m ?? inOrder.metrics, events: shuffled });
  });

  it('3. a session without session_end is active, with the main thread open', () => {
    const r = run(
      without(base(), (e) => e.kind === 'session_end'),
      {},
      T0 + 9000,
    );
    expect(r.metrics.active).toBe(true);
    expect(r.metrics.agents.main?.open).toBe(true);
    expect(r.metrics.agents.main?.end).toBeNull();
    // P-8 (metricas.md 1.1): the open main thread has the partial duration as_of - start, flagged open
    expect(r.metrics.agents.main?.duration_ms).toBe(9000);
    expect(r.metrics.agents.main?.elapsed_ms).toBe(9000);
    expect(r.metrics.as_of).toBe(new Date(T0 + 9000).toISOString());
    agreeWithOracle(r, T0 + 9000);
  });

  it('4. an agent without agent_end is open and the task that created it stays open', () => {
    const evs = base()
      .filter((e) => !(e.kind === 'agent_end' && e.agent === 'S1'))
      .filter((e) => e.toolUseId !== 'tu_sub' || e.kind !== 'tool_end')
      // SDK-style agent_start carrying the tool_use_id: the executor is found without the tool_end.
      .map((e) =>
        e.kind === 'agent_start' && e.agent === 'S1' ? { ...e, toolUseId: 'tu_sub' } : e,
      );
    const r = run(evs);
    const s1 = r.metrics.agents.S1;
    // P-8: the partial duration is as_of - start (as_of = the last event, 7000), never an estimate of the end
    expect([s1?.open, s1?.duration_ms, s1?.end]).toEqual([true, 7000 - 2100, null]);
    expect(s1?.elapsed_ms).toBe(7000 - 2100);
    const task = r.metrics.tasks.find((t) => t.task_key === 'tu_sub');
    expect([task?.status, task?.end, task?.duration_ms, task?.executor]).toEqual([
      'open',
      null,
      null,
      'S1',
    ]);
    expect(r.metrics.unfinished_tool_calls).toBe(1);
    expect(r.metrics.bottlenecks.slowest_agents.map((x) => x.key)).toEqual(['L1']);
    agreeWithOracle(r);
  });

  it('5. without usage events: tokens null, messages 0, coverage 0 (never 0 tokens)', () => {
    const r = run(without(base(), (e) => e.kind === 'usage'));
    for (const a of Object.values(r.metrics.agents)) {
      expect(a.tokens).toBeNull();
      expect(a.tokens_subtree).toBeNull();
      expect(a.messages).toBe(0);
    }
    expect(r.metrics.totals.tokens).toBeNull();
    expect(r.metrics.totals.tokens_coverage).toBe(0);
    expect(r.metrics.waves[0]?.tokens).toBeNull();
    agreeWithOracle(r);
  });

  it('6. a call denied by the stop counts in unfinished_tool_calls, not in errors', () => {
    const evs = [
      ...base().filter((e) => !(e.agent === 'S1' && (e.kind === 'agent_end' || e.at > 3600))),
      {
        at: 3700,
        kind: 'tool_start',
        agent: 'S1',
        tool: 'Bash',
        target: 'pnpm test',
        toolUseId: 'tu_denied',
      },
      {
        at: 3800,
        kind: 'user_action',
        agent: 'S1',
        agentType: 'frontend-ui',
        action: 'stop_agent',
        outcome: 'queued',
      },
      {
        at: 3810,
        kind: 'user_action',
        agent: 'S1',
        agentType: 'frontend-ui',
        action: 'stop_agent',
        outcome: 'applied',
      },
      { at: 3900, kind: 'agent_end', agent: 'S1' },
    ] satisfies Ev[];
    const r = run(evs.sort((a, b) => a.at - b.at));
    expect(r.metrics.unfinished_tool_calls).toBe(1);
    expect(r.metrics.agents.S1?.tool_errors).toBe(0);
    expect(r.metrics.agents.S1?.stopped_by_user).toBe(true);
    expect(r.metrics.user_actions).toEqual({ stop_agent: { applied: 1, queued: 1 } });
    agreeWithOracle(r);
  });

  it('7. the internal agent (agent_type "" without agent_start) is out of the metrics', () => {
    const evs = [
      ...base(),
      { at: 6500, kind: 'agent_end', agent: 'I1', agentType: '' } satisfies Ev,
    ].sort((a, b) => a.at - b.at);
    const r = run(evs);
    expect(Object.keys(r.metrics.agents)).toEqual(['main', 'L1', 'S1']);
    expect(r.metrics.internal_agents).toEqual([
      { agent_id: 'I1', end: new Date(T0 + 6500).toISOString() },
    ]);
    expect(r.metrics.totals.agents).toBe(3);
    expect(r.metrics.events).toBe(base().length);
    agreeWithOracle(r);
  });

  it('8. an async task: status async, end = end of the executor, out of slowest_agents', () => {
    const asyncCall = (end: boolean): Ev[] => [
      {
        at: 200,
        kind: 'tool_start',
        tool: 'Agent',
        target: 'Explore',
        toolUseId: 'tu_async',
        payload: { tool_input: { description: 'Mapear o repositório' } },
      },
      { at: 280, kind: 'agent_start', agent: 'V1', agentType: 'Explore' },
      {
        at: 300,
        kind: 'tool_end',
        tool: 'Agent',
        target: 'Explore',
        toolUseId: 'tu_async',
        spawned: 'V1',
        payload: { tool_response: { status: 'async_launched' } },
      },
      {
        at: 400,
        kind: 'tool_start',
        agent: 'V1',
        tool: 'Grep',
        target: 'pagamento',
        toolUseId: 'tu_g',
      },
      {
        at: 450,
        kind: 'tool_end',
        agent: 'V1',
        tool: 'Grep',
        target: 'pagamento',
        toolUseId: 'tu_g',
        duration: 50,
      },
      ...(end ? [{ at: 9000, kind: 'agent_end', agent: 'V1' } satisfies Ev] : []),
    ];
    const finished = run([...base(), ...asyncCall(true)].sort((a, b) => a.at - b.at));
    const task = finished.metrics.tasks.find((t) => t.task_key === 'tu_async');
    expect([task?.status, task?.end, task?.duration_ms, task?.level, task?.task_id]).toEqual([
      'async',
      new Date(T0 + 9000).toISOString(),
      8800,
      'adhoc',
      null,
    ]);
    expect(finished.metrics.agents.V1?.role).toBe('visitor');
    expect(finished.metrics.bottlenecks.slowest_agents.map((x) => x.key)).not.toContain('V1');
    agreeWithOracle(finished);

    const running = run([...base(), ...asyncCall(false)].sort((a, b) => a.at - b.at));
    const open = running.metrics.tasks.find((t) => t.task_key === 'tu_async');
    expect([open?.status, open?.end, open?.duration_ms]).toEqual(['async', null, null]);
    expect(running.metrics.waves.map((w) => w.leads)).toEqual([['lead-frontend']]);
    agreeWithOracle(running);
  });

  it('9. a description without task id: task_id null (or from the briefing path), level by type', () => {
    const evs = base().map((e) =>
      e.toolUseId === 'tu_lead' && e.kind === 'tool_start'
        ? {
            ...e,
            payload: {
              tool_input: {
                description: 'Web do cliente',
                prompt: 'Leia docs/techlead/tarefas/O2-FE-03-lead-frontend.md',
              },
            },
          }
        : e.toolUseId === 'tu_sub' && e.kind === 'tool_start'
          ? { ...e, payload: { tool_input: { description: 'Telas sem id' } } }
          : e,
    );
    const r = run(evs);
    expect(r.metrics.tasks.map((t) => [t.task_id, t.wave_number, t.level, t.description])).toEqual([
      ['O2-FE-03', 2, 'lead', 'Web do cliente'],
      [null, null, 'sub', 'Telas sem id'],
    ]);
    expect(r.metrics.waves[0]?.id).toBe('O2');
    const noId = run(
      base().map((e) =>
        e.toolUseId === 'tu_lead' && e.kind === 'tool_start' ? { ...e, payload: {} } : e,
      ),
    );
    expect(noId.metrics.tasks[0]?.task_id).toBeNull();
    expect(noId.metrics.tasks[0]?.description).toBeNull();
    expect(noId.metrics.waves[0]?.id).toBe('W1');
    agreeWithOracle(r);
    agreeWithOracle(noId);
  });

  it('10. project_dir null: corrections by the rule without project', () => {
    const evs: Ev[] = [
      ...base(),
      {
        at: 5200,
        kind: 'tool_start',
        agent: 'L1',
        tool: 'Write',
        target: 'C:\\outro\\docs\\nota.md',
        toolUseId: 'tu_w2',
      },
      {
        at: 5300,
        kind: 'tool_end',
        agent: 'L1',
        tool: 'Write',
        target: 'C:\\outro\\docs\\nota.md',
        toolUseId: 'tu_w2',
      },
      {
        at: 5310,
        kind: 'tool_start',
        agent: 'L1',
        tool: 'Write',
        target: 'C:\\x\\.claude\\s.json',
        toolUseId: 'tu_w3',
      },
      {
        at: 5320,
        kind: 'tool_end',
        agent: 'L1',
        tool: 'Write',
        target: 'C:\\x\\.claude\\s.json',
        toolUseId: 'tu_w3',
      },
    ];
    evs.sort((a, b) => a.at - b.at);
    const r = run(evs, { projectDir: null });
    expect(r.metrics.project_dir).toBeNull();
    expect(r.metrics.corrections).toEqual([
      {
        agent: 'L1',
        agent_type: 'lead-frontend',
        files: ['c:/users/usuario/projetos/demo/src/fix.ts'],
      },
    ]);
    expect(r.metrics.agents.L1?.files_written).toHaveLength(3);
    agreeWithOracle(r);
    // With a project, a file outside of it is not a correction either.
    const elsewhere = run(evs, { projectDir: 'C:\\Users\\usuario\\projetos\\outro' });
    expect(elsewhere.metrics.corrections).toEqual([]);
    agreeWithOracle(elsewhere);
  });

  it('11. a visitor counts in the totals, is out of waves and of corrections', () => {
    const evs: Ev[] = [
      ...base(),
      {
        at: 6100,
        kind: 'tool_start',
        tool: 'Agent',
        target: 'general-purpose',
        toolUseId: 'tu_gp',
        payload: { tool_input: { description: 'O1-FE-09 ajuda' } },
      },
      { at: 6150, kind: 'agent_start', agent: 'G1', agentType: 'general-purpose' },
      {
        at: 6200,
        kind: 'tool_start',
        agent: 'G1',
        tool: 'Edit',
        target: `${DIR}\\src\\g.ts`,
        toolUseId: 'tu_ge',
      },
      {
        at: 6250,
        kind: 'tool_end',
        agent: 'G1',
        tool: 'Edit',
        target: `${DIR}\\src\\g.ts`,
        toolUseId: 'tu_ge',
      },
      { at: 6300, kind: 'agent_end', agent: 'G1' },
      {
        at: 6350,
        kind: 'tool_end',
        tool: 'Agent',
        target: 'general-purpose',
        toolUseId: 'tu_gp',
        spawned: 'G1',
      },
    ];
    evs.sort((a, b) => a.at - b.at);
    const r = run(evs);
    expect(r.metrics.agents.G1?.role).toBe('visitor');
    expect(r.metrics.agents.G1?.area).toBeNull();
    expect([
      r.metrics.totals.agents,
      r.metrics.totals.team_agents,
      r.metrics.totals.visitors,
    ]).toEqual([4, 3, 1]);
    expect(r.metrics.waves.map((w) => w.leads)).toEqual([['lead-frontend']]);
    expect(r.metrics.tasks.find((t) => t.task_key === 'tu_gp')?.level).toBe('adhoc');
    expect(r.metrics.corrections.map((c) => c.agent)).toEqual(['L1']);
    agreeWithOracle(r);
  });
});

describe('extras of the briefing', () => {
  it('asOf: elapsed_ms of open agents is measured from asOfMs; closed agents have none', () => {
    const evs = without(
      base(),
      (e) => e.kind === 'session_end' || (e.kind === 'agent_end' && e.agent === 'L1'),
    );
    const r = run(evs, {}, T0 + 20_000);
    expect(r.metrics.agents.L1?.elapsed_ms).toBe(20_000 - 1100);
    expect(r.metrics.agents.L1?.duration_ms).toBe(20_000 - 1100);
    expect(r.metrics.agents.S1?.elapsed_ms).toBeNull();
    expect(r.metrics.agents.S1?.duration_ms).toBe(4000 - 2100);
    const defaultAsOf = getSessionMetrics(r.db, SID);
    expect(defaultAsOf?.agents.L1?.elapsed_ms).toBe(6050 - 1100);
    expect(defaultAsOf?.agents.L1?.duration_ms).toBe(6050 - 1100);
    agreeWithOracle(r, T0 + 20_000);
  });

  it('a cycle of parents does not loop and counts each agent once in tokens_subtree', () => {
    const evs: Ev[] = [
      { at: 0, kind: 'session_start' },
      {
        at: 10,
        kind: 'usage',
        agent: 'A1',
        agentType: 'Explore',
        parent: 'B1',
        messageId: 'ma',
        usage: { i: 1, o: 1, cc: 1, cr: 1 },
      },
      {
        at: 20,
        kind: 'usage',
        agent: 'B1',
        agentType: 'Explore',
        parent: 'A1',
        messageId: 'mb',
        usage: { i: 2, o: 2, cc: 2, cr: 2 },
      },
      {
        at: 30,
        kind: 'usage',
        agent: 'C1',
        agentType: 'Explore',
        parent: 'C1',
        messageId: 'mc',
        usage: { i: 3, o: 3, cc: 3, cr: 3 },
      },
      { at: 40, kind: 'session_end' },
    ];
    const r = run(evs);
    expect(r.metrics.agents.A1?.parent).toBe('B1');
    expect(r.metrics.agents.B1?.parent).toBe('A1');
    expect(r.metrics.agents.A1?.tokens_subtree?.total).toBe(12);
    expect(r.metrics.agents.B1?.tokens_subtree?.total).toBe(12);
    expect(r.metrics.agents.C1?.tokens_subtree?.total).toBe(12);
    expect(r.metrics.agents.A1?.start_inferred).toBe(true);
    agreeWithOracle(r);
  });

  it('an aggregate of an older metrics_version is recomputed on read; refresh none returns it as is', () => {
    const r = run(base());
    r.db.sqlite.prepare('UPDATE session_aggregates SET metrics_version = 99, tool_calls = 0').run();
    const stale = getSessionMetrics(r.db, SID, { refresh: 'none' });
    expect(stale?.totals.tool_calls).toBe(0);
    expect(stale?.freshness).toMatchObject({ metrics_version: 99, stale: true });
    const fresh = getSessionMetrics(r.db, SID);
    expect(fresh?.totals.tool_calls).toBe(r.metrics.totals.tool_calls);
    expect(fresh?.freshness).toMatchObject({ metrics_version: METRICS_VERSION, stale: false });
  });

  it('an aggregate of metrics_version 1 (before P-8) is stale and recomputed on read: the partial duration appears', () => {
    // the base scenario without session_end: the main thread is open
    const r = run(without(base(), (e) => e.kind === 'session_end'));
    // simulate the aggregate written by version 1: the old version number and a figure the old code would have kept
    r.db.sqlite.prepare('UPDATE session_aggregates SET metrics_version = 1, tool_calls = 0').run();
    const old = getSessionMetrics(r.db, SID, { refresh: 'none' });
    expect(old?.freshness).toMatchObject({ metrics_version: 1, stale: true });
    expect(old?.totals.tool_calls).toBe(0);
    const recomputed = getSessionMetrics(r.db, SID);
    expect(recomputed?.freshness).toMatchObject({ metrics_version: METRICS_VERSION, stale: false });
    expect(recomputed?.totals.tool_calls).toBe(r.metrics.totals.tool_calls);
    expect(recomputed?.agents.main).toMatchObject({ open: true, duration_ms: 6050 });
    expect(
      r.db.sqlite.prepare('SELECT metrics_version FROM session_aggregates').pluck().all(),
    ).toEqual([METRICS_VERSION]);
    // the project read also treats a version-1 row as stale (and recomputes it first by default)
    r.db.sqlite.prepare('UPDATE session_aggregates SET metrics_version = 1').run();
    const staleProject = getProjectMetrics(r.db, projectIdOf(r.db, SID), { refresh: 'none' });
    expect(staleProject?.sessions_list.map((x) => x.stale)).toEqual([true]);
    const freshProject = getProjectMetrics(r.db, projectIdOf(r.db, SID));
    expect(freshProject?.sessions_list.map((x) => x.stale)).toEqual([false]);
  });

  it('a dirty session is recomputed on read; refresh none returns the old state', () => {
    const r = run(base());
    const more = synth({ sessionId: SID, projectDir: DIR }, [
      { at: 8000, kind: 'prompt', payload: { prompt: 'mais uma coisa' } },
      {
        at: 8100,
        kind: 'tool_start',
        tool: 'Read',
        target: `${DIR}\\README.md`,
        toolUseId: 'tu_more',
      },
    ]);
    loadEvents(r.db, more);
    const old = getSessionMetrics(r.db, SID, { refresh: 'none' });
    expect(old?.events).toBe(r.metrics.events);
    expect(old?.freshness.stale).toBe(true);
    const now = getSessionMetrics(r.db, SID);
    expect(now?.events).toBe(r.metrics.events + 2);
    expect(now?.unfinished_tool_calls).toBe(1);
    expect(now?.freshness.stale).toBe(false);
    const forced = getSessionMetrics(r.db, SID, { refresh: 'force', asOfMs: 123 });
    expect(forced?.freshness.computed_ms).toBe(123);
  });

  it('refresh none without any aggregate throws NOT_COMPUTED; unknown session is null', () => {
    const db = memoryDb();
    loadEvents(db, synth({ sessionId: SID, projectDir: DIR }, base()));
    expect(() => getSessionMetrics(db, SID, { refresh: 'none' })).toThrow(
      /no materialized metrics/,
    );
    expect(getSessionMetrics(db, 'unknown-session-0000')).toBeNull();
  });

  it('two projects stay isolated', () => {
    const db = memoryDb();
    loadEvents(db, synth({ sessionId: 'session-aaaa-0001', projectDir: 'C:\\p\\a' }, base()));
    loadEvents(
      db,
      synth(
        { sessionId: 'session-bbbb-0001', projectDir: 'C:\\p\\b' },
        without(base(), (e) => e.kind === 'usage'),
      ),
    );
    const a = getProjectMetrics(db, projectIdOf(db, 'session-aaaa-0001'));
    const b = getProjectMetrics(db, projectIdOf(db, 'session-bbbb-0001'));
    expect(a?.sessions_list.map((s) => s.session_id)).toEqual(['session-aaaa-0001']);
    expect(b?.sessions_list.map((s) => s.session_id)).toEqual(['session-bbbb-0001']);
    expect(a?.totals.tokens?.total).toBe(3333);
    expect(b?.totals.tokens).toBeNull();
    expect(b?.totals.tokens_coverage).toBe(0);
  });

  it('waits: question and permission request close at their end; an unanswered one stays open', () => {
    const evs: Ev[] = [
      { at: 0, kind: 'session_start' },
      { at: 100, kind: 'question', tool: 'AskUserQuestion', target: 'Qual?', toolUseId: 'tu_q' },
      { at: 5100, kind: 'tool_end', tool: 'AskUserQuestion', toolUseId: 'tu_q', duration: 5000 },
      { at: 6000, kind: 'permission_request', tool: 'Bash', target: 'rm x' },
      { at: 6500, kind: 'notification', target: 'permission_prompt' },
      { at: 9000, kind: 'tool_start', tool: 'Bash', target: 'rm x', toolUseId: 'tu_b' },
      {
        at: 9100,
        kind: 'tool_end',
        tool: 'Bash',
        target: 'rm x',
        toolUseId: 'tu_b',
        duration: 100,
      },
      {
        at: 9200,
        kind: 'question',
        tool: 'AskUserQuestion',
        target: 'E agora?',
        toolUseId: 'tu_q2',
      },
      { at: 9300, kind: 'user_action', action: 'pause', outcome: 'applied' },
      { at: 19_300, kind: 'user_action', action: 'resume', outcome: 'applied' },
      { at: 20_000, kind: 'stop' },
    ];
    const r = run(evs);
    const main = r.metrics.agents.main;
    expect([main?.user_wait_ms, main?.user_waits, main?.open_waits, main?.paused_ms]).toEqual([
      5000 + 3100,
      2,
      1,
      10_000,
    ]);
    // gaps after a question / permission request / pause start are not "silence"
    expect([main?.max_gap_ms, main?.max_gap_start, main?.max_gap_end]).toEqual([
      2500,
      new Date(T0 + 6500).toISOString(),
      new Date(T0 + 9000).toISOString(),
    ]);
    expect(r.metrics.bottlenecks.most_waiting).toEqual([
      {
        key: 'main',
        label: 'main',
        value: 18_100,
        detail: { agent_type: null, user_wait_ms: 8100, paused_ms: 10_000 },
      },
    ]);
    expect(r.metrics.agents.main?.role).toBe('visitor');
    agreeWithOracle(r);
  });

  it('messages_delivered_ratio above 1 is kept in the API and not stored in the CHECKed column', () => {
    const evs: Ev[] = [
      { at: 0, kind: 'session_start' },
      { at: 10, kind: 'user_action', action: 'message', outcome: 'queued' },
      { at: 20, kind: 'user_action', action: 'message', outcome: 'delivered' },
      { at: 30, kind: 'user_action', action: 'message', outcome: 'delivered' },
    ];
    const r = run(evs);
    expect(r.metrics.messages_delivered_ratio).toBe(2);
    expect(
      r.db.sqlite.prepare('SELECT messages_delivered_ratio FROM session_aggregates').pluck().get(),
    ).toBeNull();
    agreeWithOracle(r);
  });

  it('interrupts, errors, error_rate and the most_errors ranking with deterministic ties', () => {
    const evs: Ev[] = [
      { at: 0, kind: 'session_start' },
      {
        at: 10,
        kind: 'tool_start',
        agent: 'X2',
        agentType: 'Explore',
        tool: 'Bash',
        target: 'a',
        toolUseId: 't1',
      },
      {
        at: 20,
        kind: 'tool_error',
        agent: 'X2',
        tool: 'Bash',
        target: 'a',
        toolUseId: 't1',
        payload: { is_interrupt: true },
      },
      {
        at: 30,
        kind: 'tool_start',
        agent: 'X1',
        agentType: 'Explore',
        tool: 'Bash',
        target: 'b',
        toolUseId: 't2',
      },
      { at: 40, kind: 'tool_error', agent: 'X1', tool: 'Bash', target: 'b', toolUseId: 't2' },
      {
        at: 50,
        kind: 'tool_start',
        agent: 'X3',
        agentType: 'Explore',
        tool: 'Bash',
        target: 'c',
        toolUseId: 't3',
      },
      { at: 60, kind: 'tool_error', agent: 'X3', tool: 'Bash', target: 'c', toolUseId: 't3' },
      { at: 70, kind: 'tool_start', agent: 'X3', tool: 'Read', target: 'd', toolUseId: 't4' },
      { at: 80, kind: 'tool_end', agent: 'X3', tool: 'Read', target: 'd', toolUseId: 't4' },
    ];
    const r = run(evs);
    expect(r.metrics.agents.X2?.interrupts).toBe(1);
    expect(r.metrics.agents.X3?.error_rate).toBe(0.5);
    expect(r.metrics.bottlenecks.most_errors.map((x) => x.key)).toEqual(['X1', 'X2', 'X3']);
    expect(r.metrics.agents.X1?.by_tool.Bash).toEqual({
      calls: 1,
      errors: 1,
      total_ms: null,
      max_ms: null,
    });
    expect(r.metrics.agents.X1?.tool_ms).toBeNull();
    agreeWithOracle(r);
  });
});

describe('isCorrectionPath (M-13)', () => {
  it('a project at the filesystem root (key "/") counts its code files and still skips docs/.claude', () => {
    expect(isCorrectionPath('/src/app.ts', '/')).toBe(true);
    expect(isCorrectionPath('/docs/a.md', '/')).toBe(false);
    expect(isCorrectionPath('/.claude/x.md', '/')).toBe(false);
  });

  it('a normal project key needs the separator after the key', () => {
    expect(isCorrectionPath('c:/p/src/a.ts', 'c:/p')).toBe(true);
    expect(isCorrectionPath('c:/p2/src/a.ts', 'c:/p')).toBe(false);
    expect(isCorrectionPath('c:/p/docs/a.md', 'c:/p')).toBe(false);
  });
});

describe('M-01 / convention 10: partial duration of an open agent (P-8, metricas.md 1.1)', () => {
  // The same scenario, with the same numbers, is tested by packages/core (metrics.test.ts): the two must agree.
  // Instants (ms from the start): main 0; lead L 1100 (open); sub S 2000 (open); sub C 3000-4000 (closed); last event 6000.
  const scenario = (): Ev[] => [
    { at: 0, kind: 'session_start' },
    {
      at: 1000,
      kind: 'tool_start',
      tool: 'Agent',
      target: 'lead-backend',
      toolUseId: 'T1',
      payload: { tool_input: { description: 'O2-BE-03e.3 duracao parcial' } },
    },
    { at: 1100, kind: 'agent_start', agent: 'L', agentType: 'lead-backend', toolUseId: 'T1' },
    { at: 2000, kind: 'agent_start', agent: 'S', agentType: 'backend-api', parent: 'L' },
    { at: 3000, kind: 'agent_start', agent: 'C', agentType: 'frontend-ui' },
    { at: 4000, kind: 'agent_end', agent: 'C' },
    { at: 6000, kind: 'stop' },
  ];
  const partial = (metrics: SessionMetrics, key: string): unknown => {
    const agent = metrics.agents[key];
    return [agent?.open, agent?.end, agent?.duration_ms, agent?.elapsed_ms];
  };
  const iso = (ms: number): string => new Date(T0 + ms).toISOString();
  const closeS: Ev = { at: 8000, kind: 'agent_end', agent: 'S' };

  it('(a) default as_of = the last event: open agents get as_of - start, flagged open', () => {
    const r = run(scenario());
    expect(partial(r.metrics, 'L')).toEqual([true, null, 4900, 4900]);
    expect(partial(r.metrics, 'S')).toEqual([true, null, 4000, 4000]);
    expect(partial(r.metrics, 'main')).toEqual([true, null, 6000, 6000]);
    expect(partial(r.metrics, 'C')).toEqual([false, iso(4000), 1000, null]);
    expect(r.metrics.active).toBe(true);
    agreeWithOracle(r);
  });

  it('(b) explicit as_of moves the partial duration; the closed agent does not move', () => {
    const r = run(scenario(), {}, T0 + 20_000);
    expect(partial(r.metrics, 'L')).toEqual([true, null, 18_900, 18_900]);
    expect(partial(r.metrics, 'S')).toEqual([true, null, 18_000, 18_000]);
    expect(partial(r.metrics, 'main')).toEqual([true, null, 20_000, 20_000]);
    expect(partial(r.metrics, 'C')).toEqual([false, iso(4000), 1000, null]);
    agreeWithOracle(r, T0 + 20_000);
    // an as_of before the start is clamped at 0 (as in packages/core)
    const early = run(scenario(), {}, T0 + 500);
    expect(partial(early.metrics, 'L')).toEqual([true, null, 0, 0]);
    agreeWithOracle(early, T0 + 500);
  });

  it('(c) an agent that closes later gets the closed duration (end - start) and loses the elapsed time', () => {
    const r = run(scenario());
    expect(partial(r.metrics, 'S')).toEqual([true, null, 4000, 4000]);
    loadEvents(r.db, synth({ sessionId: SID, projectDir: DIR }, [closeS]));
    const after = getSessionMetrics(r.db, SID);
    if (after === null) throw new Error('no metrics');
    expect(partial(after, 'S')).toEqual([false, iso(8000), 6000, null]);
    expect(partial(after, 'L')).toEqual([true, null, 6900, 6900]);
    // an as_of after the end never changes a closed agent
    const late = getSessionMetrics(r.db, SID, { asOfMs: T0 + 500_000 });
    expect(late === null ? null : partial(late, 'S')).toEqual([false, iso(8000), 6000, null]);
    // the same session loaded in one go gives the same figures (the stored column holds the closed duration only)
    const whole = run([...scenario(), closeS]);
    expect(withoutFreshness(whole.metrics)).toEqual(withoutFreshness(after));
    agreeWithOracle(whole);
  });

  it('(d) active session: the main thread is partial; a session_end closes it', () => {
    const active = run(scenario());
    expect(active.metrics.active).toBe(true);
    expect(active.metrics.agents.main).toMatchObject({ open: true, duration_ms: 6000 });
    const ended = run([...scenario(), { at: 7000, kind: 'session_end' }]);
    expect(ended.metrics.active).toBe(false);
    expect(partial(ended.metrics, 'main')).toEqual([false, iso(7000), 7000, null]);
    expect(partial(ended.metrics, 'L')).toEqual([true, null, 5900, 5900]);
    agreeWithOracle(ended);
  });

  it('(e) the open agents stay out of slowest_agents and of the per-type and per-area roll-ups; task and wave stay null', () => {
    const r = run(scenario());
    expect(r.metrics.bottlenecks.slowest_agents.map((x) => [x.key, x.value])).toEqual([
      ['C', 1000],
    ]);
    expect(r.metrics.tasks[0]).toMatchObject({
      status: 'open',
      executor: 'L',
      duration_ms: null,
      // M-03 "M-01 of the executor": partial while the executor is open
      executor_duration_ms: 4900,
    });
    expect(r.metrics.waves[0]).toMatchObject({ duration_ms: null, work_ms: null });
    expect(r.metrics.bottlenecks.slowest_tasks).toEqual([]);
    // the stored column keeps the CLOSED duration only (the partial one depends on as_of, a read-time input)
    const stored = r.db.sqlite
      .prepare(
        'SELECT a.agent_id, m.duration_ms FROM agent_metrics m JOIN agents a ON a.id = m.agent_ref ORDER BY a.agent_id',
      )
      .all();
    expect(stored).toEqual([
      { agent_id: '', duration_ms: null },
      { agent_id: 'C', duration_ms: 1000 },
      { agent_id: 'L', duration_ms: null },
      { agent_id: 'S', duration_ms: null },
    ]);
    const project = getProjectMetrics(r.db, projectIdOf(r.db, SID));
    expect(project?.by_agent_type['frontend-ui']).toMatchObject({ runs: 1, total_ms: 1000 });
    expect(project?.by_agent_type['backend-api']).toMatchObject({
      runs: 0,
      total_ms: 0,
      avg_ms: null,
    });
    expect(project?.by_agent_type['lead-backend']).toMatchObject({ runs: 0, total_ms: 0 });
    expect(project?.by_area.backend?.duration_ms).toBe(0);
    expect(project?.by_area.frontend?.duration_ms).toBe(1000);
    // once S closes it enters the rankings and the roll-ups with its closed duration
    loadEvents(r.db, synth({ sessionId: SID, projectDir: DIR }, [closeS]));
    const after = getSessionMetrics(r.db, SID);
    expect(after?.bottlenecks.slowest_agents.map((x) => [x.key, x.value])).toEqual([
      ['S', 6000],
      ['C', 1000],
    ]);
    const projectAfter = getProjectMetrics(r.db, projectIdOf(r.db, SID));
    expect(projectAfter?.by_agent_type['backend-api']).toMatchObject({ runs: 1, total_ms: 6000 });
    expect(projectAfter?.by_area.backend?.duration_ms).toBe(6000);
  });
});
