import type { EventKind, EventSource } from '@escritorio/contracts';
import type { EscritorioDb } from '../client.ts';
import type {
  AgentMetricsRow,
  AgentModelTokensRow,
  AgentToolStatRow,
  SessionAggregateRow,
  TaskRow,
  WaveRow,
} from '../schema/aggregates.ts';
import {
  DEFAULT_TOP,
  METRICS_VERSION,
  TOOL_CATEGORIES,
  categoryOf,
  cmp,
  deliveredRatio,
  iso,
  isoOrNull,
  makeTokens,
  percentile,
  rank,
  ratio,
  subTokensOf,
  sumTokens,
  tokensOf,
  type RankCandidate,
} from './definitions.ts';
import { groupWaves } from './compute.ts';
import { MetricsError, refreshSessionRef, staleSessionRefs } from './refresh.ts';
import type {
  AgentMetrics,
  AgentTypeStat,
  AreaStat,
  ProjectMetrics,
  ProjectSessionSummary,
  Ranked,
  RefreshMode,
  SessionBottlenecks,
  SessionMetrics,
  TaskMetrics,
  ToolCategory,
  ToolStat,
  Tokens,
  Totals,
  WaveMetrics,
} from './types.ts';

/*
 * Readers of the materialized aggregates (docs/dados/metricas.md §4/§5). No statement here reads `events` or
 * `event_payloads`: the only path to them is the refresh (refresh.ts), triggered by `refresh: 'dirty'` (default)
 * for sessions that are dirty / missing / of an older metrics_version, or by `refresh: 'force'`.
 * A read-only handle never refreshes (it reads what is materialized, flagged `stale`).
 * Statements are prepared per call on purpose (a dozen per read, microseconds each): no hidden cache per handle.
 */

export interface ReadOptions {
  /** `'dirty'` (default): refresh first only what needs it; `'none'`: read as is; `'force'`: always recompute. */
  readonly refresh?: RefreshMode;
  /** Reference instant ("now") for `elapsed_ms` of open agents. Default: the last event of the session. */
  readonly asOfMs?: number;
  /** Size of the rankings (default 10). */
  readonly top?: number;
}

interface SessionHead {
  id: number;
  session_id: string;
  agg_state: string;
  dir: string | null;
}

type AgentBundleRow = AgentMetricsRow & { agent_id: string; agent_type: string | null };

interface SessionBundle {
  readonly head: SessionHead;
  readonly agg: SessionAggregateRow;
  readonly agents: readonly AgentBundleRow[];
  readonly tools: readonly AgentToolStatRow[];
  readonly models: readonly AgentModelTokensRow[];
  readonly files: readonly { agent_ref: number; kind: string; path: string }[];
  readonly tasks: readonly TaskRow[];
  readonly waves: readonly WaveRow[];
}

function sessionHead(db: EscritorioDb, sessionId: string): SessionHead | null {
  const head = db.sqlite
    .prepare(
      `SELECT s.id, s.session_id, s.agg_state, p.dir FROM sessions s JOIN projects p ON p.id = s.project_ref
        WHERE s.session_id = ?`,
    )
    .get(sessionId) as SessionHead | undefined;
  return head ?? null;
}

/** Applies the refresh policy to one session (internal id). */
function ensureSession(db: EscritorioDb, ref: number, mode: RefreshMode, asOfMs?: number): void {
  if (mode === 'none' || db.readOnly) return;
  if (mode === 'force' || staleSessionRefs(db, { sessionRefs: [ref] }).length > 0) {
    refreshSessionRef(db, ref, asOfMs === undefined ? {} : { asOfMs });
  }
}

function loadBundle(db: EscritorioDb, head: SessionHead): SessionBundle | null {
  const sqlite = db.sqlite;
  const agg = sqlite
    .prepare('SELECT * FROM session_aggregates WHERE session_ref = ?')
    .get(head.id) as SessionAggregateRow | undefined;
  if (agg === undefined) return null;
  const agents = sqlite
    .prepare(
      `SELECT m.*, a.agent_id, a.agent_type FROM agent_metrics m JOIN agents a ON a.id = m.agent_ref
        WHERE m.session_ref = ?`,
    )
    .all(head.id) as AgentBundleRow[];
  const tools = sqlite
    .prepare(
      `SELECT t.* FROM agent_metrics m JOIN agent_tool_stats t ON t.agent_ref = m.agent_ref
        WHERE m.session_ref = ?`,
    )
    .all(head.id) as AgentToolStatRow[];
  const models = sqlite
    .prepare(
      `SELECT t.* FROM agent_metrics m JOIN agent_model_tokens t ON t.agent_ref = m.agent_ref
        WHERE m.session_ref = ?`,
    )
    .all(head.id) as AgentModelTokensRow[];
  const files = sqlite
    .prepare(
      `SELECT f.agent_ref, f.kind, f.path FROM agent_metrics m JOIN agent_files f ON f.agent_ref = m.agent_ref
        WHERE m.session_ref = ?`,
    )
    .all(head.id) as { agent_ref: number; kind: string; path: string }[];
  const tasks = sqlite
    .prepare('SELECT * FROM tasks WHERE session_ref = ? ORDER BY start_ms, id')
    .all(head.id) as TaskRow[];
  const waves = sqlite
    .prepare('SELECT * FROM waves WHERE session_ref = ? ORDER BY idx')
    .all(head.id) as WaveRow[];
  return { head, agg, agents, tools, models, files, tasks, waves };
}

