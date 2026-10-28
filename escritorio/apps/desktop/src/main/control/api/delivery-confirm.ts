// Delivery confirmation of the control channel (RF-15, SR-034, PI-06; finding QA-101). The control server reports a
// message as `delivered` when it answered a PreToolUse call of the hook with it, and records that call's
// `tool_use_id`. The token of the hook is readable by the agent itself (REC-14, RR-09), so a forged call could
// "receive" a message that never reached the model. The proof that the call was real is independent of the control
// channel: Claude Code's own record of that tool call — the `observe` hook line in the spool, the transcript, or (for a
// hosted session, whose user hooks also run) the SDK stream. If none of them shows the `tool_use_id` in the session
// within 60 s, the message becomes `unconfirmed` (the panel offers "Mandar de novo").
//
//   control.onEvent  user_action message/delivered {session_id, tool_use_id, payload.message_id}  -> arm the deadline
//   ingest.onIngested  event {session_id, tool_use_id, source: hook | transcript | sdk}             -> confirm, disarm
//   deadline (60 s)                                                                               -> markUnconfirmed
//
// Decisions:
// - Accepted sources: `hook`, `transcript`, `sdk`. NEVER `app`: that is our own trail, which carries the very
//   `delivered` record with the same `tool_use_id` (it would confirm itself). `transcript` and `sdk` are needed
//   because the ingestor deduplicates across sources by `tool|<session>|<tool_use_id>|<phase>` and only broadcasts the
//   FIRST copy: when the transcript (or the SDK stream of a hosted session) is ingested before the spool line, the
//   hook's copy never reaches `onIngested`. All three are written by Claude Code / the Agent SDK, not by the caller of
//   the control pipe; forging one of them means writing our data files, the same residual as forging the spool
//   (RR-09).
// - Matching is by the pair (session_id, tool_use_id), the contract's "spool da sessão" (ipc.md, threat model
//   SR-034): an id seen in another session never confirms (PI-06). `agent_id` is not compared: the SDK stream does
//   not carry it for subagent tool calls, and a tool_use_id is unique to one call of one agent.
// - A `delivered` without `tool_use_id` cannot be confirmed (SR-034 requires the id): it becomes `unconfirmed` at
//   once, on a 0 ms timer, so the `unconfirmed` records always follow the `delivered` ones in every listener of the
//   control API. The server never delivers on a `truncated` request (controle-pipe.md), so this only happens when
//   the hook payload had no valid id at all.
// - Reverse order: the `observe` hook writes the PreToolUse line to the spool while the control hook is still talking
//   to the pipe, so the spool event may be ingested BEFORE the `delivered` arrives. Every accepted id is remembered for
//   a short while (TTL 2 min, at most 256 per session, at most 128 sessions), and a `delivered` whose id is already
//   there is confirmed on the spot.
// - Bounded memory: at most 1 000 pending deliveries; the oldest is dropped with `warn('delivery_confirm_evicted')`
//   (it keeps `delivered`). A confirmation that arrives after the deadline changes nothing (no way back in the
//   contract).
// - Clock and timers are injected (tests run on a fake clock); a timer that fires early re-arms for the remainder.
import type { Unsubscribe } from '@escritorio/contracts';

import type { IngestService } from '../../ingest/ports.ts';
import type { ControlApi, ControlApiEvent } from './control-api.ts';

export const DELIVERY_CONFIRM_TIMEOUT_MS = 60_000;
export const MAX_PENDING_CONFIRMATIONS = 1_000;
export const RECENT_TOOL_USE_TTL_MS = 120_000;
export const MAX_RECENT_PER_SESSION = 256;
export const MAX_RECENT_SESSIONS = 128;
/** Sources whose event proves that the tool call happened (see the header). */
export const CONFIRMING_SOURCES: ReadonlySet<string> = new Set(['hook', 'transcript', 'sdk']);

export type TimerHandle = unknown;

