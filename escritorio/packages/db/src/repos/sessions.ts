import { SESSION_ID_PATTERN, uuidv7 } from '@escritorio/contracts';
import type { RedactedString } from '@escritorio/core';
import type { EscritorioDb } from '../client.ts';
import { clearIngestCaches, handleState } from '../ingest/state.ts';
import { resolveProject } from '../ingest/refs.ts';
import { decodeCursor, encodeCursor, isoOf, pageLimit } from './cursor.ts';
import { RepoError } from './errors.ts';
import { prepared } from './event-reader.ts';
import { inWriteTransaction } from './tx.ts';
import type { AgentSummary, Page, SessionOrigin, SessionStatus, SessionSummary } from './types.ts';

const STATUSES: ReadonlySet<string> = new Set([
  'active',
  'idle',
  'waiting_user',
  'stopping',
  'stopped',
  'ended',
]);
const TITLE_MAX = 256;

/*
 * activeAgents: how many agents of the session are "running", defined as
 *     an `agent_start` is stored for the agent AND no `agent_end` is stored for it,
 * and 0 for a session that is `stopped` or `ended` (an agent whose end was never observed cannot be running in a
 * session that is over). It is answered from the two UNIQUE `dedup_key` entries every agent_start/agent_end with an
 * agent id has by contract (`agent|<session>|<agent>|agent_start` / `...|agent_end`, see dedupKey in the contracts):
 * two covering-index lookups per agent of the session (about 15), no scan of `events`. The main thread (agent_id '')
 * has no agent_start and is never counted.
 */
export const SESSION_SELECT = `SELECT s.id, s.session_id, p.project_id, s.origin, s.status,
    COALESCE(s.title, s.first_prompt) AS title, s.started_ms, s.last_event_ms, s.needs_attention,
    CASE WHEN s.status IN ('stopped', 'ended') THEN 0 ELSE (
      SELECT count(*) FROM agents a
       WHERE a.session_ref = s.id AND a.agent_id <> ''
         AND EXISTS (SELECT 1 FROM events e
                      WHERE e.dedup_key = 'agent|' || s.session_id || '|' || a.agent_id || '|agent_start')
         AND NOT EXISTS (SELECT 1 FROM events e
                          WHERE e.dedup_key = 'agent|' || s.session_id || '|' || a.agent_id || '|agent_end')
    ) END AS active_agents
  FROM sessions s JOIN projects p ON p.id = s.project_ref`;

interface Row {
  id: number;
  session_id: string;
  project_id: string;
  origin: SessionOrigin;
  status: SessionStatus;
  title: string | null;
  started_ms: number;
  last_event_ms: number;
  needs_attention: number;
  active_agents: number;
}

/**
 * C-19 / R29: the title of a session without the title of its own is its first prompt, which for a session started by
 * "Novo projeto" begins with the TechLead command and the type of project (`/techlead [Tipo: …] …`). The list shows the
 * description only (null when nothing is left).
 */
export function displayTitle(title: string | null): string | null {
  if (title === null) return null;
  const clean = title
    .replace(/^\s*\/techlead\b\s*/i, '')
    .replace(/^\[Tipo:[^\]]*\]\s*/, '')
    .trim();
  return clean === '' ? null : clean;
}

function summaryOf(r: Row): SessionSummary {
  return {
    sessionId: r.session_id,
    projectId: r.project_id,
    origin: r.origin,
    status: r.status,
    title: displayTitle(r.title),
    startedAt: isoOf(r.started_ms),
    lastEventAt: isoOf(r.last_event_ms),
    activeAgents: r.active_agents,
    needsAttention: r.needs_attention === 1,
  };
}

export interface ListSessionsOptions {
  /** Public `projectId`; an unknown project gives an empty page. */
  readonly projectId?: string;
  readonly status?: SessionStatus;
  readonly cursor?: string;
  /** 1..200, default 50. */
  readonly limit?: number;
}

