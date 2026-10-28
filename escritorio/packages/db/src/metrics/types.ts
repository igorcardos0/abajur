import type { EventKind, EventSource } from '@escritorio/contracts';

/*
 * Result shapes of the metrics (docs/dados/metricas.md §5). Field names are snake_case, like the `expected.json`
 * fixtures; the main process converts them to camelCase at the IPC boundary.
 *
 * TODO(contrato): pedido P-1 (docs/techlead/pedidos/O1-DA-01.md) was accepted by the techlead; the lead-backend will
 * publish `MetricsV1Schema` in packages/contracts from metricas.md. Until then these local types are the contract
 * between packages/db and the main process. Remove them (import from @escritorio/contracts) when it lands.
 *
 * "Unavailable" is always `null`, never 0 (metricas.md convention 5). Instants are ISO 8601 UTC with milliseconds.
 */

export interface Tokens {
  input: number;
  output: number;
  cache_creation: number;
  cache_read: number;
  total: number;
}

export type AgentRoleMetric = 'techlead' | 'lead' | 'sub' | 'visitor';
export type TaskLevel = 'lead' | 'sub' | 'adhoc';
export type TaskStatus = 'completed' | 'async' | 'error' | 'open';

/** Tool categories of M-07 (fixed list). */
export type ToolCategory =
  | 'leitura'
  | 'escrita'
  | 'comando'
  | 'web'
  | 'delegacao'
  | 'interacao'
  | 'planejamento'
  | 'mcp'
  | 'outras';

export interface ToolStat {
  calls: number;
  errors: number;
  total_ms: number | null;
  max_ms: number | null;
}

export interface AgentMetrics {
  /** "main" or the agent_id. */
  agent_key: string;
  agent_id: string | null;
  agent_type: string | null;
  /** agent_type; "techlead" or "main" on the main thread (agent_id when the type is unknown, see qualidade.md). */
  name: string;
  role: AgentRoleMetric;
  area: string | null;
  /** agent_key of the parent. */
  parent: string | null;
  start: string;
  start_inferred: boolean;
  end: string | null;
  open: boolean;
  /**
   * M-01: `end - start` for a closed agent; the PARTIAL `as_of - start` for an open one (`open: true`, P-8, version 1.1).
   * The stored column holds the closed duration only; the partial one is computed on read from `as_of`.
   */
  duration_ms: number | null;
  /** `as_of - start` for an open agent; null for a closed one. */
  elapsed_ms: number | null;
  tool_calls: number;
  tool_errors: number;
  error_rate: number | null;
  interrupts: number;
  messages: number;
  tokens: Tokens | null;
  tokens_subtree: Tokens | null;
  tool_ms: number | null;
  user_wait_ms: number;
  user_waits: number;
  open_waits: number;
  paused_ms: number;
  stopped_by_user: boolean;
  max_gap_ms: number | null;
  max_gap_start: string | null;
  max_gap_end: string | null;
  /** Comparison form of convention 9 (`normalizePath`: `/`, lowercase), code-unit order. */
  files_written: string[];
  files_read: number;
  correction_files: number;
  correction_edits: number;
  by_tool: Record<string, ToolStat>;
  by_category: Record<ToolCategory, number>;
  /** Extension (not in §5): M-05 `by_model` of this agent. */
  by_model: Record<string, Tokens>;
}

export interface TaskMetrics {
  task_key: string;
  task_id: string | null;
  /** `payload.tool_input.description`, at most 200 characters; null when the call has none (see qualidade.md). */
  description: string | null;
  level: TaskLevel;
  /** Extension (not in §5): `subagent_type` requested (the call's `target`). */
  subagent_type: string | null;
  caller: string;
  executor: string | null;
  executor_type: string | null;
  start: string;
  end: string | null;
  status: TaskStatus;
  duration_ms: number | null;
  executor_duration_ms: number | null;
  wave_number: number | null;
  tool_calls: number;
  tool_errors: number;
  tokens_subtree: Tokens | null;
  correction_files: number;
  correction_edits: number;
}

export interface WaveMetrics {
  index: number;
  id: string;
  leads: string[];
  tasks: number;
  start: string;
  end: string | null;
  duration_ms: number | null;
  work_ms: number | null;
  /** `work_ms / duration_ms`; null when the duration is 0 or null. */
  parallelism: number | null;
  critical_lead: string | null;
  critical_path: string[];
  tokens: Tokens | null;
}