function keyOf(row: { agent_id: string }): string {
  return row.agent_id === '' ? 'main' : row.agent_id;
}

function emptyCategories(): Record<ToolCategory, number> {
  const out = {} as Record<ToolCategory, number>;
  for (const c of TOOL_CATEGORIES) out[c] = 0;
  return out;
}

function tokensOfModel(r: AgentModelTokensRow): Tokens {
  return makeTokens(r.tok_input, r.tok_output, r.tok_cache_creation, r.tok_cache_read);
}

function byModelOf(rows: readonly AgentModelTokensRow[]): Record<string, Tokens> {
  const groups = new Map<string, Tokens[]>();
  for (const r of rows) {
    const list = groups.get(r.model) ?? [];
    list.push(tokensOfModel(r));
    groups.set(r.model, list);
  }
  const out: Record<string, Tokens> = {};
  for (const model of [...groups.keys()].sort(cmp)) {
    const sum = sumTokens(groups.get(model) ?? []);
    if (sum !== null) out[model] = sum;
  }
  return out;
}

interface Built {
  readonly metrics: SessionMetrics;
  /** agents.id -> AgentMetrics (internal agents excluded). */
  readonly byRef: ReadonlyMap<number, AgentMetrics>;
}

function buildSession(bundle: SessionBundle, options: ReadOptions, stale: boolean): Built {
  const { head, agg } = bundle;
  const top = options.top ?? DEFAULT_TOP;
  const asOf = options.asOfMs ?? agg.to_ms;
  const keyByRef = new Map(bundle.agents.map((a) => [a.agent_ref, keyOf(a)]));
  const keyOfRef = (ref: number | null): string | null =>
    ref === null ? null : (keyByRef.get(ref) ?? null);

  const toolsByAgent = new Map<number, AgentToolStatRow[]>();
  for (const t of bundle.tools) {
    const list = toolsByAgent.get(t.agent_ref) ?? [];
    list.push(t);
    toolsByAgent.set(t.agent_ref, list);
  }
  const modelsByAgent = new Map<number, AgentModelTokensRow[]>();
  for (const m of bundle.models) {
    const list = modelsByAgent.get(m.agent_ref) ?? [];
    list.push(m);
    modelsByAgent.set(m.agent_ref, list);
  }
  const filesByAgent = new Map<number, { written: string[]; correction: string[] }>();
  for (const f of bundle.files) {
    const entry = filesByAgent.get(f.agent_ref) ?? { written: [], correction: [] };
    (f.kind === 'correction' ? entry.correction : entry.written).push(f.path);
    filesByAgent.set(f.agent_ref, entry);
  }

  const visible = bundle.agents
    .filter((a) => a.internal === 0)
    .sort((a, b) => a.start_ms - b.start_ms || cmp(keyOf(a), keyOf(b)));
  const agents: Record<string, AgentMetrics> = {};
  const byRef = new Map<number, AgentMetrics>();
  for (const a of visible) {
    const key = keyOf(a);
    const isMain = a.agent_id === '';
    const tools = (toolsByAgent.get(a.agent_ref) ?? []).sort((x, y) => cmp(x.tool, y.tool));
    const byTool: Record<string, ToolStat> = {};
    const byCategory = emptyCategories();
    for (const t of tools) {
      byTool[t.tool] = { calls: t.calls, errors: t.errors, total_ms: t.total_ms, max_ms: t.max_ms };
      byCategory[categoryOf(t.tool)] += t.calls;
    }
    const files = filesByAgent.get(a.agent_ref);
    const open = a.open === 1;
    const metrics: AgentMetrics = {
      agent_key: key,
      agent_id: isMain ? null : a.agent_id,
      agent_type: isMain ? null : a.agent_type,
      name: isMain ? (a.role === 'techlead' ? 'techlead' : 'main') : (a.agent_type ?? a.agent_id),
      role: a.role,
      area: a.area,
      parent: keyOfRef(a.parent_ref),
      start: iso(a.start_ms),
      start_inferred: a.start_inferred === 1,
      end: isoOrNull(a.end_ms),
      open,
      // M-01 (version 1.1, P-8): the stored `agent_metrics.duration_ms` is the CLOSED duration only (null while the
      // agent is open: the partial one depends on `as_of`, which is a read-time input). An open agent gets the
      // partial `as_of - start` here, clamped at 0 like `span` in packages/core; `open` marks it.
      duration_ms: open ? Math.max(0, asOf - a.start_ms) : a.duration_ms,
      elapsed_ms: open ? Math.max(0, asOf - a.start_ms) : null,
      tool_calls: a.tool_calls,
      tool_errors: a.tool_errors,
      error_rate: ratio(a.tool_errors, a.tool_calls),
      interrupts: a.interrupts,
      messages: a.messages,
      tokens: tokensOf(a),
      tokens_subtree: subTokensOf(a),
      tool_ms: a.tool_ms,
      user_wait_ms: a.user_wait_ms,
      user_waits: a.user_waits,
      open_waits: a.open_waits,
      paused_ms: a.paused_ms,
      stopped_by_user: a.stopped_by_user === 1,
      max_gap_ms: a.max_gap_ms,
      max_gap_start: isoOrNull(a.max_gap_start_ms),
      max_gap_end: isoOrNull(a.max_gap_end_ms),
      files_written: [...(files?.written ?? [])].sort(cmp),
      files_read: a.files_read,
      correction_files: a.correction_files,
      correction_edits: a.correction_edits,
      by_tool: byTool,
      by_category: byCategory,
      by_model: byModelOf(modelsByAgent.get(a.agent_ref) ?? []),
    };
    agents[key] = metrics;
    byRef.set(a.agent_ref, metrics);
  }

  const tasks: TaskMetrics[] = bundle.tasks.map((t) => {
    const executor = t.executor_agent_ref === null ? undefined : byRef.get(t.executor_agent_ref);
    const executorRow =
      t.executor_agent_ref === null
        ? undefined
        : bundle.agents.find((a) => a.agent_ref === t.executor_agent_ref);
    return {
      task_key: t.tool_use_id,
      task_id: t.task_id,
      description: t.description,
      level: t.level,
      subagent_type: t.subagent_type,
      caller: keyOfRef(t.caller_agent_ref) ?? 'main',
      executor: keyOfRef(t.executor_agent_ref),
      executor_type: executorRow?.agent_type ?? null,
      start: iso(t.start_ms),
      end: isoOrNull(t.end_ms),
      status: t.status,
      duration_ms: t.end_ms === null ? null : t.end_ms - t.start_ms,
      executor_duration_ms: executor?.duration_ms ?? null,
      wave_number: t.wave_number,
      tool_calls: executor?.tool_calls ?? 0,
      tool_errors: executor?.tool_errors ?? 0,
      tokens_subtree: executor?.tokens_subtree ?? null,
      correction_files: executor?.correction_files ?? 0,
      correction_edits: executor?.correction_edits ?? 0,
    };
  });

  // Wave tokens (§4: sum of tokens_subtree of the executors). The wave membership is not stored: it is the same
  // component algorithm of the refresh (groupWaves) over the stored lead tasks of the main thread.
  const mainRef = bundle.agents.find((a) => a.agent_id === '')?.agent_ref;
  const waveGroups = groupWaves(
    bundle.tasks.filter((t) => t.caller_agent_ref === mainRef && t.level === 'lead'),
    (t) => t,
  );
  const waveTokens = (index: number): Tokens | null => {
    const executors = new Set(
      (waveGroups[index - 1] ?? [])
        .map((t) => t.executor_agent_ref)
        .filter((r): r is number => r !== null),
    );
    return sumTokens([...executors].map((r) => byRef.get(r)?.tokens_subtree ?? null));
  };
  const waves: WaveMetrics[] = bundle.waves.map((w) => ({
    index: w.idx,
    id: w.wave_id,
    leads: JSON.parse(w.leads_json) as string[],
    tasks: w.tasks,
    start: iso(w.start_ms),
    end: isoOrNull(w.end_ms),
    duration_ms: w.duration_ms,
    work_ms: w.work_ms,
    parallelism:
      w.work_ms === null || w.duration_ms === null ? null : ratio(w.work_ms, w.duration_ms),
    critical_lead: keyOfRef(w.critical_lead_ref),
    critical_path: JSON.parse(w.critical_path_json) as string[],
    tokens: waveTokens(w.idx),
  }));

  const corrections = Object.values(agents)
    .filter((a) => a.correction_files > 0)
    .map((a) => {
      const ref = [...byRef.entries()].find(([, m]) => m === a)?.[0];
      const paths = ref === undefined ? [] : (filesByAgent.get(ref)?.correction ?? []);
      return { agent: a.agent_key, agent_type: a.agent_type, files: [...paths].sort(cmp) };
    })
    .sort((x, y) => cmp(x.agent, y.agent));

  const userActions = JSON.parse(agg.user_actions_json) as Record<string, Record<string, number>>;
  const tokens = tokensOf(agg);
  const totals: Totals = {
    agents: agg.n_agents,
    team_agents: agg.n_team_agents,
    visitors: agg.n_visitors,
    tool_calls: agg.tool_calls,
    tool_errors: agg.tool_errors,
    tokens,
    tokens_coverage: ratio(agg.agents_with_tokens, agg.n_agents),
    user_wait_ms: agg.user_wait_ms,
  };

  const asyncVisitorExecutors = new Set(
    bundle.tasks
      .filter((t) => t.status === 'async' && t.executor_agent_ref !== null)
      .map((t) => t.executor_agent_ref)
      .filter((ref): ref is number => ref !== null && byRef.get(ref)?.role === 'visitor'),
  );
  const list = [...byRef.entries()];
  const bottlenecks: SessionBottlenecks = {
    slowest_agents: rank(
      list
        .filter(
          ([ref, a]) =>
            // M-15a: closed agents only (an open agent's `duration_ms` is partial, see buildSession above).
            a.agent_key !== 'main' &&
            !a.open &&
            a.duration_ms !== null &&
            !asyncVisitorExecutors.has(ref),
        )
        .map(([, a]) => agentCandidate(a, a.duration_ms ?? 0)),
      top,
    ),
    slowest_tasks: rank(
      tasks
        .filter((t) => t.duration_ms !== null)
        .map((t) => ({
          key: t.task_key,
          label: t.task_id ?? t.description ?? t.subagent_type ?? t.task_key,
          value: t.duration_ms ?? 0,
          detail: {
            task_id: t.task_id,
            level: t.level,
            executor: t.executor,
            executor_type: t.executor_type,
            status: t.status,
          },
        })),
      top,
    ),
    most_corrected: rank(
      list
        .filter(([, a]) => a.correction_files > 0)
        .map(([, a]) => ({
          ...agentCandidate(a, a.correction_files),
          detail: { agent_type: a.agent_type, correction_edits: a.correction_edits },
        })),
      top,
    ),
    most_errors: rank(
      list
        .filter(([, a]) => a.tool_errors > 0)
        .map(([, a]) => ({
          ...agentCandidate(a, a.tool_errors),
          tie: a.error_rate,
          detail: { agent_type: a.agent_type, error_rate: a.error_rate, tool_calls: a.tool_calls },
        })),
      top,
    ),
    most_waiting: rank(
      list
        .filter(([, a]) => a.user_wait_ms + a.paused_ms > 0)
        .map(([, a]) => ({
          ...agentCandidate(a, a.user_wait_ms + a.paused_ms),
          detail: {
            agent_type: a.agent_type,
            user_wait_ms: a.user_wait_ms,
            paused_ms: a.paused_ms,
          },
        })),
      top,
    ),
    largest_gaps: rank(
      list
        .filter(([, a]) => a.max_gap_ms !== null)
        .map(([, a]) => ({
          ...agentCandidate(a, a.max_gap_ms ?? 0),
          detail: { agent_type: a.agent_type, start: a.max_gap_start, end: a.max_gap_end },
        })),
      top,
    ),
    slowest_tools: (JSON.parse(agg.slowest_tools_json) as Ranked[]).slice(0, Math.max(0, top)),
  };

  const metrics: SessionMetrics = {
    session_id: head.session_id,
    project_dir: head.dir,
    from: iso(agg.from_ms),
    to: iso(agg.to_ms),
    duration_ms: agg.duration_ms,
    active: agg.active === 1,
    as_of: iso(asOf),
    events: agg.events,
    events_by_kind: JSON.parse(agg.kinds_json) as Record<EventKind, number>,
    events_by_source: JSON.parse(agg.sources_json) as Record<EventSource, number>,
    agents,
    tasks,
    waves,
    corrections,
    reverifications: JSON.parse(agg.reverifications_json) as SessionMetrics['reverifications'],
    internal_agents: JSON.parse(agg.internal_agents_json) as SessionMetrics['internal_agents'],
    unfinished_tool_calls: agg.unfinished_tool_calls,
    user_actions: userActions,
    messages_delivered_ratio: deliveredRatio(userActions),
    totals,
    by_model: byModelOf(bundle.models.filter((m) => byRef.has(m.agent_ref))),
    bottlenecks,
    freshness: {
      metrics_version: agg.metrics_version,
      computed_ms: agg.computed_ms,
      through_seq: agg.through_seq,
      stale,
    },
  };
  return { metrics, byRef };
}

