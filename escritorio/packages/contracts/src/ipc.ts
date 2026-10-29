import { z } from 'zod';
import {
  AgentIdSchema,
  EVENT_KINDS,
  NormalizedEventSchema,
  SessionIdSchema,
  ToolUseIdSchema,
  UtcTimestampSchema,
} from './events.ts';
import { uuidV7 } from './ids.ts';
import { JsonObjectSchema, JsonValueSchema } from './json.ts';
import { MetricsV1Schema } from './metrics-v1.ts';

/**
 * Preload API contract (docs/contratos/ipc.md). One table of named methods (SR-073: no generic
 * invoke/send/on), each with a strict zod input and output schema (SR-075). The main validates inputs,
 * the preload validates outputs. Errors are RFC 9457 problems without stack, absolute paths or content.
 */

/**
 * Version of this contract (docs/contratos/ipc.md). v1.2 only added methods and optional output fields; v1.3 adds
 * `ConnectionState.lastErrorCode` (optional) and the `HOOKS_BINARIES_TAMPERED` problem; v1.4 adds
 * `PendingInteraction.sessionRule.scope` and `.target` (optional, hosted-perms). USO-01 (2026-10-28) adds, without
 * changing the number (a parallel task may also bump it; the techlead picks the label), `HooksStatus.failures`
 * (optional) and the `hooks_dir_unsafe` issue. USO-03..11 (2026-10-28, lead-backend #2) also add, without changing the
 * number, the `AUTH_REQUIRED` problem, the session rule scope `edit_folder` (USO-05-CORR dropped the `command_prefix`
 * scope added the same day, after the security review), the optional `ProjectFolderInspection.otherSettings`, and raise
 * the answer limit to 20 every 10 s per session (USO-11). All compatible: new enum values and optional fields only.
 * R29 (2026-10-29, lead-backend) adds, without changing the number: `createHostedSession.projectKind` / `videoFormat` /
 * `videoSource` (optional), the method `resumeSession` and `getControlState.sessionStoppedAt` (always sent).
 */
export const IPC_CONTRACT_VERSION = '1.4';

// ------------------------------------------------------------------------------------------- limits

export const MAX_STRING_LENGTH = 65_536;
export const MAX_MESSAGE_CHARS = 8_000;
export const MAX_ARRAY_LENGTH = 1_000;
export const MAX_PAGE_LIMIT = 200;
export const DEFAULT_PAGE_LIMIT = 50;

const text = (max: number = MAX_STRING_LENGTH) => z.string().max(max);
const list = <T extends z.ZodType>(item: T, max: number = MAX_ARRAY_LENGTH) =>
  z.array(item).max(max);

/** Counts Unicode code points (what the user perceives as characters for the 8,000 limit, SR-036). */
export function codePointLength(value: string): number {
  let n = 0;
  for (const _ of value) n += 1;
  return n;
}

/** Text sent to an agent: 1..8,000 characters (SR-036/SR-039). */
export const AgentMessageTextSchema = z
  .string()
  .min(1)
  .max(MAX_MESSAGE_CHARS * 2)
  .refine((s) => codePointLength(s) <= MAX_MESSAGE_CHARS, {
    message: `at most ${String(MAX_MESSAGE_CHARS)} characters`,
  })
  .refine((s) => s.trim().length > 0, { message: 'must not be blank' });

const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const Timestamp = UtcTimestampSchema;

// --------------------------------------------------------------------------------- RFC 9457 problem

/** Stable error codes (consumers depend on them). Status and PT-BR title per code. */
export const PROBLEM_CATALOG = {
  VALIDATION_FAILED: { status: 400, title: 'Entrada inválida' },
  SENDER_REJECTED: { status: 403, title: 'Origem da chamada não permitida' },
  NOT_FOUND: { status: 404, title: 'Não encontrado' },
  SESSION_NOT_FOUND: { status: 404, title: 'Sessão não encontrada' },
  AGENT_NOT_FOUND: { status: 404, title: 'Agente não encontrado nesta sessão' },
  REQUEST_NOT_FOUND: { status: 404, title: 'Pedido não encontrado' },
  CONFLICT: { status: 409, title: 'Conflito com o estado atual' },
  AGENT_ENDED: { status: 409, title: 'O agente já encerrou' },
  SESSION_NOT_ACTIVE: { status: 409, title: 'A sessão não está ativa' },
  REQUEST_ALREADY_ANSWERED: { status: 409, title: 'Pedido já respondido' },
  INPUT_HASH_MISMATCH: { status: 409, title: 'A entrada exibida não confere com o pedido' },
  WINDOW_NOT_FOCUSED: { status: 409, title: 'A janela do app não está em foco' },
  CARD_TOO_RECENT: { status: 409, title: 'O cartão acabou de aparecer; confira antes de aprovar' },
  OPERATION_IN_PROGRESS: { status: 409, title: 'Já existe uma operação em andamento' },
  REQUEST_EXPIRED: { status: 410, title: 'Pedido expirado ou cancelado' },
  API_KEY_NOT_CONFIGURED: { status: 412, title: 'Chave da API não configurada' },
  /**
   * USO-08: the Claude Code of a hosted session has no valid login (or the API key was refused): the host ends the
   * session with this code in `status.error` and in `session_end.payload.error_code`.
   */
  AUTH_REQUIRED: { status: 401, title: 'O Claude Code não está conectado' },
  /** v1.2 (O2-BE-03e.1, P-6): the hook executables or their manifest are not where the main looks; `installHooks`. */
  HOOKS_BINARIES_MISSING: { status: 412, title: 'Programas dos hooks não encontrados' },
  /**
   * v1.3 (O3-CORR-2.2, QA-210): the copy of the hook executables shipped with the app does not match its manifest, so
   * the installed ones cannot be repaired from it; `installHooks`. The fix is to reinstall the app.
   */
  HOOKS_BINARIES_TAMPERED: { status: 412, title: 'Os programas dos hooks foram alterados' },
  PAYLOAD_TOO_LARGE: { status: 413, title: 'Conteúdo grande demais' },
  FOLDER_NOT_ALLOWED: { status: 422, title: 'Pasta não permitida para sessão hospedada' },
  PERMISSION_MODE_NOT_ALLOWED: { status: 422, title: 'Modo de permissão não permitido' },
  RATE_LIMITED: { status: 429, title: 'Muitas ações em pouco tempo' },
  /** v1.2: the control queue of the target is full (pedido O2-BE-03b §2.3); possible in `sendMessage`. */
  QUEUE_FULL: { status: 429, title: 'A fila de mensagens deste agente está cheia.' },
  /** v1.2: the host already runs the maximum of simultaneous hosted sessions (pedido O2-BE-03a §2). */
  SESSION_LIMIT_REACHED: { status: 429, title: 'Limite de sessões simultâneas atingido' },
  INTERNAL_ERROR: { status: 500, title: 'Erro interno' },
  ENCRYPTION_UNAVAILABLE: { status: 503, title: 'Criptografia do sistema indisponível' },
  HOST_UNAVAILABLE: { status: 503, title: 'Serviço interno indisponível' },
} as const satisfies Record<string, { status: number; title: string }>;

export type ProblemCode = keyof typeof PROBLEM_CATALOG;
export const PROBLEM_CODES = Object.keys(PROBLEM_CATALOG) as [ProblemCode, ...ProblemCode[]];

