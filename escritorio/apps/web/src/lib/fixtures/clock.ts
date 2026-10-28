// Time source of the fixture adapter. Injectable so playback, rate limits, expirations and the hosted-session script are
// deterministic in tests (`createManualClock`) and use the real timers in the app (`systemClock`).
export interface FixtureClock {
  /** Epoch milliseconds. */
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: FixtureClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
  },
};

export interface ManualClock extends FixtureClock {
  /** Moves time forward, running the due timers in order; awaits the microtasks each one starts. */
  advance(ms: number): Promise<void>;
  /** Number of timers still waiting. */
  readonly pending: number;
}

interface Timer {
  readonly id: number;
  readonly at: number;
  readonly callback: () => void;
}

async function flushMicrotasks(): Promise<void> {
  // Handlers are chains of a few awaits; a short loop settles them without real time passing.
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

export function createManualClock(startMs = Date.UTC(2026, 9, 28, 12, 0, 0)): ManualClock {
  let current = startMs;
  let nextId = 1;
  let timers: Timer[] = [];
  return {
    now: () => current,
    setTimeout(callback, ms) {
      const id = nextId;
      nextId += 1;
      timers.push({ id, at: current + Math.max(0, ms), callback });
      return id;
    },
    clearTimeout(handle) {
      timers = timers.filter((t) => t.id !== handle);
    },
    get pending() {
      return timers.length;
    },
    async advance(ms) {
      const target = current + ms;
      await flushMicrotasks();
      for (;;) {
        const due = timers
          .filter((t) => t.at <= target)
          .sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (due === undefined) break;
        timers = timers.filter((t) => t.id !== due.id);
        current = Math.max(current, due.at);
        due.callback();
        await flushMicrotasks();
      }
      current = target;
      await flushMicrotasks();
    },
  };
}
