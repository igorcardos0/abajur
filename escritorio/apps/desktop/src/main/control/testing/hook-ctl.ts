// Test helpers around the real `escritorio-hook-ctl.exe` (packages/hooks/native, read-only). Used by the tests of the
// pipe server and by the service tests of O2-BE-03b.3: the signatures are a contract between the fronts.
// Every child process runs with windowsHide; the build (`--features test-args`, SEC-020) goes to
// <os.tmpdir()>/escritorio-ctl-target-test-args (nothing in packages/**).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { KEY_LEN } from '../protocol/frames.ts';
import { PIPE_PREFIX } from '../server/pipe-name.ts';

/** apps/desktop/src/main/control/testing → repository root. */
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..', '..', '..');
const MANIFEST = path.join(REPO_ROOT, 'packages', 'hooks', 'native', 'Cargo.toml');
const EXE_NAME = 'escritorio-hook-ctl.exe';
const BUILD_TIMEOUT_MS = 10 * 60_000;
/** Separate target dir per feature set, so a production build there is never mistaken for the test one. */
const TARGET_SUBDIR = 'escritorio-ctl-target-test-args';
const TRACE_RE = /escritorio-hook-ctl: ([a-z0-9-]+) t=(\d+)ms/g;

export function hookCtlTargetDir(): string {
  return path.join(os.tmpdir(), TARGET_SUBDIR);
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function build(): Promise<string> {
  const targetDir = hookCtlTargetDir();
  const exe = path.join(targetDir, 'release', EXE_NAME);
  return new Promise((resolve, reject) => {
    if (!isFile(MANIFEST)) {
      reject(new Error('hook-ctl Cargo.toml not found'));
      return;
    }
    const child = spawn(
      'cargo',
      [
        'build',
        '--release',
        '--locked',
        '-j',
        '4',
        '-p',
        'escritorio-hook-ctl',
        // SEC-020: only the `test-args` build accepts --config/--pipe/--key-file/--allow (packages/hooks/native/README.md).
        // The production build would exit with `config-absent`. This exe lives only in the temp target dir.
        '--features',
        'test-args',
        '--manifest-path',
        MANIFEST,
      ],
      {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, CARGO_TARGET_DIR: targetDir },
      },
    );
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d: string) => {
      stderr = (stderr + d).slice(-4_000);
    });
    const timer = setTimeout(() => child.kill(), BUILD_TIMEOUT_MS);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && isFile(exe)) resolve(exe);
      else
        reject(
          new Error(`cargo build of escritorio-hook-ctl failed (exit ${String(code)}):\n${stderr}`),
        );
    });
  });
}

let exePromise: Promise<string> | null = null;

/**
 * Absolute path of the real exe. ESCRITORIO_HOOK_CTL_EXE, if set and existing; otherwise builds it with
 * `cargo build --release --locked -j 4 -p escritorio-hook-ctl --features test-args --manifest-path
 * <repo>/packages/hooks/native/Cargo.toml` and CARGO_TARGET_DIR = <os.tmpdir()>/escritorio-ctl-target-test-args,
 * windowsHide, once per process. ESCRITORIO_HOOK_CTL_EXE must point to a `test-args` build. Cargo locks the target
 * dir, so several test files (processes) building at the same time are safe.
 */
export function ensureHookCtlExe(): Promise<string> {
  if (exePromise === null) {
    const fromEnv = process.env.ESCRITORIO_HOOK_CTL_EXE;
    const p =
      fromEnv !== undefined && fromEnv !== '' && path.isAbsolute(fromEnv) && isFile(fromEnv)
        ? Promise.resolve(fromEnv)
        : build();
    exePromise = p;
    p.catch(() => {
      if (exePromise === p) exePromise = null;
    });
  }
  return exePromise;
}

export interface HookCtlRun {
  readonly stdout: string;
  readonly trace: string | null;
  readonly exitCode: number | null;
  readonly ms: number;
  /** `t=` of the last trace line: ms inside the exe from start to exit (excludes process creation). */
  readonly traceMs?: number;
}

export interface HookCtlOptions {
  pipeName: string;
  keyFile: string;
  allow: readonly string[];
  payload: object | string;
  maxWaitMs?: number;
  connectMs?: number;
  handshakeMs?: number;
  timeoutMs?: number;
  localAppData?: string;
}

/** Last diagnostic code of the `--trace` stderr (`escritorio-hook-ctl: <code> t=…`). */
export function parseTraceMs(stderr: string): number | null {
  let last: number | null = null;
  for (const m of stderr.matchAll(TRACE_RE)) last = m[2] === undefined ? last : Number(m[2]);
  return last;
}