const SCREAMING_SNAKE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

/** Rejects texts that leak internals: absolute paths, UNC paths, file URLs, stack frames. */
const SENSITIVE_TEXT =
  /(?:\b[A-Za-z]:[\\/])|(?:\\\\[^\s\\]+\\)|(?:file:\/\/)|(?:\n\s*at\s)|(?:(?:^|\s)\/(?:Users|home|root|etc|var|tmp)\/)/;
export function isSafeProblemText(value: string): boolean {
  return !SENSITIVE_TEXT.test(value);
}
const safeText = (max: number) =>
  text(max).refine(isSafeProblemText, { message: 'must not contain paths or stack traces' });

export const ProblemFieldErrorSchema = z.strictObject({
  /** Dotted path of the invalid input field (e.g. `text`, `answers.0`). */
  path: safeText(200),
  code: z.string().regex(SCREAMING_SNAKE).max(64),
  message: safeText(500),
});

export const ProblemSchema = z.strictObject({
  type: z.string().regex(/^urn:escritorio:problem:[a-z0-9-]{1,64}$/),
  title: safeText(200),
  status: z.int().min(400).max(599),
  detail: safeText(1000).optional(),
  instance: z
    .string()
    .regex(/^urn:escritorio:request:[0-9a-f-]{36}$/)
    .optional(),
  code: z.enum(PROBLEM_CODES),
  errors: list(ProblemFieldErrorSchema, 100).optional(),
});
export type Problem = z.infer<typeof ProblemSchema>;

/** Builds a Problem from the catalog (pure; the main fills `instance` with the request id). */
export function problem(
  code: ProblemCode,
  extra: {
    detail?: string;
    instance?: string;
    errors?: z.infer<typeof ProblemFieldErrorSchema>[];
  } = {},
): Problem {
  const { status, title } = PROBLEM_CATALOG[code];
  const out: Problem = {
    type: `urn:escritorio:problem:${code.toLowerCase().replaceAll('_', '-')}`,
    title,
    status,
    code,
  };
  if (extra.detail !== undefined) out.detail = extra.detail;
  if (extra.instance !== undefined) out.instance = extra.instance;
  if (extra.errors !== undefined) out.errors = extra.errors;
  return out;
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: Problem };

export function resultSchema<T extends z.ZodType>(data: T) {
  return z.discriminatedUnion('ok', [
    z.strictObject({ ok: z.literal(true), data }),
    z.strictObject({ ok: z.literal(false), error: ProblemSchema }),
  ]);
}

// ---------------------------------------------------------------------------------- shared shapes

export const CursorSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9_-]+$/);
const pageInput = {
  cursor: CursorSchema.optional(),
  limit: z.int().min(1).max(MAX_PAGE_LIMIT).optional(),
};
export function pageSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({ items: list(item, MAX_PAGE_LIMIT), nextCursor: CursorSchema.nullable() });
}

/** Internal ids generated by the app are UUIDv7. */
export const ProjectIdSchema = uuidV7;
/** `null` = main thread of the session (SR-034: null is its own value). */
export const AgentRefSchema = AgentIdSchema.nullable();
/** SDK `requestId` of a canUseTool call (UUID). */
export const InteractionRequestIdSchema = z.uuid();

/** Modes offered for hosted sessions: the SDK `PermissionMode` minus `bypassPermissions` (REC-10). */
export const HOSTED_PERMISSION_MODES = [
  'default',
  'acceptEdits',
  'plan',
  'dontAsk',
  'auto',
] as const;
/** Modes that widen what runs without asking: they require native confirmation (REC-10/REC-13, SR-092). */
export const PERMISSIVE_PERMISSION_MODES: readonly HostedPermissionMode[] = ['acceptEdits', 'auto'];
export const HostedPermissionModeSchema = z.enum(HOSTED_PERMISSION_MODES);
export type HostedPermissionMode = z.infer<typeof HostedPermissionModeSchema>;

export const AccessModeSchema = z.enum(['claude-login', 'api-key']);

/**
 * R29 (2026-10-29): type of project picked in "Novo projeto" (`createHostedSession.projectKind`, optional). The main
 * builds the initial prompt with the label: `/techlead [Tipo: <rótulo>] <descrição>`; for `video`,
 * `/techlead [Tipo: Vídeo · Formato: <rótulo> · Ponto de partida: <rótulo>] <descrição>`. The labels are part of the
 * contract (the renderer may show the same text).
 */
export const PROJECT_KINDS = [
  'app',
  'site',
  'sistema-web',
  'sistema-windows',
  'design',
  'video',
  'social',
  'outro',
] as const;
export const ProjectKindSchema = z.enum(PROJECT_KINDS);
export type ProjectKind = z.infer<typeof ProjectKindSchema>;
export const PROJECT_KIND_LABELS: Readonly<Record<ProjectKind, string>> = Object.freeze({
  app: 'Aplicativo (iOS/Android)',
  site: 'Site ou landing page',
  'sistema-web': 'Sistema web',
  'sistema-windows': 'Sistema para Windows',
  design: 'Design ou marca',
  video: 'Vídeo',
  social: 'Mídia social (posts e cronograma)',
  outro: 'Outro',
});

/** R29: format of a `video` project (required with `projectKind: "video"`, refused with any other kind). */
export const VIDEO_FORMATS = ['reels', 'feed', 'stories', 'shorts', 'youtube'] as const;
export const VideoFormatSchema = z.enum(VIDEO_FORMATS);
export type VideoFormat = z.infer<typeof VideoFormatSchema>;
export const VIDEO_FORMAT_LABELS: Readonly<Record<VideoFormat, string>> = Object.freeze({
  reels: 'Reels (Instagram, 9:16)',
  feed: 'Feed do Instagram (4:5)',
  stories: 'Stories (9:16)',
  shorts: 'Shorts (YouTube, 9:16)',
  youtube: 'YouTube (16:9)',
});

/** R29: starting point of a `video` project (same rule as {@link VIDEO_FORMATS}). */
export const VIDEO_SOURCES = ['bruto', 'prompt'] as const;
export const VideoSourceSchema = z.enum(VIDEO_SOURCES);
export type VideoSource = z.infer<typeof VideoSourceSchema>;
export const VIDEO_SOURCE_LABELS: Readonly<Record<VideoSource, string>> = Object.freeze({
  bruto: 'vídeo bruto na pasta do projeto',
  prompt: 'do zero, por prompt',
});

export const ProjectSummarySchema = z.strictObject({
  projectId: ProjectIdSchema,
  name: text(256),
  /** Display path of the project folder (the user's own data). */
  dir: text(4096),
  lastActivityAt: Timestamp.nullable(),
  sessionCount: z.int().nonnegative(),
  activeSessionCount: z.int().nonnegative(),
});

export const SessionStatusSchema = z.enum([
  'active',
  'idle',
  'waiting_user',
  'stopping',
  'stopped',
  'ended',
]);
/** v1.2 (L-01): at most this many distinct agent types in `SessionSummary.activeAgentTypes` (the team size). */
export const MAX_ACTIVE_AGENT_TYPES = 33;

