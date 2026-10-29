// Control API consumed by the main (and, in O2-BE-03c, by the IPC handlers). Validates every input with zod, applies
// the SR-039 rate limits, forwards commands to the control server process over a ControlTransport and turns what
// comes back into audit events (`user_action`, never with the message text), message status updates and notices.
// The main keeps no command queue: with the server down a command fails at once with `control_unavailable`.
import { createHash } from 'node:crypto';

import { z } from 'zod';

import {
  AgentIdSchema,
  ControlNoticeSchema,
  EVENT_SCHEMA_VERSION,
  MessageStatusPayloadSchema,
  SessionIdSchema,
  USER_ACTION_REDACT_VERSION,
  UserActionEventSchema,
  createUuidV7Generator,
  problem,
  type ControlNotice,
  type ControlNoticeKind,
  type JsonObject,
  type Problem,
  type ProblemCode,
  type UserActionEvent,
} from '@escritorio/contracts';

import type {
  ControlSnapshot,
  MessageView,
  SessionStopView,
  TargetView,
} from '../domain/control-state.ts';
import type { CtlKeyStatus } from '../key/ctl-key.ts';
import {
  parseCommandResult,
  parseUtilityMessage,
  type CommandName,
  type CommandResult,
  type HostCommand,
  type HostErrorCode,
  type UtilityMessage,
} from '../host/port-protocol.ts';
import { MAX_PAUSE_MS, MAX_USER_TEXT_UNITS, targetKey, type AgentTarget } from '../shared/ports.ts';
import { createRateLimiter, type RateLimiter } from './rate-limit.ts';
import type { ControlTransport, TransportEvent } from './transport.ts';

// ------------------------------------------------------------------------------------------ public types

export type ControlServerState = 'starting' | 'up' | 'down' | 'pipe_in_use';

export type ControlApiErrorCode =
  | 'validation_failed'
  | 'rate_limited'
  | 'control_unavailable'
  | 'target_stopped'
  | 'queue_full'
  | 'text_empty'
  | 'text_too_long'
  | 'block_too_large'
  | 'duration_invalid'
  | 'persist_failed'
  | 'internal';

export interface ControlApiError {
  readonly code: ControlApiErrorCode;
  /** RFC 9457 problem ready for the IPC layer (no paths, no content). */
  readonly problem: Problem;
}

export type ApiResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ControlApiError };

export type MessageStatusPayload = z.infer<typeof MessageStatusPayloadSchema>;

/** Contract v1.2 (`ControlNoticeSchema`); re-exported for the main's consumers. */
export type { ControlNotice, ControlNoticeKind };

/** Constant PT-BR texts of the notices (never interpolated with data). */
export const NOTICE_MESSAGES: Readonly<Record<ControlNoticeKind, string>> = {
  pause_auto_released: 'Pausa encerrada: liberado automaticamente.',
  pipe_in_use:
    'Pipe de controle ocupado por outro processo — possível sequestro. O controle está desligado.',
  acl_not_applied:
    'Não foi possível restringir o acesso ao pipe de controle; o canal segue protegido pela autenticação HMAC.',
  key_restored: 'A chave do canal de controle foi restaurada da cópia protegida.',
  state_quarantined: 'O estado salvo do controle estava corrompido e foi posto em quarentena.',
  server_restarted: 'O servidor de controle foi reiniciado.',
  server_down: 'O servidor de controle está fora do ar.',
};

export type ControlApiEvent =
  | { readonly type: 'user_action'; readonly event: UserActionEvent }
  | { readonly type: 'message_status'; readonly payload: MessageStatusPayload }
  | { readonly type: 'notice'; readonly notice: ControlNotice };

export interface ControlStateView {
  readonly server: ControlServerState;
  readonly pipeName: string | null;
  /** null until the server reported it. */
  readonly aclApplied: boolean | null;
  readonly keyStatus: CtlKeyStatus | null;
  readonly maxPauseMs: number;
  readonly targets: readonly TargetView[];
  /** Without text (MessageView never carries it). */
  readonly messages: readonly MessageView[];
  /** Sessions stopped as a whole (L-20): every agent of them is stopped, also those not in `targets`. */
  readonly stoppedSessions: readonly SessionStopView[];
}

