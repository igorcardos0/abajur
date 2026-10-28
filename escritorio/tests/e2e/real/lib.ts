/* eslint-disable no-console -- command line tool: the console is its output */
// Shared pieces of the "real validation" scripts (O4-QA-02): the user installs the app and the global hooks for real,
// and the techlead runs these scripts around each step. Nothing here is imported by the Playwright specs.
//
// Rules of this folder:
// - every script accepts --dry-run: it prints what it would read and write, and writes nothing (not even evidence);
// - the real settings.json is only READ (the app installs and uninstalls the hooks; `restore.ts` is the one exception
//   and needs --apply);
// - the snapshot of the settings.json (which may hold the user's secrets) goes to a state folder under %LOCALAPPDATA%,
//   never into the repository: the evidence files carry hashes, counts and key paths, never values.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = Record<string, JsonValue>;

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------- locations

export interface Locations {
  /** Folder Claude Code reads (`CLAUDE_CONFIG_DIR`, else `%USERPROFILE%\.claude`). */
  readonly claudeDir: string;
  readonly settingsPath: string;
  /** `%LOCALAPPDATA%\Escritorio`: database, spool, backups, logs. */
  readonly dataDir: string;
  readonly spoolDir: string;
  readonly backupsDir: string;
  readonly dbPath: string;
  /** Installed app folder, or null when none of the candidates exists. */
  readonly appDir: string | null;
  /** Where the snapshot taken before the install lives (outside the repository). */
  readonly stateDir: string;
  /** Where the evidence of this run goes (inside the repository, without secrets). */
  readonly evidenceDir: string;
}

export interface LocationOptions {
  readonly claudeDir?: string | undefined;
  readonly dataDir?: string | undefined;
  readonly appDir?: string | undefined;
  readonly stateDir?: string | undefined;
  readonly evidenceDir?: string | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
}

export function cliArgs(argv: readonly string[] = process.argv.slice(2)): string[] {
  // pnpm forwards a literal `--` when the user types one; parseArgs would take it as the end of the options.
  return argv.filter((arg, index) => !(arg === '--' && index === 0));
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function resolveLocations(options: LocationOptions = {}): Locations {
  const env = options.env ?? process.env;
  const local = env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  const claudeDir =
    options.claudeDir ??
    (env.CLAUDE_CONFIG_DIR !== undefined && env.CLAUDE_CONFIG_DIR.trim() !== ''
      ? env.CLAUDE_CONFIG_DIR
      : path.join(env.USERPROFILE ?? os.homedir(), '.claude'));
  const dataDir = options.dataDir ?? path.join(local, 'Escritorio');
  const programFiles = env.ProgramFiles ?? 'C:\\Program Files';
  const candidates =
    options.appDir !== undefined
      ? [options.appDir]
      : [
          path.join(local, 'Programs', 'Abajur'),
          path.join(local, 'Programs', 'Escritorio'),
          path.join(programFiles, 'Abajur'),
          path.join(programFiles, 'Escritorio'),
        ];
  return {
    claudeDir,
    settingsPath: path.join(claudeDir, 'settings.json'),
    dataDir,
    spoolDir: path.join(dataDir, 'spool'),
    backupsDir: path.join(dataDir, 'backups'),
    dbPath: path.join(dataDir, 'escritorio.db'),
    appDir: candidates.find((candidate) => existsSync(candidate)) ?? null,
    stateDir: options.stateDir ?? path.join(local, 'Temp', 'abajur-validacao'),
    evidenceDir:
      options.evidenceDir ??
      path.join(REPO_ROOT, 'docs', 'qa', 'evidencias', today(), 'validacao-real'),
  };
}

/** The options every script shares, as `parseArgs` option descriptors. */
export const COMMON_OPTIONS = {
  'dry-run': { type: 'boolean' },
  'claude-dir': { type: 'string' },
  'data-dir': { type: 'string' },
  'app-dir': { type: 'string' },
  'state-dir': { type: 'string' },
  'evidence-dir': { type: 'string' },
  help: { type: 'boolean' },
} as const;

export function locationsFromValues(
  values: Record<string, string | boolean | undefined>,
): Locations {
  const text = (key: string): string | undefined => {
    const value = values[key];
    return typeof value === 'string' ? value : undefined;
  };
  return resolveLocations({
    claudeDir: text('claude-dir'),
    dataDir: text('data-dir'),
    appDir: text('app-dir'),
    stateDir: text('state-dir'),
    evidenceDir: text('evidence-dir'),
  });
}

// ---------------------------------------------------------------- files and hashes

export function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export interface FileFacts {
  readonly exists: boolean;
  readonly sha256: string | null;
  readonly bytes: number | null;
  readonly mtime: string | null;
}

export function fileFacts(file: string): FileFacts {
  if (!existsSync(file)) return { exists: false, sha256: null, bytes: null, mtime: null };
  const data = readFileSync(file);
  return {
    exists: true,
    sha256: sha256(data),
    bytes: data.length,
    mtime: statSync(file).mtime.toISOString(),
  };
}

export function readJson(file: string): JsonValue {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')) as JsonValue;
}

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

// ---------------------------------------------------------------- our hook entries

const MARKER = /^--escritorio-hook=v\d{1,6}$/u;
const OUR_EXE = /[\\/]escritorio-hook(-ctl)?\.exe$/iu;

export interface OurEntry {
  readonly event: string;
  readonly kind: 'observe' | 'ctl';
  readonly command: string;
}

/** Ours = the marker argument AND an executable named like ours (the same two facts as `@escritorio/hooks`). */
export function matchOurHandler(handler: unknown): OurEntry['kind'] | null {
  if (!isObject(handler) || handler.type !== 'command') return null;
  const command = handler.command;
  const args = handler.args;
  if (typeof command !== 'string' || !OUR_EXE.test(command)) return null;
  if (!Array.isArray(args) || !args.some((arg) => typeof arg === 'string' && MARKER.test(arg))) {
    return null;
  }
  return /-ctl\.exe$/iu.test(command) ? 'ctl' : 'observe';
}

export function collectOurs(settings: JsonValue): OurEntry[] {
  const found: OurEntry[] = [];
  if (!isObject(settings) || !isObject(settings.hooks)) return found;
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!isObject(group) || !Array.isArray(group.hooks)) continue;
      for (const handler of group.hooks) {
        const kind = matchOurHandler(handler);
        if (kind !== null) {
          found.push({
            event,
            kind,
            command:
              typeof (handler as JsonObject).command === 'string'
                ? ((handler as JsonObject).command as string)
                : '',
          });
        }
      }
    }
  }
  return found;
}

