// Pure conversions from the data/control shapes to the IPC contract: SessionRow -> SessionSummary, the snake_case
// `MetricsV1` of @escritorio/db -> the camelCase `MetricsV1` of the contract (field names only: record keys are data
// and keep their spelling) and -> the obsolete `MetricsV0`, and the control snapshot -> L-06 states. Objects are built
// fresh; record keys named `__proto__`/`constructor`/`prototype` are dropped (SR-042). Lists are capped at the
// contract limits so a large session never makes the output invalid.
import {
  FORBIDDEN_KEYS,
  MAX_ACTIVE_AGENT_TYPES,
  MAX_ARRAY_LENGTH,
  type IpcOutput,
  type MetricsV1,
} from '@escritorio/contracts';
import type {
  AgentMetrics,
  MetricsV1 as DbMetricsV1,
  ProjectMetrics,
  Ranked,
  SessionMetrics,
  TaskMetrics,
  Tokens,
  ToolStat,
  Totals,
  WaveMetrics,
} from '@escritorio/db';

import type { TargetView } from '../control/domain/control-state.ts';
import type { SessionRow } from '../ingest/ports.ts';

type SessionSummary = IpcOutput<'getSession'>;
type MetricsV0 = IpcOutput<'getMetrics'>;
type ProjectV1 = Extract<MetricsV1, { scope: 'project' }>;
type SessionV1 = Extract<MetricsV1, { scope: 'session' }>;
type AgentV1 = Omit<Extract<MetricsV1, { scope: 'agent' }>, 'version' | 'scope' | 'sessionId'>;
type TokensV1 = SessionV1['totals']['tokens'];

const RANKED_MAX = 100;
const DICT_MAX = MAX_ARRAY_LENGTH;

// ------------------------------------------------------------------------------------------ sessions

export function toSessionSummary(row: SessionRow): SessionSummary {
  const types: string[] = [];
  for (const t of row.activeAgentTypes) {
    if (types.length >= MAX_ACTIVE_AGENT_TYPES) break;
    if (!types.includes(t)) types.push(t);
  }
  return {
    sessionId: row.sessionId,
    projectId: row.projectId,
    origin: row.origin,
    status: row.status,
    title: row.title,
    startedAt: row.startedAt,
    lastEventAt: row.lastEventAt,
    activeAgents: row.activeAgents,
    needsAttention: row.needsAttention,
    activeAgentTypes: types,
    eventCount: row.eventCount,
  };
}

// ------------------------------------------------------------------------------------------ helpers

function camel(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
}

/** Fresh record with the same data keys (capped, forbidden keys dropped) and converted values. */
function mapDict<A, B>(
  input: Readonly<Record<string, A>>,
  fn: (v: A) => B,
  max = DICT_MAX,
): Record<string, B> {
  const out: Record<string, B> = {};
  let n = 0;
  for (const key of Object.keys(input)) {
    if (FORBIDDEN_KEYS.has(key) || key.length === 0 || key.length > 256) continue;
    if (n >= max) break;
    const value = input[key];
    if (value === undefined) continue;
    out[key] = fn(value);
    n += 1;
  }
  return out;
}

function cap<T>(items: readonly T[], max = MAX_ARRAY_LENGTH): T[] {
  return items.slice(0, max);
}

function tokens(t: Tokens): NonNullable<TokensV1> {
  return {
    input: t.input,
    output: t.output,
    cacheCreation: t.cache_creation,
    cacheRead: t.cache_read,
    total: t.total,
  };
}
const tokensOrNull = (t: Tokens | null): TokensV1 => (t === null ? null : tokens(t));

function toolStat(s: ToolStat): AgentV1['byTool'][string] {
  return { calls: s.calls, errors: s.errors, totalMs: s.total_ms, maxMs: s.max_ms };
}

