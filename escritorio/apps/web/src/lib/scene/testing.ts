// Helpers for TESTS ONLY: a manual environment for the scene store (time moves when the test says so) and a way to wait
// for the store to finish loading.
import type { ManualClock } from '@/lib/fixtures/clock';

import type { SceneStore, StoreEnv } from './store';
import type { SceneController } from './types';

export interface ManualEnv extends StoreEnv {
  /** Moves the clock and runs the interval callbacks that fall due, in order. */
  advance(ms: number): void;
  readonly intervals: number;
}

/** A store environment over a manual clock: `now()` only moves with `advance`, so reducing never "uses up a slice". */
export function createManualEnv(startMs = 0): ManualEnv {
  let current = startMs;
  let nextId = 1;
  const intervals = new Map<number, { every: number; next: number; callback: () => void }>();
  const timeouts = new Map<number, { at: number; callback: () => void }>();
  return {
    now: () => current,
    setInterval(callback, every) {
      const id = nextId++;
      intervals.set(id, { every, next: current + every, callback });
      return id;
    },
    clearInterval(handle) {
      intervals.delete(handle as number);
    },
    setTimeout(callback, ms) {
      const id = nextId++;
      timeouts.set(id, { at: current + ms, callback });
      return id;
    },
    clearTimeout(handle) {
      timeouts.delete(handle as number);
    },
    yieldToMain: () => Promise.resolve(),
    reducedMotion: () => false,
    get intervals() {
      return intervals.size;
    },
    advance(ms) {
      const target = current + ms;
      for (;;) {
        const due = [
          ...[...intervals.entries()].map(([id, i]) => ({ id, at: i.next, kind: 'i' as const })),
          ...[...timeouts.entries()].map(([id, t]) => ({ id, at: t.at, kind: 't' as const })),
        ]
          .filter((d) => d.at <= target)
          .sort((a, b) => a.at - b.at)[0];
        if (due === undefined) break;
        current = Math.max(current, due.at);
        if (due.kind === 'i') {
          const entry = intervals.get(due.id);
          if (entry === undefined) continue;
          entry.next += entry.every;
          entry.callback();
        } else {
          const entry = timeouts.get(due.id);
          timeouts.delete(due.id);
          entry?.callback();
        }
      }
      current = target;
    },
  };
}

/** Resolves when the store has read every page (or failed). Real macrotasks pass between checks. */
export async function untilLoaded(store: SceneStore, limitMs = 30_000): Promise<SceneController> {
  const started = Date.now();
  for (;;) {
    const snapshot = store.getSnapshot();
    if (snapshot.status === 'error' || snapshot.status === 'empty') return snapshot;
    if (
      snapshot.status === 'ready' &&
      snapshot.progress?.total !== null &&
      snapshot.progress?.total !== undefined
    )
      return snapshot;
    if (Date.now() - started > limitMs) throw new Error('the scene store did not finish loading');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** A `StoreEnv` that follows a fixture `ManualClock`, for live-mode tests. */
export function envOnClock(clock: ManualClock): Pick<StoreEnv, 'now'> {
  return { now: () => clock.now() };
}
