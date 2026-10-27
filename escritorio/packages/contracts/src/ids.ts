import { z } from 'zod';

/** Canonical lowercase UUIDv7 (RFC 9562): version nibble 7, variant 10xx. */
export const UUID_V7_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isUuidV7(value: unknown): value is string {
  return typeof value === 'string' && UUID_V7_PATTERN.test(value);
}

export const uuidV7 = z.string().regex(UUID_V7_PATTERN, 'expected a lowercase UUIDv7');

/** Fills the given buffer with random bytes. */
export type RandomSource = (bytes: Uint8Array) => void;

export interface UuidV7Options {
  /** Milliseconds since the Unix epoch. Defaults to `Date.now`. */
  readonly now?: () => number;
  /** Random byte source. Defaults to `globalThis.crypto.getRandomValues`. */
  readonly random?: RandomSource;
}

const MAX_TIMESTAMP = 2 ** 48 - 1;
const MAX_COUNTER = 0xfff;

function defaultRandom(bytes: Uint8Array): void {
  globalThis.crypto.getRandomValues(bytes);
}

function hex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

/**
 * Creates a UUIDv7 generator. Ids from one generator are strictly increasing (RFC 9562 §6.2 method 1:
 * the 12-bit `rand_a` field is a counter seeded randomly each millisecond; when the clock does not
 * advance, or goes backwards, the previous timestamp is reused and the counter incremented; on counter
 * overflow the timestamp is advanced by 1 ms). Clock and randomness are injectable for deterministic
 * fixtures and tests.
 */
export function createUuidV7Generator(options: UuidV7Options = {}): () => string {
  const now = options.now ?? Date.now;
  const random = options.random ?? defaultRandom;
  let lastMs = -1;
  let counter = 0;

  return () => {
    let ms = Math.floor(now());
    if (!Number.isSafeInteger(ms) || ms < 0 || ms > MAX_TIMESTAMP) {
      throw new RangeError('uuidv7: clock out of range');
    }
    const rand = new Uint8Array(10);
    random(rand);
    if (ms > lastMs) {
      // New millisecond: seed the counter with 11 random bits so there is headroom to increment.
      counter = (((rand[0] ?? 0) << 3) | ((rand[1] ?? 0) >> 5)) & 0x7ff;
    } else {
      ms = lastMs;
      counter += 1;
      if (counter > MAX_COUNTER) {
        ms += 1;
        counter = 0;
      }
    }
    lastMs = ms;

    const bytes = new Uint8Array(16);
    let t = ms;
    for (let i = 5; i >= 0; i -= 1) {
      bytes[i] = t % 256;
      t = Math.floor(t / 256);
    }
    bytes[6] = 0x70 | (counter >> 8);
    bytes[7] = counter & 0xff;
    bytes[8] = 0x80 | ((rand[2] ?? 0) & 0x3f);
    bytes.set(rand.subarray(3, 10), 9);

    const h = hex(bytes);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };
}

const defaultGenerator = createUuidV7Generator();

/** UUIDv7 from the process-wide generator (monotonic within this module instance). */
export function uuidv7(): string {
  return defaultGenerator();
}

/** Milliseconds since the epoch encoded in a UUIDv7. */
export function uuidV7Timestamp(id: string): number {
  if (!isUuidV7(id)) throw new TypeError('not a UUIDv7');
  return Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}
