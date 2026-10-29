// Pure core of the control channel (O2-BE-03b.2): mailbox, pause and stop per exact target (SR-034..SR-039), plus the
// stop of a whole session (L-20) and the most restrictive decision for a `truncated` request (contract v0.3 §5).
// No I/O, no timers, no Date.now(): the clock and the id generator are injected. Persistence is a separate concern
// (`toPersisted()` / `initial`); the file store lives in ../store.
import { createHash } from 'node:crypto';
import {
  TOOL_USE_ID_PATTERN,
  type MessageFailureReasonSchema,
  type MessageStatusSchema,
} from '@escritorio/contracts';
import type { z } from 'zod';
import {
  MAX_CONTEXT_UNITS,
  MAX_PAUSE_MS,
  MAX_QUEUED_PER_TARGET,
  MAX_QUEUED_TOTAL,
  MAX_USER_TEXT_UNITS,
  targetKey,
  type AgentTarget,
  type ControlRequest,
} from '../shared/ports.ts';
import { formatMessageBlock, sanitizeUserText, utf16Length } from './message-block.ts';
import {
  PERSISTED_SCHEMA_VERSION,
  type PersistedControlState,
  type PersistedMessage,
} from './persisted-state.ts';

/**
 * Statuses the control server itself sets (contract v1.2 `MessageStatusSchema`); `sent`, `unconfirmed` and `cancelled`
 * are set by other layers (SDK path, ingestor, IPC).
 */
export type MessageStatus = Extract<
  z.infer<typeof MessageStatusSchema>,
  'queued' | 'delivered' | 'failed'
>;
/** Contract v1.2 `MessageFailureReasonSchema`. */
export type MessageFailure = z.infer<typeof MessageFailureReasonSchema>;

export interface MessageView {
  readonly id: string;
  readonly target: AgentTarget;
  readonly status: MessageStatus;
  readonly createdAt: string;
  readonly deliveredAt: string | null;
  readonly toolUseId: string | null;
  readonly failure: MessageFailure | null;
  /** SHA-256 (hex) of the text as typed. The text itself is never exposed here. */
  readonly contentSha256: string;
}

export interface TargetView {
  readonly target: AgentTarget;
  /** Epoch ms; null when not paused. */
  readonly pausedUntil: number | null;
  /**
   * ISO UTC; null when not stopped. The main agent of a stopped session shows the session stop here (when it has no
   * stop of its own), so a consumer that only reads targets still sees the session as stopped.
   */
  readonly stoppedAt: string | null;
  readonly queued: number;
}

export interface SessionStopView {
  readonly sessionId: string;
  /** ISO UTC. */
  readonly stoppedAt: string;
}

export interface ControlSnapshot {
  readonly targets: readonly TargetView[];
  readonly messages: readonly MessageView[];
  /** Sessions stopped as a whole (every `agent_id` denied), sorted by id. */
  readonly stoppedSessions: readonly SessionStopView[];
}

export type Decision =
  | { readonly kind: 'none' }
  | { readonly kind: 'deny' }
  | { readonly kind: 'message'; readonly messageId: string; readonly text: string }
  | { readonly kind: 'hold'; readonly pauseEndsAt: number };

export type Result<T, E extends string> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export type EnqueueError =
  'text_empty' | 'text_too_long' | 'target_stopped' | 'queue_full' | 'block_too_large';

export interface ControlStateOptions {
  /** Epoch ms. */
  readonly now: () => number;
  /** UUIDv7 (`createUuidV7Generator` of @escritorio/contracts). */
  readonly newId: () => string;
  readonly initial?: PersistedControlState;
  /** Default and ceiling of a pause. Default MAX_PAUSE_MS; a larger value throws RangeError (SR-037). */
  readonly maxPauseMs?: number;
  /** Terminal messages (delivered/failed) kept in the snapshot and in the file; the oldest leave first. Default 500. */
  readonly historyLimit?: number;
  /** Cap of a whole block in UTF-16 units. Default MAX_CONTEXT_UNITS; a larger value throws RangeError. */
  readonly maxContextUnits?: number;
  /** Queued messages per exact target. Default and ceiling MAX_QUEUED_PER_TARGET (smaller only in tests). */
  readonly maxQueuedPerTarget?: number;
  /** Queued messages in total. Default and ceiling MAX_QUEUED_TOTAL (smaller only in tests). */
  readonly maxQueuedTotal?: number;
}

