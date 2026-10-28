// Observer of the control channel state, owned by the shell (O2-IN-05.1). `src/main/control/**` belongs to another
// lead and logs only `[control] server down (<code>)`; nothing says when the server is `up`. This module polls the
// PUBLIC state (`getControlApi()?.getState().server`: `starting | up | down | pipe_in_use`) for a short while after
// `registerControl()` and logs ONE constant line when it turns `up`, which is what the smoke (and a person reading
// the terminal) needs to tell "running" from "never started".
//
// The better design, if the control owner agrees (request O2-IN-04 §2): log the same line from `control/index.ts`
// where the `server_up` notice is handled, and delete this file. Pure module: the state reader, the logger and the
// timer are injected, so it is tested with a fake clock.

/** The line the smoke looks for. Constant on purpose: no pipe name, no SID, no data. */
export const CONTROL_UP_LOG_LINE = '[control] server up';

export const DEFAULT_POLL_INTERVAL_MS = 250;
export const DEFAULT_TIMEOUT_MS = 30_000;

export type ControlUpOutcome = 'up' | 'down' | 'pipe_in_use' | 'timeout' | 'stopped';

export interface TimerHandle {
  unref?: () => unknown;
}

export interface ControlUpWatchOptions {
  /** Current `server` state of the control API, or `undefined` while it does not exist yet. May throw. */
  readonly getServerState: () => string | undefined;
  /** Receives the log line (the shell passes `console.warn`). */
  readonly log: (line: string) => void;
  readonly intervalMs?: number;
  readonly timeoutMs?: number;
  /** Injected for tests. Default `Date.now`. */
  readonly now?: () => number;
  readonly setInterval?: (callback: () => void, ms: number) => TimerHandle;
  readonly clearInterval?: (handle: TimerHandle) => void;
}

export interface ControlUpWatch {
  /** Stops polling now (no log). Safe to call more than once. */
  stop(): void;
  /** Resolves once, with how the watch ended. */
  readonly finished: Promise<ControlUpOutcome>;
}

/**
 * Starts the watch. It checks once immediately, then every `intervalMs` (timer `unref`'d: it never keeps the process
 * alive) for at most `timeoutMs`. It ends, without logging, on `down` or `pipe_in_use` (the owner already logged why)
 * and on the timeout; it logs {@link CONTROL_UP_LOG_LINE} exactly once when the state becomes `up`.
 */
export function watchControlUp(options: ControlUpWatchOptions): ControlUpWatch {
  const intervalMs = options.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const schedule = options.setInterval ?? ((callback, ms) => setInterval(callback, ms));
  const cancel =
    options.clearInterval ??
    ((handle) => {
      clearInterval(handle as ReturnType<typeof setInterval>);
    });

  const startedAt = now();
  let timer: TimerHandle | undefined;
  // An object, not a `let`: `tick()` below changes it and the compiler cannot see that from the lines after the call.
  const state = { settled: false };
  let resolveFinished: (outcome: ControlUpOutcome) => void = () => undefined;
  const finished = new Promise<ControlUpOutcome>((resolve) => {
    resolveFinished = resolve;
  });

  const finish = (outcome: ControlUpOutcome): void => {
    if (state.settled) return;
    state.settled = true;
    if (timer !== undefined) cancel(timer);
    resolveFinished(outcome);
  };

  const tick = (): void => {
    if (state.settled) return;
    let server: string | undefined;
    try {
      server = options.getServerState();
    } catch {
      server = undefined;
    }
    if (server === 'up') {
      options.log(CONTROL_UP_LOG_LINE);
      finish('up');
      return;
    }
    if (server === 'down' || server === 'pipe_in_use') {
      finish(server);
      return;
    }
    if (now() - startedAt >= timeoutMs) finish('timeout');
  };

  tick();
  if (!state.settled) {
    timer = schedule(tick, intervalMs);
    timer.unref?.();
  }

  return {
    stop: () => {
      finish('stopped');
    },
    finished,
  };
}
