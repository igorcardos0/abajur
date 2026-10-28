import { describe, expect, it } from 'vitest';

import {
  countLongFrames,
  CROSS_CHECK_TOLERANCE,
  crossCheckSummaries,
  discardWarmup,
  effectiveFrameBudgetMs,
  evaluateRnf04,
  fpsFromIntervals,
  frameIntervalsMs,
  LONG_FRAME_MS,
  percentile,
  RNF04,
  summarizeFrames,
  type FrameSummary,
} from './frame-stats.ts';

/** `count` timestamps spaced by `intervalMs`, starting at `startMs`. */
function evenSeries(count: number, intervalMs: number, startMs = 0): number[] {
  return Array.from({ length: count }, (_value, index) => startMs + index * intervalMs);
}

/** Timestamps built from a list of intervals (the first timestamp is 0). */
function fromIntervals(intervals: readonly number[]): number[] {
  const timestamps = [0];
  for (const interval of intervals) timestamps.push((timestamps.at(-1) ?? 0) + interval);
  return timestamps;
}

describe('percentile', () => {
  it('returns the value of a constant series for every p', () => {
    for (const p of [0, 5, 50, 95, 100]) expect(percentile([7, 7, 7, 7], p)).toBe(7);
  });

  it('returns the only value of a single-element series', () => {
    expect(percentile([42], 5)).toBe(42);
    expect(percentile([42], 95)).toBe(42);
  });

  it('interpolates linearly: p50 of an even-sized series is the mean of the middle pair', () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4], 25)).toBe(1.75);
  });

  it('maps p0 and p100 to the minimum and the maximum', () => {
    expect(percentile([9, 1, 5], 0)).toBe(1);
    expect(percentile([9, 1, 5], 100)).toBe(9);
  });

  it('gives the exact rank on 1..101 (101 values, rank = p)', () => {
    const series = Array.from({ length: 101 }, (_value, index) => index + 1);
    expect(percentile(series, 5)).toBe(6);
    expect(percentile(series, 50)).toBe(51);
    expect(percentile(series, 95)).toBe(96);
  });

  it('does not depend on the input order and does not mutate it', () => {
    const input = [5, 1, 4, 2, 3];
    expect(percentile(input, 50)).toBe(3);
    expect(input).toEqual([5, 1, 4, 2, 3]);
  });

  it.each([
    ['an empty series', [] as number[], 50],
    ['p below 0', [1, 2], -1],
    ['p above 100', [1, 2], 101],
    ['p NaN', [1, 2], Number.NaN],
    ['a NaN value', [1, Number.NaN], 50],
    ['an infinite value', [1, Infinity], 50],
  ])('throws for %s', (_label, values, p) => {
    expect(() => percentile(values, p)).toThrow(RangeError);
  });
});

describe('discardWarmup', () => {
  it('keeps timestamps from windowStart + warmup on (inclusive)', () => {
    expect(discardWarmup([0, 999, 1000, 1001, 2000], 0, 1000)).toEqual([1000, 1001, 2000]);
  });

  it('measures the warm-up from the window start, not from the first frame', () => {
    expect(discardWarmup([105, 150, 200, 260], 100, 100)).toEqual([200, 260]);
  });

  it('keeps everything with a zero warm-up and returns [] when the warm-up covers everything', () => {
    expect(discardWarmup([1, 2, 3], 0, 0)).toEqual([1, 2, 3]);
    expect(discardWarmup([1, 2, 3], 0, 10)).toEqual([]);
  });

  it('rejects a negative or non-finite warm-up', () => {
    expect(() => discardWarmup([1], 0, -1)).toThrow(RangeError);
    expect(() => discardWarmup([1], Number.NaN, 1)).toThrow(RangeError);
  });
});