export interface DeliveryConfirmerOptions {
  /** `markUnconfirmed` is optional in `ControlApi`; without it the confirmer does nothing (and says so). */
  readonly control: Pick<ControlApi, 'onEvent' | 'markUnconfirmed'>;
  readonly ingest: Pick<IngestService, 'onIngested'>;
  readonly now?: () => number;
  readonly setTimer?: (fn: () => void, ms: number) => TimerHandle;
  readonly clearTimer?: (handle: TimerHandle) => void;
  readonly timeoutMs?: number;
  readonly maxPending?: number;
  readonly recentTtlMs?: number;
  readonly maxRecentPerSession?: number;
  readonly maxRecentSessions?: number;
  /** Diagnostic sink: stable codes only, never ids or content. Default `console.warn`. */
  readonly warn?: (code: string) => void;
}

interface Pending {
  readonly key: string | null;
  readonly deadline: number;
  timer: TimerHandle;
}

function keyOf(sessionId: string, toolUseId: string): string {
  // Neither pattern admits NUL, so the pair is unambiguous.
  return `${sessionId}\u0000${toolUseId}`;
}

/** Drops the oldest keys (insertion order) until the map holds at most `max`. */
function trimOldest(map: Map<string, unknown>, max: number): void {
  for (const key of map.keys()) {
    if (map.size <= max) return;
    map.delete(key);
  }
}

function defaultSetTimer(fn: () => void, ms: number): TimerHandle {
  const t = setTimeout(fn, ms);
  (t as { unref?: () => void }).unref?.();
  return t;
}

function defaultClearTimer(handle: TimerHandle): void {
  clearTimeout(handle as ReturnType<typeof setTimeout>);
}

/** Reads what a `message`/`delivered` audit event says about the delivery, or `null` for any other event. */
function deliveryOf(
  e: ControlApiEvent,
): { messageId: string; sessionId: string; toolUseId: string | undefined } | null {
  if (e.type !== 'user_action') return null;
  const ev = e.event;
  if (ev.action !== 'message' || ev.outcome !== 'delivered') return null;
  const messageId = ev.payload.message_id;
  if (typeof messageId !== 'string' || messageId.length === 0) return null;
  return { messageId, sessionId: ev.session_id, toolUseId: ev.tool_use_id };
}

