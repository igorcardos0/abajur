// Read side of the ingestion front (`DataQueries`), synchronous over the worker's own database handle. Every input is
// validated with zod here too (the worker is a trust boundary of its own, SR-078) and every failure becomes an RFC 9457
// problem with a fixed text: never the cursor, the path or the content the caller supplied (SR-061, SR-102).
import { z } from 'zod';

import {
  AgentIdSchema,
  CursorSchema,
  EVENT_KINDS,
  MAX_PAGE_LIMIT,
  NormalizedEventSchema,
  SessionIdSchema,
  UtcTimestampSchema,
  problem,
  type NormalizedEvent,
  type Problem,
  type Result,
} from '@escritorio/contracts';
import {
  MetricsError,
  RepoError,
  databaseFileBytes,
  decodePayload,
  deleteProject,
  getAgentMetrics,
  getProject,
  getProjectMetrics,
  getSession,
  getSessionMetrics,
  listAgents,
  listProjects,
  listSessions,
  listSnapshots,
  listTasks,
  readTimelinePage,
  refreshDirtyAggregates,
  setSessionLiveState,
  type EscritorioDb,
  type MetricsV1,
  type ReadOptions,
  type SessionSummary,
} from '@escritorio/db';

import type { SessionContextRow, SessionRow } from './ports.ts';

/**
 * Methods served by the worker. `getAgentTaskId` is an extra of this implementation (see SessionDocuments).
 * `setNeedsAttention` / `clearHostedAttention` (QA-230) write the live "needs you" flag; they are not part of
 * `DataQueries` (the IPC handlers never reach them): the runtime calls them through `IngestService`.
 */
export const QUERY_METHODS = [
  'listProjects',
  'listSessions',
  'getSession',
  'getSessionContext',
  'listAgents',
  'getSessionTimeline',
  'getReplaySnapshots',
  'getMetrics',
  'getLastAssistantMessage',
  'getProjectDeletionInfo',
  'deleteProject',
  'getAgentTaskId',
  'setNeedsAttention',
  'clearHostedAttention',
] as const;
export type QueryMethod = (typeof QUERY_METHODS)[number];

/** Hosted sessions whose flag is cleared at start, at most (there are a handful). */
const CLEAR_ATTENTION_MAX = 1_000;

/** `agent_type` values returned in `activeAgentTypes` at most (L-01: up to 33 characters on screen). */
export const MAX_ACTIVE_AGENT_TYPES = 33;

const STATUS = z.enum(['active', 'idle', 'waiting_user', 'stopping', 'stopped', 'ended']);
const ProjectId = z.string().min(1).max(64);
const Limit = z.int().min(1).max(MAX_PAGE_LIMIT);
const Instant = UtcTimestampSchema;

export const QUERY_INPUTS = {
  listProjects: z.strictObject({ cursor: CursorSchema.optional(), limit: Limit.optional() }),
  listSessions: z.strictObject({
    cursor: CursorSchema.optional(),
    limit: Limit.optional(),
    projectId: ProjectId.optional(),
    status: STATUS.optional(),
  }),
  getSession: z.strictObject({ sessionId: SessionIdSchema }),
  getSessionContext: z.strictObject({ sessionId: SessionIdSchema }),
  listAgents: z.strictObject({ sessionId: SessionIdSchema }),
  getSessionTimeline: z.strictObject({
    sessionId: SessionIdSchema,
    cursor: CursorSchema.optional(),
    limit: Limit.optional(),
    from: Instant.optional(),
    to: Instant.optional(),
    kinds: z.array(z.enum(EVENT_KINDS)).max(EVENT_KINDS.length).optional(),
    agentId: AgentIdSchema.nullable().optional(),
  }),
  getReplaySnapshots: z.strictObject({
    sessionId: SessionIdSchema,
    cursor: CursorSchema.optional(),
    limit: Limit.optional(),
    from: Instant.optional(),
    to: Instant.optional(),
  }),
  getMetrics: z.discriminatedUnion('scope', [
    z.strictObject({ scope: z.literal('project'), projectId: ProjectId }),
    z.strictObject({ scope: z.literal('session'), sessionId: SessionIdSchema }),
    z.strictObject({
      scope: z.literal('agent'),
      sessionId: SessionIdSchema,
      agentId: AgentIdSchema.nullable(),
    }),
  ]),
  getLastAssistantMessage: z.strictObject({
    sessionId: SessionIdSchema,
    agentId: AgentIdSchema.nullable(),
  }),
  getProjectDeletionInfo: z.strictObject({ projectId: ProjectId }),
  deleteProject: z.strictObject({ projectId: ProjectId }),
  getAgentTaskId: z.strictObject({ sessionId: SessionIdSchema, agentId: AgentIdSchema }),
  setNeedsAttention: z.strictObject({ sessionId: SessionIdSchema, needsAttention: z.boolean() }),
  clearHostedAttention: z.strictObject({}),
} as const satisfies Record<QueryMethod, z.ZodType>;

