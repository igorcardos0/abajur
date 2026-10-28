// Noise buffers (sons.md §5). Same algorithms as the offline reference render (brand-assets scripts/lib/synth.ts).

import type { Random } from '../internal/contracts.ts';

import type { NoiseColor } from './recipes.ts';

/** Length of a shared noise buffer (sons.md §5: 1–2 s, generated once and reused with a random offset). */
export const NOISE_SECONDS = 2;

/** Seam blended when a buffer is played in a loop (ambient), in seconds. */
const LOOP_SEAM_SECONDS = 0.05;

/** A noise buffer plus the part of it that may be looped without a click. */
export interface NoiseSource {
  readonly buffer: AudioBuffer;
  /** Seconds of the buffer that are usable (the whole buffer, or the loop length after the seam blend). */
  readonly loopSeconds: number;
}

/** Fills `out` with white, pink or brown noise using exactly the algorithms of sons.md §5. */
export function fillNoise(color: NoiseColor, out: Float32Array, random: Random): void {
  if (color === 'white') {
    for (let i = 0; i < out.length; i++) out[i] = random() * 2 - 1;
    return;
  }
  if (color === 'pink') {
    // Paul Kellet's economy filter.
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < out.length; i++) {
      const w = random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      out[i] = (b0 + b1 + b2 + w * 0.1848) * 0.25;
    }
    return;
  }
  // Brown: leaky integration of white noise.
  let last = 0;
  for (let i = 0; i < out.length; i++) {
    const w = random() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;
    out[i] = last * 3.5;
  }
}

/**
 * Makes the first `seam` samples continue the samples after the loop end (equal-power blend), so that playing
 * the first `data.length - seam` samples in a loop has no discontinuity. Returns the loop length in samples.
 */
export function blendLoopSeam(data: Float32Array, seam: number): number {
  const loop = data.length - seam;
  if (seam <= 0 || loop <= seam) return data.length;
  for (let i = 0; i < seam; i++) {
    const phase = ((i + 0.5) / seam) * (Math.PI / 2);
    // i = 0 is (almost) all tail: it continues where the loop ends; i = seam - 1 is (almost) all original head.
    data[i] = (data[i] ?? 0) * Math.sin(phase) + (data[loop + i] ?? 0) * Math.cos(phase);
  }
  return loop;
}

/** Creates a mono noise buffer of `seconds`, filled once with `random`. */
export function createNoiseSource(
  ctx: AudioContext,
  color: NoiseColor,
  random: Random,
  options: { readonly seconds?: number; readonly loopable?: boolean } = {},
): NoiseSource {
  const seconds = options.seconds ?? NOISE_SECONDS;
  const length = Math.max(1, Math.round(seconds * ctx.sampleRate));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  fillNoise(color, data, random);
  const usable =
    options.loopable === true
      ? blendLoopSeam(data, Math.round(LOOP_SEAM_SECONDS * ctx.sampleRate))
      : data.length;
  return { buffer, loopSeconds: usable / ctx.sampleRate };
}
