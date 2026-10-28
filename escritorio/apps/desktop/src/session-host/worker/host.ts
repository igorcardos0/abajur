// Core of the session host (runs inside the utilityProcess; O2-BE-03a.2). It drives ONE Agent SDK session in
// streaming input mode: it receives commands on the port, turns `canUseTool` / `AskUserQuestion` into interaction
// cards, normalizes and masks the stream, and ends cleanly. Everything is injected (port, `query`, clock, ids,
// exit, environment, executable resolver), so the tests run it in a single process without Electron and without
// the real SDK; `entry.ts` is the only file that touches `process.parentPort`.
//
// States: idle -> (start) running -> (stop) stopping -> stopped -> exit(0)
//                            \-> (iterator ends / SDK error) ended -> exit(0|1)
//
// Messages: `ack` for every command (data per `AckDataSchemas`), `started` after the first `system/init`,
// `status` (active / waiting_user / idle / stopping / stopped / ended), `event`, `interaction`,
// `interaction_resolved`, `message_status`, `log`, `fatal`, `exited`. Every outgoing message is checked against the
// protocol schema first; nothing that fails it leaves the host.
//
// End of session (O2-BE-03e.2, P-7): the SDK sends no end-of-session message, so when a session whose id is known
// ends, the host emits ONE `session_end` event (`payload.reason`: `stopped`, `forced`, `ended`) through the event
// pipeline, BEFORE the terminal `status` and `exited`. All of them go out on the same port, in order, and `entry.ts`
// delays `process.exit` after `exited`; if the process dies anyway, the main's manager sends the fallback
// (`host_exited`). A host stopped before it ever started (`idle`) knows no session id and emits nothing.
//
// The API key (api-key mode) exists only in the `start` command until the SDK options are built: it is registered
// as a known secret (masking any echo), deleted from the command, and from then on lives only in `options.env`
// inside the SDK. No field, closure, log, event, Problem or ack of this module ever holds it (SR-100, SR-102).
import { randomUUID as nodeRandomUUID } from 'node:crypto';

import type { Options } from '@anthropic-ai/claude-agent-sdk';
import {
  problem,
  SESSION_ID_PATTERN,
  type HostedPermissionMode,
  type NormalizedEvent,
  type Problem,
} from '@escritorio/contracts';
import { registerKnownSecret } from '@escritorio/core/redact';

import type { SourceEnv } from '../env.ts';
import { folderNotAllowed, hostUnavailable, sessionNotActive } from '../errors.ts';
import { assessSessionFolder } from '../folder-policy.ts';
import { createSafeLogger, type Logger } from '../logger.ts';
import type { HostPort } from '../manager.ts';
import { buildQueryOptions, resolveClaudeExecutable } from '../options.ts';
import { validatePermissionMode } from '../permission-mode.ts';
import type { PathKind } from '../read-rules.ts';
import {
  ackFail,
  ackOk,
  extractCmdId,
  parseCommand,
  parseHostMessage,
  PROTOCOL_VERSION,
  type AckData,
  type AnswerPermissionCommand,
  type AnswerQuestionCommand,
  type Command,
  type CommandType,
  type HostMessage,
  type InterruptCommand,
  type SendCommand,
  type SetPermissionModeCommand,
  type StartCommand,
  type StatusMessage,
} from '../protocol.ts';
import { createEventPipeline, type EventPipeline } from './event-pipeline.ts';
import { createInputQueue, type InputQueue } from './input-queue.ts';
import {
  createInteractionBroker,
  DEFAULT_INTERACTION_TIMEOUT_MS,
  type InteractionBroker,
} from './interactions.ts';
import { openSdkSession, type QueryFn, type SdkSession } from './sdk-adapter.ts';

export const DEFAULT_STOP_GRACE_MS = 10_000;
/** Bound of a control request to the CLI (`interrupt`, `setPermissionMode`); below the manager's 10 s ack timeout. */
export const DEFAULT_CONTROL_TIMEOUT_MS = 8_000;
/** How long a `canUseTool` that arrives before `system/init` waits for the session id. */
export const DEFAULT_SESSION_ID_WAIT_MS = 10_000;
/** After a forced `close()`, how long to wait for the iterator before reporting the end anyway. */
export const DEFAULT_CLOSE_WAIT_MS = 3_000;

