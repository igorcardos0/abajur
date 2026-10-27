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
import { JsonObjectSchema } from './json.ts';

/**
 * Preload API contract (docs/contratos/ipc.md). One table of named methods (SR-073: no generic
 * invoke/send/on), each with a strict zod input and output schema (SR-075). The main validates inputs,
 * the preload validates outputs. Errors are RFC 9457 problems without stack, absolute paths or content.
 */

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
  PAYLOAD_TOO_LARGE: { status: 413, title: 'Conteúdo grande demais' },
  FOLDER_NOT_ALLOWED: { status: 422, title: 'Pasta não permitida para sessão hospedada' },
  PERMISSION_MODE_NOT_ALLOWED: { status: 422, title: 'Modo de permissão não permitido' },
  RATE_LIMITED: { status: 429, title: 'Muitas ações em pouco tempo' },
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
});

/** Opaque replay state: its schema belongs to packages/core (O1); versioned by `stateVersion`. */
export const ReplaySnapshotSchema = z.strictObject({
  seq: z.int().nonnegative(),
  ts: Timestamp,
  eventId: uuidV7,
  stateVersion: z.int().positive(),
  state: z.unknown(),
});

const TokensSchema = z.strictObject({
  input: z.int().nonnegative(),
  output: z.int().nonnegative(),
  cacheCreation: z.int().nonnegative(),
  cacheRead: z.int().nonnegative(),
});

/** Metrics v0 (provisional: the definition belongs to lead-dados in O1). `null` = unavailable, never estimated. */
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

export const MessageStatusSchema = z.enum(['queued', 'delivered', 'unconfirmed', 'failed']);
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
  /** Rule the main would apply for "aprovar para a sessão" (built by the main, never from `suggestions`). */
  sessionRule: z
    .strictObject({ toolName: text(256), ruleContent: text(4096).optional() })
    .optional(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
});

export const InteractionResolvedSchema = z.strictObject({
  requestId: InteractionRequestIdSchema,
  sessionId: SessionIdSchema,
  outcome: z.enum(['answered', 'denied', 'expired', 'aborted', 'session_closed']),
});

export const ConnectionStateSchema = z.strictObject({
  ingest: z.enum(['live', 'catching_up', 'stopped']),
  controlServer: z.enum(['up', 'down']),
  hooks: z.enum(['installed', 'not_installed', 'outdated', 'broken']),
  lastEventAt: Timestamp.nullable(),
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
    ]),
    16,
  ),
});

export const SoundSettingsSchema = z.strictObject({
  muted: z.boolean(),
  volume: z.number().min(0).max(1),
});

export const NotificationPayloadSchema = z.strictObject({
  notificationId: uuidV7,
  kind: z.enum(['needs_you', 'wave_done', 'error', 'delivered']),
  sessionId: SessionIdSchema,
  title: text(200),
  body: text(500),
  createdAt: Timestamp,
});

const Cancelled = z.strictObject({ outcome: z.literal('cancelled') });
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
const APPROVAL_LIMIT: RateLimit = { max: 5, windowMs: 10_000, per: 'session' };
const ONE_AT_A_TIME: RateLimit = { concurrency: 1 };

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
  getMetrics: invoke({
    input: z.discriminatedUnion('scope', [
      z.strictObject({ scope: z.literal('project'), projectId: ProjectIdSchema }),
      z.strictObject({ scope: z.literal('session'), sessionId: SessionIdSchema }),
      z.strictObject({
        scope: z.literal('agent'),
        sessionId: SessionIdSchema,
        agentId: AgentRefSchema,
      }),
    ]),
    output: MetricsV0Schema,
    nativeConfirmation: 'never',
    rateLimit: null,
  }),
  /** v1.1: wall board of the session (RF-11), from `<cwd>/docs/techlead/status.md` (SR-045). */
  getSessionBoard: invoke({
    input: z.strictObject({ sessionId: SessionIdSchema }),
    output: z.discriminatedUnion('outcome', [
      SessionDocumentSchema,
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
  createHostedSession: invoke({
    input: z.strictObject({
      folderToken: uuidV7,
      access: AccessModeSchema,
      permissionMode: HostedPermissionModeSchema,
      /** Initial description for /techlead. */
      description: AgentMessageTextSchema,
      /** settingSources ["user","project"] + project MCP (SR-090). Default false = ["user"] + strictMcpConfig. */
      loadProjectSettings: z.boolean(),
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
      z.strictObject({ outcome: z.literal('installed'), backupCreated: z.boolean() }),
      Cancelled,
    ]),
    nativeConfirmation: 'always',
    confirmationNote: 'mostra o diff das entradas do Escritório no settings.json',
    rateLimit: ONE_AT_A_TIME,
  }),
  uninstallHooks: invoke({
    input: empty,
    output: z.discriminatedUnion('outcome', [
      z.strictObject({ outcome: z.literal('uninstalled'), backupCreated: z.boolean() }),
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
