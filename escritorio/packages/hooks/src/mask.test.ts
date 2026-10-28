import { describe, expect, it } from 'vitest';

import type { JsonObject, JsonValue } from './json.ts';
import { MASK, maskHandler, maskSecrets } from './mask.ts';

/** Masking of everything the installer shows (SR-021, HI-14). Fake values only. */

describe('maskSecrets', () => {
  it('walks arrays: the secrets of the items are masked, the rest is copied', () => {
    const input: JsonValue = [
      { name: 'one', apiKey: 'FAKE-KEY-1' },
      ['nested', { password: 'FAKE-PASSWORD' }],
      'plain',
      7,
      null,
      true,
    ];
    expect(maskSecrets(input)).toEqual([
      { name: 'one', apiKey: MASK },
      ['nested', { password: MASK }],
      'plain',
      7,
      null,
      true,
    ]);
  });

  it('masks the value of every key whose name looks sensitive, in any case, at any depth', () => {
    const input: JsonValue = {
      Authorization: 'Bearer FAKE',
      outer: { clientSecret: 'FAKE', refresh_token: 'FAKE', Credentials: { a: 1 }, harmless: 'x' },
      PASSWORD: 'FAKE',
      apikey: 'FAKE',
      monkey: 'banana', // contains "key": masked on purpose (the rule is by name, not by meaning)
      timeout: 10,
    };
    expect(maskSecrets(input)).toEqual({
      Authorization: MASK,
      outer: { clientSecret: MASK, refresh_token: MASK, Credentials: MASK, harmless: 'x' },
      PASSWORD: MASK,
      apikey: MASK,
      monkey: MASK,
      timeout: 10,
    });
  });

  it('masks every value of an env block, whatever its name, and an env that is not an object', () => {
    expect(maskSecrets({ env: { PATH: 'C:\\x', ANTHROPIC_API_KEY: 'FAKE' } })).toEqual({
      env: { PATH: MASK, ANTHROPIC_API_KEY: MASK },
    });
    expect(maskSecrets({ env: 'A=1;B=2' })).toEqual({ env: MASK });
    expect(maskSecrets({ env: ['A=1'] })).toEqual({ env: MASK });
    expect(maskSecrets({ env: null })).toEqual({ env: MASK });
  });

  it('masks the argument after a sensitive flag and the value of --flag=value', () => {
    const input: JsonValue = {
      args: [
        'observe',
        '--token=FAKE-1',
        '--api-key',
        'FAKE-2',
        '--model=opus',
        '-k',
        'kept',
        '--secret',
        'FAKE-3',
      ],
    };
    expect(maskSecrets(input)).toEqual({
      args: [
        'observe',
        `--token=${MASK}`,
        '--api-key',
        MASK,
        '--model=opus',
        '-k',
        'kept',
        '--secret',
        MASK,
      ],
    });
  });

  it('masks a value after a sensitive flag even when it is not a string', () => {
    const args: JsonValue[] = ['--token', 123, '--password', { nested: 'FAKE' }, 'after'];
    expect(maskSecrets({ args })).toEqual({ args: ['--token', MASK, '--password', MASK, 'after'] });
  });

  it('walks the non-string arguments that do not follow a flag', () => {
    const args: JsonValue[] = [{ secretNote: 'FAKE', other: 1 }, 2, null];
    expect(maskSecrets({ args })).toEqual({
      args: [{ secretNote: MASK, other: 1 }, 2, null],
    });
  });

  it('treats `args` that is not an array as any other value', () => {
    expect(maskSecrets({ args: { token: 'FAKE', mode: 'x' } })).toEqual({
      args: { token: MASK, mode: 'x' },
    });
    expect(maskSecrets({ args: 'a b c' })).toEqual({ args: 'a b c' });
  });

  it('returns primitives as they are', () => {
    expect(maskSecrets('text')).toBe('text');
    expect(maskSecrets(3)).toBe(3);
    expect(maskSecrets(null)).toBeNull();
    expect(maskSecrets(false)).toBe(false);
  });

  it('does not modify its input and does not create prototype keys', () => {
    const input = JSON.parse(
      '{"__proto__":{"polluted":"yes"},"token":"FAKE","list":[{"key":"FAKE"}]}',
    ) as JsonObject;
    const snapshot = JSON.stringify(input);
    const out = maskSecrets(input) as JsonObject;
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(out.token).toBe(MASK);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(out)).not.toBe(Object.prototype);
  });
});

describe('maskHandler', () => {
  it('returns a masked deep copy of a handler', () => {
    const handler: JsonObject = {
      type: 'command',
      command: 'C:\\x\\escritorio-hook.exe',
      args: ['observe', '--token=FAKE'],
      env: { A: 'FAKE' },
      headers: { Authorization: 'FAKE' },
    };
    const copy = maskHandler(handler);
    expect(copy).toEqual({
      type: 'command',
      command: 'C:\\x\\escritorio-hook.exe',
      args: ['observe', `--token=${MASK}`],
      env: { A: MASK },
      headers: { Authorization: MASK },
    });
    expect(handler.env).toEqual({ A: 'FAKE' });
    expect(copy).not.toBe(handler);
  });
});
