// What the user did to an agent during this run of the app, kept in memory only (docs/design/ux/painel-agente.md section 4:
// "estado local da sessão do renderer"): the messages sent with their delivery status, the active pause and the stop. It
// survives closing and reopening the panel, never reaches storage (README section 8 item 10: the draft and the texts of
// the messages are the user's own words, but they still never leave memory), and is lost with the window.
// Contract v1.2 (L-06): the pause and the stop are NOT born here. The main is the source: the panel reads
// `getControlState` when it opens and follows `onControlState` / `onControlNotice` (`use-control-sync.ts`); this store only
// keeps what the screen shows, so the counter, the chip and the buttons read one place.
import type { IpcOutput } from '@escritorio/contracts';
import { useSyncExternalStore } from 'react';

type MessageStatus = IpcOutput<'getMessageStatus'>['status'];
type MessageReason = NonNullable<IpcOutput<'getMessageStatus'>['reason']>;

export interface MessageEntry {
  readonly messageId: string;
  /** The user's own text (never agent content). */
  readonly text: string;
  readonly sentAtMs: number;
  readonly status: MessageStatus;
  readonly reason?: MessageReason;
  /** Epoch ms of the last status change. */
  readonly updatedAtMs: number;
}

export interface PauseState {
  readonly startedAtMs: number;
  readonly expiresAtMs: number;
  readonly maxPauseMs: number;
}

export interface AgentControlState {
  /** Newest first. */
  readonly messages: readonly MessageEntry[];
  readonly pause: PauseState | null;
  /** `stopAgent` answered `stopping` (external agent: until its next tool call is denied). */
  readonly stopping: boolean;
  /** `stopAgent` answered `stopped`. */
  readonly stopped: boolean;
  /** Epoch ms of the messages sent in the last minute (the limit is 10 per minute per agent). */
  readonly sentAtMs: readonly number[];
  /** `maxPauseMs` of the last pause the main accepted, for the tooltip of "Pausar" ("por até 9 min 30 s"). */
  readonly lastMaxPauseMs: number | null;
  /**
   * Epoch ms of the last pause / resume / stop made by an action of this window. A `getControlState` that was asked before
   * this moment is older than the action and must not overwrite it.
   */
  readonly touchedAtMs: number;
}

export const EMPTY_CONTROL: AgentControlState = {
  messages: [],
  pause: null,
  stopping: false,
  stopped: false,
  sentAtMs: [],
  lastMaxPauseMs: null,
  touchedAtMs: 0,
};

export const MESSAGE_LIMIT = 10;
export const MESSAGE_WINDOW_MS = 60_000;

const states = new Map<string, AgentControlState>();
const listeners = new Set<() => void>();

export function controlKey(sessionId: string, agentKey: string): string {
  return `${sessionId}|${agentKey}`;
}

function notify(): void {
  for (const listener of listeners) listener();
}

export function updateControl(
  key: string,
  change: (current: AgentControlState) => AgentControlState,
): void {
  states.set(key, change(states.get(key) ?? EMPTY_CONTROL));
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current control state of one agent, outside React. */
export function readControl(key: string): AgentControlState {
  return states.get(key) ?? EMPTY_CONTROL;
}

/** The control state of one agent (a stable object while nothing changes). */
export function useAgentControl(key: string): AgentControlState {
  return useSyncExternalStore(
    subscribe,
    () => states.get(key) ?? EMPTY_CONTROL,
    () => EMPTY_CONTROL,
  );
}

export function addMessage(key: string, entry: MessageEntry): void {
  updateControl(key, (current) => ({
    ...current,
    messages: [entry, ...current.messages.filter((m) => m.messageId !== entry.messageId)],
    sentAtMs: [
      ...current.sentAtMs.filter((at) => entry.sentAtMs - at < MESSAGE_WINDOW_MS),
      entry.sentAtMs,
    ],
  }));
}

/** Applies a status push (`onMessageStatus`) to whichever agent owns the message. */
export function applyMessageStatus(payload: {
  readonly messageId: string;
  readonly status: MessageStatus;
  readonly reason?: MessageReason | undefined;
  readonly updatedAt: string;
}): void {
  for (const [key, state] of states) {
    if (!state.messages.some((m) => m.messageId === payload.messageId)) continue;
    updateControl(key, (current) => ({
      ...current,
      messages: current.messages.map((m) =>
        m.messageId === payload.messageId
          ? {
              messageId: m.messageId,
              text: m.text,
              sentAtMs: m.sentAtMs,
              status: payload.status,
              ...(payload.reason === undefined ? {} : { reason: payload.reason }),
              updatedAtMs: Date.parse(payload.updatedAt),
            }
          : m,
      ),
    }));
    return;
  }
}

/** What the main says about one target (`getControlState` target or `onControlState` payload). */
export interface RemoteControl {
  readonly state: 'running' | 'paused' | 'stopped';
  /** End of the pause, ISO; only meaningful when `state` is `paused`. */
  readonly pausedUntil: string | null;
}

export interface RemoteControlOptions {
  /** `maxPauseMs` of the main (`getControlState`), for the bar of the counter and the tooltip of "Pausar". */
  readonly maxPauseMs?: number | undefined;
  readonly nowMs: number;
  /** Epoch ms the answer was asked; an action of this window after it wins over the answer. */
  readonly askedAtMs?: number | undefined;
}

/** Puts what the main reports about a target on the screen state. A pause that already ended counts as running. */
export function applyRemoteControl(
  key: string,
  remote: RemoteControl,
  options: RemoteControlOptions,
): void {
  const { nowMs, askedAtMs } = options;
  updateControl(key, (current) => {
    if (askedAtMs !== undefined && current.touchedAtMs > askedAtMs) return current;
    const maxPauseMs = options.maxPauseMs ?? current.lastMaxPauseMs;
    const base = maxPauseMs === null ? current : { ...current, lastMaxPauseMs: maxPauseMs };
    if (remote.state === 'stopped') {
      return { ...base, pause: null, stopped: true, stopping: false };
    }
    const until = remote.pausedUntil === null ? Number.NaN : Date.parse(remote.pausedUntil);
    if (remote.state === 'paused' && Number.isFinite(until) && until > nowMs) {
      const max = maxPauseMs ?? current.pause?.maxPauseMs ?? until - nowMs;
      return {
        ...base,
        stopped: false,
        stopping: false,
        pause: {
          startedAtMs: current.pause?.startedAtMs ?? Math.max(0, until - max),
          expiresAtMs: until,
          maxPauseMs: max,
        },
      };
    }
    return { ...base, pause: null, stopped: false };
  });
}

/**
 * Milliseconds until the next message may be sent, or 0 when the agent is under the limit. The main process enforces the
 * limit too (`RATE_LIMITED`); this only spares a call that is sure to be refused.
 */
export function retryAfterMs(state: AgentControlState, nowMs: number): number {
  const recent = state.sentAtMs.filter((at) => nowMs - at < MESSAGE_WINDOW_MS);
  if (recent.length < MESSAGE_LIMIT) return 0;
  const oldest = recent[recent.length - MESSAGE_LIMIT] ?? nowMs;
  return Math.max(0, oldest + MESSAGE_WINDOW_MS - nowMs);
}

/** Tests only. */
export function resetControlStore(): void {
  states.clear();
  notify();
}
