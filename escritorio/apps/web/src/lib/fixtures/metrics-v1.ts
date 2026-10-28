// `getMetricsV1` of the fixture adapter (O2-FE-02): the pure metrics of @escritorio/core (docs/dados/metricas.md, snake_case)
// converted to the camelCase `MetricsV1` of the contract (packages/contracts/src/metrics-v1.ts), the way the main converts
// the aggregates of packages/db (apps/desktop/src/main/ipc/mappers.ts). Field names change case; record keys are data and
// keep their spelling (forbidden keys and empty keys are dropped, lists are capped at the contract limits).
//
// What the core does not compute and the fixtures cannot know:
//   - `tasks[].subagentType` is `null` (the core keeps the requested type internally only);
//   - `freshness` describes a computation made now (`stale: false`, `throughSeq` = events counted);
//   - per-agent `byModel` is summed here from the `usage` events, with the same rule as the core (deduplicated by
//     `dedupKey`, `"desconhecido"` without a model).
// The project scope follows the formulas of packages/db (`queries.ts`, project metrics) over the sessions of the project.
// "Unavailable" is `null`, never 0.
import {
  dedupKey,
  FORBIDDEN_KEYS,
  MAX_ARRAY_LENGTH,
  type MetricsV1,
  type NormalizedEvent,
} from '@escritorio/contracts';
import {
  normalizePath,
  percentile,
  type AgentMetrics,
  type RankedItem,
  type SessionMetrics,
  type TaskMetrics,
  type TokenTotals,
  type WaveMetrics,
} from '@escritorio/core';

import { sessionMetrics } from './metrics';
import type { SessionRecord } from './world';

type SessionV1 = Extract<MetricsV1, { scope: 'session' }>;
type ProjectV1 = Extract<MetricsV1, { scope: 'project' }>;
type AgentScopeV1 = Extract<MetricsV1, { scope: 'agent' }>;
type AgentV1 = Omit<AgentScopeV1, 'version' | 'scope' | 'sessionId'>;
type TokensV1 = NonNullable<SessionV1['totals']['tokens']>;
type RankedV1 = SessionV1['bottlenecks']['slowestAgents'][number];

const RANKED_MAX = 100;
const RANKING_SIZE = 10;
const UNKNOWN_MODEL = 'desconhecido';

// ------------------------------------------------------------------------------------------------ helpers

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const camel = (key: string): string =>
  key.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
const ratio = (a: number, b: number): number | null => (b === 0 ? null : a / b);
const cap = <T>(items: readonly T[], max = MAX_ARRAY_LENGTH): T[] => items.slice(0, max);
const isKey = (key: string): boolean =>
  key.length > 0 && key.length <= 256 && !FORBIDDEN_KEYS.has(key);

/** A fresh record with the same data keys (valid ones only, at most `max`) and the values converted. */
function mapDict<A, B>(
  input: Readonly<Record<string, A>>,
  fn: (value: A) => B,
  max = MAX_ARRAY_LENGTH,
): Record<string, B> {
  const out: Record<string, B> = {};
  let n = 0;
  for (const key of Object.keys(input)) {
    if (!isKey(key)) continue;
    if (n >= max) break;
    const value = input[key];
    if (value === undefined) continue;
    out[key] = fn(value);
    n += 1;
  }
  return out;
}

function tokens(t: TokenTotals): TokensV1 {
  return {
    input: t.input,
    output: t.output,
    cacheCreation: t.cache_creation,
    cacheRead: t.cache_read,
    total: t.total,
  };
}
const tokensOrNull = (t: TokenTotals | null): TokensV1 | null => (t === null ? null : tokens(t));

function addTokens(a: TokensV1 | null, b: TokensV1 | null): TokensV1 | null {
  if (a === null) return b === null ? null : { ...b };
  if (b === null) return a;
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheCreation: a.cacheCreation + b.cacheCreation,
    cacheRead: a.cacheRead + b.cacheRead,
    total: a.total + b.total,
  };
}