function ranked(r: Ranked): SessionV1['bottlenecks']['slowestAgents'][number] {
  const out: SessionV1['bottlenecks']['slowestAgents'][number] = {
    key: r.key,
    label: r.label,
    value: r.value,
  };
  if (r.detail !== undefined) {
    const detail: Record<string, string | number | null> = {};
    let n = 0;
    for (const key of Object.keys(r.detail)) {
      const ck = camel(key);
      if (FORBIDDEN_KEYS.has(ck) || n >= 32) continue;
      const v = r.detail[key];
      if (v === undefined) continue;
      detail[ck] = v;
      n += 1;
    }
    out.detail = detail;
  }
  return out;
}
const rankedList = (items: readonly Ranked[]) => cap(items, RANKED_MAX).map(ranked);

function totals(t: Totals): SessionV1['totals'] {
  return {
    agents: t.agents,
    teamAgents: t.team_agents,
    visitors: t.visitors,
    toolCalls: t.tool_calls,
    toolErrors: t.tool_errors,
    tokens: tokensOrNull(t.tokens),
    tokensCoverage: t.tokens_coverage,
    userWaitMs: t.user_wait_ms,
  };
}

function userActions(u: Readonly<Record<string, Readonly<Record<string, number>>>>) {
  return mapDict(u, (byOutcome) => mapDict(byOutcome, (n) => n, 32), 64);
}

// ------------------------------------------------------------------------------------------ metrics v1

function agent(a: AgentMetrics): AgentV1 {
  return {
    agentKey: a.agent_key,
    agentId: a.agent_id,
    agentType: a.agent_type,
    name: a.name,
    role: a.role,
    area: a.area,
    parent: a.parent,
    start: a.start,
    startInferred: a.start_inferred,
    end: a.end,
    open: a.open,
    // Open agent (P-8, metricas.md v1.1): `duration_ms` is the partial `as_of - start`; `open` marks it. Passed as is.
    durationMs: a.duration_ms,
    elapsedMs: a.elapsed_ms,
    toolCalls: a.tool_calls,
    toolErrors: a.tool_errors,
    errorRate: a.error_rate,
    interrupts: a.interrupts,
    messages: a.messages,
    tokens: tokensOrNull(a.tokens),
    tokensSubtree: tokensOrNull(a.tokens_subtree),
    toolMs: a.tool_ms,
    userWaitMs: a.user_wait_ms,
    userWaits: a.user_waits,
    openWaits: a.open_waits,
    pausedMs: a.paused_ms,
    stoppedByUser: a.stopped_by_user,
    maxGapMs: a.max_gap_ms,
    maxGapStart: a.max_gap_start,
    maxGapEnd: a.max_gap_end,
    filesWritten: cap(a.files_written),
    filesRead: a.files_read,
    correctionFiles: a.correction_files,
    correctionEdits: a.correction_edits,
    byTool: mapDict(a.by_tool, toolStat),
    byCategory: mapDict(a.by_category, (n) => n, 16),
    byModel: mapDict(a.by_model, tokens),
  };
}

function task(t: TaskMetrics): SessionV1['tasks'][number] {
  return {
    taskKey: t.task_key,
    taskId: t.task_id,
    description: t.description,
    level: t.level,
    subagentType: t.subagent_type,
    caller: t.caller,
    executor: t.executor,
    executorType: t.executor_type,
    start: t.start,
    end: t.end,
    status: t.status,
    durationMs: t.duration_ms,
    executorDurationMs: t.executor_duration_ms,
    waveNumber: t.wave_number,
    toolCalls: t.tool_calls,
    toolErrors: t.tool_errors,
    tokensSubtree: tokensOrNull(t.tokens_subtree),
    correctionFiles: t.correction_files,
    correctionEdits: t.correction_edits,
  };
}

function wave(w: WaveMetrics): SessionV1['waves'][number] {
  return {
    index: w.index,
    id: w.id,
    leads: cap(w.leads),
    tasks: w.tasks,
    start: w.start,
    end: w.end,
    durationMs: w.duration_ms,
    workMs: w.work_ms,
    parallelism: w.parallelism,
    criticalLead: w.critical_lead,
    criticalPath: cap(w.critical_path),
    tokens: tokensOrNull(w.tokens),
  };
}

