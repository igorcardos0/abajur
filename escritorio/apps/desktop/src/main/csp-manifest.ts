// CSP manifest of the static export (ADR-009, REC-16): the hashes of the inline scripts and styles of every
// HTML document, generated at build time (scripts/csp-manifest.ts → dist/renderer-csp.json) and shipped with
// the main bundle. The protocol handler only allows what the manifest lists, so an inline script added to
// an HTML file after the build (e.g. in resources/renderer, outside the integrity-checked asar) stays blocked.
// No `electron` import: used by the build script (plain Node), the main process and the tests.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { collectInlineHashes, type InlineHashes } from './inline-hashes.ts';

export const CSP_MANIFEST_FILE = 'renderer-csp.json';

const HashList = z.array(z.string().regex(/^'sha256-[A-Za-z0-9+/]+={0,2}'$/)).readonly();

const CspManifestSchema = z.object({
  version: z.literal(1),
  documents: z.record(
    z.string(),
    z.object({ scripts: HashList, styles: HashList, styleAttributes: HashList }),
  ),
});

export type CspManifest = z.infer<typeof CspManifestSchema>;

/** Manifest key of an HTML file: path relative to the export root, with `/` separators. */
export function documentKey(rootDir: string, filePath: string): string {
  return path.relative(rootDir, filePath).split(path.sep).join('/');
}

async function listHtmlFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listHtmlFiles(full)));
    else if (entry.name.toLowerCase().endsWith('.html')) files.push(full);
  }
  return files;
}

/** Reads every `*.html` under `rootDir` and returns the manifest (keys sorted, stable output). */
export async function buildCspManifest(rootDir: string): Promise<CspManifest> {
  const files = (await listHtmlFiles(rootDir)).sort();
  const documents: Record<string, InlineHashes> = {};
  for (const file of files) {
    documents[documentKey(rootDir, file)] = collectInlineHashes(await readFile(file, 'utf8'));
  }
  return { version: 1, documents };
}

/** Validates a manifest read from disk (throws with the zod issues when it is malformed). */
export function parseCspManifest(json: unknown): CspManifest {
  return CspManifestSchema.parse(json);
}

/** True when two hash sets allow exactly the same inline code. */
export function sameHashes(a: InlineHashes, b: InlineHashes): boolean {
  const same = (x: readonly string[], y: readonly string[]) =>
    x.length === y.length && x.every((value) => y.includes(value));
  return (
    same(a.scripts, b.scripts) &&
    same(a.styles, b.styles) &&
    same(a.styleAttributes, b.styleAttributes)
  );
}
