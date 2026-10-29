import {
  AGENT_CATALOG,
  problem,
  type EscritorioApi,
  type NormalizedEvent,
} from '@escritorio/contracts';
import { deriveSessionView, OFFICE_STATE_VERSION, reduceAll } from '@escritorio/core';
import { trustRedacted } from '@escritorio/core/trusted';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createTestApi,
  expectedOf,
  FIXTURE_NAMES,
  loadFixtureEvents,
  type FixtureName,
} from '@/lib/fixtures/testing';
import type { FixtureApi } from '@/lib/fixtures/types';

import { createSceneStore, REPLAY_SPEEDS } from './store';
import { createManualEnv, untilLoaded } from './testing';

const apis: FixtureApi[] = [];
function api(options: Parameters<typeof createTestApi>[0] = {}) {
  const test = createTestApi(options);
  apis.push(test.api);
  return test;
}
afterEach(() => {
  for (const a of apis.splice(0)) a.fixture.dispose();
});

const sessionOf = (name: FixtureName): string => expectedOf(name).sessions[0] ?? '';

async function openReplay(name: FixtureName) {
  const { api: fixtureApi } = api();
  const env = createManualEnv();
  const store = createSceneStore({
    api: fixtureApi,
    sessionId: sessionOf(name),
    mode: 'replay',
    env,
  });
  store.start();
  const loaded = await untilLoaded(store);
  env.advance(1); // the wave computation runs in a timeout
  return { store, env, loaded, api: fixtureApi };
}

