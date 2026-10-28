import {
  EVENT_SCHEMA_VERSION,
  dedupKey,
  type JsonObject,
  type NormalizedEvent,
  type ObservedEvent,
  type Usage,
  type UserActionEvent,
} from '@escritorio/contracts';
import type { EventRow, UserActionRow } from './schema/events.ts';

/*
 * Pure mapping between a NormalizedEvent (the contract) and its database rows (docs/dados/modelo.md,
 * "Mapping"). No I/O and no clock: the caller resolves the integer references (session, agent, redact version)
 * and stores `payload` through payload-codec.ts.
 *
 * Round trip (toEventRow -> fromEventRow) is lossless except for three documented normalizations:
 *   1. `ts` comes back as ISO 8601 with milliseconds and `Z` (sub-millisecond digits and `+00:00` are not kept);
 *   2. `agent_type` comes back as the one known for the agent (`agents.agent_type`), which can fill an event
 *      that did not carry it, or differ from an event that carried another value;
 *   3. `project_dir` comes back as the project's `dir` (the spelling of its first event).
 */

/** `agents.agent_id` of the main thread of a session (events without `agent_id`). */
export const MAIN_AGENT_ID = '';

/** Identity of the agent of an event, as stored in `agents` (`agent_id` '' = main thread). */
export interface AgentRef {
  readonly agent_id: string;
  readonly agent_type: string | null;
}

/** `agents.agent_id` column value for an event field: absent (main thread) becomes ''. */
export function agentColumnOf(agentId: string | undefined): string {
  return agentId ?? MAIN_AGENT_ID;
}

/** Event field for an `agents.agent_id` column value: '' (main thread) becomes absent. */
export function agentIdOfColumn(column: string): string | undefined {
  return column === MAIN_AGENT_ID ? undefined : column;
}

/** The {@link AgentRef} an event carries (`agent_type` is NULL when the event does not say). */
export function agentRefOf(event: NormalizedEvent): AgentRef {
  return { agent_id: agentColumnOf(event.agent_id), agent_type: event.agent_type ?? null };
}

export type MappingErrorCode =
  | 'INVALID_TIMESTAMP'
  | 'USAGE_ON_NON_USAGE_EVENT'
  | 'APP_SOURCE_MISMATCH'
  | 'UNSUPPORTED_SCHEMA_VERSION'
  | 'MISSING_USER_ACTION'
  | 'UNEXPECTED_USER_ACTION';

/** The event (or row) cannot be represented; the ingestion counts it as rejected. */
export class MappingError extends Error {
  readonly code: MappingErrorCode;

  constructor(code: MappingErrorCode, message: string) {
    super(message);
    this.name = 'MappingError';
    this.code = code;
  }
}

/** `events` columns of a row not inserted yet (`seq` is assigned by SQLite). */
export type NewEventRow = Omit<EventRow, 'seq'>;
/** `user_actions` columns without `seq` (the id of the event row that was just inserted). */
export type NewUserActionRow = Omit<UserActionRow, 'seq'>;

/** Integer references resolved by the caller before inserting. */
export interface ToEventRowContext {
  readonly session_ref: number;
  readonly agent_ref: number;
  readonly redact_ref: number;
}

export interface EventMapping {
  readonly row: NewEventRow;
  /** Raw payload; store it with `encodePayload` in `event_payloads` under the new `seq`. */
  readonly payload: JsonObject;
  /** Present exactly when `event.kind === 'user_action'`. */
  readonly userAction: NewUserActionRow | null;
}

/**
 * Value of `events.dedup_key`: the contract's {@link dedupKey}, or NULL when it is just `event|<event_id>`
 * (the UNIQUE on `event_id` already covers that identity, so no second index entry is stored).
 * Use it for lookups too (`WHERE dedup_key = ?`, never with NULL).
 */
export function dedupKeyColumn(event: NormalizedEvent): string | null {
  const key = dedupKey(event);
  return key === `event|${event.event_id}` ? null : key;
}

/** `is_interrupt` column: only `tool_error` events report it, in `payload.is_interrupt`. */
function interruptOf(event: NormalizedEvent): 0 | 1 | null {
  if (event.kind !== 'tool_error') return null;
  const flag = event.payload.is_interrupt;
  if (typeof flag !== 'boolean') return null;
  return flag ? 1 : 0;
}