export const SessionSummarySchema = z.strictObject({
  sessionId: SessionIdSchema,
  projectId: ProjectIdSchema,
  origin: z.enum(['external', 'hosted']),
  status: SessionStatusSchema,
  title: text(256).nullable(),
  startedAt: Timestamp,
  lastEventAt: Timestamp,
  activeAgents: z.int().nonnegative(),
  /** "Precisa de você" (RF-06): pending question/permission or blocked. */
  needsAttention: z.boolean(),
  /** v1.2 (L-01): `agent_type` of the agents active now, without duplicates. */
  activeAgentTypes: list(text(256), MAX_ACTIVE_AGENT_TYPES).optional(),
  /** v1.2 (L-17): events stored for the session. */
  eventCount: z.int().nonnegative().optional(),
});

/**
 * Opaque replay state: its schema belongs to packages/core (O1); versioned by `stateVersion`.
 * P-2 (v1.2): `seq` is `events.seq` of the LAST event applied to `state` (ingestion order, unique and increasing per
 * installation). The canonical order of the timeline is `(ts, seq)`.
 */
export const ReplaySnapshotSchema = z.strictObject({
  seq: z.int().nonnegative(),
  ts: Timestamp,
  eventId: uuidV7,
  stateVersion: z.int().positive(),
  /** SEC-039: JSON only, bounded (depth, nodes, string units); the shape belongs to packages/core. */
  state: JsonValueSchema,
});

const TokensSchema = z.strictObject({
  input: z.int().nonnegative(),
  output: z.int().nonnegative(),
  cacheCreation: z.int().nonnegative(),
  cacheRead: z.int().nonnegative(),
});

/**
 * Metrics v0 (provisional). OBSOLETE since v1.2: use `getMetricsV1` (`MetricsV1Schema`). `getMetrics` keeps returning this
 * shape, derived by the main from the v1 metrics. `null` = unavailable, never estimated.
 */
export const MetricsV0Schema = z.strictObject({
  version: z.literal(0),
  scope: z.enum(['session', 'agent', 'project']),
  id: text(256),
  from: Timestamp.nullable(),
  to: Timestamp.nullable(),
  durationMs: z.int().nonnegative().nullable(),
  tokens: TokensSchema.nullable(),
  toolCalls: z.int().nonnegative(),
  errors: z.int().nonnegative(),
  agents: list(
    z.strictObject({
      agentId: AgentRefSchema,
      agentType: text(256).nullable(),
      durationMs: z.int().nonnegative().nullable(),
      tokens: TokensSchema.nullable(),
      toolCalls: z.int().nonnegative(),
      errors: z.int().nonnegative(),
    }),
  ),
});

/** Relative display path: no drive letter, UNC, leading slash or `..` segment. */
export function isRelativeDisplayPath(value: string): boolean {
  return (
    value.length > 0 &&
    !/^(?:[A-Za-z]:|[\\/])/.test(value) &&
    !value.split(/[\\/]/).some((segment) => segment === '..')
  );
}

/**
 * Markdown read by the main from the session folder (v1.1): `docs/techlead/status.md` for the wall board (RF-11)
 * and the agent report (RF-12). Only the paths of SR-045, at most 1 MiB read; the renderer gets at most
 * 64 KiB of masked text (SR-075) with `truncated`. Rendered as Markdown with the rules of SR-105.
 */
export const SessionDocumentSchema = z.strictObject({
  outcome: z.literal('available'),
  /**
   * Display path relative to the session folder (e.g. `docs/techlead/status.md`); never absolute.
   * `null` when the text did not come from a file (`last_assistant_message`).
   */
  relativePath: text(512)
    .refine(isRelativeDisplayPath, { message: 'must be a relative path' })
    .nullable(),
  markdown: text(),
  truncated: z.boolean(),
  updatedAt: Timestamp,
});
export const SessionDocumentUnavailableSchema = z.strictObject({
  outcome: z.literal('unavailable'),
  reason: z.enum(['no_file', 'session_dir_unknown', 'not_allowed', 'unreadable']),
});

/** v1.2 (L-02): wave parsed by the main from a strict "Onda N de M" header of the board. */
export const BoardWaveSchema = z
  .strictObject({ current: z.int().min(1).max(1000), total: z.int().min(1).max(1000) })
  .refine((w) => w.current <= w.total, { message: 'current must not exceed total' });

/**
 * v1.2 (pedido O2-BE-03a §2): `sent` = handed to the hosted session's streaming input, not yet seen by the model;
 * `cancelled` = withdrawn before delivery (interrupt with `cancel_queued`, stop). The control channel of external
 * sessions keeps using `queued -> delivered | failed`; `failed` with `reason: 'cancelled'` stays valid for old producers.
 */
export const MessageStatusSchema = z.enum([
  'queued',
  'sent',
  'delivered',
  'unconfirmed',
  'failed',
  'cancelled',
]);
export const MessageFailureReasonSchema = z.enum([
  'agent_ended',
  'session_ended',
  'block_too_large',
  'cancelled',
]);
export const MessageStatusPayloadSchema = z.strictObject({
  messageId: uuidV7,
  status: MessageStatusSchema,
  reason: MessageFailureReasonSchema.optional(),
  updatedAt: Timestamp,
});

const QuestionOptionSchema = z.strictObject({
  label: text(200),
  description: text(2000),
  preview: text().optional(),
});
export const QuestionSchema = z.strictObject({
  question: text(2000),
  header: text(100),
  multiSelect: z.boolean(),
  options: list(QuestionOptionSchema, 4),
});

/**
 * v1.4 (hosted-perms): what "aprovar para a sessão" covers, for the card text. `command` = this exact command (Bash,
 * PowerShell); `domain` = this domain (WebFetch); `read_file` = reading this file only; `read_folder` = reading this
 * folder and what is inside it. Reads never become a write rule.
 * USO-05: `edit_folder` = creating and editing files inside the session folder `target` and its subfolders (the rule is
 * `Edit(<folder>/**)`; the CLI still asks for its sensitive files: `.git`, `.claude`, `.vscode`...).
 * USO-05-CORR (2026-10-28, after the security review): there is NO `command_prefix` scope. The host never offers a
 * prefix command rule — a prefix let a later call reach another path (a UNC share, a device path, a `HKLM:`/`Env:`/
 * `Cert:` provider) or a pager/exec option — only the exact command (`command`), which cannot be generalized. A renderer
 * that does not know a scope reads the words from `toolName` and `ruleContent`.
 */
export const SESSION_RULE_SCOPES = [
  'command',
  'domain',
  'read_file',
  'read_folder',
  'edit_folder',
] as const;
export type SessionRuleScope = (typeof SESSION_RULE_SCOPES)[number];
export const SessionRuleScopeSchema = z.enum(SESSION_RULE_SCOPES);