/**
 * The settings without our entries and without the containers that only we filled: groups left with no handler, events
 * left with no group, and `hooks` left empty. Used on BOTH sides of a comparison, so a user-made `hooks: {}` does not
 * count as a difference.
 */
export function stripOurs(settings: JsonValue): JsonValue {
  if (!isObject(settings)) return settings;
  const copy = JSON.parse(JSON.stringify(settings)) as JsonObject;
  if (!isObject(copy.hooks)) return copy;
  const hooks: JsonObject = {};
  for (const [event, groups] of Object.entries(copy.hooks)) {
    if (!Array.isArray(groups)) {
      hooks[event] = groups;
      continue;
    }
    const keptGroups: JsonValue[] = [];
    for (const group of groups) {
      if (!isObject(group) || !Array.isArray(group.hooks)) {
        keptGroups.push(group);
        continue;
      }
      const handlers = group.hooks.filter((handler) => matchOurHandler(handler) === null);
      if (handlers.length > 0) keptGroups.push({ ...group, hooks: handlers });
    }
    if (keptGroups.length > 0) hooks[event] = keptGroups;
  }
  if (Object.keys(hooks).length > 0) copy.hooks = hooks;
  else delete copy.hooks;
  return copy;
}

export function canonicalJson(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key] as JsonValue)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** JSON paths that differ between two documents. Values are never returned (they may be secrets). */
export function diffPaths(a: JsonValue | undefined, b: JsonValue | undefined, at = '$'): string[] {
  if (a === undefined || b === undefined) return a === b ? [] : [at];
  if (Array.isArray(a) && Array.isArray(b)) {
    const out: string[] = [];
    for (let index = 0; index < Math.max(a.length, b.length); index++) {
      out.push(...diffPaths(a[index], b[index], `${at}[${String(index)}]`));
    }
    return out;
  }
  if (isObject(a) && isObject(b)) {
    const out: string[] = [];
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      out.push(...diffPaths(a[key], b[key], `${at}.${key}`));
    }
    return out;
  }
  return canonicalJson(a) === canonicalJson(b) ? [] : [at];
}

// ---------------------------------------------------------------- processes and commands