describe.each(FIXTURE_NAMES)('replay of %s', (name) => {
  it('loads every event once, with the markers of the landmarks and the waves of the expected.json', async () => {
    const { store, loaded } = await openReplay(name);
    const expected = expectedOf(name);
    expect(loaded.status).toBe('ready');
    expect(loaded.progress).toEqual({ loaded: expected.events, total: expected.events });
    const clock = store.getSnapshot().clock;
    expect(clock.startedAtMs).toBe(Date.parse(expected.first_ts));
    expect(clock.durationMs).toBe(Date.parse(expected.last_ts) - Date.parse(expected.first_ts));
    expect(clock.loadedMs).toBe(clock.durationMs);

    const markers = clock.markers;
    const count = (kind: string) => markers.filter((m) => m.kind === kind).length;
    const events = await loadFixtureEvents(name);
    const internal = events.filter((e) => e.kind === 'agent_start' && e.agent_type === '').length;
    expect(count('spawn')).toBe((expected.kinds.agent_start ?? 0) - internal);
    expect(count('error')).toBe(expected.kinds.tool_error ?? 0);
    expect(count('permission')).toBe(
      (expected.kinds.permission_request ?? 0) + (expected.kinds.question ?? 0),
    );
    expect(count('wave')).toBe(expected.waves.filter((w) => w.end !== null).length);
    expect(markers.every((m, i) => i === 0 || (markers[i - 1]?.atMs ?? 0) <= m.atMs)).toBe(true);
    expect(markers.every((m) => m.atMs >= 0 && m.atMs <= clock.durationMs)).toBe(true);
    for (const m of markers) {
      // app text only, never tool content
      expect(m.label.length).toBeGreaterThan(0);
      expect(m.label).not.toMatch(/\[REDACTED|C:\\/);
    }
    store.stop();
  });

  it('plays from the start to the end at 16x without an invalid state, and stops at the end', async () => {
    const { store, env } = await openReplay(name);
    const first = store.getSnapshot();
    expect(first.clock).toMatchObject({ mode: 'replay', playing: false, positionMs: 0, speed: 1 });
    first.clock.setSpeed(16);
    store.getSnapshot().clock.play();
    expect(env.intervals).toBe(1);

    let last = 0;
    let steps = 0;
    const seen = new Set<string>();
    while (!store.getSnapshot().clock.atEnd) {
      env.advance(33);
      const s = store.getSnapshot();
      expect(s.clock.positionMs).toBeGreaterThanOrEqual(last);
      last = s.clock.positionMs;
      for (const a of s.agents) {
        expect([
          'working',
          'thinking',
          'idle',
          'error',
          'paused',
          'stopped',
          'needs-you',
          'delivered',
        ]).toContain(a.status);
        expect((a.actionText ?? '').length).toBeLessThanOrEqual(60);
        expect((a.balloonText ?? '').length).toBeLessThanOrEqual(28);
        seen.add(a.status);
      }
      steps += 1;
      if (steps > 200_000) throw new Error('the replay never reached the end');
    }
    const end = store.getSnapshot();
    expect(end.clock).toMatchObject({
      playing: false,
      atEnd: true,
      positionMs: end.clock.durationMs,
    });
    expect(end.summary?.sessionStatus).toBe('ended');
    expect(end.events).toHaveLength(expectedOf(name).events);
    expect(seen.has('working')).toBe(true);
    expect(env.intervals).toBe(0);
    // playing again from the end restarts
    end.clock.play();
    expect(store.getSnapshot().clock.positionMs).toBe(0);
    store.stop();
  }, 60_000);

  it('seeking lands on exactly the state of reducing the events up to that instant', async () => {
    const { store } = await openReplay(name);
    const events = await loadFixtureEvents(name);
    const { clock } = store.getSnapshot();
    const redacted = events.map((e) => trustRedacted(e, 'fixture'));
    for (const fraction of [0.07, 0.31, 0.5, 0.74, 0.93, 0.2, 1]) {
      const position = Math.floor(clock.durationMs * fraction);
      store.getSnapshot().clock.seek(position);
      const snapshot = store.getSnapshot();
      const at = clock.startedAtMs + position;
      const count = events.filter((e: NormalizedEvent) => Date.parse(e.ts) <= at).length;
      const truth = deriveSessionView(reduceAll(redacted.slice(0, count)), sessionOf(name), at);
      expect(snapshot.clock.positionMs).toBe(position);
      expect(snapshot.events).toHaveLength(count);
      expect(snapshot.agents.map((a) => [a.key, a.status, a.present])).toEqual(
        (truth?.agents ?? []).map((a) => [a.key, a.status, a.present]),
      );
    }
    // going back works too, and a position beyond the end is clamped
    store.getSnapshot().clock.seek(0);
    // at instant 0 the first event (the session start) is already there
    expect(store.getSnapshot().events).toHaveLength(
      events.filter((e) => e.ts === expectedOf(name).first_ts).length,
    );
    store.getSnapshot().clock.seek(clock.durationMs * 5);
    expect(store.getSnapshot().clock.positionMs).toBe(clock.durationMs);
    store.stop();
  });

  // R29: the scene always has the whole catalog at the desks (`desk:<name>`), so the ids are no longer the keys of the
  // present agents; every id is a desk or translates to a present agent, and every present agent has a scene id.
  it('the engine state follows: the whole team at the desks, ids translated, deliveries and the end of the session', async () => {
    const { store } = await openReplay(name);
    const { clock } = store.getSnapshot();
    store.getSnapshot().clock.seek(Math.floor(clock.durationMs * 0.5));
    const mid = store.getSnapshot();
    expect(mid.engineState).toBeDefined();
    const ids = mid.engineState?.agents.map((a) => a.id) ?? [];
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of AGENT_CATALOG) expect(ids).toContain(`desk:${entry.name}`);
    const inScene = mid.agents.filter((a) => a.present).map((a) => a.key);
    const sceneIds = mid.sceneIds;
    if (sceneIds === undefined) throw new Error('no sceneIds');
    for (const id of ids) {
      const key = sceneIds.toAgent.get(id);
      if (key === undefined) expect(id.startsWith('desk:')).toBe(true);
      else expect(inScene).toContain(key);
    }
    for (const key of inScene) expect(ids).toContain(sceneIds.toScene.get(key));
    expect(mid.sceneRoster?.awake.every((e) => ids.includes(e.key))).toBe(true);
    expect(mid.engineState?.agents[0]).toMatchObject({ id: 'desk:techlead', role: 'techlead' });
    expect(mid.engineState?.ended).toBe(false);
    for (const agent of mid.engineState?.agents ?? []) {
      expect(['techlead', 'lead', 'sub', 'visitor']).toContain(agent.role);
      expect((agent.balloon?.text ?? '').length).toBeLessThanOrEqual(28);
      if (agent.role === 'visitor') expect(agent.area).toBeNull();
    }
    store.getSnapshot().clock.seek(clock.durationMs);
    const end = store.getSnapshot();
    expect(end.engineState?.ended).toBe(true);
    expect(end.engineState?.cues?.some((c) => c.cycles === 2)).toBe(true);
    store.stop();
  });
});

