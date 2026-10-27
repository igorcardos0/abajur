import { describe, expect, it } from 'vitest';

import { parseDevRendererUrl, resolveRendererTarget } from './env.ts';

describe('parseDevRendererUrl', () => {
  it.each([
    ['http://127.0.0.1:3417', 'http://127.0.0.1:3417'],
    ['http://127.0.0.1:3417/', 'http://127.0.0.1:3417'],
    ['http://localhost:3000', 'http://localhost:3000'],
    ['HTTP://LOCALHOST:3417/', 'http://localhost:3417'],
  ])('accepts %s', (raw, origin) => {
    expect(parseDevRendererUrl(raw)).toBe(origin);
  });

  it.each([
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