function ranked(item: RankedItem): RankedV1 {
  const out: RankedV1 = { key: item.key, label: item.label, value: item.value };
  if (item.detail !== undefined) {
    const detail: Record<string, string | number | null> = {};
    let n = 0;
    for (const key of Object.keys(item.detail)) {
      const name = camel(key);
      const value = item.detail[key];
      if (!isKey(name) || value === undefined || n >= 32) continue;
      detail[name] = value;
      n += 1;
    }
    out.detail = detail;
  }
  return out;
}
const rankedList = (items: readonly RankedItem[]): RankedV1[] => cap(items, RANKED_MAX).map(ranked);

/** Value descending, ties by key in code-unit order (convention 7), top `size`. */
function rank(items: RankedV1[], size = RANKING_SIZE): RankedV1[] {
  return items.sort((a, b) => b.value - a.value || compare(a.key, b.key)).slice(0, size);
}

// ------------------------------------------------------------------------------------------------ session

/** M-05 per agent and model, from the deduplicated `usage` events (the core keeps it internal). */
function tokensByAgentAndModel(
  timeline: readonly NormalizedEvent[],
): Map<string, Map<string, TokensV1>> {
  const seen = new Set<string>();
  const out = new Map<string, Map<string, TokensV1>>();
  for (const event of timeline) {
    if (event.kind !== 'usage' || event.usage === undefined) continue;
    const key = dedupKey(event);
    if (seen.has(key)) continue;
    seen.add(key);
    const u = event.usage;
    const part: TokensV1 = {
      input: u.input_tokens,
      output: u.output_tokens,
      cacheCreation: u.cache_creation_input_tokens,
      cacheRead: u.cache_read_input_tokens,
      total:
        u.input_tokens +
        u.output_tokens +
        u.cache_creation_input_tokens +
        u.cache_read_input_tokens,
    };
    const agent = event.agent_id ?? 'main';
    const models = out.get(agent) ?? new Map<string, TokensV1>();
    const model = u.model ?? UNKNOWN_MODEL;
    models.set(model, addTokens(models.get(model) ?? null, part) ?? part);
    out.set(agent, models);
  }
  return out;
}

function agent(a: AgentMetrics, models: ReadonlyMap<string, TokensV1> | undefined): AgentV1 {
  const byModel: Record<string, TokensV1> = {};
  for (const name of [...(models?.keys() ?? [])].sort(compare)) {
    const value = models?.get(name);
    if (value !== undefined && isKey(name)) byModel[name] = value;
  }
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
    byTool: mapDict(a.by_tool, (s) => ({
      calls: s.calls,
      errors: s.errors,
      totalMs: s.total_ms,
      maxMs: s.max_ms,
    })),
    byCategory: mapDict(a.by_category, (n) => n, 16),
    byModel,
  };
}

