import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  HIDE_WINDOW_VARIABLE,
  parseDevRendererUrl,
  resolveHideWindow,
  resolveRendererTarget,
  resolveTestSessionHost,
  resolveUserDataOverride,
  TEST_INTERACTION_TIMEOUT_VARIABLE,
  TEST_SDK_SCRIPT_VARIABLE,
  USER_DATA_DIR_VARIABLE,
} from './env.ts';

describe('parseDevRendererUrl', () => {
  it.each([
    ['http://127.0.0.1:3417', 'http://127.0.0.1:3417'],
    ['http://127.0.0.1:3417/', 'http://127.0.0.1:3417'],
  ])('accepts %s', (raw, origin) => {
    expect(parseDevRendererUrl(raw)).toBe(origin);
  });

  it.each([
    ['localhost', 'http://localhost:3417'],
    ['another port', 'http://127.0.0.1:3000'],
    ['https', 'https://127.0.0.1:3417'],
    ['other host', 'http://192.168.1.31:3417'],
    ['public host', 'http://example.com:3417'],
    ['IPv6 loopback', 'http://[::1]:3417'],
    ['host that starts with localhost', 'http://localhost.evil.com:3417'],
    ['no port', 'http://127.0.0.1'],
    ['default port written out', 'http://127.0.0.1:80'],
    ['credentials', 'http://user:pass@127.0.0.1:3417'],
    ['path', 'http://127.0.0.1:3417/agentes/'],
    ['query', 'http://127.0.0.1:3417/?x=1'],
    ['fragment', 'http://127.0.0.1:3417/#x'],
    ['file', 'file:///C:/app/index.html'],
    ['app scheme', 'app://escritorio/'],
    ['not a URL', '127.0.0.1:3417'],
  ])('rejects %s (%s)', (_label, raw) => {
    expect(() => parseDevRendererUrl(raw)).toThrow(/ESCRITORIO_RENDERER_URL/);
  });
});

describe('resolveRendererTarget', () => {
  it('uses app:// when the variable is absent or empty', () => {
    for (const env of [{}, { ESCRITORIO_RENDERER_URL: '' }, { ESCRITORIO_RENDERER_URL: '   ' }]) {
      expect(resolveRendererTarget(env, false)).toEqual({
        target: { mode: 'production', origin: 'app://escritorio', entryUrl: 'app://escritorio/' },
      });
    }
  });

  it('uses the dev server when the variable is valid and the app is not packaged', () => {
    expect(
      resolveRendererTarget({ ESCRITORIO_RENDERER_URL: 'http://127.0.0.1:3417' }, false),
    ).toEqual({
      target: {
        mode: 'development',
        origin: 'http://127.0.0.1:3417',
        entryUrl: 'http://127.0.0.1:3417/',
      },
    });
  });

  it('ignores the variable (even an invalid one) in the packaged app, with a warning', () => {
    for (const value of ['http://127.0.0.1:3417', 'https://evil.example']) {
      const result = resolveRendererTarget({ ESCRITORIO_RENDERER_URL: value }, true);
      expect(result.target.mode).toBe('production');
      expect(result.warning).toMatch(/ignored/);
    }
  });

  it('fails fast on an invalid value when not packaged', () => {
    expect(() =>
      resolveRendererTarget({ ESCRITORIO_RENDERER_URL: 'http://example.com:3417' }, false),
    ).toThrow(/not allowed/);
  });
});

describe('resolveHideWindow (ESCRITORIO_TEST_HIDE_WINDOW)', () => {
  it('has the documented variable name', () => {
    expect(HIDE_WINDOW_VARIABLE).toBe('ESCRITORIO_TEST_HIDE_WINDOW');
  });

  it.each([['1'], ['true'], ['TRUE'], [' 1 ']])(
    'hides the window for %j when not packaged',
    (value) => {
      expect(resolveHideWindow({ ESCRITORIO_TEST_HIDE_WINDOW: value }, false)).toEqual({
        hide: true,
      });
    },
  );

  it.each([[undefined], [''], ['   '], ['0'], ['false'], ['False']])(
    'keeps the normal behaviour for %j',
    (value) => {
      expect(resolveHideWindow({ ESCRITORIO_TEST_HIDE_WINDOW: value }, false)).toEqual({
        hide: false,
      });
    },
  );

  it('keeps the normal behaviour when the variable is absent', () => {
    expect(resolveHideWindow({}, false)).toEqual({ hide: false });
    expect(resolveHideWindow({}, true)).toEqual({ hide: false });
  });

  it('fails fast on an unknown value when not packaged', () => {
    for (const value of ['yes', 'on', '2', 'hidden']) {
      expect(() => resolveHideWindow({ ESCRITORIO_TEST_HIDE_WINDOW: value }, false)).toThrow(
        /ESCRITORIO_TEST_HIDE_WINDOW .* is not allowed/,
      );
    }
  });

  it('ignores the variable in the packaged app (valid or not), with a warning', () => {
    for (const value of ['1', 'true', '0', 'garbage']) {
      const result = resolveHideWindow({ ESCRITORIO_TEST_HIDE_WINDOW: value }, true);
      expect(result.hide).toBe(false);
      expect(result.warning).toMatch(/ignored in the packaged app/);
    }
  });
});

