import { describe, expect, it } from 'vitest';
import { createUuidV7Generator, isUuidV7, uuidV7, uuidV7Timestamp, uuidv7 } from './ids.ts';

describe('uuidv7', () => {
  it('produces canonical lowercase UUIDv7 strings', () => {
    const id = uuidv7();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(isUuidV7(id)).toBe(true);
    expect(uuidV7.safeParse(id).success).toBe(true);
  });

  it('generates 1,000 distinct ids in strictly increasing order', () => {
    const ids = Array.from({ length: 1000 }, () => uuidv7());
    expect(new Set(ids).size).toBe(1000);
    const sorted = [...ids].sort();
    expect(sorted).toEqual(ids);
  });

  it('stays monotonic when the clock stops or goes backwards', () => {
    let t = 1_793_000_000_000;
    const clock = [t, t, t, t - 5000, t - 1, t + 1];
    const gen = createUuidV7Generator({ now: () => clock.shift() ?? (t += 1) });
    const ids = Array.from({ length: 6 }, () => gen());
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(6);
  });

  it('advances the timestamp when the 12-bit counter overflows', () => {
    const fixed = 1_793_000_000_000;
    const gen = createUuidV7Generator({ now: () => fixed, random: (b) => b.fill(0xff) });
    const ids = Array.from({ length: 5000 }, () => gen());
    expect([...ids].sort()).toEqual(ids);
    expect(uuidV7Timestamp(ids.at(-1) ?? '')).toBeGreaterThan(fixed);
  });

  it('is deterministic with injected clock and random source', () => {
    const make = () =>
      createUuidV7Generator({ now: () => 1_793_000_000_000, random: (b) => b.fill(7) });
    expect(make()()).toBe(make()());
    expect(uuidV7Timestamp(make()())).toBe(1_793_000_000_000);
  });

  it('rejects out-of-range clocks', () => {
    expect(() => createUuidV7Generator({ now: () => -1 })()).toThrow(RangeError);
    expect(() => createUuidV7Generator({ now: () => Number.NaN })()).toThrow(RangeError);
  });

  it('rejects ids that are not v7', () => {
    for (const bad of [
      '0190163d-8694-439b-aea5-966c26f8ad91', // v4
      '0190163D-8694-739B-AEA5-966C26F8AD91', // uppercase
      '0190163d-8694-739b-cea5-966c26f8ad91', // wrong variant
      '0190163d8694739baea5966c26f8ad91',
      '',
      42,
    ]) {
      expect(isUuidV7(bad)).toBe(false);
      expect(uuidV7.safeParse(bad).success).toBe(false);
    }
    expect(() => uuidV7Timestamp('nope')).toThrow(TypeError);
  });
});
