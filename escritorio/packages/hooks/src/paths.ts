import { posix, win32 } from 'node:path';

import { HooksInstallError } from './errors.ts';

/**
 * Path helpers. The installer is a Windows product, but it must also run (tests, CI) where the host path
 * flavour differs, so command strings are built by looking at the flavour of the folder they were given.
 */

/** Drive-letter or UNC path (Windows flavour). */
export function looksWindowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\');
}

export function isAbsolutePath(path: string): boolean {
  if (path.includes('\0')) return false;
  return looksWindowsPath(path) || posix.isAbsolute(path);
}

/** Joins with the separator of the flavour of `dir`. */
export function joinPath(dir: string, ...names: string[]): string {
  return looksWindowsPath(dir) ? win32.join(dir, ...names) : posix.join(dir, ...names);
}

const ILLEGAL_PATH_CHARS = /["<>|?*]/;

/** True when `value` contains a C0 control character (code < 0x20). */
export function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) < 0x20) return true;
  return false;
}

/** Throws INVALID_ARGUMENT unless `value` is an absolute path without characters Windows forbids. */
export function assertAbsolutePath(name: string, value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new HooksInstallError('INVALID_ARGUMENT', `${name} must be a non-empty string`);
  }
  if (!isAbsolutePath(value)) {
    throw new HooksInstallError('INVALID_ARGUMENT', `${name} must be an absolute path`, {
      path: value,
    });
  }
  // A drive prefix such as "C:" legitimately contains a colon; everything after it may not.
  const rest = looksWindowsPath(value) ? value.slice(2) : value;
  if (ILLEGAL_PATH_CHARS.test(rest) || hasControlChar(rest)) {
    throw new HooksInstallError(
      'INVALID_ARGUMENT',
      `${name} contains characters that are not allowed in a path`,
      {
        path: value,
      },
    );
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/** Case-insensitive lookup (Windows environment variable names are case-insensitive). */
function readEnv(env: Env, name: string): string | undefined {
  const direct = env[name];
  if (direct !== undefined) return direct;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === wanted) return env[key];
  }
  return undefined;
}

export interface ResolveSettingsPathOptions {
  /** Environment to read. Always passed by the caller: this function never touches `process.env`. */
  readonly env: Env;
}

/**
 * Path of the user `settings.json` that Claude Code reads (SR-022, HI-13): `<CLAUDE_CONFIG_DIR>\settings.json`
 * when the variable is set, otherwise `%USERPROFILE%\.claude\settings.json`.
 *
 * Pure: the environment comes from the caller. This is the only module that knows where the real folder is.
 */
export function resolveSettingsPath(options: ResolveSettingsPathOptions): string {
  const { env } = options;
  const configDir = readEnv(env, 'CLAUDE_CONFIG_DIR')?.trim();
  if (configDir !== undefined && configDir !== '') {
    if (!isAbsolutePath(configDir)) {
      throw new HooksInstallError(
        'INVALID_ARGUMENT',
        'CLAUDE_CONFIG_DIR must be an absolute path',
        {
          path: configDir,
        },
      );
    }
    return joinPath(configDir, 'settings.json');
  }
  return joinPath(resolveProfileHome({ env }), '.claude', 'settings.json');
}

/**
 * The user profile folder (`~`): `USERPROFILE`, else `HOMEDRIVE` + `HOMEPATH`, else `HOME`; the same order Claude Code
 * itself (Node `os.homedir()`) and `resolveSettingsPath` use. Pure: the environment comes from the caller. Throws
 * HOME_NOT_RESOLVED when none is an absolute path.
 */
export function resolveProfileHome(options: ResolveSettingsPathOptions): string {
  const { env } = options;
  const profile = readEnv(env, 'USERPROFILE')?.trim();
  let home = profile !== undefined && profile !== '' ? profile : undefined;
  if (home === undefined) {
    const drive = readEnv(env, 'HOMEDRIVE')?.trim();
    const rest = readEnv(env, 'HOMEPATH')?.trim();
    if (drive !== undefined && drive !== '' && rest !== undefined && rest !== '')
      home = drive + rest;
  }
  if (home === undefined) {
    const posixHome = readEnv(env, 'HOME')?.trim();
    if (posixHome !== undefined && posixHome !== '') home = posixHome;
  }
  if (home === undefined || !isAbsolutePath(home)) {
    throw new HooksInstallError(
      'HOME_NOT_RESOLVED',
      'cannot resolve the user profile folder from the environment',
    );
  }
  return home;
}