describe('resolveUserDataOverride (ESCRITORIO_USER_DATA_DIR)', () => {
  const GOOD = String.raw`C:\Users\tester\AppData\Local\Temp\esc-smoke-abc\userData`;

  it('has the documented variable name', () => {
    expect(USER_DATA_DIR_VARIABLE).toBe('ESCRITORIO_USER_DATA_DIR');
  });

  it('has no override when the variable is absent, empty or blank', () => {
    for (const env of [{}, { ESCRITORIO_USER_DATA_DIR: '' }, { ESCRITORIO_USER_DATA_DIR: '   ' }]) {
      expect(resolveUserDataOverride(env, false)).toEqual({});
      expect(resolveUserDataOverride(env, true)).toEqual({});
    }
  });

  it('returns the normalized absolute path when not packaged', () => {
    expect(resolveUserDataOverride({ ESCRITORIO_USER_DATA_DIR: GOOD }, false)).toEqual({
      path: GOOD,
    });
    expect(resolveUserDataOverride({ ESCRITORIO_USER_DATA_DIR: ` ${GOOD} ` }, false)).toEqual({
      path: GOOD,
    });
    expect(
      resolveUserDataOverride({ ESCRITORIO_USER_DATA_DIR: 'D:/work//esc/./data' }, false),
    ).toEqual({ path: String.raw`D:\work\esc\data` });
  });

  it.each([
    ['relative', String.raw`data\userData`],
    ['relative with a dot', String.raw`.\userData`],
    ['no drive', String.raw`\Users\tester\userData`],
    ['UNC', String.raw`\server\share\userData`],
    ['UNC with slashes', '//server/share/userData'],
    ['device path', String.raw`\?\C:\userData`],
    ['dot-dot segment', String.raw`C:\Users\tester\..\..\Windows`],
    ['dot-dot at the end', String.raw`C:\Users\tester\..`],
    ['NUL', path.win32.join('C:', 'Users', 'tester', `user${String.fromCharCode(0)}Data`)],
    ['control character', path.win32.join('C:', 'Users', `user${String.fromCharCode(10)}Data`)],
    ['drive root', String.raw`C:\ `.trim()],
    ['drive root with slash', 'C:/'],
    ['stream syntax', String.raw`C:\Users\tester\userData:stream`],
    ['wildcard', String.raw`C:\Users\tester\user*Data`],
    ['drive letter only', 'C:userData'],
    ['URL', 'file:///C:/userData'],
  ])('refuses %s (throws, so the app exits instead of using the real profile)', (_label, value) => {
    expect(() => resolveUserDataOverride({ ESCRITORIO_USER_DATA_DIR: value }, false)).toThrow(
      /ESCRITORIO_USER_DATA_DIR is not allowed: /,
    );
  });

  it('is ignored in the packaged app (valid or not), with a warning and no path', () => {
    for (const value of [GOOD, 'relative', String.raw`\server\share`]) {
      const result = resolveUserDataOverride({ ESCRITORIO_USER_DATA_DIR: value }, true);
      expect(result.path).toBeUndefined();
      expect(result.warning).toMatch(/ignored in the packaged app/);
    }
  });
});

