// Smoke test of the real desktop app with Playwright for Electron (playwright-core, no browser download).
// NOT part of `pnpm verify` (it starts a real Electron). By default the window is NEVER visible: the app is started
// with ESCRITORIO_TEST_HIDE_WINDOW=1 (src/main/window.ts creates it with show: false and never shows it), every child
// runs with windowsHide, and a check fails if any window is visible.
//
//   pnpm smoke                                   # root: builds everything, then production mode (app://), hidden
//   pnpm --filter @escritorio/desktop smoke      # production mode, needs apps/web/out + apps/desktop/dist
//   pnpm --filter @escritorio/desktop smoke -- --visible   # same run, window SHOWN, saves O2-IN-05-app-visivel.png
//   pnpm --filter @escritorio/desktop smoke -- --dry-run   # prints the plan and the isolation, starts nothing
//   pnpm --filter @escritorio/desktop smoke:dev  # development mode: starts its own `next dev` (port 3417 must be free, SEC-058)
//   ESCRITORIO_SMOKE_VISIBLE=1 is the same as --visible.
//
// What a production run proves (O2-IN-05.1), each check with its evidence in the output:
//   a. the preload ran and exposed exactly IPC_METHOD_NAMES, frozen, with nothing generic (and its bundle only
//      requires "electron");
//   b. the ingestor is alive: no failure code in the log, the connection state reaches `live`, a spool line written to
//      the sandbox reaches the renderer through `onEvents` and the database (migrated, read after the app is closed);
//   c. the control channel is up: `[control] server up`, the pipe, the utilityProcess and `controlServer === 'up'`;
//   d. the session host is available (no API call, no key): bundle, SDK and claude.exe resolve, the IPC answers with
//      domain errors and not HOST_UNAVAILABLE;
//   e. the main log has no unexpected `[runtime]` line;
//   f. the window is hidden (or, with --visible, shown).
//
// Isolation (docs/infra/runbook.md §12.6): the app under test gets a temporary folder per run, removed at the end, for
// LOCALAPPDATA, ESCRITORIO_USER_DATA_DIR, CLAUDE_CONFIG_DIR and ESCRITORIO_CLAUDE_SETTINGS_PATH. The real
// %APPDATA%\Escritorio*, %LOCALAPPDATA%\Escritorio and the Claude Code settings.json are listed (names, sizes and
// modification times, never content) before and after, and the run fails if they differ. Screenshots and the
// `--visible` image go to docs/infra/evidencias/. Exit code 1 when any check fails.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { _electron, type ElectronApplication, type Page } from 'playwright-core';

import { resolveSettingsPath } from '@escritorio/hooks';

import { controlPipeName } from '../src/main/control/server/pipe-name.ts';
import { getCurrentUserSid } from '../src/main/control/server/user-sid.ts';
import { HIDE_WINDOW_VARIABLE, USER_DATA_DIR_VARIABLE } from '../src/main/env.ts';
import { BUNDLE_POLICIES, checkBundle } from './lib/bundle-checks.ts';
import { startOwnedNextDev, type OwnedNextDev } from './lib/dev-renderer.ts';
import { IPC_METHOD_NAMES, uuidv7 } from './lib/contracts-runtime.mjs';
import { electronEnv, electronExecutable } from './lib/electron.ts';
import { log } from './lib/log.ts';
import { MIGRATIONS_DIST_DIRNAME } from './lib/migrations.ts';
import { summarizeMainLog } from './lib/smoke-log.ts';
import {
  createSandbox,
  diffSnapshots,
  isUntouched,
  realLocations,
  removeSandbox,
  sandboxEnv,
  snapshotRealLocations,
  type SmokeSandbox,
} from './lib/smoke-sandbox.ts';

/** Result of an IPC method as the renderer sees it (`Result<T>` of @escritorio/contracts). */
type IpcResult = { ok: true; data: unknown } | { ok: false; error: { code: string } };

declare global {
  interface Window {
    /** Enforced CSP violations (something was blocked). */
    __cspViolations?: { directive: string; blocked: string; sample: string; at: string }[];
    /** Report-only violations (Trusted Types): informative, nothing was blocked. */
    __cspReports?: { directive: string; blocked: string; sample: string; at: string }[];
    __inlineScriptRan?: boolean;
    __evalResult?: string;
    escritorioShell?: { preload: string; version: number };
    /** The typed API of the preload (`IPC_METHOD_NAMES`). */
    escritorio?: Record<string, (...args: unknown[]) => unknown>;
    /** `event_id` of every event pushed through `onEvents` since the smoke subscribed. */
    __smokeEventIds?: string[];
  }
}

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const REPO_ROOT = path.resolve(DESKTOP_DIR, '..', '..');
const EVIDENCE_DIR = path.join(REPO_ROOT, 'docs', 'infra', 'evidencias');
const DEV_URL = 'http://127.0.0.1:3417';
const APP_URL_PREFIX = 'app://escritorio/';
const isDev = process.argv.includes('--dev');
const isVisible =
  process.argv.includes('--visible') || process.env.ESCRITORIO_SMOKE_VISIBLE === '1';
const isDryRun = process.argv.includes('--dry-run');
/** Evidence images: the hidden production run and the visible one (run by the lead, the user's machine is free). */
/** `APP_NAME` of apps/web/src/lib/i18n/index.ts: the <title> of the renderer (the window title stays "Escritório"). */
const APP_TITLE = 'Abajur';
const SCREENSHOT_HIDDEN = 'O2-IN-05-desktop-prod.png';
const SCREENSHOT_VISIBLE = 'O2-IN-05-app-visivel.png';
/** Time the ingestor and the control server get to come up (the first start migrates the database). */
const BOOT_TIMEOUT_MS = 20_000;
/** Time a spool line gets to reach the renderer (scan interval 250 ms, batch window 50 ms). */
const EVENT_TIMEOUT_MS = 15_000;
/** Time the app gets to shut down (its own ceiling is 20 s: runtime-electron.ts SHUTDOWN_LIMIT_MS). */
const CLOSE_TIMEOUT_MS = 30_000;
/** The whole run takes about 15 s; past this the watchdog kills the app and fails the run instead of hanging. */
const RUN_TIMEOUT_MS = 180_000;

