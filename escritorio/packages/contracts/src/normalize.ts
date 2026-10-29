import {
  AGENT_ID_PATTERN,
  EVENT_SCHEMA_VERSION,
  HOOK_EVENT_NAME_PATTERN,
  MESSAGE_ID_PATTERN,
  NormalizedEventSchema,
  SESSION_ID_PATTERN,
  SpoolErrorLineSchema,
  SpoolLineSchema,
  TARGET_MAX_LENGTH,
  TOOL_NAME_PATTERN,
  TOOL_USE_ID_PATTERN,
  UtcTimestampSchema,
  type EventKind,
  type EventSource,
  type NormalizedEvent,
  type SpoolErrorLine,
  type Usage,
} from './events.ts';
import { isUuidV7, uuidv7 } from './ids.ts';
import { isJsonObject, toSafeJson, type JsonObject, type JsonValue } from './json.ts';

/**
 * Pure normalizers: raw hook payload / spool line / SDK message / transcript line -> NormalizedEvent[].
 * They extract and validate the structural fields (SR-064) and never mask anything: `redact` runs later
 * (packages/core, O1). Unknown input returns a typed error, never throws and never drops data silently.
 */

export const NORMALIZE_ERROR_CODES = [
  'INVALID_JSON',
  'INVALID_ENVELOPE',
  'INVALID_META',
  'PAYLOAD_NOT_JSON',
  'PAYLOAD_TOO_DEEP',
  'NOT_AN_OBJECT',
  'MISSING_SESSION_ID',
  'UNSUPPORTED_HOOK_EVENT',
  'UNKNOWN_SDK_MESSAGE',
  'UNKNOWN_TRANSCRIPT_LINE',
  'INVALID_EVENT',
  // v1.1: metadata-only spool line without enough salvaged fields to become an event (quarantine it).
  'SPOOL_PAYLOAD_ERROR',
] as const;
export type NormalizeErrorCode = (typeof NORMALIZE_ERROR_CODES)[number];

export type NormalizeResult =
  | {
      readonly ok: true;
      readonly events: NormalizedEvent[];
      /** Set when the input is known and intentionally produces no event (e.g. `rate_limit_event`). */
      readonly skipped?: string;
    }
  | {
      readonly ok: false;
      readonly code: NormalizeErrorCode;
      /** Field path or reason only: never content from the payload. */
      readonly detail?: string;
    };

export interface HookMeta {
  /** UUIDv7 generated at the origin (spool envelope or SDK host). */
  readonly event_id: string;
  /** ISO UTC receipt time (hook payloads carry no timestamp). */
  readonly ts: string;
  readonly redact_version: string;
  readonly project_dir: string | null;
  /** `hook` for the spool; `sdk` for programmatic SDK hook callbacks (same payload shape). */
  readonly source?: Extract<EventSource, 'hook' | 'sdk'>;
}

export interface StreamMeta {
  /** ISO UTC receipt time; used when the message has no timestamp of its own. */
  readonly ts: string;
  readonly redact_version: string;
  readonly project_dir: string | null;
  /** UUIDv7 factory (one id per derived event). Defaults to {@link uuidv7}. */
  readonly newEventId?: () => string;
}

export interface TranscriptMeta extends StreamMeta {
  /** From `<session>/subagents/agent-<id>.meta.json` (`parentAgentId`), when known. */
  readonly parent_agent_id?: string;
}

/** Hook event -> kind. Events outside this table return `UNSUPPORTED_HOOK_EVENT`. */
export const HOOK_EVENT_KIND: Readonly<Record<string, EventKind>> = Object.freeze({
  SessionStart: 'session_start',
  UserPromptSubmit: 'prompt',
  PreToolUse: 'tool_start',
  PostToolUse: 'tool_end',
  PostToolUseFailure: 'tool_error',
  SubagentStart: 'agent_start',
  SubagentStop: 'agent_end',
  Notification: 'notification',
  PermissionRequest: 'permission_request',
  Stop: 'stop',
  StopFailure: 'stop',
  PreCompact: 'compact',
  PostCompact: 'compact',
  SessionEnd: 'session_end',
});

/** SDK stream messages that are known and carry nothing for the event model. */
const SDK_SKIPPED_TYPES: ReadonlySet<string> = new Set([
  'rate_limit_event',
  'command_lifecycle',
  'stream_event',
  'tool_progress',
  'auth_status',
  'tool_use_summary',
  'prompt_suggestion',
]);