function agentCandidate(a: AgentMetrics, value: number): RankCandidate {
  return {
    key: a.agent_key,
    label: a.name,
    value,
    detail: { agent_type: a.agent_type, role: a.role },
  };
}

function isStale(head: SessionHead, agg: SessionAggregateRow): boolean {
  return head.agg_state !== 'fresh' || agg.metrics_version !== METRICS_VERSION;
}

function readSession(db: EscritorioDb, sessionId: string, options: ReadOptions): Built | null {
  let head = sessionHead(db, sessionId);
  if (head === null) return null;
  ensureSession(db, head.id, options.refresh ?? 'dirty', options.asOfMs);
  head = sessionHead(db, sessionId);
  if (head === null) return null;
  const bundle = loadBundle(db, head);
  if (bundle === null) {
    throw new MetricsError('NOT_COMPUTED', 'the session has no materialized metrics yet');
  }
  return buildSession(bundle, options, isStale(head, bundle.agg));
}

/**
 * Metrics of one session (metricas.md §5 `SessionMetrics`). `null` for an unknown session. Throws `NOT_COMPUTED` when
 * nothing is materialized and the call may not refresh (`refresh: 'none'` or a read-only handle).
 */
export function getSessionMetrics(
  db: EscritorioDb,
  sessionId: string,
  options: ReadOptions = {},
): SessionMetrics | null {
  return readSession(db, sessionId, options)?.metrics ?? null;
}

