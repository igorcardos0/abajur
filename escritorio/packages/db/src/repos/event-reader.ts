import {
  EVENT_KINDS,
  HOSTED_HOOK_DUPLICATE_KINDS,
  type JsonObject,
  type NormalizedEvent,
} from '@escritorio/contracts';
import type Database from 'better-sqlite3';
import type { EscritorioDb } from '../client.ts';
import { MAIN_AGENT_ID, fromEventRow, MappingError, type AgentRef } from '../mapping.ts';
import { PayloadCodecError, decodePayload } from '../payload-codec.ts';
import type { EventRow, UserActionRow } from '../schema/events.ts';
import { RepoError } from './errors.ts';

/*
 * Shared reader of the event log: `events` (+ payload, + user action) of one session, ordered by (ts_ms, seq), keyset
 * paginated, rebuilt into NormalizedEvent. Used by the timeline, the replay and the seek.
 *
 * Query shape (plans checked in docs/dados/modelo.md section 7.1): the session index `idx_events_session_ts`
 * answers `session_ref = ? [AND ts_ms range] ORDER BY ts_ms, seq` without sorting; with an agent filter the planner
 * uses `idx_events_agent_ts`; `kinds` is a residual filter on the session range.
 */

const KIND_SET: ReadonlySet<string> = new Set(EVENT_KINDS);

/** Everything the rows of one session need to become events, resolved once per call. */
export interface SessionContext {
  readonly sqlite: Database.Database;
  readonly ref: number;
  readonly sessionId: string;
  readonly projectDir: string | null;
  readonly agents: Map<number, AgentRef>;
  readonly agentRefByKey: Map<string, number>;
  readonly redact: Map<number, string>;
  /** R29: the session is hosted by the app (`origin = 'hosted'`): see {@link HOSTED_HOOK_DUPLICATES_SQL}. */
  readonly hosted: boolean;
}

const SESSION_SQL = `SELECT s.id AS id, p.dir AS dir, s.origin = 'hosted' AS hosted FROM sessions s
  JOIN projects p ON p.id = s.project_ref WHERE s.session_id = ?`;

/** R29: the hook copies of the main-thread lifecycle of a hosted session (see `HOSTED_HOOK_DUPLICATE_KINDS`). */
const HOSTED_HOOK_DUPLICATES_SQL = `NOT (e.source = 'hook' AND e.kind IN (${HOSTED_HOOK_DUPLICATE_KINDS.map(
  (k) => `'${k}'`,
).join(', ')}))`;
const AGENTS_SQL = 'SELECT id, agent_id, agent_type FROM agents WHERE session_ref = ?';
const AGENT_BY_ID_SQL = 'SELECT agent_id, agent_type, session_ref FROM agents WHERE id = ?';
const REDACT_SQL = 'SELECT id, version FROM redact_versions';

/** Per-handle cache of prepared statements by SQL text (the dynamic filters give a handful of variants). */
const STATEMENTS = new WeakMap<Database.Database, Map<string, Database.Statement>>();

export function prepared(sqlite: Database.Database, sql: string): Database.Statement {
  let byHandle = STATEMENTS.get(sqlite);
  if (byHandle === undefined) {
    byHandle = new Map();
    STATEMENTS.set(sqlite, byHandle);
  }
  let stmt = byHandle.get(sql);
  if (stmt === undefined) {
    stmt = sqlite.prepare(sql);
    byHandle.set(sql, stmt);
  }
  return stmt;
}

/** Session id -> {@link SessionContext}; throws `SESSION_NOT_FOUND`. */
export function sessionContext(db: EscritorioDb, sessionId: string): SessionContext {
  const sqlite = db.sqlite;
  const row = prepared(sqlite, SESSION_SQL).get(sessionId) as
    { id: number; dir: string | null; hosted: number } | undefined;
  if (row === undefined) throw new RepoError('SESSION_NOT_FOUND', 'session not found');
  const agents = new Map<number, AgentRef>();
  const agentRefByKey = new Map<string, number>();
  for (const a of prepared(sqlite, AGENTS_SQL).all(row.id) as {
    id: number;
    agent_id: string;
    agent_type: string | null;
  }[]) {
    agents.set(a.id, { agent_id: a.agent_id, agent_type: a.agent_type });
    agentRefByKey.set(a.agent_id, a.id);
  }
  const redact = new Map<number, string>();
  for (const r of prepared(sqlite, REDACT_SQL).all() as { id: number; version: string }[]) {
    redact.set(r.id, r.version);
  }
  return {
    sqlite,
    ref: row.id,
    sessionId,
    projectDir: row.dir,
    agents,
    agentRefByKey,
    redact,
    hosted: row.hosted === 1,
  };
}

