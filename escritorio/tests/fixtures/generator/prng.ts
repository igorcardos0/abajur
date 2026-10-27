/**
 * Seeded pseudo-random numbers (mulberry32). Every random choice of the generator goes through an {@link Rng}
 * so the same seed always produces the same bytes. `fork(label)` derives an independent stream, so adding a step
 * to one agent does not shift the randomness of the others (stable diffs when a scenario changes).
 */
export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  /** Integer in [min, max] (inclusive). */
  int(min: number, max: number): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Log-uniform in [min, max): skewed to short values, like think times and tool latencies. */
  logRange(min: number, max: number): number;
  /** Integer log-uniform in [min, max]. */
  logInt(min: number, max: number): number;
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
  /** Fills the buffer with random bytes (for UUIDv7 and id formats). */
  bytes(buffer: Uint8Array): void;
  /** Independent stream derived from this seed and a label. */
  fork(label: string): Rng;
  readonly seed: number;
}

/** FNV-1a 32-bit hash of a string (seed derivation only, not security). */
export function fnv1a(text: string, basis = 0x811c9dc5): number {
  let hash = basis >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = (): number => {
    // mulberry32 (public domain, Tommy Ettinger).
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng: Rng = {
    seed: seed >>> 0,
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    range: (min, max) => min + next() * (max - min),
    logRange: (min, max) => min * Math.pow(max / min, next()),
    logInt: (min, max) => Math.min(max, Math.floor(min * Math.pow((max + 1) / min, next()))),
    chance: (probability) => next() < probability,
    pick: <T>(items: readonly T[]): T => {
      if (items.length === 0) throw new RangeError('pick from empty list');
      return items[Math.floor(next() * items.length)] as T;
    },
    bytes: (buffer) => {
      for (let i = 0; i < buffer.length; i += 1) buffer[i] = Math.floor(next() * 256);
    },
    fork: (label) => createRng(fnv1a(label, (seed >>> 0) ^ 0x9e3779b9)),
  };
  return rng;
}
