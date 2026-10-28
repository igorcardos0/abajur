import { describe, expect, it } from 'vitest';
import { dedupAdd, dedupHas, emptyDedupSet, fnv1a32, isDedupSet } from './dedup.ts';
import {
  buildSeekIndex,
  createOfficeState,
  createSnapshot,
  OfficeSnapshotError,
  OFFICE_SNAPSHOT_FORMAT,
  OFFICE_STATE_VERSION,
  reduceAll,
  restoreSnapshot,
  seek,
  type OfficeState,
} from './index.ts';
import { ev } from './test-utils/events.ts';
import { delegate, techleadStart } from './test-utils/office.ts';

const EVENTS = [
  ...techleadStart(),
  ...delegate(2_000, undefined, undefined, 'a1111111111111111', 'lead-qa'),
  ev('agent_start', 2_500, { agent_id: '__proto__', agent_type: 'Explore' }),
  ev('stop', 3_000),
];

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof OfficeSnapshotError ? error.code : 'OTHER';
  }
}

function mutated(change: (state: Record<string, unknown>) => void): unknown {
  const snapshot = JSON.parse(JSON.stringify(createSnapshot(reduceAll(EVENTS)))) as {
    state: Record<string, unknown>;
  };
  change(snapshot.state);
  return snapshot;
}

describe('createSnapshot / restoreSnapshot', () => {
  it('round-trips through JSON with the format version and the position', () => {
    const state = reduceAll(EVENTS);
    const snapshot = createSnapshot(state);
    expect(snapshot).toMatchObject({
      format: OFFICE_SNAPSHOT_FORMAT,
      version: OFFICE_STATE_VERSION,
      position: EVENTS.length,
    });
    expect(snapshot.state).not.toBe(state);
    const restored = restoreSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(restored).toEqual(state);
    expect(restoreSnapshot(snapshot)).not.toBe(snapshot.state);
  });

  it('rejects what is not a snapshot of this format and version', () => {
    expect(codeOf(() => restoreSnapshot(null))).toBe('INVALID_SNAPSHOT');
    expect(codeOf(() => restoreSnapshot('x'))).toBe('INVALID_SNAPSHOT');
    expect(codeOf(() => restoreSnapshot({ format: 'other', version: 1, state: {} }))).toBe(
      'UNKNOWN_FORMAT',
    );
    expect(
      codeOf(() => restoreSnapshot({ format: OFFICE_SNAPSHOT_FORMAT, version: 2, state: {} })),
    ).toBe('UNSUPPORTED_VERSION');
    expect(
      codeOf(() => restoreSnapshot({ format: OFFICE_SNAPSHOT_FORMAT, version: 1, state: 10n })),
    ).toBe('INVALID_SNAPSHOT');
    expect(
      codeOf(() => restoreSnapshot({ format: OFFICE_SNAPSHOT_FORMAT, version: 1, state: {} })),
    ).toBe('INVALID_SNAPSHOT');
    const error = new OfficeSnapshotError('INVALID_SNAPSHOT', 'x');
    expect(error.name).toBe('OfficeSnapshotError');
  });

  it('rejects broken cross references', () => {
    const sid = (s: Record<string, unknown>): string => (s.sessionOrder as string[])[0] ?? '';
    const session = (s: Record<string, unknown>): Record<string, unknown> =>
      (s.sessions as Record<string, Record<string, unknown>>)[sid(s)] ?? {};
    const cases: ((s: Record<string, unknown>) => void)[] = [
      (s) => {
        s.sessionOrder = [];
      },
      (s) => {
        s.sessionOrder = ['other-session-9'];
      },
      (s) => {
        session(s).id = 'renamed-session';
      },
      (s) => {
        session(s).visitorSeats = [null];
      },
      (s) => {
        session(s).visitorWait = [null];
      },
      (s) => {
        session(s).agentOrder = ['main'];
      },
      (s) => {
        const agents = session(s).agents as Record<string, Record<string, unknown>>;
        const main = agents.main;
        if (main !== undefined) main.key = 'x';
      },
      (s) => {
        const seen = session(s).seen as { size: number };
        seen.size += 1;
      },
      (s) => {
        s.events = -1;
      },
      (s) => {
        s.extra = true;
      },
    ];
    cases.forEach((change, i) => {
      expect(
        codeOf(() => restoreSnapshot(mutated(change))),
        String(i),
      ).toBe('INVALID_SNAPSHOT');
    });
  });
});