if (process.argv.includes('--help')) {
  log(
    [
      'Smoke of the real desktop app (apps/desktop/scripts/smoke.ts).',
      '  (no flag)    production mode (app://), window hidden, fully isolated in a temporary folder',
      '  --visible    same, window shown; saves docs/infra/evidencias/' + SCREENSHOT_VISIBLE,
      '               (also ESCRITORIO_SMOKE_VISIBLE=1); run it only when nobody is using the machine',
      '  --dry-run    print the plan and the isolation, start nothing (works with --visible and --dev)',
      '  --dev        development mode: starts its own `next dev` on 127.0.0.1:3417 (the port must be free)',
    ].join('\n'),
  );
  process.exit(0);
}

interface CheckResult {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

const results: CheckResult[] = [];

function check(name: string, ok: boolean, detail: unknown): void {
  const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
  results.push({ name, ok, detail: text });
  log(`${ok ? 'PASS' : 'FAIL'}  ${name} -> ${text}`);
}

function requireFile(file: string, hint: string): void {
  if (!existsSync(file)) {
    console.error(`Missing ${path.relative(REPO_ROOT, file)}. ${hint}`);
    process.exit(1);
  }
}

/** Preloaded (`electron -r`) into the app's main process: copies its stdout/stderr to the log file (smoke-main-logger.cjs). */
const LOGGER_SCRIPT = path.join(DESKTOP_DIR, 'scripts', 'smoke-main-logger.cjs');

/**
 * The sandbox of this run: a unique temporary folder for everything the app under test writes (LOCALAPPDATA, the
 * Electron profile, an empty Claude config folder, a temporary Claude settings file). Removed at the end of the run.
 */
const sandbox: SmokeSandbox = createSandbox();
/** Output of the app's main process (inside the sandbox, removed with it). */
const mainLogFile = path.join(sandbox.root, 'main.log');
/** The app under test, for the watchdog below. */
let runningApp: ElectronApplication | undefined;

/** What the app would touch without the sandbox, listed before the app starts and again after it is gone. */
const real = realLocations(process.env, safeRealSettingsPath());
const realBefore = snapshotRealLocations(real);

/** The `settings.json` the real app would write hooks to (only its path: the content is never read). */
function safeRealSettingsPath(): string | undefined {
  try {
    return resolveSettingsPath({ env: process.env });
  } catch {
    return undefined;
  }
}

/** The environment of the app under test: the test switches plus the sandbox. */
function appEnvironment(rendererUrl: string | undefined): Record<string, string> {
  const env: Record<string, string> = {
    ...electronEnv(rendererUrl),
    ...sandboxEnv(sandbox),
    // Where the preloaded logger writes the main process output, from its first byte (see readLog()).
    ESCRITORIO_SMOKE_MAIN_LOG: mainLogFile,
  };
  // Hidden by default (the user's machine may be in use); `--visible` shows the window for the evidence image.
  if (!isVisible) env[HIDE_WINDOW_VARIABLE] = '1';
  return env;
}

async function launch(
  rendererUrl: string | undefined,
): Promise<{ app: ElectronApplication; readLog: () => string[] }> {
  const app = await _electron.launch({
    executablePath: electronExecutable(),
    // `-r` preloads the logger into the main process before the app starts (Playwright strips NODE_OPTIONS).
    args: ['-r', LOGGER_SCRIPT, DESKTOP_DIR],
    cwd: DESKTOP_DIR,
    env: appEnvironment(rendererUrl),
    // Playwright adds --no-sandbox unless told otherwise: keep the real Chromium sandbox on.
    chromiumSandbox: true,
    timeout: 60_000,
  });
  runningApp = app;
  return { app, readLog };
}

/**
 * Every line the main process wrote to stdout/stderr, from its first byte (see scripts/smoke-main-logger.cjs). A
 * listener on `app.process().stdout` would miss the first lines: Playwright returns from `launch()` only when the app
 * is already running.
 */
function readLog(): string[] {
  try {
    return readFileSync(mainLogFile, 'utf8')
      .split('\n')
      .map((line) => line.trimEnd())
      .filter((line) => line !== '');
  } catch {
    return [];
  }
}

/** Closes the app and waits for it, at most `CLOSE_TIMEOUT_MS`; a hung shutdown is a failed check, never a hung smoke. */
async function closeApp(app: ElectronApplication): Promise<void> {
  const outcome = await Promise.race([
    app.close().then(
      () => 'closed' as const,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    ),
    delay(CLOSE_TIMEOUT_MS).then(() => 'timeout' as const),
  ]);
  check(
    `the app closed by itself within ${String(CLOSE_TIMEOUT_MS / 1000)} s (shutdown of the runtime)`,
    outcome === 'closed',
    outcome,
  );
  killApp();
}

/** Kills the main process of the app if it is still there (Playwright throws once the app was closed: nothing to do). */
function killApp(): void {
  try {
    runningApp?.process().kill();
  } catch {
    // already closed
  }
  runningApp = undefined;
}

/**
 * Screenshot of the (hidden) window. Playwright's `page.screenshot` waits for a visible frame and times out on a
 * window that is never shown; `webContents.capturePage()` renders the page offscreen and works while it is hidden.
 */
async function saveScreenshot(app: ElectronApplication, file: string): Promise<void> {
  const base64 = await app.evaluate(async ({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    if (window === undefined) throw new Error('no window to capture');
    const image = await window.webContents.capturePage();
    return image.toPNG().toString('base64');
  });
  await writeFile(file, Buffer.from(base64, 'base64'));
}

/** Build outputs the app needs at run time besides the main bundle (O2-IN-04.1, O2-IN-05.1). */
function bundleChecks(): void {
  const expected = [
    path.join('dist', 'main', 'control-server.mjs'),
    path.join('dist', 'main', 'ingest-worker.mjs'),
    path.join('dist', 'session-host', 'index.mjs'),
    path.join('dist', MIGRATIONS_DIST_DIRNAME, '0001_init', 'up.sql'),
    path.join('dist', MIGRATIONS_DIST_DIRNAME, '0001_init', 'down.sql'),
    path.join('dist', MIGRATIONS_DIST_DIRNAME, '0002_audit_append_only', 'up.sql'),
    path.join('dist', MIGRATIONS_DIST_DIRNAME, '0002_audit_append_only', 'down.sql'),
    path.join('dist', MIGRATIONS_DIST_DIRNAME, '0003_session_status_ms', 'up.sql'),
    path.join('dist', MIGRATIONS_DIST_DIRNAME, '0003_session_status_ms', 'down.sql'),
  ];
  const missing = expected.filter((file) => !existsSync(path.join(DESKTOP_DIR, file)));
  check(
    'worker bundles and migrations exist in dist (control-server, ingest-worker, session-host, migrations)',
    missing.length === 0,
    missing.length === 0 ? expected : { missing },
  );
}

/** The window must exist (the renderer is loaded in it); hidden by default, shown with `--visible`. */
async function windowChecks(app: ElectronApplication): Promise<void> {
  const windows = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) => ({
      visible: window.isVisible(),
      minimized: window.isMinimized(),
      focused: window.isFocused(),
    })),
  );
  if (isVisible) {
    check(
      'window shown (--visible: BrowserWindow.isVisible() === true)',
      windows.length > 0 && windows.every((window) => window.visible),
      windows,
    );
    return;
  }
  check(
    'no visible window (BrowserWindow.isVisible() === false for every window)',
    windows.length > 0 && windows.every((window) => !window.visible && !window.focused),
    windows,
  );
}