const ASK_USER_QUESTION = 'AskUserQuestion';
const AGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);
const SDK_AGENT_TASK_ID = /^a[0-9a-f]{16}$/;

type Draft = Omit<NormalizedEvent, 'schema_version' | 'kind' | 'payload'> & {
  kind: Exclude<EventKind, 'user_action'>;
  payload: JsonObject;
};

function fail(code: NormalizeErrorCode, detail?: string): NormalizeResult {
  return detail === undefined ? { ok: false, code } : { ok: false, code, detail };
}

function str(obj: JsonObject, key: string): string | undefined {
  const v = obj[key];
  return typeof v === 'string' ? v : undefined;
}

function matching(value: string | undefined, pattern: RegExp): string | undefined {
  return value !== undefined && pattern.test(value) ? value : undefined;
}

function nonNegativeInt(value: JsonValue | undefined): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** Truncates without splitting a surrogate pair; adds an ellipsis when cut. */
export function truncateTarget(text: string, max = TARGET_MAX_LENGTH): string {
  if (text.length <= max) return text;
  let cut = max - 1;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return `${text.slice(0, cut)}…`;
}

/** Readable target of a tool call (RF-10): file, command, pattern, URL, subagent_type, question. */
export function extractTarget(
  tool: string | undefined,
  input: JsonValue | undefined,
): string | undefined {
  if (tool === undefined || !isJsonObject(input)) return undefined;
  let value: string | undefined;
  if (tool === ASK_USER_QUESTION) {
    const questions = input.questions;
    const first = Array.isArray(questions) ? questions[0] : undefined;
    value = isJsonObject(first) ? str(first, 'question') : undefined;
  } else if (AGENT_TOOLS.has(tool)) {
    value = str(input, 'subagent_type') ?? str(input, 'description');
  } else {
    for (const key of [
      'file_path',
      'notebook_path',
      'command',
      'pattern',
      'url',
      'query',
      'skill',
      'path',
    ]) {
      value = str(input, key);
      if (value !== undefined) break;
    }
  }
  return value === undefined || value === '' ? undefined : truncateTarget(value);
}

function validMeta(meta: {
  ts: string;
  redact_version: string;
  project_dir: string | null;
}): boolean {
  return (
    UtcTimestampSchema.safeParse(meta.ts).success &&
    typeof meta.redact_version === 'string' &&
    meta.redact_version.length > 0 &&
    meta.redact_version.length <= 64 &&
    (meta.project_dir === null ||
      (typeof meta.project_dir === 'string' && meta.project_dir.length > 0))
  );
}

function finalize(drafts: Draft[], skipped?: string): NormalizeResult {
  const events: NormalizedEvent[] = [];
  for (const draft of drafts) {
    const candidate: Record<string, unknown> = { schema_version: EVENT_SCHEMA_VERSION };
    for (const [key, value] of Object.entries(draft))
      if (value !== undefined) candidate[key] = value;
    const parsed = NormalizedEventSchema.safeParse(candidate);
    if (!parsed.success) {
      return fail(
        'INVALID_EVENT',
        parsed.error.issues.map((i) => i.path.join('.') || i.code).join(','),
      );
    }
    events.push(parsed.data);
  }
  return skipped === undefined ? { ok: true, events } : { ok: true, events, skipped };
}

function safeObject(
  input: unknown,
): { ok: true; value: JsonObject } | { ok: false; result: NormalizeResult } {
  const safe = toSafeJson(input);
  if (!safe.ok) return { ok: false, result: fail(safe.code) };
  if (!isJsonObject(safe.value)) return { ok: false, result: fail('NOT_AN_OBJECT') };
  return { ok: true, value: safe.value };
}

// ---------------------------------------------------------------------------------------------- hooks

