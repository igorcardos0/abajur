// Helpers of the USO-01 / USO-12 spec (QA-REV-USO.1, Frente C): the production hook run from the sandbox, the payloads
// of a new session, the state an older version of the app leaves behind, file stamps and the guard of the control pipe.
//
// The hook processes see ONLY the sandbox (SystemRoot, USERPROFILE, LOCALAPPDATA, APPDATA and, like Claude Code does,
// CLAUDE_PROJECT_DIR). The executables are the copies of hooks-bin.ts. Nothing here touches the real profile.
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { install, updateManifestEntry } from '../../../packages/hooks/src/index.ts';

import { OBSERVE_EXE } from './hooks-bin.ts';
import { electronExecutable, REPO_ROOT } from './paths.ts';
import type { Sandbox } from './sandbox.ts';

export { randomUUID };

export const HOOK_CONFIG_FILE = 'escritorio-hook.json';
const PAYLOADS_DIR = path.join(REPO_ROOT, 'tests', 'fixtures', 'spike', 'payloads', 'hooks');

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = Record<string, Json>;

/** `<home>\.abajur` of the sandbox (the folder of the hooks since USO-01). */
export function abajurDir(sandbox: Sandbox): string {
  return path.join(sandbox.home, '.abajur');
}

export function hookConfigPath(sandbox: Sandbox): string {
  return path.join(sandbox.hooksBinDir, HOOK_CONFIG_FILE);
}

export interface HookConfigView {
  readonly spool_dir?: string;
  readonly key_file?: string;
  readonly pipe_name?: string;
  readonly allowed_server_images?: readonly string[];
}

export function readHookConfig(sandbox: Sandbox): HookConfigView {
  return JSON.parse(readFileSync(hookConfigPath(sandbox), 'utf8')) as HookConfigView;
}

export function samePath(a: string | undefined, b: string): boolean {
  return (
    a !== undefined &&
    path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase()
  );
}

// ------------------------------------------------------------------------------------------------- payloads

function readPayload(name: string): JsonObject {
  return JSON.parse(readFileSync(path.join(PAYLOADS_DIR, name), 'utf8')) as JsonObject;
}

export interface NewSession {
  readonly sessionId: string;
  readonly projectDir: string;
  readonly project: string;
  readonly payloads: Readonly<
    Record<'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'PostToolUse', JsonObject>
  >;
}

/**
 * The hook payloads of a NEW session: copies of the recorded spike payloads (tests/fixtures/spike/payloads/hooks, the
 * files are not changed) with a fresh session id, the project folder and the transcript path inside the sandbox.
 */
export function newSession(sandbox: Sandbox, project: string, prompt: string): NewSession {
  const sessionId = randomUUID();
  const projectDir = path.join(sandbox.projectsDir, project);
  mkdirSync(projectDir, { recursive: true });
  const transcript = path.join(sandbox.claudeConfigDir, 'projects', project, `${sessionId}.jsonl`);
  const rebase = (name: string): JsonObject => ({
    ...readPayload(name),
    session_id: sessionId,
    cwd: projectDir,
    transcript_path: transcript,
  });
  const userPrompt = rebase('UserPromptSubmit.main.json');
  userPrompt.prompt = prompt;
  return {
    sessionId,
    projectDir,
    project,
    payloads: {
      SessionStart: rebase('SessionStart.startup.json'),
      UserPromptSubmit: userPrompt,
      PreToolUse: rebase('PreToolUse.main-bash.json'),
      PostToolUse: rebase('PostToolUse.main-bash.json'),
    },
  };
}

// ------------------------------------------------------------------------------------------------- the hook

export interface HookRun {
  readonly code: number | null;
  readonly stdout: number;
}

/** `escritorio-hook.exe observe --escritorio-hook=v1` of the sandbox, exactly as settings.json runs it. */
export function runObserve(
  sandbox: Sandbox,
  payload: JsonObject,
  projectDir?: string,
): Promise<HookRun> {
  return new Promise((resolve, reject) => {
    const env: Record<string, string> = {
      SystemRoot: process.env.SystemRoot ?? String.raw`C:\Windows`,
      USERPROFILE: sandbox.home,
      LOCALAPPDATA: sandbox.localAppData,
      APPDATA: sandbox.appData,
    };
    if (projectDir !== undefined) env.CLAUDE_PROJECT_DIR = projectDir;
    const child = spawn(
      path.join(sandbox.hooksBinDir, OBSERVE_EXE),
      ['observe', '--escritorio-hook=v1'],
      {
        cwd: sandbox.root,
        env,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      },
    );
    let stdout = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.length;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout });
    });
    child.stdin.end(Buffer.from(JSON.stringify(payload), 'utf8'));
  });
}

/** Runs the payloads in order; every run must exit 0 with an empty stdout (the invariant of the hook). */
export async function runSession(
  sandbox: Sandbox,
  session: NewSession,
  events: readonly (keyof NewSession['payloads'])[],
): Promise<HookRun[]> {
  const runs: HookRun[] = [];
  for (const event of events)
    runs.push(await runObserve(sandbox, session.payloads[event], session.projectDir));
  return runs;
}

/** Codes of the active diagnostic of a hook (`<home>\.abajur\diag\<hook>.jsonl`), oldest first. */
export function diagCodes(
  sandbox: Sandbox,
  file: 'observe.jsonl' | 'observe.resolved.jsonl' | 'ctl.jsonl',
): string[] {
  const full = path.join(abajurDir(sandbox), 'diag', file);
  if (!existsSync(full)) return [];
  return readFileSync(full, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => (JSON.parse(line) as { code?: string }).code ?? '?');
}

// ------------------------------------------------------------------------------------------------- an older version