export type StopConfirmation = 'none' | 'card' | 'native_dialog';

export interface ControlApi {
  enqueueMessage(i: {
    sessionId: string;
    agentId: string | null;
    text: string;
  }): Promise<ApiResult<{ messageId: string; status: 'queued' }>>;
  pause(i: {
    sessionId: string;
    agentId: string | null;
    durationMs?: number;
  }): Promise<ApiResult<{ status: 'paused'; maxPauseMs: number; expiresAt: string }>>;
  resume(i: {
    sessionId: string;
    agentId: string | null;
  }): Promise<ApiResult<{ status: 'running' }>>;
  stop(i: {
    sessionId: string;
    agentId: string | null;
    confirmation?: StopConfirmation;
  }): Promise<ApiResult<{ outcome: 'stopped' }>>;
  /**
   * Stops the whole session as ONE command (L-20): the server denies every call of the session, from any `agent_id`
   * (also agents that appear later), until it ends. Takes one token of CONTROL_RATE whatever the number of agents.
   */
  stopSession(i: {
    sessionId: string;
    confirmation?: StopConfirmation;
  }): Promise<ApiResult<{ outcome: 'stopped'; cancelledMessages: number }>>;
  /**
   * R29: lifts the stop of the whole session. `source: 'user'` is the "Retomar" of the app (one token of CONTROL_RATE);
   * `'prompt'` is the main lifting it by itself because the user sent a new prompt in that session (no token). Audited as
   * a `resume` of the main agent only when there was a stop.
   */
  resumeSession(i: {
    sessionId: string;
    source?: 'user' | 'prompt';
  }): Promise<ApiResult<{ outcome: 'resumed' | 'not_stopped' }>>;
  targetEnded(i: {
    sessionId: string;
    agentId: string | null;
  }): Promise<ApiResult<{ failedMessageIds: readonly string[] }>>;
  getState(): ControlStateView;
  onEvent(listener: (e: ControlApiEvent) => void): () => void;
  /**
   * SR-034 / PI-06: the spool of the session did not show the `tool_use_id` of a delivered message in time (the
   * delivery confirmer, delivery-confirm.ts, decides that). Emits `message_status: unconfirmed` and a `user_action`
   * `message`/`unconfirmed` (no text, the same `content_sha256` as the delivery, `payload.message_id`). Idempotent:
   * returns `false`, emitting nothing, for an unknown message, one that is no longer `delivered`, an invalid id or a
   * disposed API. Optional in the interface because test doubles of other fronts implement `ControlApi`;
   * `createControlApi` always provides it.
   */
  markUnconfirmed?(messageId: string): boolean;
  dispose(): Promise<void>;
}

/** What `createControlApi` returns: the interface with `markUnconfirmed` always present. */
export type ControlApiImpl = ControlApi & Required<Pick<ControlApi, 'markUnconfirmed'>>;

/** Delivered messages remembered for a later `markUnconfirmed` (FIFO, oldest dropped). */
export const MAX_DELIVERED_TRACKED = 10_000;

export interface ControlApiOptions {
  readonly transport: ControlTransport;
  readonly now?: () => number;
  readonly newId?: () => string;
  /** A command without an answer in this time fails with `control_unavailable` (default 10 s). */
  readonly commandTimeoutMs?: number;
  /** Diagnostic sink (default `console.warn` with a code, no data). */
  readonly warn?: (code: string) => void;
}

/** SR-039 (same numbers as MESSAGE_LIMIT / CONTROL_LIMIT in packages/contracts/src/ipc.ts). */
export const MESSAGE_RATE = { max: 10, windowMs: 60_000 } as const;
export const CONTROL_RATE = { max: 30, windowMs: 60_000 } as const;

/** `redact_version` of the user_action events built here (contract v1.2): they never carry free text. */
export { USER_ACTION_REDACT_VERSION };

// ------------------------------------------------------------------------------------------ input schemas

