// The control hook client (`escritorio-hook-ctl.exe ctl`) as a child process of the test, for F2 (message delivery) and F3
// (pause, stop). It is the production executable, copied into the sandbox with the `escritorio-hook.json` the app's own
// installer wrote beside it (hooks-bin.ts + `installHooks`), and it sees the sandbox as the whole user environment: its
// pipe name and key live under the sandbox's LOCALAPPDATA. Every spawned client is tracked and killed at teardown.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

import { loadFixture, toSpoolLine, type EventFixtureName } from '../../fixtures/qa/to-spool.ts';

import { CTL_EXE } from './hooks-bin.ts';
import type { Sandbox } from './sandbox.ts';

export interface CtlResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** A client in flight: `done` resolves when the process exits. */
export interface CtlRun {
  readonly child: ChildProcess;
  readonly done: Promise<CtlResult>;
  /** True once the process has exited. */
  exited(): boolean;
}

const running = new Set<ChildProcess>();

/** Starts the client with `stdin` (the PreToolUse payload) and returns at once. */
export function startCtl(sandbox: Sandbox, stdin: string): CtlRun {
  const exe = path.join(sandbox.hooksBinDir, CTL_EXE);
  const child = spawn(exe, ['ctl', '--escritorio-hook=v1'], {
    cwd: sandbox.root,
    windowsHide: true,
    env: {
      SystemRoot: process.env.SystemRoot ?? String.raw`C:\Windows`,
      LOCALAPPDATA: sandbox.localAppData,
      APPDATA: sandbox.appData,
      USERPROFILE: sandbox.home,
      CLAUDE_CONFIG_DIR: sandbox.claudeConfigDir,
    },
  });
  running.add(child);
  let stdout = '';
  let stderr = '';
  let exited = false;
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
  child.stdin.on('error', () => undefined);
  child.stdin.end(stdin);
  const done = new Promise<CtlResult>((resolve) => {
    child.once('close', (code) => {
      exited = true;
      running.delete(child);
      resolve({ code, stdout, stderr });
    });
  });
  return { child, done, exited: () => exited };
}

/** Runs the client to completion. */
export function runCtl(sandbox: Sandbox, stdin: string): Promise<CtlResult> {
  return startCtl(sandbox, stdin).done;
}

/** Kills every client still alive (teardown: a held client must never outlive its test). */
export function killAllCtl(): void {
  for (const child of running) child.kill();
  running.clear();
}

/** The recorded hook payload of fixture event `index`, with the transcript paths moved into the sandbox. */
export function recordedPayload(
  sandbox: Sandbox,
  fixture: EventFixtureName,
  index: number,
  overrides: Readonly<Record<string, unknown>> = {},
): string {
  const event = loadFixture(fixture).events[index];
  if (event === undefined) throw new Error(`fixture ${fixture} has no event ${String(index)}`);
  const line = toSpoolLine(event, sandbox.claudeConfigDir);
  return JSON.stringify({ ...line.payload, ...overrides });
}
