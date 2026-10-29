// Messages between the Electron main and the control utilityProcess (MessagePort / parentPort).
// Both sides validate everything they receive AND everything they send with these strict schemas (zod strictObject):
// an invalid message is dropped with a log code, never thrown. Nothing here carries the message text back to the
// main, and the key travels only in `init` (main → utility), never in a response, event or status.
import { z } from 'zod';

import {
  AgentIdSchema,
  SessionIdSchema,
  ToolUseIdSchema,
  UtcTimestampSchema,
  uuidV7,
} from '@escritorio/contracts';

import {
  CLIENT_MAX_WAIT_MS,
  MAX_HELD_PER_SESSION,
  MAX_PAUSE_MS,
  MAX_USER_TEXT_UNITS,
} from '../shared/ports.ts';

/** Protocol version of `init`. */
export const HOST_PROTOCOL_VERSION = 1;

/** Exit codes of the utility process. The main restarts only on {@link EXIT_FATAL}. */
export const EXIT_OK = 0;
export const EXIT_FATAL = 1;
/** Another process owns the pipe name (possible hijack): restarting would not help. */
export const EXIT_PIPE_IN_USE = 3;
/** `init` missing or invalid: a bug, restarting would loop. */
export const EXIT_INIT_INVALID = 4;
/**
 * The utility process token is below Medium integrity or inside an AppContainer (controle-pipe.md v0.3 §4, SEC-008):
 * the client would refuse it, so the host never listens; restarting would get the same token (O2-BE-03d).
 */
export const EXIT_TOKEN_REFUSED = 5;
export const NO_RESTART_EXIT_CODES: ReadonlySet<number> = new Set([
  EXIT_PIPE_IN_USE,
  EXIT_INIT_INVALID,
  EXIT_TOKEN_REFUSED,
]);

/** Command id reserved for the transport's own `shutdown` (the API numbers its commands from 1). */
export const TRANSPORT_COMMAND_ID = 0;

const MAX_ITEMS = 20_000;

/** Short diagnostic code (`EADDRINUSE`, `persist_failed`…), never a message. */
export const CodeSchema = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/);

/** `\\.\pipe\<name>` with a conservative name alphabet (the SID only adds digits and hyphens). */
export const PipeNameSchema = z.string().regex(/^\\\\\.\\pipe\\[A-Za-z0-9_.-]{1,256}$/);

/** `S-1-…` security identifier. */
export const SidSchema = z.string().regex(/^S-1-\d+(-\d+){1,14}$/);

/** Absolute local Windows path (`C:\…`): no UNC, no device path, no `..` segment, no NUL. */
export function isAbsoluteLocalPath(value: string): boolean {
  return (
    value.length <= 1024 &&
    /^[A-Za-z]:\\/.test(value) &&
    !value.includes('\0') &&
    !value.split(/[\\/]/).some((segment) => segment === '..')
  );
}
export const AbsoluteLocalPathSchema = z.string().refine(isAbsoluteLocalPath, {
  message: 'expected an absolute local path',
});

/** The 32-byte channel key (`Uint8Array`/`Buffer` after structured clone). */
export const KeyBytesSchema = z.custom<Uint8Array>(
  (value) => value instanceof Uint8Array && value.byteLength === 32,
  { message: 'expected 32 key bytes' },
);

export const TargetSchema = z.strictObject({
  sessionId: SessionIdSchema,
  agentId: AgentIdSchema.nullable(),
});

// ------------------------------------------------------------------------------------------ main → utility

export const HostOptionsSchema = z.strictObject({
  userSid: SidSchema.optional(),
  restrictAcl: z.boolean().optional(),
  maxPauseMs: z.int().min(1).max(MAX_PAUSE_MS).optional(),
  clientMaxWaitMs: z.int().min(1).max(CLIENT_MAX_WAIT_MS).optional(),
  releaseMarginMs: z.int().min(0).max(60_000).optional(),
  /** Write `<dataDir>\logs\control.jsonl` (default true). */
  fileLog: z.boolean().optional(),
});
export type HostOptions = z.infer<typeof HostOptionsSchema>;

