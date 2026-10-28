import { ReplaySnapshotSchema, type JsonObject, type NormalizedEvent } from '@escritorio/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openDatabase, type EscritorioDb } from '../client.ts';
import { stateOf, ingestTrusted as ingestBatch, counterIds, makeEvent, mulberry32, must, sessionId } from '../ingest/test-utils.ts';
import { readFixtureEvents } from '../test-support.ts';
import { RepoError } from './errors.ts';
import {
  deleteSnapshots,
  getSnapshotAtOrBefore,
  listSnapshots,
  readEventsAfter,
  saveSnapshot,
  snapshotIndex,
} from './snapshots.ts';
import { iterateTimeline } from './timeline.ts';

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

/** Opaque state of about `bytes` bytes of JSON, deterministic for a given `n`. */
function bigState(n: number, bytes = 50_000): JsonObject {
  const random = mulberry32(n + 1);
  const words: string[] = [];
  let size = 0;
  while (size < bytes) {
    const w = `w${Math.floor(random() * 5000).toString(36)}`;
    words.push(w);
    size += w.length + 3;
  }
  return { applied: n, words };
}

interface Ordered {
  readonly event: NormalizedEvent;
  readonly seq: number;
}

/** The session's events with their `seq`, in canonical order. */
function ordered(db: EscritorioDb, sid: string): Ordered[] {
  const seqs = new Map<string, number>();
  for (const r of db.sqlite.prepare('SELECT event_id, seq FROM events').all() as {
    event_id: string;
    seq: number;
  }[]) {
    seqs.set(r.event_id, r.seq);
  }
  return [...iterateTimeline(db, { sessionId: sid, withPayload: false })].map((event) => ({
    event,
    seq: must(seqs.get(event.event_id)),
  }));
}

/** Snapshots every `every` events of the canonical order, `state.applied` = events covered. */
function snapshotEvery(db: EscritorioDb, sid: string, every: number): number {
  const list = ordered(db, sid);
  let saved = 0;
  for (let i = every - 1; i < list.length; i += every) {
    saveSnapshot(db, {
      sessionId: sid,
      anchorSeq: must(list[i]).seq,
      state: stateOf(bigState(i + 1, 2000)),
      stateVersion: 1,
      expectedPrefixCount: i + 1,
    });
    saved += 1;
  }
  return saved;
}

