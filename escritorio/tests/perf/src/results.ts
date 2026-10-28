// What every measurement leaves on disk, and the facts that make a number reproducible: the machine, the build it ran
// against (mtime and SHA-256 of the files), the other load present on the machine, and proof that the real
// `~/.claude/settings.json` was not touched. Smoke runs (a few seconds, only to prove a scenario works) are written to
// `results/smoke/` and carry `smoke: true` and the verdict `NAO_VERIFICADO`: a smoke number is never a result.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { PERF_DIR, REPO_ROOT } from './paths.ts';
import type { Verdict } from './rnf.ts';
import { describeSettingsChange, stampRealSettings, type FileStamp } from './sandbox.ts';

export const RESULTS_DIR = path.join(PERF_DIR, 'results');

export interface FileFact {
  /** Repository-relative path with forward slashes. */
  readonly path: string;
  readonly exists: boolean;
  readonly bytes: number;
  readonly mtime: string | null;
  readonly sha256: string | null;
}

export function fileFact(file: string, root: string = REPO_ROOT): FileFact {
  const relative = path.relative(root, file).replaceAll('\\', '/');
  if (!existsSync(file))
    return { path: relative, exists: false, bytes: 0, mtime: null, sha256: null };
  const info = statSync(file);
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
  return {
    path: relative,
    exists: true,
    bytes: info.size,
    mtime: info.mtime.toISOString(),
    sha256: hash,
  };
}

export interface BuildFacts {
  readonly desktopMain: FileFact;
  readonly webIndex: FileFact;
  readonly hookObserve: FileFact;
  readonly hookControl: FileFact;
}

/** The files a measurement runs against. The build is NOT refreshed by these scenarios (rule of the retomada). */
export function collectBuildFacts(root: string = REPO_ROOT): BuildFacts {
  return {
    desktopMain: fileFact(path.join(root, 'apps', 'desktop', 'dist', 'main', 'index.mjs'), root),
    webIndex: fileFact(path.join(root, 'apps', 'web', 'out', 'index.html'), root),
    hookObserve: fileFact(
      path.join(root, 'packages', 'hooks', 'native', 'target', 'release', 'escritorio-hook.exe'),
      root,
    ),
    hookControl: fileFact(
      path.join(
        root,
        'packages',
        'hooks',
        'native',
        'target',
        'release',
        'escritorio-hook-ctl.exe',
      ),
      root,
    ),
  };
}

export interface MachineFacts {
  readonly os: string;
  readonly arch: string;
  readonly cpu: string;
  readonly logicalCores: number;
  readonly memoryGiB: number;
  readonly node: string;
}

