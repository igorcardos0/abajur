// Nothing of Node or Electron in the renderer (O2-FE-02; docs/design/ux/README.md section 8): the window runs sandboxed,
// with `nodeIntegration: false` and only `window.escritorio` from the preload. A source scan of every file under src/
// that ships, so a refactor cannot bring them back unnoticed. Out of the scan: tests, src/test/** (test helpers) and
// src/lib/fixtures/testing.ts (reads the fixtures from disk for the tests).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx|mts|cts|js|jsx|mjs)$/.test(name) ? [path] : [];
  });
}

const posix = (path: string): string => relative(SRC, path).split(sep).join('/');

const shipped = sources(SRC).filter((file) => {
  const rel = posix(file);
  return (
    !/\.test\.(ts|tsx)$/.test(rel) && !rel.startsWith('test/') && rel !== 'lib/fixtures/testing.ts'
  );
});

/** The text without comments (a rule written in a comment is not a violation). */
function strip(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

const code = (file: string): string => strip(readFileSync(file, 'utf8'));

const RULES: readonly (readonly [string, RegExp])[] = [
  [
    'import of a node: module',
    /\bfrom\s+['"]node:|\bimport\s*\(\s*['"]node:|\brequire\s*\(\s*['"]node:/,
  ],
  ['require(', /(^|[^\w.$])require\s*\(/m],
  ['process.versions', /\bprocess\s*\.\s*versions\b/],
  ['process.platform', /\bprocess\s*\.\s*platform\b/],
  [
    'import from electron',
    /\bfrom\s+['"]electron(?:\/[^'"]*)?['"]|\bimport\s*\(\s*['"]electron['"]/,
  ],
];

describe('no Node in the renderer', () => {
  it('scans every shipped file of src/', () => {
    expect(shipped.length).toBeGreaterThan(150);
    const rel = shipped.map(posix);
    expect(rel).toContain('lib/ipc/api.ts');
    expect(rel).toContain('app/layout.tsx');
    expect(rel).not.toContain('lib/fixtures/testing.ts');
    expect(rel.some((f) => f.startsWith('test/'))).toBe(false);
  });

  it.each(RULES)('no %s', (_name, pattern) => {
    const offenders = shipped.filter((file) => pattern.test(code(file))).map(posix);
    expect(offenders).toEqual([]);
  });

  it('the rules catch what they are meant to catch', () => {
    const samples = [
      "import { readFileSync } from 'node:fs';",
      "const fs = await import('node:fs');",
      "const x = require('fs');",
      'if (process.versions.electron) {}',
      "const win = process.platform === 'win32';",
      "import { ipcRenderer } from 'electron';",
    ];
    samples.forEach((sample, index) => {
      expect(
        RULES.some(([, pattern]) => pattern.test(sample)),
        `sample ${String(index)}`,
      ).toBe(true);
    });
    for (const fine of [
      'const adapter = process.env.NEXT_PUBLIC_ESCRITORIO_ADAPTER;',
      'const required = form.required(true);',
      "// require('fs') in a comment",
    ]) {
      expect(RULES.some(([, pattern]) => pattern.test(strip(fine)))).toBe(false);
    }
  });
});