export interface Ranked {
  key: string;
  label: string;
  value: number;
  detail?: Record<string, string | number | null>;
}

export interface SessionBottlenecks {
  slowest_agents: Ranked[];
  slowest_tasks: Ranked[];
  most_corrected: Ranked[];
  most_errors: Ranked[];
  most_waiting: Ranked[];
  largest_gaps: Ranked[];
  slowest_tools: Ranked[];
}

export interface Totals {
  agents: number;
  team_agents: number;
  visitors: number;
  tool_calls: number;
  tool_errors: number;
  tokens: Tokens | null;
  tokens_coverage: number | null;
  user_wait_ms: number;
}

export interface SessionMetrics {
  session_id: string;
  project_dir: string | null;
  from: string;
  to: string;
  duration_ms: number;
  active: boolean;
  /** Reference instant of `elapsed_ms` and of the partial `duration_ms` of open agents (`asOfMs` or the last event). */
  as_of: string;
  events: number;
  events_by_kind: Record<EventKind, number>;
  events_by_source: Record<EventSource, number>;
  /** Key = agent_key, ordered by start then key. */
  agents: Record<string, AgentMetrics>;
  tasks: TaskMetrics[];
  waves: WaveMetrics[];
  corrections: { agent: string; agent_type: string | null; files: string[] }[];
  reverifications: { agent: string; agent_type: string | null; command: string }[];
  /** `end` is null only for an internal agent without `agent_end` (see qualidade.md, Dúvidas). */
  internal_agents: { agent_id: string; end: string | null }[];
  unfinished_tool_calls: number;
  user_actions: Record<string, Record<string, number>>;
  messages_delivered_ratio: number | null;
  totals: Totals;
  /** Extension (not in §5): M-05 `by_model` summed over the agents. */
  by_model: Record<string, Tokens>;
  bottlenecks: SessionBottlenecks;
  /** Freshness of the materialized aggregate that produced this result. */
  freshness: { metrics_version: number; computed_ms: number; through_seq: number; stale: boolean };
}

export interface AgentTypeStat {
  runs: number;
  total_ms: number;
  avg_ms: number | null;
  p50_ms: number | null;
  p95_ms: number | null;
  share: number | null;
}

export interface AreaStat {
  agents: number;
  tokens: Tokens | null;
  tool_calls: number;
  tool_errors: number;
  duration_ms: number;
}

export interface ProjectSessionSummary {
  session_id: string;
  from: string;
  to: string;
  duration_ms: number;
  active: boolean;
  events: number;
  agents: number;
  tool_calls: number;
  tool_errors: number;
  tokens: Tokens | null;
  tokens_coverage: number | null;
  user_wait_ms: number;
  waves: number;
  stale: boolean;
}

export interface ProjectMetrics {
  project_id: string;
  /** Sessions with a computed aggregate (the ones every sum below covers). */
  sessions: number;
  /** Sessions of the project without any aggregate (only with `refresh: 'none'` or a read-only handle). */
  sessions_without_metrics: number;
  /** Sessions whose aggregate is dirty or of an older metrics_version (summed as they are). */
  stale_sessions: number;
  first_ts: string | null;
  last_ts: string | null;
  work_ms: number;
  totals: Totals;
  waves: { count: number; avg_duration_ms: number | null };
  by_agent_type: Record<string, AgentTypeStat>;
  by_area: Record<string, AreaStat>;
  by_model: Record<string, Tokens>;
  corrections: {
    correction_tasks: number;
    correction_files: number;
    by_agent_type: Record<
      string,
      { correction_files: number; correction_edits: number; correction_tasks: number }
    >;
  };
  user_actions: Record<string, Record<string, number>>;
  messages_delivered_ratio: number | null;
  bottlenecks: { most_corrected: Ranked[]; most_errors: Ranked[]; most_waiting: Ranked[] };
  sessions_list: ProjectSessionSummary[];
}

/**
 * Versioned output for the IPC `getMetrics` (pedido P-1).
 * TODO(contrato): replace by `MetricsV1` from @escritorio/contracts (camelCase there) once the backend publishes it.
 */
export type MetricsV1 =
  | ({ version: 1; scope: 'project' } & ProjectMetrics)
  | ({ version: 1; scope: 'session' } & SessionMetrics)
  | ({ version: 1; scope: 'agent'; session_id: string } & AgentMetrics);

export type RefreshMode = 'dirty' | 'none' | 'force';