export type WorkerState = 'idle' | 'running' | 'stopping' | 'stopped' | 'ended';
type SessionState = StatusMessage['state'];

export interface SessionHostWorkerDeps {
  readonly port: HostPort;
  readonly query: QueryFn;
  readonly now: () => number;
  /** UUIDv7 factory (`event_id`). */
  readonly uuid: () => string;
  /** Random UUID (fallback `requestId`, uuid of the initial prompt). Default `crypto.randomUUID`. */
  readonly randomUUID?: () => string;
  /** Ends the process (`process.exit` in the app). Called once, after `exited` was sent. */
  readonly exit: (code: number) => void;
  /** Source of the allowlisted variables (the host's own `process.env`). */
  readonly sourceEnv: SourceEnv;
  /** Resolver of the bundled Claude Code executable (`resolveBundledClaudeExecutable` in the app). */
  readonly resolveBundled: () => string;
  /** Existence check of the executable (default: a regular file on disk). */
  readonly executableExists?: (file: string) => boolean;
  /** Registers the API key as a known secret (default `registerKnownSecret`). */
  readonly registerSecret?: (value: string) => void;
  /** What is at a path, for the read rules of "aprovar para a sessão" (default `probePathKind`). */
  readonly pathKind?: (file: string) => PathKind;
  readonly controlTimeoutMs?: number;
  readonly sessionIdWaitMs?: number;
  readonly closeWaitMs?: number;
}

export interface SessionHostWorker {
  readonly state: WorkerState;
  /** Resolves with the exit code once the host has finished (after `exited`). */
  readonly finished: Promise<number>;
  /** Last resort (uncaught error in the process): `fatal` + `status{ended}` + `exited(1)`, closes the SDK. */
  crash(): void;
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** `true` if `promise` settled within `ms`. The timer is always cleared. */
function settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(
      () => {
        resolve(false);
      },
      Math.max(0, ms),
    );
    void promise.then(
      () => {
        clearTimeout(timer);
        resolve(true);
      },
      () => {
        clearTimeout(timer);
        resolve(true);
      },
    );
  });
}

class ControlTimeout extends Error {}

/** Rejects with {@link ControlTimeout} when `promise` does not settle within `ms`. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => {
        reject(new ControlTimeout());
      },
      Math.max(1, ms),
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error('control request failed'));
      },
    );
  });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function shortString(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;
}

/** The running session: everything here is free of the API key. */
interface Session {
  readonly sdk: SdkSession;
  readonly input: InputQueue;
  readonly broker: InteractionBroker;
  readonly pipeline: EventPipeline;
  readonly abortController: AbortController;
  readonly iteratorDone: Deferred<true>;
  readonly stopGraceMs: number;
  mode: HostedPermissionMode;
  sessionId: string | null;
  turnActive: boolean;
  /** `session_end` already emitted (exactly once per session). */
  endReported: boolean;
}

