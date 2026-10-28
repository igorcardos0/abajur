import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { resolveAppPath } from './resolve-app-path.ts';

const ROOT = path.resolve('/srv/renderer/out');

function file(...segments: string[]): { kind: 'file'; filePath: string } {
  return { kind: 'file', filePath: path.join(ROOT, ...segments) };
}

describe('resolveAppPath: mapping of the static export', () => {
  it.each([
    ['/', ['index.html']],
    ['/index.html', ['index.html']],
    ['/agentes/', ['agentes', 'index.html']],
    ['/agentes', ['agentes', 'index.html']],
    ['/agentes/detalhe/', ['agentes', 'detalhe', 'index.html']],
    ['/_next/static/chunks/0bw9c1bckbsda.js', ['_next', 'static', 'chunks', '0bw9c1bckbsda.js']],
    ['/__next.__PAGE__.txt', ['__next.__PAGE__.txt']],
    ['/404.html', ['404.html']],
    ['/sons/porta%20abrindo.ogg', ['sons', 'porta abrindo.ogg']],
    ['/escrit%C3%B3rio/', ['escritório', 'index.html']],
  ])('%s', (pathname, segments) => {
    expect(resolveAppPath(ROOT, pathname)).toEqual(file(...segments));
  });
});

describe('resolveAppPath: path traversal and Windows tricks are rejected', () => {
  it.each([
    ['raw dot-dot', '/../package.json'],
    ['nested raw dot-dot', '/_next/../../package.json'],
    ['encoded slash', '/..%2f..%2fpackage.json'],
    ['encoded slash (upper case)', '/..%2F..%2Fpackage.json'],
    ['encoded dots', '/%2e%2e/%2e%2e/package.json'],
    ['mixed encoded dots', '/.%2e/package.json'],
    ['encoded backslash', '/..%5c..%5cpackage.json'],
    ['raw backslash', '/..\\..\\package.json'],
    ['leading encoded backslash', '/%5c..%5cdesktop%5cpackage.json'],
    ['drive letter', '/C:/Windows/win.ini'],
    ['encoded drive letter', '/C%3A%5CWindows%5Cwin.ini'],
    ['encoded absolute path', '/%2fWindows%2fwin.ini'],
    ['UNC path', '//server/share/file.txt'],
    ['extended-length path', '/%5c%5c%3f%5cC:%5cWindows'],
    ['alternate data stream', '/index.html:secret'],
    ['NUL byte', '/index.html%00.png'],
    ['control character', '/index%0a.html'],
    ['single dot segment', '/./index.html'],
    ['Windows device name', '/CON'],
    ['Windows device name with extension', '/nul.txt'],
    ['trailing dot', '/index.html.'],
    ['trailing space', '/index.html%20'],
    ['malformed percent-encoding', '/%E0%A4%A'],
    ['relative path', 'index.html'],
    ['too long', `/${'a'.repeat(1100)}.js`],
  ])('%s: %s', (_label, pathname) => {
    expect(resolveAppPath(ROOT, pathname).kind).toBe('invalid');
  });

  it('double encoding is refused: after the single decoding a `%` is left (SR-083)', () => {
    for (const pathname of [
      '/..%252f..%252fpackage.json',
      '/%252e%252e/package.json',
      '/a%2541.js',
    ]) {
      expect(resolveAppPath(ROOT, pathname).kind).toBe('invalid');
    }
  });

  it.each([
    ['dotfile without extension', '/.env'],
    ['dotfile with an allowed extension', '/.env.json'],
    ['dot-prefixed folder', '/.git/config.json'],
    ['executable', '/index.exe'],
    ['database', '/escritorio.db'],
    ['source map', '/_next/static/app.js.map'],
    ['script host file', '/run.bat'],
    ['shortcut', '/a.lnk'],
  ])('SEC-026, only the MIME allowlist is served: %s', (_label, pathname) => {
    expect(resolveAppPath(ROOT, pathname).kind).toBe('invalid');
  });

  it('every accepted path stays inside the root', () => {
    for (const pathname of ['/', '/a/b/c.js', '/a..b/']) {
      const result = resolveAppPath(ROOT, pathname);
      expect(result.kind).toBe('file');
      if (result.kind === 'file') expect(result.filePath.startsWith(ROOT + path.sep)).toBe(true);
    }
  });
});