/** Sessions, most recent event first (`last_event_ms DESC, id`). */
export function listSessions(
  db: EscritorioDb,
  options: ListSessionsOptions = {},
): Page<SessionSummary> {
  const limit = pageLimit(options.limit);
  if (options.status !== undefined && !STATUSES.has(options.status)) {
    throw new RepoError('INVALID_ARGUMENT', 'unknown session status');
  }
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (options.projectId !== undefined) {
    const ref = prepared(db.sqlite, 'SELECT id FROM projects WHERE project_id = ?')
      .pluck()
      .get(options.projectId) as number | undefined;
    if (ref === undefined) return { items: [], nextCursor: null };
    where.push('s.project_ref = ?');
    params.push(ref);
  }
  if (options.status !== undefined) {
    where.push('s.status = ?');
    params.push(options.status);
  }
  if (options.cursor !== undefined) {
    const [ts, id] = decodeCursor('s', options.cursor);
    where.push('(s.last_event_ms < ? OR (s.last_event_ms = ? AND s.id > ?))');
    params.push(ts, ts, id);
  }
  params.push(limit + 1);
  const clause = where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`;
  const rows = prepared(
    db.sqlite,
    `${SESSION_SELECT} ${clause} ORDER BY s.last_event_ms DESC, s.id LIMIT ?`,
  ).all(...params) as Row[];
  const hasMore = rows.length > limit;
  const shown = hasMore ? rows.slice(0, limit) : rows;
  const last = shown.at(-1);
  return {
    items: shown.map(summaryOf),
    nextCursor:
      hasMore && last !== undefined ? encodeCursor('s', last.last_event_ms, last.id) : null,
  };
}

/** One session by public id, or `null`. */
export function getSession(db: EscritorioDb, sessionId: string): SessionSummary | null {
  const row = prepared(db.sqlite, `${SESSION_SELECT} WHERE s.session_id = ?`).get(sessionId) as
    Row | undefined;
  return row === undefined ? null : summaryOf(row);
}

export interface RegisterSessionInput {
  /** Must satisfy the contract's session id pattern. */
  readonly sessionId: string;
  /** Folder of the session (`null` = none), passed through `redactText` (SR-051, SEC-054). */
  readonly projectDir: RedactedString | null;
  /** Default `'hosted'`: the app registers the sessions it starts. */
  readonly origin?: SessionOrigin;
  /** Default `'active'`. */
  readonly status?: SessionStatus;
  /** Free text: must come out of `redactText` of `@escritorio/core/redact` (SR-051, SEC-054). */
  readonly title?: RedactedString | null;
  /** Clock for `started_ms`, `last_event_ms`, `created_ms`. Default `Date.now()`. */
  readonly nowMs?: number;
  /** Generator of `project_id` when a project has to be created. Default: UUIDv7 of the contracts. */
  readonly newId?: () => string;
}

export interface RegisteredSession {
  readonly sessionId: string;
  readonly projectId: string;
  /** `false` when the session already existed (nothing was changed). */
  readonly created: boolean;
}

/**
 * Creates the session (and its project) before its first event arrives: the app does this when it starts a hosted
 * session, so the UI can list it at once. Idempotent: an existing session is returned untouched.
 */
export function registerSession(db: EscritorioDb, input: RegisterSessionInput): RegisteredSession {
  if (db.readOnly) throw new RepoError('READ_ONLY', 'cannot write through a read-only handle');
  if (!SESSION_ID_PATTERN.test(input.sessionId)) {
    throw new RepoError('INVALID_ARGUMENT', 'sessionId does not match the session id pattern');
  }
  const status = input.status ?? 'active';
  if (!STATUSES.has(status)) throw new RepoError('INVALID_ARGUMENT', 'unknown session status');
  const title = input.title ?? null;
  if (title !== null && Array.from(title).length > TITLE_MAX) {
    throw new RepoError('INVALID_ARGUMENT', `title is longer than ${String(TITLE_MAX)} characters`);
  }
  const now = input.nowMs ?? Date.now();
  const state = handleState(db);
  try {
    return registerInTransaction(db, state, input, status, title, now);
  } catch (error) {
    // The transaction was undone: ids it cached (a project it created) no longer exist.
    clearIngestCaches(db);
    throw error;
  }
}

function registerInTransaction(
  db: EscritorioDb,
  state: ReturnType<typeof handleState>,
  input: RegisterSessionInput,
  status: SessionStatus,
  title: string | null,
  now: number,
): RegisteredSession {
  return inWriteTransaction(db.sqlite, () => {
    const existing = prepared(
      db.sqlite,
      'SELECT p.project_id AS project_id FROM sessions s JOIN projects p ON p.id = s.project_ref WHERE s.session_id = ?',
    ).get(input.sessionId) as { project_id: string } | undefined;
    if (existing !== undefined) {
      return { sessionId: input.sessionId, projectId: existing.project_id, created: false };
    }
    const project = resolveProject(state, input.projectDir, now, now, input.newId ?? uuidv7);
    state.stmts.insSession.run(
      input.sessionId,
      project.id,
      input.origin ?? 'hosted',
      status,
      now,
      now,
      now,
    );
    if (title !== null) {
      prepared(db.sqlite, 'UPDATE sessions SET title = ? WHERE session_id = ?').run(
        title,
        input.sessionId,
      );
    }
    const projectId = prepared(db.sqlite, 'SELECT project_id FROM projects WHERE id = ?')
      .pluck()
      .get(project.id) as string;
    return { sessionId: input.sessionId, projectId, created: true };
  });
}

export interface LiveStateChange {
  readonly status?: SessionStatus;
  readonly needsAttention?: boolean;
  /** Text masked by `redactText` (SR-051, SEC-054), or `null` to clear it; omitted = unchanged. */
  readonly title?: RedactedString | null;
}

/**
 * Live state the app owns (not derived from events): status for `idle` / `waiting_user` / `stopping`, the "needs
 * you" flag and the title. Returns `false` when the session does not exist. It does not touch the aggregates.
 */
export function setSessionLiveState(
  db: EscritorioDb,
  sessionId: string,
  change: LiveStateChange,
): boolean {
  if (db.readOnly) throw new RepoError('READ_ONLY', 'cannot write through a read-only handle');
  if (change.status !== undefined && !STATUSES.has(change.status)) {
    throw new RepoError('INVALID_ARGUMENT', 'unknown session status');
  }
  if (
    change.title !== undefined &&
    change.title !== null &&
    Array.from(change.title).length > TITLE_MAX
  ) {
    throw new RepoError('INVALID_ARGUMENT', `title is longer than ${String(TITLE_MAX)} characters`);
  }
  const result = prepared(
    db.sqlite,
    `UPDATE sessions SET
       status = COALESCE(?, status),
       needs_attention = COALESCE(?, needs_attention),
       title = CASE WHEN ? = 1 THEN ? ELSE title END
     WHERE session_id = ?`,
  ).run(
    change.status ?? null,
    change.needsAttention === undefined ? null : change.needsAttention ? 1 : 0,
    change.title === undefined ? 0 : 1,
    change.title ?? null,
    sessionId,
  );
  return result.changes > 0;
}

/** Agents of the session in order of first appearance; the main thread has `agentId: null`. */
export function listAgents(db: EscritorioDb, sessionId: string): AgentSummary[] {
  const ref = prepared(db.sqlite, 'SELECT id FROM sessions WHERE session_id = ?')
    .pluck()
    .get(sessionId) as number | undefined;
  if (ref === undefined) throw new RepoError('SESSION_NOT_FOUND', 'session not found');
  const rows = prepared(
    db.sqlite,
    'SELECT agent_id, agent_type, first_ms, last_ms FROM agents WHERE session_ref = ? ORDER BY first_ms, id',
  ).all(ref) as {
    agent_id: string;
    agent_type: string | null;
    first_ms: number;
    last_ms: number;
  }[];
  return rows.map((r) => ({
    agentId: r.agent_id === '' ? null : r.agent_id,
    agentType: r.agent_type,
    firstAt: isoOf(r.first_ms),
    lastAt: isoOf(r.last_ms),
  }));
}
