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
//
// Fixes of 2026-10-28 (bugs of use, lead-backend #2):
// - USO-10: the CLI starts in `default` whatever mode was asked (CLAUDE_CODE_SUBPROCESS_ENV_SCRUB, which stays on, forces
//   it). For any other mode the host holds the first prompt, applies the mode with `setPermissionMode` (the path of
//   "Mudar modo") and only then hands the prompt to the SDK; if `system/init` still reports another mode, it applies the
//   mode once more right after it.
// - USO-04: every user prompt handed to the SDK (the initial `/techlead <descrição>` and the messages of the composer)
//   becomes a `prompt` event of the main thread, through the pipeline (redact), right after the `session_start` of the
//   session; before `system/init` it waits for the session id.
// - USO-08: an assistant message of the CLI with `error: "authentication_failed"` (no login, refused key) ends the
//   session at once with `AUTH_REQUIRED` (`status.error` and `session_end.payload.error_code`); nothing after it reaches
//   the pipeline, so the CLI's English notice never becomes a speech of the TechLead.
// - USO-09: `pause_agent`, `resume_agent` and `stop_agent` drive the tool gate of the session (tool-gate.ts), enforced by
//   the SDK `PreToolUse` callback and by `canUseTool`.
// - C-17: the first `session_start` of the session carries `payload.host_session` (hosted session id, access, mode,
//   project settings), so the main can tell the mode of an ended session after a restart.
import { randomUUID as nodeRandomUUID } from 'node:crypto';

import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';
import {
  AGENT_ID_PATTERN,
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
  type AccessMode,
  type AnswerPermissionCommand,
  type AnswerQuestionCommand,
  type Command,
  type CommandType,
  type HostMessage,
  type InterruptCommand,
  type PauseAgentCommand,
  type ResumeAgentCommand,
  type SendCommand,
  type SetPermissionModeCommand,
  type StartCommand,
  type StatusMessage,
  type StopAgentCommand,
} from '../protocol.ts';
import { createEventPipeline, type EventPipeline } from './event-pipeline.ts';
import { createInputQueue, type InputQueue } from './input-queue.ts';
import {
  createInteractionBroker,
  DEFAULT_INTERACTION_TIMEOUT_MS,
  STOPPED_BY_USER,
  type InteractionBroker,
} from './interactions.ts';
import { openSdkSession, type QueryFn, type SdkSession } from './sdk-adapter.ts';
import { createToolGate, HOSTED_MAX_PAUSE_MS, type ToolGate } from './tool-gate.ts';

export const DEFAULT_STOP_GRACE_MS = 10_000;
/** Bound of a control request to the CLI (`interrupt`, `setPermissionMode`); below the manager's 10 s ack timeout. */
export const DEFAULT_CONTROL_TIMEOUT_MS = 8_000;
/** How long a `canUseTool` that arrives before `system/init` waits for the session id. */
export const DEFAULT_SESSION_ID_WAIT_MS = 10_000;
/** After a forced `close()`, how long to wait for the iterator before reporting the end anyway. */
export const DEFAULT_CLOSE_WAIT_MS = 3_000;
/** Prompts handed to the SDK before the session id is known (USO-04); more are dropped (never the messages). */
export const MAX_PENDING_PROMPTS = 32;
/** USO-08: assistant `error` values that mean the CLI of the session has no usable login or key. */
export const AUTH_ERRORS: ReadonlySet<string> = new Set([
  'authentication_failed',
  'oauth_org_not_allowed',
]);
/** USO-08: what the user can do, per access mode (PT-BR, no path: it goes into a Problem). */
export const AUTH_REQUIRED_DETAIL: Readonly<Record<AccessMode, string>> = {
  'claude-login':
    'O Claude Code deste computador não está conectado. Abra um terminal, rode `claude` e use /login, ou comece o ' +
    'projeto com a Chave da API.',
  'api-key':
    'O Claude recusou a chave da API desta sessão. Confira a chave em Configurações > Acesso, ou comece o projeto com o ' +
    'login do Claude Code.',
};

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
  /** USO-09: pause / stop of the agents of this session. */
  readonly gate: ToolGate;
  /** USO-04: prompts handed to the SDK before the session id was known, in order. */
  readonly prompts: PromptBuffer;
  readonly abortController: AbortController;
  readonly iteratorDone: Deferred<true>;
  readonly stopGraceMs: number;
  readonly access: AccessMode;
  readonly projectSettingsLoaded: boolean;
  readonly hostedSessionId: string;
  mode: HostedPermissionMode;
  sessionId: string | null;
  turnActive: boolean;
  /** `session_end` already emitted (exactly once per session). */
  endReported: boolean;
  /** USO-10: the mode was applied again after `system/init` (at most once). */
  modeReapplied: boolean;
  /** USO-08: the CLI said it has no login; the session ended with AUTH_REQUIRED. */
  authFailed: boolean;
}