/** Metrics of one agent of a session (`agentId` null = main thread). `null` when unknown or internal. */
export function getAgentMetrics(
  db: EscritorioDb,
  sessionId: string,
  agentId: string | null,
  options: ReadOptions = {},
): AgentMetrics | null {
  const built = readSession(db, sessionId, options);
  if (built === null) return null;
  return built.metrics.agents[agentId ?? 'main'] ?? null;
}

/** Tasks (delegations) of a session, in start order. */
export function listTasks(
  db: EscritorioDb,
  sessionId: string,
  options: ReadOptions = {},
): TaskMetrics[] {
  return readSession(db, sessionId, options)?.metrics.tasks ?? [];
}

/** Waves of a session, by index. */
export function listWaves(
  db: EscritorioDb,
  sessionId: string,
  options: ReadOptions = {},
): WaveMetrics[] {
  return readSession(db, sessionId, options)?.metrics.waves ?? [];
}

export type BottleneckScope = { readonly sessionId: string } | { readonly projectId: string };

/** Rankings of M-15 for a session (a/b/c/e/f/g/h/i) or a project (e/f/g). */
export function getBottlenecks(
  db: EscritorioDb,
  scope: BottleneckScope,
  options: ReadOptions = {},
): SessionBottlenecks | ProjectMetrics['bottlenecks'] | null {
  if ('sessionId' in scope)
    return getSessionMetrics(db, scope.sessionId, options)?.bottlenecks ?? null;
  return getProjectMetrics(db, scope.projectId, options)?.bottlenecks ?? null;
}

