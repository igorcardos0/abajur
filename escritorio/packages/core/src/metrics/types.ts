/**
 * Result shapes of the session metrics (docs/dados/metricas.md §5, version 1.1). Names are snake_case, like the
 * `expected.json` of the fixtures and the aggregates of packages/db; the main process converts them to camelCase for
 * the IPC response. "Unavailable" is `null`, never zero and never an estimate (convention 5).
 */
import type { EventKind, EventSource } from '@escritorio/contracts';

export interface TokenTotals {
  input: number;
  output: number;
  cache_creation: number;
  cache_read: number;
  /** input + output + cache_creation + cache_read */
  total: number;
}

export type MetricsRole = 'techlead' | 'lead' | 'sub' | 'visitor';

/** Fixed categories of tool calls (M-07). */
export const METRICS_TOOL_CATEGORIES = [
  'leitura',
  'escrita',
  'comando',
  'web',
  'delegacao',
  'interacao',
  'planejamento',
  'mcp',
  'outras',
] as const;
export type MetricsToolCategory = (typeof METRICS_TOOL_CATEGORIES)[number];

export interface ToolMetrics {
  calls: number;
  errors: number;
  /** null when no event of the tool carries `duration_ms` (e.g. the SDK stream). */
  total_ms: number | null;
  max_ms: number | null;
}

export interface AgentMetrics {
  /** "main" or `agent_id`. */
  agent_key: string;
  agent_id: string | null;
  agent_type: string | null;
  /** `agent_type`; "techlead" or "main" on the main thread. */
  name: string;
  role: MetricsRole;
  area: string | null;
  /** `agent_key` of the parent. */
  parent: string | null;
  start: string;
  start_inferred: boolean;
  end: string | null;
  open: boolean;
  /**
   * M-01: `end - start` for a closed agent; for an open one (`open: true`) the PARTIAL `as_of - start` (P-8, version 1.1):
   * a measured fact up to `as_of`, never an estimate of the end. Rankings and per-type figures use closed agents only.
   */
  duration_ms: number | null;
  /** `as_of - start` for an open agent, null otherwise (equal to the partial `duration_ms`). */
  elapsed_ms: number | null;
  tool_calls: number;
  tool_errors: number;
  error_rate: number | null;
  interrupts: number;
  messages: number;
  tokens: TokenTotals | null;
  tokens_subtree: TokenTotals | null;
  tool_ms: number | null;
  user_wait_ms: number;
  user_waits: number;
  open_waits: number;
  paused_ms: number;
  stopped_by_user: boolean;
  max_gap_ms: number | null;
  max_gap_start: string | null;
  max_gap_end: string | null;
  files_written: string[];
  files_read: number;
  correction_files: number;
  correction_edits: number;
  by_tool: Record<string, ToolMetrics>;
  by_category: Record<string, number>;
}

export type TaskMetricsLevel = 'lead' | 'sub' | 'adhoc';
export type TaskMetricsStatus = 'completed' | 'async' | 'error' | 'open';

export interface TaskMetrics {
  task_key: string;
  task_id: string | null;
  description: string;
  level: TaskMetricsLevel;
  caller: string;
  executor: string | null;
  executor_type: string | null;
  start: string;
  end: string | null;
  status: TaskMetricsStatus;
  duration_ms: number | null;
  executor_duration_ms: number | null;
  wave_number: number | null;
  tool_calls: number;
  tool_errors: number;
  tokens_subtree: TokenTotals | null;
  correction_files: number;
  correction_edits: number;
}

export interface WaveMetrics {
  /** 1, 2, ... in chronological order; the key of the wave. */
  index: number;
  /** "O<n>" of the first task, or "W<index>". */
  id: string;
  /** `agent_type` of the lead tasks, in start order. */
  leads: string[];
  tasks: number;
  start: string;
  end: string | null;
  duration_ms: number | null;
  /** Sum of the task durations; null while any task is open. */
  work_ms: number | null;
  /** `work_ms / duration_ms`; null when the duration is 0 or null. */
  parallelism: number | null;
  /** `agent_type` of the lead of the task with the greatest end. */
  critical_lead: string | null;
  /** `agent_key`s from the critical lead down to the last agent that held the wave. */
  critical_path: string[];
  tokens: TokenTotals | null;
}

export interface RankedItem {
  key: string;
  label: string;
  value: number;
  detail?: Record<string, string | number | null>;
}

export interface SessionMetricsTotals {
  agents: number;
  team_agents: number;
  visitors: number;
  tool_calls: number;
  tool_errors: number;
  tokens: TokenTotals | null;
  /** agents with tokens / agents; 0 when none has tokens; null when the session has no agent. */
  tokens_coverage: number | null;
  user_wait_ms: number;
  /** Extension (M-05 `by_model`): tokens grouped by `usage.model` ("desconhecido" when missing). */
  tokens_by_model: Record<string, TokenTotals>;
}

export interface SessionMetrics {
  session_id: string;
  project_dir: string | null;
  from: string;
  to: string;
  duration_ms: number;
  active: boolean;
  /** Events after the deduplication (convention 1). */
  events: number;
  events_by_kind: Record<EventKind, number>;
  events_by_source: Record<EventSource, number>;
  /** Key = `agent_key`, ordered by start and key. Internal agents (the /compact summarizer) are not here. */
  agents: Record<string, AgentMetrics>;
  tasks: TaskMetrics[];
  waves: WaveMetrics[];
  corrections: { agent: string; agent_type: string | null; files: string[] }[];
  /** Extension (M-13, "per lead"): number of lead tasks per `agent_type`; more than 1 means rework or a new round. */
  lead_runs: Record<string, number>;
  reverifications: { agent: string; agent_type: string | null; command: string }[];
  internal_agents: { agent_id: string; end: string }[];
  unfinished_tool_calls: number;
  user_actions: Record<string, Record<string, number>>;
  messages_delivered_ratio: number | null;
  totals: SessionMetricsTotals;
  bottlenecks: {
    slowest_agents: RankedItem[];
    slowest_tasks: RankedItem[];
    most_corrected: RankedItem[];
    most_errors: RankedItem[];
    most_waiting: RankedItem[];
    largest_gaps: RankedItem[];
    slowest_tools: RankedItem[];
  };
}

export interface MetricsOptions {
  /**
   * Reference instant for "until now" (`elapsed_ms` and the partial `duration_ms` of open agents). Default: `ts` of the last event of the session.
   * The replay passes the playhead here.
   */
  asOf?: string;
  /** Size of every ranking of `bottlenecks`. Default 10. */
  rankingSize?: number;
}