describe('frameIntervalsMs', () => {
  it('returns the differences between consecutive timestamps', () => {
    expect(frameIntervalsMs([0, 10, 30, 35])).toEqual([10, 20, 5]);
  });

  it('sorts first (trace events can arrive out of order)', () => {
    expect(frameIntervalsMs([30, 0, 10])).toEqual([10, 20]);
  });

  it('collapses equal timestamps into one frame instead of producing a 0 ms interval', () => {
    expect(frameIntervalsMs([0, 10, 10, 20])).toEqual([10, 10]);
  });

  it('has no interval for fewer than two frames', () => {
    expect(frameIntervalsMs([])).toEqual([]);
    expect(frameIntervalsMs([5])).toEqual([]);
  });

  it('rejects non-finite timestamps', () => {
    expect(() => frameIntervalsMs([0, Number.NaN])).toThrow(RangeError);
  });
});

describe('fpsFromIntervals and countLongFrames', () => {
  it('converts ms to fps', () => {
    expect(fpsFromIntervals([10, 20, 1000 / 60])[0]).toBe(100);
    expect(fpsFromIntervals([10, 20, 1000 / 60])[1]).toBe(50);
    expect(fpsFromIntervals([1000 / 60])[0]).toBeCloseTo(60, 10);
  });

  it('rejects zero, negative and non-finite intervals', () => {
    expect(() => fpsFromIntervals([0])).toThrow(RangeError);
    expect(() => fpsFromIntervals([-4])).toThrow(RangeError);
    expect(() => fpsFromIntervals([Infinity])).toThrow(RangeError);
  });

  it('counts only intervals strictly above the threshold', () => {
    expect(countLongFrames([16, 50, 51, 200], 50)).toBe(2);
    expect(countLongFrames([], 50)).toBe(0);
  });
});

describe('summarizeFrames', () => {
  it('describes a perfect 60 fps series', () => {
    const summary = summarizeFrames(evenSeries(601, 1000 / 60));
    expect(summary.frames).toBe(601);
    expect(summary.windowMs).toBeCloseTo(10_000, 6);
    expect(summary.fps.p50).toBeCloseTo(60, 6);
    expect(summary.fps.p5).toBeCloseTo(60, 6);
    expect(summary.fps.min).toBeCloseTo(60, 6);
    expect(summary.frameMs.p50).toBeCloseTo(1000 / 60, 6);
    expect(summary.frameMs.p95).toBeCloseTo(1000 / 60, 6);
    expect(summary.longFrames).toBe(0);
    expect(summary.longFrameThresholdMs).toBe(LONG_FRAME_MS);
  });

  it('interpolates the tails of a series with known jank (95 x 10 ms, 5 x 40 ms)', () => {
    const intervals = [
      ...Array.from({ length: 95 }, () => 10),
      ...Array.from({ length: 5 }, () => 40),
    ];
    const summary = summarizeFrames(fromIntervals(intervals));
    expect(summary.frames).toBe(101);
    // intervals ascending: index 0..94 = 10, 95..99 = 40; p95 rank 94.05 -> 10 + 30 * 0.05
    expect(summary.frameMs.p50).toBe(10);
    expect(summary.frameMs.p95).toBeCloseTo(11.5, 10);
    expect(summary.frameMs.p99).toBeCloseTo(40, 10);
    expect(summary.frameMs.max).toBe(40);
    // fps ascending: index 0..4 = 25, 5..99 = 100; p5 rank 4.95 -> 25 + 75 * 0.95
    expect(summary.fps.p50).toBe(100);
    expect(summary.fps.p5).toBeCloseTo(96.25, 10);
    expect(summary.fps.min).toBe(25);
    // average fps of the window: 100 intervals in 1150 ms
    expect(summary.fps.mean).toBeCloseTo((100 * 1000) / 1150, 10);
  });

  it('flags long frames', () => {
    const summary = summarizeFrames(fromIntervals([16, 16, 120, 16, 51, 50]));
    expect(summary.longFrames).toBe(2);
    expect(summarizeFrames(fromIntervals([16, 16, 120, 16]), { longFrameMs: 10 }).longFrames).toBe(
      4,
    );
  });

  it('discards the warm-up before computing anything', () => {
    // 2 s of terrible frames (200 ms), then 10 s of perfect 100 fps.
    const warmup = evenSeries(10, 200); // 0..1800
    const steady = evenSeries(1001, 10, 2000); // 2000..12000
    const all = [...warmup, ...steady];
    const withWarmup = summarizeFrames(all);
    const withoutWarmup = summarizeFrames(all, { warmupMs: 2000 });
    expect(withWarmup.frameMs.max).toBe(200);
    expect(withoutWarmup.frames).toBe(1001);
    expect(withoutWarmup.fps.p5).toBeCloseTo(100, 6);
    expect(withoutWarmup.frameMs.max).toBeCloseTo(10, 6);
    expect(withoutWarmup.longFrames).toBe(0);
  });

  it('honours a window start that is not zero', () => {
    const stamps = evenSeries(300, 10, 5000); // 5000..7990
    expect(summarizeFrames(stamps, { windowStartMs: 5000, warmupMs: 1000 }).frames).toBe(200);
  });

  it('requires at least 3 frames after the warm-up', () => {
    expect(() => summarizeFrames([])).toThrow(RangeError);
    expect(() => summarizeFrames([0, 10])).toThrow(RangeError);
    expect(() => summarizeFrames(evenSeries(100, 10), { warmupMs: 5000 })).toThrow(RangeError);
    expect(summarizeFrames([0, 10, 20]).frames).toBe(3);
  });
});