function session(m: SessionMetrics): SessionV1 {
  const b = m.bottlenecks;
  return {
    version: 1,
    scope: 'session',
    sessionId: m.session_id,
    projectDir: m.project_dir,
    from: m.from,
    to: m.to,
    durationMs: m.duration_ms,
    active: m.active,
    asOf: m.as_of,
    events: m.events,
    eventsByKind: mapDict(m.events_by_kind, (n) => n, 64),
    eventsBySource: mapDict(m.events_by_source, (n) => n, 16),
    agents: mapDict(m.agents, agent),
    tasks: cap(m.tasks).map(task),
    waves: cap(m.waves).map(wave),
    corrections: cap(m.corrections).map((c) => ({
      agent: c.agent,
      agentType: c.agent_type,
      files: cap(c.files),
    })),
    reverifications: cap(m.reverifications).map((r) => ({
      agent: r.agent,
      agentType: r.agent_type,
      command: r.command,
    })),
    internalAgents: cap(m.internal_agents).map((i) => ({ agentId: i.agent_id, end: i.end })),
    unfinishedToolCalls: m.unfinished_tool_calls,
    userActions: userActions(m.user_actions),
    messagesDeliveredRatio: m.messages_delivered_ratio,
    totals: totals(m.totals),
    byModel: mapDict(m.by_model, tokens),
    bottlenecks: {
      slowestAgents: rankedList(b.slowest_agents),
      slowestTasks: rankedList(b.slowest_tasks),
      mostCorrected: rankedList(b.most_corrected),
      mostErrors: rankedList(b.most_errors),
      mostWaiting: rankedList(b.most_waiting),
      largestGaps: rankedList(b.largest_gaps),
      slowestTools: rankedList(b.slowest_tools),
    },
    freshness: {
      metricsVersion: m.freshness.metrics_version,
      computedMs: m.freshness.computed_ms,
      throughSeq: m.freshness.through_seq,
      stale: m.freshness.stale,
    },
  };
}

function project(m: ProjectMetrics): ProjectV1 {
  return {
    version: 1,
    scope: 'project',
    projectId: m.project_id,
    sessions: m.sessions,
    sessionsWithoutMetrics: m.sessions_without_metrics,
    staleSessions: m.stale_sessions,
    firstTs: m.first_ts,
    lastTs: m.last_ts,
    workMs: m.work_ms,
    totals: totals(m.totals),
    waves: { count: m.waves.count, avgDurationMs: m.waves.avg_duration_ms },
    byAgentType: mapDict(m.by_agent_type, (s) => ({
      runs: s.runs,
      totalMs: s.total_ms,
      avgMs: s.avg_ms,
      p50Ms: s.p50_ms,
      p95Ms: s.p95_ms,
      share: s.share,
    })),
    byArea: mapDict(
      m.by_area,
      (s) => ({
        agents: s.agents,
        tokens: tokensOrNull(s.tokens),
        toolCalls: s.tool_calls,
        toolErrors: s.tool_errors,
        durationMs: s.duration_ms,
      }),
      64,
    ),
    byModel: mapDict(m.by_model, tokens),
    corrections: {
      correctionTasks: m.corrections.correction_tasks,
      correctionFiles: m.corrections.correction_files,
      byAgentType: mapDict(m.corrections.by_agent_type, (c) => ({
        correctionFiles: c.correction_files,
        correctionEdits: c.correction_edits,
        correctionTasks: c.correction_tasks,
      })),
    },
    userActions: userActions(m.user_actions),
    messagesDeliveredRatio: m.messages_delivered_ratio,
    bottlenecks: {
      mostCorrected: rankedList(m.bottlenecks.most_corrected),
      mostErrors: rankedList(m.bottlenecks.most_errors),
      mostWaiting: rankedList(m.bottlenecks.most_waiting),
    },
    sessionsList: cap(m.sessions_list).map((s) => ({
      sessionId: s.session_id,
      from: s.from,
      to: s.to,
      durationMs: s.duration_ms,
      active: s.active,
      events: s.events,
      agents: s.agents,
      toolCalls: s.tool_calls,
      toolErrors: s.tool_errors,
      tokens: tokensOrNull(s.tokens),
      tokensCoverage: s.tokens_coverage,
      userWaitMs: s.user_wait_ms,
      waves: s.waves,
      stale: s.stale,
    })),
  };
}