// ------------------------------------------------------------------------------------------------ project

interface ProjectSessionRow extends Partial<SessionAggregateRow> {
  id: number;
  session_id: string;
  agg_state: string;
  has_agg: number;
}

type ProjectAgentRow = Pick<
  AgentMetricsRow,
  | 'agent_ref'
  | 'role'
  | 'area'
  | 'duration_ms'
  | 'tool_calls'
  | 'tool_errors'
  | 'tok_input'
  | 'tok_output'
  | 'tok_cache_creation'
  | 'tok_cache_read'
  | 'user_wait_ms'
  | 'paused_ms'
  | 'correction_files'
  | 'correction_edits'
> & {
  agent_id: string;
  agent_type: string | null;
  session_id: string;
};

/** Statements of the project read, exported for the EXPLAIN QUERY PLAN evidence (none touches events). */
export const PROJECT_SQL = {
  project: 'SELECT id, project_id FROM projects WHERE project_id = ?',
  // Only the columns the roll-up uses (the display JSON of the session is not read here).
  sessions: `SELECT s.id, s.session_id, s.agg_state, (a.session_ref IS NOT NULL) AS has_agg, a.metrics_version,
      a.from_ms, a.to_ms, a.duration_ms, a.active, a.events, a.user_actions_json, a.n_agents, a.n_team_agents,
      a.n_visitors, a.tool_calls, a.tool_errors, a.tok_input, a.tok_output, a.tok_cache_creation, a.tok_cache_read,
      a.agents_with_tokens, a.user_wait_ms
    FROM sessions s LEFT JOIN session_aggregates a ON a.session_ref = s.id
    WHERE s.project_ref = ?`,
  agents: `SELECT m.agent_ref, m.role, m.area, m.duration_ms, m.tool_calls, m.tool_errors, m.tok_input, m.tok_output,
      m.tok_cache_creation, m.tok_cache_read, m.user_wait_ms, m.paused_ms, m.correction_files, m.correction_edits,
      ag.agent_id, ag.agent_type, s.session_id
    FROM sessions s JOIN agent_metrics m ON m.session_ref = s.id JOIN agents ag ON ag.id = m.agent_ref
    WHERE s.project_ref = ? AND m.internal = 0`,
  tasks: `SELECT t.session_ref, t.level, t.executor_agent_ref
    FROM sessions s JOIN tasks t ON t.session_ref = s.id
    WHERE s.project_ref = ?`,
  waves: `SELECT w.session_ref, w.duration_ms
    FROM sessions s JOIN waves w ON w.session_ref = s.id
    WHERE s.project_ref = ?`,
  corrections: `SELECT DISTINCT ag.agent_type, f.path
    FROM sessions s JOIN agent_metrics m ON m.session_ref = s.id JOIN agents ag ON ag.id = m.agent_ref
      JOIN agent_files f ON f.agent_ref = m.agent_ref AND f.kind = 'correction'
    WHERE s.project_ref = ? AND m.internal = 0 AND m.correction_files > 0`,
  models: `SELECT t.model, sum(t.tok_input) AS tok_input, sum(t.tok_output) AS tok_output,
      sum(t.tok_cache_creation) AS tok_cache_creation, sum(t.tok_cache_read) AS tok_cache_read
    FROM sessions s JOIN agent_metrics m ON m.session_ref = s.id JOIN agent_model_tokens t ON t.agent_ref = m.agent_ref
    WHERE s.project_ref = ? AND m.internal = 0 AND m.tok_input IS NOT NULL
    GROUP BY t.model`,
} as const;