export const PendingInteractionSchema = z.strictObject({
  requestId: InteractionRequestIdSchema,
  toolUseId: ToolUseIdSchema,
  sessionId: SessionIdSchema,
  agentId: AgentRefSchema,
  kind: z.enum(['permission', 'question']),
  toolName: text(256),
  /** Tool input as displayed (masked by the main). Its SHA-256 binds the answer (SR-077). */
  input: JsonObjectSchema,
  inputSha256: Sha256Hex,
  /** Parsed questions when `kind = "question"` (rendered as Markdown only, SR-094/SR-105). */
  questions: list(QuestionSchema, 4).optional(),
  title: text(500).optional(),
  decisionReason: text(1000).optional(),
  /**
   * Rule "aprovar para a sessão" would apply, built by the host from the request (never from `suggestions`, SR-093).
   * Present = the card offers it: the renderer shows the button only then (absent -> only "allow once" / "deny").
   * v1.4: `scope` (what it covers) and `target` (the command, the domain or the Windows path, masked); both optional,
   * absent from a v1.3 producer.
   */
  sessionRule: z
    .strictObject({
      toolName: text(256),
      ruleContent: text(4096).optional(),
      scope: SessionRuleScopeSchema.optional(),
      target: text(4096).optional(),
    })
    .optional(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
});

export const InteractionResolvedSchema = z.strictObject({
  requestId: InteractionRequestIdSchema,
  sessionId: SessionIdSchema,
  outcome: z.enum(['answered', 'denied', 'expired', 'aborted', 'session_closed']),
});

/**
 * v1.3 (O3-CORR-2.2): every code the ingestor reports as `lastErrorCode` (apps/desktop/src/main/ingest/engine.ts and
 * service.ts). A closed list (AUT-R1-i2): the main maps anything else to `null`, never forwards a free code.
 *  - `disk_low` / `disk_critical`: warnings (SR-126); the ingestion goes on (`critical` stores events without payloads);
 *  - `disk_full` / `io_error`: a write failed (no space / any other I/O error); the ingestor retries with backoff;
 *  - `db_integrity_failed`: the database failed `quick_check` on open (SR-127): recovery mode, never reopened alone;
 *  - `db_backup_failed`: the verified backup before the migrations failed; the open is retried;
 *  - `db_open_failed`: the database could not be opened; the open is retried;
 *  - `worker_crashed`: the ingestion worker crashed too often and was stopped for good (restart the app).
 */
export const INGEST_ERROR_CODES = [
  'disk_low',
  'disk_critical',
  'disk_full',
  'io_error',
  'db_integrity_failed',
  'db_backup_failed',
  'db_open_failed',
  'worker_crashed',
] as const;
export type IngestErrorCode = (typeof INGEST_ERROR_CODES)[number];
export const IngestErrorCodeSchema = z.enum(INGEST_ERROR_CODES);

/** Maps a raw ingestor code to the closed list; unknown, empty or non-string values become `null`. */
export function toIngestErrorCode(value: unknown): IngestErrorCode | null {
  return typeof value === 'string' && (INGEST_ERROR_CODES as readonly string[]).includes(value)
    ? (value as IngestErrorCode)
    : null;
}

export const ConnectionStateSchema = z.strictObject({
  ingest: z.enum(['live', 'catching_up', 'stopped']),
  controlServer: z.enum(['up', 'down']),
  hooks: z.enum(['installed', 'not_installed', 'outdated', 'broken']),
  lastEventAt: Timestamp.nullable(),
  /** v1.2 (L-03): spool lines known to be unread (best effort); 0 when live. */
  pendingEvents: z.int().nonnegative().optional(),
  /** v1.2 (L-14, SR-089): whether the embedded Electron still has upstream security support. */
  electronSupport: z.enum(['supported', 'eol']).optional(),
  /**
   * v1.3: stable code of the last problem of the ingestion (`INGEST_ERROR_CODES`), `null` when healthy. `disk_low` and
   * `disk_critical` come with `ingest` still `live`/`catching_up` (warnings); the others usually with `stopped`.
   * Absent = a v1.2 producer (treat as unknown, not as healthy).
   */
  lastErrorCode: IngestErrorCodeSchema.nullable().optional(),
});

/**
 * USO-01: why installed hooks are failing, read by the main from the diagnostic files the native hooks write when they
 * cannot do their job (`%USERPROFILE%\.abajur\diag`, metadata only: time, hook, code). The main maps the raw code of
 * the hook to this closed list:
 * - `config_missing` / `config_invalid`: `escritorio-hook.json` absent (after an update of the app) or refused;
 * - `spool_redirected`: the spool write was carried somewhere else (MSIX virtualisation of Claude Desktop, junction) and
 *   refused by SEC-016;
 * - `spool_unwritable` / `spool_full`: the spool folder cannot be written / the session files reached the rotation limit;
 * - `key_mismatch` / `key_unreadable`: the control key read by the hook is not the app's / cannot be read safely;
 * - `server_refused`: the control hook refused the app as the server of its pipe (other image, account or integrity);
 * - `internal`: anything else (watchdog, random source, panic).
 */
export const HOOK_FAILURE_REASONS = [
  'config_missing',
  'config_invalid',
  'spool_redirected',
  'spool_unwritable',
  'spool_full',
  'key_mismatch',
  'key_unreadable',
  'server_refused',
  'internal',
] as const;
export const HookFailureReasonSchema = z.enum(HOOK_FAILURE_REASONS);
export type HookFailureReason = z.infer<typeof HookFailureReasonSchema>;

/** USO-01: one hook that failed since its last success (at most one item per hook). */
export const HookFailureSchema = z.strictObject({
  /** `observe` = the events (spool); `ctl` = the control of the agents (pause, stop, messages). */
  hook: z.enum(['observe', 'ctl']),
  /** Reason of the LAST failure recorded. */
  reason: HookFailureReasonSchema,
  /** First failure recorded since the last success of that hook. */
  since: Timestamp,
  /** Last failure recorded. */
  lastAt: Timestamp,
  /** Failures recorded since the last success (one per hook run; bounded by the size of the diagnostic files). */
  count: z.int().positive().max(1_000_000),
});

export const HooksStatusSchema = z.strictObject({
  state: z.enum(['installed', 'not_installed', 'outdated', 'broken']),
  version: text(64).nullable(),
  issues: list(
    z.enum([
      'disable_all_hooks',
      'allow_managed_hooks_only',
      'executable_missing',
      'executable_hash_mismatch',
      'settings_unreadable',
      /** USO-01: `%USERPROFILE%\.abajur` (or one of its folders) is a junction / symbolic link: the app does not use it. */
      'hooks_dir_unsafe',
    ]),
    16,
  ),
  /** USO-01: hooks that are failing now (absent or empty = no failure recorded since the last success). */
  failures: list(HookFailureSchema, 2).optional(),
});

const SoundBusSchema = z.strictObject({ enabled: z.boolean(), volume: z.number().min(0).max(1) });
export const SoundSettingsSchema = z.strictObject({
  muted: z.boolean(),
  volume: z.number().min(0).max(1),
  /** v1.2 (L-04): per-bus settings (docs/design/sons.md §2). Absent = every bus enabled at the general volume. */
  buses: z
    .strictObject({ ui: SoundBusSchema, cena: SoundBusSchema, ambiente: SoundBusSchema })
    .optional(),
});

/** v1.2 (L-12): what exactly a notification is about (`needs_you`: permission/question/plan/blocked; `error`: ...). */
export const NOTIFICATION_SUBKINDS = [
  'permission',
  'question',
  'plan',
  'blocked',
  'repeated',
  'session',
  'expired',
] as const;

export const NotificationPayloadSchema = z.strictObject({
  notificationId: uuidV7,
  kind: z.enum(['needs_you', 'wave_done', 'error', 'delivered']),
  /** v1.2 (L-12). */
  subkind: z.enum(NOTIFICATION_SUBKINDS).optional(),
  sessionId: SessionIdSchema,
  title: text(200),
  body: text(500),
  /**
   * v1.2 (L-12): the Windows notification played its own sound (the UI then stays silent). R29 (B9, 2026-10-29): every
   * Windows notification of the app is silent, so the main always sends `false`; the type stays boolean for old
   * producers.
   */
  systemSound: z.boolean().optional(),
  createdAt: Timestamp,
});

// ------------------------------------------------------------------------------ v1.2: control channel

/**
 * `redact_version` of the `user_action` events built by the control API (pedido O2-BE-03b §2.2). The event never carries
 * free text (ids, codes and the SHA-256 of the message only), so nothing goes through `redact`. In those events
 * `project_dir` is `null`: the ingestor fills it by joining with the session.
 */
export const USER_ACTION_REDACT_VERSION = 'control-api-no-text-v1';

/** Notices of the control channel (pedido O2-BE-03b §2.1). `message` is a constant PT-BR text, never interpolated. */
export const CONTROL_NOTICE_KINDS = [
  'pause_auto_released',
  'pipe_in_use',
  'acl_not_applied',
  'key_restored',
  'state_quarantined',
  'server_restarted',
  'server_down',
] as const;
const noticeText = text(200);
const plainNotice = <K extends string>(kind: K) =>
  z.strictObject({ kind: z.literal(kind), at: Timestamp, message: noticeText });
export const ControlNoticeSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('pause_auto_released'),
    target: z.strictObject({ sessionId: SessionIdSchema, agentId: AgentRefSchema }),
    at: Timestamp,
    message: noticeText,
  }),
  plainNotice('pipe_in_use'),
  plainNotice('acl_not_applied'),
  plainNotice('key_restored'),
  plainNotice('state_quarantined'),
  plainNotice('server_restarted'),
  z.strictObject({
    kind: z.literal('server_down'),
    at: Timestamp,
    /** Stable diagnostic code (`control_entry_missing`, `exit_1`, `restart_limit`...). */
    code: z
      .string()
      .regex(/^[A-Za-z0-9_.:-]{1,64}$/)
      .nullable(),
    message: noticeText,
  }),
]);
export type ControlNotice = z.infer<typeof ControlNoticeSchema>;
export type ControlNoticeKind = ControlNotice['kind'];

