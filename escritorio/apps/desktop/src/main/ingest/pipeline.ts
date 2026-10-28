// Line / submitted item -> masked NormalizedEvent. Pure functions (no I/O): the engine owns files and the database.
//
// Spool line: `normalizeSpoolLine` (JSON parse + safe copy without __proto__/constructor/prototype + strict envelope)
// -> `redactNormalizedEvent` (defence in depth: the hook already masked, but maybe with older rules, RX-30).
// Oversized line (> 8 MiB, SR-041): never parsed; the envelope and the structural ids are salvaged from its first and
// last bytes and it becomes the contract's metadata-only line (`payload: null`, `payload_error: "too_big"`).
// Errors are returned as stable codes; the content of a line never leaves this module.
import {
  AGENT_ID_PATTERN,
  HOOK_EVENT_NAME_PATTERN,
  NormalizedEventSchema,
  SESSION_ID_PATTERN,
  TOOL_NAME_PATTERN,
  TOOL_USE_ID_PATTERN,
  isUuidV7,
  normalizeSpoolLine,
  toSafeJson,
  type JsonObject,
  type NormalizedEvent,
  type SpoolPayloadError,
} from '@escritorio/contracts';
import { redactNormalizedEvent } from '@escritorio/core/redact';

import type { SubmitOrigin } from './ports.ts';

export type LineOutcome =
  | { readonly kind: 'event'; readonly event: NormalizedEvent; readonly salvaged: boolean }
  | { readonly kind: 'skip' }
  | { readonly kind: 'invalid'; readonly code: string };

const ENVELOPE_START = '{"schema_version":';

/** Masks an event that already passed the contract schema. The result still passes `NormalizedEventSchema`. */
export function maskEvent(event: NormalizedEvent): NormalizedEvent {
  return redactNormalizedEvent(event);
}

function fromNormalized(
  text: string | JsonObject,
): LineOutcome & { readonly kind: 'event' | 'invalid' } {
  const result = normalizeSpoolLine(text);
  if (!result.ok) return { kind: 'invalid', code: result.code };
  const first = result.events[0];
  if (result.events.length !== 1 || first === undefined)
    return { kind: 'invalid', code: 'NO_EVENT' };
  return { kind: 'event', event: maskEvent(first), salvaged: false };
}

/**
 * One complete spool line. A line whose JSON is broken but that ends with a whole envelope (a writer died in the
 * middle of a line and the next writer appended after it, HK-04) is salvaged from the last envelope start.
 */
export function processSpoolText(text: string): LineOutcome {
  if (text.trim() === '') return { kind: 'skip' };
  const direct = fromNormalized(text);
  if (direct.kind === 'event' || direct.code !== 'INVALID_JSON') return direct;
  const at = text.lastIndexOf(ENVELOPE_START);
  if (at <= 0) return direct;
  const salvaged = fromNormalized(text.slice(at));
  return salvaged.kind === 'event' ? { ...salvaged, salvaged: true } : direct;
}

// ------------------------------------------------------------------------------------ metadata-only lines

const META_FIELDS: readonly (readonly [string, RegExp | null])[] = [
  ['session_id', SESSION_ID_PATTERN],
  ['hook_event_name', HOOK_EVENT_NAME_PATTERN],
  ['tool_name', TOOL_NAME_PATTERN],
  ['agent_id', AGENT_ID_PATTERN],
  ['agent_type', null],
  ['tool_use_id', TOOL_USE_ID_PATTERN],
];

function stringField(source: string, key: string, last: boolean): string | null {
  const pattern = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.){0,8192})"`, 'g');
  let found: string | null = null;
  for (const match of source.matchAll(pattern)) {
    found = match[1] ?? null;
    if (!last) break;
  }
  if (found === null) return null;
  try {
    const value: unknown = JSON.parse(`"${found}"`);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/**
 * Builds the contract's metadata-only spool line out of the first and last bytes of a line that cannot be parsed in
 * full (oversized, or quarantined after it hung the worker). The hook writes the envelope first, in a fixed order, and
 * the payload keys sorted (serde_json without `preserve_order`), so the envelope is in the head and each id is either
 * among the first keys of the payload (head) or among the last ones (tail). `null` when the envelope is not there.
 */
export function metadataOnlyLine(
  head: string,
  tail: string,
  bytes: number,
  error: SpoolPayloadError,
): JsonObject | null {
  if (!head.startsWith('{"schema_version":1,')) return null;
  const payloadAt = head.indexOf('"payload":');
  const envelope = payloadAt === -1 ? head : head.slice(0, payloadAt);
  const eventId = stringField(envelope, 'event_id', false);
  const spoolTs = stringField(envelope, 'spool_ts', false);
  const redactVersion = stringField(envelope, 'redact_version', false);
  if (eventId === null || !isUuidV7(eventId) || spoolTs === null || redactVersion === null)
    return null;
  const projectDir = envelope.includes('"project_dir":null')
    ? null
    : stringField(envelope, 'project_dir', false);
  const body = payloadAt === -1 ? '' : head.slice(payloadAt);
  const meta: JsonObject = {};
  for (const [key, pattern] of META_FIELDS) {
    const value = stringField(body, key, false) ?? stringField(tail, key, true);
    if (value === null) continue;
    if (pattern === null ? value.length <= 256 : pattern.test(value)) meta[key] = value;
  }
  const line: JsonObject = {
    schema_version: 1,
    event_id: eventId,
    spool_ts: spoolTs,
    source: 'hook',
    redact_version: redactVersion,
    project_dir: projectDir === '' ? null : projectDir,
    payload: null,
    payload_error: error,
    stdin_bytes: bytes,
  };
  if (Object.keys(meta).length > 0) line.meta = meta;
  return line;
}

/** Oversized or quarantined line -> metadata-only event (or the code saying why it could not be represented). */
export function processMetadataOnly(
  head: string,
  tail: string,
  bytes: number,
  error: SpoolPayloadError,
): LineOutcome {
  const line = metadataOnlyLine(head, tail, bytes, error);
  if (line === null) return { kind: 'invalid', code: 'ENVELOPE_NOT_SALVAGED' };
  return fromNormalized(line);
}

// ---------------------------------------------------------------------------------- submitted events

export type SubmitOutcome =
  | { readonly ok: true; readonly event: NormalizedEvent }
  | { readonly ok: false; readonly code: string };

/**
 * Validates one event given to `submit` (strict contract schema on a safe copy), checks that it may come from that
 * origin and masks it. `projectDirOf` fills `project_dir` of `app` events from the session already known.
 */
export function acceptSubmitted(
  raw: unknown,
  origin: SubmitOrigin,
  projectDirOf: (sessionId: string) => string | null,
): SubmitOutcome {
  const safe = toSafeJson(raw);
  if (!safe.ok) return { ok: false, code: `submit_${safe.code.toLowerCase()}` };
  const parsed = NormalizedEventSchema.safeParse(safe.value);
  if (!parsed.success) return { ok: false, code: 'submit_invalid_event' };
  let event = parsed.data;
  const allowed =
    origin === 'sdk'
      ? event.source === 'sdk'
      : origin === 'app'
        ? event.kind === 'user_action'
        : event.source === 'transcript' && event.kind === 'usage';
  if (!allowed) return { ok: false, code: 'submit_origin_mismatch' };
  if (origin === 'app' && event.project_dir === null) {
    const dir = projectDirOf(event.session_id);
    if (dir !== null) event = { ...event, project_dir: dir };
  }
  return { ok: true, event: maskEvent(event) };
}
