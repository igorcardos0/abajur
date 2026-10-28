// `next dev` owned by the smoke in `--dev` mode (SEC-058, resto do SEC-037). The smoke used to load whatever answered on
// http://127.0.0.1:3417 without asking who it was. Now it starts `next dev` itself, as its own child, and loads the
// window only after `assertPortOwner` confirms that the listener is the Next.js server of that child
// (`selfMayBeAncestor`: the smoke process is the common ancestor). A port already in use fails the run: a server the
// smoke did not start is never trusted, not even the user's own `next dev` in another terminal.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { assertPortOwner, readListenerPids } from './port-owner.ts';

const REPO_DIR = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const START_TIMEOUT_MS = 180_000;

export interface OwnedNextDev {
  /** Listener PIDs verified by `assertPortOwner`. */
  readonly verifiedPids: readonly number[];
  /** Ends the `next dev` tree (taskkill /T, hidden). */
  stop(): Promise<void>;
}

export interface StartOptions {
  readonly readPids?: (port: number) => Promise<readonly number[]>;
  readonly spawnNext?: () => ChildProcess;
  readonly assertOwner?: (port: number) => Promise<readonly number[]>;
  readonly answers?: (url: string) => Promise<boolean>;
  readonly timeoutMs?: number;
}

async function defaultAnswers(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(2_000) });
    return true;
  } catch {
    return false;
  }
}

function defaultSpawn(): ChildProcess {
  // pnpm runs the `dev` script of apps/web (with its `predev`), exactly what `pnpm dev` runs for the renderer.
  return spawn('pnpm', ['--filter', '@escritorio/web', 'dev'], {
    cwd: REPO_DIR,
    stdio: 'ignore',
    windowsHide: true,
    shell: true,
  });
}

function killTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {
      resolve();
    });
  });
}

/** Starts `next dev` as a child of this process and returns once the listener of `url` is verified as that child. */
export async function startOwnedNextDev(
  url: string,
  options: StartOptions = {},
): Promise<OwnedNextDev> {
  const port = Number(new URL(url).port);
  const readPids = options.readPids ?? readListenerPids;
  const answers = options.answers ?? defaultAnswers;
  const assertOwner =
    options.assertOwner ?? ((p: number) => assertPortOwner(p, { selfMayBeAncestor: true }));
  const busy = await readPids(port);
  if (busy.length > 0) {
    throw new Error(
      `the port ${String(port)} is already in use (pid ${busy.join(',')}). The smoke in --dev starts its own next dev and never trusts a server it did not start (SEC-058): stop the other server and run it again`,
    );
  }
  const child = (options.spawnNext ?? defaultSpawn)();
  const state = { exited: false };
  child.once('exit', () => {
    state.exited = true;
  });
  const stop = async (): Promise<void> => {
    if (child.pid !== undefined && !state.exited) await killTree(child.pid);
  };
  try {
    const deadline = Date.now() + (options.timeoutMs ?? START_TIMEOUT_MS);
    while (!(await answers(url))) {
      if (state.exited) throw new Error('next dev exited before answering');
      if (Date.now() > deadline) throw new Error(`next dev did not answer at ${url} in time`);
      await delay(500);
    }
    const verifiedPids = await assertOwner(port);
    return { verifiedPids, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
