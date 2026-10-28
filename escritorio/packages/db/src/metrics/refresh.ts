import type { EscritorioDb } from '../client.ts';
import { computeSession, type ComputedSession } from './compute.ts';
import { METRICS_VERSION } from './definitions.ts';

export { METRICS_VERSION } from './definitions.ts';

/*
 * Maintenance of the materialized aggregates (docs/dados/qualidade.md).
 *
 * - The ingestion (and the redact reprocessing) marks `sessions.agg_state = 'dirty'`; it never writes aggregates.
 * - The refresh rebuilds EVERYTHING of a session (DELETE + INSERT of session_aggregates, agent_metrics,
 *   agent_tool_stats, agent_model_tokens, agent_files, tasks, waves) in ONE `BEGIN IMMEDIATE` transaction, then sets
 *   `agg_state = 'fresh'`. There is no incremental accumulation, so an out-of-order event can never leave a wrong
 *   number: the next refresh recomputes the session from `events`.
 * - IMMEDIATE takes the write lock before reading, so no event can be added (nor the session re-marked dirty) between
 *   the read and the `fresh` mark; writers wait on busy_timeout for the length of one session refresh.
 */

export class MetricsError extends Error {
  readonly code: 'SESSION_NOT_FOUND' | 'PROJECT_NOT_FOUND' | 'READ_ONLY' | 'NOT_COMPUTED';

  constructor(code: MetricsError['code'], message: string) {
    super(message);
    this.name = 'MetricsError';
    this.code = code;
  }
}

export interface RefreshOptions {
  /**
   * "Now" of the computation, in ms: recorded as `computed_ms` (defaults to `Date.now()`). Stored aggregates never
   * depend on it otherwise; `elapsed_ms` and the partial `duration_ms` of open agents are computed at read time (see queries.ts).
   */
  readonly asOfMs?: number;
}

export interface RefreshResult {
  readonly session_id: string;
  readonly events: number;
  readonly agents: number;
  readonly tasks: number;
  readonly waves: number;
  /** Payloads that could not be decoded during the computation (treated as absent). */
  readonly payload_errors: number;
  readonly through_seq: number;
}

/** Internal id of a session by its public id. */
export function sessionRefOf(db: EscritorioDb, sessionId: string): number | null {
  const ref = db.sqlite
    .prepare('SELECT id FROM sessions WHERE session_id = ?')
    .pluck()
    .get(sessionId) as number | undefined;
  return ref ?? null;
}

const DELETES = [
  'DELETE FROM agent_tool_stats WHERE agent_ref IN (SELECT id FROM agents WHERE session_ref = ?)',
  'DELETE FROM agent_model_tokens WHERE agent_ref IN (SELECT id FROM agents WHERE session_ref = ?)',
  'DELETE FROM agent_files WHERE agent_ref IN (SELECT id FROM agents WHERE session_ref = ?)',
  'DELETE FROM agent_metrics WHERE session_ref = ?',
  'DELETE FROM tasks WHERE session_ref = ?',
  'DELETE FROM waves WHERE session_ref = ?',
  'DELETE FROM session_aggregates WHERE session_ref = ?',
] as const;

const INSERT_SESSION = `INSERT INTO session_aggregates (
  session_ref, metrics_version, computed_ms, through_seq, from_ms, to_ms, duration_ms, active, events, kinds_json,
  sources_json, unfinished_tool_calls, user_actions_json, messages_delivered_ratio, reverifications_json,
  internal_agents_json, slowest_tools_json, n_agents, n_team_agents, n_visitors, tool_calls, tool_errors, tok_input,
  tok_output, tok_cache_creation, tok_cache_read, agents_with_tokens, user_wait_ms
) VALUES (
  @session_ref, @metrics_version, @computed_ms, @through_seq, @from_ms, @to_ms, @duration_ms, @active, @events,
  @kinds_json, @sources_json, @unfinished_tool_calls, @user_actions_json, @messages_delivered_ratio,
  @reverifications_json, @internal_agents_json, @slowest_tools_json, @n_agents, @n_team_agents, @n_visitors,
  @tool_calls, @tool_errors, @tok_input, @tok_output, @tok_cache_creation, @tok_cache_read, @agents_with_tokens,
  @user_wait_ms
)`;

