// SEC-039 (O3-CORR ciclo 1, rest of SEC-022): a hostile JSON value gives a validation error, never a RangeError.
import { describe, expect, it } from 'vitest';

import { ReplaySnapshotSchema } from './ipc.ts';
import {
  JsonObjectSchema,
  JsonValueSchema,
  MAX_JSON_DEPTH,
  MAX_JSON_NODES,
  MAX_JSON_STRING_UNITS,
  jsonBoundsViolation,
} from './json.ts';

function deep(levels: number): unknown {
  let v: unknown = 'fundo';
  for (let i = 0; i < levels; i++) v = i % 2 === 0 ? { a: v } : [v];
  return v;
}

describe('bounded JSON schemas (SEC-039)', () => {
  it('depth 1 000 and 20 000: success false, no exception', () => {
    for (const levels of [1_000, 20_000]) {
      const value = { root: deep(levels) };
      expect(() => JsonObjectSchema.safeParse(value)).not.toThrow();
      expect(JsonObjectSchema.safeParse(value).success).toBe(false);
      expect(JsonValueSchema.safeParse(value).success).toBe(false);
    }
  });

  it('accepts the depth limit itself and ordinary payloads', () => {
    expect(JsonObjectSchema.safeParse({ root: deep(MAX_JSON_DEPTH - 2) }).success).toBe(true);
    const payload = { tool_input: { command: 'ls', args: [1, true, null, 'x'] } };
    const parsed = JsonObjectSchema.safeParse(payload);
    expect(parsed).toMatchObject({ success: true, data: payload });
  });

  it('too many nodes and too many string units are refused', () => {
    expect(jsonBoundsViolation(new Array(MAX_JSON_NODES + 1).fill(0))).toBe('too_many_nodes');
    const big = 'x'.repeat(MAX_JSON_STRING_UNITS / 2 + 1);
    expect(jsonBoundsViolation({ a: big, b: big })).toBe('too_long');
    expect(JsonObjectSchema.safeParse({ a: big, b: big }).success).toBe(false);
    expect(jsonBoundsViolation({ a: 'ok' })).toBeNull();
  });

  it('still refuses non-JSON values (the recursive check runs after the bounds)', () => {
    expect(JsonObjectSchema.safeParse({ f: () => 1 }).success).toBe(false);
    expect(JsonObjectSchema.safeParse({ n: Number.NaN }).success).toBe(false);
    expect(JsonObjectSchema.safeParse([1]).success).toBe(false);
  });

  it('ReplaySnapshot.state is JSON and bounded (no longer z.unknown())', () => {
    const base = {
      seq: 1,
      ts: '2026-10-28T10:00:00.000Z',
      eventId: '019a2b3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
      stateVersion: 1,
    };
    expect(ReplaySnapshotSchema.safeParse({ ...base, state: { agents: [] } }).success).toBe(true);
    expect(() => ReplaySnapshotSchema.safeParse({ ...base, state: deep(20_000) })).not.toThrow();
    expect(ReplaySnapshotSchema.safeParse({ ...base, state: deep(20_000) }).success).toBe(false);
    expect(ReplaySnapshotSchema.safeParse({ ...base, state: { f: () => 1 } }).success).toBe(false);
  });
});
