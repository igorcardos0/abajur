// Isolation of the app under test in the smoke (O2-IN-05.1). The smoke starts a REAL Electron app; everything that app
// can write must land in one temporary folder that is removed at the end, and the places of the real user must be
// provably untouched:
//   - `%LOCALAPPDATA%\Escritorio`        -> LOCALAPPDATA of the app (database, spool, control state, key, logs)
//   - `%USERPROFILE%\.abajur`            -> USERPROFILE of the app (USO-01: spool and control key of the hooks)
//   - `%APPDATA%\Escritorio`             -> ESCRITORIO_USER_DATA_DIR (Chromium profile)
//   - `~/.claude` (transcripts, hooks)   -> CLAUDE_CONFIG_DIR (an empty folder: the ingestor only READS `projects\`)
//     and ESCRITORIO_CLAUDE_SETTINGS_PATH (a temporary file: no hook is ever installed in the real `settings.json`)
// Pure of Electron; tested by src/main/smoke-sandbox.test.ts.
import { lstatSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export interface SmokeSandbox {
  /** The unique temporary folder of this run. */
  readonly root: string;
  /** LOCALAPPDATA of the app under test. */
  readonly localAppData: string;
  /** `<localAppData>\Escritorio`: what the control channel, the ingestor and the transcripts use. */
  readonly dataDir: string;
  /** USO-01: USERPROFILE of the app (`<home>\.abajur` = spool and control key of the hooks). Created. */
  readonly home: string;
  readonly userDataDir: string;
  readonly claudeConfigDir: string;
  /** A file that does not exist yet, inside the sandbox. */
  readonly settingsPath: string;
  /** Project folder written in the spool line (never read or created by the app). */
  readonly projectDir: string;
}

/** Creates the sandbox folders (empty) under the OS temp folder. */
export function createSandbox(prefix = 'esc-smoke-'): SmokeSandbox {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  const sandbox: SmokeSandbox = {
    root,
    localAppData: path.join(root, 'localappdata'),
    dataDir: path.join(root, 'localappdata', 'Escritorio'),
    home: path.join(root, 'home'),
    userDataDir: path.join(root, 'userData'),
    claudeConfigDir: path.join(root, 'claude-config'),
    settingsPath: path.join(root, 'claude-settings', 'settings.json'),
    projectDir: path.join(root, 'project-demo'),
  };
  mkdirSync(sandbox.localAppData, { recursive: true });
  mkdirSync(sandbox.home, { recursive: true });
  mkdirSync(sandbox.claudeConfigDir, { recursive: true });
  mkdirSync(path.dirname(sandbox.settingsPath), { recursive: true });
  return sandbox;
}

/** The environment variables that point the app at the sandbox. Spread them over the test environment. */
export function sandboxEnv(sandbox: SmokeSandbox): Record<string, string> {
  return {
    USERPROFILE: sandbox.home,
    LOCALAPPDATA: sandbox.localAppData,
    ESCRITORIO_USER_DATA_DIR: sandbox.userDataDir,
    CLAUDE_CONFIG_DIR: sandbox.claudeConfigDir,
    ESCRITORIO_CLAUDE_SETTINGS_PATH: sandbox.settingsPath,
  };
}

/** Longest time the removal of the sandbox may take (a process that outlived the app can lock many files). */
export const REMOVE_TIMEOUT_MS = 20_000;

/**
 * Removes the sandbox. The app's child processes may hold files for a moment, hence the retries; the removal is bounded
 * (`REMOVE_TIMEOUT_MS`) because Node retries every locked file in turn and that adds up. Returns whether it finished.
 */
export async function removeSandbox(
  sandbox: SmokeSandbox,
  timeoutMs = REMOVE_TIMEOUT_MS,
): Promise<boolean> {
  const removal = rm(sandbox.root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  }).then(
    () => true,
    () => false,
  );
  const timeout = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      resolve(false);
    }, timeoutMs);
    timer.unref();
  });
  return Promise.race([removal, timeout]);
}

// ---------------------------------------------------------------------------------------------------------------
// Proof that the real places were not touched

type Env = Readonly<Record<string, string | undefined>>;

/** The real places the app would use without the sandbox. Only listed/stat-ed, never read. */
export interface RealLocations {
  /** `%APPDATA%\Escritorio*` folders (profile, dev profile, spike profile...). */
  readonly appDataDirs: readonly string[];
  /** `%LOCALAPPDATA%\Escritorio`. */
  readonly localDataDir: string | undefined;
  /** USO-01: `%USERPROFILE%\.abajur` (spool, control key and diagnostics of the hooks). */
  readonly hooksDir: string | undefined;
  /** The `settings.json` of Claude Code the hooks installer would write. */
  readonly claudeSettings: string | undefined;
}

export function realLocations(env: Env, claudeSettings: string | undefined): RealLocations {
  const appData = env.APPDATA;
  let appDataDirs: string[] = [];
  if (appData !== undefined && appData !== '') {
    try {
      appDataDirs = readdirSync(appData, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /^Escritorio/i.test(entry.name))
        .map((entry) => path.join(appData, entry.name))
        .sort();
    } catch {
      appDataDirs = [];
    }
  }
  const local = env.LOCALAPPDATA;
  const home = env.USERPROFILE;
  return {
    appDataDirs,
    localDataDir: local === undefined || local === '' ? undefined : path.join(local, 'Escritorio'),
    hooksDir: home === undefined || home === '' ? undefined : path.join(home, '.abajur'),
    claudeSettings,
  };
}

/** `path -> "<kind> <size> <mtimeMs>"` for every entry below `root` (and `root` itself). Names and stat only. */
function walk(root: string, into: Map<string, string>): void {
  let stat;
  try {
    stat = lstatSync(root, { bigint: false });
  } catch {
    into.set(root, 'absent');
    return;
  }
  into.set(
    root,
    `${stat.isDirectory() ? 'dir' : 'file'} ${String(stat.size)} ${String(stat.mtimeMs)}`,
  );
  if (!stat.isDirectory()) return;
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return;
  }
  for (const name of entries) walk(path.join(root, name), into);
}

/** A snapshot of the real locations: every file and folder with its size and modification time. */
export function snapshotRealLocations(locations: RealLocations): Map<string, string> {
  const snapshot = new Map<string, string>();
  for (const dir of locations.appDataDirs) walk(dir, snapshot);
  if (locations.localDataDir !== undefined) walk(locations.localDataDir, snapshot);
  if (locations.hooksDir !== undefined) walk(locations.hooksDir, snapshot);
  if (locations.claudeSettings !== undefined) walk(locations.claudeSettings, snapshot);
  return snapshot;
}

export interface SnapshotDiff {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
}

export function diffSnapshots(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): SnapshotDiff {
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  for (const [file, value] of after) {
    const previous = before.get(file);
    if (previous === undefined) added.push(file);
    else if (previous !== value) changed.push(file);
  }
  for (const file of before.keys()) if (!after.has(file)) removed.push(file);
  return { added: added.sort(), removed: removed.sort(), changed: changed.sort() };
}

export function isUntouched(diff: SnapshotDiff): boolean {
  return diff.added.length + diff.removed.length + diff.changed.length === 0;
}