/** Normalizes a Claude Code hook payload (stdin of a `command` hook, or input of an SDK hook callback). */
export function normalizeHookPayload(payload: unknown, meta: HookMeta): NormalizeResult {
  if (!isUuidV7(meta.event_id) || !validMeta(meta)) return fail('INVALID_META');
  const safe = safeObject(payload);
  if (!safe.ok) return safe.result;
  const p = safe.value;

  const sessionId = matching(str(p, 'session_id'), SESSION_ID_PATTERN);
  if (sessionId === undefined) return fail('MISSING_SESSION_ID', 'session_id');
  const hookEvent = matching(str(p, 'hook_event_name'), HOOK_EVENT_NAME_PATTERN);
  if (hookEvent === undefined) return fail('UNSUPPORTED_HOOK_EVENT', 'hook_event_name');
  const mapped = HOOK_EVENT_KIND[hookEvent];
  if (mapped === undefined || mapped === 'user_action')
    return fail('UNSUPPORTED_HOOK_EVENT', hookEvent);

  const tool = matching(str(p, 'tool_name'), TOOL_NAME_PATTERN);
  let kind: Draft['kind'] = mapped;
  if (hookEvent === 'PreToolUse' && tool === ASK_USER_QUESTION) kind = 'question';

  let target = extractTarget(tool, p.tool_input);
  if (hookEvent === 'Notification') target = str(p, 'notification_type');

  let spawned: string | undefined;
  const response = p.tool_response;
  if (tool !== undefined && AGENT_TOOLS.has(tool) && isJsonObject(response)) {
    spawned = matching(str(response, 'agentId'), AGENT_ID_PATTERN);
  }

  const agentType = str(p, 'agent_type');
  return finalize([
    {
      event_id: meta.event_id,
      source: meta.source ?? 'hook',
      session_id: sessionId,
      project_dir: meta.project_dir,
      agent_id: matching(str(p, 'agent_id'), AGENT_ID_PATTERN),
      agent_type: agentType !== undefined && agentType.length <= 256 ? agentType : undefined,
      spawned_agent_id: spawned,
      kind,
      hook_event_name: hookEvent,
      tool_use_id: matching(str(p, 'tool_use_id'), TOOL_USE_ID_PATTERN),
      tool,
      target,
      ts: meta.ts,
      duration_ms: nonNegativeInt(p.duration_ms),
      redact_version: meta.redact_version,
      payload: p,
    },
  ]);
}

/**
 * Metadata-only spool line (v1.1): becomes an event with the salvaged structural fields and a payload that only says
 * the content was omitted (never any stdin byte). Without a salvaged `session_id` + `hook_event_name` there is no
 * event to attach it to, so the result is `SPOOL_PAYLOAD_ERROR` (the ingestor counts and quarantines it).
 */
function normalizeSpoolErrorLine(e: SpoolErrorLine): NormalizeResult {
  const salvaged = e.meta;
  if (salvaged?.session_id === undefined || salvaged.hook_event_name === undefined) {
    return fail('SPOOL_PAYLOAD_ERROR', e.payload_error);
  }
  const structural: JsonObject = {};
  for (const [key, value] of Object.entries(salvaged)) {
    if (value !== undefined) structural[key] = value;
  }
  const result = normalizeHookPayload(structural, {
    event_id: e.event_id,
    ts: e.spool_ts,
    redact_version: e.redact_version,
    project_dir: e.project_dir,
    source: 'hook',
  });
  if (!result.ok) return result;
  const omitted: JsonObject = {
    payload_omitted: true,
    payload_error: e.payload_error,
    stdin_bytes: e.stdin_bytes,
  };
  const events: NormalizedEvent[] = [];
  for (const event of result.events) {
    const parsed = NormalizedEventSchema.safeParse({ ...event, payload: omitted });
    if (!parsed.success) {
      return fail(
        'INVALID_EVENT',
        parsed.error.issues.map((i) => i.path.join('.') || i.code).join(','),
      );
    }
    events.push(parsed.data);
  }
  return { ok: true, events };
}

/** Validates one spool line (string or already parsed) and normalizes its hook payload. */
export function normalizeSpoolLine(line: unknown): NormalizeResult {
  let raw: unknown = line;
  if (typeof line === 'string') {
    try {
      raw = JSON.parse(line);
    } catch {
      return fail('INVALID_JSON');
    }
  }
  const safe = safeObject(raw);
  if (!safe.ok) return safe.result;
  if (safe.value.payload === null) {
    const errorLine = SpoolErrorLineSchema.safeParse(safe.value);
    if (!errorLine.success) {
      return fail(
        'INVALID_ENVELOPE',
        errorLine.error.issues.map((i) => i.path.join('.') || i.code).join(','),
      );
    }
    return normalizeSpoolErrorLine(errorLine.data);
  }
  const envelope = SpoolLineSchema.safeParse(safe.value);
  if (!envelope.success) {
    return fail(
      'INVALID_ENVELOPE',
      envelope.error.issues.map((i) => i.path.join('.') || i.code).join(','),
    );
  }
  const e = envelope.data;
  return normalizeHookPayload(e.payload, {
    event_id: e.event_id,
    ts: e.spool_ts,
    redact_version: e.redact_version,
    project_dir: e.project_dir,
    source: 'hook',
  });
}

