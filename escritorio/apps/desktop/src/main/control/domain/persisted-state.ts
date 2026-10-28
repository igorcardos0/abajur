// What goes to disk (state.json) for the control state: stops (per exact target and per session) and messages. Pauses
// are NOT persisted (a restart releases every held call anyway). Strict zod schema: this file is a trust boundary (it
// can be edited or corrupted).
//
// Versions: 1 = stops + messages; 2 (O2-BE-03d) adds `sessionStops`. A version 1 file still loads, as version 2 with no
// session stop (nothing is lost); the store always writes the current version.
import {
  AGENT_ID_PATTERN,
  MESSAGE_ID_PATTERN,
  MessageFailureReasonSchema,
  SESSION_ID_PATTERN,
  TOOL_USE_ID_PATTERN,
  UtcTimestampSchema,
  uuidV7,
} from '@escritorio/contracts';
import { z } from 'zod';
import { MAX_CONTEXT_UNITS, targetKey } from '../shared/ports.ts';

export const PERSISTED_SCHEMA_VERSION = 2;
/** Previous version (no `sessionStops`), still accepted on load. */
export const PERSISTED_SCHEMA_VERSION_V1 = 1;
/** Upper bounds that keep the file small (the file store also refuses anything above 32 MiB). */
export const MAX_PERSISTED_STOPS = 10_000;
export const MAX_PERSISTED_SESSION_STOPS = 10_000;
export const MAX_PERSISTED_MESSAGES = 10_000;

const sessionId = z.string().regex(SESSION_ID_PATTERN);
const agentId = z.string().regex(AGENT_ID_PATTERN).nullable();
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

const messageBase = {
  // UUIDv7 in production; the pattern below is only a second line of defence for the id used in the delimiters.
  id: uuidV7.regex(MESSAGE_ID_PATTERN),
  sessionId,
  agentId,
  createdAt: UtcTimestampSchema,
  contentSha256: sha256Hex,
};

/** Waiting for a tool call of the target. The only status that keeps the (already formatted) block. */
const QueuedMessageSchema = z.strictObject({
  ...messageBase,
  status: z.literal('queued'),
  deliveredAt: z.null(),
  toolUseId: z.null(),
  failure: z.null(),
  block: z.string().min(1).max(MAX_CONTEXT_UNITS),
});

/** Handed to a tool call. Terminal here (no text). */
const DeliveredMessageSchema = z.strictObject({
  ...messageBase,
  status: z.literal('delivered'),
  deliveredAt: UtcTimestampSchema,
  toolUseId: z.string().regex(TOOL_USE_ID_PATTERN).nullable(),
  failure: z.null(),
});

const FailedMessageSchema = z.strictObject({
  ...messageBase,
  status: z.literal('failed'),
  deliveredAt: z.null(),
  toolUseId: z.null(),
  failure: MessageFailureReasonSchema,
});

export const PersistedMessageSchema = z.discriminatedUnion('status', [
  QueuedMessageSchema,
  DeliveredMessageSchema,
  FailedMessageSchema,
]);

export const PersistedStopSchema = z.strictObject({
  sessionId,
  agentId,
  stoppedAt: UtcTimestampSchema,
});

/** "Stop the session" (L-20): denies every call of the session, whatever its `agent_id` (also agents seen later). */
export const PersistedSessionStopSchema = z.strictObject({
  sessionId,
  stoppedAt: UtcTimestampSchema,
});

const stops = z.array(PersistedStopSchema).max(MAX_PERSISTED_STOPS);
const messages = z.array(PersistedMessageSchema).max(MAX_PERSISTED_MESSAGES);

const PersistedControlStateV2Schema = z.strictObject({
  schema_version: z.literal(PERSISTED_SCHEMA_VERSION),
  stops,
  sessionStops: z.array(PersistedSessionStopSchema).max(MAX_PERSISTED_SESSION_STOPS),
  messages,
});

/** Version 1, migrated on load to version 2 with no session stop. */
const PersistedControlStateV1Schema = z
  .strictObject({
    schema_version: z.literal(PERSISTED_SCHEMA_VERSION_V1),
    stops,
    messages,
  })
  .transform((v1) => ({
    schema_version: PERSISTED_SCHEMA_VERSION,
    stops: v1.stops,
    sessionStops: [] as z.infer<typeof PersistedSessionStopSchema>[],
    messages: v1.messages,
  }));

export const PersistedControlStateSchema = z
  .union([PersistedControlStateV2Schema, PersistedControlStateV1Schema])
  .superRefine((state, ctx) => {
    const stopKeys = new Set<string>();
    for (const [index, stop] of state.stops.entries()) {
      const key = targetKey(stop);
      if (stopKeys.has(key))
        ctx.addIssue({ code: 'custom', message: 'duplicate stop', path: ['stops', index] });
      stopKeys.add(key);
    }
    const sessions = new Set<string>();
    for (const [index, stop] of state.sessionStops.entries()) {
      if (sessions.has(stop.sessionId)) {
        ctx.addIssue({
          code: 'custom',
          message: 'duplicate session stop',
          path: ['sessionStops', index],
        });
      }
      sessions.add(stop.sessionId);
    }
    const ids = new Set<string>();
    for (const [index, message] of state.messages.entries()) {
      if (ids.has(message.id)) {
        ctx.addIssue({
          code: 'custom',
          message: 'duplicate message id',
          path: ['messages', index],
        });
      }
      ids.add(message.id);
    }
  });

export type PersistedMessage = z.infer<typeof PersistedMessageSchema>;
export type PersistedStop = z.infer<typeof PersistedStopSchema>;
export type PersistedSessionStop = z.infer<typeof PersistedSessionStopSchema>;
export type PersistedControlState = z.infer<typeof PersistedControlStateSchema>;

export function emptyPersistedState(): PersistedControlState {
  return { schema_version: PERSISTED_SCHEMA_VERSION, stops: [], sessionStops: [], messages: [] };
}
