// The framework-free engine behind `useSceneController`: loads the events of one session (pages of the timeline), keeps the
// `office-state` of @escritorio/core up to date, owns the clock (live: follows `onEvents`; replay: play/pause/speed/seek) and
// derives the view-model. `useSyncExternalStore` reads it; tests drive it directly.
//
// Performance (RNF-04, RNF-05):
//   - events are reduced as the pages arrive, in time slices (default 8 ms) with a yield between them, and a checkpoint of
//     the state is kept every 500 events, so a replay seek reduces at most 500 events (measured: a few ms);
//   - the playhead state moves forward incrementally while playing; only a jump goes back to a checkpoint;
//   - the view-model keeps the identity of everything that did not change, so a 4-30 Hz tick does not re-render the lists.
import {
  createOfficeState,
  deriveSessionView,
  DEFAULT_SEEK_EVERY,
  OFFICE_STATE_VERSION,
  reduceMany,
  type OfficeState,
  type RedactedEvent,
  type SessionView,
} from '@escritorio/core';
// Trust boundary (SEC-009): the events of the store come from the IPC (masked by the main, IP-08) or from the fixture
// adapter; this module is one of the two places allowed to mark them as redacted (eslint `no-restricted-imports`).
import { trustRedacted } from '@escritorio/core/trusted';
import type { EscritorioApi, NormalizedEvent, Problem } from '@escritorio/contracts';
import type { SceneCue } from '@escritorio/office-engine';

import { boardLines } from './board';
import { createMarkerBuilder } from './markers';
import { stabilizeAgents, toAgentViews } from './project';
import { toScene } from './scene-state';
import type {
  AgentView,
  IdleGap,
  SceneClock,
  SceneController,
  SceneControllerStatus,
  SceneIds,
  SceneRoster,
  SceneSummary,
  TimelineMarker,
} from './types';

export const REPLAY_SPEEDS = [0.5, 1, 2, 4, 8, 16] as const;

export interface StoreEnv {
  /** Monotonic milliseconds. */
  now(): number;
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** Gives the event loop a turn. */
  yieldToMain(): Promise<void>;
  /** `prefers-reduced-motion` or the app setting: the replay head moves 4 times a second instead of 30. */
  reducedMotion(): boolean;
}

export const browserEnv: StoreEnv = {
  now: () => globalThis.performance.now(),
  setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
  clearInterval: (handle) => {
    globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>);
  },
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
  },
  yieldToMain: () =>
    new Promise((resolve) => {
      globalThis.setTimeout(resolve, 0);
    }),
  reducedMotion: () =>
    typeof globalThis.matchMedia === 'function' &&
    globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches,
};

export interface SceneStoreOptions {
  readonly api: EscritorioApi;
  readonly sessionId: string;
  readonly mode: 'live' | 'replay';
  readonly env?: Partial<StoreEnv>;
  /** Timeline page size (the contract maximum is 200). */
  readonly pageSize?: number;
  /** Checkpoint interval of the state (events). */
  readonly checkpointEvery?: number;
  /** Longest synchronous stretch of reducing before yielding (ms). */
  readonly sliceMs?: number;
}

export interface SceneStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => SceneController;
  /** Starts (or restarts) loading. Idempotent while running. */
  readonly start: () => void;
  /** Stops timers and subscriptions; `start()` may be called again. */
  readonly stop: () => void;
}

/** A stretch without events longer than this is an idle gap (replay.md section 5). */
const IDLE_GAP_MS = 30_000;
/** With "Pular tempos parados" an idle gap takes this long on screen. */
const SKIPPED_GAP_MS = 1_000;
const LIVE_TICK_MS = 250;
const REPLAY_TICK_MS = 33;
const REDUCED_TICK_MS = 250;
const CUE_WINDOW_MS = 20_000;
const SIGNATURE_LIMIT = 200_000;

function upperBound(values: readonly number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((values[mid] ?? 0) <= target) low = mid + 1;
    else high = mid;
  }
  return low;
}

function nearestSpeed(speed: number): number {
  let best: number = REPLAY_SPEEDS[0];
  for (const candidate of REPLAY_SPEEDS) {
    if (Math.abs(candidate - speed) < Math.abs(best - speed)) best = candidate;
  }
  return best;
}