describe('buildSeekIndex / seek', () => {
  it('keeps a checkpoint every N events and seeks from the closest one', () => {
    const index = buildSeekIndex(EVENTS, { every: 2 });
    expect(index.checkpoints).toHaveLength(Math.floor(EVENTS.length / 2) + 1);
    for (let k = 0; k <= EVENTS.length; k += 1)
      expect(seek(index, EVENTS, k)).toEqual(reduceAll(EVENTS.slice(0, k)));
  });

  it('clamps the position and accepts a stream that grew after the index', () => {
    const index = buildSeekIndex(EVENTS.slice(0, 3), { every: 2, options: { visitorSeats: 2 } });
    expect(seek(index, EVENTS, -5)).toEqual(createOfficeState({ visitorSeats: 2 }));
    expect(seek(index, EVENTS, Number.NaN)).toEqual(createOfficeState({ visitorSeats: 2 }));
    expect(seek(index, EVENTS, 1e9)).toEqual(reduceAll(EVENTS, { visitorSeats: 2 }));
    expect(seek(index, EVENTS, 2.7)).toEqual(reduceAll(EVENTS.slice(0, 2), { visitorSeats: 2 }));
    expect(buildSeekIndex([]).every).toBe(500);
    const empty = {
      every: 10,
      length: 0,
      options: index.options,
      checkpoints: [] as OfficeState[],
    };
    expect(seek(empty, EVENTS, 3)).toEqual(reduceAll(EVENTS.slice(0, 3), { visitorSeats: 2 }));
  });

  it('validates the interval', () => {
    expect(() => buildSeekIndex(EVENTS, { every: 0 })).toThrow(RangeError);
    expect(() => buildSeekIndex(EVENTS, { every: 1.5 })).toThrow(RangeError);
  });
});

describe('dedup set', () => {
  it('adds once, keeps the input intact and checks membership exactly', () => {
    const empty = emptyDedupSet();
    const one = dedupAdd(empty, 'a');
    expect(dedupAdd(one, 'a')).toBe(one);
    expect(dedupHas(one, 'a')).toBe(true);
    expect(dedupHas(empty, 'a')).toBe(false);
    expect(empty.size).toBe(0);
    let many = one;
    for (let i = 0; i < 5_000; i += 1) many = dedupAdd(many, `k${String(i)}`);
    expect(many.size).toBe(5_001);
    expect(dedupHas(many, 'k4999')).toBe(true);
    expect(dedupHas(many, 'k5000')).toBe(false);
    expect(isDedupSet(JSON.parse(JSON.stringify(many)))).toBe(true);
    expect(fnv1a32('')).toBe(0x811c9dc5);
  });

  it('recognizes only well-formed sets', () => {
    const good = dedupAdd(emptyDedupSet(), 'a');
    const clone = (): { size: number; buckets: unknown[] } =>
      JSON.parse(JSON.stringify(good)) as { size: number; buckets: unknown[] };
    const top = good.buckets.findIndex((b) => b !== null);
    const mid = good.buckets[top]?.findIndex((l) => l !== null) ?? -1;
    const bad: unknown[] = [
      null,
      'x',
      { size: -1, buckets: [] },
      { size: 1.5, buckets: [] },
      { size: 0, buckets: 'x' },
      { size: 0, buckets: [] },
      { ...clone(), size: 2 },
      (() => {
        const c = clone();
        c.buckets[top] = [1];
        return c;
      })(),
      (() => {
        const c = clone();
        (c.buckets[top] as unknown[])[mid] = 'a';
        return c;
      })(),
      (() => {
        const c = clone();
        (c.buckets[top] as unknown[])[mid] = [1];
        return c;
      })(),
      (() => {
        const c = clone();
        c.buckets[top] = null;
        c.buckets[(top + 1) % 64] = new Array<unknown>(64)
          .fill(null)
          .map((_, i) => (i === mid ? ['a'] : null));
        return c;
      })(),
      (() => {
        const c = clone();
        const m = c.buckets[top] as unknown[];
        m[mid] = null;
        m[(mid + 1) % 64] = ['a'];
        return c;
      })(),
    ];
    bad.forEach((value, i) => {
      expect(isDedupSet(value), String(i)).toBe(false);
    });
  });
});