/** v1.2 (L-06): control state of one target. `stopped` wins over `paused`. */
export const AgentControlStateSchema = z.enum(['running', 'paused', 'stopped']);
export const ControlTargetStateSchema = z.strictObject({
  agentId: AgentRefSchema,
  state: AgentControlStateSchema,
  /** End of the pause (only when `state = "paused"`). */
  pausedUntil: Timestamp.nullable(),
  /** Messages still queued for the target. */
  queued: z.int().nonnegative(),
});
export const ControlStatePayloadSchema = z.strictObject({
  sessionId: SessionIdSchema,
  agentId: AgentRefSchema,
  state: AgentControlStateSchema,
  pausedUntil: Timestamp.nullable(),
});

// ------------------------------------------------------------------------- v1.2: hosted sessions

/** v1.2 (L-08, SR-114): what the console shows permanently about a hosted session. */
export const HostedSessionInfoSchema = z.strictObject({
  hostedSessionId: uuidV7,
  access: AccessModeSchema,
  permissionMode: HostedPermissionModeSchema,
  /** `settingSources: ["user","project"]` + project MCP were confirmed and loaded (SR-090). */
  projectSettingsLoaded: z.boolean(),
  state: z.enum(['running', 'stopping', 'ended']),
  startedAt: Timestamp,
});

/** Files of a project folder that change what a hosted session runs (SR-090), relative to the folder. */
export const PROJECT_SETTINGS_FILES = [
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.mcp.json',
] as const;
export const ProjectSettingsFileSchema = z.enum(PROJECT_SETTINGS_FILES);
export const MAX_INSPECTED_FILE_BYTES = 1_048_576;
/** Items of each list of the inspection; more than this sets `truncated`. */
export const MAX_INSPECTION_ITEMS = 100;

const inspectionList = <T extends z.ZodType>(item: T) => list(item, MAX_INSPECTION_ITEMS);
/**
 * v1.2 (L-19, SR-090): pre-flight of a picked folder, masked by the main. Only names and masked commands: never
 * the values of `env`, never file contents. `settingsSha256` is what `createHostedSession` binds the confirmation to:
 * SHA-256 of the UTF-8 text `"<relativePath>\n<sha256>\n"` of each file read, in the order of `PROJECT_SETTINGS_FILES`
 * (`null` when none of the files exists).
 */
export const ProjectFolderInspectionSchema = z.strictObject({
  displayPath: text(4096),
  files: list(
    z.strictObject({
      relativePath: ProjectSettingsFileSchema,
      /** `read`: parsed; `invalid_json`; `too_large` (> 1 MiB, not read); `unreadable`; `not_allowed` (link, not a file). */
      status: z.enum(['read', 'invalid_json', 'too_large', 'unreadable', 'not_allowed']),
      bytes: z.int().nonnegative(),
      /** SHA-256 of the bytes when the file was read (`read` / `invalid_json`), else `null`. */
      sha256: Sha256Hex.nullable(),
    }),
    PROJECT_SETTINGS_FILES.length,
  ),
  settingsSha256: Sha256Hex.nullable(),
  /** Hooks: event + masked command (they run commands as soon as the session starts). */
  hooks: inspectionList(
    z.strictObject({
      file: ProjectSettingsFileSchema,
      event: text(64),
      matcher: text(256).nullable(),
      command: text(512),
    }),
  ),
  /** MCP servers: name + transport only. */
  mcpServers: inspectionList(
    z.strictObject({
      file: ProjectSettingsFileSchema,
      name: text(128),
      type: z.enum(['stdio', 'http', 'sse', 'unknown']),
    }),
  ),
  /** `permissions.allow` rules (masked): they approve tools without asking. */
  allowRules: inspectionList(z.strictObject({ file: ProjectSettingsFileSchema, rule: text(512) })),
  /** Only the NAMES of the `env` variables. */
  envNames: inspectionList(z.strictObject({ file: ProjectSettingsFileSchema, name: text(128) })),
  /** `permissions.defaultMode` of each settings file that declares one. */
  defaultModes: list(
    z.strictObject({ file: ProjectSettingsFileSchema, mode: text(64) }),
    PROJECT_SETTINGS_FILES.length,
  ),
  /** Names in `.claude/agents`, `.claude/commands` (files) and `.claude/skills` (folders). */
  agents: inspectionList(text(128)),
  commands: inspectionList(text(128)),
  skills: inspectionList(text(128)),
  /** Some list had more items than the limit (the dialog says "e mais N"). */
  truncated: z.boolean(),
  /**
   * USO-06 (optional, compatible): the documented settings that only hold data (`model`, `language`, `outputStyle`...)
   * and have text in their value: the setting name + its masked value. They do NOT run anything, so they are not in
   * `hooks` any more;
   * a data key that holds a `command`/`*Helper` still goes to `hooks`, and an unknown key still fails the inspection.
   */
  otherSettings: inspectionList(
    z.strictObject({ file: ProjectSettingsFileSchema, name: text(64), value: text(512) }),
  ).optional(),
});

// ------------------------------------------------------------------------------ v1.2: openExternal

export const MAX_EXTERNAL_URL_LENGTH = 2_048;

