// Injectable randomness (API.md §7). The engine never calls Math.random directly outside this file.

import type { Random } from '../internal/contracts.ts';

/** mulberry32: tiny, fast, 32-bit state PRNG. Same seed → same sequence, in [0, 1). */
export function mulberry32(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RNG of an office: explicit `random`, else seeded from `deterministic.seed`, else Math.random. */
export function resolveRandom(random: Random | undefined, seed: number | undefined): Random {
  if (random) return random;
  if (seed !== undefined) return mulberry32(seed);
  return Math.random;
}
