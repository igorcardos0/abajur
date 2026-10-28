// RNF-03 (integrity): the pure parts. What a fixture must leave in the database, and how its lines are written to the
// spool in chunks with deliberate duplicates (a line written twice must be stored once: idempotence by `event_id`).
import type { ExpectedFixture } from '../../fixtures/qa/to-spool.ts';

import { createRng } from './rng.ts';

export interface ExpectedHookCounts {
  /** Events that reach the database from the spool of the hook (`sources.hook` of the .expected.json). */
  readonly total: number;
  /** Per kind, only the kinds of hook events (`usage` comes from transcripts, `user_action` from the app). */
  readonly byKind: Readonly<Record<string, number>>;
}

/**
 * What the spool alone (no transcript files, no user action) must produce, read from `<fixture>.expected.json`.
 * The generator keeps `usage` for transcript events and `user_action` for app events: the function checks that the
 * file agrees (`sources.transcript === kinds.usage`, `sources.app === kinds.user_action`) and throws if it does not,
 * because then the subtraction below would be a guess.
 */
export function expectedHookCounts(expected: ExpectedFixture): ExpectedHookCounts {
  const kinds = expected.kinds;
  const usage = kinds.usage ?? 0;
  const userAction = kinds.user_action ?? 0;
  if ((expected.sources.transcript ?? 0) !== usage || (expected.sources.app ?? 0) !== userAction) {
    throw new Error(
      `${expected.fixture}: sources and kinds disagree (transcript ${String(expected.sources.transcript)} vs usage ${String(usage)}, app ${String(expected.sources.app)} vs user_action ${String(userAction)})`,
    );
  }
  const byKind: Record<string, number> = {};
  for (const [kind, count] of Object.entries(kinds)) {
    if (kind === 'usage' || kind === 'user_action' || count === 0) continue;
    byKind[kind] = count;
  }
  const total = Object.values(byKind).reduce((sum, count) => sum + count, 0);
  if (total !== expected.sources.hook) {
    throw new Error(
      `${expected.fixture}: hook kinds add up to ${String(total)} but sources.hook is ${String(expected.sources.hook)}`,
    );
  }
  return { total, byKind };
}

export interface KindDifference {
  readonly kind: string;
  readonly expected: number;
  readonly actual: number;
}

/** Kinds whose count in the database differs from the expected one (both directions). Empty = they agree. */
export function compareKinds(
  expected: Readonly<Record<string, number>>,
  actual: Readonly<Record<string, number>>,
): KindDifference[] {
  const kinds = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  const differences: KindDifference[] = [];
  for (const kind of [...kinds].sort()) {
    const wanted = expected[kind] ?? 0;
    const got = actual[kind] ?? 0;
    if (wanted !== got) differences.push({ kind, expected: wanted, actual: got });
  }
  return differences;
}

/** Sums the per-kind counts of several sessions. */
export function sumKinds(
  parts: readonly Readonly<Record<string, number>>[],
): Record<string, number> {
  const total: Record<string, number> = {};
  for (const part of parts) {
    for (const [kind, count] of Object.entries(part)) total[kind] = (total[kind] ?? 0) + count;
  }
  return total;
}

export interface ChunkPlan<T> {
  /** Lines to append, chunk by chunk: the originals in order, with replays of earlier lines mixed in. */
  readonly chunks: readonly (readonly T[])[];
  /** Replays added on purpose (every one is a duplicate of a line written earlier). */
  readonly duplicates: number;
}

/**
 * Splits `lines` into chunks of `chunkSize`. After each chunk (except the first) it replays `duplicateRatio` of the
 * chunk's size from lines already written, and the last chunk also replays the first `tailReplay` lines, so duplicates
 * land both "soon after" and "long after" the original. Deterministic for a seed.
 */
export function planChunks<T>(
  lines: readonly T[],
  chunkSize: number,
  duplicateRatio: number,
  seed: number,
  tailReplay = 5,
): ChunkPlan<T> {
  if (!Number.isInteger(chunkSize) || chunkSize < 1)
    throw new RangeError('chunkSize must be an integer >= 1');
  if (duplicateRatio < 0 || duplicateRatio > 1)
    throw new RangeError('duplicateRatio must be within 0..1');
  const rng = createRng(seed);
  const chunks: T[][] = [];
  let duplicates = 0;
  for (let start = 0; start < lines.length; start += chunkSize) {
    const chunk = lines.slice(start, start + chunkSize);
    if (start > 0) {
      const replays = Math.round(chunk.length * duplicateRatio);
      for (let index = 0; index < replays; index += 1) {
        const pick = lines[Math.floor(rng() * start)];
        if (pick !== undefined) {
          chunk.splice(Math.floor(rng() * (chunk.length + 1)), 0, pick);
          duplicates += 1;
        }
      }
    }
    chunks.push(chunk);
  }
  const replayHead = lines.slice(0, Math.min(tailReplay, lines.length));
  if (replayHead.length > 0 && chunks.length > 0) {
    chunks.push([...replayHead]);
    duplicates += replayHead.length;
  }
  return { chunks, duplicates };
}
