// Filesystem locations used by the main process. Pure functions (inputs come from `app` and `process`).
import path from 'node:path';

import { CSP_MANIFEST_FILE } from './csp-manifest.ts';

export interface AppLocation {
  /** `app.isPackaged`. */
  readonly isPackaged: boolean;
  /** `app.getAppPath()`: apps/desktop when not packaged, resources/app.asar when packaged. */
  readonly appPath: string;
  /** `process.resourcesPath` (Electron's resources directory). */
  readonly resourcesPath: string;
}

/** Folder of the static export inside the packaged app (`resources/app.asar/renderer`). */
export const PACKAGED_RENDERER_DIR_NAME = 'renderer';

/**
 * Root of the static export served by `app://`:
 * - not packaged: `apps/web/out`, next to `apps/desktop` in the monorepo;
 * - packaged: `<appPath>/renderer`, i.e. `resources/app.asar/renderer` (SEC-030 / SR-135, task O4-IN-02.1): the export
 *   lives INSIDE the asar, so the embedded asar integrity (fuse EnableEmbeddedAsarIntegrityValidation) covers the HTML
 *   and scripts the window loads, like it covers `dist/renderer-csp.json`. The packager copies apps/web/out to
 *   `<app>/renderer` (apps/desktop/scripts/lib/package-app.ts). `protocol-handler.ts` reads it through Electron's asar
 *   support of `node:fs/promises` (`stat`, `realpath`, `readFile`; proved by src/main/protocol-asar.test.ts).
 */
export function resolveRendererRoot(location: AppLocation): string {
  return location.isPackaged
    ? path.join(location.appPath, PACKAGED_RENDERER_DIR_NAME)
    : path.resolve(location.appPath, '..', 'web', 'out');
}

/** userData (Electron/Chromium profile) directory under %APPDATA%. The database lives elsewhere (ADR-009 REC-15). */
export const USER_DATA_DIR_NAME = 'Escritorio';

/**
 * userData for a renderer mode. Development (`next dev`) gets its own directory, so dev runs never touch the
 * real data and the single-instance lock (keyed by userData) does not collide with an installed app.
 */
export function resolveUserDataDir(appDataDir: string, mode: 'production' | 'development'): string {
  return path.join(
    appDataDir,
    mode === 'development' ? `${USER_DATA_DIR_NAME}-dev` : USER_DATA_DIR_NAME,
  );
}

/** CSP manifest written by the build next to the bundles (`dist/main` → `dist/renderer-csp.json`). */
export function resolveCspManifestPath(mainDir: string): string {
  return path.resolve(mainDir, '..', CSP_MANIFEST_FILE);
}

/** Bundled preload, next to the bundled main (`dist/main/index.mjs` → `dist/preload/index.cjs`). */
export function resolvePreloadPath(mainDir: string): string {
  return path.resolve(mainDir, '..', 'preload', 'index.cjs');
}