// ------------------------------------------------------------------------------------------------ SDK

function readUsage(raw: JsonValue | undefined, model: string | undefined): Usage | undefined {
  if (!isJsonObject(raw)) return undefined;
  const input = nonNegativeInt(raw.input_tokens);
  const output = nonNegativeInt(raw.output_tokens);
  if (input === undefined || output === undefined) return undefined;
  const usage: Usage = {
    input_tokens: input,
    output_tokens: output,
    cache_creation_input_tokens: nonNegativeInt(raw.cache_creation_input_tokens) ?? 0,
    cache_read_input_tokens: nonNegativeInt(raw.cache_read_input_tokens) ?? 0,
  };
  if (model !== undefined && model.length > 0 && model.length <= 128) usage.model = model;
  return usage;
}

function blocks(message: JsonValue | undefined): JsonObject[] {
  if (!isJsonObject(message)) return [];
  const content = message.content;
  return Array.isArray(content) ? content.filter(isJsonObject) : [];
}

interface StreamCommon {
  session_id: string;
  project_dir: string | null;
  redact_version: string;
  ts: string;
  agent_id: string | undefined;
  agent_type: string | undefined;
}

/**
 * Normalizes one message of the Agent SDK stream (`query()` output). The SDK types are not imported:
 * this reads the subset used, tolerantly. See docs/contratos/eventos.md for the mapping table.
 */
export function normalizeSdkMessage(message: unknown, meta: StreamMeta): NormalizeResult {
  if (!validMeta(meta)) return fail('INVALID_META');
  const newId = meta.newEventId ?? uuidv7;
  const safe = safeObject(message);
  if (!safe.ok) return safe.result;
  const m = safe.value;
  const type = str(m, 'type');
  if (type === undefined) return fail('UNKNOWN_SDK_MESSAGE', 'type');
  if (SDK_SKIPPED_TYPES.has(type)) return { ok: true, events: [], skipped: type };

  const sessionId = matching(str(m, 'session_id'), SESSION_ID_PATTERN);
  if (sessionId === undefined) return fail('MISSING_SESSION_ID', 'session_id');
  const subagentType = str(m, 'subagent_type');
  const common: StreamCommon = {
    session_id: sessionId,
    project_dir: meta.project_dir,
    redact_version: meta.redact_version,
    ts: meta.ts,
    agent_id: matching(str(m, 'agent_id'), AGENT_ID_PATTERN),
    agent_type: subagentType !== undefined && subagentType.length <= 256 ? subagentType : undefined,
  };
  const draft = (kind: Draft['kind'], payload: JsonObject, extra: Partial<Draft> = {}): Draft => ({
    event_id: newId(),
    source: 'sdk',
    ...common,
    kind,
    payload,
    ...extra,
  });
  const wrapper = (block: JsonObject): JsonObject => {
    const out: JsonObject = { block };
    for (const key of ['uuid', 'parent_tool_use_id', 'agent_id', 'subagent_type']) {
      const v = m[key];
      if (v !== undefined) out[key] = v;
    }
    return out;
  };

  /**
   * C-18 (2026-10-28): the input of a `tool_use` goes to `payload.tool_input`, the key of the `PreToolUse` payload of
   * the hooks that the consumers read (the description and briefing of an `Agent` call, the command of a `Bash`); the
   * block keeps `type`, `id` and `name`. Moved, not copied: the payload does not grow.
   */
  const toolUseWrapper = (block: JsonObject): JsonObject => {
    const { input, ...rest } = block;
    const out = wrapper(rest);
    if (input !== undefined) out.tool_input = input;
    return out;
  };

  switch (type) {
    case 'assistant': {
      const msg = m.message;
      const drafts: Draft[] = [];
      for (const b of blocks(msg)) {
        if (str(b, 'type') !== 'tool_use') continue;
        const tool = matching(str(b, 'name'), TOOL_NAME_PATTERN);
        drafts.push(
          draft(tool === ASK_USER_QUESTION ? 'question' : 'tool_start', toolUseWrapper(b), {
            tool_use_id: matching(str(b, 'id'), TOOL_USE_ID_PATTERN),
            tool,
            target: extractTarget(tool, b.input),
          }),
        );
      }
      if (isJsonObject(msg)) {
        const usage = readUsage(msg.usage, str(msg, 'model'));
        if (usage) {
          drafts.push(
            draft('usage', m, { usage, message_id: matching(str(msg, 'id'), MESSAGE_ID_PATTERN) }),
          );
        }
      }
      return finalize(drafts, drafts.length === 0 ? 'assistant_without_tool_or_usage' : undefined);
    }
    case 'user': {
      const drafts: Draft[] = [];
      for (const b of blocks(m.message)) {
        if (str(b, 'type') !== 'tool_result') continue;
        drafts.push(
          draft(b.is_error === true ? 'tool_error' : 'tool_end', wrapper(b), {
            tool_use_id: matching(str(b, 'tool_use_id'), TOOL_USE_ID_PATTERN),
          }),
        );
      }
      // Plain user text (the host's own prompt echo, "[Request interrupted by user]") is not an event:
      // the prompt is recorded by the app as user_action and by the UserPromptSubmit hook.
      return finalize(drafts, drafts.length === 0 ? 'user_text' : undefined);
    }
    case 'result':
      // usage/modelUsage/total_cost_usd of `result` are cumulative per session (spike g4): kept only in the
      // payload, never in `usage`, so per-message usage events are not double counted.
      return finalize([draft('stop', m, { duration_ms: nonNegativeInt(m.duration_ms) })]);
    case 'system':
      return normalizeSdkSystem(m, str(m, 'subtype'), draft);
    default:
      return fail('UNKNOWN_SDK_MESSAGE', type);
  }
}