describe('idle gaps', () => {
  it('lists the stretches without events and crosses them in 1 s when asked', async () => {
    const { store, env } = await openReplay('landing-pequena');
    const { clock } = store.getSnapshot();
    const gaps = clock.idleGaps ?? [];
    // the fixture has long stretches of a person thinking between waves
    expect(gaps.length).toBeGreaterThan(0);
    for (const g of gaps) expect(g.toMs - g.fromMs).toBeGreaterThan(30_000);
    expect(clock.skipIdle).toBe(false);
    const gap = gaps[0] ?? { fromMs: 0, toMs: 0 };
    expect(gap.toMs).toBeLessThanOrEqual(clock.durationMs);

    // without the option the head walks the gap at the speed of the replay
    store.getSnapshot().clock.setSpeed(1);
    store.getSnapshot().clock.seek(gap.fromMs + 10);
    store.getSnapshot().clock.play();
    env.advance(1000);
    expect(store.getSnapshot().clock.positionMs).toBeLessThan(gap.fromMs + 2000);

    store.getSnapshot().clock.pause();
    store.getSnapshot().clock.setSkipIdle?.(true);
    expect(store.getSnapshot().clock.skipIdle).toBe(true);
    store.getSnapshot().clock.seek(gap.fromMs + 10);
    store.getSnapshot().clock.play();
    env.advance(1100);
    expect(store.getSnapshot().clock.positionMs).toBeGreaterThanOrEqual(gap.toMs - 1);
    store.stop();
  });
});