const INSERT_AGENT = `INSERT INTO agent_metrics (
  agent_ref, session_ref, role, area, internal, parent_ref, start_ms, start_inferred, end_ms, open, duration_ms,
  tool_calls, tool_errors, interrupts, messages, tok_input, tok_output, tok_cache_creation, tok_cache_read,
  tok_sub_input, tok_sub_output, tok_sub_cache_creation, tok_sub_cache_read, tool_ms, user_wait_ms, user_waits,
  open_waits, paused_ms, stopped_by_user, max_gap_ms, max_gap_start_ms, max_gap_end_ms, files_read,
  correction_files, correction_edits
) VALUES (
  @agent_ref, @session_ref, @role, @area, @internal, @parent_ref, @start_ms, @start_inferred, @end_ms, @open,
  @duration_ms, @tool_calls, @tool_errors, @interrupts, @messages, @tok_input, @tok_output, @tok_cache_creation,
  @tok_cache_read, @tok_sub_input, @tok_sub_output, @tok_sub_cache_creation, @tok_sub_cache_read, @tool_ms,
  @user_wait_ms, @user_waits, @open_waits, @paused_ms, @stopped_by_user, @max_gap_ms, @max_gap_start_ms,
  @max_gap_end_ms, @files_read, @correction_files, @correction_edits
)`;

const INSERT_TOOL = `INSERT INTO agent_tool_stats (agent_ref, tool, calls, errors, total_ms, max_ms)
  VALUES (@agent_ref, @tool, @calls, @errors, @total_ms, @max_ms)`;
const INSERT_MODEL = `INSERT INTO agent_model_tokens (agent_ref, model, tok_input, tok_output, tok_cache_creation, tok_cache_read)
  VALUES (@agent_ref, @model, @tok_input, @tok_output, @tok_cache_creation, @tok_cache_read)`;
const INSERT_FILE =
  'INSERT INTO agent_files (agent_ref, kind, path) VALUES (@agent_ref, @kind, @path)';
const INSERT_TASK = `INSERT INTO tasks (
  session_ref, tool_use_id, task_id, description, subagent_type, level, caller_agent_ref, executor_agent_ref,
  start_ms, end_ms, status, wave_number
) VALUES (
  @session_ref, @tool_use_id, @task_id, @description, @subagent_type, @level, @caller_agent_ref,
  @executor_agent_ref, @start_ms, @end_ms, @status, @wave_number
)`;
const INSERT_WAVE = `INSERT INTO waves (
  session_ref, idx, wave_id, start_ms, end_ms, duration_ms, tasks, work_ms, leads_json, critical_lead_ref,
  critical_path_json
) VALUES (
  @session_ref, @idx, @wave_id, @start_ms, @end_ms, @duration_ms, @tasks, @work_ms, @leads_json,
  @critical_lead_ref, @critical_path_json
)`;

function write(
  db: EscritorioDb,
  sessionRef: number,
  computed: ComputedSession | null,
  nowMs: number,
): void {
  const sqlite = db.sqlite;
  for (const sql of DELETES) sqlite.prepare(sql).run(sessionRef);
  if (computed !== null) {
    sqlite.prepare(INSERT_SESSION).run({ ...computed.session, computed_ms: nowMs });
    const agent = sqlite.prepare(INSERT_AGENT);
    for (const row of computed.agents) agent.run(row);
    const tool = sqlite.prepare(INSERT_TOOL);
    for (const row of computed.toolStats) tool.run(row);
    const model = sqlite.prepare(INSERT_MODEL);
    for (const row of computed.modelTokens) model.run(row);
    const file = sqlite.prepare(INSERT_FILE);
    for (const row of computed.files) file.run(row);
    const task = sqlite.prepare(INSERT_TASK);
    for (const row of computed.tasks) task.run(row);
    const wave = sqlite.prepare(INSERT_WAVE);
    for (const row of computed.waves) wave.run(row);
  }
  sqlite.prepare("UPDATE sessions SET agg_state = 'fresh' WHERE id = ?").run(sessionRef);
}

/** Recomputes one session by internal id, in one IMMEDIATE transaction. */
export function refreshSessionRef(
  db: EscritorioDb,
  sessionRef: number,
  options: RefreshOptions = {},
): RefreshResult | null {
  if (db.readOnly)
    throw new MetricsError('READ_ONLY', 'cannot refresh aggregates on a read-only handle');
  const run = db.sqlite.transaction((): RefreshResult | null => {
    const sessionId = db.sqlite
      .prepare('SELECT session_id FROM sessions WHERE id = ?')
      .pluck()
      .get(sessionRef) as string | undefined;
    if (sessionId === undefined) return null;
    const computed = computeSession(db, sessionRef);
    write(db, sessionRef, computed, options.asOfMs ?? Date.now());
    return {
      session_id: sessionId,
      events: computed?.session.events ?? 0,
      agents: computed?.session.n_agents ?? 0,
      tasks: computed?.tasks.length ?? 0,
      waves: computed?.waves.length ?? 0,
      payload_errors: computed?.payloadErrors ?? 0,
      through_seq: computed?.session.through_seq ?? 0,
    };
  });
  return run.immediate();
}