/** `agentId` option -> `agents.id`: `undefined` = no filter, `null` = main thread, string = that agent. */
export function agentFilterRef(
  ctx: SessionContext,
  agentId: string | null | undefined,
): number | null | undefined {
  if (agentId === undefined) return undefined;
  const key = agentId ?? MAIN_AGENT_ID;
  const cached = ctx.agentRefByKey.get(key);
  if (cached !== undefined) return cached;
  const found = prepared(ctx.sqlite, 'SELECT id FROM agents WHERE session_ref = ? AND agent_id = ?')
    .pluck()
    .get(ctx.ref, key) as number | undefined;
  if (found === undefined) return null; // an agent that has no events: empty result
  ctx.agentRefByKey.set(key, found);
  return found;
}

export function checkKinds(kinds: readonly string[] | undefined): void {
  if (kinds === undefined) return;
  for (const kind of kinds) {
    if (!KIND_SET.has(kind)) throw new RepoError('INVALID_ARGUMENT', 'unknown event kind in kinds');
  }
}

export interface EventQuery {
  readonly ctx: SessionContext;
  /** Inclusive range on `ts_ms`. */
  readonly fromMs?: number;
  readonly toMs?: number;
  readonly kinds?: readonly string[];
  /** `agents.id` filter; `null` = filter on an agent that does not exist (empty result). */
  readonly agentRef?: number | null;
  /** Exclusive lower bound in (ts_ms, seq) order. */
  readonly after?: { readonly tsMs: number; readonly seq: number };
  readonly limit: number;
  readonly withPayload: boolean;
}

export interface EventBatch {
  readonly events: NormalizedEvent[];
  /** `ts_ms` and `seq` of the last event returned (cursor position); `null` when empty. */
  readonly last: { readonly tsMs: number; readonly seq: number } | null;
  /** More rows exist after the last one returned. */
  readonly hasMore: boolean;
}

const COLUMNS = `e.seq, e.event_id, e.dedup_key, e.session_ref, e.agent_ref, e.kind, e.source, e.ts_ms,
  e.hook_event_name, e.tool_use_id, e.message_id, e.tool, e.target, e.duration_ms, e.spawned_agent_id,
  e.parent_agent_id, e.is_interrupt, e.tok_input, e.tok_output, e.tok_cache_creation, e.tok_cache_read, e.model,
  e.schema_version, e.redact_ref`;

interface RawRow extends EventRow {
  p_enc: number | null;
  p_data: Uint8Array | null;
  u_action: UserActionRow['action'] | null;
  u_outcome: UserActionRow['outcome'] | null;
  u_confirmation: UserActionRow['confirmation'] | null;
  u_sha: string | null;
}

/** SQL for a filter combination; the parameter order is the order the clauses are appended. */
export function buildEventsSql(q: EventQuery, filters: { agent: boolean; kinds: number }): string {
  const where = ['e.session_ref = ?'];
  if (filters.agent) where.push('e.agent_ref = ?');
  if (q.fromMs !== undefined) where.push('e.ts_ms >= ?');
  if (q.toMs !== undefined) where.push('e.ts_ms <= ?');
  if (filters.kinds > 0)
    where.push(`e.kind IN (${new Array<string>(filters.kinds).fill('?').join(', ')})`);
  if (q.after !== undefined) where.push('(e.ts_ms, e.seq) > (?, ?)');
  if (q.ctx.hosted) where.push(HOSTED_HOOK_DUPLICATES_SQL);
  const payload = q.withPayload
    ? ', p.enc AS p_enc, p.data AS p_data'
    : ', NULL AS p_enc, NULL AS p_data';
  const join = q.withPayload ? 'LEFT JOIN event_payloads p ON p.seq = e.seq' : '';
  return `SELECT ${COLUMNS}${payload},
      u.action AS u_action, u.outcome AS u_outcome, u.confirmation AS u_confirmation, u.content_sha256 AS u_sha
    FROM events e ${join}
    LEFT JOIN user_actions u ON u.seq = e.seq AND e.kind = 'user_action'
    WHERE ${where.join(' AND ')}
    ORDER BY e.ts_ms, e.seq
    LIMIT ?`;
}

function agentOf(ctx: SessionContext, ref: number): AgentRef {
  let agent = ctx.agents.get(ref);
  if (agent === undefined) {
    // An agent created after the context was built (a long iteration while ingestion goes on).
    const row = prepared(ctx.sqlite, AGENT_BY_ID_SQL).get(ref) as
      { agent_id: string; agent_type: string | null; session_ref: number } | undefined;
    if (row?.session_ref !== ctx.ref) {
      throw new RepoError('CORRUPT_EVENT', 'event row points to an agent of another session');
    }
    agent = { agent_id: row.agent_id, agent_type: row.agent_type };
    ctx.agents.set(ref, agent);
  }
  return agent;
}

