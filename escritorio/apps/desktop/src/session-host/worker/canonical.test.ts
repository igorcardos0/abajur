import { createHash } from 'node:crypto';

import { toSafeJson } from '@escritorio/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson, canonicalSha256, sha256Hex } from './canonical.ts';

describe('canonicalJson', () => {
  it('sorts keys at every level and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1, 2], c: 'x' } })).toBe(
      '{"a":{"c":"x","d":[3,1,2]},"b":1}',
    );
  });

  it('drops undefined members and prototype keys', () => {
    const value = JSON.parse('{"a":1,"__proto__":{"x":1}}') as Record<string, unknown>;
    value.b = undefined;
    expect(canonicalJson(value)).toBe('{"a":1}');
  });

  it('refuses values that are not JSON', () => {
    expect(canonicalJson({ f: () => 1 })).toBeUndefined();
    expect(canonicalJson({ n: Number.NaN })).toBeUndefined();
    expect(canonicalJson(new Map())).toBeUndefined();
  });

  it('does not depend on key insertion order (property)', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.jsonValue()), (obj) => {
        const reversed = Object.fromEntries(Object.entries(obj).reverse());
        expect(canonicalJson(reversed)).toBe(canonicalJson(obj));
      }),
    );
  });

  it('is parseable JSON equal to the input (property)', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const text = canonicalJson(value);
        expect(text).toBeDefined();
        const safe = toSafeJson(value);
        expect(safe.ok).toBe(true);
        if (safe.ok)
          expect(JSON.parse(text ?? 'null')).toEqual(JSON.parse(JSON.stringify(safe.value)));
      }),
    );
  });
});

describe('canonicalSha256', () => {
  it('is the SHA-256 hex of the canonical text', () => {
    const expected = createHash('sha256').update('{"a":1,"b":[true,null]}').digest('hex');
    expect(canonicalSha256({ b: [true, null], a: 1 })).toBe(expected);
    expect(sha256Hex('{"a":1,"b":[true,null]}')).toBe(expected);
  });

  it('changes when any value changes', () => {
    expect(canonicalSha256({ command: 'echo a' })).not.toBe(canonicalSha256({ command: 'echo b' }));
  });
});