export const DEFAULT_HISTORY_LIMIT = 500;
/** Most terminal messages we keep: with the queued ones they must fit the persisted schema (10 000 messages). */
export const MAX_HISTORY_LIMIT = 5_000;
/** Delivered blocks kept in memory (never on disk) so `requeue` can undo a delivery whose connection dropped. */
const RETAINED_DELIVERED_MAX = 256;

interface MessageRecord {
  readonly id: string;
  readonly target: AgentTarget;
  readonly seq: number;
  readonly createdAt: string;
  readonly contentSha256: string;
  status: MessageStatus;
  deliveredAt: string | null;
  toolUseId: string | null;
  failure: MessageFailure | null;
  /** Formatted block, only while 'queued'. */
  block: string | null;
}

interface StopRecord {
  readonly target: AgentTarget;
  readonly stoppedAt: string;
}

interface PauseRecord {
  readonly target: AgentTarget;
  readonly endsAt: number;
}

function ok<T>(value: T): { readonly ok: true; readonly value: T } {
  return { ok: true, value };
}

function fail<E extends string>(error: E): { readonly ok: false; readonly error: E } {
  return { ok: false, error };
}

function copyTarget(target: AgentTarget): AgentTarget {
  return { sessionId: target.sessionId, agentId: target.agentId };
}

function checkedOption(
  name: string,
  value: number | undefined,
  fallback: number,
  max: number,
  min = 1,
): number {
  const v = value ?? fallback;
  if (!Number.isInteger(v) || v < min || v > max)
    throw new RangeError(`ControlState: ${name} out of range`);
  return v;
}

export class ControlState {
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #maxPauseMs: number;
  readonly #historyLimit: number;
  readonly #maxContextUnits: number;
  readonly #maxQueuedPerTarget: number;
  readonly #maxQueuedTotal: number;

  readonly #stops = new Map<string, StopRecord>();
  /** Stops of a whole session, by session id. */
  readonly #sessionStops = new Map<string, string>();
  readonly #pauses = new Map<string, PauseRecord>();
  /** Index: number of exact-target stops per session (O(1) "is any target of the session stopped?"). */
  readonly #stopsPerSession = new Map<string, number>();
  /** Index: target keys with a pause record, per session (a truncated request looks only at its own session). */
  readonly #pausesPerSession = new Map<string, Set<string>>();
  /** Every message in creation order (Map keeps insertion order; terminal ones leave when the history overflows). */
  readonly #messages = new Map<string, MessageRecord>();
  /** Queued messages per target, ordered by `seq` (FIFO). */
  readonly #queues = new Map<string, MessageRecord[]>();
  /** Blocks of delivered messages, by message id, oldest first. In memory only. */
  readonly #retained = new Map<string, string>();
  #seq = 0;
  #revision = 0;