export function parseTrace(stderr: string): string | null {
  let last: string | null = null;
  for (const m of stderr.matchAll(TRACE_RE)) last = m[1] ?? last;
  return last;
}

/**
 * Runs the exe with: ctl --escritorio-hook=v1 --config <missing> --pipe <pipeName> --key-file <keyFile> --allow <each>
 * --trace [--max-wait-ms] [--connect-ms] [--handshake-ms], LOCALAPPDATA = a temp dir, stdin = payload. `trace` = code of
 * the `escritorio-hook-ctl: <code> t=…` stderr line. `ms` = wall clock from spawn to exit. windowsHide.
 */
export async function runHookCtl(exe: string, opts: HookCtlOptions): Promise<HookCtlRun> {
  const ownDir =
    opts.localAppData === undefined
      ? await fsp.mkdtemp(path.join(os.tmpdir(), 'escritorio-ctl-lad-'))
      : null;
  const lad = opts.localAppData ?? ownDir ?? os.tmpdir();
  const args = [
    'ctl',
    '--escritorio-hook=v1',
    '--config',
    path.join(lad, 'absent-escritorio-hook.json'),
    '--pipe',
    opts.pipeName,
    '--key-file',
    opts.keyFile,
    ...opts.allow.flatMap((a) => ['--allow', a]),
    '--trace',
  ];
  if (opts.maxWaitMs !== undefined) args.push('--max-wait-ms', String(opts.maxWaitMs));
  if (opts.connectMs !== undefined) args.push('--connect-ms', String(opts.connectMs));
  if (opts.handshakeMs !== undefined) args.push('--handshake-ms', String(opts.handshakeMs));
  const input = typeof opts.payload === 'string' ? opts.payload : JSON.stringify(opts.payload);
  try {
    return await new Promise<HookCtlRun>((resolve, reject) => {
      const t0 = performance.now();
      const child = spawn(exe, args, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, LOCALAPPDATA: lad },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d: string) => (stdout += d));
      child.stderr.on('data', (d: string) => (stderr += d));
      child.stdin.on('error', () => {
        // The exe may exit before reading all of stdin.
      });
      child.stdin.end(input);
      const timer = setTimeout(() => child.kill(), opts.timeoutMs ?? 30_000);
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const ms = performance.now() - t0;
        const traceMs = parseTraceMs(stderr);
        const base = { stdout, trace: parseTrace(stderr), exitCode: code, ms };
        resolve(traceMs === null ? base : { ...base, traceMs });
      });
    });
  } finally {
    if (ownDir !== null) await fsp.rm(ownDir, { recursive: true, force: true });
  }
}

/** A realistic PreToolUse payload (the exe only forwards the contract fields; `tool_input` stays on this side). */
export function makePreToolUsePayload(p: {
  session_id: string;
  agent_id?: string;
  agent_type?: string;
  tool_name?: string;
  tool_use_id?: string;
}): object {
  const o: Record<string, unknown> = {
    session_id: p.session_id,
    transcript_path: 'C:\\Users\\test\\.claude\\projects\\x\\t.jsonl',
    cwd: 'C:\\Users\\test\\project',
    permission_mode: 'default',
  };
  if (p.agent_id !== undefined) o.agent_id = p.agent_id;
  if (p.agent_type !== undefined) o.agent_type = p.agent_type;
  o.hook_event_name = 'PreToolUse';
  o.tool_name = p.tool_name ?? 'Bash';
  o.tool_input = { command: 'echo test', description: 'test' };
  o.tool_use_id = p.tool_use_id ?? `toolu_${randomBytes(12).toString('hex')}`;
  return o;
}

/** Writes 32 bytes (random or the given ones) to <dir>/ctl.key. */
export async function writeTestKey(
  dir: string,
  key?: Uint8Array,
): Promise<{ keyFile: string; key: Uint8Array }> {
  if (key !== undefined && key.length !== KEY_LEN) throw new TypeError('key must be 32 bytes');
  const k = Buffer.alloc(KEY_LEN);
  k.set(key ?? randomBytes(KEY_LEN));
  const keyFile = path.join(dir, 'ctl.key');
  await fsp.writeFile(keyFile, k);
  return { keyFile, key: new Uint8Array(k) };
}

/** Canonical image of the test process (process.execPath through realpath), for --allow. */
export function currentImage(): string {
  return fs.realpathSync.native(process.execPath);
}

/** Unique pipe name for one test: `\\.\pipe\escritorio-ctl-test-<random>`. */
export function uniqueTestPipeName(): string {
  return `${PIPE_PREFIX}escritorio-ctl-test-${randomBytes(8).toString('hex')}`;
}

/** Valid session id for tests (SESSION_ID_PATTERN). */
export function testSessionId(): string {
  return `sess-${randomBytes(8).toString('hex')}`;
}