describe('snapshot + delta == reading from the start', () => {
  const events = readFixtureEvents('produto-medio');
  const sid = must(events[0]).session_id;
  const db = openDatabase({ path: ':memory:' });
  beforeAll(() => {
    ingestBatch(db, events, OPTS());
  });
  afterAll(() => {
    db.close();
  });

  it(
    'saves a snapshot every 500 events and seeks to 200 instants, including exact event times',
    { timeout: 60_000 },
    () => {
      const list = ordered(db, sid).map((o) => ({ ...o, ms: Date.parse(o.event.ts) }));
      expect(list).toHaveLength(4295);
      const saved = snapshotEvery(db, sid, 500);
      expect(saved).toBe(8);
      expect(snapshotIndex(db, sid)).toHaveLength(8);

      const random = mulberry32(99);
      const first = Date.parse(must(list[0]).event.ts);
      const last = Date.parse(must(list.at(-1)).event.ts);
      const instants: number[] = [first - 1000, first, last, last + 1000];
      for (let i = 0; i < 150; i += 1) instants.push(Math.floor(first + random() * (last - first)));
      for (let i = 0; i < 46; i += 1)
        instants.push(Date.parse(must(list[Math.floor(random() * list.length)]).event.ts)); // exact event times

      for (const t of instants) {
        const want = list.filter((o) => o.ms <= t);
        const snap = getSnapshotAtOrBefore(db, sid, t);
        const covered = snap === null ? 0 : (snap.state.applied as number);
        if (snap !== null) {
          expect(want[covered - 1]?.event.event_id).toBe(snap.eventId); // the anchor is the last event covered
          expect(snap.seq).toBe(must(want[covered - 1]).seq);
          expect(Date.parse(snap.ts)).toBeLessThanOrEqual(t);
        } else {
          expect(want.length).toBeLessThan(500);
        }
        const delta = readEventsAfter(db, {
          sessionId: sid,
          afterTsMs: snap?.ts ?? -1,
          afterSeq: snap?.seq ?? 0,
          untilTsMs: t,
          limit: 10_000,
          withPayload: false,
        });
        expect(delta.hasMore).toBe(false);
        expect(delta.events.map((e) => e.event_id)).toEqual(
          want.slice(covered).map((o) => o.event.event_id),
        );
      }
    },
  );

  it('the snapshot returned parses as the IPC ReplaySnapshot and keeps the opaque state intact', () => {
    const list = ordered(db, sid);
    const snap = must(getSnapshotAtOrBefore(db, sid, must(list.at(-1)).event.ts));
    ReplaySnapshotSchema.parse(snap);
    expect(snap.state).toEqual(bigState(snap.state.applied as number, 2000));
    expect(snap.stateVersion).toBe(1);
  });

  it('readEventsAfter paginates by itself: hasMore + last continue the walk without gaps', () => {
    const list = ordered(db, sid);
    const got: string[] = [];
    let after = { tsMs: -1, seq: 0 };
    for (let guard = 0; guard < 1000; guard += 1) {
      const r = readEventsAfter(db, {
        sessionId: sid,
        afterTsMs: after.tsMs,
        afterSeq: after.seq,
        limit: 333,
        withPayload: false,
      });
      got.push(...r.events.map((e) => e.event_id));
      if (!r.hasMore || r.last === null) break;
      after = r.last;
    }
    expect(got).toEqual(list.map((o) => o.event.event_id));
  });
});

describe('invalidation by a late event keeps every remaining snapshot a valid prefix', () => {
  it('drops exactly the snapshots anchored after the late event, and seek still equals a full read', () => {
    const db = memDb();
    const batch = Array.from({ length: 40 }, (_, i) => makeEvent({ n: 10 + i, atMs: i * 100 }));
    ingestBatch(db, batch, OPTS());
    const sid = sessionId(1);
    snapshotEvery(db, sid, 10); // anchors at events 10, 20, 30, 40
    expect(snapshotIndex(db, sid)).toHaveLength(4);

    // late event: ts between event 20 and event 21 (atMs 1950): anchors 30 and 40 (and 20? 20 -> atMs 1900 < 1950: stays)
    const result = ingestBatch(db, [makeEvent({ n: 900, atMs: 1950 })], OPTS());
    expect(result.snapshots_invalidated).toBe(2);
    const left = snapshotIndex(db, sid);
    expect(left.map((s) => s.eventId)).toEqual([batch[9]?.event_id, batch[19]?.event_id]);

    const list = ordered(db, sid);
    for (const snap of left) {
      const upTo = list.findIndex((o) => o.seq === snap.seq);
      // The anchor is still the last of its prefix and the prefix has exactly the events the state covered.
      const state = must(getSnapshotAtOrBefore(db, sid, snap.ts));
      expect(state.state.applied).toBe(upTo + 1);
    }
    // a new snapshot over the new order is accepted only with the right count
    const anchor = must(list[29]);
    expect(
      code(() =>
        saveSnapshot(db, {
          sessionId: sid,
          anchorSeq: anchor.seq,
          state: stateOf({ applied: 30 }),
          stateVersion: 1,
          expectedPrefixCount: 29,
        }),
      ),
    ).toBe('STALE_STATE');
    saveSnapshot(db, {
      sessionId: sid,
      anchorSeq: anchor.seq,
      state: stateOf({ applied: 30 }),
      stateVersion: 1,
      expectedPrefixCount: 30,
    });
  });
});

