// Build step (after tsdown): writes dist/renderer-csp.json, the hashes of the inline scripts and styles of
// every HTML file of the static export (apps/web/out). ADR-009 REC-16. Usage: node scripts/csp-manifest.ts
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { buildCspManifest, CSP_MANIFEST_FILE } from '../src/main/csp-manifest.ts';
import { resolveDistDir } from './lib/dist-dir.ts';
import { log } from './lib/log.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const EXPORT_DIR = path.resolve(DESKTOP_DIR, '..', 'web', 'out');
// `dist/` or ESCRITORIO_DESKTOP_DIST_DIR (the test flavour of the installer, scripts/lib/dist-dir.ts).
const OUTPUT = path.join(resolveDistDir(process.env), CSP_MANIFEST_FILE);

if (!existsSync(path.join(EXPORT_DIR, 'index.html'))) {
  console.error(
    `Static export not found at ${EXPORT_DIR}: build @escritorio/web first ("pnpm build" at the root).`,
  );
  process.exit(1);
}

const manifest = await buildCspManifest(EXPORT_DIR);
await mkdir(path.dirname(OUTPUT), { recursive: true });
await writeFile(OUTPUT, `${JSON.stringify(manifest, null, 2)}\n`);

const documents = Object.entries(manifest.documents);
const inline = documents.reduce((total, [, hashes]) => total + hashes.scripts.length, 0);
log(
  `CSP manifest: ${String(documents.length)} HTML documents, ${String(inline)} inline script hashes -> ${path.relative(DESKTOP_DIR, OUTPUT)}`,
);
