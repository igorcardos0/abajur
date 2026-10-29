// Session host manager: lives in the Electron main process and runs ONE utilityProcess per hosted session
// (ADR-004; comum §10 of O2-BE-03a). It never imports `electron`: the process factory (`fork`), the channel
// factory and the clock are injected, so the tests use `node:worker_threads` ports and a fake host.
//
// Life of a session:  fork -> attach(port) -> `ready` -> `start` (API key fetched NOW) -> `ack` -> running
//                     -> `stop` -> `status: stopped` -> process exit (or `kill()` after `exitGraceMs`).
//
// Nothing is shared between sessions except the map by `hostedSessionId`. The API key is never kept in a field,
// never logged, never put in a Problem.
//
// End of session (O2-BE-03e.2, P-7): the host emits one `session_end` event before its terminal status. When the
// process goes away WITHOUT having sent it (crash, `kill()`, `dispose()` killing it) and the Claude session id is
// known, the manager publishes an equivalent `session_end` itself (`reason: "host_exited"`), once, before the terminal
// `fatal` / `status`: built with `normalizeSdkSessionEnd` (`project_dir` = the session folder of the `start`), masked
// by `redactNormalizedEvent` and checked against `NormalizedEventSchema`, like the host's own events.
import {
  NormalizedEventSchema,
  normalizeSdkSessionEnd,
  type HostedPermissionMode,
  type NormalizedEvent,
  type Problem,
  type Result,
  type Unsubscribe,
} from '@escritorio/contracts';
import { REDACT_VERSION, redactNormalizedEvent } from '@escritorio/core/redact';

import type { z } from 'zod';

import { buildUtilityEnv, type SourceEnv } from './env.ts';
import {
  apiKeyNotConfigured,
  folderNotAllowed,
  hostUnavailable,
  internalError,
  maskProblem,
  sessionLimitReached,
  sessionNotActive,
  sessionNotFound,
} from './errors.ts';
import { assessSessionFolder } from './folder-policy.ts';
import { guardLogger, sanitizeLogFields, type Logger } from './logger.ts';
import { validatePermissionMode } from './permission-mode.ts';
import {
  AckDataSchemas,
  ApiKeySchema,
  PROTOCOL_VERSION,
  parseCommand,
  parseHostMessage,
  type AckData,
  type AccessMode,
  type AckMessage,
  type AnswerPermissionCommand,
  type AnswerQuestionCommand,
  type CommandType,
  type ForwardedMessage,
  type HostMessage,
  type InterruptCommand,
  type PauseAgentCommand,
  type SendCommand,
  type SetPermissionModeCommand,
  type StartInput,
  type StopAgentCommand,
} from './protocol.ts';

// ------------------------------------------------------------------------------- injected surface

/** Minimal port: a `node:worker_threads` MessagePort in tests, a `MessagePortMain` adapter in the app. */
export interface HostPort {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (data: unknown) => void): void;
  close(): void;
}

/** `port2` is opaque: the manager only hands it to `child.postMessage(..., [port2])`. */
export interface HostChannel {
  readonly port1: HostPort;
  readonly port2: unknown;
}

/** Minimal child process: a `UtilityProcess` adapter in the app, a fake in tests. */
export interface HostChild {
  postMessage(message: unknown, transfer?: unknown[]): void;
  kill(): boolean;
  on(event: 'exit', listener: (code: number) => void): void;
}

export interface ForkOptions {
  readonly workerPath: string;
  /** Explicit allowlisted environment (SR-099). */
  readonly env: Record<string, string>;
  readonly serviceName: string;
}
export type ForkFn = (options: ForkOptions) => HostChild;

export const SERVICE_NAME = 'abajur-session-host';
export const DEFAULT_ACK_TIMEOUT_MS = 10_000;
export const DEFAULT_EXIT_GRACE_MS = 2_000;
export const DEFAULT_MAX_SESSIONS = 5;
export const DEFAULT_STOP_GRACE_MS = 10_000;
const DEFAULT_DISPOSE_TIMEOUT_MS = 15_000;
const KILL_WAIT_MS = 2_000;
const MAX_BUFFERED_MESSAGES = 500;
const MAX_REMEMBERED_SESSIONS = 100;