/** Names of the named pipes of this machine (`\\.\pipe\`). */
function listPipes(): string[] {
  try {
    return readdirSync('\\\\.\\pipe\\');
  } catch {
    return [];
  }
}

/** Calls a method of `window.escritorio` from the renderer and returns its `Result`. */
async function callIpc(page: Page, method: string, input?: unknown): Promise<IpcResult> {
  return page.evaluate(
    async ({ name, argument }) => {
      const fn = window.escritorio?.[name];
      if (typeof fn !== 'function')
        return { ok: false, error: { code: 'NO_SUCH_METHOD' } } as const;
      const result: unknown = await (argument === undefined ? fn() : fn(argument));
      return result as IpcResult;
    },
    { name: method, argument: input },
  );
}

/** Polls `getConnectionState()` until `done` accepts it. Returns every distinct value seen and the last state. */
async function waitForConnection(
  page: Page,
  done: (state: Record<string, unknown>) => boolean,
  timeoutMs = BOOT_TIMEOUT_MS,
): Promise<{ reached: boolean; trail: string[]; last: Record<string, unknown> | null }> {
  const trail: string[] = [];
  let last: Record<string, unknown> | null = null;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await callIpc(page, 'getConnectionState');
    if (result.ok) {
      last = result.data as Record<string, unknown>;
      const entry = `ingest=${String(last.ingest)} control=${String(last.controlServer)}`;
      if (trail.at(-1) !== entry) trail.push(entry);
      if (done(last)) return { reached: true, trail, last };
    }
    await delay(250);
  }
  return { reached: false, trail, last };
}

/**
 * The control channel left the `down (control_entry_missing)` state: the main logged `[control] server up` (once), no
 * `server down`, the utilityProcess `escritorio-control` is running, its named pipe exists and the renderer sees
 * `controlServer === 'up'` through the IPC.
 */
async function controlChecks(
  app: ElectronApplication,
  page: Page,
  readLog: () => readonly string[],
): Promise<void> {
  const pipe = controlPipeName(await getCurrentUserSid());
  const shortName = pipe.slice('\\\\.\\pipe\\'.length);
  let pipeUp = false;
  for (let i = 0; i < 100 && !pipeUp; i++) {
    pipeUp = listPipes().includes(shortName);
    if (!pipeUp) await delay(200);
  }
  const summary = summarizeMainLog(readLog());
  check(
    'main logged "[control] server up" exactly once and no "[control] server down"',
    summary.controlUpCount === 1 && summary.controlDown.length === 0,
    { controlLines: summary.control },
  );
  // The SID of the user is not printed (the output is saved as evidence).
  check(
    'control pipe exists (server is up and listening)',
    pipeUp,
    shortName.replace(/-S-\d-.*$/, '-<SID>'),
  );
  const utilities = await app.evaluate(({ app: electronApp }) =>
    electronApp
      .getAppMetrics()
      .filter((metric) => metric.type === 'Utility')
      .map((metric) => ({ name: metric.name ?? '', service: metric.serviceName ?? '' })),
  );
  check(
    'utilityProcess "escritorio-control" is running',
    utilities.some((utility) => utility.name === 'escritorio-control'),
    utilities,
  );
  const connection = await waitForConnection(page, (state) => state.controlServer === 'up');
  check(
    'getConnectionState().controlServer === "up" (seen by the renderer through the IPC)',
    connection.reached,
    { trail: connection.trail },
  );
  check(
    'control data created in the temporary LOCALAPPDATA (nothing written to the real one)',
    existsSync(path.join(sandbox.dataDir, 'control')),
    path.join('<temp>', 'localappdata', 'Escritorio', 'control'),
  );
}

/**
 * Check a: the preload ran in the sandbox and exposed exactly the contract, and nothing else. `window.escritorio` has
 * the keys of IPC_METHOD_NAMES, is frozen, has no generic channel (`ipcRenderer`, `send`, `invoke`...), and the
 * bundle of the preload requires only "electron".
 */
async function preloadApiChecks(page: Page): Promise<void> {
  const bundle = checkBundle(path.join(DESKTOP_DIR, 'dist'), policyFor('preload/index.cjs'));
  check('dist/preload/index.cjs requires only "electron"', bundle.ok, {
    loads: bundle.specifiers,
    problems: bundle.problems,
  });

  const expected = [...IPC_METHOD_NAMES].sort();
  const api = await page.evaluate(() => {
    const exposed = window.escritorio;
    const generic = [
      'ipcRenderer',
      'send',
      'sendSync',
      'invoke',
      'on',
      'once',
      'emit',
      'removeListener',
    ];
    return {
      shell: window.escritorioShell?.preload ?? null,
      exists: exposed !== undefined,
      frozen: exposed === undefined ? null : Object.isFrozen(exposed),
      keys: exposed === undefined ? [] : Object.keys(exposed).sort(),
      nonFunctions:
        exposed === undefined
          ? []
          : Object.entries(exposed)
              .filter(([, value]) => typeof value !== 'function')
              .map(([key]) => key),
      generic: exposed === undefined ? [] : generic.filter((name) => name in exposed),
    };
  });
  check(
    'window.escritorioShell.preload === "escritorio" (the preload ran sandboxed)',
    api.shell === 'escritorio',
    api.shell,
  );
  check('window.escritorio exists and is frozen', api.exists && api.frozen === true, {
    exists: api.exists,
    frozen: api.frozen,
  });
  const missing = expected.filter((key) => !api.keys.includes(key));
  const extra = api.keys.filter((key) => !expected.includes(key));
  check(
    `window.escritorio has exactly the ${String(expected.length)} keys of IPC_METHOD_NAMES, all functions`,
    missing.length === 0 && extra.length === 0 && api.nonFunctions.length === 0,
    { count: api.keys.length, missing, extra, nonFunctions: api.nonFunctions },
  );
  check(
    'window.escritorio exposes no generic channel (ipcRenderer, send, invoke, on...)',
    api.generic.length === 0,
    api.generic,
  );
}

