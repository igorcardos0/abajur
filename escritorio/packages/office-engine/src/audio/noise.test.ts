import { describe, expect, it } from 'vitest';

import { blendLoopSeam, createNoiseSource, fillNoise, NOISE_SECONDS } from './noise.ts';
import { FakeAudioContext } from './test-support/fake-audio.ts';
import { mulberry32 } from './test-support/rng.ts';

// Independent transcriptions of sons.md §5.
function referenceWhite(random: () => number, n: number): number[] {
  return Array.from({ length: n }, () => random() * 2 - 1);
}
function referencePink(random: () => number, n: number): number[] {
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  return Array.from({ length: n }, () => {
    const w = random() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    return (b0 + b1 + b2 + w * 0.1848) * 0.25;
  });
}
function referenceBrown(random: () => number, n: number): number[] {
  let last = 0;
  return Array.from({ length: n }, () => {
    const w = random() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;
    return last * 3.5;
  });
}

const expectClose = (actual: Float32Array, expected: number[]): void => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    // Float32 storage: compare with single precision.
    expect(actual[i]).toBeCloseTo(expected[i] ?? NaN, 5);
  }
};

describe('fillNoise (sons.md §5)', () => {
  it('white: x = random() * 2 - 1', () => {
    const out = new Float32Array(2000);
    fillNoise('white', out, mulberry32(1));
    expectClose(out, referenceWhite(mulberry32(1), 2000));
    expect(Math.min(...out)).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...out)).toBeLessThan(1);
  });

  it('pink: Paul Kellet economy filter, scaled by 0.25', () => {
    const out = new Float32Array(2000);
    fillNoise('pink', out, mulberry32(2));
    expectClose(out, referencePink(mulberry32(2), 2000));
  });

  it('brown: leaky integration, last = (last + 0.02 w) / 1.02, x = 3.5 last', () => {
    const out = new Float32Array(2000);
    fillNoise('brown', out, mulberry32(3));
    expectClose(out, referenceBrown(mulberry32(3), 2000));
  });

  it('consumes exactly one random() per sample', () => {
    for (const color of ['white', 'pink', 'brown'] as const) {
      let calls = 0;
      fillNoise(color, new Float32Array(100), () => {
        calls += 1;
        return 0.5;
      });
      expect(calls).toBe(100);
    }
  });

  it('colors differ in character: brown is smoother than pink, pink smoother than white', () => {
    const roughness = (color: 'white' | 'pink' | 'brown'): number => {
      const out = new Float32Array(20000);
      fillNoise(color, out, mulberry32(9));
      let diff = 0;
      let energy = 0;
      for (let i = 1; i < out.length; i++) {
        diff += ((out[i] ?? 0) - (out[i - 1] ?? 0)) ** 2;
        energy += (out[i] ?? 0) ** 2;
      }
      return diff / energy;
    };
    expect(roughness('brown')).toBeLessThan(roughness('pink'));
    expect(roughness('pink')).toBeLessThan(roughness('white'));
  });
});

describe('createNoiseSource', () => {
  it('creates a mono buffer of 2 s at the context sample rate, filled with the injected random', () => {
    const ctx = new FakeAudioContext();
    const source = createNoiseSource(ctx.asContext(), 'white', mulberry32(5));
    expect(ctx.buffers).toHaveLength(1);
    const buffer = ctx.buffers[0];
    expect(buffer?.numberOfChannels).toBe(1);
    expect(buffer?.length).toBe(NOISE_SECONDS * 48000);
    expect(source.loopSeconds).toBe(NOISE_SECONDS);
    expectClose(
      buffer?.getChannelData(0).slice(0, 50) ?? new Float32Array(),
      referenceWhite(mulberry32(5), 50),
    );
  });

  it('loopable buffers shorten the loop by the blended seam and keep it continuous', () => {
    const ctx = new FakeAudioContext();
    const source = createNoiseSource(ctx.asContext(), 'brown', mulberry32(6), { loopable: true });
    expect(source.loopSeconds).toBeCloseTo(NOISE_SECONDS - 0.05, 6);
    const data = ctx.buffers[0]?.getChannelData(0) ?? new Float32Array();
    const loop = Math.round(source.loopSeconds * 48000);
    // The jump at the loop point is as small as a normal step of the signal.
    const jump = Math.abs((data[0] ?? 0) - (data[loop - 1] ?? 0));
    let maxStep = 0;
    for (let i = 1; i < loop; i++)
      maxStep = Math.max(maxStep, Math.abs((data[i] ?? 0) - (data[i - 1] ?? 0)));
    expect(jump).toBeLessThanOrEqual(maxStep * 2);
  });

  it('blendLoopSeam ignores seams that do not fit', () => {
    const data = new Float32Array(10);
    expect(blendLoopSeam(data, 8)).toBe(10);
    expect(blendLoopSeam(data, 0)).toBe(10);
  });
});