export interface SessionHostManagerDeps {
  readonly fork: ForkFn;
  readonly createChannel: () => HostChannel;
  /** Decrypts the stored key at the moment of `start`; `null` when none is configured. */
  readonly getApiKey: () => Promise<string | null>;
  /** Absolute path of the bundled host entry (`dist/session-host/index.mjs`). */
  readonly workerPath: string;
  /** Source of the allowlisted variables (the main's `process.env`). */
  readonly env: SourceEnv;
  readonly now: () => number;
  /** UUIDv7 generator (`hostedSessionId`, `messageId`, `cmdId`). */
  readonly uuid: () => string;
  readonly logger: Logger;
  readonly ackTimeoutMs?: number;
  readonly exitGraceMs?: number;
  readonly maxSessions?: number;
  /** Total time `dispose()` waits before killing what is left. */
  readonly disposeTimeoutMs?: number;
  /**
   * Test-only switches the MAIN approved (`resolveTestSessionHost`: not packaged + hidden test window). Absent in
   * production. `sdkScriptPath` goes to the host in the `attach` (the host's only way to load the scripted SDK);
   * `interactionTimeoutMs` is the card expiry of every session that does not set its own.
   */
  readonly testHooks?: SessionHostTestHooks;
}

export interface SessionHostTestHooks {
  readonly sdkScriptPath?: string;
  readonly interactionTimeoutMs?: number;
}

// ------------------------------------------------------------------------------------- public API

/** A session is addressed by our id (primary) or by the Claude Code session id (known after `started`). */
export interface SessionRef {
  readonly hostedSessionId?: string | undefined;
  readonly sessionId?: string | undefined;
}

export interface ManagerEvent {
  readonly hostedSessionId: string;
  readonly message: ForwardedMessage;
}
export type ManagerListener = (event: ManagerEvent) => void;

export interface SessionInfo {
  readonly hostedSessionId: string;
  /** Claude Code session id; `null` until `started`. */
  readonly sessionId: string | null;
  readonly state: 'running' | 'stopping' | 'ended';
  readonly permissionMode: HostedPermissionMode;
  readonly access: AccessMode;
  readonly startedAt: number;
  /** R29: the session folder (the notifications name the project from it before the first event is stored). */
  readonly cwd: string;
}

export interface StartResult {
  readonly hostedSessionId: string;
  readonly sessionId: string | null;
  readonly claudeExecutablePath: string;
}

export type SendPayload = Pick<SendCommand, 'text'>;
export type InterruptPayload = Pick<InterruptCommand, 'cancelQueued'>;
export type AnswerQuestionPayload = Omit<AnswerQuestionCommand, 'v' | 'type' | 'cmdId'>;
export type AnswerPermissionPayload = Omit<AnswerPermissionCommand, 'v' | 'type' | 'cmdId'>;
export type SetPermissionModePayload = Omit<SetPermissionModeCommand, 'v' | 'type' | 'cmdId'>;
/** USO-09: pause / resume / stop of one agent of the session (`agentId: null` = the main thread). */
export type PauseAgentPayload = Omit<PauseAgentCommand, 'v' | 'type' | 'cmdId'>;
export type AgentPayload = Omit<StopAgentCommand, 'v' | 'type' | 'cmdId'>;

export interface SessionHostManager {
  start(input: StartInput): Promise<Result<StartResult>>;
  send(ref: SessionRef, payload: SendPayload): Promise<Result<AckData<'send'>>>;
  interrupt(ref: SessionRef, payload: InterruptPayload): Promise<Result<AckData<'interrupt'>>>;
  answerQuestion(
    ref: SessionRef,
    payload: AnswerQuestionPayload,
  ): Promise<Result<AckData<'answer_question'>>>;
  answerPermission(
    ref: SessionRef,
    payload: AnswerPermissionPayload,
  ): Promise<Result<AckData<'answer_permission'>>>;
  setPermissionMode(
    ref: SessionRef,
    payload: SetPermissionModePayload,
  ): Promise<Result<AckData<'set_permission_mode'>>>;
  pauseAgent(ref: SessionRef, payload: PauseAgentPayload): Promise<Result<AckData<'pause_agent'>>>;
  resumeAgent(ref: SessionRef, payload: AgentPayload): Promise<Result<AckData<'resume_agent'>>>;
  stopAgent(ref: SessionRef, payload: AgentPayload): Promise<Result<AckData<'stop_agent'>>>;
  /** Resolves `{ outcome: "stopped" }` after the process is gone (killed if it did not leave on its own). */
  stop(ref: SessionRef): Promise<Result<{ readonly outcome: 'stopped' }>>;
  list(): readonly SessionInfo[];
  subscribe(listener: ManagerListener): Unsubscribe;
  /** App shutdown: stops every session in parallel (SR-095) within a total time limit, then kills the rest. */
  dispose(): Promise<void>;
}

