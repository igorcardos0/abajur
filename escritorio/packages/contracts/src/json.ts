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

/** Why {@link jsonBoundsViolation} refused a value. */
export type JsonBoundsViolation = 'too_deep' | 'too_many_nodes' | 'too_long' | 'not_plain';

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * SEC-039 (O3-CORR ciclo 1): iterative bounds check of an untrusted value BEFORE any recursive validation (`z.json()`
 * recurses and threw `RangeError` at depth 20 000): depth ≤ {@link MAX_JSON_DEPTH}, nodes ≤ {@link MAX_JSON_NODES},
 * string units ≤ {@link MAX_JSON_STRING_UNITS}. Returns the reason, or `null` when the value is within bounds. Never
 * throws, never recurses; types are left to the schema that runs after it.
 *
 * SEC-060 (O3-CORR ciclo 2): the children of a node are counted BEFORE they are pushed (`nodes + length`), so a sparse
 * array of length 5e7 or an array pointing 200 000 times to itself is refused without growing the stack; a sparse
 * array, an object whose prototype is not `Object.prototype`/`null` (class instance, `Proxy` of one), an accessor
 * property (getter) and anything that throws while being read (`Proxy` traps) are `not_plain`. A structured clone of
 * JSON keeps none of those, so valid JSON is unaffected.
 */
export function jsonBoundsViolation(input: unknown): JsonBoundsViolation | null {
  try {
    return boundsOf(input);
  } catch {
    return 'not_plain';
  }
}

function boundsOf(input: unknown): JsonBoundsViolation | null {
  const stack: [unknown, number][] = [[input, 0]];
  let nodes = 1;
  let units = 0;
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const [value, depth] = top;
    if (typeof value === 'string') {
      units += value.length;
      if (units > MAX_JSON_STRING_UNITS) return 'too_long';
      continue;
    }
    if (value === null || typeof value !== 'object') continue;
    if (depth >= MAX_JSON_DEPTH) return 'too_deep';
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) return 'not_plain';
      const items = value as unknown[];
      nodes += items.length;
      if (nodes > MAX_JSON_NODES) return 'too_many_nodes';
      for (let i = 0; i < items.length; i += 1) {
        if (!Object.hasOwn(items, i)) return 'not_plain';
        stack.push([items[i], depth + 1]);
      }
      continue;
    }
    if (!isPlainObject(value)) return 'not_plain';
    const keys = Object.keys(value);
    nodes += keys.length;
    if (nodes > MAX_JSON_NODES) return 'too_many_nodes';
    for (const key of keys) {
      units += key.length;
      if (units > MAX_JSON_STRING_UNITS) return 'too_long';
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || !('value' in descriptor)) return 'not_plain';
      stack.push([descriptor.value, depth + 1]);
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
