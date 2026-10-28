import type Database from 'better-sqlite3';
import type { EscritorioDb } from '../client.ts';

/*
 * Per-handle state of the ingestion: prepared statements and the lookup caches (redact versions, projects,
 * sessions, agents). Everything hangs off the better-sqlite3 handle in a WeakMap, so there is no global state and
 * a closed handle takes its caches with it.
 *
 * WHEN A CACHE CAN BE WRONG, AND WHY IT IS NOT:
 *  - another connection deleted a row (deleteProject in another thread): `PRAGMA data_version` changes when ANY
 *    OTHER connection commits, so ingestBatch compares it at the start of every batch (inside BEGIN IMMEDIATE, where
 *    no other commit can slip in) and drops the caches when it moved;
 *  - this handle deleted rows (deleteProject): it calls `clearIngestCaches` (data_version does not change for a
 *    connection's own commits);
 *  - a batch failed and rolled back after caching ids it had just created: the batch clears the caches on failure.
 * Rows are only ever cached by id, never by content; a stale hit would be a foreign-key error or a wrong
 * session, which is exactly what the three rules above exclude.
 */

export interface SessionRefCache {
  readonly id: number;
  readonly projectRef: number;
}

/** Upper bound of cached sessions: a few thousand ids cost kilobytes; above it the cache simply restarts. */
const MAX_CACHED_SESSIONS = 5000;

export interface IngestStatements {
  readonly begin: Database.Statement;
  readonly commit: Database.Statement;
  readonly rollback: Database.Statement;
  readonly dataVersion: Database.Statement;
  readonly selRedact: Database.Statement;
  readonly insRedact: Database.Statement;
  readonly selProject: Database.Statement;
  readonly insProject: Database.Statement;
  readonly selSession: Database.Statement;
  readonly selSessionState: Database.Statement;
  readonly insSession: Database.Statement;
  readonly selAgent: Database.Statement;
  readonly insAgent: Database.Statement;
  readonly delAgent: Database.Statement;
  readonly updAgent: Database.Statement;
  readonly updFreshAgent: Database.Statement;
  readonly insEvent: Database.Statement;
  readonly insPayload: Database.Statement;
  readonly insUserAction: Database.Statement;
  readonly eventIdExists: Database.Statement;
  readonly updSession: Database.Statement;
  readonly setFirstPrompt: Database.Statement;
  readonly mainPrompts: Database.Statement;
  readonly updProject: Database.Statement;
  readonly delSnapshotsAfter: Database.Statement;
  readonly delSession: Database.Statement;
  readonly delProjectIfEmpty: Database.Statement;
}

export interface HandleState {
  readonly sqlite: Database.Database;
  readonly stmts: IngestStatements;
  /** `PRAGMA data_version` observed under the write lock of the last batch; `null` = caches empty/unknown. */
  dataVersion: number | null;
  readonly redact: Map<string, number>;
  readonly projects: Map<string, number>;
  readonly sessions: Map<string, SessionRefCache>;
  /** session `id` -> (`agents.agent_id` -> `agents.id`). */
  readonly agents: Map<number, Map<string, number>>;
}

const INSERT_EVENT_SQL = `INSERT INTO events (
  event_id, dedup_key, session_ref, agent_ref, kind, source, ts_ms, hook_event_name, tool_use_id, message_id,
  tool, target, duration_ms, spawned_agent_id, parent_agent_id, is_interrupt, tok_input, tok_output,
  tok_cache_creation, tok_cache_read, model, schema_version, redact_ref
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`;

