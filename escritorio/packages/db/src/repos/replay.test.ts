import type { NormalizedEvent } from '@escritorio/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../client.ts';
import { ingestBatch } from '../ingest/index.ts';
import { counterIds, must } from '../ingest/test-utils.ts';
import { readFixtureEvents } from '../test-support.ts';
import { RepoError } from './errors.ts';
import { loadReplay } from './replay.ts';
import { saveSnapshot } from './snapshots.ts';
import { iterateTimeline } from './timeline.ts';
import { listUserActions } from './user-actions.ts';

// Fixture-sized tests; the machine is shared with other builds, so leave room beyond vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const events = readFixtureEvents('produto-medio');
const sid = must(events[0]).session_id;
const db = openDatabase({ path: ':memory:' });

beforeAll(() => {
  ingestBatch(db, events, { newId: counterIds(), now: () => 1_800_000_000_000 });
});
afterAll(() => {
  db.close();
});

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof RepoError) return error.code;
    throw error;
  }
  return 'NO_ERROR';
}

describe('loadReplay', () => {
  it('returns every event in canonical order, the same as iterateTimeline, for any chunk size', () => {
    const want = [...iterateTimeline(db, { sessionId: sid })];
    for (const chunkSize of [1999, 2000, 2001, 100_000]) {
      const replay = loadReplay(db, sid, { chunkSize });
      expect(replay.events).toEqual(want);
    }
    expect(loadReplay(db, sid).events).toHaveLength(4295);
  });

  it('untilTs cuts inclusively; withPayload: false gives the same events with payload {}', () => {
    const all = loadReplay(db, sid).events;
    const until = must(all[2000]).ts;
    const cut = loadReplay(db, sid, { untilTs: until });
    expect(cut.events.at(-1)?.ts).toBe(until);
    expect(cut.events).toEqual(all.filter((e) => e.ts <= until));
    expect(loadReplay(db, sid, { untilTs: Date.parse(until) }).events).toHaveLength(
      cut.events.length,
    );
    const light = loadReplay(db, sid, { withPayload: false }).events;
    expect(light).toEqual(all.map((e) => ({ ...e, payload: {} })));
  });

  it('lists the snapshots (without state) up to untilTs, or none', () => {
    const all = loadReplay(db, sid, { withPayload: false }).events;
    const seqOf = new Map(
      (
        db.sqlite.prepare('SELECT event_id, seq FROM events').all() as {
          event_id: string;
          seq: number;
        }[]
      ).map((r) => [r.event_id, r.seq]),
    );
    for (const i of [999, 1999, 2999]) {
      saveSnapshot(db, {
        sessionId: sid,
        anchorSeq: must(seqOf.get(must(all[i]).event_id)),
        state: { i },
        stateVersion: 2,
      });
    }
    const replay = loadReplay(db, sid, { withPayload: false });
    expect(replay.snapshots.map((s) => s.eventId)).toEqual(
      [999, 1999, 2999].map((i) => must(all[i]).event_id),
    );
    expect(replay.snapshots[0]).toEqual({
      seq: must(seqOf.get(must(all[999]).event_id)),
      ts: must(all[999]).ts,
      eventId: must(all[999]).event_id,
      stateVersion: 2,
    });
    expect(
      loadReplay(db, sid, { untilTs: must(all[2000]).ts, withPayload: false }).snapshots,
    ).toHaveLength(2);
    expect(loadReplay(db, sid, { snapshots: 'none', withPayload: false }).snapshots).toEqual([]);
  });

  it('typed errors', () => {
    expect(code(() => loadReplay(db, 'sess-inexistente-0001'))).toBe('SESSION_NOT_FOUND');
    expect(code(() => loadReplay(db, sid, { untilTs: 'amanhã' }))).toBe('INVALID_ARGUMENT');
    expect(() => loadReplay(db, sid, { chunkSize: 0 })).toThrow(RangeError);
  });
});

describe('listUserActions', () => {
  let want: NormalizedEvent[] = [];
  beforeAll(() => {
    want = [...iterateTimeline(db, { sessionId: sid })].filter((e) => e.kind === 'user_action');
  });

  it('lists the audit trail in order, metadata only, paged', () => {
    expect(want.length).toBeGreaterThanOrEqual(3);
    const got = [];
    let cursor: string | undefined;
    do {
      const page = listUserActions(db, {
        sessionId: sid,
        limit: 2,
        ...(cursor === undefined ? {} : { cursor }),
      });
      got.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(got.map((r) => r.eventId)).toEqual(want.map((e) => e.event_id));
    for (const [i, record] of got.entries()) {
      const event = must(want[i]);
      expect(Object.keys(record).sort()).toEqual([
        'action',
        'agentId',
        'confirmation',
        'contentSha256',
        'eventId',
        'outcome',
        'ts',
      ]);
      expect(record.ts).toBe(event.ts);
      expect(record.agentId).toBe(event.agent_id ?? null);
      if (event.kind === 'user_action') {
        expect(record).toMatchObject({
          action: event.action,
          outcome: event.outcome,
          confirmation: event.confirmation,
        });
        expect(record.contentSha256).toBe(event.content_sha256 ?? null);
      }
    }
  });

  it('typed errors', () => {
    expect(code(() => listUserActions(db, { sessionId: 'sess-inexistente-0001' }))).toBe(
      'SESSION_NOT_FOUND',
    );
    expect(code(() => listUserActions(db, { sessionId: sid, cursor: 'x' }))).toBe('INVALID_CURSOR');
  });
});
