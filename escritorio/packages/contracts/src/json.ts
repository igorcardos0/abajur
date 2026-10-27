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

/** Schema for a raw third-party JSON object: tolerant to any field, but JSON-only values. */
export const JsonObjectSchema: z.ZodType<JsonObject> = z.record(z.string(), z.json());