export type QueryInput<M extends QueryMethod> = z.output<(typeof QUERY_INPUTS)[M]>;

function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

function fail(error: Problem): Result<never> {
  return { ok: false, error };
}

const INVALID_INPUT = (): Problem =>
  problem('VALIDATION_FAILED', { detail: 'Os parâmetros da consulta são inválidos.' });

/** Maps a thrown error of `@escritorio/db` to a problem. Unknown errors are reported to `warn` by code only. */
export function problemOf(error: unknown, warn: (code: string) => void): Problem {
  if (error instanceof RepoError) {
    switch (error.code) {
      case 'SESSION_NOT_FOUND':
        return problem('SESSION_NOT_FOUND');
      case 'PROJECT_NOT_FOUND':
        return problem('NOT_FOUND');
      case 'INVALID_CURSOR':
        return problem('VALIDATION_FAILED', {
          detail: 'O cursor é inválido.',
          errors: [{ path: 'cursor', code: 'INVALID_CURSOR', message: 'Cursor inválido.' }],
        });
      case 'INVALID_ARGUMENT':
        return INVALID_INPUT();
      case 'BUSY':
        return problem('HOST_UNAVAILABLE', { detail: 'O banco está ocupado; tente de novo.' });
      default:
        warn(`query_repo_${error.code.toLowerCase()}`);
        return problem('INTERNAL_ERROR');
    }
  }
  if (error instanceof MetricsError) {
    if (error.code === 'SESSION_NOT_FOUND') return problem('SESSION_NOT_FOUND');
    if (error.code === 'PROJECT_NOT_FOUND') return problem('NOT_FOUND');
    warn(`query_metrics_${error.code.toLowerCase()}`);
    return problem('INTERNAL_ERROR');
  }
  warn('query_failed');
  return problem('INTERNAL_ERROR');
}

interface ExtraRow {
  session_id: string;
  event_count: number;
}

interface TypeRow {
  session_id: string;
  agent_type: string;
}

/**
 * `eventCount` and `activeAgentTypes` of a page of sessions in two statements (no per-session loop): the counter is a
 * column of `sessions`; the active agents follow the definition of `activeAgents` of the db (an `agent_start` and no
 * `agent_end`, via the two UNIQUE `dedup_key` lookups per agent, P-10), so both numbers always agree.
 */
function enrich(db: EscritorioDb, sessions: readonly SessionSummary[]): SessionRow[] {
  if (sessions.length === 0) return [];
  const ids = sessions.map((s) => s.sessionId);
  const marks = ids.map(() => '?').join(', ');
  const counts = new Map<string, number>();
  for (const row of db.sqlite
    .prepare(`SELECT session_id, event_count FROM sessions WHERE session_id IN (${marks})`)
    .all(...ids) as ExtraRow[]) {
    counts.set(row.session_id, row.event_count);
  }
  const types = new Map<string, string[]>();
  const rows = db.sqlite
    .prepare(
      `SELECT s.session_id, a.agent_type FROM sessions s JOIN agents a ON a.session_ref = s.id
        WHERE s.session_id IN (${marks}) AND s.status NOT IN ('stopped', 'ended')
          AND a.agent_id <> '' AND a.agent_type IS NOT NULL AND a.agent_type <> ''
          AND EXISTS (SELECT 1 FROM events e
                       WHERE e.dedup_key = 'agent|' || s.session_id || '|' || a.agent_id || '|agent_start')
          AND NOT EXISTS (SELECT 1 FROM events e
                           WHERE e.dedup_key = 'agent|' || s.session_id || '|' || a.agent_id || '|agent_end')
        ORDER BY s.session_id, a.first_ms, a.id`,
    )
    .all(...ids) as TypeRow[];
  for (const row of rows) {
    const list = types.get(row.session_id) ?? [];
    if (list.length < MAX_ACTIVE_AGENT_TYPES && !list.includes(row.agent_type)) {
      list.push(row.agent_type);
    }
    types.set(row.session_id, list);
  }
  return sessions.map((s) => ({
    ...s,
    eventCount: counts.get(s.sessionId) ?? 0,
    activeAgentTypes: types.get(s.sessionId) ?? [],
  }));
}

/** Reads metrics without refreshing; a session never materialized yet is refreshed once, alone (O1-DA-01 ressalva 1). */
function withMaterialized<T>(db: EscritorioDb, sessionId: string, read: (o: ReadOptions) => T): T {
  try {
    return read({ refresh: 'none' });
  } catch (error) {
    if (!(error instanceof MetricsError) || error.code !== 'NOT_COMPUTED') throw error;
    refreshDirtyAggregates(db, { sessionIds: [sessionId], limit: 1 });
    return read({ refresh: 'none' });
  }
}

