/**
 * Small pure helpers of the metrics (docs/dados/metricas.md §1 conventions). No clock, no locale, no `node:*`.
 */
import type { TokenTotals } from './types.ts';

/** Convention 9: `\` becomes `/`, lower case, no trailing `/`. The stored `target` is never altered. */
export function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').toLowerCase().replace(/\/+$/, '');
}

/** Order of code units, never of locale (convention 7). */
export function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Convention 3: ISO 8601 UTC -> epoch milliseconds. A malformed timestamp is a bug upstream: fail loudly. */
export function parseTimestamp(ts: string, eventId: string): number {
  const value = Date.parse(ts);
  if (!Number.isFinite(value)) {
    throw new RangeError(`event ${eventId} has an invalid timestamp: ${JSON.stringify(ts)}`);
  }
  return value;
}

/** Duration between two instants; never negative (an end before its start is out-of-order noise, not a duration). */
export function span(from: number, to: number): number {
  return Math.max(0, to - from);
}

/** Convention 8: nearest rank, no interpolation. `null` for an empty list. */
export function percentile(sortedAscending: readonly number[], p: number): number | null {
  const n = sortedAscending.length;
  if (n === 0) return null;
  const rank = Math.min(n, Math.max(1, Math.ceil((p / 100) * n)));
  return sortedAscending[rank - 1] ?? null;
}

/** Own-key record from entries: safe for keys such as "__proto__" (a plain assignment would set the prototype). */
export function recordOf<V>(entries: Iterable<readonly [string, V]>): Record<string, V> {
  return Object.fromEntries(entries);
}

export function emptyTokens(): TokenTotals {
  return { input: 0, output: 0, cache_creation: 0, cache_read: 0, total: 0 };
}

export function addInto(target: TokenTotals, part: Omit<TokenTotals, 'total'>): void {
  target.input += part.input;
  target.output += part.output;
  target.cache_creation += part.cache_creation;
  target.cache_read += part.cache_read;
  target.total += part.input + part.output + part.cache_creation + part.cache_read;
}

/** Sums the tokens that exist; `null` when none exists (unavailable is never zero). */
export function sumTokens(list: Iterable<TokenTotals | null>): TokenTotals | null {
  let sum: TokenTotals | null = null;
  for (const tokens of list) {
    if (tokens === null) continue;
    sum ??= emptyTokens();
    addInto(sum, tokens);
  }
  return sum;
}

/** `value[key]` of a parsed JSON value, or `undefined` when it is not an object with that own key. */
export function field(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
}

export function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