// -------------------------------------------------------------------------------------- internals

interface Deferred {
  readonly promise: Promise<void>;
  resolve(): void;
}
function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Resolves `true` if `promise` settled before `ms`, `false` on timeout. The timer is always cleared. */
function settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve(false);
    }, ms);
    void promise.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

interface PendingCommand {
  readonly type: CommandType;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly resolve: (result: Result<Record<string, unknown> | undefined>) => void;
}

type RecState = 'starting' | 'running' | 'stopping' | 'ended';

interface SessionRecord {
  readonly id: string;
  readonly child: HostChild;
  readonly port: HostPort;
  readonly startedAt: number;
  readonly access: AccessMode;
  /** Session folder accepted at `start` (`project_dir` of the fallback `session_end`). */
  readonly cwd: string;
  state: RecState;
  sessionId: string | null;
  permissionMode: HostedPermissionMode;
  stopGraceMs: number;
  readonly pending: Map<string, PendingCommand>;
  /** requestId -> Claude session id of the cards the UI may still be showing. */
  readonly interactions: Map<string, string>;
  /** Messages received while `start` is still being acknowledged: flushed on success, dropped on failure. */
  readonly buffer: ForwardedMessage[];
  readonly ready: Deferred;
  readonly stopped: Deferred;
  readonly exitedSignal: Deferred;
  terminalSeen: boolean;
  fatalSeen: boolean;
  /** The host already sent a `session_end` event (or the manager sent the fallback). */
  sessionEndSeen: boolean;
  exited: boolean;
  /** The session never became visible (failed start): no events at all. */
  silent: boolean;
  lingerTimer: ReturnType<typeof setTimeout> | undefined;
  stopPromise: Promise<Result<{ readonly outcome: 'stopped' }>> | undefined;
}

function closeQuietly(channel: HostChannel | undefined): void {
  try {
    channel?.port1.close();
  } catch {
    // already closed
  }
}

/** Re-reads `exited` after an `await` (the compiler keeps the narrowing from before it). */
function hasExited(rec: SessionRecord): boolean {
  return rec.exited;
}

function omitUndefined(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) if (value !== undefined) out[key] = value;
  return out;
}