/**
 * Check b: the ingestor is alive and works end to end. The main logged none of its failure codes, the connection
 * state reaches `live` (it may pass through `catching_up`), and ONE valid spool line written into the sandbox reaches
 * the renderer through `onEvents` and shows up in `listSessions`. The database is read after the app is closed.
 */
async function ingestChecks(
  page: Page,
  readLog: () => readonly string[],
): Promise<{ eventId: string; sessionId: string }> {
  const summary = summarizeMainLog(readLog());
  check(
    'main did not log an ingestor failure (ingest_worker_missing, ingest_start_failed, start_failed)',
    summary.ingestFailures.length === 0,
    {
      runtime: summary.runtime,
    },
  );
  check(
    'dist/main/ingest-worker.mjs exists (the ingestor runs in a worker_thread, not inline)',
    existsSync(path.join(DESKTOP_DIR, 'dist', 'main', 'ingest-worker.mjs')),
    'dist/main/ingest-worker.mjs',
  );

  const live = await waitForConnection(page, (state) => state.ingest === 'live');
  check('getConnectionState().ingest === "live" (may pass through catching_up)', live.reached, {
    trail: live.trail,
  });
  check(
    'escritorio.db created in the temporary LOCALAPPDATA',
    existsSync(path.join(sandbox.dataDir, 'escritorio.db')),
    path.join('<temp>', 'localappdata', 'Escritorio', 'escritorio.db'),
  );

  // End to end: subscribe in the renderer, then drop one spool line exactly as the native hook writes it.
  await page.evaluate(() => {
    window.__smokeEventIds = [];
    const api = window.escritorio as
      { onEvents?: (listener: (payload: unknown) => void) => unknown } | undefined;
    api?.onEvents?.((payload: unknown) => {
      const events = (payload as { events?: { event_id?: string }[] }).events ?? [];
      for (const event of events) {
        if (typeof event.event_id === 'string') window.__smokeEventIds?.push(event.event_id);
      }
    });
  });
  const eventId = uuidv7();
  const sessionId = randomUUID();
  const day = new Date().toISOString().slice(0, 10);
  const spoolDir = path.join(sandbox.dataDir, 'spool', day);
  mkdirSync(spoolDir, { recursive: true });
  const line = {
    schema_version: 1,
    event_id: eventId,
    spool_ts: new Date().toISOString(),
    source: 'hook',
    redact_version: '1.0.2+smoke',
    project_dir: sandbox.projectDir,
    payload: {
      session_id: sessionId,
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_use_id: 'toolu_00000001',
      tool_input: { command: 'echo smoke' },
    },
  };
  await writeFile(path.join(spoolDir, `${sessionId}.jsonl`), `${JSON.stringify(line)}\n`);

  const deadline = Date.now() + EVENT_TIMEOUT_MS;
  let arrived = false;
  const started = Date.now();
  while (Date.now() < deadline && !arrived) {
    arrived = await page.evaluate((id) => window.__smokeEventIds?.includes(id) === true, eventId);
    if (!arrived) await delay(100);
  }
  check('a spool line written to the sandbox reaches the renderer through onEvents', arrived, {
    eventId,
    ms: arrived ? Date.now() - started : null,
  });

  const sessions = await callIpc(page, 'listSessions', {});
  const listed =
    sessions.ok &&
    ((sessions.data as { items?: { sessionId?: string }[] }).items ?? []).some(
      (item) => item.sessionId === sessionId,
    );
  check('listSessions() returns the session of that event', listed, { sessionId });
  // The state view travels from the worker with the next heartbeat/state message: poll briefly.
  const stamped = await waitForConnection(page, (state) => state.lastEventAt !== null, 10_000);
  check('getConnectionState().lastEventAt is set after the event', stamped.reached, {
    trail: stamped.trail,
    pendingEvents: stamped.last?.pendingEvents ?? null,
  });
  return { eventId, sessionId };
}

/** The policy of a bundle by its entry file (scripts/lib/bundle-checks.ts). */
function policyFor(entry: string): (typeof BUNDLE_POLICIES)[number] {
  const policy = BUNDLE_POLICIES.find((candidate) => candidate.entry === entry);
  if (policy === undefined) throw new Error(`no bundle policy for ${entry}`);
  return policy;
}

/** Where `claude.exe` of the SDK is, resolved the way src/session-host/options.ts does (SDK first, then its platform package). */
function resolveClaudeExecutable(): string {
  const fromApp = createRequire(path.join(DESKTOP_DIR, 'package.json'));
  const sdkEntry = fromApp.resolve('@anthropic-ai/claude-agent-sdk');
  return createRequire(sdkEntry).resolve('@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe');
}

/**
 * Check d: the session host is available, WITHOUT a key and without creating a session (the Anthropic API is never
 * called). The host bundle, the SDK and its `claude.exe` exist; the main logged no host failure; the IPC layer is up and
 * answers a hosted-session lookup and the key status with domain answers, not `HOST_UNAVAILABLE`.
 */