describe('resolveTestSessionHost (ESCRITORIO_TEST_SDK_SCRIPT, ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS)', () => {
  const SCRIPT = String.raw`C:\Users\igord\AppData\Local\Temp\e2e\f4-roteiro.json`;
  const hidden = { ESCRITORIO_TEST_HIDE_WINDOW: '1' };

  it('nothing set: real SDK, default expiry, nothing to report', () => {
    expect(resolveTestSessionHost({}, false)).toEqual({ ignored: [] });
    expect(resolveTestSessionHost({ ...hidden, [TEST_SDK_SCRIPT_VARIABLE]: '  ' }, false)).toEqual({
      ignored: [],
    });
  });

  it('the packaged app ignores both, even with the hidden window and even when invalid', () => {
    for (const env of [
      {
        ...hidden,
        [TEST_SDK_SCRIPT_VARIABLE]: SCRIPT,
        [TEST_INTERACTION_TIMEOUT_VARIABLE]: '5000',
      },
      {
        ...hidden,
        [TEST_SDK_SCRIPT_VARIABLE]: 'relativo.txt',
        [TEST_INTERACTION_TIMEOUT_VARIABLE]: 'x',
      },
      { ESCRITORIO_TEST_HIDE_WINDOW: 'talvez', [TEST_SDK_SCRIPT_VARIABLE]: SCRIPT },
    ]) {
      const r = resolveTestSessionHost(env, true);
      expect(r.sdkScriptPath).toBeUndefined();
      expect(r.interactionTimeoutMs).toBeUndefined();
      expect(r.ignored.every((i) => i.reason === 'packaged')).toBe(true);
      expect(r.ignored.map((i) => i.variable)).toContain(TEST_SDK_SCRIPT_VARIABLE);
      expect(JSON.stringify(r)).not.toContain('roteiro');
    }
  });

  it('not packaged but with a visible window: ignored as well', () => {
    for (const hide of [undefined, '0', 'false']) {
      const r = resolveTestSessionHost(
        {
          ...(hide === undefined ? {} : { ESCRITORIO_TEST_HIDE_WINDOW: hide }),
          [TEST_SDK_SCRIPT_VARIABLE]: SCRIPT,
          [TEST_INTERACTION_TIMEOUT_VARIABLE]: '5000',
        },
        false,
      );
      expect(r).toEqual({
        ignored: [
          { variable: TEST_SDK_SCRIPT_VARIABLE, reason: 'window_not_hidden' },
          { variable: TEST_INTERACTION_TIMEOUT_VARIABLE, reason: 'window_not_hidden' },
        ],
      });
    }
  });

  it('not packaged with the hidden window: the script path (normalized) and the expiry', () => {
    expect(
      resolveTestSessionHost(
        {
          ...hidden,
          [TEST_SDK_SCRIPT_VARIABLE]: ' C:/Users/igord/AppData/Local/Temp/e2e/f4-roteiro.JSON ',
          [TEST_INTERACTION_TIMEOUT_VARIABLE]: '5000',
        },
        false,
      ),
    ).toEqual({
      sdkScriptPath: String.raw`C:\Users\igord\AppData\Local\Temp\e2e\f4-roteiro.JSON`,
      interactionTimeoutMs: 5_000,
      ignored: [],
    });
    expect(
      resolveTestSessionHost({ ...hidden, [TEST_INTERACTION_TIMEOUT_VARIABLE]: '1000' }, false),
    ).toEqual({
      interactionTimeoutMs: 1_000,
      ignored: [],
    });
    expect(
      resolveTestSessionHost({ ...hidden, [TEST_INTERACTION_TIMEOUT_VARIABLE]: '1800000' }, false)
        .interactionTimeoutMs,
    ).toBe(1_800_000);
  });

  it.each([
    ['relative', 'roteiro.json'],
    ['UNC', String.raw`\\servidor\share\roteiro.json`],
    ['device', String.raw`\\?\C:\roteiro.json`],
    ['dot-dot', String.raw`C:\Users\..\roteiro.json`],
    ['not json', String.raw`C:\Temp\roteiro.txt`],
    ['control char', String.raw`C:\Temp\rot` + '\u0007' + 'eiro.json'],
    ['invalid char', String.raw`C:\Temp\rot?eiro.json`],
    ['too long', 'C:' + String.fromCharCode(92) + 'a'.repeat(1_100) + '.json'],
  ])('throws on a %s script path without echoing it', (_name, value) => {
    expect(() =>
      resolveTestSessionHost({ ...hidden, [TEST_SDK_SCRIPT_VARIABLE]: value }, false),
    ).toThrow(/ESCRITORIO_TEST_SDK_SCRIPT is not allowed/);
    try {
      resolveTestSessionHost({ ...hidden, [TEST_SDK_SCRIPT_VARIABLE]: value }, false);
    } catch (err) {
      expect((err as Error).message).not.toContain('roteiro');
    }
  });

  it.each(['999', '1800001', 'abc', '1e4', '-5', '5000.5', '99999999999'])(
    'throws on the expiry %s',
    (value) => {
      expect(() =>
        resolveTestSessionHost({ ...hidden, [TEST_INTERACTION_TIMEOUT_VARIABLE]: value }, false),
      ).toThrow(/ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS is not allowed/);
    },
  );

  it('an invalid hide value throws like resolveHideWindow', () => {
    expect(() =>
      resolveTestSessionHost(
        { ESCRITORIO_TEST_HIDE_WINDOW: 'talvez', [TEST_SDK_SCRIPT_VARIABLE]: SCRIPT },
        false,
      ),
    ).toThrow(/ESCRITORIO_TEST_HIDE_WINDOW/);
  });
});
