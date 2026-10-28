// Output folder of the desktop build (O4-IN-02.1). `apps/desktop/dist` by default; ESCRITORIO_DESKTOP_DIST_DIR moves the
// whole build (tsdown's three outDirs, renderer-csp.json, migrations, build-info.json) to another folder, so the TEST
// flavour of the installer (GT-18, ESCRITORIO_TEST_BUILD=1) is built without overwriting the `dist/` that the other
// areas test and that `pnpm build` stamps (scripts/build-stamp.mjs, runbook §13.1).
//
// Read by tsdown.config.ts, scripts/check-bundles.ts, scripts/csp-manifest.ts and scripts/copy-migrations.ts, so the
// `build` script of package.json stays one command. Only `dist` or a folder under `release/` (ignored by git) is
// accepted: tsdown cleans the folder, and a typo must never point it at `src/`, `node_modules/` or outside the package.
import path from 'node:path';

export const DIST_DIR_VARIABLE = 'ESCRITORIO_DESKTOP_DIST_DIR';

/** `apps/desktop`. */
export const DESKTOP_DIR = path.resolve(import.meta.dirname, '..', '..');

/**
 * Absolute output folder of the build. `desktopDir` is `apps/desktop`; a relative value is resolved against it.
 * Throws when the value is not `dist` nor a folder strictly inside `release/`.
 */
export function resolveDistDir(
  env: Readonly<Record<string, string | undefined>> = process.env,
  desktopDir: string = DESKTOP_DIR,
): string {
  const raw = env[DIST_DIR_VARIABLE]?.trim();
  const defaultDir = path.join(desktopDir, 'dist');
  if (raw === undefined || raw === '') return defaultDir;
  const resolved = path.resolve(desktopDir, raw);
  if (resolved === defaultDir) return defaultDir;
  const relative = path.relative(path.join(desktopDir, 'release'), resolved);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(
      `${DIST_DIR_VARIABLE} must be "dist" or a folder inside apps/desktop/release (got a path outside it).`,
    );
  }
  return resolved;
}
