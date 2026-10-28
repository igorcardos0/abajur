// `dev` task of @escritorio/desktop (run by `pnpm dev` at the root, in parallel with `next dev`):
// 1. builds main/preload with tsdown in watch mode;
// 2. waits for the renderer (`next dev` on http://127.0.0.1:3417) to answer;
// 3. checks that the process listening on the port is the Next.js server of this `pnpm dev` tree (SEC-037, port-owner.ts),
//    and keeps checking while the window is open (SEC-058): if the listener changes, the window is closed before a reload
//    can load the new owner's page, and it reopens only after the new listener passes the full check again;
// 4. opens Electron with ESCRITORIO_RENDERER_URL pointing at it, and restarts it when main/preload rebuild.
// Closing the window ends Electron and this task (the Next server keeps running); Ctrl+C ends everything.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { build } from 'tsdown';

import { electronEnv, electronExecutable } from './lib/electron.ts';
import { log } from './lib/log.ts';
import { assertPortOwner, watchPortOwner, type PortOwnerWatch } from './lib/port-owner.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const DEFAULT_RENDERER_URL = 'http://127.0.0.1:3417';
const BUILD_NAMES = ['main', 'preload'];
const WAIT_TIMEOUT_MS = 180_000;
const RESTART_DEBOUNCE_MS = 300;

/** Same rule as the main process (src/main/env.ts), checked early so we never poll a non-local URL. */
function rendererUrl(): string {
  const raw = process.env.ESCRITORIO_RENDERER_URL?.trim();
  if (raw === undefined || raw === '') return DEFAULT_RENDERER_URL;
  const url = URL.canParse(raw) ? new URL(raw) : undefined;
  if (
    url?.protocol !== 'http:' ||
    url.origin !== DEFAULT_RENDERER_URL ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.username !== '' ||
    url.password !== ''
  ) {
    console.error(`[dev] ESCRITORIO_RENDERER_URL="${raw}" is not allowed (see docs/infra/env.md).`);
    process.exit(1);
  }
  return `${url.protocol}//${url.host}`;
}

async function waitForRenderer(url: string): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  let nextNotice = 0;
  for (;;) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(2_000) });
      log(`[dev] renderer is up at ${url}`);
      return;
    } catch {
      if (Date.now() > deadline) throw new Error(`renderer did not answer at ${url} within 180 s`);
      if (Date.now() >= nextNotice) {
        log(`[dev] waiting for the renderer at ${url} (next dev)...`);
        nextNotice = Date.now() + 15_000;
      }
      await delay(500);
    }
  }
}

// The watch build is a development build (SEC-030): source maps and the dev renderer support. tsdown.config.ts reads this.
process.env.ESCRITORIO_DEV_BUILD = '1';

const url = rendererUrl();
const rendererPort = Number(new URL(url).port);
let electron: ChildProcess | undefined;
let restarting = false;
let shuttingDown = false;
/** SEC-058: set when the port owner changed; the exit of Electron then waits for a verified owner again. */
let ownerLost = false;
let ownerWatch: PortOwnerWatch | undefined;
let restartTimer: NodeJS.Timeout | undefined;

const builtOnce = new Set<string>();
const { promise: initialBuild, resolve: initialBuildDone } = Promise.withResolvers<undefined>();

const watcher = await build({
  watch: true,
  onSuccess: (config) => {
    const name = config.name ?? 'bundle';
    if (!BUILD_NAMES.every((buildName) => builtOnce.has(buildName))) {
      builtOnce.add(name);
      if (BUILD_NAMES.every((buildName) => builtOnce.has(buildName))) initialBuildDone(undefined);
      return;
    }
    scheduleRestart(name);
  },
});

function startElectron(): void {
  log(`[dev] starting Electron with ESCRITORIO_RENDERER_URL=${url}`);
  const child = spawn(electronExecutable(), [DESKTOP_DIR], {
    cwd: DESKTOP_DIR,
    // Stack traces of the main process point at src/**/*.ts (tsdown emits the source maps).
    env: {
      ...electronEnv(url),
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --enable-source-maps`.trim(),
    },
    stdio: 'inherit',
  });
  electron = child;
  child.on('exit', (code) => {
    electron = undefined;
    if (ownerLost && !shuttingDown) {
      ownerLost = false;
      restarting = false;
      void reopenAfterOwnerChange();
      return;
    }
    if (restarting && !shuttingDown) {
      restarting = false;
      void startVerifiedElectron();
      return;
    }
    log(`[dev] Electron exited (code ${String(code)})`);
    void shutdown(code ?? 0);
  });
}

/**
 * SEC-037: the window never opens (or reopens) on a server that is not the Next.js server of this `pnpm dev` tree.
 * SEC-058: while it is open, the listener of the port is watched; a change closes the window (see `ownerLost`).
 */
async function startVerifiedElectron(): Promise<void> {
  let verified: readonly number[];
  try {
    verified = await assertPortOwner(rendererPort);
  } catch (error) {
    console.error(`[dev] ${error instanceof Error ? error.message : String(error)}`);
    await shutdown(1);
    return;
  }
  if (shuttingDown) return;
  log(`[dev] the port ${String(rendererPort)} belongs to the Next.js server of this pnpm dev`);
  ownerWatch?.stop();
  ownerWatch = watchPortOwner(rendererPort, verified, (reason) => {
    console.error(
      `[dev] the owner of the port ${String(rendererPort)} changed (${reason}): closing the window before it reloads (SEC-058)`,
    );
    if (electron === undefined) {
      void reopenAfterOwnerChange();
      return;
    }
    ownerLost = true;
    electron.kill();
  });
  startElectron();
}

/** After a change of owner: wait for a listener again (next dev restarting), then the full check before reopening. */
async function reopenAfterOwnerChange(): Promise<void> {
  if (shuttingDown) return;
  try {
    await waitForRenderer(url);
  } catch (error) {
    console.error(`[dev] ${error instanceof Error ? error.message : String(error)}`);
    await shutdown(1);
    return;
  }
  await startVerifiedElectron();
}

function scheduleRestart(name: string): void {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    if (electron === undefined || shuttingDown) return;
    log(`[dev] ${name} rebuilt, restarting Electron`);
    restarting = true;
    electron.kill();
  }, RESTART_DEBOUNCE_MS);
}

async function shutdown(code: number): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearTimeout(restartTimer);
  ownerWatch?.stop();
  electron?.kill();
  await watcher.watch.close();
  process.exit(code);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void shutdown(0);
  });
}

try {
  await initialBuild;
  await waitForRenderer(url);
  await startVerifiedElectron();
} catch (error) {
  console.error(`[dev] ${error instanceof Error ? error.message : String(error)}`);
  await shutdown(1);
}
