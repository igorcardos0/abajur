// Request JSON of message 3 (contract §5). Strict: an unknown key, a wrong type or a field outside its format makes the
// whole request invalid, and nothing in it ever changes state (SR-031). The server answers an invalid request with none.
import {
  AGENT_ID_PATTERN,
  SESSION_ID_PATTERN,
  TOOL_NAME_PATTERN,
  TOOL_USE_ID_PATTERN,
} from '@escritorio/contracts';
import { z } from 'zod';

import type { ControlRequest } from '../shared/ports.ts';

/** `agent_type` is free text from the agent definition, capped in UTF-16 code units (like the client). */
export const AGENT_TYPE_MAX_UNITS = 256;

/**
 * String of at most `max` UTF-16 code units (JavaScript `length`). Not `z.string().max()`: since zod 4.6 that counts
 * Unicode code points, so an astral-heavy string could pass with up to twice the units.
 */
export function utf16String(max: number) {
  return z.string().refine((s) => s.length <= max);
}

export const ControlRequestSchema = z.strictObject({
  v: z.literal(1),
  hook_event_name: z.literal('PreToolUse'),
  session_id: z.string().regex(SESSION_ID_PATTERN),
  agent_id: z.string().regex(AGENT_ID_PATTERN).nullable(),
  agent_type: utf16String(AGENT_TYPE_MAX_UNITS).nullable(),
  tool_name: z.string().regex(TOOL_NAME_PATTERN).nullable(),
  tool_use_id: z.string().regex(TOOL_USE_ID_PATTERN).nullable(),
  truncated: z.boolean(),
  stdin_bytes: z.int().nonnegative(),
});

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * Parses the JSON bytes of a request. Invalid UTF-8, invalid JSON or anything outside the schema → null. The result is
 * a fresh object with only the contract keys (never the parsed object itself).
 */
export function parseControlRequest(body: Uint8Array): ControlRequest | null {
  let value: unknown;
  try {
    value = JSON.parse(utf8.decode(body));
  } catch {
    return null;
  }
  const r = ControlRequestSchema.safeParse(value);
  if (!r.success) return null;
  const d = r.data;
  return {
    v: 1,
    hook_event_name: 'PreToolUse',
    session_id: d.session_id,
    agent_id: d.agent_id,
    agent_type: d.agent_type,
    tool_name: d.tool_name,
    tool_use_id: d.tool_use_id,
    truncated: d.truncated,
    stdin_bytes: d.stdin_bytes,
  };
}
