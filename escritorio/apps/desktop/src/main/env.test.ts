import { describe, expect, it } from 'vitest';

import {
  HIDE_WINDOW_VARIABLE,
  parseDevRendererUrl,
  resolveHideWindow,
  resolveRendererTarget,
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