/** Maps a validated, masked, deduplicated event to its rows. Throws {@link MappingError} when it cannot. */
export function toEventRow(event: NormalizedEvent, ctx: ToEventRowContext): EventMapping {
  const ts_ms = Date.parse(event.ts);
  if (!Number.isFinite(ts_ms) || ts_ms < 0) {
    throw new MappingError('INVALID_TIMESTAMP', `event ${event.event_id} has an invalid ts`);
  }
  if ((event.kind === 'user_action') !== (event.source === 'app')) {
    throw new MappingError(
      'APP_SOURCE_MISMATCH',
      `event ${event.event_id}: only user_action events may come from the app`,
    );
  }
  const usage: Usage | undefined = event.usage;
  if (usage !== undefined && event.kind !== 'usage') {
    throw new MappingError(
      'USAGE_ON_NON_USAGE_EVENT',
      `event ${event.event_id}: token usage is only stored for kind "usage"`,
    );
  }
  const row: NewEventRow = {
    event_id: event.event_id,
    dedup_key: dedupKeyColumn(event),
    session_ref: ctx.session_ref,
    agent_ref: ctx.agent_ref,
    kind: event.kind,
    source: event.source,
    ts_ms,
    hook_event_name: event.hook_event_name ?? null,
    tool_use_id: event.tool_use_id ?? null,
    message_id: event.message_id ?? null,
    tool: event.tool ?? null,
    target: event.target ?? null,
    duration_ms: event.duration_ms ?? null,
    spawned_agent_id: event.spawned_agent_id ?? null,
    parent_agent_id: event.parent_agent_id ?? null,
    is_interrupt: interruptOf(event),
    tok_input: usage?.input_tokens ?? null,
    tok_output: usage?.output_tokens ?? null,
    tok_cache_creation: usage?.cache_creation_input_tokens ?? null,
    tok_cache_read: usage?.cache_read_input_tokens ?? null,
    model: usage?.model ?? null,
    schema_version: event.schema_version,
    redact_ref: ctx.redact_ref,
  };
  const userAction: NewUserActionRow | null =
    event.kind === 'user_action'
      ? {
          action: event.action,
          outcome: event.outcome,
          confirmation: event.confirmation,
          content_sha256: event.content_sha256 ?? null,
        }
      : null;
  return { row, payload: event.payload, userAction };
}

/** Values the row alone does not carry: they live in `sessions`, `projects` and `redact_versions`. */
export interface EventRefs {
  /** `sessions.session_id` of `row.session_ref`. */
  readonly session_id: string;
  /** `projects.dir` of the session's project (NULL = no folder). */
  readonly project_dir: string | null;
  /** `redact_versions.version` of `row.redact_ref`. */
  readonly redact_version: string;
}

function usageOf(row: EventRow): Usage | undefined {
  if (
    row.tok_input === null ||
    row.tok_output === null ||
    row.tok_cache_creation === null ||
    row.tok_cache_read === null
  ) {
    return undefined;
  }
  const usage: Usage = {
    input_tokens: row.tok_input,
    output_tokens: row.tok_output,
    cache_creation_input_tokens: row.tok_cache_creation,
    cache_read_input_tokens: row.tok_cache_read,
  };
  if (row.model !== null) usage.model = row.model;
  return usage;
}

/**
 * Rebuilds the NormalizedEvent of a stored row. Absent optional fields stay absent (never `null`), the main
 * thread has no `agent_id`, and `ts` is ISO 8601 with milliseconds and `Z`.
 *
 * @param row         the `events` row
 * @param payload     decoded `event_payloads` content of the same `seq`
 * @param userAction  the `user_actions` row of the same `seq` (required for `kind = 'user_action'`)
 * @param agent       the `agents` row of `row.agent_ref`
 * @param refs        session id, project dir and redact version resolved from the row's references
 */
export function fromEventRow(
  row: EventRow,
  payload: JsonObject,
  userAction: UserActionRow | NewUserActionRow | null,
  agent: AgentRef,
  refs: EventRefs,
): NormalizedEvent {
  if (row.schema_version !== EVENT_SCHEMA_VERSION) {
    throw new MappingError(
      'UNSUPPORTED_SCHEMA_VERSION',
      `event ${row.event_id} has schema_version ${String(row.schema_version)}`,
    );
  }
  const draft: Omit<ObservedEvent, 'kind' | 'source'> = {
    event_id: row.event_id,
    schema_version: EVENT_SCHEMA_VERSION,
    session_id: refs.session_id,
    project_dir: refs.project_dir,
    ts: new Date(row.ts_ms).toISOString(),
    redact_version: refs.redact_version,
    payload,
  };
  const agentId = agentIdOfColumn(agent.agent_id);
  if (agentId !== undefined) draft.agent_id = agentId;
  if (agent.agent_type !== null) draft.agent_type = agent.agent_type;
  if (row.parent_agent_id !== null) draft.parent_agent_id = row.parent_agent_id;
  if (row.spawned_agent_id !== null) draft.spawned_agent_id = row.spawned_agent_id;
  if (row.hook_event_name !== null) draft.hook_event_name = row.hook_event_name;
  if (row.tool_use_id !== null) draft.tool_use_id = row.tool_use_id;
  if (row.message_id !== null) draft.message_id = row.message_id;
  if (row.tool !== null) draft.tool = row.tool;
  if (row.target !== null) draft.target = row.target;
  if (row.duration_ms !== null) draft.duration_ms = row.duration_ms;
  const usage = usageOf(row);
  if (usage !== undefined) draft.usage = usage;

  if (row.kind === 'user_action') {
    if (userAction === null) {
      throw new MappingError(
        'MISSING_USER_ACTION',
        `event ${row.event_id} has no user_actions row`,
      );
    }
    if (row.source !== 'app') {
      throw new MappingError(
        'APP_SOURCE_MISMATCH',
        `event ${row.event_id}: user_action not from app`,
      );
    }
    const event: UserActionEvent = {
      ...draft,
      kind: 'user_action',
      source: 'app',
      action: userAction.action,
      outcome: userAction.outcome,
      confirmation: userAction.confirmation,
    };
    if (userAction.content_sha256 !== null) event.content_sha256 = userAction.content_sha256;
    return event;
  }
  if (userAction !== null) {
    throw new MappingError(
      'UNEXPECTED_USER_ACTION',
      `event ${row.event_id} is not a user_action but has a user_actions row`,
    );
  }
  return { ...draft, kind: row.kind, source: row.source };
}