async function hostChecks(
  app: ElectronApplication,
  page: Page,
  readLog: () => readonly string[],
): Promise<void> {
  const summary = summarizeMainLog(readLog());
  check(
    'main did not log "session_host_start_failed" nor any "[runtime] host_*" failure',
    summary.hostFailures.length === 0,
    { runtime: summary.runtime },
  );
  check(
    'dist/session-host/index.mjs exists',
    existsSync(path.join(DESKTOP_DIR, 'dist', 'session-host', 'index.mjs')),
    'dist/session-host/index.mjs',
  );
  let claude = '';
  let resolveError = '';
  try {
    claude = resolveClaudeExecutable();
  } catch (error) {
    resolveError = error instanceof Error ? error.message : String(error);
  }
  check(
    '@anthropic-ai/claude-agent-sdk resolves and its claude.exe exists',
    claude.endsWith('claude.exe') && existsSync(claude) && statSync(claude).size > 1_000_000,
    claude === ''
      ? resolveError
      : { file: path.basename(claude), megabytes: Math.round(statSync(claude).size / 1e6) },
  );

  // Calls with no side effect: a lookup of a session that does not exist and the key status (no key is stored).
  const unknown = await callIpc(page, 'getHostedSessionInfo', { sessionId: randomUUID() });
  check(
    'getHostedSessionInfo(<unknown id>) answers SESSION_NOT_FOUND, not HOST_UNAVAILABLE',
    !unknown.ok && unknown.error.code === 'SESSION_NOT_FOUND',
    unknown.ok ? 'ok' : unknown.error.code,
  );
  const key = await callIpc(page, 'getApiKeyStatus');
  check(
    'getApiKeyStatus() answers { configured: false } (no key in the sandbox; nothing was stored)',
    key.ok && (key.data as { configured?: unknown }).configured === false,
    key.ok ? key.data : key.error.code,
  );

  const hostProcesses = await app.evaluate(({ app: electronApp }) =>
    electronApp
      .getAppMetrics()
      .filter((metric) => metric.type === 'Utility')
      .map((metric) => metric.name ?? ''),
  );
  const hostRunning = hostProcesses.some((name) => name.includes('session-host'));
  log(
    `      note: ${hostRunning ? 'a session host utilityProcess is running' : 'no session host utilityProcess yet: the host is spawned when a hosted session is created (nothing is created in the smoke)'}`,
  );
}

/** Check e: every `[runtime]` and `[control]` line the main logged, and which of them are unexpected. */
function logChecks(readLog: () => readonly string[], when: string): void {
  const summary = summarizeMainLog(readLog());
  check(
    `no unexpected "[runtime] ..." line in the main log (${when})`,
    summary.unexpectedRuntime.length === 0,
    {
      runtimeLines: summary.runtime,
      controlLines: summary.control,
      expected: 'none in a clean isolated run',
    },
  );
}

/**
 * After the app is closed: the database it created has the migrations applied and holds the event of the spool
 * line. Opened read-only by a child process (plain JavaScript, windowsHide), so no native module loads in the smoke.
 */
