// Pause and stop of the agents of a hosted session (USO-09, 2026-10-28). "Pausar", "Retomar" and "Parar" of the agent
// panel used to go only to the control channel of the hooks: without the hook in the session's CLI (or with the hooks
// broken from Claude Desktop, USO-01) the panel said "pausado" and the agent went on. Now the main hands the hosted
// session to its host, and the host holds the agent at its NEXT tool call, the same point the control hook holds an
// external session (PreToolUse):
//   - the SDK `PreToolUse` hook callback of the session (registered by the host, options.ts) awaits `check()` for every
//     tool call, auto-approved ones included; `canUseTool` awaits it too, for a call that skipped the hook;
//   - pause: `check()` of that agent waits until resume, the end of the pause (at most MAX_PAUSE_MS, then it lets go by
//     itself and the main is told), a stop, the end of the session, or the abort of the call;
//   - stop of a subagent: every next call of it is denied with the fixed stop text (sticky until the session ends);
//     stop of the main thread is an interrupt (host.ts) plus the release of its held calls with a deny, NOT sticky (a
//     new message from the user starts it again: "não retoma sozinho").
// One gate per session. Agents are addressed like the control channel: `null` is the main thread.

/** Longest pause (the same as `MAX_PAUSE_MS` of the control channel, SR-037: ≤ hook timeout − 30 s, with a margin). */
export const HOSTED_MAX_PAUSE_MS = 565_000;
/** Above this many held calls in one session, new calls go on at once (SR-037). */
export const MAX_HELD_CALLS = 64;

export type GateVerdict = 'continue' | 'deny';

export interface ToolGateDeps {
  readonly now: () => number;
  /** A pause ended because its time ran out (not by resume/stop/close). */
  readonly onAutoRelease: (agentId: string | null) => void;
  readonly maxPauseMs?: number;
  readonly setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

export interface ToolGate {
  /** Pauses one agent; a new pause restarts the window. `stopped` when that agent is stopped. */
  pause(
    agentId: string | null,
    durationMs?: number,
  ): { readonly expiresAt: number } | 'stopped' | 'invalid';
  /** Ends the pause of one agent and lets its held calls go on. */
  resume(agentId: string | null): { readonly wasPaused: boolean };
  /**
   * Stops one agent: its held calls are denied; with `sticky`, every later call of it too (until the session ends).
   * Returns how many held calls were denied.
   */
  stop(agentId: string | null, sticky: boolean): number;
  isPaused(agentId: string | null): boolean;
  /** Resolves when the call of `agentId` may go on (`continue`) or must be denied (`deny`). Never rejects. */
  check(agentId: string | null, signal: AbortSignal): Promise<GateVerdict>;
  /** End of the session: held calls are denied, timers cleared, every later check is a deny. */
  close(): void;
  readonly heldCount: number;
}

interface Held {
  readonly agentId: string | null;
  readonly resolve: (verdict: GateVerdict) => void;
}

interface Pause {
  readonly endsAt: number;
  readonly timer: ReturnType<typeof setTimeout>;
}

const keyOf = (agentId: string | null): string => agentId ?? '';

export function createToolGate(deps: ToolGateDeps): ToolGate {
  const maxPauseMs = deps.maxPauseMs ?? HOSTED_MAX_PAUSE_MS;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ??
    ((handle) => {
      clearTimeout(handle);
    });
  const pauses = new Map<string, Pause>();
  const stopped = new Set<string>();
  const held = new Set<Held>();
  let closed = false;

  const release = (agentId: string | null, verdict: GateVerdict): number => {
    let count = 0;
    for (const item of [...held]) {
      if (item.agentId !== agentId) continue;
      held.delete(item);
      item.resolve(verdict);
      count += 1;
    }
    return count;
  };

  const endPause = (agentId: string | null): boolean => {
    const key = keyOf(agentId);
    const pause = pauses.get(key);
    if (pause === undefined) return false;
    clearTimer(pause.timer);
    pauses.delete(key);
    return true;
  };

  return {
    pause(agentId, durationMs) {
      if (closed) return 'stopped';
      if (stopped.has(keyOf(agentId))) return 'stopped';
      const duration = durationMs ?? maxPauseMs;
      if (!Number.isInteger(duration) || duration < 1 || duration > maxPauseMs) return 'invalid';
      endPause(agentId);
      const endsAt = deps.now() + duration;
      const timer = setTimer(() => {
        const current = pauses.get(keyOf(agentId));
        if (current?.timer !== timer) return;
        pauses.delete(keyOf(agentId));
        release(agentId, 'continue');
        try {
          deps.onAutoRelease(agentId);
        } catch {
          // A failing listener must not keep the agent held.
        }
      }, duration);
      (timer as { unref?: () => void }).unref?.();
      pauses.set(keyOf(agentId), { endsAt, timer });
      return { expiresAt: endsAt };
    },
    resume(agentId) {
      const wasPaused = endPause(agentId);
      release(agentId, 'continue');
      return { wasPaused };
    },
    stop(agentId, sticky) {
      endPause(agentId);
      if (sticky) stopped.add(keyOf(agentId));
      return release(agentId, 'deny');
    },
    isPaused(agentId) {
      return pauses.has(keyOf(agentId));
    },
    check(agentId, signal) {
      if (closed) return Promise.resolve('deny');
      if (stopped.has(keyOf(agentId))) return Promise.resolve('deny');
      if (!pauses.has(keyOf(agentId)) || signal.aborted) return Promise.resolve('continue');
      if (held.size >= MAX_HELD_CALLS) return Promise.resolve('continue');
      return new Promise<GateVerdict>((resolve) => {
        const item: Held = {
          agentId,
          resolve: (verdict) => {
            signal.removeEventListener('abort', onAbort);
            resolve(verdict);
          },
        };
        const onAbort = (): void => {
          if (held.delete(item)) resolve('continue');
        };
        signal.addEventListener('abort', onAbort, { once: true });
        held.add(item);
      });
    },
    close() {
      if (closed) return;
      closed = true;
      for (const pause of pauses.values()) clearTimer(pause.timer);
      pauses.clear();
      for (const item of [...held]) {
        held.delete(item);
        item.resolve('deny');
      }
    },
    get heldCount() {
      return held.size;
    },
  };
}