export function createSessionHostWorker(deps: SessionHostWorkerDeps): SessionHostWorker {
  const randomUUID = deps.randomUUID ?? nodeRandomUUID;
  const registerSecret = deps.registerSecret ?? registerKnownSecret;
  const controlTimeoutMs = deps.controlTimeoutMs ?? DEFAULT_CONTROL_TIMEOUT_MS;
  const sessionIdWaitMs = deps.sessionIdWaitMs ?? DEFAULT_SESSION_ID_WAIT_MS;
  const closeWaitMs = deps.closeWaitMs ?? DEFAULT_CLOSE_WAIT_MS;

  let state: WorkerState = 'idle';
  let hostedSessionId: string | undefined;
  let session: Session | undefined;
  let lastStatus: SessionState | undefined;
  let terminated = false;
  let stderrChunks = 0;
  const sessionIdWaiters = new Set<(id: string | null) => void>();
  const finished = deferred<number>();

  // ---------------------------------------------------------------------------------------- output

  const post = (message: unknown): boolean => {
    if (terminated) return false;
    try {
      deps.port.postMessage(message);
      return true;
    } catch {
      return false;
    }
  };

  const log: Logger = createSafeLogger((entry) => {
    post({
      v: PROTOCOL_VERSION,
      type: 'log',
      level: entry.level,
      event: entry.event,
      fields: hostedSessionId === undefined ? entry.fields : { hostedSessionId, ...entry.fields },
    });
  });

  /** Sends a protocol message only if it passes the schema the main applies (SR-078). */
  const send = (message: HostMessage): boolean => {
    const checked = parseHostMessage(message);
    if (!checked.ok) {
      log.warn('host_message_rejected', { kind: message.type, code: 'VALIDATION_FAILED' });
      return false;
    }
    return post(message);
  };

  const ack = <T extends CommandType>(cmdId: string, data: AckData<T>): void => {
    send(ackOk(cmdId, data));
  };
  const nack = (cmdId: string, error: Problem): void => {
    send(ackFail(cmdId, error));
  };

  const setStatus = (next: SessionState, error?: Problem): void => {
    if (next === lastStatus && error === undefined) return;
    lastStatus = next;
    send(
      error === undefined
        ? { v: PROTOCOL_VERSION, type: 'status', state: next }
        : { v: PROTOCOL_VERSION, type: 'status', state: next, error },
    );
  };

  /** active / waiting_user / idle while running. */
  const refreshStatus = (): void => {
    if (state !== 'running' || session === undefined) return;
    if (session.broker.pendingCount > 0) setStatus('waiting_user');
    else setStatus(session.turnActive ? 'active' : 'idle');
  };

  const finish = (code: number): void => {
    if (terminated) return;
    send({ v: PROTOCOL_VERSION, type: 'exited', code });
    terminated = true;
    for (const waiter of sessionIdWaiters) waiter(null);
    sessionIdWaiters.clear();
    finished.resolve(code);
    try {
      deps.exit(code);
    } catch {
      // The process is going away anyway.
    }
  };

  // ------------------------------------------------------------------------------------ session id

  const waitForSessionId = (signal: AbortSignal): Promise<string | null> => {
    const known = session?.sessionId ?? null;
    if (known !== null) return Promise.resolve(known);
    if (terminated || signal.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      const done = (id: string | null): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        sessionIdWaiters.delete(done);
        resolve(id);
      };
      const onAbort = (): void => {
        done(null);
      };
      const timer = setTimeout(() => {
        done(null);
      }, sessionIdWaitMs);
      signal.addEventListener('abort', onAbort, { once: true });
      sessionIdWaiters.add(done);
    });
  };

  // ------------------------------------------------------------------------------------ SDK stream

  const onInit = (s: Session, m: Record<string, unknown>): void => {
    if (s.sessionId !== null) return; // `system/init` repeats every turn
    const sessionId = m.session_id;
    if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
      log.warn('sdk_init_invalid', { code: 'SESSION_ID' });
      return;
    }
    s.sessionId = sessionId;
    const capabilities = Array.isArray(m.capabilities)
      ? (m.capabilities as unknown[])
          .filter((c): c is string => typeof c === 'string' && c.length > 0 && c.length <= 64)
          .slice(0, 64)
      : [];
    s.sdk.setCapabilities(capabilities);
    const started: HostMessage = {
      v: PROTOCOL_VERSION,
      type: 'started',
      sessionId,
      permissionMode: shortString(m.permissionMode, 32) ?? s.mode,
      capabilities,
    };
    const model = shortString(m.model, 128);
    if (model !== undefined) started.model = model;
    const apiKeySource = shortString(m.apiKeySource, 32);
    if (apiKeySource !== undefined) started.apiKeySource = apiKeySource;
    const cliVersion = shortString(m.claude_code_version, 32);
    if (cliVersion !== undefined) started.cliVersion = cliVersion;
    send(started);
    log.info('session_initialized', { sessionId, count: capabilities.length });
    for (const waiter of [...sessionIdWaiters]) waiter(sessionId);
  };

  const onSdkMessage = (s: Session, message: unknown): void => {
    if (isObject(message)) {
      const type = message.type;
      if (type === 'system' && message.subtype === 'init') {
        onInit(s, message);
      } else if (type === 'command_lifecycle') {
        const uuid = message.command_uuid;
        if (message.state === 'cancelled' && typeof uuid === 'string') s.input.markCancelled(uuid);
        if (message.state === 'started') s.turnActive = true;
      } else if (type === 'assistant' || type === 'user') {
        s.turnActive = true;
      } else if (type === 'result') {
        s.turnActive = s.input.size > 0;
      }
    }
    s.pipeline.process(message);
    refreshStatus();
  };

  /** Emits the session's `session_end` once, when its id is known. Never throws. */
  const reportSessionEnd = (s: Session, reason: 'stopped' | 'forced' | 'ended'): void => {
    if (s.endReported || s.sessionId === null) return;
    s.endReported = true;
    s.pipeline.processSessionEnd({ session_id: s.sessionId, reason });
  };

  const endUnexpectedly = (s: Session, threw: boolean): void => {
    state = 'ended';
    s.broker.close('session_closed');
    s.input.end();
    s.input.failPending();
    s.sdk.close();
    const error = threw
      ? hostUnavailable('O Claude Code encerrou com erro.')
      : hostUnavailable('O Claude Code encerrou a sessão.');
    reportSessionEnd(s, 'ended');
    if (threw) send({ v: PROTOCOL_VERSION, type: 'fatal', error });
    setStatus('ended', error);
    log.warn('session_ended_unexpectedly', { code: threw ? 'SDK_ERROR' : 'ITERATOR_END' });
    finish(threw ? 1 : 0);
  };

  const consume = async (s: Session): Promise<void> => {
    let threw = false;
    try {
      for await (const message of s.sdk.messages) {
        try {
          onSdkMessage(s, message);
        } catch {
          log.warn('sdk_message_failed', { code: 'EXCEPTION' });
        }
      }
    } catch {
      // The error object may carry stderr text or paths: only the fact is reported.
      threw = true;
    }
    s.iteratorDone.resolve(true);
    if (state === 'running') endUnexpectedly(s, threw);
  };

  const onStderr = (): void => {
    stderrChunks += 1;
    // Never the content (SR-052, SR-102): only how many chunks arrived.
    if (stderrChunks === 1 || stderrChunks % 100 === 0) {
      log.debug('sdk_stderr', { count: stderrChunks });
    }
  };

  // ------------------------------------------------------------------------------------- commands

  /** Builds the parts of a session. Receives no command and no options: nothing here can see the key. */
  const createParts = (projectDir: string, timeoutMs: number) => {
    const ref: { current: Session | undefined } = { current: undefined };
    const pipeline = createEventPipeline({
      now: deps.now,
      uuid: deps.uuid,
      projectDir,
      log,
      emit: (event: NormalizedEvent) => {
        send({ v: PROTOCOL_VERSION, type: 'event', event });
      },
    });
    const broker = createInteractionBroker({
      now: deps.now,
      randomUUID,
      timeoutMs,
      sessionId: () => ref.current?.sessionId ?? null,
      waitForSessionId,
      emit: (message) => send(message),
      onRequest: (request) => {
        pipeline.processPermissionRequest(request);
      },
      onPendingChange: () => {
        refreshStatus();
      },
      readRules: {
        env: deps.sourceEnv,
        ...(deps.pathKind === undefined ? {} : { pathKind: deps.pathKind }),
      },
      log,
    });
    const input = createInputQueue({
      now: deps.now,
      uuid: randomUUID,
      onStatus: (status) => {
        send({ v: PROTOCOL_VERSION, type: 'message_status', status });
      },
    });
    return { ref, pipeline, broker, input };
  };

  const handleStart = (cmd: StartCommand): void => {
    const cmdId = cmd.cmdId;
    if (state !== 'idle') {
      nack(cmdId, problem('CONFLICT', { detail: 'A sessão já foi iniciada.' }));
      return;
    }
    hostedSessionId = cmd.hostedSessionId;
    if (cmd.apiKey !== undefined) {
      // Mask any echo of the key from now on (SR-100). It stays in `cmd` only until the options are built.
      try {
        registerSecret(cmd.apiKey);
      } catch {
        log.warn('secret_register_failed');
      }
    }
    // The folder first (SR-091): its refusal is the meaningful one, and the executable check depends on it.
    const folder = assessSessionFolder(cmd.cwd, deps.sourceEnv);
    if (!folder.ok) {
      Reflect.deleteProperty(cmd, 'apiKey');
      nack(cmdId, folderNotAllowed(folder.reason));
      return;
    }
    const executable = resolveClaudeExecutable({
      cwd: cmd.cwd,
      claudeExecutablePath: cmd.claudeExecutablePath,
      resolveBundled: deps.resolveBundled,
      ...(deps.executableExists === undefined ? {} : { exists: deps.executableExists }),
    });
    if (!executable.ok) {
      Reflect.deleteProperty(cmd, 'apiKey');
      nack(cmdId, executable.error);
      return;
    }
    const timeoutMs = cmd.interactionTimeoutMs ?? DEFAULT_INTERACTION_TIMEOUT_MS;
    const stopGraceMs = cmd.stopGraceMs ?? DEFAULT_STOP_GRACE_MS;
    const initialPrompt = cmd.initialPrompt;
    const mode = cmd.permissionMode;
    const abortController = new AbortController();
    // Parts are built before the options because the options carry their `canUseTool`.
    const parts = createParts(folder.cwd, timeoutMs);
    const built = buildQueryOptions(cmd, {
      canUseTool: parts.broker.canUseTool,
      abortController,
      executable: executable.data,
      sourceEnv: deps.sourceEnv,
      stderr: onStderr,
    });
    // From here on the key exists only inside `options.env` (handed to the SDK below).
    Reflect.deleteProperty(cmd, 'apiKey');
    if (!built.ok) {
      parts.broker.close('session_closed');
      nack(cmdId, built.error);
      return;
    }
    const sdk = launch(parts.input, initialPrompt, built.data);
    if (sdk === undefined) {
      parts.broker.close('session_closed');
      nack(cmdId, hostUnavailable('Não foi possível iniciar o Claude Code.'));
      return;
    }
    const s: Session = {
      sdk,
      input: parts.input,
      broker: parts.broker,
      pipeline: parts.pipeline,
      abortController,
      iteratorDone: deferred<true>(),
      stopGraceMs,
      mode,
      sessionId: null,
      turnActive: true,
      endReported: false,
    };
    parts.ref.current = s;
    session = s;
    state = 'running';
    ack<'start'>(cmdId, {
      claudeExecutablePath: executable.data.path,
      claudeExecutableSource: executable.data.source,
    });
    log.info('session_starting', { state: 'running', kind: executable.data.source });
    refreshStatus();
    void consume(s);
  };

  /** Pushes the first prompt and calls `query()`. `options` (with the key) is not kept by anything here. */
  const launch = (input: InputQueue, prompt: string, options: Options): SdkSession | undefined => {
    input.push({ text: prompt });
    try {
      return openSdkSession(deps.query, input, options);
    } catch {
      log.error('sdk_start_failed', { code: 'QUERY_THREW' });
      return undefined;
    }
  };

  const running = (cmdId: string): Session | undefined => {
    if (state !== 'running' || session === undefined) {
      nack(cmdId, sessionNotActive());
      return undefined;
    }
    return session;
  };

  const handleSend = (cmd: SendCommand): void => {
    const s = running(cmd.cmdId);
    if (s === undefined) return;
    if (s.input.push({ messageId: cmd.messageId, text: cmd.text }) === 'closed') {
      nack(cmd.cmdId, sessionNotActive());
      return;
    }
    s.turnActive = true;
    ack<'send'>(cmd.cmdId, { messageId: cmd.messageId, status: 'queued' });
    refreshStatus();
  };

  const handleInterrupt = async (cmd: InterruptCommand): Promise<void> => {
    const s = running(cmd.cmdId);
    if (s === undefined) return;
    const cancelQueued = cmd.cancelQueued === true;
    const local = cancelQueued ? s.input.cancelPending() : 0;
    let cancelledByCli = 0;
    try {
      const receipt = await withTimeout(s.sdk.interrupt(cancelQueued), controlTimeoutMs);
      for (const uuid of receipt.cancelled) if (s.input.markCancelled(uuid)) cancelledByCli += 1;
      if (cancelQueued && !receipt.usedCancelQueued) {
        log.warn('interrupt_cancel_queued_unsupported', { count: receipt.stillQueued.length });
      }
    } catch {
      log.warn('interrupt_failed', { code: 'CONTROL_REQUEST' });
      nack(cmd.cmdId, hostUnavailable('O Claude Code não respondeu ao pedido de interrupção.'));
      return;
    }
    ack<'interrupt'>(cmd.cmdId, { interrupted: true, cancelledMessages: local + cancelledByCli });
  };

  const handleAnswerQuestion = (cmd: AnswerQuestionCommand): void => {
    const s = running(cmd.cmdId);
    if (s === undefined) return;
    const result = s.broker.answerQuestion(cmd);
    if (result.ok) ack<'answer_question'>(cmd.cmdId, result.data);
    else nack(cmd.cmdId, result.error);
  };

  const handleAnswerPermission = (cmd: AnswerPermissionCommand): void => {
    const s = running(cmd.cmdId);
    if (s === undefined) return;
    const result = s.broker.answerPermission(cmd);
    if (result.ok) ack<'answer_permission'>(cmd.cmdId, result.data);
    else nack(cmd.cmdId, result.error);
  };

  const handleSetPermissionMode = async (cmd: SetPermissionModeCommand): Promise<void> => {
    const s = running(cmd.cmdId);
    if (s === undefined) return;
    // The host knows the mode in force: any elevation over it needs the main's confirmation (SR-092).
    const checked = validatePermissionMode(cmd.mode, {
      confirmed: cmd.permissiveConfirmedByMain === true,
      current: s.mode,
    });
    if (!checked.ok) {
      nack(cmd.cmdId, checked.error);
      return;
    }
    try {
      await withTimeout(s.sdk.setPermissionMode(checked.data), controlTimeoutMs);
    } catch {
      log.warn('set_permission_mode_failed', { code: 'CONTROL_REQUEST' });
      nack(cmd.cmdId, hostUnavailable('O Claude Code não aplicou o modo de permissão.'));
      return;
    }
    s.mode = checked.data;
    log.info('permission_mode_changed', { state: checked.data });
    ack<'set_permission_mode'>(cmd.cmdId, { mode: checked.data });
  };

  const runStop = async (s: Session): Promise<void> => {
    const startedAt = deps.now();
    // 1. Every pending card gets a deny (SR-095); 2. the local queue is dropped (SR-096).
    const denied = s.broker.close('session_closed');
    const dropped = s.input.cancelPending();
    // 3. Interrupt the turn and cancel what the CLI already queued.
    try {
      const receipt = await withTimeout(
        s.sdk.interrupt(true),
        Math.min(controlTimeoutMs, s.stopGraceMs),
      );
      for (const uuid of receipt.cancelled) s.input.markCancelled(uuid);
      if (!receipt.usedCancelQueued) {
        log.warn('interrupt_cancel_queued_unsupported', { count: receipt.stillQueued.length });
      }
    } catch {
      log.warn('stop_interrupt_failed', { code: 'CONTROL_REQUEST' });
    }
    // 4. No more input: the SDK closes the CLI stdin once the run ends, and the iterator finishes.
    s.input.end();
    const remaining = s.stopGraceMs - Math.max(0, deps.now() - startedAt);
    const ended = await settledWithin(s.iteratorDone.promise, remaining);
    // 5. close() always (ends the process if anything is left); `stopped` only after the iterator ended.
    s.sdk.close();
    if (ended) {
      state = 'stopped';
      reportSessionEnd(s, 'stopped');
      setStatus('stopped');
      log.info('session_stopped', {
        state: 'stopped',
        count: denied + dropped,
        durationMs: Math.max(0, deps.now() - startedAt),
      });
      finish(0);
      return;
    }
    s.abortController.abort();
    await settledWithin(s.iteratorDone.promise, closeWaitMs);
    state = 'ended';
    log.warn('stop_forced', { durationMs: Math.max(0, deps.now() - startedAt) });
    reportSessionEnd(s, 'forced');
    setStatus('ended', hostUnavailable('O Claude Code não encerrou a tempo e foi finalizado.'));
    finish(0);
  };

  const handleStop = (cmdId: string): void => {
    switch (state) {
      case 'idle':
        state = 'stopped';
        ack<'stop'>(cmdId, { outcome: 'stopped' });
        setStatus('stopped');
        finish(0);
        return;
      case 'stopping':
        ack<'stop'>(cmdId, { outcome: 'stopping' });
        return;
      case 'stopped':
      case 'ended':
        ack<'stop'>(cmdId, { outcome: 'stopped' });
        return;
      case 'running': {
        const s = session;
        if (s === undefined) return;
        state = 'stopping';
        ack<'stop'>(cmdId, { outcome: 'stopping' });
        setStatus('stopping');
        void runStop(s);
      }
    }
  };

  const dispatch = async (cmd: Command): Promise<void> => {
    switch (cmd.type) {
      case 'start':
        handleStart(cmd);
        return;
      case 'send':
        handleSend(cmd);
        return;
      case 'interrupt':
        await handleInterrupt(cmd);
        return;
      case 'answer_question':
        handleAnswerQuestion(cmd);
        return;
      case 'answer_permission':
        handleAnswerPermission(cmd);
        return;
      case 'set_permission_mode':
        await handleSetPermissionMode(cmd);
        return;
      case 'stop':
        handleStop(cmd.cmdId);
    }
  };

  const onPortMessage = (raw: unknown): void => {
    if (terminated) return;
    const parsed = parseCommand(raw);
    if (!parsed.ok) {
      const cmdId = extractCmdId(raw);
      // The Problem carries paths and codes only, never the received values.
      if (cmdId !== undefined) nack(cmdId, parsed.error);
      else log.warn('command_invalid', { code: parsed.error.code });
      return;
    }
    const { type, cmdId } = parsed.data;
    // The raw copy of a `start` may hold the API key: drop it now (the parsed one loses it in handleStart).
    if (type === 'start' && typeof raw === 'object' && raw !== null) {
      try {
        Reflect.deleteProperty(raw, 'apiKey');
      } catch {
        // A frozen object: it goes out of scope right after this call anyway.
      }
    }
    // The failure handler keeps only the type and the id, never the command itself.
    void dispatch(parsed.data).catch(() => {
      log.error('command_failed', { kind: type, code: 'EXCEPTION' });
      if (!terminated) nack(cmdId, hostUnavailable('Falha interna ao executar o comando.'));
    });
  };

  deps.port.on('message', (raw) => {
    try {
      onPortMessage(raw);
    } catch {
      log.error('command_failed', { code: 'EXCEPTION' });
    }
  });

  return {
    get state() {
      return state;
    },
    finished: finished.promise,
    crash() {
      if (terminated) return;
      const s = session;
      state = 'ended';
      if (s !== undefined) {
        s.broker.close('session_closed');
        s.input.end();
        s.input.failPending();
        s.sdk.close();
        reportSessionEnd(s, 'ended');
      }
      const error = problem('INTERNAL_ERROR');
      send({ v: PROTOCOL_VERSION, type: 'fatal', error });
      setStatus('ended', error);
      finish(1);
    },
  };
}