function databaseChecks(eventId: string): void {
  const file = path.join(sandbox.dataDir, 'escritorio.db');
  if (!existsSync(file)) {
    check('database readable after the app closed', false, 'escritorio.db is missing');
    return;
  }
  const migrationsDir = path.join(DESKTOP_DIR, 'dist', MIGRATIONS_DIST_DIRNAME);
  const onDisk = readdirSync(migrationsDir)
    .filter((name) => /^\d{4}_/.test(name))
    .map((name) => Number.parseInt(name.slice(0, 4), 10))
    .sort((a, b) => a - b);
  try {
    const output = execFileSync(
      process.execPath,
      [path.join(DESKTOP_DIR, 'scripts', 'read-smoke-db.mjs'), file, eventId],
      { encoding: 'utf8', windowsHide: true, timeout: 30_000 },
    );
    const db = JSON.parse(output.trim()) as {
      migrations: { version: number; name: string }[];
      tables: number;
      hasEvent: boolean;
      events: number;
      sessions: number;
    };
    check(
      'schema_migrations holds every migration of dist/migrations (opened read-only, app closed)',
      db.migrations.map((migration) => migration.version).join(',') === onDisk.join(','),
      { applied: db.migrations, onDisk, tables: db.tables },
    );
    check(
      'the spool event is stored in the database (events, sessions)',
      db.hasEvent && db.sessions >= 1,
      {
        eventStored: db.hasEvent,
        events: db.events,
        sessions: db.sessions,
      },
    );
  } catch (error) {
    check(
      'database readable after the app closed',
      false,
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function basicChecks(page: Page, expectedUrlPrefix: string): Promise<void> {
  check('URL loaded', page.url().startsWith(expectedUrlPrefix), page.url());
  const info = await page.evaluate(() => ({
    title: document.title,
    h1: document.querySelector('h1')?.textContent ?? null,
    lang: document.documentElement.lang,
    require: typeof (globalThis as Record<string, unknown>).require,
    process: typeof (globalThis as Record<string, unknown>).process,
    module: typeof (globalThis as Record<string, unknown>).module,
  }));
  check(`document.title === "${APP_TITLE}"`, info.title === APP_TITLE, info.title);
  check('<h1> has text', (info.h1 ?? '').trim() !== '', info.h1);
  check('lang="pt-BR"', info.lang === 'pt-BR', info.lang);
  check(
    'no Node globals in the renderer (require/process/module)',
    info.require === 'undefined' && info.process === 'undefined' && info.module === 'undefined',
    { require: info.require, process: info.process, module: info.module },
  );
}

async function waitForHydration(page: Page): Promise<boolean> {
  try {
    await page.waitForFunction(
      () => {
        const h1 = document.querySelector('h1');
        return h1 !== null && Object.keys(h1).some((key) => key.startsWith('__reactFiber'));
      },
      null,
      // Poll by time, not by animation frame: the window is hidden and a hidden page may not produce frames.
      { timeout: 20_000, polling: 100 },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Splits CSP violations into blocked `eval` attempts and everything else. A blocked eval that the page caught is the CSP
 * doing its job (the deliberate `eval("1")` check below proves the block); today the only one is zod's JIT feature
 * probe `Function("")` in a try/catch (docs/techlead/pedidos/O2-IN-05.md §2 asks apps/web for `z.config({ jitless:
 * true })`). They are counted and printed, never dropped; any other violation still fails the check.
 */
function splitEvalProbes<T extends { directive: string; blocked: string }>(
  violations: readonly T[],
): { real: T[]; evalProbes: T[] } {
  const isEvalProbe = (violation: T): boolean =>
    violation.blocked === 'eval' && violation.directive.startsWith('script-src');
  return {
    real: violations.filter((violation) => !isEvalProbe(violation)),
    evalProbes: violations.filter(isEvalProbe),
  };
}

/**
 * Records CSP violations from the very first byte of the document (enforced and report-only apart), then
 * reloads to observe a full load.
 */
async function recordCspViolationsAndReload(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    window.__cspReports = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      const entry = {
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        sample: event.sample,
        // Where the browser says it happened (file:line:column), to find the code that tripped the policy.
        at: `${event.sourceFile}:${String(event.lineNumber)}:${String(event.columnNumber)}`,
      };
      if (event.disposition === 'report') window.__cspReports?.push(entry);
      else window.__cspViolations?.push(entry);
    });
  });
  await page.waitForLoadState('load');
  await page.reload({ waitUntil: 'load' });
}

async function productionSmoke(): Promise<void> {
  requireFile(
    path.join(DESKTOP_DIR, 'dist', 'main', 'index.mjs'),
    'Run "pnpm build" at the repository root.',
  );
  requireFile(
    path.join(REPO_ROOT, 'apps', 'web', 'out', 'index.html'),
    'Run "pnpm build" at the repository root.',
  );

  const { app } = await launch(undefined);
  // Set in the try block; the run only gets past the finally block when it was.
  let ingested: { eventId: string; sessionId: string };
  try {
    const page = await app.firstWindow();
    const consoleLines: string[] = [];
    page.on('console', (message) => consoleLines.push(`${message.type()}: ${message.text()}`));
    page.on('pageerror', (error) => consoleLines.push(`pageerror: ${error.message}`));
    await recordCspViolationsAndReload(page);

    await basicChecks(page, APP_URL_PREFIX);

    const hydrated = await waitForHydration(page);
    check(
      'React hydrated (fiber attached to <h1>)',
      hydrated,
      hydrated ? 'hydrated' : 'not hydrated in 20 s',
    );

    const preload = await page.evaluate(() => ({
      value: window.escritorioShell ?? null,
      frozen: window.escritorioShell === undefined ? null : Object.isFrozen(window.escritorioShell),
    }));
    check(
      'preload ran (sandboxed): window.escritorioShell is the frozen marker',
      preload.value?.preload === 'escritorio' && preload.frozen === true,
      preload,
    );
    await preloadApiChecks(page);

    const csp = await page.evaluate(async () => {
      const response = await fetch(location.href, { method: 'HEAD' });
      return response.headers.get('content-security-policy') ?? '';
    });
    const scriptSrc =
      csp.split(';').find((directive) => directive.trim().startsWith('script-src ')) ?? '';
    check(
      'CSP header: script-src without unsafe-eval/unsafe-inline, with sha256 hashes',
      csp !== '' &&
        !csp.includes("'unsafe-eval'") &&
        !scriptSrc.includes("'unsafe-inline'") &&
        scriptSrc.includes("'sha256-"),
      csp,
    );

    const reportOnly = await page.evaluate(async () => {
      const response = await fetch(location.href, { method: 'HEAD' });
      return response.headers.get('content-security-policy-report-only') ?? '';
    });
    const trustedTypesReports = consoleLines.filter((line) => /trusted ?type/i.test(line));
    check(
      'Trusted Types in report-only (header present; reports listed, not blocking)',
      reportOnly === "require-trusted-types-for 'script'",
      { header: reportOnly, reports: trustedTypesReports },
    );

    const { violationsAtLoad, reportsAtLoad } = await page.evaluate(() => ({
      violationsAtLoad: window.__cspViolations ?? [],
      reportsAtLoad: (window.__cspReports ?? []).map(
        (report) => `${report.directive}: ${report.sample}`,
      ),
    }));
    const cspConsoleErrors = consoleLines.filter(
      (line) => /content security policy/i.test(line) && !line.includes('[Report Only]'),
    );
    const loadViolations = splitEvalProbes(violationsAtLoad);
    check(
      'no CSP violation while loading the app (own scripts and styles allowed), apart from caught eval probes',
      loadViolations.real.length === 0 &&
        cspConsoleErrors.filter((line) => !/'unsafe-eval'|eval/i.test(line)).length === 0,
      {
        violations: loadViolations.real,
        evalProbesBlockedAndCaught: loadViolations.evalProbes.length,
        consoleErrors: cspConsoleErrors,
        trustedTypesReportOnly: reportsAtLoad,
      },
    );

    // Deliberate eval of a constant inside the renderer: the check passes only when the CSP blocks it.
    // It runs in a later task (setTimeout) because code evaluated through the DevTools protocol, which is how
    // Playwright's page.evaluate works, is exempt from the CSP eval check while the evaluation lasts.
    const violationsBeforeEval = violationsAtLoad.length;
    await page.evaluate(() => {
      setTimeout(() => {
        try {
          window.__evalResult = `executed: ${String(eval('1'))}`;
        } catch (error) {
          window.__evalResult =
            error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        }
      }, 0);
    });
    await page.waitForFunction(() => window.__evalResult !== undefined, null, {
      timeout: 5_000,
      polling: 100,
    });
    // Only violations recorded AFTER the deliberate eval count (the load may have blocked eval probes already).
    const evalOutcome = await page.evaluate(
      (from) => ({
        result: window.__evalResult ?? '',
        violation:
          (window.__cspViolations ?? [])
            .slice(from)
            .find(
              (violation) =>
                violation.blocked === 'eval' ||
                violation.directive.startsWith('require-trusted-types-for'),
            ) ?? null,
      }),
      violationsBeforeEval,
    );
    // With Trusted Types enforced (SR-120, csp.ts), eval of a string is refused by the Trusted Types check, which
    // comes before script-src: the violation may be `script-src` (eval) or `require-trusted-types-for`. Both are the block.
    check(
      'eval("1") blocked (EvalError + CSP violation: script-src eval or Trusted Types)',
      evalOutcome.result.startsWith('EvalError') && evalOutcome.violation !== null,
      evalOutcome,
    );

    // With Trusted Types enforced, assigning a string to script.textContent throws a TypeError before the script is
    // inserted. That TypeError is the expected block; the probe must not crash the smoke.
    const injected = await page.evaluate(async () => {
      const script = document.createElement('script');
      let error: string | null = null;
      try {
        script.textContent = 'window.__inlineScriptRan = true;';
        document.head.append(script);
      } catch (caught) {
        error = caught instanceof Error ? `${caught.name}: ${caught.message}` : String(caught);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
      return { ran: window.__inlineScriptRan === true, error };
    });
    check(
      'injected inline <script> blocked by Trusted Types (TypeError) and does not run',
      !injected.ran && injected.error !== null && /TypeError.*trusted/i.test(injected.error),
      injected,
    );

    const opened = await page.evaluate(() => window.open('https://example.com') === null);
    await delay(1_500);
    check(
      'window.open returns null and no new window appears',
      opened && app.windows().length === 1,
      {
        returnedNull: opened,
        windows: app.windows().length,
      },
    );

    await page.evaluate(() => {
      window.location.href = 'https://example.com/';
    });
    await delay(2_000);
    check(
      'navigation to https://example.com blocked',
      page.url().startsWith(APP_URL_PREFIX),
      page.url(),
    );

    const externalFetch = await page.evaluate(async () => {
      try {
        const response = await fetch('https://example.com/');
        return `status ${String(response.status)}`;
      } catch (error) {
        return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      }
    });
    check(
      'fetch to https://example.com blocked',
      externalFetch.startsWith('TypeError'),
      externalFetch,
    );

    const permissions = await page.evaluate(async () => ({
      notification: Notification.permission,
      geolocation: (await navigator.permissions.query({ name: 'geolocation' })).state,
    }));
    check(
      'permissions denied by default',
      permissions.notification === 'denied' && permissions.geolocation === 'denied',
      permissions,
    );

    await traversalChecks(app, page);

    const devTools = await app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      window?.webContents.openDevTools({ mode: 'detach' });
      return window?.webContents.isDevToolsOpened() ?? null;
    });
    check('DevTools cannot be opened in production', devTools === false, {
      isDevToolsOpened: devTools,
    });

    // The runtime of the real app (O2-BE-03c): bundles, window, control channel, ingestor and session host.
    bundleChecks();
    await windowChecks(app);
    await controlChecks(app, page, readLog);
    ingested = await ingestChecks(page, readLog);
    await hostChecks(app, page, readLog);

    // Taken after the ingestion, so the image shows the app with the event it just received.
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const screenshot = path.join(EVIDENCE_DIR, isVisible ? SCREENSHOT_VISIBLE : SCREENSHOT_HIDDEN);
    await delay(2_000);
    await saveScreenshot(app, screenshot);
    check('screenshot saved', existsSync(screenshot), path.relative(REPO_ROOT, screenshot));

    await notFoundPageCheck(page);

    const blocked = readLog().filter((line) => line.includes('[security] blocked'));
    check('main process logged the blocked attempts', blocked.length > 0, blocked);
    logChecks(readLog, 'while running');
  } finally {
    await closeApp(app);
  }

  // The app is gone (its shutdown ran): what it logged on the way out, and what it left in the database.
  await delay(500);
  logChecks(readLog, 'including the shutdown');
  databaseChecks(ingested.eventId);
}

/** Path traversal through the protocol, from the renderer (fetch) and from the main process (net.fetch). */
async function traversalChecks(app: ElectronApplication, page: Page): Promise<void> {
  const urls = [
    'app://escritorio/..%2f..%2fpackage.json',
    'app://escritorio/..%2f..%2f..%2f..%2fpackage.json',
    'app://escritorio/%2e%2e/%2e%2e/package.json',
    'app://escritorio/..%5c..%5cpackage.json',
    'app://escritorio/%5c..%5c..%5cdesktop%5cpackage.json',
    'app://escritorio/_next/..%2f..%2f..%2fpackage.json',
    'app://escritorio/C:%5CWindows%5Cwin.ini',
    'app://escritorio/C:/Windows/win.ini',
    'app://escritorio/%2fWindows%2fwin.ini',
    'app://escritorio/..%252f..%252fpackage.json',
    'app://escritorio/CON',
    'app://other-host/index.html',
  ];
  // Markers of the files a traversal would reach (package.json of the repo/apps, win.ini).
  const leaked = (body: string) =>
    /"name"\s*:|"private"\s*:|\[fonts\]|for 16-bit app support/i.test(body);

  const fromRenderer = await page.evaluate(async (list) => {
    const out: { url: string; result: string; body: string }[] = [];
    for (const url of list) {
      try {
        const response = await fetch(url);
        out.push({
          url,
          result: `status ${String(response.status)}`,
          body: (await response.text()).slice(0, 400),
        });
      } catch (error) {
        out.push({ url, result: error instanceof Error ? error.name : 'error', body: '' });
      }
    }
    return out;
  }, urls);

  const fromMain = await app.evaluate(async ({ net }, list) => {
    const out: { url: string; status: number; body: string }[] = [];
    for (const url of list) {
      try {
        const response = await net.fetch(url);
        out.push({ url, status: response.status, body: (await response.text()).slice(0, 400) });
      } catch {
        // The request policy of the session (SEC-025) cancels a foreign host before the handler: status 0, no body.
        out.push({ url, status: 0, body: '' });
      }
    }
    return out;
  }, urls);

  const rendererLeaks = fromRenderer.filter((entry) => leaked(entry.body));
  const mainLeaks = fromMain.filter((entry) => entry.status === 200 || leaked(entry.body));
  check(
    `path traversal via app:// does not leak files (${String(urls.length)} URLs, renderer fetch)`,
    rendererLeaks.length === 0,
    fromRenderer.map((entry) => `${entry.url} => ${entry.result}`),
  );
  check(
    `path traversal via app:// does not leak files (${String(urls.length)} URLs, main net.fetch)`,
    mainLeaks.length === 0,
    fromMain.map((entry) => `${entry.url} => ${String(entry.status)}`),
  );
}

/** The export's 404 page (it has inline <style> and style="" attributes) renders without CSP violations. */
async function notFoundPageCheck(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.location.href = 'app://escritorio/nao-existe/';
  });
  await page.waitForURL('app://escritorio/nao-existe/', { timeout: 10_000 });
  await page.waitForLoadState('load');
  await delay(500);
  const notFound = await page.evaluate(() => ({
    h1: document.querySelector('h1')?.textContent ?? null,
    violations: window.__cspViolations ?? [],
    h1Display: (() => {
      const h1 = document.querySelector('h1');
      return h1 === null ? null : getComputedStyle(h1).display;
    })(),
  }));
  const split = splitEvalProbes(notFound.violations);
  check(
    '404 page rendered with its inline styles allowed by hash (no CSP violation, apart from caught eval probes)',
    (notFound.h1 ?? '').trim() !== '' && split.real.length === 0 && notFound.h1Display !== null,
    {
      h1: notFound.h1,
      h1Display: notFound.h1Display,
      violations: split.real,
      evalProbesBlockedAndCaught: split.evalProbes.length,
    },
  );
}