export interface OldVersion {
  /** The 32-byte control key of the older version, `<dataDir>\ctl.key`. */
  readonly oldKeyFile: string;
  readonly settingsSha256: string;
}

/**
 * What a version from before USO-01 leaves in the sandbox: our hooks in the sandbox `settings.json` (the installer of
 * @escritorio/hooks, the same code the app runs), `escritorio-hook.json` with `spool_dir`/`key_file` under
 * `<localappdata>\Escritorio`, the manifest entry of that config (as the old installer wrote it), a raw 32-byte
 * `ctl.key` there, and no `<home>\.abajur`. The hook executables must already be in `sandbox.hooksBinDir`.
 */
export async function prepareOldVersion(sandbox: Sandbox): Promise<OldVersion> {
  await install({
    settingsPath: sandbox.settingsPath,
    backupDir: path.join(sandbox.dataDir, 'backups'),
    binDir: sandbox.hooksBinDir,
    dataDir: sandbox.dataDir,
    hooksDir: abajurDir(sandbox),
    controlEnabled: true,
    appExePath: electronExecutable(),
  });
  const config = JSON.parse(readFileSync(hookConfigPath(sandbox), 'utf8')) as JsonObject;
  config.spool_dir = sandbox.spoolDir;
  config.key_file = path.join(sandbox.dataDir, 'ctl.key');
  writeFileSync(hookConfigPath(sandbox), `${JSON.stringify(config, null, 2)}\n`);
  await updateManifestEntry({ binDir: sandbox.hooksBinDir, file: HOOK_CONFIG_FILE });
  // The older version never had the folder of the hooks (the installer above created it empty).
  rmSync(abajurDir(sandbox), { recursive: true, force: true });
  mkdirSync(sandbox.spoolDir, { recursive: true });
  const oldKeyFile = path.join(sandbox.dataDir, 'ctl.key');
  writeFileSync(oldKeyFile, randomBytes(32));
  return { oldKeyFile, settingsSha256: sha256(sandbox.settingsPath) };
}

/** Hooks installed in the sandbox by the installer (as the app does) and then `escritorio-hook.json` removed (USO-12). */
export async function prepareInstalledWithoutConfig(sandbox: Sandbox): Promise<string> {
  await install({
    settingsPath: sandbox.settingsPath,
    backupDir: path.join(sandbox.dataDir, 'backups'),
    binDir: sandbox.hooksBinDir,
    dataDir: sandbox.dataDir,
    hooksDir: abajurDir(sandbox),
    controlEnabled: true,
    appExePath: electronExecutable(),
  });
  rmSync(hookConfigPath(sandbox));
  return sha256(sandbox.settingsPath);
}

// ------------------------------------------------------------------------------------------------- files

export function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

export interface FileStampEntry {
  readonly name: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly sha256: string;
}

/** Name (relative), size, mtime and sha256 of every file under `dir`, sorted by name. */
export function stampTree(dir: string): FileStampEntry[] {
  const out: FileStampEntry[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const info = statSync(full);
        out.push({
          name: path.relative(dir, full),
          size: info.size,
          mtimeMs: info.mtimeMs,
          sha256: sha256(full),
        });
      }
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Lines of `<dataDir>\logs\hooks.jsonl` (codes only, written by the app). */
export function hooksLog(sandbox: Sandbox): Record<string, string>[] {
  const file = path.join(sandbox.dataDir, 'logs', 'hooks.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Record<string, string>);
}

/** Every `control.jsonl` under the data folder of the sandbox, concatenated (the server logs codes only). */
export function controlLog(sandbox: Sandbox): string {
  const found: string[] = [];
  const walk = (current: string): void => {
    if (!existsSync(current)) return;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'control.jsonl') found.push(readFileSync(full, 'utf8'));
    }
  };
  walk(sandbox.dataDir);
  return found.join('\n');
}

// ------------------------------------------------------------------------------------------------- Windows

function runPowerShell(command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out.trim());
      else reject(new Error(`powershell exited ${String(code)}: ${err.trim()}`));
    });
  });
}

export interface AclView {
  /** `AreAccessRulesProtected`: the DACL does not inherit from the parent. */
  readonly protected: boolean;
  /** The `D:` part of the SDDL (language independent). */
  readonly dacl: string;
  /** SID of the current user. */
  readonly userSid: string;
}

const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`;

export async function aclOf(target: string): Promise<AclView> {
  const out = await runPowerShell(
    `$a = Get-Acl -LiteralPath ${quote(target)}; ` +
      `$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value; ` +
      `"$($a.AreAccessRulesProtected)|$($a.Sddl)|$sid"`,
  );
  const [isProtected, sddl, userSid] = out.split('|');
  // `D:<flags>(ace)(ace)...`: the SIDs inside the ACEs contain `S-`, so the end is the last ACE, not the next `S`.
  const dacl = /D:[A-Z]*(?:\([^)]*\))*/.exec(sddl ?? '')?.[0] ?? '';
  return { protected: isProtected === 'True', dacl, userSid: userSid ?? '' };
}

/** `icacls <target>` (the text, for the evidence; localized principal names). */
export function icacls(target: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('icacls.exe', [target], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('latin1');
    });
    child.on('error', reject);
    child.on('close', () => {
      resolve(out.trim());
    });
  });
}

/** PIDs of a PRODUCTION Abajur (`%LOCALAPPDATA%\Programs\Abajur\*`): read-only process listing. */
export async function productionAbajurPids(): Promise<number[]> {
  const out = await runPowerShell(
    "Get-Process | Where-Object { $_.Path -like '*\\Programs\\Abajur\\*' } | ForEach-Object { $_.Id }",
  );
  return out
    .split(/\s+/)
    .filter((token) => token !== '')
    .map(Number);
}
