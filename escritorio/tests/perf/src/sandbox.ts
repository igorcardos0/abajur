// Isolation of the app under test for the performance scenarios (O3-QA-01.3). Same contract as
// tests/e2e/helpers/sandbox.ts (O3-QA-01.2), written separately so this package does not depend on a file the E2E
// sub is editing: ONE temporary folder per launch holds everything the app can write or read of the user's state, and
// the launcher refuses to start the app when any variable resolves outside it or inside the real Claude Code folder.
// No hook is installed anywhere: the settings.json the installer would write lives in the sandbox.
import { mkdirSync, mkdtempSync, realpathSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

/** Variables that must resolve inside the sandbox (all of them are set by `sandboxEnv`). */
export const SANDBOX_VARIABLES = [
  'ESCRITORIO_USER_DATA_DIR',
  'LOCALAPPDATA',
  'APPDATA',
  'USERPROFILE',
  'CLAUDE_CONFIG_DIR',
  'ESCRITORIO_CLAUDE_SETTINGS_PATH',
  'ESCRITORIO_HOOKS_BIN_DIR',
] as const;

export type SandboxVariable = (typeof SANDBOX_VARIABLES)[number];

export interface Sandbox {
  /** The unique temporary folder of this launch. */
  readonly root: string;
  /** `LOCALAPPDATA` of the app. */
  readonly localAppData: string;
  /** `<localAppData>\Escritorio`: database, spool, control state, key, logs. */
  readonly dataDir: string;
  /** `<dataDir>\spool`: where the native hook writes (and the ingestor reads). */
  readonly spoolDir: string;
  readonly appData: string;
  /** `USERPROFILE` of the app (`~` resolves here). */
  readonly home: string;
  /** Electron/Chromium profile (`ESCRITORIO_USER_DATA_DIR`). */
  readonly userData: string;
  /** `CLAUDE_CONFIG_DIR`: transcripts would be read from `<claudeConfigDir>\projects`. */
  readonly claudeConfigDir: string;
  /** The `settings.json` the hooks installer would write (never created by these scenarios). */
  readonly settingsPath: string;
  readonly hooksBinDir: string;
}

/** The real Claude Code folders no scenario may ever touch. */
export function realClaudeDirs(
  home: string = homedir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  const dirs = [path.join(home, '.claude')];
  const fromEnv = env.CLAUDE_CONFIG_DIR;
  if (fromEnv !== undefined && fromEnv.trim() !== '') dirs.push(path.resolve(fromEnv));
  return dirs;
}

/** Creates the sandbox folders (empty) under `parent` (default: the OS temp folder). */
export function createSandbox(parent: string = tmpdir(), prefix = 'escritorio-perf-'): Sandbox {
  mkdirSync(parent, { recursive: true });
  // The real path: tmpdir() may be an 8.3 short name and the guard compares real paths.
  const root = realpathSync.native(mkdtempSync(path.join(parent, prefix)));
  const localAppData = path.join(root, 'localappdata');
  const dataDir = path.join(localAppData, 'Escritorio');
  const sandbox: Sandbox = {
    root,
    localAppData,
    dataDir,
    spoolDir: path.join(dataDir, 'spool'),
    appData: path.join(root, 'appdata'),
    home: path.join(root, 'home'),
    userData: path.join(root, 'userData'),
    claudeConfigDir: path.join(root, 'claude-config'),
    settingsPath: path.join(root, 'claude-settings', 'settings.json'),
    hooksBinDir: path.join(root, 'hooks-bin'),
  };
  for (const dir of [
    sandbox.localAppData,
    sandbox.appData,
    sandbox.home,
    sandbox.claudeConfigDir,
    path.dirname(sandbox.settingsPath),
    sandbox.hooksBinDir,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  return sandbox;
}

/** The environment variables that point the app at the sandbox. */
export function sandboxEnv(sandbox: Sandbox): Record<SandboxVariable, string> {
  return {
    ESCRITORIO_USER_DATA_DIR: sandbox.userData,
    LOCALAPPDATA: sandbox.localAppData,
    APPDATA: sandbox.appData,
    USERPROFILE: sandbox.home,
    CLAUDE_CONFIG_DIR: sandbox.claudeConfigDir,
    ESCRITORIO_CLAUDE_SETTINGS_PATH: sandbox.settingsPath,
    ESCRITORIO_HOOKS_BIN_DIR: sandbox.hooksBinDir,
  };
}

/** The deepest existing ancestor of `target`, resolved to its real path, plus the part that does not exist yet. */
function resolveReal(target: string): string {
  const absolute = path.resolve(target);
  const missing: string[] = [];
  let current = absolute;
  for (;;) {
    try {
      return path.join(realpathSync.native(current), ...missing.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return absolute;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

/** True when `child` is `parent` or below it (case-insensitive, as NTFS). */
export function isInsideOrSame(parent: string, child: string): boolean {
  const p = resolveReal(parent).toLowerCase();
  const c = resolveReal(child).toLowerCase();
  if (c === p) return true;
  const withSeparator = p.endsWith(path.sep) ? p : p + path.sep;
  return c.startsWith(withSeparator);
}

export class SandboxViolation extends Error {
  readonly variable: string;
  constructor(variable: string, reason: string) {
    super(`Isolation guard: ${variable} ${reason}. The app was NOT started.`);
    this.name = 'SandboxViolation';
    this.variable = variable;
  }
}

/**
 * The trava: throws unless every sandbox variable is set, absolute, inside the sandbox folder and outside the real
 * Claude Code folders. Called on the FINAL environment of the child (after any override).
 */
export function assertSandboxEnv(
  env: Readonly<Record<string, string | undefined>>,
  sandboxRoot: string,
  realDirs: readonly string[] = realClaudeDirs(),
): void {
  for (const name of SANDBOX_VARIABLES) {
    const value = env[name];
    if (value === undefined || value.trim() === '') throw new SandboxViolation(name, 'is not set');
    if (!path.isAbsolute(value)) throw new SandboxViolation(name, 'is not an absolute path');
    for (const real of realDirs) {
      if (isInsideOrSame(real, value)) {
        throw new SandboxViolation(name, 'points into the real Claude Code folder (~/.claude)');
      }
    }
    if (!isInsideOrSame(sandboxRoot, value)) {
      throw new SandboxViolation(name, 'resolves outside the temporary folder of the run');
    }
  }
}

/** Removes the sandbox; a process that outlived the app may hold files for a moment, hence the retries. */
export async function removeSandbox(sandbox: Sandbox): Promise<boolean> {
  try {
    await rm(sandbox.root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The real settings.json guard: size and mtime only, never the content.

export interface FileStamp {
  readonly path: string;
  readonly exists: boolean;
  readonly size: number;
  readonly mtimeMs: number;
}

export function stampFile(file: string): FileStamp {
  try {
    const info = statSync(file);
    return { path: file, exists: true, size: info.size, mtimeMs: info.mtimeMs };
  } catch {
    return { path: file, exists: false, size: 0, mtimeMs: 0 };
  }
}

/** Size and mtime of the real `~/.claude/settings.json`. */
export function stampRealSettings(home: string = homedir()): FileStamp {
  return stampFile(path.join(home, '.claude', 'settings.json'));
}

/** Empty string when the file is as before; otherwise a description of the change. */
export function describeSettingsChange(before: FileStamp, after: FileStamp): string {
  if (before.exists !== after.exists) {
    return `exists: ${String(before.exists)} -> ${String(after.exists)}`;
  }
  if (before.size !== after.size) return `size: ${String(before.size)} -> ${String(after.size)}`;
  if (before.mtimeMs !== after.mtimeMs) {
    return `mtime: ${String(before.mtimeMs)} -> ${String(after.mtimeMs)}`;
  }
  return '';
}