function lastAssistantMessage(
  db: EscritorioDb,
  sessionId: string,
  agentId: string | null,
): { text: string; ts: string } | null {
  const session = db.sqlite
    .prepare('SELECT id FROM sessions WHERE session_id = ?')
    .pluck()
    .get(sessionId) as number | undefined;
  if (session === undefined) throw new RepoError('SESSION_NOT_FOUND', 'session not found');
  // Subagent: its SubagentStop (`agent_end`); main thread: the last `stop`. idx_events_agent_ts (agent_ref, ts_ms, seq).
  const row = db.sqlite
    .prepare(
      `SELECT e.ts_ms AS ts_ms, p.enc AS enc, p.data AS data
         FROM agents a JOIN events e ON e.agent_ref = a.id JOIN event_payloads p ON p.seq = e.seq
        WHERE a.session_ref = ? AND a.agent_id = ? AND e.kind = ?
        ORDER BY e.ts_ms DESC, e.seq DESC LIMIT 1`,
    )
    .get(session, agentId ?? '', agentId === null ? 'stop' : 'agent_end') as
    { ts_ms: number; enc: number; data: Uint8Array } | undefined;
  if (row === undefined) return null;
  const payload = decodePayload(row.enc, row.data);
  const text = payload.last_assistant_message;
  if (typeof text !== 'string' || text === '') return null;
  return { text, ts: new Date(row.ts_ms).toISOString() };
}

function sessionContext(db: EscritorioDb, sessionId: string): SessionContextRow | null {
  const row = db.sqlite
    .prepare(
      `SELECT s.session_id, p.project_id, s.origin, s.status, p.dir
         FROM sessions s JOIN projects p ON p.id = s.project_ref WHERE s.session_id = ?`,
    )
    .get(sessionId) as
    | {
        session_id: string;
        project_id: string;
        origin: SessionContextRow['origin'];
        status: SessionContextRow['status'];
        dir: string | null;
      }
    | undefined;
  if (row === undefined) return null;
  return {
    sessionId: row.session_id,
    projectId: row.project_id,
    origin: row.origin,
    projectDir: row.dir === null || row.dir === '' ? null : row.dir,
    status: row.status,
  };
}

function metrics(db: EscritorioDb, input: QueryInput<'getMetrics'>): Result<MetricsV1> {
  if (input.scope === 'project') {
    const m = getProjectMetrics(db, input.projectId, { refresh: 'none' });
    return m === null ? fail(problem('NOT_FOUND')) : ok({ version: 1, scope: 'project', ...m });
  }
  if (input.scope === 'session') {
    const m = withMaterialized(db, input.sessionId, (o) =>
      getSessionMetrics(db, input.sessionId, o),
    );
    return m === null
      ? fail(problem('SESSION_NOT_FOUND'))
      : ok({ version: 1, scope: 'session', ...m });
  }
  if (getSession(db, input.sessionId) === null) return fail(problem('SESSION_NOT_FOUND'));
  const m = withMaterialized(db, input.sessionId, (o) =>
    getAgentMetrics(db, input.sessionId, input.agentId, o),
  );
  return m === null
    ? fail(problem('AGENT_NOT_FOUND'))
    : ok({ version: 1, scope: 'agent', session_id: input.sessionId, ...m });
}

export interface QueryHooks {
  readonly warn: (code: string) => void;
  /** Called before `deleteProject` so nothing buffered for the project is written after it (serialization). */
  readonly beforeDelete: () => void;
}

/**
 * Runs one query. Never throws: invalid input -> `VALIDATION_FAILED`, unknown ids -> `*_NOT_FOUND`, anything else ->
 * `INTERNAL_ERROR` (with a code to `warn`).
 */
export function runQuery(
  db: EscritorioDb,
  method: QueryMethod,
  rawInput: unknown,
  hooks: QueryHooks,
): Result<unknown> {
  const parsed = QUERY_INPUTS[method].safeParse(rawInput ?? {});
  if (!parsed.success) return fail(INVALID_INPUT());
  try {
    return dispatch(db, method, parsed.data, hooks);
  } catch (error) {
    return fail(problemOf(error, hooks.warn));
  }
}

function pageOptions(input: { cursor?: string | undefined; limit?: number | undefined }): {
  cursor?: string;
  limit?: number;
} {
  return {
    ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  };
}

function range(input: { from?: string | undefined; to?: string | undefined }): {
  from?: string;
  to?: string;
} {
  return {
    ...(input.from === undefined ? {} : { from: input.from }),
    ...(input.to === undefined ? {} : { to: input.to }),
  };
}

