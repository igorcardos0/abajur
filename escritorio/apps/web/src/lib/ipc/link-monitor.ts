// Health of the link between the window and the app (O2-FE-02), one monitor per `EscritorioApi` instance, so one per
// provider: every `useIpcLink()` / `useConnectionState()` of the tree shares the same heartbeat.
//
//   - Heartbeat: `getConnectionState` every 5 s, only while `document.visibilityState === 'visible'`. That method never fails
//     in the main, so an `ok: false`, an exception or no answer in 5 s (15 s for the first call, while the window and the
//     adapter are still loading) means the link is down.
//   - Down: `reconnecting` at once; retries after 1, 2, 4, 4... s (visible or not); after ~15 s without success,
//     `unavailable` (the retries go on, every 4 s).
//   - Any success: `connected`, and the `onRecovered` listeners run (`useIpcQuery` refetches what is mounted).
//   - The API of a `preload` build without a preload is `unavailable` from the start, with no heartbeat at all.
//   - `HOST_UNAVAILABLE` of other methods is NOT a link failure: it is an internal service of the main that is down.
//
// The monitor only runs while somebody subscribes (`subscribe` is the `useSyncExternalStore` one); `onRecovered` alone
// does not start it.
import type { EscritorioApi, IpcOutput } from '@escritorio/contracts';

import { isUnavailableApi } from './api';

export type IpcLink = 'connected' | 'reconnecting' | 'unavailable';
export type ConnectionState = IpcOutput<'getConnectionState'>;

export const BEAT_MS = 5_000;
export const RETRY_MS: readonly number[] = [1_000, 2_000, 4_000];
export const GIVE_UP_MS = 15_000;
export const BEAT_TIMEOUT_MS = 5_000;
export const FIRST_BEAT_TIMEOUT_MS = 15_000;

/** A connection state with the order in which it arrived (heartbeat answers and pushes share the counter). */
export interface Stamped {
  readonly state: ConnectionState;
  readonly seq: number;
}

export interface LinkSnapshot {
  readonly link: IpcLink;
  /** Last connection state read by the heartbeat; `null` before the first answer. */
  readonly connection: Stamped | null;
}

export interface LinkMonitor {
  readonly subscribe: (listener: () => void) => () => void;
  readonly snapshot: () => LinkSnapshot;
  /** Called after the link comes back (`reconnecting`/`unavailable` -> `connected`). */
  readonly onRecovered: (listener: () => void) => () => void;
}

let seq = 0;
/** Monotonic counter: the newest of a heartbeat answer and an `onConnectionState` push wins. */
export function nextConnectionSeq(): number {
  seq += 1;
  return seq;
}

/** The fixture adapter tells the monitor when its simulated link changes (`api.fixture.setLink`), so the check is immediate. */
interface LinkAware {
  readonly fixture?: { readonly onLinkChange?: (listener: () => void) => () => void };
}

function visible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}

function createLinkMonitor(api: EscritorioApi): LinkMonitor {
  const fixed = isUnavailableApi(api);
  let current: LinkSnapshot = { link: fixed ? 'unavailable' : 'connected', connection: null };
  const listeners = new Set<() => void>();
  const recovered = new Set<() => void>();
  let running = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight = false;
  let everAnswered = false;
  let failures = 0;
  let downSince: number | null = null;
  let detach: (() => void)[] = [];

  const publish = (next: LinkSnapshot): void => {
    if (next.link === current.link && next.connection === current.connection) return;
    current = next;
    for (const listener of [...listeners]) listener();
  };

  const clear = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const schedule = (ms: number): void => {
    clear();
    timer = setTimeout(() => {
      timer = null;
      void beat();
    }, ms);
  };

  function probe(): Promise<ConnectionState | null> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value: ConnectionState | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        resolve(value);
      };
      const deadline = setTimeout(
        () => {
          finish(null);
        },
        everAnswered ? BEAT_TIMEOUT_MS : FIRST_BEAT_TIMEOUT_MS,
      );
      try {
        Promise.resolve(api.getConnectionState()).then(
          (result: unknown) => {
            const answer = result as { ok?: unknown; data?: unknown } | null;
            finish(answer !== null && answer.ok === true ? (answer.data as ConnectionState) : null);
          },
          () => {
            finish(null);
          },
        );
      } catch {
        finish(null);
      }
    });
  }

  async function beat(): Promise<void> {
    if (!running || inflight) return;
    // The regular beat waits for a visible window; the retries of a link that is down do not.
    if (downSince === null && !visible()) {
      schedule(BEAT_MS);
      return;
    }
    inflight = true;
    const own = generation;
    // A function: the flags change while `probe()` is awaited (stop/start), which the compiler cannot see.
    const stale = (): boolean => !running || own !== generation;
    const state = await probe();
    inflight = false;
    if (stale()) return;
    everAnswered = true;
    if (state !== null) {
      const wasDown = downSince !== null;
      failures = 0;
      downSince = null;
      publish({ link: 'connected', connection: { state, seq: nextConnectionSeq() } });
      if (wasDown) for (const listener of [...recovered]) listener();
      schedule(BEAT_MS);
      return;
    }
    const now = Date.now();
    downSince ??= now;
    const delay = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] ?? BEAT_MS;
    failures += 1;
    publish({
      link: now - downSince >= GIVE_UP_MS ? 'unavailable' : 'reconnecting',
      connection: current.connection,
    });
    schedule(delay);
  }

  /** Checks now (visibility came back, the fixture link changed). */
  const checkNow = (): void => {
    if (!running || inflight) return;
    clear();
    void beat();
  };

  const onVisibility = (): void => {
    if (visible()) checkNow();
  };

  function start(): void {
    running = true;
    generation += 1;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
      detach.push(() => {
        document.removeEventListener('visibilitychange', onVisibility);
      });
    }
    const onLinkChange = (api as unknown as LinkAware).fixture?.onLinkChange;
    if (typeof onLinkChange === 'function') detach.push(onLinkChange(checkNow));
    void beat();
  }

  function stop(): void {
    running = false;
    generation += 1;
    inflight = false;
    clear();
    for (const off of detach) off();
    detach = [];
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (!fixed && !running) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && running) stop();
      };
    },
    snapshot: () => current,
    onRecovered(listener) {
      recovered.add(listener);
      return () => {
        recovered.delete(listener);
      };
    },
  };
}

const monitors = new WeakMap<EscritorioApi, LinkMonitor>();

/** The monitor of an API instance (created on first use, lives as long as the API). */
export function getLinkMonitor(api: EscritorioApi): LinkMonitor {
  let monitor = monitors.get(api);
  if (monitor === undefined) {
    monitor = createLinkMonitor(api);
    monitors.set(api, monitor);
  }
  return monitor;
}
