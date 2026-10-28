// Deterministic helpers for the generated spool: a seeded PRNG and UUIDv7 ids. No `Math.random()` anywhere in the
// scenarios, so the same seed always produces the same lines (the unit tests rely on it, and a run can be repeated).

/** mulberry32: small, fast, good enough for test data. Returns floats in [0, 1). */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `length` lowercase hex characters drawn from the generator. */
export function hex(rng: () => number, length: number): string {
  let out = '';
  while (out.length < length) {
    out += Math.floor(rng() * 0x10000000)
      .toString(16)
      .padStart(7, '0');
  }
  return out.slice(0, length);
}

const VARIANTS = ['8', '9', 'a', 'b'] as const;

/**
 * A UUIDv7 stamped with `ms` (48-bit millisecond prefix, version 7, variant 10) and random tail from the generator.
 * Same layout as the ids the native hook writes (`uuidV7` of @escritorio/contracts accepts it).
 */
export function uuidV7(rng: () => number, ms: number): string {
  const time = Math.floor(ms).toString(16).padStart(12, '0');
  const tail = hex(rng, 20).split('');
  tail[0] = '7';
  tail[4] = VARIANTS[Math.floor(rng() * 4)] ?? '8';
  const flat = time + tail.join('');
  return `${flat.slice(0, 8)}-${flat.slice(8, 12)}-${flat.slice(12, 16)}-${flat.slice(16, 20)}-${flat.slice(20)}`;
}

/** A v4-shaped session id (the app only needs `SESSION_ID_PATTERN`). */
export function newSessionId(rng: () => number): string {
  const flat = hex(rng, 32).split('');
  flat[12] = '4';
  flat[16] = VARIANTS[Math.floor(rng() * 4)] ?? '8';
  const joined = flat.join('');
  return `${joined.slice(0, 8)}-${joined.slice(8, 12)}-${joined.slice(12, 16)}-${joined.slice(16, 20)}-${joined.slice(20)}`;
}