export function attachDeliveryConfirmer(options: DeliveryConfirmerOptions): Unsubscribe {
  const { control, ingest } = options;
  const now = options.now ?? Date.now;
  const setTimer = options.setTimer ?? defaultSetTimer;
  const clearTimer = options.clearTimer ?? defaultClearTimer;
  const timeoutMs = options.timeoutMs ?? DELIVERY_CONFIRM_TIMEOUT_MS;
  const maxPending = options.maxPending ?? MAX_PENDING_CONFIRMATIONS;
  const recentTtlMs = options.recentTtlMs ?? RECENT_TOOL_USE_TTL_MS;
  const maxRecentPerSession = options.maxRecentPerSession ?? MAX_RECENT_PER_SESSION;
  const maxRecentSessions = options.maxRecentSessions ?? MAX_RECENT_SESSIONS;
  const warn =
    options.warn ??
    ((code: string) => {
      console.warn(`[control] ${code}`);
    });

  const unconfirm = control.markUnconfirmed?.bind(control);
  if (unconfirm === undefined) {
    warn('delivery_confirm_unsupported');
    return () => undefined;
  }
  const markUnconfirmed: (messageId: string) => boolean = unconfirm;

  /** messageId -> its deadline. Insertion order = age (the oldest is evicted first). */
  const pending = new Map<string, Pending>();
  /** (session, tool_use_id) -> pending messages waiting for it (normally one). */
  const byKey = new Map<string, Set<string>>();
  /** session -> tool_use_id -> when it was last seen. Both maps in LRU order. */
  const recent = new Map<string, Map<string, number>>();
  let disposed = false;

  // ------------------------------------------------------------------------------------ recent ids

  function pruneExpired(ids: Map<string, number>, at: number): void {
    for (const [id, seenAt] of ids) {
      if (at - seenAt <= recentTtlMs) break; // LRU order: the rest is newer
      ids.delete(id);
    }
  }

  function remember(sessionId: string, toolUseId: string): void {
    const at = now();
    let ids = recent.get(sessionId);
    if (ids === undefined) ids = new Map();
    else recent.delete(sessionId);
    recent.set(sessionId, ids);
    trimOldest(recent, maxRecentSessions);
    ids.delete(toolUseId);
    ids.set(toolUseId, at);
    pruneExpired(ids, at);
    trimOldest(ids, maxRecentPerSession);
  }

  function seenRecently(sessionId: string, toolUseId: string): boolean {
    const seenAt = recent.get(sessionId)?.get(toolUseId);
    return seenAt !== undefined && now() - seenAt <= recentTtlMs;
  }

  // --------------------------------------------------------------------------------------- pending

  function drop(messageId: string): Pending | undefined {
    const entry = pending.get(messageId);
    if (entry === undefined) return undefined;
    pending.delete(messageId);
    clearTimer(entry.timer);
    if (entry.key !== null) {
      const ids = byKey.get(entry.key);
      ids?.delete(messageId);
      if (ids?.size === 0) byKey.delete(entry.key);
    }
    return entry;
  }

  function expire(messageId: string): void {
    if (disposed) return;
    const entry = pending.get(messageId);
    if (entry === undefined) return;
    const remaining = entry.deadline - now();
    if (remaining > 0) {
      // A timer may fire a little early: the deadline is the clock's, not the timer's.
      entry.timer = setTimer(() => {
        expire(messageId);
      }, remaining);
      return;
    }
    drop(messageId);
    try {
      markUnconfirmed(messageId);
    } catch {
      warn('delivery_unconfirm_failed');
    }
  }

  function arm(messageId: string, key: string | null, delayMs: number): void {
    // Iterates the keys while `drop` deletes them (allowed for a Map); stops once there is room for one more.
    for (const oldest of pending.keys()) {
      if (pending.size < maxPending) break;
      drop(oldest);
      warn('delivery_confirm_evicted');
    }
    const entry: Pending = {
      key,
      deadline: now() + delayMs,
      timer: undefined,
    };
    pending.set(messageId, entry);
    if (key !== null) {
      const ids = byKey.get(key) ?? new Set<string>();
      ids.add(messageId);
      byKey.set(key, ids);
    }
    entry.timer = setTimer(() => {
      expire(messageId);
    }, delayMs);
  }

  function onDelivered(d: {
    messageId: string;
    sessionId: string;
    toolUseId: string | undefined;
  }): void {
    if (pending.has(d.messageId)) return; // the same delivery twice: one deadline
    if (d.toolUseId === undefined) {
      // Nothing can ever confirm it (SR-034 needs the id): unconfirmed right after this event.
      warn('delivery_without_tool_use_id');
      arm(d.messageId, null, 0);
      return;
    }
    if (seenRecently(d.sessionId, d.toolUseId)) return; // the spool was faster than the control channel
    arm(d.messageId, keyOf(d.sessionId, d.toolUseId), timeoutMs);
  }

  function onEvidence(sessionId: string, toolUseId: string): void {
    remember(sessionId, toolUseId);
    const ids = byKey.get(keyOf(sessionId, toolUseId));
    if (ids === undefined) return;
    for (const messageId of [...ids]) drop(messageId);
  }

  // ------------------------------------------------------------------------------------- listeners

  const offControl = control.onEvent((e) => {
    if (disposed) return;
    try {
      const d = deliveryOf(e);
      if (d !== null) onDelivered(d);
    } catch {
      warn('delivery_confirm_failed');
    }
  });

  const offIngest = ingest.onIngested((batch) => {
    if (disposed) return;
    try {
      for (const event of batch.events) {
        if (!CONFIRMING_SOURCES.has(event.source) || event.kind === 'user_action') continue;
        const toolUseId = event.tool_use_id;
        if (toolUseId === undefined) continue;
        onEvidence(event.session_id, toolUseId);
      }
    } catch {
      warn('delivery_confirm_failed');
    }
  });

  return () => {
    if (disposed) return;
    disposed = true;
    try {
      offControl();
    } catch {
      // already gone
    }
    try {
      offIngest();
    } catch {
      // already gone
    }
    for (const entry of pending.values()) clearTimer(entry.timer);
    pending.clear();
    byKey.clear();
    recent.clear();
  };
}