describe('replay clock', () => {
  it('speeds snap to 0.5x..16x, pause holds the position, the head waits where the data ends', async () => {
    const { store, env } = await openReplay('landing-pequena');
    const s = store.getSnapshot();
    s.clock.setSpeed(3);
    expect(store.getSnapshot().clock.speed).toBe(2);
    s.clock.setSpeed(100);
    expect(store.getSnapshot().clock.speed).toBe(16);
    s.clock.setSpeed(0.4);
    expect(store.getSnapshot().clock.speed).toBe(0.5);
    expect([...REPLAY_SPEEDS]).toEqual([0.5, 1, 2, 4, 8, 16]);

    s.clock.setSpeed(1);
    s.clock.play();
    env.advance(1000);
    const afterOneSecond = store.getSnapshot().clock.positionMs;
    expect(afterOneSecond).toBeGreaterThanOrEqual(990);
    expect(afterOneSecond).toBeLessThanOrEqual(1100);
    store.getSnapshot().clock.pause();
    env.advance(5000);
    expect(store.getSnapshot().clock.positionMs).toBe(afterOneSecond);
    expect(env.intervals).toBe(0);
    store.stop();
  });

  it('the identity of unchanged agents is kept while the clock moves', async () => {
    const { store, env } = await openReplay('landing-pequena');
    store.getSnapshot().clock.seek(600_000);
    const before = store.getSnapshot().agents;
    store.getSnapshot().clock.setSpeed(0.5);
    store.getSnapshot().clock.play();
    env.advance(100);
    const after = store.getSnapshot().agents;
    expect(after).toBe(before);
    store.stop();
  });

  it('the scene ids and the roster keep their identity between ticks without a change, and follow a real change', async () => {
    const { store, env } = await openReplay('landing-pequena');
    store.getSnapshot().clock.seek(600_000);
    const before = store.getSnapshot();
    expect(before.sceneIds).toBeDefined();
    expect(before.sceneRoster).toBeDefined();
    // a tick that only moves the clock by a few ms: same objects (no re-render of the scene host)
    store.getSnapshot().clock.setSpeed(0.5);
    store.getSnapshot().clock.play();
    env.advance(100);
    const after = store.getSnapshot();
    expect(after.clock.positionMs).not.toBe(before.clock.positionMs);
    expect(after.engineState).toBe(before.engineState);
    expect(after.sceneIds).toBe(before.sceneIds);
    expect(after.sceneRoster).toBe(before.sceneRoster);
    // a jump to the end changes the scene: new values, still the whole catalog asleep or awake
    store.getSnapshot().clock.pause();
    store.getSnapshot().clock.seek(store.getSnapshot().clock.durationMs);
    const end = store.getSnapshot();
    expect(end.engineState).not.toBe(before.engineState);
    const roster = end.sceneRoster;
    expect(roster).toBeDefined();
    expect((roster?.awake.length ?? 0) + (roster?.asleepCount ?? 0)).toBeGreaterThanOrEqual(
      AGENT_CATALOG.length,
    );
    store.stop();
  });

  it('selection is kept and can be cleared; stop() lets start() begin again', async () => {
    const { store, api: fixtureApi } = await openReplay('landing-pequena');
    store.getSnapshot().select('main');
    expect(store.getSnapshot().selectedKey).toBe('main');
    store.getSnapshot().select(null);
    expect(store.getSnapshot().selectedKey).toBeNull();
    store.stop();
    const env = createManualEnv();
    const again = createSceneStore({
      api: fixtureApi,
      sessionId: sessionOf('landing-pequena'),
      mode: 'replay',
      env,
    });
    again.start();
    again.start();
    expect((await untilLoaded(again)).status).toBe('ready');
    again.stop();
  });
});

