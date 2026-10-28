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
import type { RedactedEvent } from '@escritorio/core';
import { redactNormalizedEvent } from '@escritorio/core/redact';

import type { SubmitOrigin } from './ports.ts';

export type LineOutcome =
  | { readonly kind: 'event'; readonly event: RedactedEvent; readonly salvaged: boolean }
  | { readonly kind: 'skip' }
  | { readonly kind: 'invalid'; readonly code: string };

const ENVELOPE_START = '{"schema_version":';
const PAYLOAD_KEY = '"payload":';

/**
 * Masks an event that already passed the contract schema. The result still passes `NormalizedEventSchema` and is a
 * verified `RedactedEvent` of this thread, the only type `ingestBatch` accepts (SR-129, SEC-041).
 */
export function maskEvent(event: NormalizedEvent): RedactedEvent {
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

/** Longest key/value token (with quotes and escapes) read from the head; longer ones are ignored. */
const MAX_META_TOKEN = 8_192;

const isJsonSpace = (c: number): boolean => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;

function skipWs(s: string, i: number): number {
  let j = i;
  while (j < s.length && isJsonSpace(s.charCodeAt(j))) j += 1;
  return j;
}

/** End (exclusive) of the string token that starts at `i` (a `"`), or -1 when the head cuts it. */
function stringEnd(s: string, i: number): number {
  for (let j = i + 1; j < s.length; j += 1) {
    const c = s.charCodeAt(j);
    if (c === 0x5c) j += 1;
    else if (c === 0x22) return j + 1;
  }
  return -1;
}

/** End (exclusive) of the JSON value that starts at `i`, or -1 when the head cuts it (strings and nesting respected). */
function skipValue(s: string, i: number): number {
  const c = s.charCodeAt(i);
  if (c === 0x22) return stringEnd(s, i);
  if (c === 0x7b || c === 0x5b) {
    let depth = 0;
    let j = i;
    while (j < s.length) {
      const ch = s.charCodeAt(j);
      if (ch === 0x22) {
        const end = stringEnd(s, j);
        if (end === -1) return -1;
        j = end;
        continue;
      }
      if (ch === 0x7b || ch === 0x5b) depth += 1;
      else if (ch === 0x7d || ch === 0x5d) {
        depth -= 1;
        if (depth === 0) return j + 1;
      }
      j += 1;
    }
    return -1;
  }
  let j = i;
  while (j < s.length && !',}] \t\n\r'.includes(s.charAt(j))) j += 1;
  return j === i || j === s.length ? -1 : j;
}

function decodeToken(token: string): string | null {
  if (token.length > MAX_META_TOKEN) return null;
  try {
    const value: unknown = JSON.parse(token);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/**
 * SEC-043 (O3-CORR ciclo 1), twin of `meta_from_prefix` of the Rust hook (`hook-common/src/fields.rs`, SEC-007): the
 * structural fields of a payload that cannot be parsed in full come only from the LEVEL-1 `"key":"value"` pairs of the
 * payload object in the head; any nested value (a `tool_input` with a forged `x"agent_id` key) is skipped whole, and
 * the tail is never read. Stops at the closing `}` or where the head is cut (the pair under the cut is dropped). A
 * repeated key keeps its last complete value; a key whose value is not a string is cleared.
 */
function levelOneStrings(body: string): Map<string, string | null> {
  const found = new Map<string, string | null>();
  let i = skipWs(body, 0);
  if (body.charCodeAt(i) !== 0x7b) return found;
  i += 1;
  for (;;) {
    i = skipWs(body, i);
    const c = body.charCodeAt(i);
    if (c === 0x2c) {
      i += 1;
      continue;
    }
    if (c !== 0x22) break;
    const keyEnd = stringEnd(body, i);
    if (keyEnd === -1) break;
    const key = decodeToken(body.slice(i, keyEnd));
    i = skipWs(body, keyEnd);
    if (body.charCodeAt(i) !== 0x3a) break;
    i = skipWs(body, i + 1);
    if (i >= body.length) break;
    const valueEnd = skipValue(body, i);
    if (valueEnd === -1) break;
    if (key !== null) {
      found.set(key, body.charCodeAt(i) === 0x22 ? decodeToken(body.slice(i, valueEnd)) : null);
    }
    i = valueEnd;
  }
  return found;
}

/** First `"key":"value"` of the envelope (written by the hook in a fixed order, before the payload). */
function stringField(source: string, key: string): string | null {
  const pattern = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.){0,8192})"`);
  const found = pattern.exec(source)?.[1];
  if (found === undefined) return null;
  try {
    const value: unknown = JSON.parse(`"${found}"`);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/**
 * Builds the contract's metadata-only spool line out of the first bytes (head) of a line that cannot be parsed in
 * full (oversized, or quarantined after it hung the worker). The hook writes the envelope first, in a fixed order, so
 * the envelope is in the head; the structural ids come only from the level-1 pairs of the payload in the head
 * (SEC-043): an id after a huge value (`tool_use_id` after `tool_input`) stays absent, as in the Rust hook, and is never
 * taken from the tail, where a nested forged key could pose as it. `null` when the envelope is not there.
 */
export function metadataOnlyLine(
  head: string,
  bytes: number,
  error: SpoolPayloadError,
): JsonObject | null {
  if (!head.startsWith('{"schema_version":1,')) return null;
  const payloadAt = head.indexOf(PAYLOAD_KEY);
  const envelope = payloadAt === -1 ? head : head.slice(0, payloadAt);
  const eventId = stringField(envelope, 'event_id');
  const spoolTs = stringField(envelope, 'spool_ts');
  const redactVersion = stringField(envelope, 'redact_version');
  if (eventId === null || !isUuidV7(eventId) || spoolTs === null || redactVersion === null)
    return null;
  const projectDir = envelope.includes('"project_dir":null')
    ? null
    : stringField(envelope, 'project_dir');
  const level1 =
    payloadAt === -1
      ? new Map<string, string | null>()
      : levelOneStrings(head.slice(payloadAt + PAYLOAD_KEY.length));
  const meta: JsonObject = {};
  for (const [key, pattern] of META_FIELDS) {
    const value = level1.get(key) ?? null;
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
  bytes: number,
  error: SpoolPayloadError,
): LineOutcome {
  const line = metadataOnlyLine(head, bytes, error);
  if (line === null) return { kind: 'invalid', code: 'ENVELOPE_NOT_SALVAGED' };
  return fromNormalized(line);
}

// ---------------------------------------------------------------------------------- submitted events

export type SubmitOutcome =
  | { readonly ok: true; readonly event: RedactedEvent }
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