export const HostInitSchema = z.strictObject({
  type: z.literal('init'),
  v: z.literal(HOST_PROTOCOL_VERSION),
  dataDir: AbsoluteLocalPathSchema,
  pipeName: PipeNameSchema,
  key: KeyBytesSchema,
  options: HostOptionsSchema,
});
export type HostInit = z.infer<typeof HostInitSchema>;

const CommandId = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
const command = <C extends string, A extends z.ZodType>(cmd: C, args: A) =>
  z.strictObject({ type: z.literal('command'), id: CommandId, cmd: z.literal(cmd), args });
const targetOnly = z.strictObject({ target: TargetSchema });
const sessionOnly = z.strictObject({ sessionId: SessionIdSchema });
const noArgs = z.strictObject({});

export const COMMAND_NAMES = [
  'enqueueMessage',
  'pause',
  'resume',
  'stop',
  'stopSession',
  'resumeSession',
  'targetEnded',
  'snapshot',
  'shutdown',
] as const;
export type CommandName = (typeof COMMAND_NAMES)[number];

export const HostCommandSchema = z.discriminatedUnion('cmd', [
  command(
    'enqueueMessage',
    z.strictObject({ target: TargetSchema, text: z.string().max(MAX_USER_TEXT_UNITS) }),
  ),
  command(
    'pause',
    z.strictObject({
      target: TargetSchema,
      durationMs: z.int().min(1).max(MAX_PAUSE_MS).optional(),
    }),
  ),
  command('resume', targetOnly),
  command('stop', targetOnly),
  command('stopSession', sessionOnly),
  command('resumeSession', sessionOnly),
  command('targetEnded', targetOnly),
  command('snapshot', noArgs),
  command('shutdown', noArgs),
]);
export type HostCommand = z.infer<typeof HostCommandSchema>;

// ------------------------------------------------------------------------------------------ utility → main

const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

export const MessageViewSchema = z.strictObject({
  id: uuidV7,
  target: TargetSchema,
  status: z.enum(['queued', 'delivered', 'failed']),
  createdAt: UtcTimestampSchema,
  deliveredAt: UtcTimestampSchema.nullable(),
  toolUseId: ToolUseIdSchema.nullable(),
  failure: z.enum(['agent_ended', 'session_ended', 'block_too_large', 'cancelled']).nullable(),
  contentSha256: Sha256Hex,
});

export const TargetViewSchema = z.strictObject({
  target: TargetSchema,
  pausedUntil: z.int().nonnegative().nullable(),
  stoppedAt: UtcTimestampSchema.nullable(),
  queued: z.int().nonnegative(),
});

export const SessionStopViewSchema = z.strictObject({
  sessionId: SessionIdSchema,
  stoppedAt: UtcTimestampSchema,
});

export const ControlSnapshotSchema = z.strictObject({
  targets: z.array(TargetViewSchema).max(MAX_ITEMS),
  messages: z.array(MessageViewSchema).max(MAX_ITEMS),
  stoppedSessions: z.array(SessionStopViewSchema).max(MAX_ITEMS),
});

const MessageIds = z.array(uuidV7).max(MAX_ITEMS);

/** Value of a successful response, per command (validated by the host before sending and by the main on receipt). */
export const COMMAND_RESULT_SCHEMAS = {
  enqueueMessage: z.strictObject({ messageId: uuidV7, contentSha256: Sha256Hex }),
  pause: z.strictObject({ endsAt: z.int().nonnegative() }),
  resume: z.strictObject({ wasPaused: z.boolean(), released: z.int().min(0).max(MAX_ITEMS) }),
  stop: z.strictObject({ alreadyStopped: z.boolean(), cancelledMessageIds: MessageIds }),
  stopSession: z.strictObject({ alreadyStopped: z.boolean(), cancelledMessageIds: MessageIds }),
  resumeSession: z.strictObject({ wasStopped: z.boolean() }),
  targetEnded: z.strictObject({ failedMessageIds: MessageIds }),
  snapshot: ControlSnapshotSchema,
  shutdown: noArgs,
} as const satisfies Record<CommandName, z.ZodType>;
export type CommandResult<C extends CommandName> = z.infer<(typeof COMMAND_RESULT_SCHEMAS)[C]>;

