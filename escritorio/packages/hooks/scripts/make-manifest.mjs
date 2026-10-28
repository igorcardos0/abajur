#!/usr/bin/env node
// Writes <binDir>/manifest.json (SHA-256 and size of escritorio-hook.exe, escritorio-hook-ctl.exe and, when present,
// escritorio-hook.json). Called by the build (lead-infra, O4) after the binaries are produced.
//
//   node packages/hooks/scripts/make-manifest.mjs <binDir> <version>
//
// Exit code: 0 = manifest written (path on stdout); 1 = failure (reason on stderr); 2 = bad usage.
// Runs the TypeScript module directly (Node 24 type stripping): no build step.
import { isAbsolute, resolve } from 'node:path';

import { createManifest } from '../src/manifest.ts';

const [binDirArg, version] = process.argv.slice(2);
if (binDirArg === undefined || version === undefined || process.argv.length !== 4) {
  console.error('usage: make-manifest.mjs <binDir> <version>');
  process.exit(2);
}

const binDir = isAbsolute(binDirArg) ? binDirArg : resolve(binDirArg);
try {
  const manifest = await createManifest({ binDir, version });
  const names = Object.keys(manifest.files).join(', ');
  process.stdout.write(`manifest written to ${binDir} (${names})\n`);
} catch (error) {
  const code =
    error !== null && typeof error === 'object' && 'code' in error ? String(error.code) : 'ERROR';
  const where =
    error !== null && typeof error === 'object' && 'path' in error ? ` ${String(error.path)}` : '';
  console.error(`make-manifest failed: ${code}${where}`);
  process.exit(1);
}