function normalizeSdkSystem(
  m: JsonObject,
  subtype: string | undefined,
  draft: (kind: Draft['kind'], payload: JsonObject, extra?: Partial<Draft>) => Draft,
): NormalizeResult {
  switch (subtype) {
    case 'init':
      // Repeated at every turn in streaming input mode (spike g4): see dedupKey.
      return finalize([draft('session_start', m)]);
    case 'compact_boundary':
      return finalize([draft('compact', m)]);
    case 'notification':
      return finalize([draft('notification', m, { target: truncateOptional(str(m, 'key')) })]);
    case 'permission_denied':
      return finalize([
        draft('tool_error', m, {
          tool_use_id: matching(str(m, 'tool_use_id'), TOOL_USE_ID_PATTERN),
          tool: matching(str(m, 'tool_name'), TOOL_NAME_PATTERN),
          agent_id: matching(str(m, 'agent_id'), AGENT_ID_PATTERN),
        }),
      ]);
    case 'task_started': {
      const taskType = str(m, 'task_type');
      const subagentType = str(m, 'subagent_type');
      if (taskType !== 'local_agent' && subagentType === undefined) {
        return { ok: true, events: [], skipped: `task_started:${taskType ?? 'unknown'}` };
      }
      return finalize([
        draft('agent_start', m, {
          agent_id: matching(str(m, 'task_id'), AGENT_ID_PATTERN),
          agent_type:
            subagentType !== undefined && subagentType.length <= 256 ? subagentType : undefined,
          parent_agent_id: matching(str(m, 'parent_task_id'), AGENT_ID_PATTERN),
          tool_use_id: matching(str(m, 'tool_use_id'), TOOL_USE_ID_PATTERN),
          target: truncateOptional(subagentType),
        }),
      ]);
    }
    case 'task_notification': {
      const taskId = str(m, 'task_id');
      if (taskId === undefined || !SDK_AGENT_TASK_ID.test(taskId)) {
        return { ok: true, events: [], skipped: 'task_notification:non_agent' };
      }
      const usage = m.usage;
      return finalize([
        draft('agent_end', m, {
          agent_id: taskId,
          agent_type: undefined,
          tool_use_id: matching(str(m, 'tool_use_id'), TOOL_USE_ID_PATTERN),
          duration_ms: isJsonObject(usage) ? nonNegativeInt(usage.duration_ms) : undefined,
        }),
      ]);
    }
    default:
      // Other system subtypes (hook_*, status, thinking_tokens, task_progress, task_updated, ...) are
      // known SDK lifecycle frames with nothing for the event model.
      return { ok: true, events: [], skipped: `system:${subtype ?? 'unknown'}` };
  }
}