function dispatch(
  db: EscritorioDb,
  method: QueryMethod,
  data: unknown,
  hooks: QueryHooks,
): Result<unknown> {
  switch (method) {
    case 'listProjects':
      return ok(listProjects(db, pageOptions(data as QueryInput<'listProjects'>)));
    case 'listSessions': {
      const input = data as QueryInput<'listSessions'>;
      const page = listSessions(db, {
        ...pageOptions(input),
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.status === undefined ? {} : { status: input.status }),
      });
      return ok({ items: enrich(db, page.items), nextCursor: page.nextCursor });
    }
    case 'getSession': {
      const s = getSession(db, (data as QueryInput<'getSession'>).sessionId);
      const row = s === null ? undefined : enrich(db, [s])[0];
      return row === undefined ? fail(problem('SESSION_NOT_FOUND')) : ok(row);
    }
    case 'getSessionContext': {
      const ctx = sessionContext(db, (data as QueryInput<'getSessionContext'>).sessionId);
      return ctx === null ? fail(problem('SESSION_NOT_FOUND')) : ok(ctx);
    }
    case 'listAgents':
      return ok(listAgents(db, (data as QueryInput<'listAgents'>).sessionId));
    case 'getSessionTimeline': {
      const input = data as QueryInput<'getSessionTimeline'>;
      const page = readTimelinePage(db, {
        sessionId: input.sessionId,
        ...pageOptions(input),
        ...range(input),
        ...(input.kinds === undefined ? {} : { kinds: input.kinds }),
        ...(input.agentId === undefined ? {} : { agentId: input.agentId }),
      });
      return ok(page);
    }
    case 'getReplaySnapshots': {
      const input = data as QueryInput<'getReplaySnapshots'>;
      return ok(
        listSnapshots(db, { sessionId: input.sessionId, ...pageOptions(input), ...range(input) }),
      );
    }
    case 'getMetrics':
      return metrics(db, data as QueryInput<'getMetrics'>);
    case 'getLastAssistantMessage': {
      const input = data as QueryInput<'getLastAssistantMessage'>;
      return ok(lastAssistantMessage(db, input.sessionId, input.agentId));
    }
    case 'getProjectDeletionInfo': {
      const input = data as QueryInput<'getProjectDeletionInfo'>;
      const project = getProject(db, input.projectId);
      if (project === null) return fail(problem('NOT_FOUND'));
      const events = db.sqlite
        .prepare(
          `SELECT COALESCE(sum(s.event_count), 0) FROM sessions s JOIN projects p ON p.id = s.project_ref
            WHERE p.project_id = ?`,
        )
        .pluck()
        .get(input.projectId) as number;
      return ok({
        name: project.name,
        sessionCount: project.sessionCount,
        eventCount: events,
        databaseBytes: databaseFileBytes(db),
      });
    }
    case 'deleteProject': {
      const input = data as QueryInput<'deleteProject'>;
      if (getProject(db, input.projectId) === null) return fail(problem('NOT_FOUND'));
      hooks.beforeDelete();
      // `full`: rewrites the file, which is what REC-15 asks for the user's destructive flow (ingestao.md §6).
      deleteProject(db, input.projectId, { vacuum: 'full' });
      return ok({ outcome: 'deleted' as const });
    }
    case 'getAgentTaskId': {
      const input = data as QueryInput<'getAgentTaskId'>;
      if (getSession(db, input.sessionId) === null) return fail(problem('SESSION_NOT_FOUND'));
      const tasks = withMaterialized(db, input.sessionId, (o) => listTasks(db, input.sessionId, o));
      const task = tasks.find((t) => t.executor === input.agentId && t.task_id !== null);
      return ok(task?.task_id ?? null);
    }
    case 'setNeedsAttention': {
      // QA-230 (RF-19): `applied: false` = no row for the session yet (its first event is not stored).
      const input = data as QueryInput<'setNeedsAttention'>;
      const applied = setSessionLiveState(db, input.sessionId, {
        needsAttention: input.needsAttention,
      });
      return ok({ applied });
    }
    case 'clearHostedAttention': {
      // QA-230: no hosted session survives a restart, so a flag still on at start was left by a crash.
      const ids = db.sqlite
        .prepare(
          `SELECT session_id FROM sessions WHERE origin = 'hosted' AND needs_attention = 1 LIMIT ?`,
        )
        .pluck()
        .all(CLEAR_ATTENTION_MAX) as string[];
      let cleared = 0;
      for (const id of ids) {
        if (setSessionLiveState(db, id, { needsAttention: false })) cleared += 1;
      }
      return ok({ cleared });
    }
  }
}

/** Guards the events of a timeline page before they leave the worker (they come from the database, already masked). */
export function isTimelineEvent(value: unknown): value is NormalizedEvent {
  return NormalizedEventSchema.safeParse(value).success;
}