/**
 * Metrics of a project (metricas.md §4 `project`, §5 `ProjectMetrics`): only roll-ups of the per-session aggregates
 * (`projects`, `sessions`, `session_aggregates`, `agent_metrics` + `agents` for the type, `agent_files`,
 * `agent_model_tokens`, `tasks`, `waves`). Never reads `events`: its cost depends on the number of sessions and
 * agents, not of events (RNF-07). With `refresh: 'dirty'` the dirty sessions are recomputed first (that part reads
 * their events and is reported apart in the bench). `null` for an unknown project.
 */
export function getProjectMetrics(
  db: EscritorioDb,
  projectId: string,
  options: ReadOptions = {},
): ProjectMetrics | null {
  const sqlite = db.sqlite;
  const project = sqlite.prepare(PROJECT_SQL.project).get(projectId) as
    { id: number; project_id: string } | undefined;
  if (project === undefined) return null;
  const mode = options.refresh ?? 'dirty';
  if (!db.readOnly && mode !== 'none') {
    const refs =
      mode === 'force'
        ? (sqlite
            .prepare('SELECT id FROM sessions WHERE project_ref = ? ORDER BY id')
            .pluck()
            .all(project.id) as number[])
        : staleSessionRefs(db, { projectRef: project.id });
    for (const ref of refs)
      refreshSessionRef(db, ref, options.asOfMs === undefined ? {} : { asOfMs: options.asOfMs });
  }
  const top = options.top ?? DEFAULT_TOP;

  const sessionRows = sqlite.prepare(PROJECT_SQL.sessions).all(project.id) as ProjectSessionRow[];
  const computed = sessionRows.filter((s) => s.has_agg === 1);
  const agentRows = sqlite.prepare(PROJECT_SQL.agents).all(project.id) as ProjectAgentRow[];
  const taskRows = sqlite.prepare(PROJECT_SQL.tasks).all(project.id) as {
    session_ref: number;
    level: string;
    executor_agent_ref: number | null;
  }[];
  const waveRows = sqlite.prepare(PROJECT_SQL.waves).all(project.id) as {
    session_ref: number;
    duration_ms: number | null;
  }[];
  const correctionRows = sqlite.prepare(PROJECT_SQL.corrections).all(project.id) as {
    agent_type: string | null;
    path: string;
  }[];
  const modelRows = sqlite.prepare(PROJECT_SQL.models).all(project.id) as {
    model: string;
    tok_input: number;
    tok_output: number;
    tok_cache_creation: number;
    tok_cache_read: number;
  }[];

  const wavesBySession = new Map<number, number>();
  for (const w of waveRows)
    wavesBySession.set(w.session_ref, (wavesBySession.get(w.session_ref) ?? 0) + 1);

  // Totals and sessions_list from session_aggregates.
  let fromMin: number | null = null;
  let toMax: number | null = null;
  let workMs = 0;
  let nAgents = 0;
  let nTeam = 0;
  let nVisitors = 0;
  let toolCalls = 0;
  let toolErrors = 0;
  let withTokens = 0;
  let userWait = 0;
  const sessionTokens: (Tokens | null)[] = [];
  const userActions = new Map<string, Map<string, number>>();
  const sessionsList: ProjectSessionSummary[] = [];
  let stale = 0;
  for (const s of computed) {
    const agg = s as SessionAggregateRow & ProjectSessionRow;
    fromMin = fromMin === null ? agg.from_ms : Math.min(fromMin, agg.from_ms);
    toMax = toMax === null ? agg.to_ms : Math.max(toMax, agg.to_ms);
    workMs += agg.duration_ms;
    nAgents += agg.n_agents;
    nTeam += agg.n_team_agents;
    nVisitors += agg.n_visitors;
    toolCalls += agg.tool_calls;
    toolErrors += agg.tool_errors;
    withTokens += agg.agents_with_tokens;
    userWait += agg.user_wait_ms;
    const tokens = tokensOf(agg);
    sessionTokens.push(tokens);
    const counts = JSON.parse(agg.user_actions_json) as Record<string, Record<string, number>>;
    for (const [action, outcomes] of Object.entries(counts)) {
      const inner = userActions.get(action) ?? new Map<string, number>();
      for (const [outcome, n] of Object.entries(outcomes))
        inner.set(outcome, (inner.get(outcome) ?? 0) + n);
      userActions.set(action, inner);
    }
    const isStaleRow = agg.agg_state !== 'fresh' || agg.metrics_version !== METRICS_VERSION;
    if (isStaleRow) stale += 1;
    sessionsList.push({
      session_id: agg.session_id,
      from: iso(agg.from_ms),
      to: iso(agg.to_ms),
      duration_ms: agg.duration_ms,
      active: agg.active === 1,
      events: agg.events,
      agents: agg.n_agents,
      tool_calls: agg.tool_calls,
      tool_errors: agg.tool_errors,
      tokens,
      tokens_coverage: ratio(agg.agents_with_tokens, agg.n_agents),
      user_wait_ms: agg.user_wait_ms,
      waves: wavesBySession.get(agg.id) ?? 0,
      stale: isStaleRow,
    });
  }
  sessionsList.sort((a, b) => cmp(b.to, a.to) || cmp(a.session_id, b.session_id));
  const userActionCounts: Record<string, Record<string, number>> = {};
  for (const action of [...userActions.keys()].sort(cmp)) {
    const inner = userActions.get(action) ?? new Map<string, number>();
    const row: Record<string, number> = {};
    for (const outcome of [...inner.keys()].sort(cmp)) row[outcome] = inner.get(outcome) ?? 0;
    userActionCounts[action] = row;
  }

  // M-15d by agent type: team agents (not the main thread), closed executions. `agent_metrics.duration_ms` is stored
  // for CLOSED agents only (null while open, version 1.1 / P-8), so `a.duration_ms === null` is "open" here and
  // neither this roll-up nor `by_area` below ever sees the partial duration of an open agent.
  const closedByType = new Map<string, number[]>();
  const typeSeen = new Set<string>();
  for (const a of agentRows) {
    if (a.agent_id === '' || a.role === 'visitor' || a.agent_type === null) continue;
    typeSeen.add(a.agent_type);
    if (a.duration_ms === null) continue;
    const list = closedByType.get(a.agent_type) ?? [];
    list.push(a.duration_ms);
    closedByType.set(a.agent_type, list);
  }
  let grandTotal = 0;
  for (const list of closedByType.values()) grandTotal += list.reduce((s, d) => s + d, 0);
  const byAgentType: Record<string, AgentTypeStat> = {};
  for (const type of [...typeSeen].sort(cmp)) {
    const list = closedByType.get(type) ?? [];
    const total = list.reduce((s, d) => s + d, 0);
    byAgentType[type] = {
      runs: list.length,
      total_ms: total,
      avg_ms: list.length === 0 ? null : Math.round(total / list.length),
      p50_ms: percentile(list, 50),
      p95_ms: percentile(list, 95),
      share: ratio(total, grandTotal),
    };
  }

  // by_area.
  const areaGroups = new Map<string, ProjectAgentRow[]>();
  for (const a of agentRows) {
    if (a.area === null) continue;
    const list = areaGroups.get(a.area) ?? [];
    list.push(a);
    areaGroups.set(a.area, list);
  }
  const byArea: Record<string, AreaStat> = {};
  for (const area of [...areaGroups.keys()].sort(cmp)) {
    const list = areaGroups.get(area) ?? [];
    byArea[area] = {
      agents: list.length,
      tokens: sumTokens(list.map((a) => tokensOf(a))),
      tool_calls: list.reduce((s, a) => s + a.tool_calls, 0),
      tool_errors: list.reduce((s, a) => s + a.tool_errors, 0),
      duration_ms: list.reduce((s, a) => s + (a.duration_ms ?? 0), 0),
    };
  }

  // M-13 project corrections.
  const agentByRef = new Map(agentRows.map((a) => [a.agent_ref, a]));
  const correctionByType: ProjectMetrics['corrections']['by_agent_type'] = {};
  const bump = (
    type: string | null,
  ): { correction_files: number; correction_edits: number; correction_tasks: number } => {
    const key = type ?? '';
    correctionByType[key] ??= { correction_files: 0, correction_edits: 0, correction_tasks: 0 };
    return correctionByType[key];
  };
  for (const a of agentRows) {
    if (a.correction_edits > 0) bump(a.agent_type).correction_edits += a.correction_edits;
  }
  for (const c of correctionRows) bump(c.agent_type).correction_files += 1;
  let correctionTasks = 0;
  for (const t of taskRows) {
    if (t.executor_agent_ref === null) continue;
    const executor = agentByRef.get(t.executor_agent_ref);
    if (executor === undefined || executor.correction_files === 0) continue;
    correctionTasks += 1;
    bump(executor.agent_type).correction_tasks += 1;
  }
  const sortedCorrections: ProjectMetrics['corrections']['by_agent_type'] = {};
  for (const key of Object.keys(correctionByType).sort(cmp)) {
    const value = correctionByType[key];
    if (value !== undefined) sortedCorrections[key] = value;
  }
  const distinctPaths = new Set(correctionRows.map((c) => c.path));

  const closedWaves = waveRows.filter((w) => w.duration_ms !== null);
  const waveTotal = closedWaves.reduce((s, w) => s + (w.duration_ms ?? 0), 0);

  const candidate = (a: ProjectAgentRow, value: number, tie?: number | null): RankCandidate => {
    const key = a.agent_id === '' ? 'main' : a.agent_id;
    const c: RankCandidate = {
      key: `${a.session_id}/${key}`,
      label:
        a.agent_id === ''
          ? a.role === 'techlead'
            ? 'techlead'
            : 'main'
          : (a.agent_type ?? a.agent_id),
      value,
      detail: { session_id: a.session_id, agent: key, agent_type: a.agent_type },
    };
    return tie === undefined ? c : { ...c, tie };
  };

  const byModel: Record<string, Tokens> = {};
  for (const m of [...modelRows].sort((a, b) => cmp(a.model, b.model))) {
    byModel[m.model] = makeTokens(
      m.tok_input,
      m.tok_output,
      m.tok_cache_creation,
      m.tok_cache_read,
    );
  }

  return {
    project_id: project.project_id,
    sessions: computed.length,
    sessions_without_metrics: sessionRows.length - computed.length,
    stale_sessions: stale,
    first_ts: isoOrNull(fromMin),
    last_ts: isoOrNull(toMax),
    work_ms: workMs,
    totals: {
      agents: nAgents,
      team_agents: nTeam,
      visitors: nVisitors,
      tool_calls: toolCalls,
      tool_errors: toolErrors,
      tokens: sumTokens(sessionTokens),
      tokens_coverage: ratio(withTokens, nAgents),
      user_wait_ms: userWait,
    },
    waves: {
      count: waveRows.length,
      avg_duration_ms: closedWaves.length === 0 ? null : Math.round(waveTotal / closedWaves.length),
    },
    by_agent_type: byAgentType,
    by_area: byArea,
    by_model: byModel,
    corrections: {
      correction_tasks: correctionTasks,
      correction_files: distinctPaths.size,
      by_agent_type: sortedCorrections,
    },
    user_actions: userActionCounts,
    messages_delivered_ratio: deliveredRatio(userActionCounts),
    bottlenecks: {
      most_corrected: rank(
        agentRows
          .filter((a) => a.correction_files > 0)
          .map((a) => candidate(a, a.correction_files)),
        top,
      ),
      most_errors: rank(
        agentRows
          .filter((a) => a.tool_errors > 0)
          .map((a) => {
            const rate = ratio(a.tool_errors, a.tool_calls);
            const c = candidate(a, a.tool_errors, rate);
            return { ...c, detail: { ...c.detail, error_rate: rate, tool_calls: a.tool_calls } };
          }),
        top,
      ),
      most_waiting: rank(
        agentRows
          .filter((a) => a.user_wait_ms + a.paused_ms > 0)
          .map((a) => candidate(a, a.user_wait_ms + a.paused_ms)),
        top,
      ),
    },
    sessions_list: sessionsList,
  };
}
