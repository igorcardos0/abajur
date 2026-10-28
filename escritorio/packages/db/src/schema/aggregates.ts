import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';
import { agents, sessions, type Flag } from './core.ts';

/*
 * Aggregates: materialized output of the metrics refresh (docs/dados/metricas.md). Written by
 * packages/db/src/metrics only; the ingestion marks `sessions.agg_state = 'dirty'` and never touches these tables.
 * Every row of a session is rebuilt wholesale (DELETE + INSERT in one transaction). `*_json` columns are for
 * display only and are never filtered. A token group (`tok_*`) is NULL as a whole when no agent reported tokens.
 * Columns that point to agents without being cascade parents (`parent_ref`, `caller_agent_ref`, ...) have no FK
 * on purpose (see 0001_init/up.sql).
 */

export const AGENT_ROLES_DB = ['techlead', 'lead', 'sub', 'visitor'] as const;
export const TASK_LEVELS = ['lead', 'sub', 'adhoc'] as const;
export const TASK_STATUSES = ['open', 'completed', 'async', 'error'] as const;
export const AGENT_FILE_KINDS = ['written', 'correction'] as const;

export const sessionAggregates = sqliteTable('session_aggregates', {
  session_ref: integer('session_ref')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  metrics_version: integer('metrics_version').notNull(),
  computed_ms: integer('computed_ms').notNull(),
  /** Highest `events.seq` of the session included in this computation. */
  through_seq: integer('through_seq').notNull(),
  from_ms: integer('from_ms').notNull(),
  to_ms: integer('to_ms').notNull(),
  duration_ms: integer('duration_ms').notNull(),
  active: integer('active').$type<Flag>().notNull(),
  events: integer('events').notNull(),
  kinds_json: text('kinds_json').notNull(),
  sources_json: text('sources_json').notNull(),
  unfinished_tool_calls: integer('unfinished_tool_calls').notNull(),
  user_actions_json: text('user_actions_json').notNull(),
  messages_delivered_ratio: real('messages_delivered_ratio'),
  reverifications_json: text('reverifications_json').notNull(),
  internal_agents_json: text('internal_agents_json').notNull(),
  slowest_tools_json: text('slowest_tools_json').notNull(),
  n_agents: integer('n_agents').notNull(),
  n_team_agents: integer('n_team_agents').notNull(),
  n_visitors: integer('n_visitors').notNull(),
  tool_calls: integer('tool_calls').notNull(),
  tool_errors: integer('tool_errors').notNull(),
  tok_input: integer('tok_input'),
  tok_output: integer('tok_output'),
  tok_cache_creation: integer('tok_cache_creation'),
  tok_cache_read: integer('tok_cache_read'),
  agents_with_tokens: integer('agents_with_tokens').notNull(),
  user_wait_ms: integer('user_wait_ms').notNull(),
});

export const agentMetrics = sqliteTable(
  'agent_metrics',
  {
    agent_ref: integer('agent_ref')
      .primaryKey()
      .references(() => agents.id, { onDelete: 'cascade' }),
    session_ref: integer('session_ref')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    role: text('role', { enum: AGENT_ROLES_DB }).notNull(),
    area: text('area'),
    internal: integer('internal').$type<Flag>().notNull(),
    /** `agents.id` of the parent; NULL = main thread or unknown. No FK. */
    parent_ref: integer('parent_ref'),
    start_ms: integer('start_ms').notNull(),
    start_inferred: integer('start_inferred').$type<Flag>().notNull(),
    end_ms: integer('end_ms'),
    open: integer('open').$type<Flag>().notNull(),
    duration_ms: integer('duration_ms'),
    tool_calls: integer('tool_calls').notNull(),
    tool_errors: integer('tool_errors').notNull(),
    interrupts: integer('interrupts').notNull(),
    messages: integer('messages').notNull(),
    tok_input: integer('tok_input'),
    tok_output: integer('tok_output'),
    tok_cache_creation: integer('tok_cache_creation'),
    tok_cache_read: integer('tok_cache_read'),
    /** Same four counters summed over the agent and its descendants (`tokens_subtree`). */
    tok_sub_input: integer('tok_sub_input'),
    tok_sub_output: integer('tok_sub_output'),
    tok_sub_cache_creation: integer('tok_sub_cache_creation'),
    tok_sub_cache_read: integer('tok_sub_cache_read'),
    tool_ms: integer('tool_ms'),
    user_wait_ms: integer('user_wait_ms').notNull(),
    user_waits: integer('user_waits').notNull(),
    open_waits: integer('open_waits').notNull(),
    paused_ms: integer('paused_ms').notNull(),
    stopped_by_user: integer('stopped_by_user').$type<Flag>().notNull(),
    max_gap_ms: integer('max_gap_ms'),
    max_gap_start_ms: integer('max_gap_start_ms'),
    max_gap_end_ms: integer('max_gap_end_ms'),
    files_read: integer('files_read').notNull(),
    correction_files: integer('correction_files').notNull(),
    correction_edits: integer('correction_edits').notNull(),
  },
  (t) => [index('idx_agent_metrics_session').on(t.session_ref)],
);

