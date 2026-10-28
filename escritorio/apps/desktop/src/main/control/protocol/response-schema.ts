// Response JSON of message 4 (contract §5, SR-035). Exactly three shapes; never allow/ask/updatedInput/updatedPermissions.
// `encodeResponseBody` is the only way out of the server: it validates, rebuilds the object with the allowed keys only
// and falls back to `{"action":"none"}` on anything else.
import { z } from 'zod';

import { MAX_CONTEXT_UNITS, MAX_RESPONSE_BYTES } from '../shared/ports.ts';
import type { ControlResponse } from '../shared/ports.ts';

export const ControlResponseSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('none') }),
  z.strictObject({
    action: z.literal('message'),
    // Counted in UTF-16 code units (`length`, the unit Claude Code caps `additionalContext` with), not with zod `max`,
    // which counts code points since zod 4.6. Lone surrogates are refused: the client (serde_json) would reject the
    // escaped form and the message would be dropped silently.
    text: z
      .string()
      .refine((t) => t.length >= 1 && t.length <= MAX_CONTEXT_UNITS && t.isWellFormed()),
  }),
  z.strictObject({ action: z.literal('deny') }),
]);

export type ResponseAction = ControlResponse['action'];

export interface EncodedResponse {
  readonly body: Buffer;
  readonly action: ResponseAction;
  /** True when the input was not a valid response (or too big) and `{"action":"none"}` was sent instead. */
  readonly fallback: boolean;
}

const NONE_JSON = '{"action":"none"}';

function none(fallback: boolean): EncodedResponse {
  return { body: Buffer.from(NONE_JSON, 'utf8'), action: 'none', fallback };
}

/** Rebuilt from the validated data: only the keys of the shape, in a fixed order. */
function rebuild(r: ControlResponse): ControlResponse {
  switch (r.action) {
    case 'none':
      return { action: 'none' };
    case 'deny':
      return { action: 'deny' };
    case 'message':
      return { action: 'message', text: r.text };
  }
}

export function encodeResponseBody(r: unknown): EncodedResponse {
  let parsed: ControlResponse;
  try {
    // A hostile input (getters that throw, proxies) must not escape as an exception.
    const result = ControlResponseSchema.safeParse(r);
    if (!result.success) return none(true);
    parsed = rebuild(result.data);
  } catch {
    return none(true);
  }
  if (parsed.action === 'none') return none(false);
  const body = Buffer.from(JSON.stringify(parsed), 'utf8');
  if (body.length > MAX_RESPONSE_BYTES) return none(true);
  return { body, action: parsed.action, fallback: false };
}
