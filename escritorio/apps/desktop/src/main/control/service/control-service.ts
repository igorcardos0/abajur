// Control service: composes the pipe server (O2-BE-03b.1) with the control state and its file store (O2-BE-03b.2),
// adds the pause timers and the held-call bookkeeping. Runs inside the control utilityProcess (and in plain Node in
// the tests). Decisions never wait for the disk nor for the main (SR-032): `onCall` → `decide` → `respond` is fully
// synchronous for targets that are not paused.
//
// Delivery guarantee: a message is marked "delivered" in memory when its response is written and saved in the
// background (coalesced). If the process dies between the response and the disk, the message is still "queued" in
// `state.json` and is delivered again after the restart: delivery is AT LEAST ONCE. The block carries the message id,
// so a duplicate is recognizable by the agent and by the audit trail.
import { createUuidV7Generator } from '@escritorio/contracts';

import { ControlState, type ControlSnapshot, type Decision } from '../domain/control-state.ts';
import { restrictPipeToUser } from '../server/pipe-acl.ts';
import { startPipeServer, type PipeServer, type PipeServerOptions } from '../server/pipe-server.ts';
import { getCurrentUserSid } from '../server/user-sid.ts';
import {
  CLIENT_MAX_WAIT_MS,
  MAX_HELD_PER_SESSION,
  MAX_PAUSE_MS,
  RELEASE_MARGIN_MS,
  targetKey,
  type AgentTarget,
  type ControlLogRecord,
  type ControlLogSink,
  type ControlResponse,
  type PendingCall,
} from '../shared/ports.ts';
import { createStateFileStore, type StateFileStore } from '../store/state-file.ts';

export type ControlServiceEvent =
  | {
      type: 'message_delivered';
      messageId: string;
      target: AgentTarget;
      toolUseId: string | null;
      at: string;
    }
  | { type: 'message_requeued'; messageId: string; target: AgentTarget }
  | { type: 'pause_auto_released'; target: AgentTarget; at: string; heldReleased: number }
  | { type: 'state_quarantined' };

/** Injectable collaborators (the tests swap the pipe server for fake PendingCalls). */
export interface ControlServiceDeps {
  readonly startPipeServer: typeof startPipeServer;
  readonly restrictPipeToUser: typeof restrictPipeToUser;
  readonly getCurrentUserSid: typeof getCurrentUserSid;
  readonly createStateFileStore: typeof createStateFileStore;
}

export interface ControlServiceOptions {
  readonly pipeName: string;
  /** 32 bytes. Handed to the pipe server (which copies it); never logged, never kept here. */
  readonly key: Uint8Array;
  /** Directory of `state.json` (`%LOCALAPPDATA%\Escritorio\control` in production). */
  readonly stateDir: string;
  readonly onEvent: (e: ControlServiceEvent) => void;
  readonly log?: ControlLogSink | undefined;
  readonly userSid?: string | undefined;
  /** Default true (production). */
  readonly restrictAcl?: boolean | undefined;
  readonly maxPauseMs?: number | undefined;
  readonly clientMaxWaitMs?: number | undefined;
  readonly releaseMarginMs?: number | undefined;
  /** Epoch ms (ControlState clock). */
  readonly now?: (() => number) | undefined;
  /** Monotonic ms, same clock as `PendingCall.receivedAt` (default `performance.now`). */
  readonly monotonic?: (() => number) | undefined;
  /** Called synchronously after every state change (the host coalesces it into one snapshot message). */
  readonly onChange?: (() => void) | undefined;
  /** Tuning of the pipe server (tests and the latency bench, e.g. `msFrom: 'connection'`). */
  readonly pipeServerOptions?:
    | Partial<
        Pick<
          PipeServerOptions,
          'msFrom' | 'helloTimeoutMs' | 'requestTimeoutMs' | 'maxConnections' | 'lingerMs'
        >
      >
    | undefined;
  readonly deps?: Partial<ControlServiceDeps> | undefined;
}

