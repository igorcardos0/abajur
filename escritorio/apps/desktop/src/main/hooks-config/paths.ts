// Where the hooks configuration of the main points (O2-BE-03c.3). Pure: the environment and the app location come from
// the caller, so tests never reach the real `~/.claude` (SR-022, pedido O1-QA-00 P-7).
//
// - settings.json: `resolveSettingsPath({ env })` of @escritorio/hooks (`CLAUDE_CONFIG_DIR` or
//   `%USERPROFILE%\.claude`). Only when the app is NOT packaged, `ESCRITORIO_CLAUDE_SETTINGS_PATH` (absolute) replaces it:
//   the E2E and the smoke point it at a temporary file.
// - hook executables: packaged `<resourcesPath>\hooks` (the packager copies them there, request to infra/O4); not packaged,
//   in this order: `ESCRITORIO_HOOKS_BIN_DIR` (absolute); `<appPath>/release/resources/hooks` (output of `stage:hooks`)
//   when it holds a `manifest.json`; `packages/hooks/native/target/release` of the monorepo (O2-BE-03e.1).
import path from 'node:path';

import { HooksInstallError, resolveSettingsPath } from '@escritorio/hooks';

export const SETTINGS_PATH_VARIABLE = 'ESCRITORIO_CLAUDE_SETTINGS_PATH';
export const HOOKS_BIN_DIR_VARIABLE = 'ESCRITORIO_HOOKS_BIN_DIR';
/** Folder of the hook executables inside `process.resourcesPath` of the packaged app. */
export const PACKAGED_HOOKS_DIR_NAME = 'hooks';
/** Output of `pnpm --filter @escritorio/desktop stage:hooks`, relative to `app.getAppPath()` (`apps/desktop`). */
export const STAGED_HOOKS_SEGMENTS = ['release', 'resources', 'hooks'] as const;
const MANIFEST_FILE_NAME = 'manifest.json';

type Env = Readonly<Record<string, string | undefined>>;

export interface HooksLocationInput {
  readonly env: Env;
  /** `app.isPackaged`. */
  readonly isPackaged: boolean;
  /** `process.resourcesPath`. */
  readonly resourcesPath: string;
  /** `app.getAppPath()`: `apps/desktop` when not packaged. */
  readonly appPath: string;
  /**
   * Existence check for the staged folder (kept out of this module so it stays pure; `runtime-electron.ts` passes
   * `fs.existsSync`). Without it the staged folder is never considered.
   */
  readonly exists?: (file: string) => boolean;
}

export interface HooksLocation {
  readonly settingsPath: string;
  readonly binDir: string;
  /**
   * QA-210: the copy of the executables that ships with the app, used by "Reparar hooks" to restore a tampered
   * `binDir`. Equal to `binDir` when there is no other copy (packaged, staged, monorepo); with
   * `ESCRITORIO_HOOKS_BIN_DIR` (development, E2E) it is the staged folder when it has `manifest.json`, else the monorepo
   * release folder.
   */
  readonly sourceDir: string;
  /** Where each path came from (diagnostics; the values themselves are never logged). */
  readonly settingsSource: 'claude' | 'test_variable';
  readonly binSource: 'packaged' | 'variable' | 'staged' | 'monorepo';
}

function readVariable(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

function absoluteOrThrow(value: string): string {
  if (!path.win32.isAbsolute(value) || value.includes('\0') || /^[\\/]{2}/.test(value)) {
    throw new HooksInstallError(
      'INVALID_ARGUMENT',
      'the variable must hold an absolute local path',
    );
  }
  return path.win32.normalize(value);
}

/** Throws `HooksInstallError` (INVALID_ARGUMENT / HOME_NOT_RESOLVED) when nothing valid can be resolved. */
export function resolveHooksLocation(input: HooksLocationInput): HooksLocation {
  const testSettings = input.isPackaged
    ? undefined
    : readVariable(input.env, SETTINGS_PATH_VARIABLE);
  const settingsPath =
    testSettings === undefined
      ? resolveSettingsPath({ env: input.env })
      : absoluteOrThrow(testSettings);

  let binDir: string;
  let binSource: HooksLocation['binSource'];
  const stagedDir = path.resolve(input.appPath, ...STAGED_HOOKS_SEGMENTS);
  const monorepoDir = path.resolve(
    input.appPath,
    '..',
    '..',
    'packages',
    'hooks',
    'native',
    'target',
    'release',
  );
  const stagedExists = (): boolean =>
    input.exists?.(path.resolve(input.appPath, ...STAGED_HOOKS_SEGMENTS, MANIFEST_FILE_NAME)) ===
    true;
  let sourceDir: string | undefined;
  const variableBin = input.isPackaged
    ? undefined
    : readVariable(input.env, HOOKS_BIN_DIR_VARIABLE);
  if (input.isPackaged) {
    binDir = path.join(input.resourcesPath, PACKAGED_HOOKS_DIR_NAME);
    binSource = 'packaged';
  } else if (variableBin !== undefined) {
    binDir = absoluteOrThrow(variableBin);
    binSource = 'variable';
    sourceDir = stagedExists() ? stagedDir : monorepoDir;
  } else if (stagedExists()) {
    binDir = stagedDir;
    binSource = 'staged';
  } else {
    binDir = monorepoDir;
    binSource = 'monorepo';
  }
  return {
    settingsPath,
    binDir,
    sourceDir: sourceDir ?? binDir,
    settingsSource: testSettings === undefined ? 'claude' : 'test_variable',
    binSource,
  };
}
