import { describe, expect, it } from 'vitest';

import { controlPipeName, shortPipeName } from './pipe-name.ts';

const SID = 'S-1-5-21-1004336348-1177238915-682003330-1001';

describe('controlPipeName', () => {
  it('builds \\\\.\\pipe\\<base>-<sid> with the contract default base', () => {
    expect(controlPipeName(SID)).toBe(`\\\\.\\pipe\\escritorio-ctl-${SID}`);
    expect(controlPipeName(SID, 'escritorio-ctl-test.1_a')).toBe(
      `\\\\.\\pipe\\escritorio-ctl-test.1_a-${SID}`,
    );
    expect(controlPipeName(SID, 'a'.repeat(128))).toMatch(/^\\\\\.\\pipe\\a{128}-S-1-5-21-/);
  });

  it.each(['', 'a/b', 'a\\b', '..\\x', 'a b', 'ç', 'a'.repeat(129), '\\\\.\\pipe\\x', 'a:b'])(
    'rejects base %j',
    (base) => {
      expect(() => controlPipeName(SID, base)).toThrow(TypeError);
    },
  );

  it.each(['', 'S-1', 'S-1-5-21-1-2-3-1001\\x', '..', 'S-1-5-21-1-2-3-1001 '])(
    'rejects SID %j',
    (sid) => {
      expect(() => controlPipeName(sid)).toThrow(TypeError);
    },
  );

  it('error messages carry no input', () => {
    try {
      controlPipeName('S-1-evil-sid', 'base');
    } catch (e) {
      expect((e as Error).message).not.toContain('evil');
    }
  });
});

describe('shortPipeName', () => {
  it('strips the local pipe prefix', () => {
    expect(shortPipeName(controlPipeName(SID))).toBe(`escritorio-ctl-${SID}`);
    expect(shortPipeName('\\\\.\\PIPE\\abc')).toBe('abc');
  });

  it.each([
    'abc',
    '\\\\server\\pipe\\abc',
    '\\\\.\\pipe\\',
    "\\\\.\\pipe\\a'b",
    '\\\\.\\pipe\\a\\b',
    '\\\\.\\pipe\\a$b',
  ])('rejects %j', (name) => {
    expect(shortPipeName(name)).toBeNull();
  });
});