export type EnqueueResult = ReturnType<ControlState['enqueueMessage']>;
export type PauseResult = ReturnType<ControlState['pause']>;
export type StopResult = ReturnType<ControlState['stop']>;
export type StopSessionResult = ReturnType<ControlState['stopSession']>;
export type ResumeSessionResult = ReturnType<ControlState['resumeSession']>;
export type TargetEndedResult = ReturnType<ControlState['targetEnded']>;

export interface ControlService {
  /** Resolves after the new state is on disk. */
  enqueueMessage(target: AgentTarget, text: string): Promise<EnqueueResult>;
  pause(target: AgentTarget, durationMs?: number): Promise<PauseResult>;
  resume(target: AgentTarget): Promise<{ wasPaused: boolean; released: number }>;
  /** Resolves after the stop is on disk (REC-11). Held calls of the target get `deny` at once. */
  stop(target: AgentTarget): Promise<StopResult>;
  /**
   * Stops the whole session as ONE operation (L-20): resolves after the session stop is on disk (REC-11). Every held
   * call of the session (any agent, truncated ones too) gets `deny` at once, and so does every later call of it, from
   * any `agent_id`, until the session ends.
   */
  stopSession(sessionId: string): Promise<StopSessionResult>;
  /**
   * R29: lifts the stop of the whole session (resolves after it is on disk). The next calls of its agents are decided
   * again as usual (a target stopped on its own stays stopped).
   */
  resumeSession(sessionId: string): Promise<ResumeSessionResult>;
  /**
   * SubagentStop (`agentId` set): acts on the exact target. SessionEnd/main agent ended (`agentId === null`): the whole
   * session ends (`ControlState.sessionEnded`): every target's stop, pause, held calls (released with `none`) and queue.
   */
  targetEnded(target: AgentTarget): Promise<TargetEndedResult>;
  snapshot(): ControlSnapshot;
  readonly status: {
    readonly pipeName: string;
    readonly aclApplied: boolean;
    readonly maxPauseMs: number;
  };
  /** Calls currently held (pause), across all targets. */
  readonly heldCount: number;
  /** Releases every held call with `none` and closes the pipe in ≤ 1 s (SR-037). Idempotent. */
  close(): Promise<void>;
}

/** A command could not be made durable. Carries only a code. */
export class ControlServiceError extends Error {
  readonly code: 'persist_failed' | 'closed' | 'invalid_options';
  constructor(code: 'persist_failed' | 'closed' | 'invalid_options') {
    super(`control service: ${code}`);
    this.name = 'ControlServiceError';
    this.code = code;
  }
}

interface Held {
  readonly call: PendingCall;
  readonly key: string;
  readonly sessionId: string;
  timer: ReturnType<typeof setTimeout> | undefined;
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code;
    if (typeof code === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(code)) return code;
  }
  return 'error';
}

function unref(timer: ReturnType<typeof setTimeout>): void {
  (timer as { unref?: () => void }).unref?.();
}