/** USO-04: prompts waiting for the session id (shared by the input queue and the session). */
interface PromptBuffer {
  readonly pending: string[];
  dropped: number;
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

  /** Returns `true` when this `system/init` is the first one of the session (the session id became known). */
  const onInit = (s: Session, m: Record<string, unknown>): boolean => {
    if (s.sessionId !== null) return false; // `system/init` repeats every turn
    const sessionId = m.session_id;
    if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
      log.warn('sdk_init_invalid', { code: 'SESSION_ID' });
      return false;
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
    // USO-10: the CLI reports the mode it is really in; when it is not the one asked (the apply before the first prompt
    // failed or came late), apply it once more now.
    const reported = shortString(m.permissionMode, 32);
    if (reported !== undefined && reported !== s.mode && !s.modeReapplied) {
      s.modeReapplied = true;
      void applyMode(s, 'reapplied');
    }
    return true;
  };

  /** USO-10: `setPermissionMode` of the mode the session was asked for. Never rejects. */
  const applyMode = async (s: Session, kind: 'initial' | 'reapplied'): Promise<boolean> => {
    try {
      await withTimeout(s.sdk.setPermissionMode(s.mode), controlTimeoutMs);
      log.info('permission_mode_applied', { kind, state: s.mode });
      return true;
    } catch {
      log.warn('permission_mode_not_applied', { kind, state: s.mode, code: 'CONTROL_REQUEST' });
      return false;
    }
  };

  /** USO-04: the prompts handed to the SDK before the session id was known, now that it is. */
  const flushPrompts = (s: Session): void => {
    const sessionId = s.sessionId;
    if (sessionId === null) return;
    for (const prompt of s.prompts.pending.splice(0)) {
      s.pipeline.processUserPrompt({ session_id: sessionId, prompt });
    }
    if (s.prompts.dropped > 0) {
      log.warn('prompt_events_dropped', { count: s.prompts.dropped });
      s.prompts.dropped = 0;
    }
  };

  /** C-17: what the main needs to tell the mode of this session after a restart, on its first `session_start`. */
  const withHostSession = (s: Session, m: Record<string, unknown>): Record<string, unknown> => ({
    ...m,
    host_session: {
      hosted_session_id: s.hostedSessionId,
      access: s.access,
      permission_mode: s.mode,
      project_settings_loaded: s.projectSettingsLoaded,
    },
  });

  const onSdkMessage = (s: Session, message: unknown): void => {
    if (s.authFailed) return; // USO-08: nothing of the CLI after its login notice reaches the pipeline.
    let processed: unknown = message;
    let firstInit = false;
    if (isObject(message)) {
      const type = message.type;
      if (type === 'system' && message.subtype === 'init') {
        firstInit = onInit(s, message);
        if (firstInit) processed = withHostSession(s, message);
      } else if (type === 'command_lifecycle') {
        const uuid = message.command_uuid;
        if (message.state === 'cancelled' && typeof uuid === 'string') s.input.markCancelled(uuid);
        if (message.state === 'started') s.turnActive = true;
      } else if (type === 'assistant' || type === 'user') {
        s.turnActive = true;
        if (
          type === 'assistant' &&
          typeof message.error === 'string' &&
          AUTH_ERRORS.has(message.error)
        ) {
          endWithAuthRequired(s);
          return;
        }
      } else if (type === 'result') {
        s.turnActive = s.input.size > 0;
      }
    }
    s.pipeline.process(processed);
    // The prompt goes right after the `session_start` that made the session id known (the order of the hooks).
    if (firstInit) flushPrompts(s);
    refreshStatus();
  };