export const agentToolStats = sqliteTable(
  'agent_tool_stats',
  {
    agent_ref: integer('agent_ref')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    tool: text('tool').notNull(),
    calls: integer('calls').notNull(),
    errors: integer('errors').notNull(),
    total_ms: integer('total_ms'),
    max_ms: integer('max_ms'),
  },
  (t) => [primaryKey({ columns: [t.agent_ref, t.tool] })],
);

export const agentModelTokens = sqliteTable(
  'agent_model_tokens',
  {
    agent_ref: integer('agent_ref')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    tok_input: integer('tok_input').notNull(),
    tok_output: integer('tok_output').notNull(),
    tok_cache_creation: integer('tok_cache_creation').notNull(),
    tok_cache_read: integer('tok_cache_read').notNull(),
  },
  (t) => [primaryKey({ columns: [t.agent_ref, t.model] })],
);

export const agentFiles = sqliteTable(
  'agent_files',
  {
    agent_ref: integer('agent_ref')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: AGENT_FILE_KINDS }).notNull(),
    /** Comparison form of convention 9 (`normalizePath`). */
    path: text('path').notNull(),
  },
  (t) => [primaryKey({ columns: [t.agent_ref, t.kind, t.path] })],
);

export const tasks = sqliteTable(
  'tasks',
  {
    id: integer('id').primaryKey(),
    session_ref: integer('session_ref')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    tool_use_id: text('tool_use_id').notNull(),
    task_id: text('task_id'),
    description: text('description'),
    subagent_type: text('subagent_type'),
    level: text('level', { enum: TASK_LEVELS }).notNull(),
    /** `agents.id` of the delegating agent. No FK. */
    caller_agent_ref: integer('caller_agent_ref').notNull(),
    /** `agents.id` of the agent that ran the task. No FK. */
    executor_agent_ref: integer('executor_agent_ref'),
    start_ms: integer('start_ms').notNull(),
    end_ms: integer('end_ms'),
    status: text('status', { enum: TASK_STATUSES }).notNull(),
    wave_number: integer('wave_number'),
  },
  (t) => [unique('uq_tasks_session_tool_use').on(t.session_ref, t.tool_use_id)],
);

export const waves = sqliteTable(
  'waves',
  {
    session_ref: integer('session_ref')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    /** 1-based chronological index inside the session. */
    idx: integer('idx').notNull(),
    wave_id: text('wave_id').notNull(),
    start_ms: integer('start_ms').notNull(),
    end_ms: integer('end_ms'),
    duration_ms: integer('duration_ms'),
    tasks: integer('tasks').notNull(),
    work_ms: integer('work_ms'),
    leads_json: text('leads_json').notNull(),
    /** `agents.id` of the lead that held the wave. No FK. */
    critical_lead_ref: integer('critical_lead_ref'),
    critical_path_json: text('critical_path_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.session_ref, t.idx] })],
);

export type SessionAggregateRow = typeof sessionAggregates.$inferSelect;
export type AgentMetricsRow = typeof agentMetrics.$inferSelect;
export type AgentToolStatRow = typeof agentToolStats.$inferSelect;
export type AgentModelTokensRow = typeof agentModelTokens.$inferSelect;
export type AgentFileRow = typeof agentFiles.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
export type WaveRow = typeof waves.$inferSelect;
