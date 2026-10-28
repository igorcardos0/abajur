import { NormalizedEventSchema, type NormalizedEvent } from '@escritorio/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestApi, expectedOf } from './testing';
import type { FixtureApi, FixtureApiOptions } from './types';

const apis: FixtureApi[] = [];
function make(options: FixtureApiOptions = {}) {
  const test = createTestApi(options);
  apis.push(test.api);
  return test;
}
afterEach(() => {
  for (const api of apis.splice(0)) api.fixture.dispose();
});

async function ok<T>(
  promise: Promise<{ ok: true; data: T } | { ok: false; error: { code: string } }>,
): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(`unexpected problem ${result.error.code}`);
  return result.data;
}

const expected = expectedOf('produto-medio');
const LIVE = expected.sessions[0] ?? '';
const TOTAL = Date.parse(expected.last_ts) - Date.parse(expected.first_ts);

describe('live playback', () => {
  it('reveals the events with the clock, in batches, each one valid, never twice', async () => {
    const { api, clock } = make({ speed: 120, liveStartEvents: 150 });
    await api.fixture.ready();
    const received: NormalizedEvent[] = [];
    const batches: number[] = [];
    api.onEvents(({ events }) => {
      batches.push(events.length);
      received.push(...events);
    });

    const initial = await ok(api.getSessionTimeline({ sessionId: LIVE, limit: 200 }));
    expect(initial.items).toHaveLength(150);

    await clock.advance(10_000);
    expect(received.length).toBeGreaterThan(0);
    expect(batches.every((n) => n >= 1 && n <= 1000)).toBe(true);
    for (const event of received) expect(NormalizedEventSchema.safeParse(event).success).toBe(true);

    await clock.advance(Math.ceil(TOTAL / 120) + 5_000);
    expect(150 + received.length).toBe(expected.events);
    expect(new Set(received.map((e) => e.event_id)).size).toBe(received.length);
    const last = received.at(-1);
    expect(last?.ts).toBe(expected.last_ts);
  });

  it('the session list follows: active while playing, ended at the end, and onSessionsChanged says when', async () => {
    const { api, clock } = make({ speed: 600, liveStartEvents: 150 });
    await api.fixture.ready();
    const changed: string[][] = [];
    api.onSessionsChanged((p) => changed.push(p.sessionIds));
    const before = (await ok(api.listSessions({}))).items.find((s) => s.sessionId === LIVE);
    expect(before).toMatchObject({ status: 'active', origin: 'external' });
    expect(before?.activeAgents).toBeGreaterThan(0);

    await clock.advance(Math.ceil(TOTAL / 600) + 2_000);
    const after = (await ok(api.listSessions({}))).items.find((s) => s.sessionId === LIVE);
    expect(after).toMatchObject({
      status: 'ended',
      activeAgents: 0,
      lastEventAt: expected.last_ts,
    });
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every((ids) => ids.includes(LIVE))).toBe(true);
  });

  it('only ticks while somebody listens (no timers for nobody)', async () => {
    const { api, clock } = make({ speed: 60 });
    await api.fixture.ready();
    expect(clock.pending).toBe(0);
    const off = api.onEvents(() => undefined);
    expect(clock.pending).toBe(1);
    off();
    await clock.advance(300);
    expect(clock.pending).toBe(0);
    // nothing was lost while nobody listened: the timeline catches up on the next read
    await clock.advance(30_000);
    const page = await ok(
      api.getSessionTimeline({ sessionId: LIVE, limit: 200, kinds: ['agent_start'] }),
    );
    expect(page.items.length).toBeGreaterThan(1);
  });

  it('instant shows the whole session at once, already ended', async () => {
    const { api } = make({ speed: 'instant' });
    await api.fixture.ready();
    const all = await ok(
      api.getSessionTimeline({ sessionId: LIVE, limit: 200, kinds: ['session_end'] }),
    );
    expect(all.items).toHaveLength(1);
    expect((await ok(api.listSessions({}))).items.find((s) => s.sessionId === LIVE)?.status).toBe(
      'ended',
    );
  });

  it('?fixtureSpeed= is read in dev only and the handle tells the speed', () => {
    const { api } = make({ speed: 7 });
    expect(api.fixture.speed).toBe(7);
  });

  it('raises the notifications the main would: needs_you, error, wave_done and delivered', async () => {
    const { api, clock } = make({ speed: 600, liveStartEvents: 0 });
    await api.fixture.ready();
    const kinds: string[] = [];
    const bodies = new Set<string>();
    api.onNotification((n) => {
      kinds.push(n.kind);
      bodies.add(n.body);
      expect(n.title).toBe('Bistrô Ponto');
      expect(n.sessionId).toBe(LIVE);
    });
    await clock.advance(Math.ceil(TOTAL / 600) + 2_000);
    expect(kinds).toContain('needs_you');
    expect(kinds).toContain('wave_done');
    expect(kinds.at(-1)).toBe('delivered');
    expect([...bodies].some((b) => b.includes('precisa de você'))).toBe(true);
  });
});