export function machineFacts(): MachineFacts {
  const cpus = os.cpus();
  return {
    os: `${os.platform()} ${os.release()}`,
    arch: os.arch(),
    cpu: cpus[0]?.model.trim() ?? 'unknown',
    logicalCores: cpus.length,
    memoryGiB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    node: process.versions.node,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Other load on the machine

export interface ProcessInfo {
  readonly name: string;
  readonly pid: number;
  readonly parentPid: number;
  readonly commandLine: string;
}

const BLOCKER_NAMES = /^(electron|cargo|rustc|cl|link|rust-lld|msbuild)\.exe$/i;
const BLOCKER_COMMANDS =
  /vitest|playwright|next(?:\.js)?\s+(?:dev|build)|\bbench[:\-\w]*\b|hooks-bench|tsc\b.*--build/i;

export interface Blocker {
  readonly pid: number;
  readonly name: string;
  readonly why: string;
}

/**
 * Processes whose presence makes a latency or frame-rate number untrustworthy: another Electron, a compiler, a test
 * runner or a bench. `ignore` holds the pids of this process and its parents (pnpm, the shell).
 */
export function findBlockers(
  processes: readonly ProcessInfo[],
  ignore: ReadonlySet<number>,
): Blocker[] {
  const found: Blocker[] = [];
  for (const proc of processes) {
    if (ignore.has(proc.pid)) continue;
    if (BLOCKER_NAMES.test(proc.name)) {
      found.push({ pid: proc.pid, name: proc.name, why: `process ${proc.name}` });
    } else if (/^node(?:\.exe)?$/i.test(proc.name) && BLOCKER_COMMANDS.test(proc.commandLine)) {
      const match = BLOCKER_COMMANDS.exec(proc.commandLine);
      found.push({ pid: proc.pid, name: proc.name, why: `node running "${match?.[0] ?? '?'}"` });
    }
  }
  return found;
}

/** Parses the JSON that `Get-CimInstance Win32_Process | ConvertTo-Json` prints (one object or an array). */
export function parseProcessList(json: string): ProcessInfo[] {
  if (json.trim() === '') return [];
  const parsed: unknown = JSON.parse(json);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const result: ProcessInfo[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const entry = item as Record<string, unknown>;
    const name = typeof entry.Name === 'string' ? entry.Name : '';
    const pid = typeof entry.ProcessId === 'number' ? entry.ProcessId : -1;
    const parentPid = typeof entry.ParentProcessId === 'number' ? entry.ParentProcessId : -1;
    const commandLine = typeof entry.CommandLine === 'string' ? entry.CommandLine : '';
    if (name !== '' && pid >= 0) result.push({ name, pid, parentPid, commandLine });
  }
  return result;
}

export function listProcesses(): ProcessInfo[] {
  const script =
    'Get-CimInstance Win32_Process | Select-Object Name,ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress';
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.status !== 0) return [];
  return parseProcessList(run.stdout);
}

/** Pids of `pid` and of its ancestors (so `pnpm` and the shell that started the run never count as "other load"). */
export function ancestorPids(processes: readonly ProcessInfo[], pid: number): Set<number> {
  const byPid = new Map(processes.map((proc) => [proc.pid, proc] as const));
  const own = new Set<number>([pid]);
  let current = byPid.get(pid);
  while (current !== undefined && !own.has(current.parentPid)) {
    own.add(current.parentPid);
    current = byPid.get(current.parentPid);
  }
  return own;
}

export interface Preflight {
  readonly checkedAt: string;
  readonly blockers: readonly Blocker[];
  readonly clean: boolean;
}

export function runPreflight(): Preflight {
  const processes = listProcesses();
  const blockers = findBlockers(processes, ancestorPids(processes, process.pid));
  return { checkedAt: new Date().toISOString(), blockers, clean: blockers.length === 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// The result file

export interface ResultEnvelope<T> {
  readonly schema: 1;
  readonly rnf: string;
  readonly scenario: string;
  /** True for the few-seconds runs that only prove the scenario works. */
  readonly smoke: boolean;
  readonly command: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly machine: MachineFacts;
  readonly build: BuildFacts;
  readonly preflight: Preflight | null;
  /** Real `~/.claude/settings.json` before and after (size and mtime only). */
  readonly realSettings: {
    readonly before: FileStamp;
    readonly after: FileStamp;
    readonly unchanged: boolean;
  };
  readonly verdict: Verdict;
  readonly reasons: readonly string[];
  readonly data: T;
}

/** Replaces the home folder and the repository folder by `~` and `<repo>`: no personal path in an archived result. */
export function scrubPaths(
  text: string,
  home: string = os.homedir(),
  root: string = REPO_ROOT,
): string {
  // The path as written, with forward slashes, and as it appears inside a JSON string (backslashes doubled).
  const variants = (value: string): string[] => [
    value,
    value.replaceAll('\\', '/'),
    value.replaceAll('\\', '\\\\'),
  ];
  let out = text;
  for (const variant of variants(root)) out = out.replaceAll(variant, '<repo>');
  for (const variant of variants(home)) out = out.replaceAll(variant, '~');
  return out;
}

export function stampName(date: Date = new Date()): string {
  return date.toISOString().replaceAll(/[:.]/g, '-');
}

/** `results/<rnf>-<scenario>-<stamp>.json`, or `results/smoke/...` for a smoke run. */
export function resultPath(
  resultsDir: string,
  rnf: string,
  scenario: string,
  smoke: boolean,
  stamp: string = stampName(),
): string {
  const base = smoke ? path.join(resultsDir, 'smoke') : resultsDir;
  return path.join(base, `${rnf.toLowerCase()}-${scenario}-${stamp}.json`);
}

export function assembleEnvelope<T>(input: {
  readonly rnf: string;
  readonly scenario: string;
  readonly smoke: boolean;
  readonly command: string;
  readonly startedAt: string;
  readonly realSettingsBefore: FileStamp;
  readonly preflight: Preflight | null;
  readonly verdict: Verdict;
  readonly reasons: readonly string[];
  readonly data: T;
}): ResultEnvelope<T> {
  const after = stampRealSettings();
  const unchanged = describeSettingsChange(input.realSettingsBefore, after) === '';
  const anonymous = (stamp: FileStamp): FileStamp => ({
    ...stamp,
    path: '~/.claude/settings.json',
  });
  const reasons = [...input.reasons];
  if (!unchanged) reasons.push('the real ~/.claude/settings.json CHANGED during the run');
  return {
    schema: 1,
    rnf: input.rnf,
    scenario: input.scenario,
    smoke: input.smoke,
    command: input.command,
    startedAt: input.startedAt,
    finishedAt: new Date().toISOString(),
    machine: machineFacts(),
    build: collectBuildFacts(),
    preflight: input.preflight,
    realSettings: {
      before: anonymous(input.realSettingsBefore),
      after: anonymous(after),
      unchanged,
    },
    // A smoke run proves only that the scenario runs: whatever it measured is not a result.
    verdict: input.smoke ? 'NAO_VERIFICADO' : unchanged ? input.verdict : 'NAO_VERIFICADO',
    reasons: input.smoke
      ? [
          'smoke run: proves the scenario runs and writes its JSON; the numbers are not a result',
          ...reasons,
        ]
      : reasons,
    data: input.data,
  };
}

export async function writeResult<T>(
  envelope: ResultEnvelope<T>,
  resultsDir: string = RESULTS_DIR,
): Promise<string> {
  const file = resultPath(
    resultsDir,
    envelope.rnf,
    envelope.scenario,
    envelope.smoke,
    stampName(new Date(envelope.finishedAt)),
  );
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(envelope, null, 2)}\n`, 'utf8');
  return file;
}
