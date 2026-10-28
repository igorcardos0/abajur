/**
 * Transient batches (SEC-006 / COD-04): while `reduceMany` applies a batch of events, the intermediate states are
 * never observable, so the maps and arrays the batch itself created can be updated in place instead of copied on
 * every event. Everything created inside a batch is registered in a batch-local `WeakSet`; anything else (the input
 * state, a seek checkpoint, a frozen object) is copied once, then the copy is fresh and mutable for the rest of the
 * batch. The result is the same plain-JSON state as the copy-on-write path, and the reducer stays pure from the
 * caller's point of view: no object the caller can see is ever mutated.
 *
 * Distinct lists (files read/written, denied ids, dedup leaves) also get a batch-local `Set` index, so membership is
 * O(1) instead of `includes` over the whole list.
 *
 * Synchronous only: the batch is a module-level slot saved and restored around `runBatch` (reentrant).
 */
import { setOwn } from './records.ts';

interface Batch {
  readonly fresh: WeakSet<object>;
  readonly index: WeakMap<readonly string[], Set<string>>;
  readonly memo: WeakMap<object, unknown>;
}

let current: Batch | null = null;

/** Runs `fn` inside a new batch (objects of an outer batch are not fresh in this one). */
export function runBatch<T>(fn: () => T): T {
  const previous = current;
  current = { fresh: new WeakSet(), index: new WeakMap(), memo: new WeakMap() };
  try {
    return fn();
  } finally {
    current = previous;
  }
}

/** True inside `runBatch`. */
export function inBatch(): boolean {
  return current !== null;
}

/** Marks `value` as created by the running batch (no-op outside a batch). */
export function fresh<T extends object>(value: T): T {
  current?.fresh.add(value);
  return value;
}

export function isFresh(value: object): boolean {
  return current?.fresh.has(value) ?? false;
}

/** `record` itself when fresh, else a fresh shallow copy. */
export function writableRecord<T>(record: Readonly<Record<string, T>>): Record<string, T> {
  if (isFresh(record)) return record;
  return fresh({ ...record });
}

/** `record` with `key` set: in place when fresh, else on a fresh copy. Own property even for `__proto__`. */
export function withKey<T>(
  record: Readonly<Record<string, T>>,
  key: string,
  value: T,
): Record<string, T> {
  const next = writableRecord(record);
  setOwn(next, key, value);
  return next;
}

/** `list` with `value` appended: in place when fresh, else on a fresh copy. */
export function appended<T>(list: readonly T[], value: T): readonly T[] {
  if (isFresh(list)) {
    (list as T[]).push(value);
    return list;
  }
  return fresh([...list, value]);
}

function indexOf(list: readonly string[]): Set<string> | null {
  if (current === null) return null;
  let set = current.index.get(list);
  if (set === undefined) {
    set = new Set(list);
    current.index.set(list, set);
  }
  return set;
}

/** Membership in a list of distinct strings (O(1) amortized inside a batch). */
export function hasDistinct(list: readonly string[], value: string): boolean {
  if (list.length < 16) return list.includes(value);
  return indexOf(list)?.has(value) ?? list.includes(value);
}

/** `list` with `value` added when absent (same list when present); keeps the index of the result. */
export function addDistinct(list: readonly string[], value: string): readonly string[] {
  if (hasDistinct(list, value)) return list;
  const next = appended(list, value);
  if (current !== null) {
    const old = current.index.get(list);
    if (old !== undefined) {
      if (next === list) old.add(value);
      else current.index.set(next, new Set(old).add(value));
    }
  }
  return next;
}

/**
 * Batch-local value derived from `key` (built once per batch, dropped with the batch). Outside a batch it is built on
 * every call. The caller keeps it in sync with in-place updates (see `peekMemo`).
 */
export function batchMemo<V>(key: object, build: () => V): V {
  if (current === null) return build();
  if (current.memo.has(key)) return current.memo.get(key) as V;
  const value = build();
  current.memo.set(key, value);
  return value;
}

/** The memo of `key` in the running batch, if it was built (never builds). */
export function peekMemo(key: object): unknown {
  return current?.memo.get(key);
}