/** Recomputes every aggregate of a session (public id). Throws `SESSION_NOT_FOUND` for an unknown id. */
export function refreshSessionAggregates(
  db: EscritorioDb,
  sessionId: string,
  options: RefreshOptions = {},
): RefreshResult {
  const ref = sessionRefOf(db, sessionId);
  if (ref === null) throw new MetricsError('SESSION_NOT_FOUND', 'unknown session');
  const result = refreshSessionRef(db, ref, options);
  if (result === null) throw new MetricsError('SESSION_NOT_FOUND', 'unknown session');
  return result;
}

export interface RefreshDirtyOptions extends RefreshOptions {
  /** Only sessions of this project (public id). */
  readonly projectId?: string;
  /** Only these sessions (public ids). */
  readonly sessionIds?: readonly string[];
  /** At most this many sessions in this call (the rest stays dirty: call again). */
  readonly limit?: number;
}

export interface RefreshDirtyResult {
  readonly refreshed: readonly RefreshResult[];
  /** Sessions still needing a refresh after this call (beyond `limit`). */
  readonly remaining: number;
}

/**
 * Internal ids of the sessions that need a refresh: `dirty`, without an aggregate row, or with a `metrics_version`
 * different from {@link METRICS_VERSION}. Reads only `sessions` and `session_aggregates`.
 */
export function staleSessionRefs(
  db: EscritorioDb,
  filter: { projectRef?: number; sessionRefs?: readonly number[] } = {},
): number[] {
  const where = [
    `(s.agg_state = 'dirty' OR a.session_ref IS NULL OR a.metrics_version <> ${String(METRICS_VERSION)})`,
  ];
  const params: number[] = [];
  if (filter.projectRef !== undefined) {
    where.push('s.project_ref = ?');
    params.push(filter.projectRef);
  }
  if (filter.sessionRefs !== undefined) {
    if (filter.sessionRefs.length === 0) return [];
    where.push(`s.id IN (${filter.sessionRefs.map(() => '?').join(', ')})`);
    params.push(...filter.sessionRefs);
  }
  return db.sqlite
    .prepare(
      `SELECT s.id FROM sessions s LEFT JOIN session_aggregates a ON a.session_ref = s.id
        WHERE ${where.join(' AND ')} ORDER BY s.id`,
    )
    .pluck()
    .all(...params) as number[];
}

/** Recomputes the sessions that need it (dirty, missing or of an old metrics version), one transaction each. */
export function refreshDirtyAggregates(
  db: EscritorioDb,
  options: RefreshDirtyOptions = {},
): RefreshDirtyResult {
  const filter: { projectRef?: number; sessionRefs?: number[] } = {};
  if (options.projectId !== undefined) {
    const ref = db.sqlite
      .prepare('SELECT id FROM projects WHERE project_id = ?')
      .pluck()
      .get(options.projectId) as number | undefined;
    if (ref === undefined) throw new MetricsError('PROJECT_NOT_FOUND', 'unknown project');
    filter.projectRef = ref;
  }
  if (options.sessionIds !== undefined) {
    filter.sessionRefs = options.sessionIds
      .map((id) => sessionRefOf(db, id))
      .filter((r): r is number => r !== null);
  }
  const stale = staleSessionRefs(db, filter);
  const limit = options.limit ?? stale.length;
  const refreshed: RefreshResult[] = [];
  for (const ref of stale.slice(0, Math.max(0, limit))) {
    const result = refreshSessionRef(db, ref, options);
    if (result !== null) refreshed.push(result);
  }
  return { refreshed, remaining: Math.max(0, stale.length - refreshed.length) };
}

/** Marks sessions dirty so the next read or `refreshDirtyAggregates` recomputes them. Returns how many changed. */
export function markSessionsDirty(
  db: EscritorioDb,
  target: {
    readonly sessionIds?: readonly string[];
    readonly projectId?: string;
    readonly all?: boolean;
  },
): number {
  const sqlite = db.sqlite;
  if (target.all === true) {
    return sqlite
      .prepare("UPDATE sessions SET agg_state = 'dirty' WHERE agg_state <> 'dirty'")
      .run().changes;
  }
  let changes = 0;
  if (target.projectId !== undefined) {
    changes += sqlite
      .prepare(
        `UPDATE sessions SET agg_state = 'dirty'
          WHERE agg_state <> 'dirty' AND project_ref = (SELECT id FROM projects WHERE project_id = ?)`,
      )
      .run(target.projectId).changes;
  }
  if (target.sessionIds !== undefined) {
    const stmt = sqlite.prepare(
      "UPDATE sessions SET agg_state = 'dirty' WHERE agg_state <> 'dirty' AND session_id = ?",
    );
    for (const id of target.sessionIds) changes += stmt.run(id).changes;
  }
  return changes;
}
