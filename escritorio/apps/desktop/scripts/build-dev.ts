// Development build of main/preload/workers (SEC-030): source maps and the dev renderer support are compiled in.
// Used by `smoke:dev`, which needs a dist that can load `next dev`. `pnpm build` makes the release build instead.
// Usage: node scripts/build-dev.ts   (then node scripts/check-bundles.ts --dev)
import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { build } from 'tsdown';

import { log } from './lib/log.ts';

process.env.ESCRITORIO_DEV_BUILD = '1';
const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');

await build();
for (const script of ['check-bundles.ts', 'copy-migrations.ts']) {
  const args = script === 'check-bundles.ts' ? ['--dev'] : [];
  const result = spawnSync(process.execPath, [path.join(DESKTOP_DIR, 'scripts', script), ...args], {
    cwd: DESKTOP_DIR,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
log('[build:dev] development build ready in dist/ (not for packaging)');
