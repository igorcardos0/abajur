import { NormalizedEventSchema, type NormalizedEvent } from '@escritorio/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openDatabase, type EscritorioDb } from '../client.ts';
import {
  ingestTrusted as ingestBatch,
  BASE_TS,
  counterIds,
  eventId,
  makeEvent,
  must,
  sessionId,
} from '../ingest/test-utils.ts';
import { readFixtureEvents } from '../test-support.ts';
import { decodeCursor, encodeCursor, pageLimit } from './cursor.ts';
import { RepoError } from './errors.ts';
import { countEvents, iterateTimeline, readTimelinePage } from './timeline.ts';

// Fixture-sized tests; the machine is shared with other builds, so leave room beyond vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const opened: EscritorioDb[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

function memDb(): EscritorioDb {
  const db = openDatabase({ path: ':memory:' });
  opened.push(db);
  return db;
}

const OPTS = () => ({ newId: counterIds(), now: () => 1_800_000_000_000 });

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof RepoError) return error.code;
    throw error;
  }
  return 'NO_ERROR';
}

/** Every page of the timeline, following `nextCursor`. */
function allPages(
  db: EscritorioDb,
  sid: string,
  limit: number,
  extra: object = {},
): NormalizedEvent[] {
  const out: NormalizedEvent[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 100_000; guard += 1) {
    const page = readTimelinePage(db, {
      sessionId: sid,
      limit,
      ...(cursor === undefined ? {} : { cursor }),
      ...extra,
    });
    expect(page.items.length).toBeLessThanOrEqual(limit);
    out.push(...page.items);
    if (page.nextCursor === null) return out;
    expect(page.items).toHaveLength(limit); // a page is full unless it is the last
    cursor = page.nextCursor;
  }
  throw new Error('pagination did not end');
}

describe('cursor', () => {
  it('round-trips, matches the IPC pattern and refuses foreign or forged cursors', () => {
    const c = encodeCursor('t', 1_792_411_200_123, 98_765);
    expect(c).toMatch(/^[A-Za-z0-9_-]{1,512}$/);
    expect(decodeCursor('t', c)).toEqual([1_792_411_200_123, 98_765]);
    expect(code(() => decodeCursor('s', c))).toBe('INVALID_CURSOR'); // another listing's cursor
    for (const bad of [
      '',
      '!!!',
      'AAAA',
      'x'.repeat(600),
      encodeCursor('t', 1, 2) + '=',
      'dDEuNS4y',
    ]) {
      expect(code(() => decodeCursor('t', bad))).toBe('INVALID_CURSOR');
    }
    // not canonical: decodes to a valid body but is spelled differently
    expect(
      code(() => decodeCursor('t', Buffer.from('t1.2 ', 'latin1').toString('base64url'))),
    ).toBe('INVALID_CURSOR');
  });

  it('pageLimit: default 50, clamped to 200, rejects non-positive and non-integers', () => {
    expect(pageLimit(undefined)).toBe(50);
    expect(pageLimit(7)).toBe(7);
    expect(pageLimit(5000)).toBe(200);
    for (const bad of [0, -1, 1.5, Number.NaN])
      expect(code(() => pageLimit(bad))).toBe('INVALID_ARGUMENT');
  });
});

