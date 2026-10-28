// Locations of the repository and of the build artifacts the E2E suite runs against.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

/** Root of the monorepo (tests/e2e -> tests -> root). */
export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
export const DESKTOP_DIR = path.join(REPO_ROOT, 'apps', 'desktop');
/** Bundled main process (`pnpm build`); `apps/desktop/package.json#main` points at it. */
export const MAIN_ENTRY = path.join(DESKTOP_DIR, 'dist', 'main', 'index.mjs');
/** Static export of the renderer served by `app://` (`pnpm build`). */
export const RENDERER_INDEX = path.join(REPO_ROOT, 'apps', 'web', 'out', 'index.html');
/** Directory with the JSONL fixtures of the event adapter (O1-FE-01b). */
export const EVENT_FIXTURES_DIR = path.join(REPO_ROOT, 'tests', 'fixtures', 'events');

export const APP_URL_PREFIX = 'app://escritorio/';

/**
 * Throws a clear error when the production build is missing. The suite never builds by itself: building
 * is slow and belongs to `pnpm build` (CI runs it once before the tests).
 */
export function assertBuilt(): void {
  const missing = [MAIN_ENTRY, RENDERER_INDEX].filter((file) => !existsSync(file));
  if (missing.length === 0) return;
  const relative = missing.map((file) => path.relative(REPO_ROOT, file)).join(', ');
  throw new Error(
    `E2E needs the production build, but this is missing: ${relative}. ` +
      `Run "pnpm build" at the repository root (${REPO_ROOT}) and try again.`,
  );
}

/**
 * Absolute path of the Electron executable of the `electron` package. The package has no postinstall: the
 * first `require('electron')` downloads the binary (checksum verified) into node_modules/electron/dist.
 */
export function electronExecutable(): string {
  const executable: unknown = require('electron');
  if (typeof executable !== 'string') {
    throw new Error('The electron package did not return an executable path.');
  }
  return executable;
}