describe('effectiveFrameBudgetMs', () => {
  it('keeps the literal 16 ms on displays faster than ~63 Hz', () => {
    expect(effectiveFrameBudgetMs(16, 144)).toBe(16);
    expect(effectiveFrameBudgetMs(16, 120)).toBe(16);
  });

  it('allows one refresh period plus 5 % on a 60 Hz display', () => {
    expect(effectiveFrameBudgetMs(16, 60)).toBeCloseTo(17.5, 10);
  });

  it('falls back to the literal limit when the refresh rate is unknown or invalid', () => {
    expect(effectiveFrameBudgetMs(16, undefined)).toBe(16);
    expect(effectiveFrameBudgetMs(16, 0)).toBe(16);
    expect(effectiveFrameBudgetMs(16, Number.NaN)).toBe(16);
  });
});

describe('evaluateRnf04', () => {
  it('passes a clean 144 Hz series', () => {
    const verdict = evaluateRnf04(summarizeFrames(evenSeries(1000, 1000 / 144)), 144);
    expect(verdict.pass).toBe(true);
    expect(verdict.strictPass).toBe(true);
    expect(verdict.checks.map((item) => item.id)).toEqual(['fps-p50', 'fps-p5', 'frame-ms-p95']);
    expect(verdict.frameBudgetMs).toBe(16);
  });

  it('a perfect 60 fps series passes on a 60 Hz display but not the literal 16 ms text', () => {
    const summary = summarizeFrames(evenSeries(1000, 1000 / 60));
    const verdict = evaluateRnf04(summary, 60);
    expect(verdict.pass).toBe(true);
    expect(verdict.strictPass).toBe(false);
    expect(evaluateRnf04(summary, undefined).pass).toBe(false);
  });

  it('fails a 30 fps series on every limit', () => {
    const verdict = evaluateRnf04(summarizeFrames(evenSeries(300, 1000 / 30)), 144);
    expect(verdict.pass).toBe(false);
    expect(verdict.checks.every((item) => !item.pass)).toBe(true);
  });

  it('fails when only the tail is bad: p50 fine, p5 below 45 fps', () => {
    // 90 % of frames at 100 fps, 10 % at 20 fps (50 ms).
    const intervals = Array.from({ length: 200 }, (_value, index) => (index % 10 === 0 ? 50 : 10));
    const verdict = evaluateRnf04(summarizeFrames(fromIntervals(intervals)), 144);
    const byId = Object.fromEntries(verdict.checks.map((item) => [item.id, item]));
    expect(byId['fps-p50']?.pass).toBe(true);
    expect(byId['fps-p5']?.pass).toBe(false);
    expect(byId['frame-ms-p95']?.pass).toBe(false);
    expect(verdict.pass).toBe(false);
  });

  it('uses the limits of the requirement', () => {
    expect(RNF04).toMatchObject({ agents: 33, fpsP50Min: 55, fpsP5Min: 45, frameMsP95Max: 16 });
    expect(RNF04.viewport).toEqual({ width: 1920, height: 1080 });
  });

  it('is inclusive at the limits: a steady 16 ms interval (62.5 fps) meets p95 <= 16 ms', () => {
    const verdict = evaluateRnf04(summarizeFrames(evenSeries(500, 16)), 144);
    expect(verdict.checks.find((item) => item.id === 'frame-ms-p95')?.pass).toBe(true);
    expect(verdict.pass).toBe(true);
    expect(evaluateRnf04(summarizeFrames(evenSeries(500, 16.5)), 144).pass).toBe(false);
  });
});

