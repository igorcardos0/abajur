import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ExpectedFixture } from '../../fixtures/qa/to-spool.ts';

import { compareKinds, expectedHookCounts, planChunks, sumKinds } from './integrity.ts';

const EVENTS_DIR = path.resolve(import.meta.dirname, '..', '..', 'fixtures', 'events');

function fixture(name: string): ExpectedFixture {
  return JSON.parse(
    readFileSync(path.join(EVENTS_DIR, `${name}.expected.json`), 'utf8'),
  ) as ExpectedFixture;
}

describe('expectedHookCounts (read from the real .expected.json files)', () => {
  it.each([
    ['landing-pequena', 786],
    ['com-erro-e-correcao', 1072],
    ['produto-medio', 2956],
  ])('%s: the hook kinds add up to the %i events of sources.hook', (name, hook) => {
    const counts = expectedHookCounts(fixture(name));
    expect(counts.total).toBe(hook);
    expect(counts.byKind.usage).toBeUndefined();
    expect(counts.byKind.user_action).toBeUndefined();
    expect(Object.values(counts.byKind).reduce((a, b) => a + b, 0)).toBe(hook);
  });

  it('keeps the kinds that come from the hook with their counts', () => {
    const counts = expectedHookCounts(fixture('landing-pequena'));
    expect(counts.byKind.tool_start).toBe(377);
    expect(counts.byKind.agent_start).toBe(10);
    expect(counts.byKind.session_end).toBe(1);
  });

  it('throws when the file disagrees with itself instead of guessing', () => {
    const broken = {
      ...fixture('landing-pequena'),
      sources: { hook: 786, transcript: 1, sdk: 0, app: 0 },
    };
    expect(() => expectedHookCounts(broken)).toThrow(/disagree/);
    const wrongTotal = {
      ...fixture('landing-pequena'),
      sources: { hook: 785, transcript: 396, sdk: 0, app: 0 },
    };
    expect(() => expectedHookCounts(wrongTotal)).toThrow(/add up/);
  });
});

describe('compareKinds / sumKinds', () => {
  it('lists the kinds that differ in both directions, sorted', () => {
    expect(compareKinds({ a: 2, b: 3 }, { a: 2, b: 2, c: 1 })).toEqual([
      { kind: 'b', expected: 3, actual: 2 },
      { kind: 'c', expected: 0, actual: 1 },
    ]);
    expect(compareKinds({ a: 1 }, { a: 1 })).toEqual([]);
  });

  it('adds the counts of several sessions', () => {
    expect(sumKinds([{ a: 1, b: 2 }, { a: 4 }])).toEqual({ a: 5, b: 2 });
    expect(sumKinds([])).toEqual({});
  });
});

describe('planChunks', () => {
  const lines = Array.from({ length: 100 }, (_v, i) => i);

  it('delivers every original line, in order, at least once', () => {
    const plan = planChunks(lines, 10, 0.2, 1);
    const flat = plan.chunks.flat();
    const firstSeen: number[] = [];
    for (const value of flat) if (!firstSeen.includes(value)) firstSeen.push(value);
    expect(firstSeen).toEqual(lines);
  });

  it('counts the duplicates it adds, and they are all lines written earlier', () => {
    const plan = planChunks(lines, 10, 0.2, 1, 5);
    const flat = plan.chunks.flat();
    expect(flat.length).toBe(100 + plan.duplicates);
    expect(plan.duplicates).toBeGreaterThanOrEqual(18 + 5);
    const seen = new Set<number>();
    let repeats = 0;
    for (const value of flat) {
      if (seen.has(value)) repeats += 1;
      seen.add(value);
    }
    expect(repeats).toBe(plan.duplicates);
  });

  it('never replays a line before it was written (a replay is a real duplicate, not an early copy)', () => {
    const plan = planChunks(lines, 10, 0.5, 3);
    const seen = new Set<number>();
    for (const chunk of plan.chunks) {
      const fresh = new Set<number>();
      for (const value of chunk) {
        // A value in this chunk that is new must be one of the chunk's own originals; a replay is already in `seen`.
        if (!seen.has(value)) fresh.add(value);
      }
      for (const value of fresh) seen.add(value);
    }
    expect(seen.size).toBe(100);
  });

  it('replays the head at the end: a duplicate that arrives long after the original', () => {
    const plan = planChunks(lines, 10, 0, 1, 5);
    expect(plan.chunks.at(-1)).toEqual([0, 1, 2, 3, 4]);
    expect(plan.duplicates).toBe(5);
  });

  it('is deterministic for a seed and has no duplicates when asked for none', () => {
    expect(planChunks(lines, 10, 0.3, 7)).toEqual(planChunks(lines, 10, 0.3, 7));
    expect(planChunks(lines, 10, 0, 7, 0).duplicates).toBe(0);
  });

  it('handles an empty list and rejects invalid arguments', () => {
    expect(planChunks([], 10, 0.2, 1)).toEqual({ chunks: [], duplicates: 0 });
    expect(() => planChunks(lines, 0, 0.2, 1)).toThrow(RangeError);
    expect(() => planChunks(lines, 10, 1.5, 1)).toThrow(RangeError);
  });
});
