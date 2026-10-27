// Re-optimizes every SVG in logos/ in place with SVGO (same config as the build) and prints the sizes.
// Usage: node scripts/optimize-svg.ts

import { readFileSync } from 'node:fs';
import { optimize } from 'svgo';
import { pkgPath, writeText } from './lib/io.ts';
import { listLogoFiles } from './lib/svg-check.ts';
import { SVGO_CONFIG } from './lib/svgo-config.ts';

for (const file of listLogoFiles()) {
  const path = pkgPath('logos', file);
  const before = readFileSync(path, 'utf8');
  const after = `${optimize(before.trimEnd(), { ...SVGO_CONFIG, path: file }).data}\n`;
  writeText(path, after);
  process.stdout.write(
    `${file}: ${String(Buffer.byteLength(before))} → ${String(Buffer.byteLength(after))} bytes\n`,
  );
}