describe('crossCheckSummaries', () => {
  const base = summarizeFrames(evenSeries(1000, 7));

  function scaled(summary: FrameSummary, patch: Partial<FrameSummary>): FrameSummary {
    return { ...summary, ...patch };
  }

  it('does not compare the median: a flipped p50 with the same count, mean and tail is accepted', () => {
    const flipped = scaled(base, { fps: { ...base.fps, p50: base.fps.p50 * 0.8 } });
    expect(crossCheckSummaries(flipped, base).pass).toBe(true);
  });

  it('accepts identical summaries', () => {
    const result = crossCheckSummaries(base, base);
    expect(result.pass).toBe(true);
    expect(result.divergences.every((item) => item.difference === 0)).toBe(true);
  });

  it('accepts differences inside the tolerance', () => {
    const near = scaled(base, {
      frames: base.frames - 2,
      fps: { ...base.fps, mean: base.fps.mean * 0.99 },
      frameMs: { ...base.frameMs, p95: base.frameMs.p95 + 0.5 },
    });
    expect(crossCheckSummaries(near, base).pass).toBe(true);
  });

  it('rejects a frame count outside the tolerance', () => {
    const allowed = Math.max(
      CROSS_CHECK_TOLERANCE.frameCountAbs,
      CROSS_CHECK_TOLERANCE.frameCountRel * base.frames,
    );
    const far = scaled(base, { frames: base.frames - Math.ceil(allowed) - 1 });
    const result = crossCheckSummaries(far, base);
    expect(result.pass).toBe(false);
    expect(result.divergences.find((item) => item.name === 'frames')?.pass).toBe(false);
  });

  it('lets the p95 sit one refresh period apart on a vsync-quantised series, but not two', () => {
    const shifted = scaled(base, { frameMs: { ...base.frameMs, p95: base.frameMs.p95 + 6.9 } });
    expect(crossCheckSummaries(shifted, base, 144).divergences.at(-1)?.pass).toBe(true);
    expect(crossCheckSummaries(shifted, base).divergences.at(-1)?.pass).toBe(false);
    const twoQuanta = scaled(base, { frameMs: { ...base.frameMs, p95: base.frameMs.p95 + 14 } });
    expect(crossCheckSummaries(twoQuanta, base, 144).divergences.at(-1)?.pass).toBe(false);
  });

  it('rejects average fps and p95 outside the tolerance', () => {
    const far = scaled(base, {
      fps: { ...base.fps, mean: base.fps.mean * 0.9 },
      frameMs: { ...base.frameMs, p95: base.frameMs.p95 * 2 },
    });
    const result = crossCheckSummaries(far, base);
    expect(result.divergences.find((item) => item.name === 'fps mean')?.pass).toBe(false);
    expect(result.divergences.find((item) => item.name === 'ms per frame p95')?.pass).toBe(false);
  });
});