function validInt(value: number, min: number, max: number): boolean {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

/**
 * Held-call key of the `truncated` calls of a session: they belong to no exact target (their `agent_id` cannot be
 * trusted), so they wait under the session and are reconsidered on every pause/stop change of it. `\u0001` never
 * appears in an agent id (AGENT_ID_PATTERN), so this never collides with a `targetKey`.
 */
function truncatedKey(sessionId: string): string {
  return `${sessionId}\u0000\u0001truncated`;
}

/** Log code of a decision for a truncated request (only the status, SR-033). */
function truncatedStatus(kind: Decision['kind']): string {
  return kind === 'deny' ? 'truncated-deny' : kind === 'hold' ? 'truncated-held' : 'truncated-none';
}

export async function createControlService(opts: ControlServiceOptions): Promise<ControlService> {
  const deps: ControlServiceDeps = {
    startPipeServer: opts.deps?.startPipeServer ?? startPipeServer,
    restrictPipeToUser: opts.deps?.restrictPipeToUser ?? restrictPipeToUser,
    getCurrentUserSid: opts.deps?.getCurrentUserSid ?? getCurrentUserSid,
    createStateFileStore: opts.deps?.createStateFileStore ?? createStateFileStore,
  };
  const now = opts.now ?? Date.now;
  const monotonic = opts.monotonic ?? (() => performance.now());
  const clientMaxWaitMs = opts.clientMaxWaitMs ?? CLIENT_MAX_WAIT_MS;
  const releaseMarginMs = opts.releaseMarginMs ?? RELEASE_MARGIN_MS;
  const maxPauseMs = opts.maxPauseMs ?? Math.min(MAX_PAUSE_MS, clientMaxWaitMs - releaseMarginMs);
  if (
    !validInt(clientMaxWaitMs, 1, CLIENT_MAX_WAIT_MS) ||
    !validInt(releaseMarginMs, 0, clientMaxWaitMs - 1) ||
    !validInt(maxPauseMs, 1, MAX_PAUSE_MS) ||
    opts.key.byteLength !== 32
  ) {
    throw new ControlServiceError('invalid_options');
  }
  /** How long a call may stay held, counted from `receivedAt`. */
  const holdLimitMs = clientMaxWaitMs - releaseMarginMs;

  const logSink = opts.log;
  const log = (record: Omit<ControlLogRecord, 'ts'>): void => {
    if (logSink === undefined) return;
    try {
      logSink({ ts: new Date(now()).toISOString(), ...record });
    } catch {
      // never affects a response
    }
  };
  const emit = (event: ControlServiceEvent): void => {
    try {
      opts.onEvent(event);
    } catch {
      log({ status: 'event-listener-error' });
    }
  };
  const changed = (): void => {
    try {
      opts.onChange?.();
    } catch {
      // ignore
    }
  };
  const iso = (ms: number): string => new Date(ms).toISOString();

  // 1. State from disk BEFORE the pipe opens: a persisted stop must already deny the very first call.
  const store: StateFileStore = deps.createStateFileStore({
    dir: opts.stateDir,
    ...(logSink === undefined ? {} : { log: logSink }),
  });
  const loaded = await store.load();
  if (loaded.outcome === 'corrupt_quarantined') {
    log({ status: 'state-quarantined' });
    emit({ type: 'state_quarantined' });
  }
  const state = new ControlState({
    now,
    newId: createUuidV7Generator({ now }),
    ...(loaded.state === null ? {} : { initial: loaded.state }),
    maxPauseMs,
  });

  // ------------------------------------------------------------------ persistence (coalesced)
  let lastSaveRevision = state.revision;
  let lastSave: Promise<void> = Promise.resolve();
  let lastSaveFailed = false;
  let backgroundQueued = false;

  function persist(): Promise<void> {
    if (state.revision === lastSaveRevision && !lastSaveFailed) return lastSave;
    lastSaveRevision = state.revision;
    lastSaveFailed = false;
    const save = store.save(state.toPersisted()).catch((error: unknown) => {
      if (lastSave === save) lastSaveFailed = true;
      log({ status: 'state-save-failed', code: errorCode(error) });
      throw new ControlServiceError('persist_failed');
    });
    lastSave = save;
    return save;
  }
  function persistInBackground(): void {
    if (backgroundQueued) return;
    backgroundQueued = true;
    queueMicrotask(() => {
      backgroundQueued = false;
      persist().catch(() => {
        // already logged; retried on the next change
      });
    });
  }
  async function persistOrThrow(): Promise<void> {
    await persist();
  }

  // ------------------------------------------------------------------ held calls and pause timers
  const held = new Map<string, Set<Held>>();
  const heldPerSession = new Map<string, number>();
  const pauseTimers = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; target: AgentTarget; endsAt: number }
  >();
  let heldTotal = 0;
  let closing = false;

  function removeHeld(entry: Held): boolean {
    const set = held.get(entry.key);
    if (set?.delete(entry) !== true) return false;
    if (set.size === 0) held.delete(entry.key);
    const count = (heldPerSession.get(entry.sessionId) ?? 1) - 1;
    if (count <= 0) heldPerSession.delete(entry.sessionId);
    else heldPerSession.set(entry.sessionId, count);
    heldTotal -= 1;
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.timer = undefined;
    return true;
  }

  function targetOf(call: PendingCall): AgentTarget {
    return { sessionId: call.request.session_id, agentId: call.request.agent_id };
  }

  function meta(call: PendingCall): Omit<ControlLogRecord, 'ts' | 'status'> {
    return {
      hook_event_name: call.request.hook_event_name,
      tool_name: call.request.tool_name,
      session_id: call.request.session_id,
      agent_id: call.request.agent_id,
    };
  }

  function send(call: PendingCall, response: ControlResponse): boolean {
    try {
      return call.respond(response);
    } catch {
      log({ status: 'respond-error', ...meta(call) });
      return false;
    }
  }

  /** Answers a call from a decision. `released` = the call was held: a pause still in force answers `none`. */
  function dispatch(call: PendingCall, decision: Decision, released: boolean): void {
    switch (decision.kind) {
      case 'none':
        send(call, { action: 'none' });
        return;
      case 'deny':
        send(call, { action: 'deny' });
        return;
      case 'message': {
        const target = targetOf(call);
        if (send(call, { action: 'message', text: decision.text })) {
          state.releaseDelivered(decision.messageId);
          emit({
            type: 'message_delivered',
            messageId: decision.messageId,
            target,
            toolUseId: call.request.tool_use_id,
            at: iso(now()),
          });
        } else if (state.requeue(decision.messageId)) {
          log({ status: 'message-requeued', ...meta(call) });
          emit({ type: 'message_requeued', messageId: decision.messageId, target });
        } else {
          // Nothing to undo (e.g. the target was stopped meanwhile and the message got cancelled).
          log({ status: 'message-not-requeued', ...meta(call) });
        }
        persistInBackground();
        changed();
        return;
      }
      case 'hold':
        if (released || closing) {
          // Release at the client's max_wait limit while the pause is still on: answer none, never deliver.
          send(call, { action: 'none' });
          return;
        }
        hold(call, decision.pauseEndsAt);
        return;
    }
  }

  function hold(call: PendingCall, pauseEndsAt: number): void {
    const sessionId = call.request.session_id;
    if ((heldPerSession.get(sessionId) ?? 0) >= MAX_HELD_PER_SESSION) {
      log({ status: 'held-limit', ...meta(call) });
      send(call, { action: 'none' });
      return;
    }
    if (call.closed) return;
    const target = targetOf(call);
    const truncated = call.request.truncated;
    const key = truncated ? truncatedKey(sessionId) : targetKey(target);
    const entry: Held = { call, key, sessionId, timer: undefined };
    let set = held.get(key);
    if (set === undefined) {
      set = new Set();
      held.set(key, set);
    }
    set.add(entry);
    heldPerSession.set(sessionId, (heldPerSession.get(sessionId) ?? 0) + 1);
    heldTotal += 1;
    const leftMs = Math.max(0, holdLimitMs - Math.max(0, monotonic() - call.receivedAt));
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (!removeHeld(entry)) return;
      log({ status: 'released-limit', ...meta(call) });
      redecide(call);
    }, leftMs);
    unref(entry.timer);
    call.onClose(() => {
      if (removeHeld(entry)) log({ status: 'held-closed', ...meta(call) });
    });
    // A truncated call has no target of its own: the timers of the paused targets of its session release it.
    if (!truncated && !pauseTimers.has(key)) armPauseTimer(target, pauseEndsAt);
    log({ status: 'held', ...meta(call) });
  }

  /**
   * Something changed in the session (resume, pause expired, stop, agent ended): decides every held truncated call of
   * it again. Still `hold` (another target of the session is still paused) -> keeps waiting; otherwise answers now.
   */
  function reconsiderTruncated(sessionId: string): void {
    const set = held.get(truncatedKey(sessionId));
    if (set === undefined) return;
    for (const entry of [...set]) {
      let decision: Decision;
      try {
        decision = state.decide(entry.call.request);
      } catch {
        decision = { kind: 'none' };
      }
      if (decision.kind === 'hold') continue;
      if (!removeHeld(entry)) continue;
      log({ status: truncatedStatus(decision.kind), ...meta(entry.call) });
      dispatch(entry.call, decision, true);
    }
  }

  function redecide(call: PendingCall): void {
    try {
      dispatch(call, state.decide(call.request), true);
    } catch {
      log({ status: 'decide-error', ...meta(call) });
      send(call, { action: 'none' });
    }
  }

  /** Releases every held call of a target, oldest first, re-deciding each (a queued message goes to the first). */
  function releaseTarget(target: AgentTarget): number {
    return releaseKey(targetKey(target));
  }

  function releaseKey(key: string): number {
    const set = held.get(key);
    if (set === undefined) return 0;
    let released = 0;
    for (const entry of [...set]) {
      if (!removeHeld(entry)) continue;
      released += 1;
      redecide(entry.call);
    }
    return released;
  }

  /**
   * Session over or stopped as a whole: drops the pause timers and releases (re-deciding) the held calls of every
   * target of the session, truncated ones included.
   */
  function releaseSession(sessionId: string): void {
    for (const armed of [...pauseTimers.values()]) {
      if (armed.target.sessionId === sessionId) clearPauseTimer(armed.target);
    }
    const keys = new Set<string>();
    for (const set of held.values()) {
      for (const entry of set) {
        if (entry.sessionId === sessionId) keys.add(entry.key);
      }
    }
    for (const key of keys) releaseKey(key);
  }

  function clearPauseTimer(target: AgentTarget): void {
    const key = targetKey(target);
    const armed = pauseTimers.get(key);
    if (armed === undefined) return;
    clearTimeout(armed.timer);
    pauseTimers.delete(key);
  }

  function armPauseTimer(target: AgentTarget, endsAt: number): void {
    clearPauseTimer(target);
    const key = targetKey(target);
    const timer = setTimeout(
      () => {
        onPauseTimer(key);
      },
      Math.max(0, endsAt - now()),
    );
    unref(timer);
    pauseTimers.set(key, { timer, target, endsAt });
  }

  function onPauseTimer(key: string): void {
    if (closing) return;
    const armed = pauseTimers.get(key);
    const expired = state.expirePauses();
    const sessions = new Set<string>();
    for (const target of expired) {
      clearPauseTimer(target);
      const heldReleased = releaseTarget(target);
      sessions.add(target.sessionId);
      log({ status: 'pause-expired', session_id: target.sessionId, agent_id: target.agentId });
      emit({ type: 'pause_auto_released', target, at: iso(now()), heldReleased });
    }
    for (const sessionId of sessions) reconsiderTruncated(sessionId);
    if (armed !== undefined && pauseTimers.get(key) === armed) {
      // Fired a hair before the clock reached endsAt: try again shortly. Otherwise the pause is already gone.
      if (state.isPaused(armed.target))
        armPauseTimer(armed.target, Math.max(armed.endsAt, now() + 1));
      else pauseTimers.delete(key);
    }
    if (expired.length > 0) changed();
  }

  // ------------------------------------------------------------------ the pipe
  function onCall(call: PendingCall): void {
    try {
      if (closing) {
        send(call, { action: 'none' });
        return;
      }
      const decision = state.decide(call.request);
      if (call.request.truncated) {
        // Contract v0.3 §5 / SEC-007: the domain never hands a message to a truncated request; should it ever, the
        // message goes back to its queue and the call gets none (a message must never reach an unidentified call).
        if (decision.kind === 'message') {
          state.requeue(decision.messageId);
          log({ status: truncatedStatus('none'), ...meta(call) });
          send(call, { action: 'none' });
          return;
        }
        log({ status: truncatedStatus(decision.kind), ...meta(call) });
      }
      dispatch(call, decision, false);
    } catch {
      log({ status: 'decide-error', ...meta(call) });
      send(call, { action: 'none' });
    }
  }

  const server: PipeServer = await deps.startPipeServer({
    ...(opts.pipeServerOptions ?? {}),
    pipeName: opts.pipeName,
    key: opts.key,
    onCall,
    ...(logSink === undefined ? {} : { log: logSink }),
  });

  let aclApplied = false;
  if (opts.restrictAcl ?? true) {
    try {
      const sid = opts.userSid ?? (await deps.getCurrentUserSid());
      const result = await deps.restrictPipeToUser(opts.pipeName, sid);
      aclApplied = result.applied;
      log({
        status: result.applied ? 'acl-applied' : 'acl-not-applied',
        ...(result.code === undefined ? {} : { code: result.code }),
      });
    } catch (error) {
      log({ status: 'acl-not-applied', code: errorCode(error) });
    }
  }

  let closePromise: Promise<void> | undefined;

  function assertOpen(): void {
    if (closing) throw new ControlServiceError('closed');
  }

  const service: ControlService = {
    async enqueueMessage(target, text) {
      assertOpen();
      const result = state.enqueueMessage(target, text);
      if (result.ok) {
        changed();
        await persistOrThrow();
      }
      return result;
    },
    pause(target, durationMs) {
      assertOpen();
      const result = state.pause(target, durationMs);
      if (result.ok) {
        armPauseTimer(target, result.value.endsAt);
        log({ status: 'paused', session_id: target.sessionId, agent_id: target.agentId });
        changed();
      }
      return Promise.resolve(result);
    },
    resume(target) {
      assertOpen();
      const { wasPaused } = state.resume(target);
      clearPauseTimer(target);
      const released = releaseTarget(target);
      reconsiderTruncated(target.sessionId);
      log({ status: 'resumed', session_id: target.sessionId, agent_id: target.agentId });
      changed();
      return Promise.resolve({ wasPaused, released });
    },
    async stop(target) {
      assertOpen();
      const result = state.stop(target);
      clearPauseTimer(target);
      releaseTarget(target); // stopped → each held call gets deny
      reconsiderTruncated(target.sessionId); // any target of the session stopped → held truncated calls get deny
      log({ status: 'stopped', session_id: target.sessionId, agent_id: target.agentId });
      changed();
      await persistOrThrow();
      return result;
    },
    async stopSession(sessionId) {
      assertOpen();
      const result = state.stopSession(sessionId);
      releaseSession(sessionId); // session stopped → every held call of it (any agent, truncated too) gets deny
      log({ status: 'session-stopped', session_id: sessionId });
      changed();
      await persistOrThrow();
      return result;
    },
    async resumeSession(sessionId) {
      assertOpen();
      const result = state.resumeSession(sessionId);
      if (result.wasStopped) {
        log({ status: 'session-resumed', session_id: sessionId });
        changed();
        await persistOrThrow();
      }
      return result;
    },
    async targetEnded(target) {
      assertOpen();
      let result: TargetEndedResult;
      if (target.agentId === null) {
        // The main agent ended = the session ended: subagents (stops, pauses, queues) go with it.
        result = state.sessionEnded(target.sessionId);
        releaseSession(target.sessionId);
      } else {
        result = state.targetEnded(target);
        clearPauseTimer(target);
        releaseTarget(target);
        reconsiderTruncated(target.sessionId);
      }
      changed();
      await persistOrThrow();
      return result;
    },
    snapshot() {
      return state.snapshot();
    },
    get status() {
      return { pipeName: server.pipeName, aclApplied, maxPauseMs };
    },
    get heldCount() {
      return heldTotal;
    },
    close() {
      if (closePromise !== undefined) return closePromise;
      closing = true;
      for (const { timer } of pauseTimers.values()) clearTimeout(timer);
      pauseTimers.clear();
      for (const set of [...held.values()]) {
        for (const entry of [...set]) {
          if (removeHeld(entry)) send(entry.call, { action: 'none' });
        }
      }
      closePromise = (async () => {
        await server.close();
        await persist().catch(() => {
          // logged
        });
      })();
      return closePromise;
    },
  };
  return service;
}