async function developmentSmoke(): Promise<void> {
  requireFile(
    path.join(DESKTOP_DIR, 'dist', 'main', 'index.mjs'),
    'Run "pnpm --filter @escritorio/desktop build".',
  );
  // SEC-058: the smoke starts its own `next dev` and opens the window only after the port owner check (the same
  // `assertPortOwner` of dev.ts, with this process as the trusted ancestor). A server it did not start fails the run.
  let nextDev: OwnedNextDev;
  try {
    nextDev = await startOwnedNextDev(DEV_URL);
  } catch (error) {
    check(
      'next dev started by the smoke and owner of the port verified (SEC-058)',
      false,
      error instanceof Error ? error.message : String(error),
    );
    return;
  }
  check('next dev started by the smoke and owner of the port verified (SEC-058)', true, {
    listenerPids: nextDev.verifiedPids.length,
  });

  const { app } = await launch(DEV_URL).catch(async (error: unknown) => {
    await nextDev.stop();
    throw error;
  });
  try {
    const page = await app.firstWindow();
    await recordCspViolationsAndReload(page);
    await basicChecks(page, DEV_URL);
    const hydrated = await waitForHydration(page);
    check(
      'React hydrated (fiber attached to <h1>)',
      hydrated,
      hydrated ? 'hydrated' : 'not hydrated in 20 s',
    );
    await delay(1_000);
    const { violations, reports } = await page.evaluate(() => ({
      violations: window.__cspViolations ?? [],
      reports: (window.__cspReports ?? []).map((report) => `${report.directive}: ${report.sample}`),
    }));
    check(
      'no enforced CSP violation in dev (HMR, React Refresh, dev styles); Trusted Types reports listed',
      violations.length === 0,
      { violations, trustedTypesReportOnly: reports },
    );
    const csp = await page.evaluate(async () => {
      const response = await fetch(location.href, { method: 'HEAD' });
      return response.headers.get('content-security-policy') ?? '';
    });
    check(
      'dev CSP applied to next dev responses',
      csp.includes("connect-src 'self' ws://127.0.0.1:3417"),
      csp,
    );

    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const screenshot = path.join(EVIDENCE_DIR, 'O0-IN-01-desktop-dev.png');
    await saveScreenshot(app, screenshot);
    check('screenshot saved', existsSync(screenshot), path.relative(REPO_ROOT, screenshot));

    await windowChecks(app);
  } finally {
    await closeApp(app);
    await nextDev.stop();
  }
}