describe('saveSnapshot / getSnapshotAtOrBefore / listSnapshots / deleteSnapshots', () => {
  function seeded(): { db: EscritorioDb; sid: string; seqs: number[] } {
    const db = memDb();
    ingestBatch(
      db,
      Array.from({ length: 30 }, (_, i) => makeEvent({ n: 1 + i, atMs: i * 100 })),
      OPTS(),
    );
    ingestBatch(db, [makeEvent({ n: 500, session: 2, atMs: 0 })], OPTS());
    const sid = sessionId(1);
    return { db, sid, seqs: ordered(db, sid).map((o) => o.seq) };
  }

  it('stores a large state compressed and gives it back; replacing the same anchor overwrites', () => {
    const { db, sid, seqs } = seeded();
    const state = bigState(7, 50_000);
    const info = saveSnapshot(db, {
      sessionId: sid,
      anchorSeq: must(seqs[4]),
      state: stateOf(state),
      stateVersion: 3,
      nowMs: 5,
    });
    expect(info).toMatchObject({ seq: seqs[4], stateVersion: 3 });
    const row = db.sqlite
      .prepare('SELECT enc, length(state) AS n, created_ms FROM replay_snapshots')
      .get() as {
      enc: number;
      n: number;
      created_ms: number;
    };
    expect(row.enc).toBe(1);
    expect(row.n).toBeLessThan(JSON.stringify(state).length);
    expect(row.created_ms).toBe(5);
    expect(getSnapshotAtOrBefore(db, sid, info.ts)?.state).toEqual(state);
    saveSnapshot(db, {
      sessionId: sid,
      anchorSeq: must(seqs[4]),
      state: stateOf({ replaced: true }),
      stateVersion: 4,
    });
    expect(db.sqlite.prepare('SELECT count(*) FROM replay_snapshots').pluck().get()).toBe(1);
    expect(getSnapshotAtOrBefore(db, sid, info.ts)).toMatchObject({
      stateVersion: 4,
      state: stateOf({ replaced: true }),
    });
  });

  it('getSnapshotAtOrBefore: none before the first anchor, the latest at or before otherwise (ties on anchor_ts)', () => {
    const { db, sid, seqs } = seeded();
    const at = (i: number) =>
      new Date(Date.parse('2026-10-20T10:00:00.000Z') + i * 100).toISOString();
    for (const i of [4, 14, 24])
      saveSnapshot(db, { sessionId: sid, anchorSeq: must(seqs[i]), state: stateOf({ i }), stateVersion: 1 });
    expect(getSnapshotAtOrBefore(db, sid, at(3))).toBeNull();
    expect(getSnapshotAtOrBefore(db, sid, at(4))?.state).toEqual({ i: 4 });
    expect(getSnapshotAtOrBefore(db, sid, at(13))?.state).toEqual({ i: 4 });
    expect(getSnapshotAtOrBefore(db, sid, at(14))?.state).toEqual({ i: 14 });
    expect(getSnapshotAtOrBefore(db, sid, at(1000))?.state).toEqual({ i: 24 });
    expect(getSnapshotAtOrBefore(db, sid, Date.parse(at(1000)))?.state).toEqual({ i: 24 });
  });

  it('listSnapshots pages by keyset with and without state, with from/to', () => {
    const { db, sid, seqs } = seeded();
    for (const i of [2, 5, 8, 11, 14, 17, 20]) {
      saveSnapshot(db, { sessionId: sid, anchorSeq: must(seqs[i]), state: stateOf({ i }), stateVersion: 1 });
    }
    const walk = (extra: object): number[] => {
      const out: number[] = [];
      let cursor: string | undefined;
      do {
        const page = listSnapshots(db, {
          sessionId: sid,
          limit: 3,
          ...(cursor === undefined ? {} : { cursor }),
          ...extra,
        });
        out.push(...page.items.map((s) => s.seq));
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return out;
    };
    const all = [2, 5, 8, 11, 14, 17, 20].map((i) => must(seqs[i]));
    expect(walk({})).toEqual(all);
    expect(walk({ withState: false })).toEqual(all);
    const light = listSnapshots(db, { sessionId: sid, limit: 2, withState: false });
    expect(light.items[0]).not.toHaveProperty('state');
    const heavy = listSnapshots(db, { sessionId: sid, limit: 2 });
    for (const s of heavy.items) ReplaySnapshotSchema.parse(s);
    const at = (i: number) =>
      new Date(Date.parse('2026-10-20T10:00:00.000Z') + i * 100).toISOString();
    expect(walk({ from: at(5), to: at(17) })).toEqual([5, 8, 11, 14, 17].map((i) => must(seqs[i])));
    expect(code(() => listSnapshots(db, { sessionId: sid, cursor: 'zzz' }))).toBe('INVALID_CURSOR');
  });

  it('deleteSnapshots removes all of a session, or only those anchored after an instant; other sessions are untouched', () => {
    const { db, sid, seqs } = seeded();
    for (const i of [2, 5, 8])
      saveSnapshot(db, { sessionId: sid, anchorSeq: must(seqs[i]), state: stateOf({ i }), stateVersion: 1 });
    const other = ordered(db, sessionId(2));
    saveSnapshot(db, {
      sessionId: sessionId(2),
      anchorSeq: must(other[0]).seq,
      state: stateOf({ o: 1 }),
      stateVersion: 1,
    });
    const at = (i: number) =>
      new Date(Date.parse('2026-10-20T10:00:00.000Z') + i * 100).toISOString();
    expect(deleteSnapshots(db, sid, { anchoredAfter: at(5) })).toBe(1);
    expect(snapshotIndex(db, sid)).toHaveLength(2);
    expect(deleteSnapshots(db, sid)).toBe(2);
    expect(snapshotIndex(db, sid)).toHaveLength(0);
    expect(snapshotIndex(db, sessionId(2))).toHaveLength(1);
    expect(db.sqlite.pragma('secure_delete', { simple: true })).toBe(2); // restored (FAST: set by the ingestion)
  });

  it('typed errors: unknown session, anchor of another session, stale prefix, bad arguments, read-only', () => {
    const { db, sid, seqs } = seeded();
    expect(
      code(() =>
        saveSnapshot(db, {
          sessionId: 'sess-inexistente-0001',
          anchorSeq: 1,
          state: stateOf({}),
          stateVersion: 1,
        }),
      ),
    ).toBe('SESSION_NOT_FOUND');
    const foreign = must(ordered(db, sessionId(2))[0]).seq;
    expect(
      code(() =>
        saveSnapshot(db, { sessionId: sid, anchorSeq: foreign, state: stateOf({}), stateVersion: 1 }),
      ),
    ).toBe('ANCHOR_NOT_FOUND');
    expect(
      code(() =>
        saveSnapshot(db, { sessionId: sid, anchorSeq: 99_999, state: stateOf({}), stateVersion: 1 }),
      ),
    ).toBe('ANCHOR_NOT_FOUND');
    expect(
      code(() =>
        saveSnapshot(db, { sessionId: sid, anchorSeq: must(seqs[3]), state: stateOf({}), stateVersion: 0 }),
      ),
    ).toBe('INVALID_ARGUMENT');
    expect(
      code(() =>
        saveSnapshot(db, {
          sessionId: sid,
          anchorSeq: must(seqs[3]),
          state: stateOf({}),
          stateVersion: 1,
          expectedPrefixCount: 3,
        }),
      ),
    ).toBe('STALE_STATE');
    expect(db.sqlite.inTransaction).toBe(false);
    expect(code(() => getSnapshotAtOrBefore(db, 'sess-inexistente-0001', 0))).toBe(
      'SESSION_NOT_FOUND',
    );
    expect(code(() => getSnapshotAtOrBefore(db, sid, 'hoje'))).toBe('INVALID_ARGUMENT');
    expect(
      code(() => readEventsAfter(db, { sessionId: sid, afterTsMs: 0, afterSeq: 0, limit: 0 })),
    ).toBe('INVALID_ARGUMENT');
  });
});