function prepareAll(sqlite: Database.Database): IngestStatements {
  const p = (sql: string): Database.Statement => sqlite.prepare(sql);
  return {
    begin: p('BEGIN IMMEDIATE'),
    commit: p('COMMIT'),
    rollback: p('ROLLBACK'),
    dataVersion: p('PRAGMA data_version').pluck(),
    selRedact: p('SELECT id FROM redact_versions WHERE version = ?').pluck(),
    insRedact: p('INSERT OR IGNORE INTO redact_versions (version) VALUES (?)'),
    selProject: p('SELECT id FROM projects WHERE dir_key = ?').pluck(),
    insProject: p(
      `INSERT INTO projects (project_id, dir_key, dir, name, created_ms, last_event_ms)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ),
    selSession: p('SELECT id, project_ref FROM sessions WHERE session_id = ?'),
    selSessionState: p(
      "SELECT last_event_ms, first_prompt IS NULL AS no_prompt, origin = 'hosted' AS was_hosted, status_ms FROM sessions WHERE id = ?",
    ),
    insSession: p(
      `INSERT INTO sessions (session_id, project_ref, origin, status, started_ms, last_event_ms, created_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ),
    selAgent: p('SELECT id FROM agents WHERE session_ref = ? AND agent_id = ?').pluck(),
    insAgent: p(
      'INSERT INTO agents (session_ref, agent_id, agent_type, first_ms, last_ms) VALUES (?, ?, ?, ?, ?)',
    ),
    delAgent: p('DELETE FROM agents WHERE id = ?'),
    updFreshAgent: p('UPDATE agents SET first_ms = ?, last_ms = ?, agent_type = ? WHERE id = ?'),
    updAgent: p(
      `UPDATE agents SET first_ms = min(first_ms, ?), last_ms = max(last_ms, ?),
         agent_type = COALESCE(agent_type, ?) WHERE id = ?`,
    ),
    insEvent: p(INSERT_EVENT_SQL),
    insPayload: p('INSERT INTO event_payloads (seq, enc, data) VALUES (?, ?, ?)'),
    insUserAction: p(
      'INSERT INTO user_actions (seq, action, outcome, confirmation, content_sha256) VALUES (?, ?, ?, ?, ?)',
    ),
    eventIdExists: p('SELECT 1 FROM events WHERE event_id = ?').pluck(),
    updSession: p(
      `UPDATE sessions SET
         event_count = event_count + @count,
         started_ms = CASE WHEN @created = 1 THEN @min_ts ELSE min(started_ms, @min_ts) END,
         last_event_ms = CASE WHEN @created = 1 THEN @max_ts ELSE max(last_event_ms, @max_ts) END,
         status = COALESCE(@status, status),
         origin = CASE WHEN @hosted = 1 THEN 'hosted' ELSE origin END,
         status_ms = CASE WHEN @status_ms IS NULL THEN status_ms ELSE max(coalesce(status_ms, @status_ms), @status_ms) END,
         first_prompt = CASE WHEN first_prompt IS NULL THEN @first_prompt ELSE first_prompt END,
         agg_state = 'dirty'
       WHERE id = @id`,
    ),
    setFirstPrompt: p('UPDATE sessions SET first_prompt = ? WHERE id = ?'),
    mainPrompts: p(
      `SELECT p.enc AS enc, p.data AS data
         FROM events e
         JOIN agents a ON a.id = e.agent_ref
         JOIN event_payloads p ON p.seq = e.seq
        WHERE e.session_ref = ? AND e.kind = 'prompt' AND a.agent_id = ''
        ORDER BY e.ts_ms, e.seq`,
    ),
    updProject: p('UPDATE projects SET last_event_ms = max(last_event_ms, ?) WHERE id = ?'),
    delSnapshotsAfter: p('DELETE FROM replay_snapshots WHERE session_ref = ? AND anchor_ts_ms > ?'),
    delSession: p('DELETE FROM sessions WHERE id = ?'),
    delProjectIfEmpty: p(
      `DELETE FROM projects WHERE id = ? AND NOT EXISTS (SELECT 1 FROM sessions WHERE project_ref = projects.id)`,
    ),
  };
}

const STATES = new WeakMap<Database.Database, HandleState>();

/** The ingestion state of a handle, created on first use. */
export function handleState(db: EscritorioDb): HandleState {
  const existing = STATES.get(db.sqlite);
  if (existing) return existing;
  // FAST: zero deleted content only where SQLite writes the page anyway (no extra I/O). It is what keeps page splits
  // and merges from leaving stale copies of text in the unused part of pages (a root page that becomes an interior
  // page keeps its old cells otherwise); ON, with its full cost, is reserved for the operations that erase.
  if (!db.readOnly) db.sqlite.pragma('secure_delete = FAST');
  const created: HandleState = {
    sqlite: db.sqlite,
    stmts: prepareAll(db.sqlite),
    dataVersion: null,
    redact: new Map(),
    projects: new Map(),
    sessions: new Map(),
    agents: new Map(),
  };
  STATES.set(db.sqlite, created);
  return created;
}

export function clearStateCaches(state: HandleState): void {
  state.dataVersion = null;
  state.redact.clear();
  state.projects.clear();
  state.sessions.clear();
  state.agents.clear();
}

/**
 * Forgets every cached project/session/agent/redact id of this handle. Call it after deleting rows through the
 * handle by any path other than ingestBatch (deleteProject does). Harmless when called too often.
 */
export function clearIngestCaches(db: EscritorioDb): void {
  const state = STATES.get(db.sqlite);
  if (state) clearStateCaches(state);
}

/** Keeps the session cache bounded. */
export function rememberSession(state: HandleState, sessionId: string, ref: SessionRefCache): void {
  if (state.sessions.size >= MAX_CACHED_SESSIONS) {
    state.sessions.clear();
    state.agents.clear();
  }
  state.sessions.set(sessionId, ref);
}