/** Error codes of a failed command: the domain refusals of ControlState plus transport/host failures. */
export const HOST_ERROR_CODES = [
  'text_empty',
  'text_too_long',
  'target_stopped',
  'queue_full',
  'block_too_large',
  'duration_invalid',
  'persist_failed',
  'invalid_command',
  'shutting_down',
  'internal',
] as const;
export type HostErrorCode = (typeof HOST_ERROR_CODES)[number];

export const HostResponseSchema = z.union([
  z.strictObject({
    type: z.literal('response'),
    id: CommandId,
    ok: z.literal(true),
    value: z.unknown(),
  }),
  z.strictObject({
    type: z.literal('response'),
    id: CommandId,
    ok: z.literal(false),
    error: z.enum(HOST_ERROR_CODES),
  }),
]);
export type HostResponse = z.infer<typeof HostResponseSchema>;

export const ServiceEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('message_delivered'),
    messageId: uuidV7,
    target: TargetSchema,
    toolUseId: ToolUseIdSchema.nullable(),
    at: UtcTimestampSchema,
  }),
  z.strictObject({ type: z.literal('message_requeued'), messageId: uuidV7, target: TargetSchema }),
  z.strictObject({
    type: z.literal('pause_auto_released'),
    target: TargetSchema,
    at: UtcTimestampSchema,
    heldReleased: z
      .int()
      .min(0)
      .max(MAX_HELD_PER_SESSION * 1000),
  }),
  z.strictObject({ type: z.literal('state_quarantined') }),
]);

export const HostEventMessageSchema = z.strictObject({
  type: z.literal('event'),
  event: ServiceEventSchema,
});

export const HostStatusSchema = z.strictObject({
  type: z.literal('status'),
  server: z.enum(['up', 'pipe_in_use', 'failed']),
  pipeName: PipeNameSchema.optional(),
  aclApplied: z.boolean().optional(),
  maxPauseMs: z.int().min(1).max(MAX_PAUSE_MS).optional(),
  code: CodeSchema.optional(),
});
export type HostStatus = z.infer<typeof HostStatusSchema>;

export const HostSnapshotMessageSchema = z.strictObject({
  type: z.literal('snapshot'),
  snapshot: ControlSnapshotSchema,
});

export const UtilityMessageSchema = z.union([
  HostResponseSchema,
  HostEventMessageSchema,
  HostStatusSchema,
  HostSnapshotMessageSchema,
]);
export type UtilityMessage = z.infer<typeof UtilityMessageSchema>;

// ------------------------------------------------------------------------------------------ helpers

/** Parses without ever throwing (a hostile getter or a schema bug both end as `null`). */
function safe<T>(schema: z.ZodType<T>, data: unknown): T | null {
  try {
    const result = schema.safeParse(data);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function parseHostInit(data: unknown): HostInit | null {
  return safe(HostInitSchema, data);
}
export function parseHostCommand(data: unknown): HostCommand | null {
  return safe(HostCommandSchema, data);
}
export function parseUtilityMessage(data: unknown): UtilityMessage | null {
  return safe(UtilityMessageSchema, data);
}
export function parseCommandResult<C extends CommandName>(
  cmd: C,
  value: unknown,
): CommandResult<C> | null {
  return safe(COMMAND_RESULT_SCHEMAS[cmd] as unknown as z.ZodType<CommandResult<C>>, value);
}

/** The `id` of a command that failed validation, when it is still readable (so the host can answer `invalid_command`). */
export function readCommandId(data: unknown): number | null {
  try {
    if (typeof data !== 'object' || data === null) return null;
    const id: unknown = Object.getOwnPropertyDescriptor(data, 'id')?.value;
    return typeof id === 'number' && Number.isSafeInteger(id) && id >= 0 ? id : null;
  } catch {
    return null;
  }
}