function truncateOptional(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : truncateTarget(value);
}

/**
 * Normalizes a `canUseTool` request of a hosted session into `permission_request` (or `question` for
 * `AskUserQuestion`). `requestId`/`toolUseID` come from the SDK callback options.
 */
export function normalizeSdkPermissionRequest(
  request: {
    readonly session_id: string;
    readonly toolName: string;
    readonly input: unknown;
    readonly toolUseID?: string;
    readonly requestId?: string;
    readonly agentID?: string | null;
  },
  meta: StreamMeta,
): NormalizeResult {
  if (!validMeta(meta)) return fail('INVALID_META');
  const sessionId = matching(request.session_id, SESSION_ID_PATTERN);
  if (sessionId === undefined) return fail('MISSING_SESSION_ID', 'session_id');
  const safe = safeObject({
    toolName: request.toolName,
    input: request.input,
    toolUseID: request.toolUseID ?? null,
    requestId: request.requestId ?? null,
    agentID: request.agentID ?? null,
  });
  if (!safe.ok) return safe.result;
  const tool = matching(request.toolName, TOOL_NAME_PATTERN);
  return finalize([
    {
      event_id: (meta.newEventId ?? uuidv7)(),
      source: 'sdk',
      session_id: sessionId,
      project_dir: meta.project_dir,
      agent_id: matching(request.agentID ?? undefined, AGENT_ID_PATTERN),
      kind: tool === ASK_USER_QUESTION ? 'question' : 'permission_request',
      tool_use_id: matching(request.toolUseID, TOOL_USE_ID_PATTERN),
      tool,
      target: extractTarget(tool, safe.value.input),
      ts: meta.ts,
      redact_version: meta.redact_version,
      payload: safe.value,
    },
  ]);
}

/**
 * Why a hosted session ended (O2-BE-03e.2, P-7). The SDK stream has no end-of-session message, so the session host
 * reports it: `stopped` (the user stopped it and the SDK finished), `forced` (the SDK did not finish within the stop
 * grace and was killed), `ended` (the SDK iterator ended or failed on its own, or the host crashed) and `host_exited`
 * (the host process went away without reporting it; sent by the main's manager as a fallback).
 */
export const SDK_SESSION_END_REASONS = ['stopped', 'forced', 'ended', 'host_exited'] as const;
export type SdkSessionEndReason = (typeof SDK_SESSION_END_REASONS)[number];

/**
 * USO-08: the optional `payload.error_code` of a `session_end`: a stable problem code (SCREAMING_SNAKE_CASE, e.g.
 * `AUTH_REQUIRED` when the Claude Code of the session has no login). A code only, never a message.
 */
export const SESSION_END_ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

/**
 * Builds the `session_end` of a hosted session (main thread: no `agent_id`). The payload is `{ reason }` and, when the
 * session ended because of a known problem, `error_code` (USO-08): nothing of the session content. Deduplication
 * stays `event|<event_id>` (see docs/contratos/eventos.md): the producers send one per session.
 */
export function normalizeSdkSessionEnd(
  input: {
    readonly session_id: string;
    readonly reason: SdkSessionEndReason;
    readonly error_code?: string;
  },
  meta: StreamMeta,
): NormalizeResult {
  if (!validMeta(meta)) return fail('INVALID_META');
  const sessionId =
    typeof input.session_id === 'string'
      ? matching(input.session_id, SESSION_ID_PATTERN)
      : undefined;
  if (sessionId === undefined) return fail('MISSING_SESSION_ID', 'session_id');
  const reason = input.reason;
  if (!(SDK_SESSION_END_REASONS as readonly unknown[]).includes(reason)) {
    return fail('INVALID_EVENT', 'reason');
  }
  const errorCode = input.error_code;
  if (
    errorCode !== undefined &&
    (typeof errorCode !== 'string' ||
      errorCode.length > 64 ||
      !SESSION_END_ERROR_CODE_PATTERN.test(errorCode))
  ) {
    return fail('INVALID_EVENT', 'error_code');
  }
  return finalize([
    {
      event_id: (meta.newEventId ?? uuidv7)(),
      source: 'sdk',
      session_id: sessionId,
      project_dir: meta.project_dir,
      kind: 'session_end',
      ts: meta.ts,
      redact_version: meta.redact_version,
      payload: errorCode === undefined ? { reason } : { reason, error_code: errorCode },
    },
  ]);
}

