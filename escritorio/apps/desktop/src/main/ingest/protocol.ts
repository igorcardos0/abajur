// Messages between the main (facade) and the ingestion worker over a MessagePort. Both sides validate every message
// they RECEIVE with these strict schemas (SR-078) and drop an invalid one with a diagnostic code; nothing here carries
// file content, and events cross only already masked and only in the contract's own shape.
import { z } from 'zod';

import {
  AgentIdSchema,
  NormalizedEventSchema,
  ProblemSchema,
  SessionIdSchema,
  UtcTimestampSchema,
} from '@escritorio/contracts';

import { JOB_LIMIT_MS, type JobKind } from './constants.ts';
import { QUERY_METHODS } from './queries.ts';

export const INGEST_PROTOCOL_VERSION = 1;

/** Diagnostic code: short, no spaces, never a message or a path. */
export const CodeSchema = z.string().regex(/^[a-z0-9_.:-]{1,96}$/);

/** Absolute local Windows path (no UNC, no device path, no `..`, no NUL). */
export function isAbsoluteLocalPath(value: string): boolean {
  return (
    value.length <= 4096 &&
    /^[A-Za-z]:\\/.test(value) &&
    !value.includes('\0') &&
    !value.slice(2).includes(':') &&
    !value.split(/[\\/]/).some((segment) => segment === '..')
  );
}
const LocalPath = z
  .string()
  .refine(isAbsoluteLocalPath, { message: 'expected an absolute local path' });

const JOB_KINDS = Object.keys(JOB_LIMIT_MS) as [JobKind, ...JobKind[]];

export const QuarantineRangeSchema = z.strictObject({
  key: z.string().min(1).max(256),
  start: z.int().nonnegative(),
  end: z.int().nonnegative(),
  strikes: z.int().min(0).max(1000),
});

/** Known secrets for the worker's redact registry (SR-065). At most 16; never echoed in diagnostics. */
export const MAX_KNOWN_SECRETS = 16;
export const KnownSecretSchema = z.strictObject({
  value: z.string().min(1).max(4096),
  type: z.string().regex(/^[a-z0-9_]{1,40}$/),
});
const KnownSecretsSchema = z.array(KnownSecretSchema).max(MAX_KNOWN_SECRETS);

const SubmitOriginSchema = z.enum(['sdk', 'app', 'transcript']);

/** Items of one `submit` message (the facade splits bigger calls). */
export const MAX_SUBMIT_ITEMS = 2_000;

export const MainToWorkerSchema = z.discriminatedUnion('t', [
  z.strictObject({
    t: z.literal('init'),
    v: z.literal(INGEST_PROTOCOL_VERSION),
    dataDir: LocalPath,
    /** USO-01: sent only once the main checked it (`ensureHooksDirs`, no reparse point); absent = legacy spool only. */
    hooksDir: LocalPath.optional(),
    /** USO-01: `%LOCALAPPDATA%\Packages`, whose MSIX spools are imported read only. */
    packagesDir: LocalPath.optional(),
    databasePath: LocalPath,
    migrationsDir: LocalPath.optional(),
    quarantine: z.array(QuarantineRangeSchema).max(1000),
    /** Applied before the engine starts, so the backlog is already masked with them. */
    secrets: KnownSecretsSchema,
  }),
  z.strictObject({ t: z.literal('secrets'), secrets: KnownSecretsSchema }),
  z.strictObject({
    t: z.literal('submit'),
    seq: z.int().positive(),
    origin: SubmitOriginSchema,
    events: z.array(z.unknown()).max(MAX_SUBMIT_ITEMS),
  }),
  z.strictObject({
    t: z.literal('query'),
    id: z.int().positive(),
    method: z.enum(QUERY_METHODS),
    input: z.unknown(),
  }),
  z.strictObject({ t: z.literal('stop') }),
]);
export type MainToWorker = z.infer<typeof MainToWorkerSchema>;

export const StateViewSchema = z.strictObject({
  ingest: z.enum(['live', 'catching_up', 'stopped']),
  pendingEvents: z.int().nonnegative(),
  lastEventAt: UtcTimestampSchema.nullable(),
  lastErrorCode: CodeSchema.nullable(),
});

const ResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), data: z.unknown() }),
  z.strictObject({ ok: z.literal(false), error: ProblemSchema }),
]);

export const WorkerToMainSchema = z.discriminatedUnion('t', [
  z.strictObject({ t: z.literal('ready') }),
  z.strictObject({ t: z.literal('heartbeat') }),
  z.strictObject({ t: z.literal('state'), state: StateViewSchema }),
  z.strictObject({
    t: z.literal('ingested'),
    events: z.array(NormalizedEventSchema).max(10_000),
    sessionIds: z.array(SessionIdSchema).max(10_000),
  }),
  z.strictObject({
    t: z.literal('ended'),
    targets: z
      .array(z.strictObject({ sessionId: SessionIdSchema, agentId: AgentIdSchema.nullable() }))
      .max(10_000),
  }),
  z.strictObject({ t: z.literal('reply'), id: z.int().positive(), result: ResultSchema }),
  z.strictObject({ t: z.literal('warn'), code: CodeSchema }),
  z.strictObject({
    t: z.literal('busy'),
    job: z.enum(JOB_KINDS),
    ranges: z.array(QuarantineRangeSchema).max(1000),
  }),
  z.strictObject({ t: z.literal('idle') }),
  z.strictObject({ t: z.literal('ack'), seq: z.int().nonnegative() }),
  z.strictObject({ t: z.literal('stopped') }),
]);
export type WorkerToMain = z.infer<typeof WorkerToMainSchema>;