/** Playback rate of the event clock in live mode: the fixture adapter accelerates time, the real main does not. */
function liveRate(api: EscritorioApi): number {
  const handle = (api as { fixture?: { speed?: unknown } }).fixture;
  return typeof handle?.speed === 'number' && handle.speed > 0 ? handle.speed : 1;
}

const EMPTY_SUMMARY: SceneSummary = {
  sessionStatus: 'active',
  inactive: false,
  statusCounts: {
    working: 0,
    thinking: 0,
    idle: 0,
    error: 0,
    paused: 0,
    stopped: 0,
    'needs-you': 0,
    delivered: 0,
  },
  activeAgents: 0,
  needsYouCount: 0,
  visitorOverflow: 0,
  totals: { agents: 0, toolCalls: 0, toolErrors: 0 },
};

export function createSceneStore(options: SceneStoreOptions): SceneStore {
  const { api, sessionId, mode } = options;
  const env: StoreEnv = { ...browserEnv, ...options.env };
  const pageSize = options.pageSize ?? 200;
  const every = options.checkpointEvery ?? DEFAULT_SEEK_EVERY;
  const sliceMs = options.sliceMs ?? 8;
  const rate = mode === 'live' ? liveRate(api) : 1;

  const listeners = new Set<() => void>();
  let generation = 0;
  let running = false;

  // ---- loaded data
  let status: SceneControllerStatus = 'loading';
  let problem: Problem | null = null;
  let events: NormalizedEvent[] = [];
  let eventMs: number[] = [];
  let seen = new Set<string>();
  let tail: OfficeState = createOfficeState();
  let tailApplied = 0;
  let checkpoints: OfficeState[] = [tail];
  let cursor: { index: number; state: OfficeState } = { index: 0, state: tail };
  let markerBuilder = createMarkerBuilder();
  let eventMarkers: TimelineMarker[] = [];
  let idleGaps: IdleGap[] = [];
  let skipIdle = false;
  let markers: readonly TimelineMarker[] = [];
  let loadedAll = false;
  let sawSessionEnd = false;
  let sessionEndMs: number | null = null;
  let oldVersion = false;
  let board: readonly string[] | null = null;
  let loadedCount = 0;

  // ---- clocks
  let playing = false;
  let speed = 1;
  let positionMs = 0;
  let requestedMs: number | null = null;
  let lastTickAt = 0;
  let liveAnchor = { eventMs: 0, at: 0 };
  let timer: unknown = null;
  let selectedKey: string | null = null;
  let stopFeed: (() => void) | null = null;

  // ---- output cache
  let dirty = true;
  let cached: SceneController | null = null;
  let previousAgents: readonly AgentView[] = [];
  // The engine state, its id translation and its roster keep their identity while the signature does not change, so a
  // 4-30 Hz tick does not re-render the scene host.
  let previousScene: {
    signature: string;
    value: SceneController['engineState'];
    ids: SceneIds | undefined;
    roster: SceneRoster | undefined;
  } = { signature: '', value: undefined, ids: undefined, roster: undefined };
  let slicedEvents: { index: number; value: readonly NormalizedEvent[] } = { index: -1, value: [] };

  const firstMs = (): number => eventMs[0] ?? 0;
  const lastMs = (): number => eventMs[eventMs.length - 1] ?? 0;
  const durationMs = (): number => Math.max(0, lastMs() - firstMs());

  function bump(): void {
    dirty = true;
    for (const listener of [...listeners]) listener();
  }

  // ---------------------------------------------------------------------------------------- ingest & reduce

  function ingest(batch: readonly NormalizedEvent[]): void {
    for (const event of batch) {
      if (event.session_id !== sessionId || seen.has(event.event_id)) continue;
      seen.add(event.event_id);
      const ms = Math.max(Date.parse(event.ts), lastMs());
      if (events.length > 0 && ms - lastMs() > IDLE_GAP_MS) {
        idleGaps = [...idleGaps, { fromMs: lastMs() - firstMs(), toMs: ms - firstMs() }];
      }
      events.push(event);
      eventMs.push(ms);
      if (events.length === 1) liveAnchor = { eventMs: ms, at: env.now() };
      if (event.kind === 'session_end') {
        sawSessionEnd = true;
        sessionEndMs = ms;
      }
      for (const marker of markerBuilder.add(event, firstMs())) eventMarkers.push(marker);
    }
    // Events arrive in order, so the markers already are; a late event only costs a re-sort.
    markers = eventMarkers.slice();
  }

  /** `events[from..to)` marked as redacted, for `reduceMany`. */
  function trusted(from: number, to: number): RedactedEvent[] {
    const out: RedactedEvent[] = [];
    for (let i = from; i < to; i += 1) {
      const event = events[i];
      if (event !== undefined) out.push(trustRedacted(event, 'ipc'));
    }
    return out;
  }

  /** Reduces pending events into the tail state for at most `sliceMs`. Returns true when everything is applied. */
  function reduceSlice(budgetMs: number): boolean {
    const started = env.now();
    while (tailApplied < events.length) {
      // Batches of at most 64 events that never cross a checkpoint: `reduceMany` is linear (SEC-006), the checkpoints stay
      // every `every` events and the time budget is checked as often as before.
      const nextCheckpoint = (Math.floor(tailApplied / every) + 1) * every;
      const end = Math.min(events.length, nextCheckpoint, tailApplied + 64);
      tail = reduceMany(tail, trusted(tailApplied, end));
      tailApplied = end;
      if (tailApplied % every === 0) checkpoints.push(tail);
      if (env.now() - started >= budgetMs) return tailApplied >= events.length;
    }
    return true;
  }

  async function reduceAllPending(gen: number): Promise<void> {
    while (!reduceSlice(sliceMs)) {
      bump();
      await env.yieldToMain();
      if (gen !== generation) return;
    }
  }

  // ---------------------------------------------------------------------------------------- positions

  function liveNow(): number {
    return liveAnchor.eventMs + (env.now() - liveAnchor.at) * rate;
  }

  function indexAt(epochMs: number): number {
    return upperBound(eventMs, epochMs);
  }

  /** The state after the first `index` events: forward from the playhead when close, else from the nearest checkpoint. */
  function stateAt(index: number): OfficeState {
    if (cursor.index === index) return cursor.state;
    let from: { index: number; state: OfficeState };
    if (index > cursor.index && index - cursor.index <= every) {
      from = cursor;
    } else {
      const k = Math.min(Math.floor(index / every), checkpoints.length - 1);
      from = { index: k * every, state: checkpoints[k] ?? createOfficeState() };
      if (index < from.index) from = { index: 0, state: checkpoints[0] ?? createOfficeState() };
    }
    const state =
      from.index < index ? reduceMany(from.state, trusted(from.index, index)) : from.state;
    cursor = { index, state };
    return state;
  }

  // ---------------------------------------------------------------------------------------- view-model

  function cuesAt(nowEpoch: number): SceneCue[] {
    const cues: SceneCue[] = [];
    const nowOffset = nowEpoch - firstMs();
    for (const marker of markers) {
      if (
        marker.kind === 'wave' &&
        marker.atMs <= nowOffset &&
        nowOffset - marker.atMs <= CUE_WINDOW_MS
      ) {
        cues.push({ id: marker.id, kind: 'celebrate', cycles: 1 });
      }
    }
    if (
      sessionEndMs !== null &&
      sessionEndMs <= nowEpoch &&
      nowEpoch - sessionEndMs <= CUE_WINDOW_MS
    ) {
      cues.push({ id: `project-${sessionId}`, kind: 'celebrate', cycles: 2 });
    }
    return cues;
  }

  function summaryOf(view: SessionView): SceneSummary {
    return {
      sessionStatus: view.status,
      inactive: view.inactive,
      statusCounts: view.statusCounts,
      activeAgents: view.activeAgents,
      needsYouCount: view.needsYou.count,
      visitorOverflow: view.visitorOverflow,
      totals: {
        agents: view.totals.agents,
        toolCalls: view.totals.toolCalls,
        toolErrors: view.totals.toolErrors,
      },
    };
  }

  function build(): SceneController {
    const live = mode === 'live';
    const nowEpoch = live ? liveNow() : firstMs() + positionMs;
    const index = live ? tailApplied : indexAt(nowEpoch);
    const state = live ? tail : stateAt(index);
    const view = events.length === 0 ? null : deriveSessionView(state, sessionId, nowEpoch);

    previousAgents = view === null ? [] : stabilizeAgents(previousAgents, toAgentViews(view));
    if (view !== null) {
      const next = toScene(view, { board, cues: cuesAt(nowEpoch) });
      // The ids are part of the signature: a new execution can take a desk without changing what the engine draws.
      const signature = `${JSON.stringify(next.state)}|${JSON.stringify([...next.ids.toAgent])}`;
      if (signature !== previousScene.signature || signature.length > SIGNATURE_LIMIT) {
        previousScene = { signature, value: next.state, ids: next.ids, roster: next.roster };
      }
    }
    const { value: engineState, ids: sceneIds, roster: sceneRoster } = previousScene;

    if (slicedEvents.index !== index) slicedEvents = { index, value: events.slice(0, index) };

    const total = durationMs();
    const clock: SceneClock = {
      mode,
      playing: live ? true : playing,
      speed: live ? 1 : speed,
      positionMs: live ? Math.max(0, nowEpoch - firstMs()) : positionMs,
      durationMs: live ? Math.max(total, nowEpoch - firstMs()) : total,
      startedAtMs: firstMs(),
      markers,
      loadedMs: total,
      atEnd: !live && loadedAll && sawSessionEnd && positionMs >= total,
      idleGaps,
      skipIdle,
      setSkipIdle,
      play,
      pause,
      seek,
      setSpeed,
    };

    return {
      status,
      agents: previousAgents,
      selectedKey,
      select,
      clock,
      events: slicedEvents.value,
      ...(engineState === undefined ? {} : { engineState }),
      ...(sceneIds === undefined ? {} : { sceneIds }),
      ...(sceneRoster === undefined ? {} : { sceneRoster }),
      summary: view === null ? EMPTY_SUMMARY : summaryOf(view),
      progress: { loaded: loadedCount, total: loadedAll ? loadedCount : null },
      problem,
      oldVersion,
      sessionActive: events.length > 0 && !sawSessionEnd,
    };
  }

  // ---------------------------------------------------------------------------------------- controls

  function select(key: string | null): void {
    if (selectedKey === key) return;
    selectedKey = key;
    bump();
  }

  function setPlaying(next: boolean): void {
    playing = next;
    lastTickAt = env.now();
    restartTimer();
    bump();
  }

  function play(): void {
    if (mode === 'live') return;
    if (loadedAll && sawSessionEnd && positionMs >= durationMs()) positionMs = 0;
    setPlaying(true);
  }

  function pause(): void {
    if (mode === 'live') return;
    setPlaying(false);
  }

  function seek(ms: number): void {
    if (mode === 'live' || !Number.isFinite(ms)) return;
    const target = Math.max(0, ms);
    const limit = durationMs();
    if (!loadedAll && target > limit) {
      // The head waits at the edge of what is loaded; it jumps when that part arrives.
      requestedMs = target;
      positionMs = limit;
    } else {
      requestedMs = null;
      positionMs = Math.min(target, limit);
    }
    lastTickAt = env.now();
    bump();
  }

  function setSkipIdle(skip: boolean): void {
    if (mode === 'live' || skipIdle === skip) return;
    skipIdle = skip;
    bump();
  }

  function setSpeed(next: number): void {
    if (mode === 'live' || !Number.isFinite(next)) return;
    speed = nearestSpeed(next);
    bump();
  }

  function tick(): void {
    const t = env.now();
    if (mode === 'replay' && playing) {
      const limit = durationMs();
      const gap = skipIdle
        ? idleGaps.find((g) => positionMs >= g.fromMs && positionMs < g.toMs)
        : undefined;
      const rate = gap === undefined ? speed : (gap.toMs - gap.fromMs) / SKIPPED_GAP_MS;
      const advanced = positionMs + (t - lastTickAt) * rate;
      positionMs = Math.min(advanced, limit);
      if (requestedMs !== null && requestedMs <= limit) {
        positionMs = Math.min(requestedMs, limit);
        requestedMs = null;
      }
      if (loadedAll && sawSessionEnd && positionMs >= limit) playing = false;
    }
    lastTickAt = t;
    if (!playing && mode === 'replay') restartTimer();
    bump();
  }

  function restartTimer(): void {
    if (timer !== null) env.clearInterval(timer);
    timer = null;
    if (!running) return;
    if (mode === 'live') {
      timer = env.setInterval(tick, LIVE_TICK_MS);
    } else if (playing) {
      timer = env.setInterval(tick, env.reducedMotion() ? REDUCED_TICK_MS : REPLAY_TICK_MS);
    }
  }

  // ---------------------------------------------------------------------------------------- board

  async function loadBoard(gen: number): Promise<void> {
    const result = await api.getSessionBoard({ sessionId });
    if (gen !== generation || !result.ok || result.data.outcome !== 'available') return;
    board = boardLines(result.data.markdown);
    bump();
  }

  // ---------------------------------------------------------------------------------------- loading

  async function load(gen: number): Promise<void> {
    const buffered: NormalizedEvent[] = [];
    // Pages of an in-memory API come back in microtasks, so without this the whole session would be read in one block of the
    // main thread: the loop gives the event loop a turn whenever a time slice is used up.
    let sliceStart = env.now();
    let initial = true;
    const off = api.onEvents(({ events: batch }) => {
      if (gen !== generation) return;
      if (initial) {
        buffered.push(...batch);
        return;
      }
      const before = events.length;
      ingest(batch);
      loadedCount = events.length;
      if (events.length === before) return;
      if (batch.some((e) => e.kind === 'tool_end' && (e.target ?? '').endsWith('status.md')))
        void loadBoard(gen);
      reduceSlice(Number.POSITIVE_INFINITY);
      lastTickAt = env.now();
      liveAnchor = { eventMs: lastMs(), at: env.now() };
      bump();
    });
    stopFeed = off;

    if (mode === 'replay') {
      void api.getReplaySnapshots({ sessionId, limit: 1 }).then((result) => {
        if (gen !== generation || !result.ok) return;
        const first = result.data.items[0];
        if (first !== undefined && first.stateVersion !== OFFICE_STATE_VERSION) {
          oldVersion = true;
          bump();
        }
      });
    }

    let next: string | undefined;
    do {
      const page = await api.getSessionTimeline({
        sessionId,
        limit: pageSize,
        ...(next === undefined ? {} : { cursor: next }),
      });
      if (gen !== generation) return;
      if (!page.ok) {
        status = 'error';
        problem = page.error;
        bump();
        return;
      }
      ingest(page.data.items);
      loadedCount = events.length;
      next = page.data.nextCursor ?? undefined;
      if (status === 'loading' && (events.length > 0 || next === undefined)) {
        status = events.length > 0 ? 'ready' : 'empty';
        lastTickAt = env.now();
        liveAnchor = { eventMs: lastMs(), at: env.now() };
      }
      await reduceAllPending(gen);
      if (gen !== generation) return;
      liveAnchor = { eventMs: lastMs(), at: env.now() };
      if (env.now() - sliceStart >= sliceMs) {
        bump();
        await env.yieldToMain();
        if (gen !== generation) return;
        sliceStart = env.now();
      }
    } while (next !== undefined);
    bump();

    initial = false;
    loadedAll = true;
    ingest(buffered);
    loadedCount = events.length;
    await reduceAllPending(gen);
    if (gen !== generation) return;
    if (events.length === 0) status = 'empty';
    else if (status === 'loading') status = 'ready';
    liveAnchor = { eventMs: lastMs(), at: env.now() };
    void loadBoard(gen);
    bump();
  }

  function reset(): void {
    status = 'loading';
    problem = null;
    events = [];
    eventMs = [];
    seen = new Set();
    tail = createOfficeState();
    tailApplied = 0;
    checkpoints = [tail];
    cursor = { index: 0, state: tail };
    markerBuilder = createMarkerBuilder();
    eventMarkers = [];
    idleGaps = [];
    skipIdle = false;
    markers = [];
    loadedAll = false;
    sawSessionEnd = false;
    sessionEndMs = null;
    oldVersion = false;
    board = null;
    loadedCount = 0;
    playing = false;
    positionMs = 0;
    requestedMs = null;
    previousAgents = [];
    previousScene = { signature: '', value: undefined, ids: undefined, roster: undefined };
    slicedEvents = { index: -1, value: [] };
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      if (dirty || cached === null) {
        cached = build();
        dirty = false;
      }
      return cached;
    },
    start() {
      if (running) return;
      running = true;
      generation += 1;
      reset();
      restartTimer();
      dirty = true;
      const gen = generation;
      void load(gen).catch((error: unknown) => {
        if (gen !== generation) return;
        console.error('scene: loading the session failed', error);
        status = 'error';
        bump();
      });
      bump();
    },
    stop() {
      running = false;
      generation += 1;
      if (timer !== null) env.clearInterval(timer);
      timer = null;
      stopFeed?.();
      stopFeed = null;
    },
  };
}