function redactOf(ctx: SessionContext, ref: number): string {
  let version = ctx.redact.get(ref);
  if (version === undefined) {
    version = prepared(ctx.sqlite, 'SELECT version FROM redact_versions WHERE id = ?')
      .pluck()
      .get(ref) as string | undefined;
    if (version === undefined)
      throw new RepoError('CORRUPT_EVENT', 'event row has no redact version');
    ctx.redact.set(ref, version);
  }
  return version;
}

function toEvent(ctx: SessionContext, row: RawRow, withPayload: boolean): NormalizedEvent {
  let payload: JsonObject = {};
  if (withPayload) {
    if (row.p_enc === null || row.p_data === null) {
      throw new RepoError('CORRUPT_EVENT', `event ${row.event_id} has no payload row`);
    }
    try {
      payload = decodePayload(row.p_enc, row.p_data);
    } catch (cause) {
      if (cause instanceof PayloadCodecError) {
        throw new RepoError(
          'CORRUPT_EVENT',
          `payload of event ${row.event_id} cannot be decoded (${cause.code})`,
          {
            cause,
          },
        );
      }
      throw cause;
    }
  }
  const userAction: UserActionRow | null =
    row.u_action === null || row.u_outcome === null || row.u_confirmation === null
      ? null
      : {
          seq: row.seq,
          action: row.u_action,
          outcome: row.u_outcome,
          confirmation: row.u_confirmation,
          content_sha256: row.u_sha,
        };
  try {
    return fromEventRow(row, payload, userAction, agentOf(ctx, row.agent_ref), {
      session_id: ctx.sessionId,
      project_dir: ctx.projectDir,
      redact_version: redactOf(ctx, row.redact_ref),
    });
  } catch (cause) {
    if (cause instanceof MappingError) {
      throw new RepoError(
        'CORRUPT_EVENT',
        `event ${row.event_id} cannot be rebuilt (${cause.code})`,
        { cause },
      );
    }
    throw cause;
  }
}

/** One keyset page of the session's events in (ts_ms, seq) order, fetching `limit + 1` rows to know `hasMore`. */
export function queryEvents(q: EventQuery): EventBatch {
  if (q.agentRef === null || q.kinds?.length === 0)
    return { events: [], last: null, hasMore: false };
  const agentFilter = q.agentRef !== undefined;
  const kinds = q.kinds ?? [];
  const sql = buildEventsSql(q, { agent: agentFilter, kinds: kinds.length });
  const params: (number | string)[] = [q.ctx.ref];
  if (q.agentRef !== undefined) params.push(q.agentRef);
  if (q.fromMs !== undefined) params.push(q.fromMs);
  if (q.toMs !== undefined) params.push(q.toMs);
  params.push(...kinds);
  if (q.after !== undefined) params.push(q.after.tsMs, q.after.seq);
  params.push(q.limit + 1);

  const rows = prepared(q.ctx.sqlite, sql).all(...params) as RawRow[];
  const hasMore = rows.length > q.limit;
  const count = hasMore ? q.limit : rows.length;
  const events: NormalizedEvent[] = new Array<NormalizedEvent>(count);
  let lastRow: RawRow | null = null;
  for (let i = 0; i < count; i += 1) {
    const row = rows[i];
    if (row === undefined) break;
    events[i] = toEvent(q.ctx, row, q.withPayload);
    lastRow = row;
  }
  return {
    events,
    last: lastRow === null ? null : { tsMs: lastRow.ts_ms, seq: lastRow.seq },
    hasMore,
  };
}

/** Same filters as {@link queryEvents}, counting instead of reading. */
export function countEventRows(q: Omit<EventQuery, 'limit' | 'withPayload' | 'after'>): number {
  if (q.agentRef === null || q.kinds?.length === 0) return 0;
  const kinds = q.kinds ?? [];
  const where = ['e.session_ref = ?'];
  const params: (number | string)[] = [q.ctx.ref];
  if (q.agentRef !== undefined) {
    where.push('e.agent_ref = ?');
    params.push(q.agentRef);
  }
  if (q.fromMs !== undefined) {
    where.push('e.ts_ms >= ?');
    params.push(q.fromMs);
  }
  if (q.toMs !== undefined) {
    where.push('e.ts_ms <= ?');
    params.push(q.toMs);
  }
  if (kinds.length > 0) {
    where.push(`e.kind IN (${new Array<string>(kinds.length).fill('?').join(', ')})`);
    params.push(...kinds);
  }
  if (q.ctx.hosted) where.push(HOSTED_HOOK_DUPLICATES_SQL);
  const sql = `SELECT count(*) FROM events e WHERE ${where.join(' AND ')}`;
  return prepared(q.ctx.sqlite, sql)
    .pluck()
    .get(...params) as number;
}