/**
 * SR-081 / L-21: the normalized form of a URL the main may open in the system browser, or `null`. Only `https:`, no
 * user/password, a host, at most 2,048 characters, no whitespace, backslash or control characters (the WHATWG parser
 * would silently drop or rewrite them). The result is `URL.href` (punycode host), which is what the confirmation shows.
 */
export function normalizeExternalUrl(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_EXTERNAL_URL_LENGTH)
    return null;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw.charCodeAt(i);
    if (c <= 0x20 || c === 0x7f || c === 0x5c) return null;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.hostname === ''
  ) {
    return null;
  }
  return url.href.length > MAX_EXTERNAL_URL_LENGTH ? null : url.href;
}

export const ExternalUrlSchema = z
  .string()
  .max(MAX_EXTERNAL_URL_LENGTH)
  .refine((u) => normalizeExternalUrl(u) !== null, {
    message: 'only https URLs without credentials',
  });

/** Name of a backup file (L-05): a single path segment, never a path. */
export const BackupFileNameSchema = text(255).refine(
  (n) => n.length > 0 && !/[\\/:]/.test(n) && n !== '.' && n !== '..',
  { message: 'must be a file name' },
);

const Cancelled = z.strictObject({ outcome: z.literal('cancelled') });

/** Input of `getMetrics` and `getMetricsV1`. */
export const MetricsInputSchema = z.discriminatedUnion('scope', [
  z.strictObject({ scope: z.literal('project'), projectId: ProjectIdSchema }),
  z.strictObject({ scope: z.literal('session'), sessionId: SessionIdSchema }),
  z.strictObject({
    scope: z.literal('agent'),
    sessionId: SessionIdSchema,
    agentId: AgentRefSchema,
  }),
]);
/** Input of methods without parameters: the API function takes no argument. */
export const EmptyInputSchema = z.strictObject({});
const empty = EmptyInputSchema;

// ------------------------------------------------------------------------------------ method table

export type NativeConfirmation = 'never' | 'always' | 'conditional';
export type RateLimit =
  | { readonly max: number; readonly windowMs: number; readonly per: 'agent' | 'session' | 'app' }
  | { readonly concurrency: 1 };

export interface InvokeSpec<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  readonly kind: 'invoke';
  readonly input: I;
  readonly output: O;
  /** REC-13 / SR-076: executed only after a click in a main-process dialog (default button: Cancel). */
  readonly nativeConfirmation: NativeConfirmation;
  readonly confirmationNote?: string;
  /** SR-039. `null` = no specific limit. */
  readonly rateLimit: RateLimit | null;
}

export interface SubscribeSpec<P extends z.ZodType = z.ZodType> {
  readonly kind: 'subscribe';
  /** The listener receives only this payload (SR-073: no IPC event object, no sender). */
  readonly payload: P;
}

function invoke<I extends z.ZodType, O extends z.ZodType>(
  spec: Omit<InvokeSpec<I, O>, 'kind'>,
): InvokeSpec<I, O> {
  return { kind: 'invoke', ...spec };
}
function subscribe<P extends z.ZodType>(payload: P): SubscribeSpec<P> {
  return { kind: 'subscribe', payload };
}

const MESSAGE_LIMIT: RateLimit = { max: 10, windowMs: 60_000, per: 'agent' };
const CONTROL_LIMIT: RateLimit = { max: 30, windowMs: 60_000, per: 'app' };
/**
 * Answers to cards (answerQuestion + answerPermission, shared) per session. USO-11: 5 every 10 s stopped a person who
 * approves several cards in a row; 20 every 10 s is out of reach for a person (each card stays locked 700 ms and needs
 * the focused window, checked in the main) and still a ceiling against automation.
 */
const APPROVAL_LIMIT: RateLimit = { max: 20, windowMs: 10_000, per: 'session' };
const ONE_AT_A_TIME: RateLimit = { concurrency: 1 };
/** v1.2: `openExternal` (every call also asks in a native dialog). */
const OPEN_EXTERNAL_LIMIT: RateLimit = { max: 10, windowMs: 60_000, per: 'app' };