describe('live mode', () => {
  it('follows the events as they arrive and the clock runs on from the last one', async () => {
    const test = api({ speed: 30, liveStartEvents: 200 });
    await test.api.fixture.ready();
    const env = createManualEnv();
    const store = createSceneStore({
      api: test.api,
      sessionId: sessionOf('produto-medio'),
      mode: 'live',
      env,
    });
    store.start();
    const first = await untilLoaded(store);
    expect(first.status).toBe('ready');
    expect(first.events).toHaveLength(200);
    expect(first.clock).toMatchObject({ mode: 'live', playing: true, speed: 1 });
    const agentsAtStart = first.agents.length;

    await test.clock.advance(600_000);
    // events arrive through onEvents; give the loop a turn for the reducer slice
    const later = store.getSnapshot();
    expect(later.events.length).toBeGreaterThan(200);
    expect(later.agents.length).toBeGreaterThanOrEqual(agentsAtStart);
    expect(later.clock.durationMs).toBeGreaterThan(first.clock.durationMs);
    const lastTs = Date.parse(later.events.at(-1)?.ts ?? '');
    // the live head runs on from the last event at the speed of the fixture clock
    const before = later.clock.positionMs;
    env.advance(1000);
    expect(store.getSnapshot().clock.positionMs).toBeGreaterThanOrEqual(before + 29_000);
    expect(lastTs).toBeGreaterThan(Date.parse(first.events.at(-1)?.ts ?? ''));
    // the controls of the replay do nothing in live mode
    store.getSnapshot().clock.seek(5);
    store.getSnapshot().clock.pause();
    expect(store.getSnapshot().clock.playing).toBe(true);
    store.stop();
    expect(test.clock.pending).toBe(0);
  });

  it('does not lose or repeat an event that arrives while the pages are being read', async () => {
    const test = api({ speed: 600, liveStartEvents: 500 });
    await test.api.fixture.ready();
    const env = createManualEnv();
    const store = createSceneStore({
      api: test.api,
      sessionId: sessionOf('produto-medio'),
      mode: 'live',
      env,
      pageSize: 50,
    });
    store.start();
    // events arrive while the loader is between pages
    const run = untilLoaded(store);
    await test.clock.advance(5_000);
    const loaded = await run;
    await test.clock.advance(5_000);
    const ids = store.getSnapshot().events.map((e) => e.event_id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(loaded.status).toBe('ready');
    store.stop();
  });
});

describe('states', () => {
  it('an unknown session is an error with the problem; a session without events is empty', async () => {
    const test = api({ scenario: { emptySession: true } });
    const unknown = createSceneStore({
      api: test.api,
      sessionId: 'nao-existe-123',
      mode: 'replay',
      env: createManualEnv(),
    });
    unknown.start();
    const error = await untilLoaded(unknown);
    expect(error.status).toBe('error');
    expect(error.problem?.code).toBe('SESSION_NOT_FOUND');
    unknown.stop();

    const empty = createSceneStore({
      api: test.api,
      sessionId: 'empty-0000-session',
      mode: 'replay',
      env: createManualEnv(),
    });
    empty.start();
    const snap = await untilLoaded(empty);
    expect(snap.status).toBe('empty');
    expect(snap.agents).toEqual([]);
    expect(snap.engineState).toBeUndefined();
    empty.stop();
  });

  it('snapshots written by another version of the state are reported (the replay rebuilds from the start)', async () => {
    const { api: fixtureApi } = api();
    const patched = new Proxy(fixtureApi, {
      get(target, prop, receiver) {
        if (prop === 'getReplaySnapshots') {
          return async (input: Parameters<EscritorioApi['getReplaySnapshots']>[0]) => {
            const result = await target.getReplaySnapshots(input);
            return result.ok
              ? {
                  ok: true as const,
                  data: {
                    ...result.data,
                    items: result.data.items.map((s) => ({
                      ...s,
                      stateVersion: OFFICE_STATE_VERSION + 1,
                    })),
                  },
                }
              : result;
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as EscritorioApi;
    const store = createSceneStore({
      api: patched,
      sessionId: sessionOf('landing-pequena'),
      mode: 'replay',
      env: createManualEnv(),
    });
    store.start();
    await untilLoaded(store);
    // A state wait, not a fixed sleep (QA-111): the session read that carries the version settles after the timeline.
    await vi.waitFor(() => {
      expect(store.getSnapshot().oldVersion).toBe(true);
    });
    store.stop();
  });

  it('a timeline that fails midway is an error, not a half session', async () => {
    const { api: fixtureApi } = api();
    let pages = 0;
    const broken = new Proxy(fixtureApi, {
      get(target, prop, receiver) {
        if (prop === 'getSessionTimeline') {
          return async (input: Parameters<EscritorioApi['getSessionTimeline']>[0]) => {
            pages += 1;
            return pages > 2
              ? { ok: false as const, error: problem('HOST_UNAVAILABLE') }
              : target.getSessionTimeline(input);
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as EscritorioApi;
    const store = createSceneStore({
      api: broken,
      sessionId: sessionOf('landing-pequena'),
      mode: 'replay',
      env: createManualEnv(),
      pageSize: 100,
    });
    store.start();
    const snap = await untilLoaded(store);
    expect(snap.status).toBe('error');
    expect(snap.problem?.code).toBe('HOST_UNAVAILABLE');
    store.stop();
  });
});
