import { describe, expect, it, vi } from 'vitest';

import { cubicBezier } from './easing.ts';
import { Emitter } from './emitter.ts';
import { mulberry32, resolveRandom } from './rng.ts';
import { FrameStats, percentile, sortedCopy } from './stats.ts';
import { FIXED_STEP_MS, FixedStepper, Ticker, type FrameScheduler } from './ticker.ts';

describe('rng', () => {
  it('same seed → same sequence, in [0, 1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(Array.from({ length: 1000 }, () => b())).toEqual(xs);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(new Set(xs).size).toBeGreaterThan(990);
    const c = mulberry32(43);
    expect(c()).not.toBe(xs[0]);
  });

  it('explicit random wins, then the seed, then Math.random', () => {
    const r = () => 0.5;
    expect(resolveRandom(r, 1)).toBe(r);
    expect(resolveRandom(undefined, 7)()).toBe(mulberry32(7)());
    expect(resolveRandom(undefined, undefined)).toBe(Math.random);
  });
});

describe('stats (nearest-rank percentiles)', () => {
  it('percentile', () => {
    const s = sortedCopy([5, 1, 4, 2, 3, 6, 7, 8, 9, 10]);
    expect(percentile(s, 50)).toBe(5);
    expect(percentile(s, 95)).toBe(10);
    expect(percentile(s, 90)).toBe(9);
    expect(percentile(s, 0)).toBe(1);
    expect(percentile(s, 100)).toBe(10);
    expect(percentile(new Float64Array(0), 50)).toBeNaN();
  });

  it('fps over the last second, CPU percentiles over the last N frames', () => {
    const st = new FrameStats(300);
    for (let i = 0; i < 400; i++) st.record(i * (1000 / 60), i < 100 ? 50 : 2);
    expect(st.fps(399 * (1000 / 60))).toBe(60);
    const f = st.frameMs();
    expect(f.p50).toBe(2);
    expect(f.max).toBe(2); // the 50 ms frames left the 300-frame window
    st.record(10_000, 9);
    expect(st.frameMs().max).toBe(9);
    st.reset();
    expect(st.frameMs()).toEqual({ p50: 0, p95: 0, max: 0 });
  });
});

describe('ticker', () => {
  it('fixed steps of 1000/60 ms carry the remainder', () => {
    const s = new FixedStepper();
    expect(s.steps(1000)).toBe(60);
    expect(s.steps(10)).toBe(0);
    expect(s.steps(10)).toBe(1);
    expect(s.steps(0)).toBe(0);
    expect(s.steps(-5)).toBe(0);
    expect(FIXED_STEP_MS).toBeCloseTo(16.6667, 3);
  });

  it('caps the frame rate and clamps long gaps', () => {
    let cb: ((t: number) => void) | null = null;
    const sched: FrameScheduler = {
      request: (f) => {
        cb = f;
        return 1;
      },
      cancel: () => {
        cb = null;
      },
    };
    const frames: number[] = [];
    const t = new Ticker(sched, (dt) => frames.push(dt));
    t.start();
    const run = (time: number) => {
      const f = cb;
      if (f) f(time);
    };
    for (let i = 0; i <= 10; i++) run(i * (1000 / 60));
    expect(frames).toHaveLength(11);
    frames.length = 0;
    t.setMaxFps(30);
    for (let i = 11; i <= 30; i++) run(i * (1000 / 60));
    expect(frames.length).toBe(10);
    t.setMaxFps(0);
    frames.length = 0;
    run(10_000);
    expect(frames[0]).toBe(100);
    t.stop();
    expect(t.running).toBe(false);
  });
});

describe('emitter', () => {
  it('typed on/emit/unsubscribe; a throwing listener does not stop the others', () => {
    const e = new Emitter<{ a: { n: number }; b: Record<string, never> }>();
    const seen: number[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    e.on('a', () => {
      throw new Error('boom');
    });
    const off = e.on('a', ({ n }) => seen.push(n));
    e.emit('a', { n: 1 });
    off();
    e.emit('a', { n: 2 });
    expect(seen).toEqual([1]);
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
    e.clear();
    expect(e.has('a')).toBe(false);
  });
});

describe('easing', () => {
  it('cubic-bezier endpoints and monotonicity (motion.easing.move)', () => {
    const f = cubicBezier([0.4, 0, 0.2, 1]);
    expect(f(0)).toBe(0);
    expect(f(1)).toBe(1);
    let prev = 0;
    for (let i = 1; i <= 100; i++) {
      const v = f(i / 100);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = v;
    }
    expect(cubicBezier([0, 0, 1, 1])(0.3)).toBeCloseTo(0.3, 5);
  });
});