export const IPC_CONTRACT = {
  // ---- projects, sessions, timeline, replay, metrics
  listProjects: invoke({
    input: z.strictObject({ ...pageInput }),
    output: pageSchema(ProjectSummarySchema),
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  listSessions: invoke({
    input: z.strictObject({
      ...pageInput,
      projectId: ProjectIdSchema.optional(),
      status: SessionStatusSchema.optional(),
    }),
    output: pageSchema(SessionSummarySchema),
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  getSessionTimeline: invoke({
    input: z.strictObject({
      ...pageInput,
      sessionId: SessionIdSchema,
      from: Timestamp.optional(),
      to: Timestamp.optional(),
      kinds: list(z.enum(EVENT_KINDS), EVENT_KINDS.length).optional(),
      agentId: AgentRefSchema.optional(),
    }),
    /** Events are masked by the main before leaving it (RF-04, IP-08). */
    output: pageSchema(NormalizedEventSchema),
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  getReplaySnapshots: invoke({
    input: z.strictObject({
      ...pageInput,
      sessionId: SessionIdSchema,
      from: Timestamp.optional(),
      to: Timestamp.optional(),
    }),
    output: pageSchema(ReplaySnapshotSchema),
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  /** v1.2: one session by id (pedido O1-FE-01b). `SESSION_NOT_FOUND` when unknown. */
  getSession: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema }),
    output: SessionSummarySchema,
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  /** Obsolete since v1.2 (derived from v1 by the main): use `getMetricsV1`. */
  getMetrics: invoke({
    input: MetricsInputSchema,
    output: MetricsV0Schema,
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  /** v1.2 (P-1, L-13): metrics of docs/dados/metricas.md §5 in camelCase. */
  getMetricsV1: invoke({
    input: MetricsInputSchema,
    output: MetricsV1Schema,
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  /** v1.1: wall board of the session (RF-11), from `<cwd>/docs/techlead/status.md` (SR-045). */
  getSessionBoard: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema }),
    output: z.discriminatedUnion('outcome', [
      /** v1.2 (L-02): `wave` parsed from a strict "Onda N de M" header; `null` without it. */
      SessionDocumentSchema.extend({ wave: BoardWaveSchema.nullable().optional() }),
      SessionDocumentUnavailableSchema,
    ]),
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  /**
   * v1.1: final report of an agent (RF-12): the report file in `<cwd>/docs/techlead/relatorios/` when the main can
   * match it to the agent, else the `last_assistant_message` of its `SubagentStop`. `source` says which one.
   */
  getAgentReport: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema, agentId: AgentRefSchema }),
    output: z.discriminatedUnion('outcome', [
      SessionDocumentSchema.extend({
        source: z.enum(['report_file', 'last_assistant_message']),
      }),
      SessionDocumentUnavailableSchema,
    ]),
    nativeConfirmation: 'never',
    rateLimit: null,
  }),

  // ---- control (external and hosted sessions)
  sendMessage: invoke({
    input: z.strictObject({
      sessionId: SessionIdSchema,
      agentId: AgentRefSchema,
      text: AgentMessageTextSchema,
    }),
    output: z.strictObject({
      messageId: uuidV7,
      status: MessageStatusSchema,
      reason: MessageFailureReasonSchema.optional(),
    }),
    nativeConfirmation: 'never',
    rateLimit: MESSAGE_LIMIT,
  }),
  getMessageStatus: invoke({
    input: z.strictObject({ messageId: uuidV7 }),
    output: MessageStatusPayloadSchema,
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  pauseAgent: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema, agentId: AgentRefSchema }),
    output: z.strictObject({
      status: z.literal('paused'),
      maxPauseMs: z.int().positive(),
      expiresAt: Timestamp,
    }),
    nativeConfirmation: 'never',
    rateLimit: CONTROL_LIMIT,
  }),
  resumeAgent: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema, agentId: AgentRefSchema }),
    output: z.strictObject({ status: z.literal('running') }),
    nativeConfirmation: 'never',
    rateLimit: CONTROL_LIMIT,
  }),
  stopAgent: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema, agentId: AgentRefSchema }),
    output: z.discriminatedUnion('outcome', [
      z.strictObject({ outcome: z.literal('stopping') }),
      z.strictObject({ outcome: z.literal('stopped') }),
      Cancelled,
    ]),
    nativeConfirmation: 'always',
    rateLimit: CONTROL_LIMIT,
  }),
  stopSession: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema }),
    /** Hosted: interrupt + cancel queue + close() in 10 s (REC-11/SR-096); "stopped" only after confirmed end. */
    output: z.discriminatedUnion('outcome', [
      z.strictObject({ outcome: z.literal('stopping') }),
      z.strictObject({ outcome: z.literal('stopped') }),
      Cancelled,
    ]),
    nativeConfirmation: 'always',
    rateLimit: CONTROL_LIMIT,
  }),
  /**
   * R29 (2026-10-29): pair of `stopSession` for an EXTERNAL session stopped as a whole: lifts the stop, so its agents
   * may use tools again (a target stopped on its own with `stopAgent` stays stopped). `not_stopped` when the session has
   * no such stop (also a hosted session: its stop ends it). The main also lifts it by itself when the user sends a new
   * prompt in that session (the human is in charge).
   */
  resumeSession: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema }),
    output: z.discriminatedUnion('outcome', [
      z.strictObject({ outcome: z.literal('resumed') }),
      z.strictObject({ outcome: z.literal('not_stopped') }),
    ]),
    nativeConfirmation: 'never',
    rateLimit: CONTROL_LIMIT,
  }),
  /** v1.2 (L-06): pause/stop state of the targets of a session, for the UI after a reload. */
  getControlState: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema }),
    output: z.strictObject({
      maxPauseMs: z.int().positive(),
      targets: list(ControlTargetStateSchema),
      /** R29: when the whole session was stopped (`stopSession` of an external session); `null` when it is not. */
      sessionStoppedAt: Timestamp.nullable(),
    }),
    nativeConfirmation: 'never',
    rateLimit: null,
  }),

  // ---- hosted sessions
  pickProjectFolder: invoke({
    input: empty,
    /** Native folder picker in the main. The token (not a path) is what createHostedSession accepts. */
    output: z.discriminatedUnion('outcome', [
      z.strictObject({
        outcome: z.literal('picked'),
        folderToken: uuidV7,
        displayPath: text(4096),
        warnings: list(
          z.enum(['desktop_or_documents_root', 'has_project_settings', 'has_project_mcp']),
          8,
        ),
      }),
      Cancelled,
    ]),
    nativeConfirmation: 'never',
    rateLimit: ONE_AT_A_TIME,
  }),
  /** v1.2 (L-19, SR-090): what the picked folder has, masked (does not consume the token). */
  inspectProjectFolder: invoke({
    input: z.strictObject({ folderToken: uuidV7 }),
    output: ProjectFolderInspectionSchema,
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  createHostedSession: invoke({
    input: z
      .strictObject({
        folderToken: uuidV7,
        access: AccessModeSchema,
        permissionMode: HostedPermissionModeSchema,
        /** Initial description for /techlead. */
        description: AgentMessageTextSchema,
        /** settingSources ["user","project"] + project MCP (SR-090). Default false = ["user"] + strictMcpConfig. */
        loadProjectSettings: z.boolean(),
        /**
         * R29: type of project. Absent = the prompt of before (`/techlead <descrição>`). The main builds the prompt with
         * the label ({@link PROJECT_KIND_LABELS}); `MAX_MESSAGE_CHARS` applies to the built prompt.
         */
        projectKind: ProjectKindSchema.optional(),
        /** R29: required when `projectKind` is `video`, refused otherwise. */
        videoFormat: VideoFormatSchema.optional(),
        /** R29: required when `projectKind` is `video`, refused otherwise. */
        videoSource: VideoSourceSchema.optional(),
      })
      .superRefine((value, ctx) => {
        const video = value.projectKind === 'video';
        for (const key of ['videoFormat', 'videoSource'] as const) {
          if (video && value[key] === undefined) {
            ctx.addIssue({ code: 'custom', path: [key], message: 'required for a video project' });
          } else if (!video && value[key] !== undefined) {
            ctx.addIssue({ code: 'custom', path: [key], message: 'only for a video project' });
          }
        }
      }),
    output: z.discriminatedUnion('outcome', [
      z.strictObject({
        outcome: z.literal('created'),
        hostedSessionId: uuidV7,
        /** Claude Code session id, known after system/init; null until then. */
        sessionId: SessionIdSchema.nullable(),
      }),
      Cancelled,
    ]),
    nativeConfirmation: 'conditional',
    confirmationNote:
      'permissionMode em acceptEdits/auto ou loadProjectSettings=true (lista o pré-voo da pasta)',
    rateLimit: ONE_AT_A_TIME,
  }),
  setSessionPermissionMode: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema, mode: HostedPermissionModeSchema }),
    output: z.discriminatedUnion('outcome', [
      z.strictObject({ outcome: z.literal('applied'), mode: HostedPermissionModeSchema }),
      Cancelled,
    ]),
    nativeConfirmation: 'conditional',
    confirmationNote: 'toda elevação para um modo mais permissivo (SR-092)',
    rateLimit: CONTROL_LIMIT,
  }),
  /** v1.2 (L-08): indicator of a hosted session (mode, access, project settings). */
  getHostedSessionInfo: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema }),
    output: HostedSessionInfoSchema,
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  /** v1.2 (L-10): interrupts the running turn of a hosted session without ending it. */
  interruptSession: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema }),
    output: z.strictObject({ outcome: z.literal('interrupted') }),
    nativeConfirmation: 'never',
    rateLimit: CONTROL_LIMIT,
  }),
  listPendingInteractions: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema.optional() }),
    output: z.strictObject({ items: list(PendingInteractionSchema, MAX_PAGE_LIMIT) }),
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  answerQuestion: invoke({
    input: z.strictObject({
      sessionId: SessionIdSchema,
      requestId: InteractionRequestIdSchema,
      toolUseId: ToolUseIdSchema,
      inputSha256: Sha256Hex,
      /** question text -> chosen label(s) (multi-select: comma-separated), as the SDK expects. */
      answers: z
        .record(text(2000), text(4096))
        .refine((a) => Object.keys(a).length >= 1 && Object.keys(a).length <= 4, {
          message: '1 to 4 answers',
        }),
      annotations: z
        .record(
          text(2000),
          z.strictObject({ notes: text(4096).optional(), preview: text().optional() }),
        )
        .optional(),
    }),
    output: z.strictObject({ outcome: z.literal('answered') }),
    nativeConfirmation: 'never',
    rateLimit: APPROVAL_LIMIT,
  }),
  answerPermission: invoke({
    input: z.strictObject({
      sessionId: SessionIdSchema,
      requestId: InteractionRequestIdSchema,
      toolUseId: ToolUseIdSchema,
      inputSha256: Sha256Hex,
      decision: z.enum(['allow_once', 'deny', 'allow_session']),
      /** Optional reason shown to the agent on deny. */
      message: text(1000).optional(),
    }),
    output: z.discriminatedUnion('outcome', [
      z.strictObject({ outcome: z.literal('applied') }),
      Cancelled,
    ]),
    nativeConfirmation: 'conditional',
    confirmationNote: 'decision = allow_session (mostra a regra de sessão montada pelo main)',
    rateLimit: APPROVAL_LIMIT,
  }),

  // ---- settings
  getHooksStatus: invoke({
    input: empty,
    output: HooksStatusSchema,
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  installHooks: invoke({
    input: empty,
    output: z.discriminatedUnion('outcome', [
      z.strictObject({
        outcome: z.literal('installed'),
        backupCreated: z.boolean(),
        /** v1.2 (L-05): name of the backup file (never its path). */
        backupFileName: BackupFileNameSchema.nullable().optional(),
      }),
      Cancelled,
    ]),
    nativeConfirmation: 'always',
    /** v1.2 (L-05): on a `broken`/`outdated` installation this repairs it (same method). */
    confirmationNote: 'mostra o diff das entradas do Escritório no settings.json',
    rateLimit: ONE_AT_A_TIME,
  }),
  uninstallHooks: invoke({
    input: empty,
    output: z.discriminatedUnion('outcome', [
      z.strictObject({
        outcome: z.literal('uninstalled'),
        backupCreated: z.boolean(),
        backupFileName: BackupFileNameSchema.nullable().optional(),
      }),
      Cancelled,
    ]),
    nativeConfirmation: 'always',
    rateLimit: ONE_AT_A_TIME,
  }),
  getApiKeyStatus: invoke({
    input: empty,
    /** Never returns the key (SR-100). */
    output: z.strictObject({ configured: z.boolean() }),
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  setApiKey: invoke({
    input: z.strictObject({ apiKey: z.string().min(20).max(512).regex(/^\S+$/) }),
    output: z.discriminatedUnion('outcome', [
      z.strictObject({ outcome: z.literal('saved'), configured: z.literal(true) }),
      Cancelled,
    ]),
    nativeConfirmation: 'always',
    rateLimit: ONE_AT_A_TIME,
  }),
  removeApiKey: invoke({
    input: empty,
    output: z.discriminatedUnion('outcome', [
      z.strictObject({
        outcome: z.literal('removed'),
        configured: z.literal(false),
        /** Running sessions still using the previous key (SR-101). */
        sessionsUsingPreviousKey: z.int().nonnegative(),
      }),
      Cancelled,
    ]),
    nativeConfirmation: 'always',
    rateLimit: ONE_AT_A_TIME,
  }),
  getSoundSettings: invoke({
    input: empty,
    output: SoundSettingsSchema,
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  setSoundSettings: invoke({
    input: SoundSettingsSchema,
    output: SoundSettingsSchema,
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  deleteProject: invoke({
    input: z.strictObject({ projectId: ProjectIdSchema }),
    output: z.discriminatedUnion('outcome', [
      z.strictObject({ outcome: z.literal('deleted') }),
      Cancelled,
    ]),
    nativeConfirmation: 'always',
    confirmationNote: 'mostra o nome do projeto e o tamanho (REC-15)',
    rateLimit: ONE_AT_A_TIME,
  }),
  getConnectionState: invoke({
    input: empty,
    output: ConnectionStateSchema,
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  /** v1.2 (L-21, SR-081): opens an https link in the system browser after a native confirmation of the URL. */
  openExternal: invoke({
    input: z.strictObject({ url: ExternalUrlSchema }),
    output: z.discriminatedUnion('outcome', [
      z.strictObject({ outcome: z.literal('opened') }),
      Cancelled,
    ]),
    nativeConfirmation: 'always',
    confirmationNote: 'mostra a URL normalizada (punycode)',
    rateLimit: OPEN_EXTERNAL_LIMIT,
  }),

  // ---- subscriptions (each returns an unsubscribe function)
  onEvents: subscribe(z.strictObject({ events: list(NormalizedEventSchema) })),
  onConnectionState: subscribe(ConnectionStateSchema),
  onSessionsChanged: subscribe(z.strictObject({ sessionIds: list(SessionIdSchema) })),
  onMessageStatus: subscribe(MessageStatusPayloadSchema),
  onInteractionRequest: subscribe(PendingInteractionSchema),
  onInteractionResolved: subscribe(InteractionResolvedSchema),
  onNotification: subscribe(NotificationPayloadSchema),
  /** Notification clicked (main-side): open the session by its internal id (SR-087). */
  onOpenSession: subscribe(z.strictObject({ sessionId: SessionIdSchema })),
  /** v1.2: notices of the control channel (pedido O2-BE-03b §2.1). */
  onControlNotice: subscribe(ControlNoticeSchema),
  /** v1.2 (L-06): a target changed state (pause, resume, stop, automatic release). */
  onControlState: subscribe(ControlStatePayloadSchema),
} as const satisfies Record<string, InvokeSpec | SubscribeSpec>;

export type IpcContract = typeof IPC_CONTRACT;
export type IpcMethodName = keyof IpcContract;

/** Exactly the keys the preload exposes on `window.escritorio` (SR-073 E2E check). */
export const IPC_METHOD_NAMES = Object.freeze(Object.keys(IPC_CONTRACT) as IpcMethodName[]);

export type InvokeMethodName = {
  [K in IpcMethodName]: IpcContract[K] extends InvokeSpec ? K : never;
}[IpcMethodName];
export type SubscribeMethodName = Exclude<IpcMethodName, InvokeMethodName>;

/** Internal channel used between preload and main for a method (never exposed to the renderer). */
export function ipcChannel(method: IpcMethodName): `escritorio:${IpcMethodName}` {
  return `escritorio:${method}`;
}

export type Unsubscribe = () => void;

/** Methods whose input object has no fields take no argument. */
type InvokeFn<I extends z.ZodType, O extends z.ZodType> =
  I extends z.ZodObject<infer Shape>
    ? [keyof Shape] extends [never]
      ? () => Promise<Result<z.output<O>>>
      : (input: z.input<I>) => Promise<Result<z.output<O>>>
    : (input: z.input<I>) => Promise<Result<z.output<O>>>;

/** The API the preload exposes, derived from the schemas (the frontend fixture adapter implements it in O1). */
export type EscritorioApi = {
  readonly [K in IpcMethodName]: IpcContract[K] extends InvokeSpec<infer I, infer O>
    ? InvokeFn<I, O>
    : IpcContract[K] extends SubscribeSpec<infer P>
      ? (listener: (payload: z.output<P>) => void) => Unsubscribe
      : never;
};

export type IpcInput<K extends InvokeMethodName> = z.input<IpcContract[K]['input']>;
export type IpcOutput<K extends InvokeMethodName> = z.output<IpcContract[K]['output']>;
