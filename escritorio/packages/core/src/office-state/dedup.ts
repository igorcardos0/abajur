/**
 * Persistent (immutable) set of deduplication keys with structural sharing: a 64 × 64 trie of small arrays
 * addressed by the FNV-1a hash of the key. Adding a key copies one top array, one middle array and one leaf
 * (~130 slots), never the whole set, so reducing 20 thousand events stays linear and every intermediate state
 * can be kept by the seek index. Plain JSON: arrays of `null` / arrays / strings.
 *
 * Exact membership (the keys themselves are stored, the hash only picks the bucket): no false positive.
 */
import { addDistinct, fresh, hasDistinct, isFresh } from './transient.ts';

const FANOUT = 64;
const MASK = FANOUT - 1;

export type DedupLeaf = readonly string[];
export type DedupMid = readonly (DedupLeaf | null)[];

export interface DedupSet {
  readonly size: number;
  readonly buckets: readonly (DedupMid | null)[];
}

/** FNV-1a 32-bit over UTF-16 code units (deterministic, no locale). */
export function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function emptyArray<T>(): (T | null)[] {
  return new Array<T | null>(FANOUT).fill(null);
}

export function emptyDedupSet(): DedupSet {
  return { size: 0, buckets: emptyArray<DedupMid>() };
}

function slots(key: string): readonly [number, number] {
  const hash = fnv1a32(key);
  return [hash & MASK, (hash >>> 6) & MASK];
}

export function dedupHas(set: DedupSet, key: string): boolean {
  const [top, mid] = slots(key);
  const leaf = set.buckets[top]?.[mid];
  return leaf === undefined || leaf === null ? false : hasDistinct(leaf, key);
}

/**
 * Returns a new set with `key` (the same set when it is already there). Never mutates `set` outside a transient
 * batch; inside one (transient.ts) the arrays the batch created are updated in place and the leaf membership is a
 * `Set`, so colliding keys (12 bits of bucket) stay O(1) amortized (SEC-006).
 */
export function dedupAdd(set: DedupSet, key: string): DedupSet {
  const [top, mid] = slots(key);
  const midArray = set.buckets[top] ?? null;
  const leaf = midArray?.[mid] ?? null;
  if (leaf !== null && hasDistinct(leaf, key)) return set;
  const nextMid: (DedupLeaf | null)[] =
    midArray === null
      ? fresh(emptyArray<DedupLeaf>())
      : isFresh(midArray)
        ? (midArray as (DedupLeaf | null)[])
        : fresh([...midArray]);
  nextMid[mid] = leaf === null ? fresh([key]) : addDistinct(leaf, key);
  const nextBuckets: (DedupMid | null)[] = isFresh(set.buckets)
    ? (set.buckets as (DedupMid | null)[])
    : fresh([...set.buckets]);
  nextBuckets[top] = nextMid;
  return { size: set.size + 1, buckets: nextBuckets };
}

/** Structural check used when restoring a snapshot. */
export function isDedupSet(value: unknown): value is DedupSet {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { size?: unknown; buckets?: unknown };
  if (typeof v.size !== 'number' || !Number.isInteger(v.size) || v.size < 0) return false;
  if (!Array.isArray(v.buckets) || v.buckets.length !== FANOUT) return false;
  let count = 0;
  const buckets = v.buckets as unknown[];
  for (let t = 0; t < FANOUT; t += 1) {
    const mid = buckets[t];
    if (mid === null) continue;
    if (!Array.isArray(mid) || mid.length !== FANOUT) return false;
    for (let m = 0; m < FANOUT; m += 1) {
      const leaf: unknown = (mid as unknown[])[m];
      if (leaf === null) continue;
      if (!Array.isArray(leaf)) return false;
      for (const k of leaf as unknown[]) {
        // Every key must sit in its own bucket, or `dedupHas` would miss it.
        if (typeof k !== 'string') return false;
        const [top, sub] = slots(k);
        if (top !== t || sub !== m) return false;
      }
      count += leaf.length;
    }
  }
  return count === v.size;
}