/** Longest prompt text (UTF-16 code units) a `prompt` event of a hosted session carries; a longer one is refused. */
export const SDK_PROMPT_MAX_LENGTH = 65_536;

/**
 * USO-04: one user prompt of a hosted session, as the session host hands it to the SDK: the initial
 * `/techlead <descrição>` and every message the user sends to the main agent through the app. The SDK stream does not
 * report it (its `user` echo is skipped, see `normalizeSdkMessage`), and without the hooks there is no
 * `UserPromptSubmit`: the host builds it. `kind: "prompt"`, `source: "sdk"`, main thread (no `agent_id`), payload
 * `{ prompt }` (the key of the `UserPromptSubmit` payload, which the consumers read). The text is NOT masked here: the
 * caller's pipeline runs the redact. Deduplication stays `event|<event_id>` (no cross-source identity, like the hook).
 */
export function normalizeSdkUserPrompt(
  input: { readonly session_id: string; readonly prompt: string },
  meta: StreamMeta,
): NormalizeResult {
  if (!validMeta(meta)) return fail('INVALID_META');
  const sessionId =
    typeof input.session_id === 'string'
      ? matching(input.session_id, SESSION_ID_PATTERN)
      : undefined;
  if (sessionId === undefined) return fail('MISSING_SESSION_ID', 'session_id');
  const prompt = input.prompt;
  if (typeof prompt !== 'string' || prompt.trim() === '' || prompt.length > SDK_PROMPT_MAX_LENGTH) {
    return fail('INVALID_EVENT', 'prompt');
  }
  return finalize([
    {
      event_id: (meta.newEventId ?? uuidv7)(),
      source: 'sdk',
      session_id: sessionId,
      project_dir: meta.project_dir,
      kind: 'prompt',
      ts: meta.ts,
      redact_version: meta.redact_version,
      payload: { prompt },
    },
  ]);
}

// ----------------------------------------------------------------------------------------- transcript

/**
 * Normalizes one line of a Claude Code transcript (`~/.claude/projects/<proj>/<session>.jsonl` or
 * `<session>/subagents/agent-<id>.jsonl`). Only what the hooks do not give is extracted: token usage per
 * model message (and the agent / parent ids). Tool calls are covered by the hooks.
 */
export function normalizeTranscriptLine(line: unknown, meta: TranscriptMeta): NormalizeResult {
  if (!validMeta(meta)) return fail('INVALID_META');
  let raw: unknown = line;
  if (typeof line === 'string') {
    try {
      raw = JSON.parse(line);
    } catch {
      return fail('INVALID_JSON');
    }
  }
  const safe = safeObject(raw);
  if (!safe.ok) return safe.result;
  const t = safe.value;
  const type = str(t, 'type');
  if (type === undefined) return fail('UNKNOWN_TRANSCRIPT_LINE', 'type');
  if (type !== 'assistant') return { ok: true, events: [], skipped: `transcript:${type}` };

  const sessionId = matching(str(t, 'sessionId'), SESSION_ID_PATTERN);
  if (sessionId === undefined) return fail('MISSING_SESSION_ID', 'sessionId');
  const msg = t.message;
  const usage = isJsonObject(msg) ? readUsage(msg.usage, str(msg, 'model')) : undefined;
  if (!usage || !isJsonObject(msg))
    return { ok: true, events: [], skipped: 'transcript:assistant_without_usage' };
  const ts = str(t, 'timestamp');
  return finalize([
    {
      event_id: (meta.newEventId ?? uuidv7)(),
      source: 'transcript',
      session_id: sessionId,
      project_dir: meta.project_dir,
      agent_id: matching(str(t, 'agentId'), AGENT_ID_PATTERN),
      parent_agent_id: matching(meta.parent_agent_id, AGENT_ID_PATTERN),
      kind: 'usage',
      message_id: matching(str(msg, 'id'), MESSAGE_ID_PATTERN),
      ts: ts !== undefined && UtcTimestampSchema.safeParse(ts).success ? ts : meta.ts,
      usage,
      redact_version: meta.redact_version,
      payload: t,
    },
  ]);
}
