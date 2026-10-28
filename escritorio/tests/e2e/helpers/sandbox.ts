// Isolation of the app under test (O3-QA-01.2, rules of docs/techlead/tarefas/O3-QA-01._comum.md).
//
// Every launched app gets ONE temporary folder (the sandbox) and every place it can write or read user state points
// into it: the Electron profile, `%LOCALAPPDATA%\Escritorio` (database, spool, control state), `%APPDATA%`, the
// profile folder (`USERPROFILE`, so a `~/.claude` fallback also lands in the sandbox), the Claude Code config folder, the
// `settings.json` the hooks installer would write, and the folder with the hook executables. The launcher refuses to
// start the app when any of those variables resolves outside the sandbox or inside the real Claude Code folder
// (`assertSandboxEnv`), and a guard compares the real `~/.claude/settings.json` (size and mtime) before and after the
// whole suite (global-setup.ts, specs/zz-isolation-guard.spec.ts). No hook is ever installed in the real settings.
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

export interface Sandbox {
  /** The unique temporary folder of this test. */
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
  /** `CLAUDE_CONFIG_DIR`: transcripts are read from `<claudeConfigDir>\projects`. */
  readonly claudeConfigDir: string;
  /** The `settings.json` the hooks installer reads and writes (does not exist until a test creates it). */
  readonly settingsPath: string;
  /** Folder with a COPY of the hook executables and their manifest (see hooks-bin.ts); empty until a test fills it. */
  readonly hooksBinDir: string;
  /** Folders for hosted-project tests (the folder picker is stubbed to return one of them). */
  readonly projectsDir: string;
}

/** The real Claude Code folders no test may ever touch. */
export function realClaudeDirs(): string[] {
  const dirs = [path.join(homedir(), '.claude')];
  const fromEnv = process.env.CLAUDE_CONFIG_DIR;
  if (fromEnv !== undefined && fromEnv.trim() !== '') dirs.push(path.resolve(fromEnv));
  return dirs;
}

/** Creates the sandbox folders (empty) under the OS temp folder. */
export function createSandbox(parent: string = tmpdir(), prefix = 'escritorio-e2e-'): Sandbox {
  mkdirSync(parent, { recursive: true });
  // The real path: tmpdir() may be an 8.3 short name and the guard compares real paths.
  const root = realpathSync.native(mkdtempSync(path.join(parent, prefix)));
  const localAppData = path.join(root, 'localappdata');
  const sandbox: Sandbox = {
    root,
    localAppData,
    dataDir: path.join(localAppData, 'Escritorio'),
    spoolDir: path.join(localAppData, 'Escritorio', 'spool'),
    appData: path.join(root, 'appdata'),
    home: path.join(root, 'home'),
    userData: path.join(root, 'userData'),
    claudeConfigDir: path.join(root, 'claude-config'),
    settingsPath: path.join(root, 'claude-settings', 'settings.json'),
    hooksBinDir: path.join(root, 'hooks-bin'),
    projectsDir: path.join(root, 'projects'),
  };
  for (const dir of [
    sandbox.localAppData,
    sandbox.appData,
    sandbox.home,
    sandbox.claudeConfigDir,
    path.dirname(sandbox.settingsPath),
    sandbox.hooksBinDir,
    sandbox.projectsDir,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  return sandbox;
}

/** The environment variables that point the app at the sandbox. */
export function sandboxEnv(sandbox: Sandbox): Record<string, string> {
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
 * Claude Code folders. Called by `launchApp` on the FINAL environment of the child (after the test's own overrides).
 */
export function assertSandboxEnv(
  env: Readonly<Record<string, string | undefined>>,
  sandboxRoot: string,
  realDirs: readonly string[] = realClaudeDirs(),
): void {
  for (const name of SANDBOX_VARIABLES) {
    const value = env[name];
    if (value === undefined || value.trim() === '') {
      throw new SandboxViolation(name, 'is not set');
    }
    if (!path.isAbsolute(value)) throw new SandboxViolation(name, 'is not an absolute path');
    for (const real of realDirs) {
      if (isInsideOrSame(real, value)) {
        throw new SandboxViolation(name, 'points into the real Claude Code folder (~/.claude)');
      }
    }
    if (!isInsideOrSame(sandboxRoot, value)) {
      throw new SandboxViolation(name, 'resolves outside the temporary folder of the test');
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
// The real settings.json guard

export interface FileStamp {
  readonly path: string;
  readonly exists: boolean;
  readonly size: number;
  readonly mtimeMs: number;
}

/** Size and mtime of the real `~/.claude/settings.json` (never its content). */
export function stampRealSettings(): FileStamp {
  const file = path.join(homedir(), '.claude', 'settings.json');
  try {
    const info = statSync(file);
    return { path: file, exists: true, size: info.size, mtimeMs: info.mtimeMs };
  } catch {
    return { path: file, exists: false, size: 0, mtimeMs: 0 };
  }
}

/** Environment variable with the stamp taken before the suite (global-setup.ts). */
export const REAL_SETTINGS_STAMP_VARIABLE = 'E2E_REAL_SETTINGS_STAMP';

export function readSuiteStamp(): FileStamp | undefined {
  const raw = process.env[REAL_SETTINGS_STAMP_VARIABLE];
  if (raw === undefined) return undefined;
  return JSON.parse(raw) as FileStamp;
}

/** Empty string when the file is as before the suite; otherwise a description of the change. */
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
