import { describe, expect, it } from 'vitest';

import { buildDevelopmentCsp, buildProductionCsp } from './csp.ts';

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split(';').map((part) => {
      const [name = '', ...sources] = part.trim().split(/\s+/);
      return [name, sources];
    }),
  );
}

describe('buildProductionCsp', () => {
  const hashes = {
    scripts: ["'sha256-script1='", "'sha256-script2='"],
    styles: ["'sha256-style='"],
    styleAttributes: ["'sha256-attr='"],
  };

  it('has no unsafe-eval and no unsafe-inline anywhere', () => {
    for (const csp of [buildProductionCsp(), buildProductionCsp(hashes)]) {
      expect(csp).not.toContain("'unsafe-eval'");
      expect(csp).not.toContain("'unsafe-inline'");
    }
  });

  it('allows the inline scripts and styles of the document only by hash', () => {
    const map = directives(buildProductionCsp(hashes));
    expect(map.get('script-src')).toEqual(["'self'", "'sha256-script1='", "'sha256-script2='"]);
    expect(map.get('style-src')).toEqual(["'self'", "'sha256-style='"]);
    expect(map.get('style-src-attr')).toEqual(["'unsafe-hashes'", "'sha256-attr='"]);
  });

  it('SR-120: enforces Trusted Types with only the default policy (production only)', () => {
    const map = directives(buildProductionCsp());
    expect(map.get('require-trusted-types-for')).toEqual(["'script'"]);
    expect(map.get('trusted-types')).toEqual(['default']);
    const dev = directives(buildDevelopmentCsp('http://127.0.0.1:3417'));
    expect(dev.has('require-trusted-types-for')).toBe(false);
    expect(dev.has('trusted-types')).toBe(false);
  });

  it('omits style-src-attr when the document has no style attributes (falls back to style-src)', () => {
    expect(directives(buildProductionCsp()).has('style-src-attr')).toBe(false);
  });

  it('locks everything else to the app origin and disables plugins, frames, forms and base', () => {
    const map = directives(buildProductionCsp());
    // SEC-027 (§4.12): nothing falls back to 'self'; fonts without data:, no media, workers or manifest.
    expect(map.get('default-src')).toEqual(["'none'"]);
    expect(map.get('script-src')).toEqual(["'self'"]);
    expect(map.get('connect-src')).toEqual(["'self'"]);
    expect(map.get('img-src')).toEqual(["'self'", 'data:', 'blob:']);
    expect(map.get('font-src')).toEqual(["'self'"]);
    for (const name of [
      'media-src',
      'worker-src',
      'manifest-src',
      'object-src',
      'base-uri',
      'form-action',
      'frame-src',
      'frame-ancestors',
      'script-src-attr',
    ]) {
      expect(map.get(name)).toEqual(["'none'"]);
    }
  });
});

describe('buildDevelopmentCsp', () => {
  it('relaxes script-src/style-src for next dev and allows only its own WebSocket', () => {
    const map = directives(buildDevelopmentCsp('http://127.0.0.1:3417'));
    expect(map.get('script-src')).toEqual(["'self'", "'unsafe-eval'", "'unsafe-inline'"]);
    expect(map.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(map.get('connect-src')).toEqual(["'self'", 'ws://127.0.0.1:3417']);
    expect(map.get('object-src')).toEqual(["'none'"]);
    expect(map.get('frame-ancestors')).toEqual(["'none'"]);
  });

  it('rejects a non-http origin', () => {
    expect(() => buildDevelopmentCsp('https://127.0.0.1:3417')).toThrow(/protocol/);
  });
});