/** `--dry-run`: what a run would do, without starting anything. */
function dryRun(): void {
  const env = appEnvironment(isDev ? DEV_URL : undefined);
  const names = [...Object.keys(sandboxEnv(sandbox)), ...(isVisible ? [] : [HIDE_WINDOW_VARIABLE])];
  log(
    `Smoke plan (dry run, nothing is started): ${isDev ? 'development' : 'production'} mode, window ${isVisible ? 'SHOWN (--visible)' : 'hidden'}`,
  );
  log(
    `  isolation: one temporary folder (${path.relative(path.dirname(sandbox.root), sandbox.root)}) for: ${names.join(', ')}`,
  );
  const inside = Object.entries(sandboxEnv(sandbox)).every(
    ([, value]) => !path.relative(sandbox.root, value).startsWith('..'),
  );
  check(
    'every path handed to the app is inside the temporary folder',
    inside,
    Object.keys(sandboxEnv(sandbox)),
  );
  check(
    `${HIDE_WINDOW_VARIABLE} is ${isVisible ? 'absent (--visible)' : 'set to 1'} in the app environment`,
    isVisible ? env[HIDE_WINDOW_VARIABLE] === undefined : env[HIDE_WINDOW_VARIABLE] === '1',
    env[HIDE_WINDOW_VARIABLE] ?? null,
  );
  check(
    `${USER_DATA_DIR_VARIABLE} points inside the temporary folder`,
    env[USER_DATA_DIR_VARIABLE]?.startsWith(sandbox.root) === true,
    '<temp>/userData',
  );
  log(`  screenshot: docs/infra/evidencias/${isVisible ? SCREENSHOT_VISIBLE : SCREENSHOT_HIDDEN}`);
  log(
    `  real places watched (names, sizes, mtimes; never content): ${String(real.appDataDirs.length)} folder(s) of %APPDATA%\\Escritorio*, %LOCALAPPDATA%\\Escritorio, the Claude Code settings.json (${String(realBefore.size)} entries)`,
  );
}

/** A run that stalls (a hung shutdown, a page that never answers) is killed and failed, it never hangs the caller. */
const watchdog = setTimeout(() => {
  check(
    `the smoke finished within ${String(RUN_TIMEOUT_MS / 1000)} s`,
    false,
    'watchdog: killing the app',
  );
  killApp();
  void removeSandbox(sandbox).finally(() => {
    log('\nPROD smoke: aborted by the watchdog.');
    process.exit(1);
  });
}, RUN_TIMEOUT_MS);

try {
  if (isDryRun) dryRun();
  else await (isDev ? developmentSmoke() : productionSmoke());
} catch (error) {
  check('smoke run completed', false, error instanceof Error ? error.message : String(error));
} finally {
  // The app is closed by now; its utility processes may still hold the folder for a moment.
  const removed = await removeSandbox(sandbox);
  clearTimeout(watchdog);
  if (!isDryRun) check('temporary folder of the run removed', removed, '<temp>');
  else if (!removed) log('note: could not remove the temporary folder');
}

if (!isDryRun) {
  // The real places must be exactly as they were: nothing added, removed or modified.
  const diff = diffSnapshots(realBefore, snapshotRealLocations(real));
  check(
    'real %APPDATA%\\Escritorio*, %LOCALAPPDATA%\\Escritorio, %USERPROFILE%\\.abajur and the Claude Code settings.json are untouched (before/after)',
    isUntouched(diff),
    {
      entriesCompared: realBefore.size,
      added: diff.added.length,
      removed: diff.removed.length,
      changed: diff.changed.length,
      ...(isUntouched(diff)
        ? {}
        : { sample: [...diff.added, ...diff.removed, ...diff.changed].slice(0, 5) }),
    },
  );
}
const failed = results.filter((result) => !result.ok);
log(
  `
${isDryRun ? 'DRY RUN' : isDev ? 'DEV' : 'PROD'}${isVisible ? ' (visible)' : ''} smoke: ${String(results.length - failed.length)}/${String(results.length)} checks passed.`,
);
// Exit explicitly: an Electron child process that outlived a broken app keeps inherited pipes open, and Node would wait
// for it for as long as it lives (it did, for minutes, when the shutdown of an app without its ingest worker hung).
killApp();
process.stdout.write('', () => {
  process.exit(failed.length === 0 ? 0 : 1);
});
