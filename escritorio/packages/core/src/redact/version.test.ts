// REDACT_VERSION (SR-067) and the pure-TS SHA-256 (checked against node:crypto).
import { createHash, randomBytes } from 'node:crypto';
import { canonicalizeRedactRules, type RedactRulesFile } from '@escritorio/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeRedactVersion } from './engine.ts';
import { REDACT_VERSION, RULES_FILE } from './index.ts';
import { sha256Hex, utf8Encode, utf8Length } from './sha256.ts';

const nodeHex = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

describe('sha256 (pure TS)', () => {
  it('matches the FIPS vectors', () => {
    expect(sha256Hex(utf8Encode(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(sha256Hex(utf8Encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
  it('matches node:crypto on random inputs of every length around the block boundaries', () => {
    for (let n = 0; n < 200; n++) {
      const b = new Uint8Array(randomBytes(n));
      expect(sha256Hex(b)).toBe(nodeHex(b));
    }
    const big = new Uint8Array(randomBytes(100_000));
    expect(sha256Hex(big)).toBe(nodeHex(big));
  });
  it('utf8Encode matches Buffer for any string (lone surrogates → U+FFFD)', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (s) => {
        const mine = utf8Encode(s);
        expect(Buffer.from(mine).equals(Buffer.from(s, 'utf8'))).toBe(true);
        expect(utf8Length(s)).toBe(mine.length);
      }),
      { numRuns: 2000, seed: 20261028 },
    );
  });
});

describe('REDACT_VERSION', () => {
  it('is <catalog_version>+<sha256(JCS)[0..12]> of the loaded file', () => {
    const canonical = canonicalizeRedactRules(RULES_FILE);
    const expected = `${(RULES_FILE as RedactRulesFile).catalog_version}+${createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 12)}`;
    expect(REDACT_VERSION).toBe(expected);
    expect(REDACT_VERSION).toMatch(/^1\.\d+\.\d+\+[0-9a-f]{12}$/);
  });
  it('changes when any rule changes', () => {
    const changed = structuredClone(RULES_FILE) as RedactRulesFile;
    const first = changed.rules[0];
    if (!first) throw new Error('sem regras');
    first.priority -= 1;
    expect(computeRedactVersion(changed)).not.toBe(REDACT_VERSION);
    const pattern = structuredClone(RULES_FILE) as RedactRulesFile;
    const last = pattern.rules.at(-1);
    if (!last) throw new Error('sem regras');
    last.description += ' ';
    expect(computeRedactVersion(pattern)).not.toBe(REDACT_VERSION);
  });
});