const target = { sessionId: SessionIdSchema, agentId: AgentIdSchema.nullable() };
const TargetInputSchema = z.strictObject(target);
const EnqueueInputSchema = z.strictObject({
  ...target,
  // UTF-16 code units (String#length), the unit of the 8 000 cap (SR-036).
  text: z
    .string()
    .max(MAX_USER_TEXT_UNITS)
    .refine((s) => s.trim().length > 0),
});
const PauseInputSchema = z.strictObject({
  ...target,
  durationMs: z.int().min(1).max(MAX_PAUSE_MS).optional(),
});
const ConfirmationSchema = z.enum(['none', 'card', 'native_dialog']).optional();
const StopInputSchema = z.strictObject({
  ...target,
  confirmation: ConfirmationSchema,
});
const StopSessionInputSchema = z.strictObject({
  sessionId: SessionIdSchema,
  confirmation: ConfirmationSchema,
});
const ResumeSessionInputSchema = z.strictObject({
  sessionId: SessionIdSchema,
  source: z.enum(['user', 'prompt']).optional(),
});

/** Reads the target of an input even when the rest is invalid (to audit the rejection). */
function readTarget(input: unknown): AgentTarget | null {
  if (typeof input !== 'object' || input === null) return null;
  const sessionId = SessionIdSchema.safeParse(
    Object.getOwnPropertyDescriptor(input, 'sessionId')?.value,
  );
  const agentId = AgentIdSchema.nullable().safeParse(
    Object.getOwnPropertyDescriptor(input, 'agentId')?.value,
  );
  return sessionId.success && agentId.success
    ? { sessionId: sessionId.data, agentId: agentId.data }
    : null;
}

/** The session of a `stopSession` input as an audit target (the main agent), even when the rest is invalid. */
function readSessionTarget(input: unknown): AgentTarget | null {
  if (typeof input !== 'object' || input === null) return null;
  const sessionId = SessionIdSchema.safeParse(
    Object.getOwnPropertyDescriptor(input, 'sessionId')?.value,
  );
  return sessionId.success ? { sessionId: sessionId.data, agentId: null } : null;
}

// ------------------------------------------------------------------------------------------ errors

const PROBLEM_OF: Readonly<Record<ControlApiErrorCode, ProblemCode>> = {
  validation_failed: 'VALIDATION_FAILED',
  text_empty: 'VALIDATION_FAILED',
  text_too_long: 'VALIDATION_FAILED',
  duration_invalid: 'VALIDATION_FAILED',
  rate_limited: 'RATE_LIMITED',
  control_unavailable: 'HOST_UNAVAILABLE',
  target_stopped: 'CONFLICT',
  queue_full: 'QUEUE_FULL',
  block_too_large: 'PAYLOAD_TOO_LARGE',
  persist_failed: 'INTERNAL_ERROR',
  internal: 'INTERNAL_ERROR',
};
const DETAIL_OF: Readonly<Record<ControlApiErrorCode, string>> = {
  validation_failed: 'Entrada inválida para o controle.',
  text_empty: 'A mensagem está vazia.',
  text_too_long: 'A mensagem passa de 8.000 caracteres.',
  duration_invalid: 'Duração de pausa inválida.',
  rate_limited: 'Muitas ações de controle em pouco tempo.',
  control_unavailable: 'O servidor de controle está fora do ar.',
  target_stopped: 'O agente está parado.',
  queue_full: 'A fila de mensagens está cheia; aguarde a entrega das anteriores.',
  block_too_large: 'A mensagem formatada passa do limite de entrega.',
  persist_failed: 'Não foi possível salvar o estado do controle.',
  internal: 'Erro interno do controle.',
};

function fail<T>(code: ControlApiErrorCode): ApiResult<T> {
  return {
    ok: false,
    error: { code, problem: problem(PROBLEM_OF[code], { detail: DETAIL_OF[code] }) },
  };
}

function fromHostError(error: HostErrorCode): ControlApiErrorCode {
  switch (error) {
    case 'text_empty':
    case 'text_too_long':
    case 'target_stopped':
    case 'queue_full':
    case 'block_too_large':
    case 'duration_invalid':
    case 'persist_failed':
      return error;
    case 'shutting_down':
      return 'control_unavailable';
    case 'invalid_command':
    case 'internal':
      return 'internal';
  }
}