function task(t: TaskMetrics): SessionV1['tasks'][number] {
  return {
    taskKey: t.task_key,
    taskId: t.task_id,
    description: t.description === '' ? null : t.description.slice(0, 1000),
    level: t.level,
    subagentType: null,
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

function totals(m: SessionMetrics): SessionV1['totals'] {
  const t = m.totals;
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

const userActions = (u: Readonly<Record<string, Readonly<Record<string, number>>>>) =>
  mapDict(u, (byOutcome) => mapDict(byOutcome, (n) => n, 32), 64);

function freshness(m: SessionMetrics, nowMs: number): SessionV1['freshness'] {
  return { metricsVersion: 1, computedMs: nowMs, throughSeq: m.events, stale: false };
}

function sessionShape(session: SessionRecord, m: SessionMetrics, nowMs: number): SessionV1 {
  const models = tokensByAgentAndModel(session.timeline);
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
    // The core's default reference instant is the last event of the session.
    asOf: m.to,
    events: m.events,
    eventsByKind: mapDict(m.events_by_kind, (n) => n, 64),
    eventsBySource: mapDict(m.events_by_source, (n) => n, 16),
    agents: mapDict(m.agents, (a) => agent(a, models.get(a.agent_key))),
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
    totals: totals(m),
    byModel: mapDict(m.totals.tokens_by_model, tokens),
    bottlenecks: {
      slowestAgents: rankedList(b.slowest_agents),
      slowestTasks: rankedList(b.slowest_tasks),
      mostCorrected: rankedList(b.most_corrected),
      mostErrors: rankedList(b.most_errors),
      mostWaiting: rankedList(b.most_waiting),
      largestGaps: rankedList(b.largest_gaps),
      slowestTools: rankedList(b.slowest_tools),
    },
    freshness: freshness(m, nowMs),
  };
}

/** A session without any event (the `emptySession` scenario): every figure unavailable or zero, nothing invented. */
function emptySession(session: SessionRecord, nowMs: number): SessionV1 {
  const at = session.startedAt;
  return {
    version: 1,
    scope: 'session',
    sessionId: session.id,
    projectDir: null,
    from: at,
    to: at,
    durationMs: 0,
    active: session.status !== 'ended' && session.status !== 'stopped',
    asOf: at,
    events: 0,
    eventsByKind: {},
    eventsBySource: {},
    agents: {},
    tasks: [],
    waves: [],
    corrections: [],
    reverifications: [],
    internalAgents: [],
    unfinishedToolCalls: 0,
    userActions: {},
    messagesDeliveredRatio: null,
    totals: {
      agents: 0,
      teamAgents: 0,
      visitors: 0,
      toolCalls: 0,
      toolErrors: 0,
      tokens: null,
      tokensCoverage: null,
      userWaitMs: 0,
    },
    byModel: {},
    bottlenecks: {
      slowestAgents: [],
      slowestTasks: [],
      mostCorrected: [],
      mostErrors: [],
      mostWaiting: [],
      largestGaps: [],
      slowestTools: [],
    },
    freshness: { metricsVersion: 1, computedMs: nowMs, throughSeq: 0, stale: false },
  };
}

/** Session scope of `getMetricsV1`. */
export function sessionScopeV1(session: SessionRecord, nowMs: number): SessionV1 {
  const m = sessionMetrics(session);
  return m === null ? emptySession(session, nowMs) : sessionShape(session, m, nowMs);
}

/** Agent scope of `getMetricsV1`; `undefined` = the session has no such agent. */
export function agentScopeV1(
  session: SessionRecord,
  agentId: string | null,
): AgentScopeV1 | undefined {
  const m = sessionMetrics(session);
  const a = m === null ? undefined : m.agents[agentId ?? 'main'];
  if (a === undefined) return undefined;
  const models = tokensByAgentAndModel(session.timeline).get(a.agent_key);
  return { ...agent(a, models), version: 1, scope: 'agent', sessionId: session.id };
}

// ------------------------------------------------------------------------------------------------ project

interface Part {
  readonly session: SessionRecord;
  readonly metrics: SessionMetrics;
  readonly v1: SessionV1;
}

function mainLabel(a: AgentV1): string {
  return a.role === 'techlead' ? 'techlead' : 'main';
}

/** Project scope of `getMetricsV1`: the formulas of packages/db over the sessions of the project that have events. */
export function projectScopeV1(
  projectId: string,
  sessions: readonly SessionRecord[],
  nowMs: number,
): ProjectV1 {
  const parts: Part[] = sessions.flatMap((session) => {
    const metrics = sessionMetrics(session);
    return metrics === null
      ? []
      : [{ session, metrics, v1: sessionShape(session, metrics, nowMs) }];
  });

  let firstTs: string | null = null;
  let lastTs: string | null = null;
  let workMs = 0;
  let nAgents = 0;
  let nTeam = 0;
  let nVisitors = 0;
  let toolCalls = 0;
  let toolErrors = 0;
  let withTokens = 0;
  let userWait = 0;
  let sumOfTokens: TokensV1 | null = null;
  const actions = new Map<string, Map<string, number>>();
  const byModel = new Map<string, TokensV1>();
  const closedByType = new Map<string, number[]>();
  const typesSeen = new Set<string>();
  const areas = new Map<string, ProjectV1['byArea'][string]>();
  const correctionByType = new Map<string, { files: Set<string>; edits: number; tasks: number }>();
  const allCorrectionFiles = new Set<string>();
  let correctionTasks = 0;
  let waveCount = 0;
  let closedWaveTotal = 0;
  let closedWaves = 0;
  const mostCorrected: RankedV1[] = [];
  const mostErrors: RankedV1[] = [];
  const mostWaiting: RankedV1[] = [];
  const sessionsList: ProjectV1['sessionsList'] = [];

  const bump = (type: string) => {
    let entry = correctionByType.get(type);
    if (entry === undefined) {
      entry = { files: new Set(), edits: 0, tasks: 0 };
      correctionByType.set(type, entry);
    }
    return entry;
  };

  for (const { session, v1 } of parts) {
    if (firstTs === null || v1.from < firstTs) firstTs = v1.from;
    if (lastTs === null || v1.to > lastTs) lastTs = v1.to;
    workMs += v1.durationMs;
    const t = v1.totals;
    nAgents += t.agents;
    nTeam += t.teamAgents;
    nVisitors += t.visitors;
    toolCalls += t.toolCalls;
    toolErrors += t.toolErrors;
    userWait += t.userWaitMs;
    sumOfTokens = addTokens(sumOfTokens, t.tokens);
    const agents = Object.values(v1.agents);
    const withTokensHere = agents.filter((a) => a.tokens !== null).length;
    withTokens += withTokensHere;
    for (const [action, outcomes] of Object.entries(v1.userActions)) {
      const inner = actions.get(action) ?? new Map<string, number>();
      for (const [outcome, n] of Object.entries(outcomes))
        inner.set(outcome, (inner.get(outcome) ?? 0) + n);
      actions.set(action, inner);
    }
    for (const [model, value] of Object.entries(v1.byModel))
      byModel.set(model, addTokens(byModel.get(model) ?? null, value) ?? value);

    for (const a of agents) {
      // M-15d: team agents with a type (not the main thread, not visitors); open runs count as seen, without a duration
      // (their `durationMs` is the partial `asOf - start` since v1.1, P-8: the roll-ups use closed runs only).
      if (
        a.agentId !== null &&
        a.role !== 'visitor' &&
        a.agentType !== null &&
        a.agentType !== ''
      ) {
        typesSeen.add(a.agentType);
        if (!a.open && a.durationMs !== null) {
          const list = closedByType.get(a.agentType) ?? [];
          list.push(a.durationMs);
          closedByType.set(a.agentType, list);
        }
      }
      if (a.area !== null) {
        const area = areas.get(a.area) ?? {
          agents: 0,
          tokens: null,
          toolCalls: 0,
          toolErrors: 0,
          durationMs: 0,
        };
        areas.set(a.area, {
          agents: area.agents + 1,
          tokens: addTokens(area.tokens, a.tokens),
          toolCalls: area.toolCalls + a.toolCalls,
          toolErrors: area.toolErrors + a.toolErrors,
          durationMs: area.durationMs + (a.open ? 0 : (a.durationMs ?? 0)),
        });
      }
      if (a.agentType !== null && a.agentType !== '' && a.correctionEdits > 0)
        bump(a.agentType).edits += a.correctionEdits;
      const key = `${session.id}/${a.agentKey}`;
      const label = a.agentId === null ? mainLabel(a) : (a.agentType ?? a.agentId);
      const detail = { sessionId: session.id, agent: a.agentKey, agentType: a.agentType };
      if (a.correctionFiles > 0)
        mostCorrected.push({ key, label, value: a.correctionFiles, detail });
      if (a.toolErrors > 0) {
        mostErrors.push({
          key,
          label,
          value: a.toolErrors,
          detail: {
            ...detail,
            errorRate: ratio(a.toolErrors, a.toolCalls),
            toolCalls: a.toolCalls,
          },
        });
      }
      if (a.userWaitMs + a.pausedMs > 0)
        mostWaiting.push({ key, label, value: a.userWaitMs + a.pausedMs, detail });
    }
    for (const c of v1.corrections) {
      for (const file of c.files) {
        const path = normalizePath(file);
        allCorrectionFiles.add(path);
        if (c.agentType !== null && c.agentType !== '') bump(c.agentType).files.add(path);
      }
    }
    for (const tk of v1.tasks) {
      const executor = tk.executor === null ? undefined : v1.agents[tk.executor];
      if (executor === undefined || executor.correctionFiles === 0) continue;
      correctionTasks += 1;
      if (executor.agentType !== null && executor.agentType !== '')
        bump(executor.agentType).tasks += 1;
    }
    waveCount += v1.waves.length;
    for (const w of v1.waves) {
      if (w.durationMs === null) continue;
      closedWaves += 1;
      closedWaveTotal += w.durationMs;
    }
    sessionsList.push({
      sessionId: v1.sessionId,
      from: v1.from,
      to: v1.to,
      durationMs: v1.durationMs,
      active: v1.active,
      events: v1.events,
      agents: t.agents,
      toolCalls: t.toolCalls,
      toolErrors: t.toolErrors,
      tokens: t.tokens,
      tokensCoverage: ratio(withTokensHere, t.agents),
      userWaitMs: t.userWaitMs,
      waves: v1.waves.length,
      stale: false,
    });
  }

  let grandTotal = 0;
  for (const list of closedByType.values()) grandTotal += list.reduce((s, d) => s + d, 0);
  const byAgentType: ProjectV1['byAgentType'] = {};
  for (const type of [...typesSeen].sort(compare)) {
    if (!isKey(type)) continue;
    const list = [...(closedByType.get(type) ?? [])].sort((a, b) => a - b);
    const total = list.reduce((s, d) => s + d, 0);
    byAgentType[type] = {
      runs: list.length,
      totalMs: total,
      avgMs: list.length === 0 ? null : Math.round(total / list.length),
      p50Ms: percentile(list, 50),
      p95Ms: percentile(list, 95),
      share: ratio(total, grandTotal),
    };
  }

  const byArea: ProjectV1['byArea'] = {};
  for (const name of [...areas.keys()].sort(compare)) {
    const value = areas.get(name);
    if (value !== undefined && isKey(name)) byArea[name] = value;
  }

  const userActionCounts: ProjectV1['userActions'] = {};
  for (const action of [...actions.keys()].sort(compare)) {
    const inner = actions.get(action) ?? new Map<string, number>();
    const row: Record<string, number> = {};
    for (const outcome of [...inner.keys()].sort(compare)) row[outcome] = inner.get(outcome) ?? 0;
    userActionCounts[action] = row;
  }
  const messages = userActionCounts.message;
  const delivered =
    messages === undefined ? null : ratio(messages.delivered ?? 0, messages.queued ?? 0);

  const correctionsByType: ProjectV1['corrections']['byAgentType'] = {};
  for (const type of [...correctionByType.keys()].sort(compare)) {
    const value = correctionByType.get(type);
    if (value === undefined || !isKey(type)) continue;
    correctionsByType[type] = {
      correctionFiles: value.files.size,
      correctionEdits: value.edits,
      correctionTasks: value.tasks,
    };
  }

  const models: ProjectV1['byModel'] = {};
  for (const name of [...byModel.keys()].sort(compare)) {
    const value = byModel.get(name);
    if (value !== undefined && isKey(name)) models[name] = value;
  }

  sessionsList.sort((a, b) => compare(b.to, a.to) || compare(a.sessionId, b.sessionId));

  return {
    version: 1,
    scope: 'project',
    projectId,
    sessions: parts.length,
    sessionsWithoutMetrics: sessions.length - parts.length,
    staleSessions: 0,
    firstTs,
    lastTs,
    workMs,
    totals: {
      agents: nAgents,
      teamAgents: nTeam,
      visitors: nVisitors,
      toolCalls,
      toolErrors,
      tokens: sumOfTokens,
      tokensCoverage: ratio(withTokens, nAgents),
      userWaitMs: userWait,
    },
    waves: {
      count: waveCount,
      avgDurationMs: closedWaves === 0 ? null : Math.round(closedWaveTotal / closedWaves),
    },
    byAgentType,
    byArea,
    byModel: models,
    corrections: {
      correctionTasks,
      correctionFiles: allCorrectionFiles.size,
      byAgentType: correctionsByType,
    },
    userActions: userActionCounts,
    messagesDeliveredRatio: delivered,
    bottlenecks: {
      mostCorrected: rank(mostCorrected),
      mostErrors: rank(mostErrors),
      mostWaiting: rank(mostWaiting),
    },
    sessionsList: cap(sessionsList),
  };
}
