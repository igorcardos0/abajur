import { z } from 'zod';

/** JSON value as received from untrusted sources (hooks, SDK stream, transcripts). */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
// eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style -- recursive JSON type: Record<> cannot reference itself.
export interface JsonObject {
  [key: string]: JsonValue;
}

/** Keys never copied from untrusted objects (SR-042: prototype pollution). */
export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

export const MAX_JSON_DEPTH = 64;

export type SafeJsonResult =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly code: 'PAYLOAD_TOO_DEEP' | 'PAYLOAD_NOT_JSON' };

/**
 * Deep-copies an untrusted value into fresh plain objects/arrays (SR-042): drops `__proto__`,
 * `constructor` and `prototype` keys and `undefined` values, rejects non-JSON values (functions,
 * symbols, bigint, non-finite numbers, class instances) and nesting deeper than {@link MAX_JSON_DEPTH}.
 * Never merges into an existing object.
 */
export function toSafeJson(input: unknown, maxDepth = MAX_JSON_DEPTH): SafeJsonResult {
  // Held in an object so the closure's assignments are visible to control-flow analysis.
  const state: { failure: 'PAYLOAD_TOO_DEEP' | 'PAYLOAD_NOT_JSON' | null } = { failure: null };

  const copy = (value: unknown, depth: number): JsonValue | undefined => {
    if (state.failure) return undefined;
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
      if (Number.isFinite(value)) return value;
      state.failure = 'PAYLOAD_NOT_JSON';
      return undefined;
    }
    if (value === undefined) return undefined;
    if (typeof value !== 'object') {
      state.failure = 'PAYLOAD_NOT_JSON';
      return undefined;
    }
    if (depth >= maxDepth) {
      state.failure = 'PAYLOAD_TOO_DEEP';
      return undefined;
    }
    if (Array.isArray(value)) {
      const out: JsonValue[] = [];
      for (const item of value as unknown[]) {
        const c = copy(item, depth + 1);
        out.push(c === undefined ? null : c);
      }
      return out;
    }
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      state.failure = 'PAYLOAD_NOT_JSON';
      return undefined;
    }
    const out: JsonObject = {};
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      const c = copy((value as Record<string, unknown>)[key], depth + 1);
      if (c !== undefined) out[key] = c;
    }
    return out;
  };

  const value = copy(input, 0);
  if (state.failure) return { ok: false, code: state.failure };
  return { ok: true, value: value ?? null };
}

export function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** SEC-039: most JSON values (objects, arrays and scalars) one validated value may hold. */
export const MAX_JSON_NODES = 1_000_000;
/** SEC-039: most UTF-16 units of all strings and keys of one validated value (16 Mi: an 8 MiB event, escaped). */
export const MAX_JSON_STRING_UNITS = 16 * 1024 * 1024;

/**
 * SEC-039 (O3-CORR ciclo 1): iterative bounds check of an untrusted value BEFORE any recursive validation (`z.json()`
 * recurses and threw `RangeError` at depth 20 000): depth ≤ {@link MAX_JSON_DEPTH}, nodes ≤ {@link MAX_JSON_NODES},
 * string units ≤ {@link MAX_JSON_STRING_UNITS}. Returns the reason, or `null` when the value is within bounds. Never
 * throws, never recurses; types are left to the schema that runs after it.
 */
export function jsonBoundsViolation(
  input: unknown,
): 'too_deep' | 'too_many_nodes' | 'too_long' | null {
  const stack: [unknown, number][] = [[input, 0]];
  let nodes = 0;
  let units = 0;
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const [value, depth] = top;
    nodes += 1;
    if (nodes > MAX_JSON_NODES) return 'too_many_nodes';
    if (typeof value === 'string') {
      units += value.length;
      if (units > MAX_JSON_STRING_UNITS) return 'too_long';
      continue;
    }
    if (value === null || typeof value !== 'object') continue;
    if (depth >= MAX_JSON_DEPTH) return 'too_deep';
    if (Array.isArray(value)) {
      for (const item of value as unknown[]) stack.push([item, depth + 1]);
      continue;
    }
    for (const key of Object.keys(value)) {
      units += key.length;
      if (units > MAX_JSON_STRING_UNITS) return 'too_long';
      stack.push([(value as Record<string, unknown>)[key], depth + 1]);
    }
  }
  return null;
}

function bounded<T extends z.ZodType>(schema: T) {
  return z
    .unknown()
    .superRefine((value, ctx) => {
      const violation = jsonBoundsViolation(value);
      if (violation !== null) ctx.addIssue({ code: 'custom', message: `JSON ${violation}` });
    })
    .pipe(schema);
}

/**
 * Schema for a raw third-party JSON object: tolerant to any field, but JSON-only values. SEC-039: bounded (depth,
 * nodes, string units) before the recursive check, so a hostile value gives `success: false`, never `RangeError`.
 */
export const JsonObjectSchema: z.ZodType<JsonObject> = bounded(z.record(z.string(), z.json()));

/** Any JSON value, bounded like {@link JsonObjectSchema} (SEC-039: `ReplaySnapshot.state`). */
export const JsonValueSchema: z.ZodType<JsonValue> = bounded(z.json());