  /** Emits the session's `session_end` once, when its id is known. Never throws. */
  const reportSessionEnd = (
    s: Session,
    reason: 'stopped' | 'forced' | 'ended',
    errorCode?: string,
  ): void => {
    if (s.endReported || s.sessionId === null) return;
    s.endReported = true;
    s.pipeline.processSessionEnd({
      session_id: s.sessionId,
      reason,
      ...(errorCode === undefined ? {} : { error_code: errorCode }),
    });
  };

  /** USO-08: the CLI has no login (or the key was refused): end now, with AUTH_REQUIRED. */
  const endWithAuthRequired = (s: Session): void => {
    if (state !== 'running') return;
    s.authFailed = true;
    state = 'ended';
    s.gate.close();
    s.broker.close('session_closed');
    s.input.end();
    s.input.failPending();
    s.sdk.close();
    const error = problem('AUTH_REQUIRED', { detail: AUTH_REQUIRED_DETAIL[s.access] });
    reportSessionEnd(s, 'ended', 'AUTH_REQUIRED');
    setStatus('ended', error);
    log.warn('session_auth_required', { code: 'AUTH_REQUIRED', kind: s.access });
    finish(0);
  };

  const endUnexpectedly = (s: Session, threw: boolean): void => {
    state = 'ended';
    s.gate.close();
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

  let modeForcedLogged = false;
  const onStderr = (data: string): void => {
    // USO-10: the CLI writes that CLAUDE_CODE_SUBPROCESS_ENV_SCRUB forced the mode to `default`; logged as a code.
    if (
      !modeForcedLogged &&
      typeof data === 'string' &&
      data.includes('CLAUDE_CODE_SUBPROCESS_ENV_SCRUB')
    ) {
      modeForcedLogged = true;
      log.info('cli_permission_mode_forced', { code: 'SUBPROCESS_ENV_SCRUB' });
    }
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
    const prompts: PromptBuffer = { pending: [], dropped: 0 };
    const gate = createToolGate({
      now: deps.now,
      maxPauseMs: HOSTED_MAX_PAUSE_MS,
      onAutoRelease: (agentId) => {
        send({
          v: PROTOCOL_VERSION,
          type: 'control_released',
          agentId,
          reason: 'pause_expired',
          at: new Date(deps.now()).toISOString(),
        });
        log.info('agent_pause_expired', { kind: agentId === null ? 'main' : 'subagent' });
      },
    });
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
      editRules: { env: deps.sourceEnv, projectDir },
      gate: (agentId, signal) => gate.check(agentId, signal),
      log,
    });
    const input = createInputQueue({
      now: deps.now,
      uuid: randomUUID,
      onStatus: (status) => {
        send({ v: PROTOCOL_VERSION, type: 'message_status', status });
      },
      // USO-04: a prompt reached the SDK. With the session id known it becomes an event now; before, it waits.
      onDeliver: (message) => {
        const sessionId = ref.current?.sessionId ?? null;
        if (sessionId !== null) {
          pipeline.processUserPrompt({ session_id: sessionId, prompt: message.text });
          return;
        }
        if (prompts.pending.length < MAX_PENDING_PROMPTS) prompts.pending.push(message.text);
        else prompts.dropped += 1;
      },
    });
    // USO-09: every tool call of the session passes the gate first (also the ones that never ask).
    const preToolUse: HookCallback = async (hookInput, _toolUseId, { signal }) => {
      const raw = (hookInput as { agent_id?: unknown }).agent_id;
      const agentId = typeof raw === 'string' && AGENT_ID_PATTERN.test(raw) ? raw : null;
      const verdict = await gate.check(agentId, signal);
      if (verdict === 'continue') return {};
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: STOPPED_BY_USER,
        },
      };
    };
    return { ref, pipeline, broker, input, gate, prompts, preToolUse };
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
      preToolUse: parts.preToolUse,
    });
    // From here on the key exists only inside `options.env` (handed to the SDK below).
    Reflect.deleteProperty(cmd, 'apiKey');
    if (!built.ok) {
      parts.broker.close('session_closed');
      nack(cmdId, built.error);
      return;
    }
    // USO-10: the CLI starts in `default` (the scrub flag forces it). Any other mode is applied BEFORE the first prompt.
    const holdPrompt = mode !== 'default';
    const sdk = launch(parts.input, holdPrompt ? undefined : initialPrompt, built.data);
    if (sdk === undefined) {
      parts.broker.close('session_closed');
      parts.gate.close();
      nack(cmdId, hostUnavailable('Não foi possível iniciar o Claude Code.'));
      return;
    }
    const s: Session = {
      sdk,
      input: parts.input,
      broker: parts.broker,
      pipeline: parts.pipeline,
      gate: parts.gate,
      prompts: parts.prompts,
      abortController,
      iteratorDone: deferred<true>(),
      stopGraceMs,
      access: cmd.access,
      projectSettingsLoaded: cmd.projectSettings.load,
      hostedSessionId: cmd.hostedSessionId,
      mode,
      sessionId: null,
      turnActive: true,
      endReported: false,
      modeReapplied: false,
      authFailed: false,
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
    if (holdPrompt) {
      void applyMode(s, 'initial').then(() => {
        // Whatever the outcome the session goes on (the mode is applied again after `system/init` if needed); a session
        // stopped meanwhile gets nothing.
        if (state === 'running' && session === s) s.input.push({ text: initialPrompt });
      });
    }
  };

  /** Calls `query()` and pushes the first prompt unless it is held. `options` (with the key) is not kept here. */
  const launch = (
    input: InputQueue,
    prompt: string | undefined,
    options: Options,
  ): SdkSession | undefined => {
    if (prompt !== undefined) input.push({ text: prompt });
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

  /** USO-09: pause one agent at its next tool call. */
  const handlePauseAgent = (cmd: PauseAgentCommand): void => {
    const s = running(cmd.cmdId);
    if (s === undefined) return;
    const paused = s.gate.pause(cmd.agentId, cmd.durationMs);
    if (paused === 'stopped') {
      nack(cmd.cmdId, problem('AGENT_ENDED', { detail: 'Este agente foi parado.' }));
      return;
    }
    if (paused === 'invalid') {
      nack(cmd.cmdId, problem('VALIDATION_FAILED', { detail: 'Duração de pausa inválida.' }));
      return;
    }
    log.info('agent_paused', { kind: cmd.agentId === null ? 'main' : 'subagent' });
    ack<'pause_agent'>(cmd.cmdId, {
      status: 'paused',
      maxPauseMs: HOSTED_MAX_PAUSE_MS,
      expiresAt: new Date(paused.expiresAt).toISOString(),
    });
  };

  /** USO-09: end the pause of one agent; its held call goes on. */
  const handleResumeAgent = (cmd: ResumeAgentCommand): void => {
    const s = running(cmd.cmdId);
    if (s === undefined) return;
    const { wasPaused } = s.gate.resume(cmd.agentId);
    log.info('agent_resumed', { kind: cmd.agentId === null ? 'main' : 'subagent' });
    ack<'resume_agent'>(cmd.cmdId, { status: 'running', wasPaused });
  };

  /**
   * USO-09: stop one agent. A subagent: its pending cards and held calls are denied, and every later call of it too.
   * The main thread: an interrupt that also cancels the queued messages (it does not start again by itself) and the
   * denial of its pending cards and held calls; a new message from the user starts it again.
   */
  const handleStopAgent = async (cmd: StopAgentCommand): Promise<void> => {
    const s = running(cmd.cmdId);
    if (s === undefined) return;
    const main = cmd.agentId === null;
    let denied = s.gate.stop(cmd.agentId, !main) + s.broker.denyAgent(cmd.agentId);
    if (main) {
      denied += s.input.cancelPending();
      try {
        const receipt = await withTimeout(s.sdk.interrupt(true), controlTimeoutMs);
        for (const uuid of receipt.cancelled) s.input.markCancelled(uuid);
      } catch {
        log.warn('stop_agent_interrupt_failed', { code: 'CONTROL_REQUEST' });
        nack(cmd.cmdId, hostUnavailable('O Claude Code não respondeu ao pedido de parada.'));
        return;
      }
    }
    log.info('agent_stopped', { kind: main ? 'main' : 'subagent', count: denied });
    ack<'stop_agent'>(cmd.cmdId, { outcome: 'stopped', denied });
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
    // 1. Every pending card gets a deny (SR-095), held tool calls too; 2. the local queue is dropped (SR-096).
    s.gate.close();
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
        return;
      case 'pause_agent':
        handlePauseAgent(cmd);
        return;
      case 'resume_agent':
        handleResumeAgent(cmd);
        return;
      case 'stop_agent':
        await handleStopAgent(cmd);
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
        s.gate.close();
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
