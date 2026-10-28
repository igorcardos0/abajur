// Canonical JSON and its SHA-256 (SR-077): the `inputSha256` of an interaction binds the answer to the exact tool
// input the SDK asked about. Keys are sorted (code unit order) at every level, `undefined` members are dropped,
// arrays keep their order, numbers and strings use `JSON.stringify`. The input goes through `toSafeJson` first
// (no prototype keys, no functions/class instances, bounded depth), so the same value always gives the same hash.
import { createHash } from 'node:crypto';

import { toSafeJson, type JsonValue } from '@escritorio/contracts';

function write(value: JsonValue): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(write).join(',')}]`;
  const keys = Object.keys(value).sort();
  const parts: string[] = [];
  for (const key of keys) {
    const member = value[key];
    if (member === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${write(member)}`);
  }
  return `{${parts.join(',')}}`;
}

/** Deterministic JSON text of a JSON-like value; `undefined` when it is not JSON (or too deep). */
export function canonicalJson(value: unknown): string | undefined {
  const safe = toSafeJson(value);
  return safe.ok ? write(safe.value) : undefined;
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** SHA-256 (hex) of the canonical JSON of `value`; `undefined` when it is not JSON. */
export function canonicalSha256(value: unknown): string | undefined {
  const text = canonicalJson(value);
  return text === undefined ? undefined : sha256Hex(text);
}