  constructor(opts: ControlStateOptions) {
    this.#now = opts.now;
    this.#newId = opts.newId;
    this.#maxPauseMs = checkedOption('maxPauseMs', opts.maxPauseMs, MAX_PAUSE_MS, MAX_PAUSE_MS);
    this.#historyLimit = checkedOption(
      'historyLimit',
      opts.historyLimit,
      DEFAULT_HISTORY_LIMIT,
      MAX_HISTORY_LIMIT,
      0,
    );
    this.#maxContextUnits = checkedOption(
      'maxContextUnits',
      opts.maxContextUnits,
      MAX_CONTEXT_UNITS,
      MAX_CONTEXT_UNITS,
    );
    this.#maxQueuedPerTarget = checkedOption(
      'maxQueuedPerTarget',
      opts.maxQueuedPerTarget,
      MAX_QUEUED_PER_TARGET,
      MAX_QUEUED_PER_TARGET,
    );
    this.#maxQueuedTotal = checkedOption(
      'maxQueuedTotal',
      opts.maxQueuedTotal,
      MAX_QUEUED_TOTAL,
      MAX_QUEUED_TOTAL,
    );
    if (opts.initial) this.#load(opts.initial);
  }

  /** Increments on every persistable change (the service saves when it moves). */
  get revision(): number {
    return this.#revision;
  }

  // ---------------------------------------------------------------- commands

  enqueueMessage(
    target: AgentTarget,
    userText: string,
  ): Result<{ messageId: string; contentSha256: string }, EnqueueError> {
    if (userText.trim() === '') return fail('text_empty');
    // The limit is on what the user typed, before sanitising (SR-036).
    if (utf16Length(userText) > MAX_USER_TEXT_UNITS) return fail('text_too_long');
    // Text made only of invisible/control characters is empty for the agent too.
    if (sanitizeUserText(userText).trim() === '') return fail('text_empty');
    const key = targetKey(target);
    if (this.#stopped(key, target.sessionId)) return fail('target_stopped');
    // Refused, never dropped: a file edited by hand above the caps keeps its queue, only new messages wait.
    if ((this.#queues.get(key)?.length ?? 0) >= this.#maxQueuedPerTarget) return fail('queue_full');
    if (this.#queuedTotal() >= this.#maxQueuedTotal) return fail('queue_full');

    const id = this.#newId();
    const block = formatMessageBlock(id, userText);
    // Never truncate (SR-036): a block above the cap is refused.
    if (utf16Length(block) > this.#maxContextUnits) return fail('block_too_large');

    const record: MessageRecord = {
      id,
      target: copyTarget(target),
      seq: this.#seq++,
      createdAt: this.#iso(),
      contentSha256: createHash('sha256').update(userText, 'utf8').digest('hex'),
      status: 'queued',
      deliveredAt: null,
      toolUseId: null,
      failure: null,
      block,
    };
    this.#messages.set(id, record);
    this.#queueFor(key).push(record);
    this.#revision++;
    return ok({ messageId: id, contentSha256: record.contentSha256 });
  }

  pause(
    target: AgentTarget,
    durationMs?: number,
  ): Result<{ endsAt: number }, 'target_stopped' | 'duration_invalid'> {
    const key = targetKey(target);
    if (this.#stopped(key, target.sessionId)) return fail('target_stopped');
    const duration = durationMs ?? this.#maxPauseMs;
    if (!Number.isInteger(duration) || duration < 1 || duration > this.#maxPauseMs)
      return fail('duration_invalid');
    const endsAt = this.#now() + duration;
    // A new pause on a paused target restarts the window (the Map keeps the first insertion position).
    this.#setPause(key, { target: copyTarget(target), endsAt });
    return ok({ endsAt });
  }

  resume(target: AgentTarget): { wasPaused: boolean } {
    const key = targetKey(target);
    const pause = this.#pauses.get(key);
    this.#deletePause(key);
    return { wasPaused: pause !== undefined && pause.endsAt > this.#now() };
  }

  /**
   * Stops one exact target. `alreadyStopped` is also true when its session is stopped as a whole (the target was
   * already denied); the target still gets its own stop record, so it stays stopped if only the session stop goes.
   */
  stop(target: AgentTarget): { alreadyStopped: boolean; cancelledMessageIds: readonly string[] } {
    const key = targetKey(target);
    if (this.#stops.has(key)) return { alreadyStopped: true, cancelledMessageIds: [] };
    const sessionWasStopped = this.#sessionStops.has(target.sessionId);
    this.#setStop(key, { target: copyTarget(target), stoppedAt: this.#iso() });
    // A stop supersedes a pause; held calls are decided again by the caller and get 'deny'.
    this.#deletePause(key);
    const cancelled = this.#failQueue(key, 'cancelled');
    this.#revision++;
    return { alreadyStopped: sessionWasStopped, cancelledMessageIds: cancelled };
  }

  /**
   * "Stop the session" (L-20) as ONE operation: every call of `sessionId` is denied from now on, whatever its
   * `agent_id` (also agents that appear later), until `sessionEnded`. Clears the pauses of the session and cancels every
   * queued message of it ('cancelled', returned in creation order).
   */
  stopSession(sessionId: string): {
    alreadyStopped: boolean;
    cancelledMessageIds: readonly string[];
  } {
    if (this.#sessionStops.has(sessionId)) return { alreadyStopped: true, cancelledMessageIds: [] };
    this.#sessionStops.set(sessionId, this.#iso());
    for (const key of [...(this.#pausesPerSession.get(sessionId) ?? [])]) this.#deletePause(key);
    const cancelled: string[] = [];
    for (const key of this.#queueKeysOf(sessionId))
      cancelled.push(...this.#failQueue(key, 'cancelled'));
    this.#sortBySeq(cancelled);
    this.#revision++;
    return { alreadyStopped: false, cancelledMessageIds: cancelled };
  }

  /**
   * R29: lifts the stop of the whole session (the "Retomar" of the app, or a new prompt of the user in that session).
   * Targets stopped on their own (`stop`) stay stopped. `wasStopped` is false when the session had no such stop.
   */
  resumeSession(sessionId: string): { wasStopped: boolean } {
    if (!this.#sessionStops.delete(sessionId)) return { wasStopped: false };
    this.#revision++;
    return { wasStopped: true };
  }

  /** R29: when the whole session was stopped (ISO UTC), or null. */
  sessionStoppedAt(sessionId: string): string | null {
    return this.#sessionStops.get(sessionId) ?? null;
  }

  /**
   * SubagentStop/SessionEnd of exactly this target: clears its stop and pause and fails what is still queued with
   * 'agent_ended' ('session_ended' when `agentId === null`). Does not touch other targets nor a stop of the whole
   * session; to end a whole session (main agent and every subagent) use `sessionEnded`.
   */
  targetEnded(target: AgentTarget): { failedMessageIds: readonly string[] } {
    const reason: MessageFailure = target.agentId === null ? 'session_ended' : 'agent_ended';
    return { failedMessageIds: this.#endTarget(targetKey(target), reason) };
  }

  /**
   * Extra (not in the contract of the lead): the session is over, so the main agent and every subagent of
   * `sessionId` end with 'session_ended', and the stop of the session goes too. Without it, subagents of a killed
   * session would keep stop records and queued messages forever. Returns the failed messages in creation order.
   */
  sessionEnded(sessionId: string): { failedMessageIds: readonly string[] } {
    const keys = new Set<string>();
    for (const [key, record] of this.#stops)
      if (record.target.sessionId === sessionId) keys.add(key);
    for (const key of this.#pausesPerSession.get(sessionId) ?? []) keys.add(key);
    for (const key of this.#queueKeysOf(sessionId)) keys.add(key);
    for (const id of this.#retained.keys()) {
      const record = this.#messages.get(id);
      if (record?.target.sessionId === sessionId) keys.add(targetKey(record.target));
    }
    if (this.#sessionStops.delete(sessionId)) this.#revision++;
    const failed: string[] = [];
    for (const key of keys) failed.push(...this.#endTarget(key, 'session_ended'));
    this.#sortBySeq(failed);
    return { failedMessageIds: failed };
  }

  /**
   * Decides one call. Order: stopped (the target or its whole session) -> deny; paused (pauseEndsAt > now) -> hold;
   * queued message (FIFO) -> message, already marked 'delivered' so two parallel calls never get the same one;
   * otherwise none. A `truncated` request is decided by `#decideTruncated` (never a message).
   */
  decide(request: ControlRequest): Decision {
    if (request.truncated) return this.#decideTruncated(request.session_id);
    const target: AgentTarget = { sessionId: request.session_id, agentId: request.agent_id };
    const key = targetKey(target);
    if (this.#stopped(key, target.sessionId)) return { kind: 'deny' };

    const pause = this.#pauses.get(key);
    if (pause && pause.endsAt > this.#now()) return { kind: 'hold', pauseEndsAt: pause.endsAt };

    const queue = this.#queues.get(key);
    while (queue && queue.length > 0) {
      const record = queue.shift();
      const block = record?.block;
      if (!record || block == null) continue; // cannot happen: queued records always carry their block
      // Defence in depth: a block above the cap (state file edited by hand) is never sent, never truncated.
      if (utf16Length(block) > this.#maxContextUnits) {
        this.#fail(record, 'block_too_large');
        continue;
      }
      record.status = 'delivered';
      record.deliveredAt = this.#iso();
      // Only an id the file schema accepts is kept: a stray value must never make state.json unloadable.
      record.toolUseId =
        request.tool_use_id !== null && TOOL_USE_ID_PATTERN.test(request.tool_use_id)
          ? request.tool_use_id
          : null;
      record.block = null;
      this.#retain(record.id, block);
      if (queue.length === 0) this.#queues.delete(key);
      this.#revision++;
      this.#trimHistory();
      return { kind: 'message', messageId: record.id, text: block };
    }
    if (queue) this.#queues.delete(key);
    return { kind: 'none' };
  }

  /**
   * The response carrying the message never reached the client (connection closed): the message goes back to the
   * head of its target's queue as 'queued' (by creation order, so a second requeue never reorders). Returns false when
   * there is nothing to undo: unknown id, not 'delivered', or the block is gone (restart, target ended, too old).
   * If the target (or its session) was stopped in the meantime the message is cancelled instead (it never reached the
   * agent). A requeue may leave the queue one above its cap: it undoes a delivery, it is not a new message.
   */
  requeue(messageId: string): boolean {
    const record = this.#messages.get(messageId);
    if (record?.status !== 'delivered') return false;
    const block = this.#retained.get(messageId);
    if (block === undefined) return false;
    this.#retained.delete(messageId);
    const key = targetKey(record.target);
    if (this.#stopped(key, record.target.sessionId)) {
      this.#fail(record, 'cancelled');
      return false;
    }
    record.status = 'queued';
    record.deliveredAt = null;
    record.toolUseId = null;
    record.block = block;
    const queue = this.#queueFor(key);
    let at = 0;
    while (at < queue.length && (queue[at]?.seq ?? Infinity) < record.seq) at++;
    queue.splice(at, 0, record);
    this.#revision++;
    return true;
  }

  /**
   * Extra: the delivery was confirmed (or abandoned), so the in-memory copy of the block is no longer needed and
   * `requeue` can no longer undo it. Optional; the retained blocks are bounded anyway.
   */
  releaseDelivered(messageId: string): void {
    this.#retained.delete(messageId);
  }

  /** Removes pauses with `endsAt <= now` and returns their targets (the caller warns "released automatically"). */
  expirePauses(): readonly AgentTarget[] {
    const now = this.#now();
    const expired: AgentTarget[] = [];
    for (const [key, pause] of [...this.#pauses]) {
      if (pause.endsAt <= now) {
        this.#deletePause(key);
        expired.push(copyTarget(pause.target));
      }
    }
    return expired;
  }

  // ----------------------------------------------------------------- queries

  isPaused(target: AgentTarget): boolean {
    const pause = this.#pauses.get(targetKey(target));
    return pause !== undefined && pause.endsAt > this.#now();
  }

  /** True when the exact target is stopped or its whole session is. */
  isStopped(target: AgentTarget): boolean {
    return this.#stopped(targetKey(target), target.sessionId);
  }

  isSessionStopped(sessionId: string): boolean {
    return this.#sessionStops.has(sessionId);
  }

  snapshot(): ControlSnapshot {
    const now = this.#now();
    const views = new Map<
      string,
      { target: AgentTarget; pausedUntil: number | null; stoppedAt: string | null; queued: number }
    >();
    const view = (key: string, target: AgentTarget) => {
      let v = views.get(key);
      if (!v) {
        v = { target: copyTarget(target), pausedUntil: null, stoppedAt: null, queued: 0 };
        views.set(key, v);
      }
      return v;
    };
    for (const [key, stop] of this.#stops) view(key, stop.target).stoppedAt = stop.stoppedAt;
    for (const [sessionId, stoppedAt] of this.#sessionStops) {
      const main: AgentTarget = { sessionId, agentId: null };
      const v = view(targetKey(main), main);
      v.stoppedAt ??= stoppedAt;
    }
    for (const [key, pause] of this.#pauses)
      if (pause.endsAt > now) view(key, pause.target).pausedUntil = pause.endsAt;
    for (const [key, queue] of this.#queues) {
      const first = queue[0];
      if (first) view(key, first.target).queued = queue.length;
    }
    const targets = [...views.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, v]): TargetView => v);
    const messages = [...this.#messages.values()].map((m): MessageView => ({
      id: m.id,
      target: copyTarget(m.target),
      status: m.status,
      createdAt: m.createdAt,
      deliveredAt: m.deliveredAt,
      toolUseId: m.toolUseId,
      failure: m.failure,
      contentSha256: m.contentSha256,
    }));
    const stoppedSessions = [...this.#sessionStops.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([sessionId, stoppedAt]): SessionStopView => ({ sessionId, stoppedAt }));
    return { targets, messages, stoppedSessions };
  }

  /**
   * What goes to the file: stops (per target and per session) and messages ('queued' with their block, terminal ones
   * without text). No pauses.
   */
  toPersisted(): PersistedControlState {
    const stops = [...this.#stops.values()].map((s) => ({
      sessionId: s.target.sessionId,
      agentId: s.target.agentId,
      stoppedAt: s.stoppedAt,
    }));
    const sessionStops = [...this.#sessionStops.entries()].map(([sessionId, stoppedAt]) => ({
      sessionId,
      stoppedAt,
    }));
    const messages: PersistedMessage[] = [];
    for (const m of this.#messages.values()) {
      const base = {
        id: m.id,
        sessionId: m.target.sessionId,
        agentId: m.target.agentId,
        createdAt: m.createdAt,
        contentSha256: m.contentSha256,
      };
      if (m.status === 'queued') {
        messages.push({
          ...base,
          status: 'queued',
          deliveredAt: null,
          toolUseId: null,
          failure: null,
          block: m.block ?? '',
        });
      } else if (m.status === 'delivered') {
        messages.push({
          ...base,
          status: 'delivered',
          deliveredAt: m.deliveredAt ?? m.createdAt,
          toolUseId: m.toolUseId,
          failure: null,
        });
      } else {
        messages.push({
          ...base,
          status: 'failed',
          deliveredAt: null,
          toolUseId: null,
          failure: m.failure ?? 'cancelled',
        });
      }
    }
    return { schema_version: PERSISTED_SCHEMA_VERSION, stops, sessionStops, messages };
  }

  // ----------------------------------------------------------------- private

  #iso(): string {
    return new Date(this.#now()).toISOString();
  }

  #stopped(key: string, sessionId: string): boolean {
    return this.#stops.has(key) || this.#sessionStops.has(sessionId);
  }

  /**
   * A `truncated: true` request (stdin above 1 MiB, contract v0.3 §5, SEC-007) does not identify its agent nor its call
   * safely, so it gets the most restrictive state of its session: the session or ANY target of it stopped -> deny;
   * otherwise ANY target of it paused -> hold (released like the others); otherwise none. Never a message (nothing is
   * taken from any queue). Cost: O(paused targets of the session).
   */
  #decideTruncated(sessionId: string): Decision {
    if (this.#sessionStops.has(sessionId) || (this.#stopsPerSession.get(sessionId) ?? 0) > 0) {
      return { kind: 'deny' };
    }
    const now = this.#now();
    let latest: number | null = null;
    for (const key of this.#pausesPerSession.get(sessionId) ?? []) {
      const endsAt = this.#pauses.get(key)?.endsAt;
      if (endsAt !== undefined && endsAt > now && (latest === null || endsAt > latest))
        latest = endsAt;
    }
    return latest === null ? { kind: 'none' } : { kind: 'hold', pauseEndsAt: latest };
  }

  #setStop(key: string, record: StopRecord): void {
    if (!this.#stops.has(key)) {
      const sessionId = record.target.sessionId;
      this.#stopsPerSession.set(sessionId, (this.#stopsPerSession.get(sessionId) ?? 0) + 1);
    }
    this.#stops.set(key, record);
  }

  #deleteStop(key: string): boolean {
    const record = this.#stops.get(key);
    if (record === undefined) return false;
    this.#stops.delete(key);
    const sessionId = record.target.sessionId;
    const count = (this.#stopsPerSession.get(sessionId) ?? 1) - 1;
    if (count <= 0) this.#stopsPerSession.delete(sessionId);
    else this.#stopsPerSession.set(sessionId, count);
    return true;
  }

  #setPause(key: string, record: PauseRecord): void {
    this.#pauses.set(key, record);
    const sessionId = record.target.sessionId;
    let keys = this.#pausesPerSession.get(sessionId);
    if (keys === undefined) {
      keys = new Set();
      this.#pausesPerSession.set(sessionId, keys);
    }
    keys.add(key);
  }

  #deletePause(key: string): void {
    const record = this.#pauses.get(key);
    if (record === undefined) return;
    this.#pauses.delete(key);
    const keys = this.#pausesPerSession.get(record.target.sessionId);
    keys?.delete(key);
    if (keys?.size === 0) this.#pausesPerSession.delete(record.target.sessionId);
  }

  #queuedTotal(): number {
    let total = 0;
    for (const queue of this.#queues.values()) total += queue.length;
    return total;
  }

  /** Keys of the non-empty queues of a session. */
  #queueKeysOf(sessionId: string): string[] {
    const keys: string[] = [];
    for (const [key, queue] of this.#queues)
      if (queue[0]?.target.sessionId === sessionId) keys.push(key);
    return keys;
  }

  #sortBySeq(ids: string[]): void {
    ids.sort((a, b) => (this.#messages.get(a)?.seq ?? 0) - (this.#messages.get(b)?.seq ?? 0));
  }

  #queueFor(key: string): MessageRecord[] {
    let queue = this.#queues.get(key);
    if (!queue) {
      queue = [];
      this.#queues.set(key, queue);
    }
    return queue;
  }

  #retain(id: string, block: string): void {
    this.#retained.set(id, block);
    while (this.#retained.size > RETAINED_DELIVERED_MAX) {
      const oldest = this.#retained.keys().next();
      if (oldest.done) break;
      this.#retained.delete(oldest.value);
    }
  }

  /** Terminal failure of a message that is not in any queue anymore. Does not bump the revision (callers do). */
  #fail(record: MessageRecord, reason: MessageFailure): void {
    record.status = 'failed';
    record.failure = reason;
    record.deliveredAt = null;
    record.toolUseId = null;
    record.block = null;
    this.#retained.delete(record.id);
    this.#revision++;
    this.#trimHistory();
  }

  /** Fails every queued message of the target; returns the ids in FIFO order. */
  #failQueue(key: string, reason: MessageFailure): string[] {
    const queue = this.#queues.get(key);
    this.#queues.delete(key);
    const ids: string[] = [];
    for (const record of queue ?? []) {
      this.#fail(record, reason);
      ids.push(record.id);
    }
    return ids;
  }

  #endTarget(key: string, reason: MessageFailure): string[] {
    let changed = false;
    if (this.#deleteStop(key)) changed = true;
    this.#deletePause(key);
    const failed = this.#failQueue(key, reason);
    // A delivery of an ended target can no longer be undone.
    for (const id of [...this.#retained.keys()]) {
      const record = this.#messages.get(id);
      if (record && targetKey(record.target) === key) this.#retained.delete(id);
    }
    if (changed) this.#revision++;
    return failed;
  }

  /** Drops the oldest terminal messages above `historyLimit` (queued ones are never dropped). */
  #trimHistory(): void {
    let terminal = 0;
    for (const m of this.#messages.values()) if (m.status !== 'queued') terminal++;
    if (terminal <= this.#historyLimit) return;
    let excess = terminal - this.#historyLimit;
    for (const [id, m] of this.#messages) {
      if (excess === 0) break;
      if (m.status === 'queued') continue;
      this.#messages.delete(id);
      this.#retained.delete(id);
      excess--;
    }
  }

  #load(initial: PersistedControlState): void {
    for (const stop of initial.stops) {
      const target = { sessionId: stop.sessionId, agentId: stop.agentId };
      this.#setStop(targetKey(target), { target, stoppedAt: stop.stoppedAt });
    }
    for (const stop of initial.sessionStops) this.#sessionStops.set(stop.sessionId, stop.stoppedAt);
    let repaired = false;
    for (const m of initial.messages) {
      if (this.#messages.has(m.id)) continue;
      const target = { sessionId: m.sessionId, agentId: m.agentId };
      const record: MessageRecord = {
        id: m.id,
        target,
        seq: this.#seq++,
        createdAt: m.createdAt,
        contentSha256: m.contentSha256,
        status: m.status,
        deliveredAt: m.deliveredAt,
        toolUseId: m.toolUseId,
        failure: m.failure,
        block: m.status === 'queued' ? m.block : null,
      };
      this.#messages.set(m.id, record);
      if (m.status !== 'queued') continue;
      const key = targetKey(target);
      if (this.#stopped(key, target.sessionId)) {
        // Invariant: a stopped target (or session) has no queued messages. Repair what a hand-edited file may break.
        record.status = 'failed';
        record.failure = 'cancelled';
        record.block = null;
        repaired = true;
      } else {
        // Above MAX_QUEUED_* (file edited by hand) everything is kept; `enqueueMessage` refuses new ones.
        this.#queueFor(key).push(record);
      }
    }
    const before = this.#messages.size;
    this.#trimHistory();
    if (repaired || this.#messages.size !== before) this.#revision++;
  }
}