/** Domain refusals are "rejected" in the audit trail; infrastructure failures are "failed". */
function auditOutcome(code: ControlApiErrorCode): 'rejected' | 'failed' {
  return code === 'control_unavailable' || code === 'persist_failed' || code === 'internal'
    ? 'failed'
    : 'rejected';
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

// ------------------------------------------------------------------------------------------ implementation

type CommandOutcome<C extends CommandName> =
  | { readonly ok: true; readonly value: CommandResult<C> }
  | { readonly ok: false; readonly code: ControlApiErrorCode };

interface PendingCommand {
  readonly cmd: CommandName;
  readonly resolve: (outcome: CommandOutcome<CommandName>) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const EMPTY_SNAPSHOT: ControlSnapshot = { targets: [], messages: [], stoppedSessions: [] };

export function createControlApi(opts: ControlApiOptions): ControlApiImpl {
  const { transport } = opts;
  const now = opts.now ?? Date.now;
  const newId = opts.newId ?? createUuidV7Generator({ now });
  const commandTimeoutMs = opts.commandTimeoutMs ?? 10_000;
  const warn =
    opts.warn ??
    ((code: string) => {
      console.warn(`[control] ${code}`);
    });
  const iso = (ms: number): string => new Date(ms).toISOString();

  const messageLimiter: RateLimiter = createRateLimiter({ ...MESSAGE_RATE, now });
  const controlLimiter: RateLimiter = createRateLimiter({ ...CONTROL_RATE, now });

  const listeners = new Set<(e: ControlApiEvent) => void>();
  const pending = new Map<number, PendingCommand>();
  /** Hash and target of messages enqueued by this API instance (audit of the later delivery). */
  const sent = new Map<string, { sha: string; target: AgentTarget }>();
  /** Messages whose status is `delivered` now: what `markUnconfirmed` needs to audit them (never the text). */
  const delivered = new Map<string, { sha: string | undefined; target: AgentTarget }>();

  let nextCommandId = 1;
  let server: ControlServerState = 'starting';
  let pipeName: string | null = null;
  let aclApplied: boolean | null = null;
  let keyStatus: CtlKeyStatus | null = null;
  let maxPauseMs = MAX_PAUSE_MS;
  let snapshot: ControlSnapshot = EMPTY_SNAPSHOT;
  let everUp = false;
  let downNotified = false;
  let disposed = false;

  function emit(event: ControlApiEvent): void {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        warn('listener_error');
      }
    }
  }

  /** Every notice goes out only after the contract schema accepted it (it crosses to the renderer). */
  function emitNotice(candidate: ControlNotice): void {
    const parsed = ControlNoticeSchema.safeParse(candidate);
    if (!parsed.success) {
      warn('notice_invalid');
      return;
    }
    emit({ type: 'notice', notice: parsed.data });
  }

  function notice(kind: Exclude<ControlNoticeKind, 'pause_auto_released' | 'server_down'>): void {
    emitNotice({ kind, at: iso(now()), message: NOTICE_MESSAGES[kind] });
  }

  function noticeDown(code: string | null): void {
    if (downNotified || disposed) return;
    downNotified = true;
    emitNotice({ kind: 'server_down', at: iso(now()), code, message: NOTICE_MESSAGES.server_down });
  }

  function messageStatus(payload: MessageStatusPayload): void {
    const parsed = MessageStatusPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      warn('message_status_invalid');
      return;
    }
    emit({ type: 'message_status', payload: parsed.data });
  }

  function userAction(p: {
    readonly action: 'message' | 'pause' | 'resume' | 'stop_agent' | 'stop_session';
    readonly outcome:
      'queued' | 'delivered' | 'unconfirmed' | 'applied' | 'failed' | 'rejected' | 'cancelled';
    readonly target: AgentTarget;
    readonly confirmation?: StopConfirmation;
    readonly sha?: string | undefined;
    readonly toolUseId?: string | null;
    readonly payload: JsonObject;
  }): void {
    const event = {
      event_id: newId(),
      schema_version: EVENT_SCHEMA_VERSION,
      source: 'app',
      session_id: p.target.sessionId,
      // The control layer does not know the project folder; the ingestor/trail (O2-BE-03c) can join it by session.
      project_dir: null,
      ...(p.target.agentId === null ? {} : { agent_id: p.target.agentId }),
      ...(p.toolUseId == null ? {} : { tool_use_id: p.toolUseId }),
      ts: iso(now()),
      redact_version: USER_ACTION_REDACT_VERSION,
      payload: p.payload,
      kind: 'user_action',
      action: p.action,
      outcome: p.outcome,
      confirmation: p.confirmation ?? 'none',
      ...(p.sha === undefined ? {} : { content_sha256: p.sha }),
    };
    const parsed = UserActionEventSchema.safeParse(event);
    if (!parsed.success) {
      warn('user_action_invalid');
      return;
    }
    emit({ type: 'user_action', event: parsed.data });
  }

  function failPending(code: ControlApiErrorCode): void {
    for (const [id, entry] of [...pending]) {
      pending.delete(id);
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, code });
    }
  }

  function command<C extends CommandName>(
    cmd: C,
    args: Extract<HostCommand, { cmd: C }>['args'],
  ): Promise<CommandOutcome<C>> {
    if (server !== 'up' || disposed)
      return Promise.resolve({ ok: false, code: 'control_unavailable' });
    const id = nextCommandId;
    nextCommandId += 1;
    const message = { type: 'command', id, cmd, args } as HostCommand;
    return new Promise<CommandOutcome<C>>((resolve) => {
      const timer = setTimeout(() => {
        if (pending.delete(id)) {
          warn('command_timeout');
          resolve({ ok: false, code: 'control_unavailable' });
        }
      }, commandTimeoutMs);
      (timer as { unref?: () => void }).unref?.();
      pending.set(id, { cmd, resolve: resolve as (o: CommandOutcome<CommandName>) => void, timer });
      let sentOk = false;
      try {
        sentOk = transport.send(message);
      } catch {
        sentOk = false;
      }
      if (!sentOk) {
        pending.delete(id);
        clearTimeout(timer);
        resolve({ ok: false, code: 'control_unavailable' });
      }
    });
  }

  // ---------------------------------------------------------------- messages from the server
  function findMessage(messageId: string): MessageView | undefined {
    return snapshot.messages.find((m) => m.id === messageId);
  }

  function onUtilityMessage(message: UtilityMessage): void {
    switch (message.type) {
      case 'response': {
        const entry = pending.get(message.id);
        if (entry === undefined) return;
        pending.delete(message.id);
        clearTimeout(entry.timer);
        if (!message.ok) {
          entry.resolve({ ok: false, code: fromHostError(message.error) });
          return;
        }
        const value = parseCommandResult(entry.cmd, message.value);
        if (value === null) {
          warn('response_invalid');
          entry.resolve({ ok: false, code: 'internal' });
          return;
        }
        entry.resolve({ ok: true, value });
        return;
      }
      case 'status':
        if (message.server === 'up') {
          server = 'up';
          pipeName = message.pipeName ?? pipeName;
          aclApplied = message.aclApplied ?? null;
          maxPauseMs = message.maxPauseMs ?? maxPauseMs;
          downNotified = false;
          if (everUp) notice('server_restarted');
          everUp = true;
          if (aclApplied === false) notice('acl_not_applied');
        } else if (message.server === 'pipe_in_use') {
          server = 'pipe_in_use';
          pipeName = message.pipeName ?? pipeName;
          notice('pipe_in_use');
        } else {
          server = 'down';
          noticeDown(message.code ?? null);
        }
        return;
      case 'snapshot':
        snapshot = message.snapshot;
        return;
      case 'event': {
        const event = message.event;
        switch (event.type) {
          case 'message_delivered': {
            const known = sent.get(event.messageId);
            sent.delete(event.messageId);
            const sha = known?.sha ?? findMessage(event.messageId)?.contentSha256;
            delivered.delete(event.messageId);
            delivered.set(event.messageId, { sha, target: event.target });
            if (delivered.size > MAX_DELIVERED_TRACKED) {
              const oldest = delivered.keys().next();
              if (oldest.done !== true) delivered.delete(oldest.value);
            }
            messageStatus({ messageId: event.messageId, status: 'delivered', updatedAt: event.at });
            userAction({
              action: 'message',
              outcome: 'delivered',
              target: event.target,
              sha,
              toolUseId: event.toolUseId,
              payload: { message_id: event.messageId },
            });
            return;
          }
          case 'message_requeued':
            messageStatus({ messageId: event.messageId, status: 'queued', updatedAt: iso(now()) });
            return;
          case 'pause_auto_released':
            emitNotice({
              kind: 'pause_auto_released',
              target: event.target,
              at: event.at,
              message: NOTICE_MESSAGES.pause_auto_released,
            });
            return;
          case 'state_quarantined':
            notice('state_quarantined');
            return;
        }
      }
    }
  }

  function onTransportEvent(event: TransportEvent): void {
    if (disposed) return;
    switch (event.type) {
      case 'starting':
        if (server !== 'pipe_in_use') server = 'starting';
        return;
      case 'setup':
        keyStatus = event.keyStatus;
        // USO-01: `migrated` (the key came from the folder used before) is the same key: nothing to tell the user.
        if (event.keyStatus === 'restored_from_sealed') notice('key_restored');
        return;
      case 'message': {
        const message = parseUtilityMessage(event.data);
        if (message === null) {
          warn('port_message_invalid');
          return;
        }
        onUtilityMessage(message);
        return;
      }
      case 'exited':
        failPending('control_unavailable');
        if (server === 'pipe_in_use') return;
        server = 'down';
        noticeDown(event.code === null ? null : `exit_${String(event.code)}`);
        return;
      case 'failed':
        failPending('control_unavailable');
        if (server === 'pipe_in_use') return;
        server = 'down';
        noticeDown(event.code);
        return;
    }
  }

  const unsubscribe = transport.subscribe(onTransportEvent);
  transport.start();

  // ---------------------------------------------------------------- the API
  return {
    async enqueueMessage(input) {
      const t = readTarget(input);
      const parsed = EnqueueInputSchema.safeParse(input);
      if (!parsed.success) {
        if (t !== null)
          userAction({
            action: 'message',
            outcome: 'rejected',
            target: t,
            payload: { error: 'validation_failed' },
          });
        return fail('validation_failed');
      }
      const tgt: AgentTarget = { sessionId: parsed.data.sessionId, agentId: parsed.data.agentId };
      const localSha = sha256Hex(parsed.data.text);
      if (!messageLimiter.tryAcquire(targetKey(tgt))) {
        userAction({
          action: 'message',
          outcome: 'rejected',
          target: tgt,
          sha: localSha,
          payload: { error: 'rate_limited' },
        });
        return fail('rate_limited');
      }
      const r = await command('enqueueMessage', { target: tgt, text: parsed.data.text });
      if (!r.ok) {
        userAction({
          action: 'message',
          outcome: auditOutcome(r.code),
          target: tgt,
          sha: localSha,
          payload: { error: r.code },
        });
        return fail(r.code);
      }
      const { messageId, contentSha256 } = r.value;
      sent.set(messageId, { sha: contentSha256, target: tgt });
      if (sent.size > 10_000) {
        const oldest = sent.keys().next();
        if (oldest.done !== true) sent.delete(oldest.value);
      }
      messageStatus({ messageId, status: 'queued', updatedAt: iso(now()) });
      userAction({
        action: 'message',
        outcome: 'queued',
        target: tgt,
        sha: contentSha256,
        payload: { message_id: messageId },
      });
      return { ok: true, value: { messageId, status: 'queued' } };
    },

    async pause(input) {
      const t = readTarget(input);
      const parsed = PauseInputSchema.safeParse(input);
      if (
        !parsed.success ||
        (parsed.data.durationMs !== undefined && parsed.data.durationMs > maxPauseMs)
      ) {
        if (t !== null)
          userAction({
            action: 'pause',
            outcome: 'rejected',
            target: t,
            payload: { error: 'validation_failed' },
          });
        return fail('validation_failed');
      }
      const tgt: AgentTarget = { sessionId: parsed.data.sessionId, agentId: parsed.data.agentId };
      if (!controlLimiter.tryAcquire('app')) {
        userAction({
          action: 'pause',
          outcome: 'rejected',
          target: tgt,
          payload: { error: 'rate_limited' },
        });
        return fail('rate_limited');
      }
      const r = await command('pause', {
        target: tgt,
        ...(parsed.data.durationMs === undefined ? {} : { durationMs: parsed.data.durationMs }),
      });
      if (!r.ok) {
        userAction({
          action: 'pause',
          outcome: auditOutcome(r.code),
          target: tgt,
          payload: { error: r.code },
        });
        return fail(r.code);
      }
      const expiresAt = iso(r.value.endsAt);
      userAction({
        action: 'pause',
        outcome: 'applied',
        target: tgt,
        payload: { expires_at: expiresAt },
      });
      return { ok: true, value: { status: 'paused', maxPauseMs, expiresAt } };
    },

    async resume(input) {
      const parsed = TargetInputSchema.safeParse(input);
      if (!parsed.success) return fail('validation_failed');
      const tgt: AgentTarget = { sessionId: parsed.data.sessionId, agentId: parsed.data.agentId };
      if (!controlLimiter.tryAcquire('app')) {
        userAction({
          action: 'resume',
          outcome: 'rejected',
          target: tgt,
          payload: { error: 'rate_limited' },
        });
        return fail('rate_limited');
      }
      const r = await command('resume', { target: tgt });
      if (!r.ok) {
        userAction({
          action: 'resume',
          outcome: auditOutcome(r.code),
          target: tgt,
          payload: { error: r.code },
        });
        return fail(r.code);
      }
      userAction({
        action: 'resume',
        outcome: 'applied',
        target: tgt,
        payload: { was_paused: r.value.wasPaused, released: r.value.released },
      });
      return { ok: true, value: { status: 'running' } };
    },

    async stop(input) {
      const t = readTarget(input);
      const parsed = StopInputSchema.safeParse(input);
      if (!parsed.success) {
        if (t !== null)
          userAction({
            action: 'stop_agent',
            outcome: 'rejected',
            target: t,
            payload: { error: 'validation_failed' },
          });
        return fail('validation_failed');
      }
      const tgt: AgentTarget = { sessionId: parsed.data.sessionId, agentId: parsed.data.agentId };
      const confirmation = parsed.data.confirmation ?? 'none';
      if (!controlLimiter.tryAcquire('app')) {
        userAction({
          action: 'stop_agent',
          outcome: 'rejected',
          target: tgt,
          confirmation,
          payload: { error: 'rate_limited' },
        });
        return fail('rate_limited');
      }
      const r = await command('stop', { target: tgt });
      if (!r.ok) {
        userAction({
          action: 'stop_agent',
          outcome: auditOutcome(r.code),
          target: tgt,
          confirmation,
          payload: { error: r.code },
        });
        return fail(r.code);
      }
      const at = iso(now());
      for (const messageId of r.value.cancelledMessageIds) {
        sent.delete(messageId);
        messageStatus({ messageId, status: 'failed', reason: 'cancelled', updatedAt: at });
      }
      userAction({
        action: 'stop_agent',
        outcome: 'applied',
        target: tgt,
        confirmation,
        payload: {
          already_stopped: r.value.alreadyStopped,
          cancelled_messages: r.value.cancelledMessageIds.length,
        },
      });
      return { ok: true, value: { outcome: 'stopped' } };
    },

    async resumeSession(input) {
      const parsed = ResumeSessionInputSchema.safeParse(input);
      if (!parsed.success) return fail('validation_failed');
      const tgt: AgentTarget = { sessionId: parsed.data.sessionId, agentId: null };
      const source = parsed.data.source ?? 'user';
      if (source === 'user' && !controlLimiter.tryAcquire('app')) {
        userAction({
          action: 'resume',
          outcome: 'rejected',
          target: tgt,
          payload: { error: 'rate_limited', scope: 'session' },
        });
        return fail('rate_limited');
      }
      const r = await command('resumeSession', { sessionId: tgt.sessionId });
      if (!r.ok) {
        userAction({
          action: 'resume',
          outcome: auditOutcome(r.code),
          target: tgt,
          payload: { error: r.code, scope: 'session' },
        });
        return fail(r.code);
      }
      if (r.value.wasStopped) {
        userAction({
          action: 'resume',
          outcome: 'applied',
          target: tgt,
          payload: { scope: 'session', source },
        });
      }
      return { ok: true, value: { outcome: r.value.wasStopped ? 'resumed' : 'not_stopped' } };
    },

    async stopSession(input) {
      const t = readSessionTarget(input);
      const parsed = StopSessionInputSchema.safeParse(input);
      if (!parsed.success) {
        if (t !== null)
          userAction({
            action: 'stop_session',
            outcome: 'rejected',
            target: t,
            payload: { error: 'validation_failed' },
          });
        return fail('validation_failed');
      }
      const tgt: AgentTarget = { sessionId: parsed.data.sessionId, agentId: null };
      const confirmation = parsed.data.confirmation ?? 'none';
      // One token for the whole session, however many agents it has (L-20).
      if (!controlLimiter.tryAcquire('app')) {
        userAction({
          action: 'stop_session',
          outcome: 'rejected',
          target: tgt,
          confirmation,
          payload: { error: 'rate_limited' },
        });
        return fail('rate_limited');
      }
      const r = await command('stopSession', { sessionId: tgt.sessionId });
      if (!r.ok) {
        userAction({
          action: 'stop_session',
          outcome: auditOutcome(r.code),
          target: tgt,
          confirmation,
          payload: { error: r.code },
        });
        return fail(r.code);
      }
      const at = iso(now());
      for (const messageId of r.value.cancelledMessageIds) {
        sent.delete(messageId);
        messageStatus({ messageId, status: 'failed', reason: 'cancelled', updatedAt: at });
      }
      userAction({
        action: 'stop_session',
        outcome: 'applied',
        target: tgt,
        confirmation,
        payload: {
          already_stopped: r.value.alreadyStopped,
          cancelled_messages: r.value.cancelledMessageIds.length,
        },
      });
      return {
        ok: true,
        value: { outcome: 'stopped', cancelledMessages: r.value.cancelledMessageIds.length },
      };
    },

    async targetEnded(input) {
      const parsed = TargetInputSchema.safeParse(input);
      if (!parsed.success) return fail('validation_failed');
      const tgt: AgentTarget = { sessionId: parsed.data.sessionId, agentId: parsed.data.agentId };
      const r = await command('targetEnded', { target: tgt });
      if (!r.ok) return fail(r.code);
      const at = iso(now());
      const reason = tgt.agentId === null ? 'session_ended' : 'agent_ended';
      for (const messageId of r.value.failedMessageIds) {
        sent.delete(messageId);
        messageStatus({ messageId, status: 'failed', reason, updatedAt: at });
      }
      return { ok: true, value: { failedMessageIds: r.value.failedMessageIds } };
    },

    getState() {
      return Object.freeze({
        server,
        pipeName,
        aclApplied,
        keyStatus,
        maxPauseMs,
        targets: snapshot.targets,
        messages: snapshot.messages,
        stoppedSessions: snapshot.stoppedSessions,
      });
    },

    onEvent(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    markUnconfirmed(messageId) {
      if (disposed || typeof messageId !== 'string') return false;
      const entry = delivered.get(messageId);
      if (entry === undefined) return false;
      delivered.delete(messageId);
      messageStatus({ messageId, status: 'unconfirmed', updatedAt: iso(now()) });
      // No `tool_use_id` here: the trail's cross-source key of a `user_action` with one is
      // `tool|<session>|<tool_use_id>|user_action`, the SAME as the `delivered` record, so the ingestor would drop this
      // one as a duplicate. `payload.message_id` joins the two records.
      userAction({
        action: 'message',
        outcome: 'unconfirmed',
        target: entry.target,
        sha: entry.sha,
        payload: { message_id: messageId },
      });
      return true;
    },

    async dispose() {
      if (disposed) return;
      disposed = true;
      delivered.clear();
      failPending('control_unavailable');
      unsubscribe();
      listeners.clear();
      try {
        await transport.shutdown(1_000);
      } catch {
        // already down
      }
      server = 'down';
    },
  };
}