export function createSessionHostManager(deps: SessionHostManagerDeps): SessionHostManager {
  const ackTimeoutMs = deps.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS;
  const exitGraceMs = deps.exitGraceMs ?? DEFAULT_EXIT_GRACE_MS;
  const maxSessions = deps.maxSessions ?? DEFAULT_MAX_SESSIONS;
  const disposeTimeoutMs = deps.disposeTimeoutMs ?? DEFAULT_DISPOSE_TIMEOUT_MS;
  const log = guardLogger(deps.logger);

  const records = new Map<string, SessionRecord>();
  const bySessionId = new Map<string, string>();
  const listeners = new Set<ManagerListener>();
  let disposed = false;

  // ------------------------------------------------------------------------------------ lookup

  function find(ref: SessionRef): SessionRecord | undefined {
    if (ref.hostedSessionId !== undefined) return records.get(ref.hostedSessionId);
    if (ref.sessionId !== undefined) {
      const id = bySessionId.get(ref.sessionId);
      return id === undefined ? undefined : records.get(id);
    }
    return undefined;
  }

  /** The record of a session that accepts commands, or the Problem that says why not. */
  function activeRecord(ref: SessionRef): SessionRecord | Problem {
    const rec = find(ref);
    if (rec === undefined) return sessionNotFound();
    if (rec.state !== 'running') return sessionNotActive();
    return rec;
  }

  function prune(): void {
    if (records.size <= MAX_REMEMBERED_SESSIONS) return;
    for (const [id, rec] of records) {
      if (records.size <= MAX_REMEMBERED_SESSIONS) break;
      if (!rec.exited) continue;
      records.delete(id);
      if (rec.sessionId !== null && bySessionId.get(rec.sessionId) === id) {
        bySessionId.delete(rec.sessionId);
      }
    }
  }

  // ------------------------------------------------------------------------------------ events

  function dispatch(rec: SessionRecord, message: ForwardedMessage): void {
    for (const listener of [...listeners]) {
      try {
        listener({ hostedSessionId: rec.id, message });
      } catch {
        // A faulty subscriber must not break the manager or the other subscribers.
        log.warn('listener_failed', { hostedSessionId: rec.id });
      }
    }
  }

  function publish(rec: SessionRecord, message: ForwardedMessage): void {
    if (rec.silent) return;
    if (rec.state === 'starting') {
      if (rec.buffer.length < MAX_BUFFERED_MESSAGES) rec.buffer.push(message);
      return;
    }
    dispatch(rec, message);
  }

  function flush(rec: SessionRecord): void {
    const queued = rec.buffer.splice(0);
    for (const message of queued) dispatch(rec, message);
  }

  // ---------------------------------------------------------------------------- process lifecycle

  function armLinger(rec: SessionRecord): void {
    // The host reported its end but the process is still alive: do not leave it around.
    if (rec.exited || rec.lingerTimer !== undefined) return;
    rec.lingerTimer = setTimeout(() => {
      rec.lingerTimer = undefined;
      if (!rec.exited) killChild(rec);
    }, exitGraceMs);
  }

  function killChild(rec: SessionRecord): void {
    try {
      rec.child.kill();
    } catch {
      log.warn('kill_failed', { hostedSessionId: rec.id });
    }
  }

  /** The `host_exited` `session_end` of a session whose host died without reporting the end, or `undefined`. */
  function fallbackSessionEnd(rec: SessionRecord): NormalizedEvent | undefined {
    const sessionId = rec.sessionId;
    if (sessionId === null) return undefined;
    try {
      const result = normalizeSdkSessionEnd(
        { session_id: sessionId, reason: 'host_exited' },
        {
          ts: new Date(deps.now()).toISOString(),
          redact_version: REDACT_VERSION,
          project_dir: rec.cwd,
          newEventId: deps.uuid,
        },
      );
      const event = result.ok ? result.events[0] : undefined;
      if (event === undefined) {
        log.warn('session_end_fallback_invalid', {
          hostedSessionId: rec.id,
          code: result.ok ? 'NO_EVENT' : result.code,
        });
        return undefined;
      }
      const checked = NormalizedEventSchema.safeParse(redactNormalizedEvent(event));
      if (!checked.success) {
        log.warn('session_end_fallback_invalid', { hostedSessionId: rec.id, code: 'SCHEMA' });
        return undefined;
      }
      return checked.data;
    } catch {
      log.warn('session_end_fallback_invalid', { hostedSessionId: rec.id, code: 'EXCEPTION' });
      return undefined;
    }
  }

  function handleExit(rec: SessionRecord, code: number): void {
    if (rec.exited) return;
    rec.exited = true;
    if (rec.lingerTimer !== undefined) clearTimeout(rec.lingerTimer);
    rec.lingerTimer = undefined;
    for (const [cmdId, pending] of rec.pending) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: hostUnavailable('O processo do host terminou.') });
      rec.pending.delete(cmdId);
    }
    try {
      rec.port.close();
    } catch {
      // already closed
    }
    const wasStopping = rec.state === 'stopping';
    rec.state = 'ended';
    if (!rec.silent) {
      for (const [requestId, sessionId] of rec.interactions) {
        publish(rec, {
          v: PROTOCOL_VERSION,
          type: 'interaction_resolved',
          resolved: { requestId, sessionId, outcome: 'session_closed' },
        });
      }
      rec.interactions.clear();
      if (!rec.sessionEndSeen) {
        rec.sessionEndSeen = true;
        const event = fallbackSessionEnd(rec);
        if (event !== undefined) {
          publish(rec, { v: PROTOCOL_VERSION, type: 'event', event });
          log.warn('session_end_fallback', { hostedSessionId: rec.id, code: String(code) });
        }
      }
      if (!rec.terminalSeen) {
        if (wasStopping) {
          publish(rec, { v: PROTOCOL_VERSION, type: 'status', state: 'stopped' });
        } else {
          const error = hostUnavailable('O processo do host terminou inesperadamente.');
          if (!rec.fatalSeen) publish(rec, { v: PROTOCOL_VERSION, type: 'fatal', error });
          publish(rec, { v: PROTOCOL_VERSION, type: 'status', state: 'ended', error });
          log.error('host_exited_unexpectedly', {
            hostedSessionId: rec.id,
            code: String(code),
          });
        }
        rec.terminalSeen = true;
      }
    }
    rec.ready.resolve();
    rec.stopped.resolve();
    rec.exitedSignal.resolve();
    prune();
  }

  /** Kills the process and forgets it right away: used when a session never got to be visible. */
  function discard(rec: SessionRecord): void {
    rec.silent = true;
    rec.buffer.length = 0;
    killChild(rec);
    handleExit(rec, -1);
  }

  // ------------------------------------------------------------------------------- port messages

  function settle(rec: SessionRecord, ack: AckMessage): void {
    const pending = rec.pending.get(ack.cmdId);
    if (pending === undefined) {
      log.warn('ack_unexpected', { hostedSessionId: rec.id });
      return;
    }
    clearTimeout(pending.timer);
    rec.pending.delete(ack.cmdId);
    if (ack.ok) pending.resolve({ ok: true, data: ack.data });
    else if (ack.error !== undefined) pending.resolve({ ok: false, error: maskProblem(ack.error) });
    else pending.resolve({ ok: false, error: hostUnavailable('Resposta inválida do host.') });
  }

  function onMessage(rec: SessionRecord, raw: unknown): void {
    if (rec.exited) return;
    const parsed = parseHostMessage(raw);
    if (!parsed.ok) {
      // Paths and codes only: never the offending content (SR-102).
      log.warn('host_message_invalid', { hostedSessionId: rec.id, code: 'VALIDATION_FAILED' });
      return;
    }
    const message: HostMessage = parsed.data;
    switch (message.type) {
      case 'ready':
        rec.ready.resolve();
        return;
      case 'ack':
        settle(rec, message);
        return;
      case 'started':
        rec.sessionId = message.sessionId;
        bySessionId.set(message.sessionId, rec.id);
        publish(rec, message);
        return;
      case 'event':
        if (message.event.kind === 'session_end') rec.sessionEndSeen = true;
        publish(rec, message);
        return;
      case 'interaction':
        rec.interactions.set(message.interaction.requestId, message.interaction.sessionId);
        publish(rec, message);
        return;
      case 'interaction_resolved':
        rec.interactions.delete(message.resolved.requestId);
        publish(rec, message);
        return;
      case 'status':
        if (message.state === 'stopped' || message.state === 'ended') {
          rec.terminalSeen = true;
          const stopping = rec.state === 'stopping';
          if (rec.state !== 'starting') rec.state = 'ended';
          rec.stopped.resolve();
          if (!stopping) armLinger(rec);
        }
        publish(rec, message);
        return;
      case 'fatal':
        rec.fatalSeen = true;
        publish(rec, { ...message, error: maskProblem(message.error) });
        armLinger(rec);
        return;
      case 'log':
        {
          // Never trust the host's own masking for what we hand on or write (SR-102).
          const fields = sanitizeLogFields(message.fields);
          log[message.level](message.event, { hostedSessionId: rec.id, ...fields });
          publish(rec, { ...message, fields });
        }
        return;
      default:
        publish(rec, message);
    }
  }

  // ---------------------------------------------------------------------------------- commands

  /** Sends one command and waits for its `ack`. Never rejects. */
  function request(
    rec: SessionRecord,
    type: CommandType,
    payload: Record<string, unknown>,
  ): Promise<Result<Record<string, unknown> | undefined>> {
    return new Promise((resolve) => {
      if (rec.exited) {
        resolve({ ok: false, error: hostUnavailable('O processo do host terminou.') });
        return;
      }
      const cmdId = deps.uuid();
      const message = { ...payload, v: PROTOCOL_VERSION, type, cmdId };
      // Only what we can prove is valid ever leaves the main (and the failure carries paths and codes only).
      const checked = parseCommand(message);
      if (!checked.ok) {
        resolve({ ok: false, error: checked.error });
        return;
      }
      const timer = setTimeout(() => {
        rec.pending.delete(cmdId);
        log.warn('ack_timeout', { hostedSessionId: rec.id, kind: type });
        resolve({ ok: false, error: hostUnavailable('O host não respondeu a tempo.') });
      }, ackTimeoutMs);
      rec.pending.set(cmdId, { type, timer, resolve });
      try {
        rec.port.postMessage(message);
      } catch {
        clearTimeout(timer);
        rec.pending.delete(cmdId);
        resolve({ ok: false, error: hostUnavailable('Não foi possível falar com o host.') });
      }
    });
  }

  async function call<T extends CommandType>(
    rec: SessionRecord,
    type: T,
    payload: Record<string, unknown>,
  ): Promise<Result<AckData<T>>> {
    const result = await request(rec, type, payload);
    if (!result.ok) return result;
    const schema = AckDataSchemas[type] as unknown as z.ZodType<AckData<T>>;
    const data = schema.safeParse(result.data ?? {});
    if (!data.success) {
      log.warn('ack_data_invalid', { hostedSessionId: rec.id, kind: type });
      return { ok: false, error: hostUnavailable('Resposta inválida do host.') };
    }
    return { ok: true, data: data.data };
  }

  // ------------------------------------------------------------------------------------- start

  async function start(input: StartInput): Promise<Result<StartResult>> {
    if (disposed) return { ok: false, error: hostUnavailable('O aplicativo está encerrando.') };
    if ([...records.values()].filter((r) => !r.exited).length >= maxSessions) {
      return { ok: false, error: sessionLimitReached(maxSessions) };
    }
    const folder = assessSessionFolder(input.cwd, deps.env);
    if (!folder.ok) return { ok: false, error: folderNotAllowed(folder.reason) };

    const id = deps.uuid();
    let rec: SessionRecord;
    let channel: HostChannel | undefined;
    try {
      channel = deps.createChannel();
      const child = deps.fork({
        workerPath: deps.workerPath,
        env: buildUtilityEnv(deps.env),
        serviceName: SERVICE_NAME,
      });
      rec = {
        id,
        child,
        port: channel.port1,
        startedAt: deps.now(),
        access: input.access,
        cwd: folder.cwd,
        state: 'starting',
        sessionId: null,
        permissionMode: input.permissionMode,
        stopGraceMs: input.stopGraceMs ?? DEFAULT_STOP_GRACE_MS,
        pending: new Map(),
        interactions: new Map(),
        buffer: [],
        ready: deferred(),
        stopped: deferred(),
        exitedSignal: deferred(),
        terminalSeen: false,
        fatalSeen: false,
        sessionEndSeen: false,
        exited: false,
        silent: false,
        lingerTimer: undefined,
        stopPromise: undefined,
      };
      const created = rec;
      const port = channel.port1;
      port.on('message', (data) => {
        onMessage(created, data);
      });
      child.on('exit', (code) => {
        handleExit(created, code);
      });
      records.set(id, rec);
      const sdkScriptPath = deps.testHooks?.sdkScriptPath;
      child.postMessage(
        {
          v: PROTOCOL_VERSION,
          type: 'attach',
          ...(sdkScriptPath === undefined ? {} : { testSdk: { scriptPath: sdkScriptPath } }),
        },
        [channel.port2],
      );
    } catch {
      log.error('fork_failed', { hostedSessionId: id });
      const existing = records.get(id);
      if (existing !== undefined) discard(existing);
      else closeQuietly(channel);
      records.delete(id);
      return { ok: false, error: hostUnavailable('Não foi possível iniciar o processo do host.') };
    }

    const fail = (error: Problem): Result<StartResult> => {
      discard(rec);
      records.delete(id);
      return { ok: false, error };
    };

    if (!(await settledWithin(rec.ready.promise, ackTimeoutMs)) || hasExited(rec)) {
      return fail(hostUnavailable('O host não ficou pronto a tempo.'));
    }

    let apiKey: string | null = null;
    if (input.access === 'api-key') {
      try {
        apiKey = await deps.getApiKey();
      } catch {
        apiKey = null;
      }
      if (apiKey === null || !ApiKeySchema.safeParse(apiKey).success) {
        apiKey = null;
        return fail(apiKeyNotConfigured());
      }
    }

    let started: Result<AckData<'start'>>;
    try {
      // The key lives in this payload only until `postMessage` returns.
      started = await call(
        rec,
        'start',
        omitUndefined({
          hostedSessionId: id,
          cwd: folder.cwd,
          access: input.access,
          apiKey: apiKey ?? undefined,
          permissionMode: input.permissionMode,
          permissiveConfirmedByMain: input.permissiveConfirmedByMain,
          projectSettings: input.projectSettings,
          initialPrompt: input.initialPrompt,
          claudeExecutablePath: input.claudeExecutablePath,
          model: input.model,
          maxTurns: input.maxTurns,
          tools: input.tools,
          persistSession: input.persistSession,
          interactionTimeoutMs: input.interactionTimeoutMs ?? deps.testHooks?.interactionTimeoutMs,
          stopGraceMs: input.stopGraceMs,
        }),
      );
    } finally {
      apiKey = null;
    }
    if (!started.ok) return fail(started.error);
    if (hasExited(rec)) return fail(hostUnavailable('O processo do host terminou.'));

    rec.state = 'running';
    flush(rec);
    log.info('session_started', { hostedSessionId: id, state: 'running' });
    return {
      ok: true,
      data: {
        hostedSessionId: id,
        sessionId: rec.sessionId,
        claudeExecutablePath: started.data.claudeExecutablePath,
      },
    };
  }

  // ------------------------------------------------------------------------------ session commands

  async function send(ref: SessionRef, payload: SendPayload): Promise<Result<AckData<'send'>>> {
    const rec = activeRecord(ref);
    if ('code' in rec) return { ok: false, error: rec };
    return call(rec, 'send', { messageId: deps.uuid(), text: payload.text });
  }

  async function interrupt(
    ref: SessionRef,
    payload: InterruptPayload,
  ): Promise<Result<AckData<'interrupt'>>> {
    const rec = activeRecord(ref);
    if ('code' in rec) return { ok: false, error: rec };
    return call(rec, 'interrupt', omitUndefined({ cancelQueued: payload.cancelQueued }));
  }

  async function answerQuestion(
    ref: SessionRef,
    payload: AnswerQuestionPayload,
  ): Promise<Result<AckData<'answer_question'>>> {
    const rec = activeRecord(ref);
    if ('code' in rec) return { ok: false, error: rec };
    return call(rec, 'answer_question', omitUndefined({ ...payload }));
  }

  async function answerPermission(
    ref: SessionRef,
    payload: AnswerPermissionPayload,
  ): Promise<Result<AckData<'answer_permission'>>> {
    const rec = activeRecord(ref);
    if ('code' in rec) return { ok: false, error: rec };
    return call(rec, 'answer_permission', omitUndefined({ ...payload }));
  }

  async function setPermissionMode(
    ref: SessionRef,
    payload: SetPermissionModePayload,
  ): Promise<Result<AckData<'set_permission_mode'>>> {
    const rec = activeRecord(ref);
    if ('code' in rec) return { ok: false, error: rec };
    // Any elevation over the mode in force needs the main's native confirmation (SR-092).
    const mode = validatePermissionMode(payload.mode, {
      confirmed: payload.permissiveConfirmedByMain === true,
      current: rec.permissionMode,
    });
    if (!mode.ok) return mode;
    const result = await call(rec, 'set_permission_mode', omitUndefined({ ...payload }));
    if (result.ok) rec.permissionMode = result.data.mode;
    return result;
  }

  /** USO-09: one command of the tool gate of the session. */
  async function agentCommand<T extends 'pause_agent' | 'resume_agent' | 'stop_agent'>(
    ref: SessionRef,
    type: T,
    payload: Record<string, unknown>,
  ): Promise<Result<AckData<T>>> {
    const rec = activeRecord(ref);
    if ('code' in rec) return { ok: false, error: rec };
    return call(rec, type, omitUndefined(payload));
  }

  // -------------------------------------------------------------------------------------- stop

  async function runStop(rec: SessionRecord): Promise<Result<{ readonly outcome: 'stopped' }>> {
    const startedAt = deps.now();
    if (rec.state !== 'ended') {
      rec.state = 'stopping';
      // The host answers with `stopping`, denies every pending card, cancels the queue, interrupts, waits for
      // the iterator (up to stopGraceMs) and only then reports `stopped`. The ack itself is not awaited: the
      // exit is.
      void request(rec, 'stop', {}).then((result) => {
        if (!result.ok) {
          log.warn('stop_ack_failed', { hostedSessionId: rec.id, code: result.error.code });
        }
      });
    }
    const overall = rec.stopGraceMs + exitGraceMs + ackTimeoutMs;
    const stopped = await settledWithin(rec.stopped.promise, overall);
    if (!stopped) log.warn('stop_timeout', { hostedSessionId: rec.id });

    if (!rec.exited && !(await settledWithin(rec.exitedSignal.promise, exitGraceMs))) {
      log.warn('stop_kill', { hostedSessionId: rec.id });
      killChild(rec);
      if (!(await settledWithin(rec.exitedSignal.promise, KILL_WAIT_MS))) handleExit(rec, -1);
    }
    log.info('session_stopped', {
      hostedSessionId: rec.id,
      state: 'stopped',
      durationMs: Math.max(0, deps.now() - startedAt),
    });
    return { ok: true, data: { outcome: 'stopped' } };
  }

  async function stopRecord(rec: SessionRecord): Promise<Result<{ readonly outcome: 'stopped' }>> {
    if (rec.exited) return { ok: false, error: sessionNotActive() };
    if (rec.stopPromise !== undefined) return rec.stopPromise;
    if (rec.state === 'starting') {
      discard(rec);
      return { ok: true, data: { outcome: 'stopped' } };
    }
    rec.stopPromise = runStop(rec);
    return rec.stopPromise;
  }

  async function stop(ref: SessionRef): Promise<Result<{ readonly outcome: 'stopped' }>> {
    const rec = find(ref);
    if (rec === undefined) return { ok: false, error: sessionNotFound() };
    return stopRecord(rec);
  }

  // ----------------------------------------------------------------------------------- dispose

  async function dispose(): Promise<void> {
    if (disposed) return;
    disposed = true;
    const live = [...records.values()].filter((r) => !r.exited);
    const stopping = Promise.allSettled(
      live.map((rec) =>
        stopRecord(rec).catch((err: unknown) => {
          log.error('dispose_stop_failed', { hostedSessionId: rec.id });
          return internalError(err);
        }),
      ),
    );
    if (!(await settledWithin(stopping, disposeTimeoutMs))) log.warn('dispose_timeout');
    for (const rec of live) {
      if (rec.exited) continue;
      killChild(rec);
      handleExit(rec, -1);
    }
    listeners.clear();
  }

  return {
    start,
    send,
    interrupt,
    answerQuestion,
    answerPermission,
    setPermissionMode,
    pauseAgent: (ref, payload) => agentCommand(ref, 'pause_agent', { ...payload }),
    resumeAgent: (ref, payload) => agentCommand(ref, 'resume_agent', { ...payload }),
    stopAgent: (ref, payload) => agentCommand(ref, 'stop_agent', { ...payload }),
    stop,
    list: () =>
      [...records.values()]
        .filter((rec) => rec.state !== 'starting' && !rec.silent)
        .map((rec) => ({
          hostedSessionId: rec.id,
          sessionId: rec.sessionId,
          state: rec.state === 'starting' ? 'running' : rec.state,
          permissionMode: rec.permissionMode,
          access: rec.access,
          startedAt: rec.startedAt,
          cwd: rec.cwd,
        })),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose,
  };
}
