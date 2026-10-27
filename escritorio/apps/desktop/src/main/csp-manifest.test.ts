import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildCspManifest, documentKey, parseCspManifest, sameHashes } from './csp-manifest.ts';
import { sha256Source } from './inline-hashes.ts';

let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'escritorio-csp-manifest-'));
  await mkdir(path.join(root, 'agentes'), { recursive: true });
  await writeFile(path.join(root, 'index.html'), '<script>self.__next_f.push([0])</script>');
  await writeFile(path.join(root, 'agentes', 'index.html'), '<p style="margin:0">a</p>');
  await writeFile(path.join(root, 'index.txt'), '<script>not html</script>');
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('buildCspManifest', () => {
  it('lists every HTML file of the export with its hashes, keyed by posix relative path', async () => {
    const manifest = await buildCspManifest(root);
    expect(Object.keys(manifest.documents)).toEqual(['agentes/index.html', 'index.html']);
    expect(manifest.documents['index.html']?.scripts).toEqual([
      sha256Source('self.__next_f.push([0])'),
    ]);
    expect(manifest.documents['agentes/index.html']?.styleAttributes).toEqual([
      sha256Source('margin:0'),
    ]);
  });

  it('round-trips through JSON and the schema', async () => {
    const manifest = await buildCspManifest(root);
    expect(parseCspManifest(JSON.parse(JSON.stringify(manifest)))).toEqual(manifest);
  });
});

describe('parseCspManifest', () => {
  it.each([
    ['wrong version', { version: 2, documents: {} }],
    [
      'not a hash',
      {
        version: 1,
        documents: { 'a.html': { scripts: ["'unsafe-inline'"], styles: [], styleAttributes: [] } },
      },
    ],
    ['missing list', { version: 1, documents: { 'a.html': { scripts: [] } } }],
  ])('rejects %s', (_label, value) => {
    expect(() => parseCspManifest(value)).toThrow();
  });
});

describe('helpers', () => {
  it('documentKey uses / separators', () => {
    expect(documentKey(path.resolve('/out'), path.resolve('/out/a/b/index.html'))).toBe(
      'a/b/index.html',
    );
  });

  it('sameHashes ignores order and detects differences', () => {
    const a = { scripts: ["'sha256-a='", "'sha256-b='"], styles: [], styleAttributes: [] };
    expect(sameHashes(a, { ...a, scripts: ["'sha256-b='", "'sha256-a='"] })).toBe(true);
    expect(sameHashes(a, { ...a, scripts: ["'sha256-a='"] })).toBe(false);
  });
});