/** `MetricsV1` of @escritorio/db (snake_case) -> contract `MetricsV1` (camelCase). */
export function toMetricsV1(m: DbMetricsV1): MetricsV1 {
  switch (m.scope) {
    case 'project':
      return project(m);
    case 'session':
      return session(m);
    case 'agent':
      return { ...agent(m), version: 1, scope: 'agent', sessionId: m.session_id };
  }
}

// ------------------------------------------------------------------------------------------ metrics v0

type TokensV0 = NonNullable<MetricsV0['tokens']>;
const v0Tokens = (t: TokensV1): TokensV0 | null =>
  t === null
    ? null
    : { input: t.input, output: t.output, cacheCreation: t.cacheCreation, cacheRead: t.cacheRead };
const intOrNull = (n: number | null): number | null =>
  n === null || !Number.isFinite(n) || n < 0 ? null : Math.round(n);

function v0Agent(a: AgentV1): MetricsV0['agents'][number] {
  return {
    agentId: a.agentId,
    agentType: a.agentType,
    durationMs: intOrNull(a.durationMs),
    tokens: v0Tokens(a.tokens),
    toolCalls: a.toolCalls,
    errors: a.toolErrors,
  };
}

/**
 * The obsolete `MetricsV0` derived from `MetricsV1`. Project scope: `agents` is empty (v1 aggregates by agent type,
 * not by agent, and v0 has no place for that without inventing numbers); use `getMetricsV1`.
 */
export function toMetricsV0(m: MetricsV1): MetricsV0 {
  switch (m.scope) {
    case 'session':
      return {
        version: 0,
        scope: 'session',
        id: m.sessionId,
        from: m.from,
        to: m.to,
        durationMs: intOrNull(m.durationMs),
        tokens: v0Tokens(m.totals.tokens),
        toolCalls: m.totals.toolCalls,
        errors: m.totals.toolErrors,
        agents: cap(Object.values(m.agents)).map(v0Agent),
      };
    case 'agent':
      return {
        version: 0,
        scope: 'agent',
        id: m.agentId ?? m.agentKey,
        from: m.start,
        to: m.end,
        durationMs: intOrNull(m.durationMs),
        tokens: v0Tokens(m.tokens),
        toolCalls: m.toolCalls,
        errors: m.toolErrors,
        agents: [v0Agent(m)],
      };
    case 'project':
      return {
        version: 0,
        scope: 'project',
        id: m.projectId,
        from: m.firstTs,
        to: m.lastTs,
        durationMs: intOrNull(m.workMs),
        tokens: v0Tokens(m.totals.tokens),
        toolCalls: m.totals.toolCalls,
        errors: m.totals.toolErrors,
        agents: [],
      };
  }
}

// ------------------------------------------------------------------------------------------ control (L-06)

export type AgentControlState = 'running' | 'paused' | 'stopped';

export interface ControlTargetState {
  readonly agentId: string | null;
  readonly state: AgentControlState;
  readonly pausedUntil: string | null;
  readonly queued: number;
}

/** `stopped` wins over `paused`; a pause whose end already passed is `running`. */
export function toTargetState(view: TargetView, nowMs: number): ControlTargetState {
  const paused = view.pausedUntil !== null && view.pausedUntil > nowMs;
  const state: AgentControlState =
    view.stoppedAt !== null ? 'stopped' : paused ? 'paused' : 'running';
  return {
    agentId: view.target.agentId,
    state,
    pausedUntil:
      state === 'paused' && view.pausedUntil !== null
        ? new Date(view.pausedUntil).toISOString()
        : null,
    queued: view.queued,
  };
}
