import { z } from 'zod';
import { uuidV7 } from './ids.ts';
import { JsonObjectSchema } from './json.ts';

/**
 * Normalized event contract (docs/contratos/eventos.md). Field names are snake_case, like the Claude Code
 * payloads. Our own envelope/event objects are strict; only `payload` (raw third-party data) is tolerant.
 */
export const EVENT_SCHEMA_VERSION = 1;
export const SPOOL_SCHEMA_VERSION = 1;

/** Upper bound of the readable `target` (the full value stays in `payload`). */
export const TARGET_MAX_LENGTH = 1000;

export const EVENT_SOURCES = ['hook', 'sdk', 'transcript', 'app'] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

export const EVENT_KINDS = [
  'session_start',
  'prompt',
  'tool_start',
  'tool_end',
  'tool_error',
  'agent_start',
  'agent_end',
  'notification',
  'permission_request',
  'question',
  'stop',
  'compact',
  'session_end',
  'user_action',
  // v1 addition: token usage of one model message (SDK stream / transcript). See eventos.md Changelog.
  'usage',
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/**
 * R29 (2026-10-29): a session hosted by the app runs the user's own Claude Code hooks too (`settingSources ["user"]`),
 * so the main thread's lifecycle reaches the app twice: from the SDK stream and from the hooks spool. The SDK owns
 * these kinds in a hosted session; the hooks keep what only they see (the tools of the depth-2 subagents). The
 * database hides the hook copies when reading a hosted session and the main does not push them live.
 */
export const HOSTED_HOOK_DUPLICATE_KINDS = [
  'session_start',
  'prompt',
  'stop',
  'permission_request',
  'notification',
  'question',
  'session_end',
] as const;

/** The hook copy of a main-thread lifecycle event (only meaningful for a hosted session). */
export function isHostedHookDuplicate(event: {
  readonly source: string;
  readonly kind: string;
}): boolean {
  return (
    event.source === 'hook' &&
    (HOSTED_HOOK_DUPLICATE_KINDS as readonly string[]).includes(event.kind)
  );
}

/** Actions the user performs through the app (RF-21), carried by `kind: "user_action"` (`source: "app"`). */
export const USER_ACTIONS = [
  'message',
  'pause',
  'resume',
  'stop_agent',
  'stop_session',
  'approve_once',
  'approve_session',
  'deny',
  'answer_question',
  'create_session',
  'set_permission_mode',
  'install_hooks',
  'uninstall_hooks',
  'set_api_key',
  'remove_api_key',
  'delete_project',
] as const;
export type UserAction = (typeof USER_ACTIONS)[number];

/** Outcome of a user action, as recorded in the audit trail (SR-034, SR-040). */
export const USER_ACTION_OUTCOMES = [
  'queued',
  'delivered',
  'unconfirmed',
  'failed',
  'applied',
  'cancelled',
  'rejected',
] as const;

// Structural field formats (SR-064). A value that fails its format is treated as free text: the
// normalizer leaves it only in `payload` instead of promoting it to a structural field.
export const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
export const AGENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const TOOL_USE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const MESSAGE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const HOOK_EVENT_NAME_PATTERN = /^[A-Z][A-Za-z]{1,63}$/;
export const TOOL_NAME_PATTERN = /^[A-Za-z0-9_.:-]{1,256}$/;

export const SessionIdSchema = z.string().regex(SESSION_ID_PATTERN);
export const AgentIdSchema = z.string().regex(AGENT_ID_PATTERN);
export const ToolUseIdSchema = z.string().regex(TOOL_USE_ID_PATTERN);

/** ISO 8601 UTC with `Z` (no offset), millisecond precision optional. */
export const UtcTimestampSchema = z.iso.datetime({ offset: false, local: false });

export const UsageSchema = z.strictObject({
  input_tokens: z.int().nonnegative(),
  output_tokens: z.int().nonnegative(),
  cache_creation_input_tokens: z.int().nonnegative(),
  cache_read_input_tokens: z.int().nonnegative(),
  model: z.string().min(1).max(128).optional(),
});
export type Usage = z.infer<typeof UsageSchema>;

/** Envelope written by the native observation hook, one JSON object per spool line. */
export const SpoolLineSchema = z.strictObject({
  schema_version: z.literal(SPOOL_SCHEMA_VERSION),
  event_id: uuidV7,
  spool_ts: UtcTimestampSchema,
  source: z.literal('hook'),
  redact_version: z.string().min(1).max(64),
  project_dir: z.string().min(1).max(4096).nullable(),
  payload: JsonObjectSchema,
});
export type SpoolLine = z.infer<typeof SpoolLineSchema>;

/**
 * Why the hook could not write the payload (v1.1, lead-backend). The hook never writes the raw stdin in these
 * cases (SR-005/SR-061): `invalid_json` (stdin is not JSON), `not_object` (JSON but not an object), `too_big`
 * (stdin above the hook limit), `redact_failed` (the hook's redact threw or ran out of time).
 */
export const SPOOL_PAYLOAD_ERRORS = [
  'invalid_json',
  'not_object',
  'too_big',
  'redact_failed',
] as const;
export type SpoolPayloadError = (typeof SPOOL_PAYLOAD_ERRORS)[number];

/** Structural fields the hook could still read before the failure (SR-005); each one is optional. */
export const SpoolSalvagedMetaSchema = z.strictObject({
  session_id: z.string().regex(SESSION_ID_PATTERN).optional(),
  hook_event_name: z.string().regex(HOOK_EVENT_NAME_PATTERN).optional(),
  tool_name: z.string().regex(TOOL_NAME_PATTERN).optional(),
  agent_id: z.string().regex(AGENT_ID_PATTERN).optional(),
  agent_type: z.string().max(256).optional(),
  tool_use_id: z.string().regex(TOOL_USE_ID_PATTERN).optional(),
});

/**
 * Metadata-only spool line (v1.1): same envelope, `payload: null`, the error code and the stdin size. Never the
 * stdin content. `meta` carries what the hook salvaged; without a valid `session_id` the ingestor quarantines it.
 */
export const SpoolErrorLineSchema = z.strictObject({
  schema_version: z.literal(SPOOL_SCHEMA_VERSION),
  event_id: uuidV7,
  spool_ts: UtcTimestampSchema,
  source: z.literal('hook'),
  redact_version: z.string().min(1).max(64),
  project_dir: z.string().min(1).max(4096).nullable(),
  payload: z.null(),
  payload_error: z.enum(SPOOL_PAYLOAD_ERRORS),
  stdin_bytes: z.int().nonnegative(),
  meta: SpoolSalvagedMetaSchema.optional(),
});
export type SpoolErrorLine = z.infer<typeof SpoolErrorLineSchema>;

/** Any valid spool line: full payload or metadata-only. */
export const AnySpoolLineSchema = z.union([SpoolLineSchema, SpoolErrorLineSchema]);
export type AnySpoolLine = z.infer<typeof AnySpoolLineSchema>;

const baseShape = {
  /** UUIDv7 generated at the origin; never derived from content; stable across reprocessing (SR-006). */
  event_id: uuidV7,
  schema_version: z.literal(EVENT_SCHEMA_VERSION),
  source: z.enum(EVENT_SOURCES),
  session_id: SessionIdSchema,
  project_dir: z.string().min(1).max(4096).nullable(),
  /** Absent on the main thread of a session. */
  agent_id: AgentIdSchema.optional(),
  /** May be "" (Claude Code internal agent, e.g. /compact summarizer). */
  agent_type: z.string().max(256).optional(),
  parent_agent_id: AgentIdSchema.optional(),
  /** v1 addition: id of the agent launched by an `Agent` tool call (from `tool_response.agentId` / SDK task). */
  spawned_agent_id: AgentIdSchema.optional(),
  hook_event_name: z.string().regex(HOOK_EVENT_NAME_PATTERN).optional(),
  tool_use_id: ToolUseIdSchema.optional(),
  /** v1 addition: model message id for `usage` events (dedup across SDK frames / transcript lines). */
  message_id: z.string().regex(MESSAGE_ID_PATTERN).optional(),
  tool: z.string().regex(TOOL_NAME_PATTERN).optional(),
  /** Readable target: file, command, pattern, URL, subagent_type, question. Not masked here (redact runs later). */
  target: z.string().max(TARGET_MAX_LENGTH).optional(),
  ts: UtcTimestampSchema,
  duration_ms: z.int().nonnegative().optional(),
  /** "Unavailable" is absence, never an estimate. */
  usage: UsageSchema.optional(),
  redact_version: z.string().min(1).max(64),
  /** Raw payload for the panel (tolerant; JSON-only, prototype keys removed). */
  payload: JsonObjectSchema,
};

const NON_ACTION_KINDS = EVENT_KINDS.filter(
  (k): k is Exclude<EventKind, 'user_action'> => k !== 'user_action',
);

export const ObservedEventSchema = z.strictObject({
  ...baseShape,
  kind: z.enum(NON_ACTION_KINDS),
});

export const UserActionEventSchema = z.strictObject({
  ...baseShape,
  kind: z.literal('user_action'),
  source: z.literal('app'),
  action: z.enum(USER_ACTIONS),
  outcome: z.enum(USER_ACTION_OUTCOMES),
  /** How the action was confirmed (REC-13): app card, native dialog or none. */
  confirmation: z.enum(['none', 'card', 'native_dialog']),
  /** SHA-256 (hex) of the content the action carried (message text, displayed tool input); never the text. */
  content_sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});

export const NormalizedEventSchema = z.discriminatedUnion('kind', [
  ObservedEventSchema,
  UserActionEventSchema,
]);
export type NormalizedEvent = z.infer<typeof NormalizedEventSchema>;
export type ObservedEvent = z.infer<typeof ObservedEventSchema>;
export type UserActionEvent = z.infer<typeof UserActionEventSchema>;

/** Claude Code hook event equivalent to each tool/agent kind, used by {@link dedupKey} for SDK/transcript events. */
const KIND_PHASE: Partial<Record<EventKind, string>> = {
  tool_start: 'PreToolUse',
  question: 'PreToolUse',
  tool_end: 'PostToolUse',
  tool_error: 'PostToolUseFailure',
  permission_request: 'PermissionRequest',
};

/**
 * Cross-source deduplication key (REC-07 / SR-043):
 * - with `tool_use_id`: `tool|<session_id>|<tool_use_id>|<hook_event_name>` (SDK/transcript events use the
 *   equivalent hook event of their kind, e.g. `tool_start` -> `PreToolUse`);
 * - `agent_start` / `agent_end` with `agent_id`: `agent|<session_id>|<agent_id>|<kind>`;
 * - `usage` with `message_id`: `usage|<session_id>|<message_id>` (the SDK and the transcript repeat the same
 *   message usage once per content block);
 * - `session_start` from the SDK: `sdk-init|<session_id>` (system/init repeats every turn);
 * - otherwise there is no cross-source identity: `event|<event_id>` (dedup only within a source, by `event_id`).
 */
export function dedupKey(e: NormalizedEvent): string {
  if (e.tool_use_id !== undefined && e.kind !== 'agent_start' && e.kind !== 'agent_end') {
    const phase = e.hook_event_name ?? KIND_PHASE[e.kind] ?? e.kind;
    return `tool|${e.session_id}|${e.tool_use_id}|${phase}`;
  }
  if ((e.kind === 'agent_start' || e.kind === 'agent_end') && e.agent_id !== undefined) {
    return `agent|${e.session_id}|${e.agent_id}|${e.kind}`;
  }
  if (e.kind === 'usage' && e.message_id !== undefined) {
    return `usage|${e.session_id}|${e.message_id}`;
  }
  if (e.kind === 'session_start' && e.source === 'sdk') {
    // The SDK re-emits system/init at every turn in streaming input mode (spike g4).
    return `sdk-init|${e.session_id}`;
  }
  return `event|${e.event_id}`;
}