describe('readTimelinePage / iterateTimeline on the produto-medio fixture', () => {
  const events = readFixtureEvents('produto-medio');
  const db = openDatabase({ path: ':memory:' });
  const sid = must(events[0]).session_id;
  let expected: NormalizedEvent[] = [];
  beforeAll(() => {
    ingestBatch(db, events, OPTS());
    expected = [...iterateTimeline(db, { sessionId: sid })];
  });
  afterAll(() => {
    db.close();
  });

  it('has the stored events, in canonical order, all valid NormalizedEvent', () => {
    expect(expected).toHaveLength(4295);
    for (let i = 1; i < expected.length; i += 1) {
      expect(Date.parse(must(expected[i]).ts)).toBeGreaterThanOrEqual(
        Date.parse(must(expected[i - 1]).ts),
      );
    }
    for (const e of expected) NormalizedEventSchema.parse(e);
    // the main thread has no agent_id
    expect(expected.some((e) => e.agent_id === undefined)).toBe(true);
    expect(countEvents(db, { sessionId: sid })).toBe(4295);
  });

  it.each([1, 7, 200])(
    'paging with limit %i returns exactly the sequence of iterateTimeline',
    (limit) => {
      const paged = allPages(db, sid, limit);
      expect(paged.map((e) => e.event_id)).toEqual(expected.map((e) => e.event_id));
      expect(paged).toEqual(expected);
    },
    60_000,
  );

  it('iterateTimeline gives the same sequence for any chunk size', () => {
    for (const chunkSize of [1, 13, 4295, 9999]) {
      const ids = [...iterateTimeline(db, { sessionId: sid, chunkSize })].map((e) => e.event_id);
      expect(ids).toEqual(expected.map((e) => e.event_id));
    }
  });

  it('filters: kinds, agentId (agent / null = main thread), from/to inclusive, and combinations', () => {
    const kinds = ['user_action', 'permission_request'];
    const byKind = allPages(db, sid, 200, { kinds });
    expect(byKind.map((e) => e.event_id)).toEqual(
      expected.filter((e) => kinds.includes(e.kind)).map((e) => e.event_id),
    );
    expect(byKind.length).toBeGreaterThan(0);
    expect(countEvents(db, { sessionId: sid, kinds })).toBe(byKind.length);

    const main = allPages(db, sid, 200, { agentId: null });
    expect(main.map((e) => e.event_id)).toEqual(
      expected.filter((e) => e.agent_id === undefined).map((e) => e.event_id),
    );
    expect(main.length).toBeGreaterThan(10);
    const agentId = must(expected.find((e) => e.agent_id !== undefined)?.agent_id);
    const one = allPages(db, sid, 50, { agentId });
    expect(one.map((e) => e.event_id)).toEqual(
      expected.filter((e) => e.agent_id === agentId).map((e) => e.event_id),
    );
    expect(countEvents(db, { sessionId: sid, agentId })).toBe(one.length);
    expect(countEvents(db, { sessionId: sid, agentId: null })).toBe(main.length);
    // an agent that never appeared: empty page, no error
    expect(readTimelinePage(db, { sessionId: sid, agentId: 'nao-existe' })).toEqual({
      items: [],
      nextCursor: null,
    });

    const from = must(expected[1000]).ts;
    const to = must(expected[1999]).ts;
    const window = allPages(db, sid, 100, { from, to });
    const want = expected.filter((e) => e.ts >= from && e.ts <= to);
    expect(window.map((e) => e.event_id)).toEqual(want.map((e) => e.event_id));
    // epoch milliseconds are accepted too, and the bounds are inclusive
    expect(countEvents(db, { sessionId: sid, from: Date.parse(from), to: Date.parse(to) })).toBe(
      want.length,
    );
    expect(window.at(0)?.ts).toBe(from);
    expect(window.at(-1)?.ts).toBe(to);

    const combo = allPages(db, sid, 25, {
      agentId,
      kinds: ['tool_start', 'tool_end'],
      from,
      to: must(expected.at(-1)).ts,
    });
    expect(combo.map((e) => e.event_id)).toEqual(
      expected
        .filter(
          (e) =>
            e.agent_id === agentId &&
            (e.kind === 'tool_start' || e.kind === 'tool_end') &&
            e.ts >= from,
        )
        .map((e) => e.event_id),
    );
    expect(readTimelinePage(db, { sessionId: sid, kinds: [] })).toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it('withPayload: false returns the same events with payload {} and does not read payload rows', () => {
    const light = allPages(db, sid, 200, { withPayload: false });
    expect(light).toHaveLength(expected.length);
    for (let i = 0; i < light.length; i += 1) {
      const full = must(expected[i]);
      expect(must(light[i])).toEqual({ ...full, payload: {} });
    }
    for (const e of light.slice(0, 50)) NormalizedEventSchema.parse(e);
    const viaIterator = [...iterateTimeline(db, { sessionId: sid, withPayload: false })];
    expect(viaIterator).toEqual(light);
  });

  it('user_action events come back with their action, outcome and confirmation', () => {
    const actions = expected.filter((e) => e.kind === 'user_action');
    expect(actions.length).toBeGreaterThan(0);
    for (const a of actions) {
      expect(a).toMatchObject({
        source: 'app',
        action: expect.any(String) as string,
        outcome: expect.any(String) as string,
      });
    }
  });

  it('errors are typed: unknown session, bad cursor, bad kind, bad instant, bad limit', () => {
    expect(code(() => readTimelinePage(db, { sessionId: 'sess-inexistente-0001' }))).toBe(
      'SESSION_NOT_FOUND',
    );
    expect(code(() => readTimelinePage(db, { sessionId: sid, cursor: 'lixo' }))).toBe(
      'INVALID_CURSOR',
    );
    expect(
      code(() => readTimelinePage(db, { sessionId: sid, cursor: encodeCursor('s', 1, 2) })),
    ).toBe('INVALID_CURSOR');
    expect(code(() => readTimelinePage(db, { sessionId: sid, kinds: ['bogus'] }))).toBe(
      'INVALID_ARGUMENT',
    );
    expect(code(() => readTimelinePage(db, { sessionId: sid, from: 'ontem' }))).toBe(
      'INVALID_ARGUMENT',
    );
    expect(code(() => readTimelinePage(db, { sessionId: sid, limit: 0 }))).toBe('INVALID_ARGUMENT');
    expect(code(() => iterateTimeline(db, { sessionId: 'sess-inexistente-0001' }))).toBe(
      'SESSION_NOT_FOUND',
    ); // eager
    expect(readTimelinePage(db, { sessionId: sid, limit: 100_000 }).items).toHaveLength(200); // clamped
  });
});

describe('keyset pagination with equal timestamps', () => {
  it('50 events in the same millisecond, pages of 7: no repeat, no skip, ordered by seq', () => {
    const db = memDb();
    const batch = Array.from({ length: 50 }, (_, i) =>
      makeEvent({ n: 100 + i, atMs: 500, payload: { i } }),
    );
    ingestBatch(db, batch, OPTS());
    const ids = allPages(db, sessionId(1), 7).map((e) => e.event_id);
    expect(ids).toEqual(batch.map((e) => e.event_id)); // seq order = arrival order
    expect(new Set(ids).size).toBe(50);
  });

  it('a cursor stays valid while the ingestion adds events (later ones appear, nothing repeats)', () => {
    const db = memDb();
    ingestBatch(
      db,
      Array.from({ length: 10 }, (_, i) => makeEvent({ n: 200 + i, atMs: i * 10 })),
      OPTS(),
    );
    const first = readTimelinePage(db, { sessionId: sessionId(1), limit: 4 });
    // an event at the end and one in the middle of what was already read arrive now
    ingestBatch(db, [makeEvent({ n: 300, atMs: 1000 }), makeEvent({ n: 301, atMs: 15 })], OPTS());
    const rest: NormalizedEvent[] = [];
    let cursor = first.nextCursor;
    while (cursor !== null) {
      const page = readTimelinePage(db, { sessionId: sessionId(1), limit: 4, cursor });
      rest.push(...page.items);
      cursor = page.nextCursor;
    }
    const seen = [...first.items, ...rest].map((e) => e.event_id);
    expect(new Set(seen).size).toBe(seen.length); // nothing twice
    expect(seen).toContain(eventId(300)); // the new tail is read
    expect(seen).not.toContain(eventId(301)); // the late one sorts before the cursor: not delivered by this walk
    // a fresh walk sees everything, in order
    expect(allPages(db, sessionId(1), 4).map((e) => e.event_id)).toHaveLength(12);
  });

  it('events of other sessions never leak into a session timeline', () => {
    const db = memDb();
    ingestBatch(
      db,
      [
        makeEvent({ session: 1, atMs: 0 }),
        makeEvent({ session: 2, atMs: 5 }),
        makeEvent({ session: 1, atMs: 10 }),
      ],
      OPTS(),
    );
    expect(allPages(db, sessionId(1), 50).map((e) => e.session_id)).toEqual([
      sessionId(1),
      sessionId(1),
    ]);
    expect(allPages(db, sessionId(2), 50)).toHaveLength(1);
    expect(BASE_TS).toBeGreaterThan(0);
  });
});

describe('R29: a hosted session hides the hook copies of the main-thread lifecycle', () => {
  it('keeps the SDK prompt/stop and the hook tools of the subagents; an external session keeps everything', () => {
    const db = memDb();
    const hosted = sessionId(7);
    must(
      ingestBatch(
        db,
        [
          makeEvent({ kind: 'session_start', source: 'sdk', session_id: hosted, atMs: 1 }),
          makeEvent({ kind: 'session_start', source: 'hook', session_id: hosted, atMs: 2 }),
          makeEvent({ kind: 'prompt', source: 'sdk', session_id: hosted, atMs: 3 }),
          makeEvent({ kind: 'prompt', source: 'hook', session_id: hosted, atMs: 4 }),
          makeEvent({
            kind: 'tool_start',
            source: 'hook',
            session_id: hosted,
            agent_id: 'sub1',
            atMs: 5,
          }),
          makeEvent({ kind: 'stop', source: 'hook', session_id: hosted, atMs: 6 }),
          makeEvent({ kind: 'stop', source: 'sdk', session_id: hosted, atMs: 7 }),
        ],
        OPTS(),
      ),
    );
    const kinds = allPages(db, hosted, 50).map((e) => `${e.source}:${e.kind}`);
    expect(kinds).toEqual(['sdk:session_start', 'sdk:prompt', 'hook:tool_start', 'sdk:stop']);
    expect(countEvents(db, { sessionId: hosted })).toBe(4);

    const external = sessionId(8);
    must(
      ingestBatch(
        db,
        [
          makeEvent({ kind: 'prompt', source: 'hook', session_id: external, atMs: 1 }),
          makeEvent({ kind: 'stop', source: 'hook', session_id: external, atMs: 2 }),
        ],
        OPTS(),
      ),
    );
    expect(allPages(db, external, 50).map((e) => e.kind)).toEqual(['prompt', 'stop']);
  });
});