export interface ProcessInfo {
  readonly pid: number;
  readonly name: string;
  readonly path: string | null;
  readonly workingSetBytes: number;
  readonly privateBytes: number;
  /** Kernel + user CPU time in seconds. */
  readonly cpuSeconds: number;
}

/** Lists the processes of the machine (Windows). Returns [] when PowerShell is unavailable. */
export function listProcesses(): ProcessInfo[] {
  const script =
    'Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; name = $_.Name; ' +
    'path = $_.ExecutablePath; ws = [double]$_.WorkingSetSize; priv = [double]$_.PrivatePageCount; ' +
    'cpu = ([double]$_.KernelModeTime + [double]$_.UserModeTime) / 10000000 } } | ConvertTo-Json -Compress';
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
  );
  if (result.status !== 0 || result.stdout.trim() === '') return [];
  const parsed = JSON.parse(result.stdout) as unknown;
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows.map((row) => {
    const item = row as Record<string, unknown>;
    return {
      pid: Number(item.pid),
      name: String(item.name),
      path: typeof item.path === 'string' ? item.path : null,
      workingSetBytes: Number(item.ws),
      privateBytes: Number(item.priv),
      cpuSeconds: Number(item.cpu),
    };
  });
}

const APP_PROCESS_NAME = /^(electron|escritorio|abajur)\.exe$/iu;

/** Processes of the app (installed or dev): by name, or by living under the install folder. */
export function appProcesses(
  processes: readonly ProcessInfo[],
  appDir: string | null,
): ProcessInfo[] {
  const root = appDir === null ? null : appDir.toLowerCase().replaceAll('/', '\\');
  return processes.filter(
    (item) =>
      APP_PROCESS_NAME.test(item.name) ||
      (root !== null && item.path?.toLowerCase().startsWith(root) === true),
  );
}

export interface CommandResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly ms: number;
}

/** Runs a fixed command line (never user input) through the shell, hidden. */
export function runShell(commandLine: string, timeoutMs = 30_000): CommandResult {
  const started = performance.now();
  const result = spawnSync(commandLine, {
    shell: true,
    encoding: 'utf8',
    windowsHide: true,
    timeout: timeoutMs,
  });
  return {
    ok: result.status === 0,
    stdout: result.stdout,
    stderr: result.stderr,
    ms: performance.now() - started,
  };
}

// ---------------------------------------------------------------- report

export type Status = 'PASS' | 'FAIL' | 'WARN' | 'INFO';

export interface CheckLine {
  readonly id: string;
  readonly label: string;
  readonly status: Status;
  readonly detail: string;
}

export class Report {
  readonly lines: CheckLine[] = [];
  readonly facts: Record<string, JsonValue> = {};
  readonly title: string;
  readonly dryRun: boolean;

  constructor(title: string, dryRun: boolean) {
    this.title = title;
    this.dryRun = dryRun;
  }

  add(id: string, label: string, status: Status, detail = ''): void {
    this.lines.push({ id, label, status, detail });
    const mark = { PASS: 'OK  ', FAIL: 'FAIL', WARN: 'WARN', INFO: 'info' }[status];
    console.log(`[${mark}] ${id} ${label}${detail === '' ? '' : ` -- ${detail}`}`);
  }

  get failed(): boolean {
    return this.lines.some((line) => line.status === 'FAIL');
  }

  /** 0 all good | 1 something failed. WARN does not fail but is listed. */
  finish(): number {
    const count = (status: Status): number =>
      this.lines.filter((line) => line.status === status).length;
    console.log(
      `\n${this.title}: ${String(count('PASS'))} ok, ${String(count('FAIL'))} fail, ${String(count('WARN'))} warn${this.dryRun ? ' (dry-run: nothing written)' : ''}`,
    );
    return this.failed ? 1 : 0;
  }

  /** Writes the evidence (no secrets: hashes, counts, paths) unless this is a dry run. Returns the file or null. */
  save(dir: string, name: string): string | null {
    if (this.dryRun) {
      console.log(`(dry-run) would write ${path.join(dir, `${name}-<stamp>.json`)}`);
      return null;
    }
    ensureDir(dir);
    const file = path.join(dir, `${name}-${new Date().toISOString().replace(/[:.]/gu, '-')}.json`);
    writeFileSync(
      file,
      `${JSON.stringify({ title: this.title, at: new Date().toISOString(), facts: this.facts, lines: this.lines }, null, 2)}\n`,
      'utf8',
    );
    console.log(`evidence: ${file}`);
    return file;
  }
}

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))] ?? Number.NaN;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
