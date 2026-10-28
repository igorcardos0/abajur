// Helpers shared by the desktop scripts (dev, start, smoke, rebuild-native).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/**
 * Absolute path of the Electron executable of the `electron` package. Electron 45 has no postinstall:
 * the first `require('electron')` from Node downloads the binary (checksums verified against the
 * package's checksums.json) into node_modules/electron/dist. Pre-download: `pnpm --filter
 * @escritorio/desktop exec install-electron`.
 */
export function electronExecutable(): string {
  const executable: unknown = require('electron');
  if (typeof executable !== 'string')
    throw new Error('The electron package did not return an executable path.');
  return executable;
}

/** Version of the installed `electron` package. */
export function electronVersion(): string {
  const pkg = require('electron/package.json') as { version: string };
  return pkg.version;
}

/** NODE_MODULE_VERSION of the installed Electron (file `abi_version` of the package, e.g. "150"). */
export function electronAbi(): string {
  return readFileSync(require.resolve('electron/abi_version'), 'utf8').trim();
}

/**
 * Environment for an Electron child process: the current environment without variables that would change
 * its behaviour (ELECTRON_RUN_AS_NODE turns it into plain Node), with ESCRITORIO_RENDERER_URL set only
 * when a dev renderer is wanted (absent = production mode, app://). ESCRITORIO_TEST_HIDE_WINDOW and
 * ESCRITORIO_USER_DATA_DIR are removed too: only the callers that want a hidden window and an isolated profile (the
 * smoke) set them, `dev` and `start` always show the window and use the real profile folder.
 */
export function electronEnv(rendererUrl: string | undefined): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ESCRITORIO_RENDERER_URL;
  delete env.ESCRITORIO_TEST_HIDE_WINDOW;
  delete env.ESCRITORIO_USER_DATA_DIR;
  if (rendererUrl !== undefined) env.ESCRITORIO_RENDERER_URL = rendererUrl;
  return env;
}
