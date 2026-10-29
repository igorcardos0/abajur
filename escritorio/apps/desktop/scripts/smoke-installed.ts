// Smoke of the INSTALLED Windows app (task O4-IN-02, items 6 and 7). Per flavour: install the real installer silently
// into a temporary folder, check files, hooks, fuses and registry, (test flavour) open the app with an isolated profile
// and prove the control channel, the ingestor and one event reaching the database, install our hooks into a TEMPORARY
// settings.json, uninstall (hooks removed, data kept; test flavour: data deleted on request and the isolation guard),
// and prove that nothing was left behind and nothing real was touched.
//
// Safety rules (after the 2026-10-28 incident; what NSIS touches is in scripts/lib/install-footprint.ts):
//   1. No shortcut, ever: install with `--no-desktop-shortcut --escritorio-no-shortcuts` (build/installer.nsh) and
//      uninstall with `--keep-shortcuts`. An Abajur*.lnk pointing into the smoke's folder is removed at once (and again
//      in the finally) and is a FAIL.
//   2. Only our processes are killed: by executable PATH inside the smoke's folder, never by image name.
//   3. Never over a real install: a flavour whose appId has HKCU keys or an Add/Remove entry, or whose exe name runs
//      anywhere, is refused before anything is installed (installing it would run the REAL uninstaller).
//   4. Installer, uninstaller and the test app run on a hidden Win32 desktop (scripts/lib/hidden-desktop.ts): the
//      release exe the uninstaller starts for `--escritorio-uninstall-hooks`, and any dialog, never reach the screen.
//   5. Isolated environment for every process: USERPROFILE (USO-01: `.abajur`), LOCALAPPDATA, APPDATA, CLAUDE_CONFIG_DIR, ESCRITORIO_CLAUDE_SETTINGS_PATH,
//      ESCRITORIO_USER_DATA_DIR and ESCRITORIO_TEST_UNINSTALL_DATA_ROOT inside the smoke's folder. The real
//      ~/.claude/settings.json is only stat-ed (size, mtime), never read nor written.
//   6. The uninstaller runs in place (`_?=<dir>`): it returns its real exit code and has finished when it returns.
//   7. try/finally: uninstall if still installed, kill what is ours, remove our shortcuts, registry keys and side
//      folders, remove the temporary folder; then prove that the real places are exactly as before.
//   8. Runs only under the Electron lock (one Electron run per user, _regras-paralelo.md §4.2).
//
//   pnpm electron:lock run --owner o4-in-02 -- node apps/desktop/scripts/smoke-installed.ts
//        [--flavor release|test|both] [--release-root <dir>] [--evidence <file>]
//   --release-root  folder with <flavor>/<installer>.exe and <flavor>/build-info.json (default apps/desktop/release)
//   --evidence      evidence file (default docs/infra/evidencias/O4-IN-02-smoke-installed.txt)
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { install as installHooks, listBackups } from '@escritorio/hooks';

import { FLAVORS, type InstallerFlavor } from '../electron-builder.config.ts';
import { browserClose, cdpEvaluate, waitDevToolsPort, waitPageTarget } from './lib/cdp.ts';
import { uuidv7 } from './lib/contracts-runtime.mjs';
import { checkExecutableFuses, formatFuseCheck } from './lib/fuse-check.ts';
import {
  cleanupHelper,
  runOnHiddenDesktop,
  runOnHiddenDesktopAsync,
  windowsOf,
  type HiddenRunResult,
} from './lib/hidden-desktop.ts';
import {
  abajurShortcuts,
  appGuid,
  foreignFootprint,
  isEmptyFootprint,
  isInside,
  isOnlyChromiumLeftovers,
  isOnlyInstallerCopy,
  isSameDir,
  killProcessesUnder,
  processesUnder,
  registryOf,
  removeRegistryInto,
  removeShortcutsInto,
  removeSideFolder,
  shellFolders,
  uninstallEntriesOf,
  uninstallExe,
  type ShortcutInfo,
} from './lib/install-footprint.ts';
import { sha256File } from './lib/package-app.ts';
import {
  diffSnapshots,
  isUntouched,
  realLocations,
  snapshotRealLocations,
  type SnapshotDiff,
} from './lib/smoke-sandbox.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const REPO_ROOT = path.resolve(DESKTOP_DIR, '..', '..');
const HOOK_FILES = ['escritorio-hook.exe', 'escritorio-hook-ctl.exe', 'manifest.json'];
/** The lock of scripts/electron-lock.mjs (same formula). */
const ELECTRON_LOCK_DIR = path.join(
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : os.tmpdir(),
  'escritorio-electron.lock',
);

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    flavor: { type: 'string', default: 'both' },
    'release-root': { type: 'string' },
    evidence: { type: 'string' },
  },
  strict: true,
});
if (!['release', 'test', 'both'].includes(values.flavor)) {
  console.error(
    'usage: smoke-installed.ts [--flavor release|test|both] [--release-root <dir>] [--evidence <file>]',
  );
  process.exit(2);
}
const RELEASE_ROOT = path.resolve(values['release-root'] ?? path.join(DESKTOP_DIR, 'release'));
const EVIDENCE = path.resolve(
  values.evidence ??
    path.join(REPO_ROOT, 'docs', 'infra', 'evidencias', 'O4-IN-02-smoke-installed.txt'),
);
const want: InstallerFlavor[] =
  values.flavor === 'both' ? ['release', 'test'] : [values.flavor as InstallerFlavor];
const VERSION = (
  JSON.parse(readFileSync(path.join(DESKTOP_DIR, 'package.json'), 'utf8')) as { version: string }
).version;

const lines: string[] = [];
const checks: { name: string; ok: boolean }[] = [];
function say(line: string): void {
  lines.push(line);
  process.stdout.write(`${line}\n`);
}
function check(name: string, ok: boolean, detail = ''): boolean {
  checks.push({ name, ok });
  say(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  (${detail})`}`);
  return ok;
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface Flavor {
  readonly name: InstallerFlavor;
  readonly productName: string;
  readonly exeName: string;
  readonly installer: string;
  readonly buildInfo: string;
  readonly uninstallerName: string;
  readonly appId: string;
  readonly guid: string;
  /** `%LOCALAPPDATA%\<sanitized package name, lower case>-updater` (app-builder-lib appInfo.updaterCacheDirName). */
  readonly updaterDirName: string;
}
function flavorOf(name: InstallerFlavor): Flavor {
  const identity = FLAVORS[name];
  const dir = path.join(RELEASE_ROOT, name);
  return {
    name,
    productName: identity.productName,
    exeName: `${identity.productName}.exe`,
    installer: path.join(
      dir,
      identity.artifactName.replace('${version}', VERSION).replace('${ext}', 'exe'),
    ),
    buildInfo: path.join(dir, 'build-info.json'),
    uninstallerName: `Uninstall ${identity.productName}.exe`,
    appId: identity.appId,
    guid: appGuid(identity.appId),
    updaterDirName: `${identity.packageName.toLowerCase()}-updater`,
  };
}

// ---- the real places, BEFORE anything (with the real environment; children get an isolated one) -------------------
function claudeSettingsFiles(): string[] {
  const files = new Set<string>();
  const profile = process.env.USERPROFILE;
  if (profile !== undefined && profile !== '') {
    files.add(path.join(profile, '.claude', 'settings.json'));
    files.add(path.join(profile, '.claude', 'settings.local.json'));
  }
  const dir = process.env.CLAUDE_CONFIG_DIR;
  if (dir !== undefined && dir !== '') {
    files.add(path.join(dir, 'settings.json'));
    files.add(path.join(dir, 'settings.local.json'));
  }
  return [...files];
}
/** `path -> "file <size> <mtimeMs>" | "absent"`; stat only, the content is never read. */
function statSnapshot(files: readonly string[]): Map<string, string> {
  const snapshot = new Map<string, string>();
  for (const file of files) {
    try {
      const s = lstatSync(file);
      snapshot.set(
        file,
        `${s.isDirectory() ? 'dir' : 'file'} ${String(s.size)} ${String(s.mtimeMs)}`,
      );
    } catch {
      snapshot.set(file, 'absent');
    }
  }
  return snapshot;
}
function shortcutKey(s: ShortcutInfo): string {
  return `${s.file.toLowerCase()} -> ${s.target.toLowerCase()}`;
}
function describeDiff(diff: SnapshotDiff): string {
  const all = [
    ...diff.added.map((f) => `+${f}`),
    ...diff.removed.map((f) => `-${f}`),
    ...diff.changed.map((f) => `~${f}`),
  ];
  const head = `+${String(diff.added.length)} -${String(diff.removed.length)} ~${String(diff.changed.length)}`;
  return all.length === 0
    ? head
    : `${head}: ${all.slice(0, 12).join(', ')}${all.length > 12 ? ', ...' : ''}`;
}

const folders = shellFolders();
const realClaude = claudeSettingsFiles();
const real = realLocations(process.env, realClaude[0]);
const realBefore = snapshotRealLocations(real);
const claudeBefore = statSnapshot(realClaude);
const shortcutsBefore = abajurShortcuts(folders);
const sideBefore = new Map<InstallerFlavor, { updater: boolean; profile: boolean }>();
for (const name of want) {
  const f = flavorOf(name);
  sideBefore.set(name, {
    updater: existsSync(path.join(folders.localAppData, f.updaterDirName)),
    profile: existsSync(path.join(folders.appData, f.productName)),
  });
}

/** Full isolated environment for an installer, uninstaller or app process. */
function isolatedEnv(tmp: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    const key = k.toUpperCase();
    if (v === undefined || key.startsWith('ESCRITORIO_')) continue;
    if (key === 'ELECTRON_RUN_AS_NODE' || key === 'NODE_OPTIONS') continue;
    // USO-01: the profile is replaced below (the app writes `%USERPROFILE%\.abajur`), whatever the case of the name.
    if (key === 'USERPROFILE') continue;
    env[k] = v;
  }
  // USO-01: `<tmp>\home` (created by the caller), so the app's `.abajur` (spool, control key) lands in the sandbox.
  env.USERPROFILE = path.join(tmp, 'home');
  env.LOCALAPPDATA = path.join(tmp, 'local');
  env.APPDATA = path.join(tmp, 'roaming');
  env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
  env.ESCRITORIO_CLAUDE_SETTINGS_PATH = path.join(tmp, 'claude', 'settings.json');
  return { ...env, ...extra };
}
function req(env: Record<string, string>, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') throw new Error(`env ${name} is not set`);
  return value;
}

// ---- installer and uninstaller, on the hidden desktop ----------------------------------------------------------------
function runInstaller(
  flavor: Flavor,
  instDir: string,
  env: Record<string, string>,
): HiddenRunResult {
  // `/D=` must be the last argument and unquoted (the temporary path has no spaces).
  return runOnHiddenDesktop({
    exe: flavor.installer,
    args: ['/S', '--no-desktop-shortcut', '--escritorio-no-shortcuts', `/D=${instDir}`],
    cwd: path.dirname(flavor.installer),
    env,
    timeoutMs: 300_000,
  });
}
/** The uninstaller IN PLACE (`_?=`, last argument, unquoted): no copy to %TEMP%, so it returns its real exit code. */
function runUninstaller(
  flavor: Flavor,
  instDir: string,
  env: Record<string, string>,
  extraArgs: readonly string[] = [],
): HiddenRunResult | undefined {
  const unExe = path.join(instDir, flavor.uninstallerName);
  if (!existsSync(unExe)) return undefined;
  return runOnHiddenDesktop({
    exe: unExe,
    args: ['/S', '--keep-shortcuts', ...extraArgs, `_?=${instDir}`],
    cwd: path.dirname(instDir),
    env,
    timeoutMs: 180_000,
  });
}
function runText(r: HiddenRunResult | undefined): string {
  if (r === undefined) return 'uninstaller not found';
  const parts = [`exit ${String(r.exitCode)}`];
  if (r.timedOut) parts.push('TIMED OUT');
  if (!r.launched) parts.push(`not launched: ${String(r.error)}`);
  if (r.violations.length > 0)
    parts.push(`${String(r.violations.length)} visible window(s) on the user's desktop`);
  return parts.join(', ');
}
/** After an in-place uninstall only the uninstaller itself may remain in the folder; then the folder is removed. */
function leftoversAndRemove(flavor: Flavor, instDir: string): string[] {
  let entries: string[] = [];
  try {
    entries = readdirSync(instDir).filter(
      (e) => e.toLowerCase() !== flavor.uninstallerName.toLowerCase(),
    );
  } catch {
    entries = [];
  }
  rmSync(instDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  return entries;
}

function installedRegistryOk(flavor: Flavor, instDir: string): { ok: boolean; detail: string } {
  const r = registryOf(flavor.guid);
  const ok =
    r.installKey &&
    isSameDir(r.installLocation, instDir) &&
    r.uninstallKey &&
    r.displayName === flavor.productName &&
    isInside(uninstallExe(r.uninstallString), instDir);
  return {
    ok,
    detail: `guid ${flavor.guid}; Software key ${String(r.installKey)}, InstallLocation = install folder ${String(isSameDir(r.installLocation, instDir))}; Uninstall key ${String(r.uninstallKey)} "${r.displayName}"`,
  };
}
function registryGone(flavor: Flavor): { ok: boolean; detail: string } {
  const r = registryOf(flavor.guid);
  return {
    ok: !r.installKey && !r.uninstallKey,
    detail: `Software\\${flavor.guid} ${String(r.installKey)}, Uninstall\\${flavor.guid} ${String(r.uninstallKey)}`,
  };
}
/** Shortcuts pointing into `tmp` are removed at once; returns what was found. */
function shortcutsInto(tmp: string): ShortcutInfo[] {
  const ours = abajurShortcuts(folders).filter((s) => isInside(s.target, tmp));
  if (ours.length > 0) removeShortcutsInto(folders, tmp);
  return ours;
}

// ---- seeds -----------------------------------------------------------------------------------------------------------
/** Writes a foreign (third-party) hook plus fake data; returns the paths. */
function seedSettingsAndData(tmp: string): { settingsPath: string; dataDir: string } {
  const claudeDir = path.join(tmp, 'claude');
  mkdirSync(claudeDir, { recursive: true });
  const settingsPath = path.join(claudeDir, 'settings.json');
  const foreign = {
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash',
          hooks: [{ type: 'command', command: 'C:\\outro\\hook-de-terceiros.exe' }],
        },
      ],
    },
  };
  writeFileSync(settingsPath, `${JSON.stringify(foreign, null, 2)}\n`, 'utf8');
  const dataDir = path.join(tmp, 'local', 'Escritorio');
  const roamingDir = path.join(tmp, 'roaming', 'Escritorio');
  mkdirSync(path.join(dataDir, 'spool'), { recursive: true });
  mkdirSync(roamingDir, { recursive: true });
  for (const f of ['escritorio.db', 'escritorio.db-wal', 'escritorio.db.bak-v1-20261028'])
    writeFileSync(path.join(dataDir, f), 'fake', 'utf8');
  writeFileSync(path.join(dataDir, 'spool', 'x.jsonl'), '{"fake":1}\n', 'utf8');
  writeFileSync(path.join(roamingDir, 'Preferences'), '{}', 'utf8');
  return { settingsPath, dataDir };
}

function findFile(dir: string, endsWith: string): boolean {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (findFile(full, endsWith)) return true;
    } else if (entry.name.endsWith(endsWith)) return true;
  }
  return false;
}

async function checkInstalledFiles(flavor: Flavor, instDir: string): Promise<void> {
  const resources = path.join(instDir, 'resources');
  const must = [
    flavor.exeName,
    flavor.uninstallerName,
    path.join('resources', 'app.asar'),
    path.join('resources', 'app.asar.unpacked'),
    path.join('resources', 'hooks'),
    path.join('resources', 'THIRD-PARTY-NOTICES.txt'),
  ];
  const missing = must.filter((f) => !existsSync(path.join(instDir, f)));
  check(
    `${flavor.name}: installed files present (exe, uninstaller, app.asar, unpacked, hooks, notices)`,
    missing.length === 0,
    missing.join(', '),
  );
  check(
    `${flavor.name}: no resources\\renderer (the renderer is inside the asar)`,
    !existsSync(path.join(resources, 'renderer')),
  );
  const hooksDir = path.join(resources, 'hooks');
  const hookMissing = HOOK_FILES.filter((f) => !existsSync(path.join(hooksDir, f)));
  check(
    `${flavor.name}: resources\\hooks has the 3 files`,
    hookMissing.length === 0,
    hookMissing.join(', '),
  );
  const unpacked = path.join(resources, 'app.asar.unpacked', 'node_modules');
  const claudeExe = existsSync(unpacked) ? findFile(unpacked, 'claude.exe') : false;
  const nodeAddon = existsSync(unpacked) ? findFile(unpacked, '.node') : false;
  check(`${flavor.name}: app.asar.unpacked has claude.exe and a .node`, claudeExe && nodeAddon);

  try {
    const out = execFileSync(path.join(hooksDir, 'escritorio-hook.exe'), ['version'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15_000,
    });
    const parsed = JSON.parse(out) as {
      rules_source?: string;
      redact_version?: string;
      REDACT_VERSION?: string;
    };
    const { REDACT_VERSION } = (await import('./lib/core-runtime.mjs')) as {
      REDACT_VERSION: string;
    };
    const version = parsed.redact_version ?? parsed.REDACT_VERSION;
    check(
      `${flavor.name}: hook REDACT_VERSION == core and rules_source core`,
      version === REDACT_VERSION && parsed.rules_source === 'core',
      `hook ${String(version)} core ${REDACT_VERSION} source ${String(parsed.rules_source)}`,
    );
  } catch (error) {
    check(`${flavor.name}: hook version runs`, false, errorText(error));
  }

  const fuse = await checkExecutableFuses(path.join(instDir, flavor.exeName), flavor.name);
  for (const l of formatFuseCheck(fuse)) say(`      ${flavor.name} fuse: ${l}`);
  check(`${flavor.name}: fuses of the installed exe match fusesFor("${flavor.name}")`, fuse.ok);
}

/** Polls until no process runs from inside `dir` (or the timeout). */
async function waitNoProcessUnder(dir: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (processesUnder(dir).length === 0) return true;
    if (Date.now() >= deadline) return false;
    await sleep(700);
  }
}
async function waitFor<T>(get: () => T | undefined, timeoutMs: number): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs;
  while (get() === undefined && Date.now() < deadline) await sleep(200);
  return get();
}

// ---- test flavour: open the installed app (hidden desktop, isolated profile) -----------------------------------------
let pendingEvent: { eventId: string; dbFile: string } | undefined;

async function openInstalledTest(
  flavor: Flavor,
  instDir: string,
  env: Record<string, string>,
): Promise<void> {
  const exe = path.join(instDir, flavor.exeName);
  const userData = req(env, 'ESCRITORIO_USER_DATA_DIR');
  const coldStarts: number[] = [];
  for (let run = 1; run <= 3; run++) {
    // A DevToolsActivePort left by the previous run would point at a dead port.
    rmSync(path.join(userData, 'DevToolsActivePort'), { force: true });
    const t0 = Date.now();
    const launched = runOnHiddenDesktopAsync({
      exe,
      args: ['--remote-debugging-port=0'],
      cwd: instDir,
      env,
      timeoutMs: 120_000,
    });
    const box: { result?: HiddenRunResult } = {};
    void launched.done.then((r) => {
      box.result = r;
    });
    try {
      const port = await waitDevToolsPort(
        launched.readOutput,
        userData,
        () => box.result !== undefined,
        30_000,
      );
      const page =
        port === undefined
          ? undefined
          : await waitPageTarget(port, 'app://escritorio/', 'Abajur', 20_000);
      const wsUrl = page?.title === 'Abajur' ? page.webSocketDebuggerUrl : undefined;
      if (port === undefined || wsUrl === undefined) {
        check(
          `test: installed app opened (run ${String(run)})`,
          false,
          `port ${String(port)}; ${launched.readOutput().slice(-300)}`,
        );
      } else {
        coldStarts.push(Date.now() - t0);
        if (run === 1) await fullTestChecks(flavor, wsUrl, launched.readOutput, env);
        await browserClose(port).catch(() => undefined);
        const done = await waitFor(() => box.result, 20_000);
        check(
          `test: app closed by itself (run ${String(run)})`,
          done !== undefined && !done.timedOut && done.exitCode === 0,
          done === undefined ? 'still running after 20 s' : runText(done),
        );
      }
    } finally {
      if (box.result === undefined) {
        const killed = killProcessesUnder(instDir);
        if (killed.length > 0) {
          say(
            `      killed ${String(killed.length)} process(es) of the smoke's install (run ${String(run)})`,
          );
        }
        box.result = await launched.done;
      }
    }
    check(
      `test: no window of the app on the user's desktop (run ${String(run)})`,
      box.result.violations.length === 0,
      `${String(box.result.violations.length)} visible`,
    );
    if (run === 1) {
      const ups = (`${box.result.stdout}${box.result.stderr}`.match(/\[control\] server up/g) ?? [])
        .length;
      check(
        'test: "[control] server up" exactly once in the whole run',
        ups === 1,
        `count ${String(ups)}`,
      );
    }
    // Its utility/GPU/renderer children release the single-instance lock and the control pipe.
    if (!(await waitNoProcessUnder(instDir, 20_000))) {
      check(
        `test: every process of the app ended (run ${String(run)})`,
        false,
        'still running after 20 s',
      );
      killProcessesUnder(instDir);
    }
    await sleep(1000);
  }
  const avg =
    coldStarts.length > 0
      ? Math.round(coldStarts.reduce((a, b) => a + b, 0) / coldStarts.length)
      : 0;
  say(
    `      cold start (launch -> page "Abajur" from the asar): ${coldStarts.map(String).join(', ')} ms (avg ${String(avg)}; PLANO target 3000 ms)`,
  );
  check('test: cold start measured 3x', coldStarts.length === 3, `avg ${String(avg)} ms`);
}

async function fullTestChecks(
  flavor: Flavor,
  wsUrl: string,
  getOutput: () => string,
  env: Record<string, string>,
): Promise<void> {
  const state = (await cdpEvaluate(
    wsUrl,
    `(async () => ({
      title: document.title,
      href: location.href,
      escritorio: typeof window.escritorio,
      frozen: window.escritorio ? Object.isFrozen(window.escritorio) : null,
      methods: window.escritorio ? Object.keys(window.escritorio).length : 0,
      index: (await fetch('app://escritorio/index.html')).status,
    }))()`,
  )) as Record<string, unknown>;
  check(
    'test: page app://escritorio/ titled Abajur, served from the asar',
    state.href === 'app://escritorio/' && state.title === 'Abajur' && state.index === 200,
    JSON.stringify(state),
  );
  check(
    'test: window.escritorio frozen with the IPC methods',
    state.escritorio === 'object' && state.frozen === true && Number(state.methods) > 0,
    `${String(state.methods)} methods`,
  );
  check('test: main logged "[main] test build"', getOutput().includes('[main] test build'));

  let connState: { controlServer?: unknown; ingest?: unknown } = {};
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const r = (await cdpEvaluate(
      wsUrl,
      '(async () => { const r = await window.escritorio.getConnectionState(); return r; })()',
    )) as { ok?: boolean; data?: { controlServer?: unknown; ingest?: unknown } } | undefined;
    if (r?.ok === true && r.data !== undefined) {
      connState = r.data;
      if (connState.controlServer === 'up' && connState.ingest === 'live') break;
    }
    await sleep(300);
  }
  check(
    'test: getConnectionState controlServer up and ingest live',
    connState.controlServer === 'up' && connState.ingest === 'live',
    JSON.stringify(connState),
  );
  // The line comes from a 250 ms poller of the control state (src/main/control-up-log.ts), so it may follow the state
  // by a tick; "exactly once" is checked on the whole output after the app closed (openInstalledTest).
  const upDeadline = Date.now() + 5_000;
  while (!getOutput().includes('[control] server up') && Date.now() < upDeadline) await sleep(200);
  check('test: main logged "[control] server up"', getOutput().includes('[control] server up'));

  // One spool line reaches the renderer through onEvents, then the database. UUIDv7 event id (a v4 is quarantined).
  const eventId = uuidv7();
  const sessionId = randomUUID();
  const day = new Date().toISOString().slice(0, 10);
  const spoolDir = path.join(req(env, 'LOCALAPPDATA'), 'Escritorio', 'spool', day);
  mkdirSync(spoolDir, { recursive: true });
  await cdpEvaluate(
    wsUrl,
    `(() => { window.__ids = []; window.escritorio.onEvents((p) => { for (const e of (p.events||[])) window.__ids.push(e.event_id); }); })()`,
  );
  await sleep(1500);
  const line = {
    schema_version: 1,
    event_id: eventId,
    spool_ts: new Date().toISOString(),
    source: 'hook',
    redact_version: '1.0.2+smoke',
    project_dir: path.join(req(env, 'LOCALAPPDATA'), 'project-demo'),
    payload: {
      session_id: sessionId,
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_use_id: 'toolu_00000001',
      tool_input: { command: 'echo smoke' },
    },
  };
  writeFileSync(path.join(spoolDir, `${sessionId}.jsonl`), `${JSON.stringify(line)}\n`, 'utf8');
  let arrived = false;
  const evDeadline = Date.now() + 25_000;
  while (Date.now() < evDeadline && !arrived) {
    arrived =
      (await cdpEvaluate(
        wsUrl,
        `(() => (window.__ids||[]).includes(${JSON.stringify(eventId)}))()`,
      )) === true;
    if (!arrived) await sleep(200);
  }
  check('test: a spool line reaches the renderer through onEvents', arrived, eventId);
  // The app's windows live on the hidden desktop: none on the user's desktop (EnumWindows of the user's desktop).
  const wins = windowsOf([flavor.exeName]);
  check(
    "test: no window of the app on the user's desktop (EnumWindows)",
    wins.length === 0,
    `${String(wins.length)} windows`,
  );
  pendingEvent = {
    eventId,
    dbFile: path.join(req(env, 'LOCALAPPDATA'), 'Escritorio', 'escritorio.db'),
  };
}

function checkDatabaseAfterClose(): void {
  if (pendingEvent === undefined) return;
  const { eventId, dbFile } = pendingEvent;
  if (!existsSync(dbFile)) {
    check('test: escritorio.db created in the temporary LOCALAPPDATA', false, dbFile);
    return;
  }
  try {
    const out = execFileSync(
      process.execPath,
      [path.join(DESKTOP_DIR, 'scripts', 'read-smoke-db.mjs'), dbFile, eventId],
      { encoding: 'utf8', windowsHide: true, timeout: 30_000 },
    );
    const db = JSON.parse(out.trim()) as {
      hasEvent: boolean;
      sessions: number;
      migrations: unknown[];
    };
    check(
      'test: the spool event is stored in the database (read-only, after close)',
      db.hasEvent && db.sessions >= 1,
      `event ${String(db.hasEvent)}, sessions ${String(db.sessions)}, migrations ${String(db.migrations.length)}`,
    );
  } catch (error) {
    check('test: database readable after close', false, errorText(error));
  }
}

// ---- one flavour -------------------------------------------------------------------------------------------------------
interface Cleanup {
  readonly tmp: string;
  readonly instDir: string;
  readonly flavor: Flavor;
  readonly env: Record<string, string>;
}
const cleanups: Cleanup[] = [];
const ran: Flavor[] = [];

async function runFlavor(name: InstallerFlavor): Promise<void> {
  const flavor = flavorOf(name);
  if (!check(`${name}: installer exists`, existsSync(flavor.installer), flavor.installer)) return;
  say(
    `      ${name} installer: ${path.relative(REPO_ROOT, flavor.installer)}, ${String(lstatSync(flavor.installer).size)} bytes, sha256 ${await sha256File(flavor.installer)}`,
  );

  // Rule 3: never over a real install, a smoke run that did not clean up, or a running app of this flavour.
  const foreign = foreignFootprint(flavor.productName, flavor.exeName, flavor.guid);
  if (
    !check(
      `${name}: pre-flight: no install, Add/Remove entry or running ${flavor.exeName} of this flavour on the PC`,
      isEmptyFootprint(foreign),
      [
        ...foreign.registry,
        ...foreign.entries.map((e) => `Add/Remove "${e.name}" (${e.key})`),
        ...foreign.processes.map(
          (p) => `running pid ${String(p.pid)} ${p.path === '' ? p.name : p.path}`,
        ),
      ].join('; '),
    )
  ) {
    say(
      `      ${name}: REFUSED. Nothing was installed. Uninstall the real "${flavor.productName}" (or close it) first.`,
    );
    return;
  }
  ran.push(flavor);

  const tmp = realpathSync.native(await mkdtemp(path.join(os.tmpdir(), `esc-smoke-inst-${name}-`)));
  const instDir = path.join(tmp, 'inst');
  const env = isolatedEnv(
    tmp,
    name === 'test'
      ? {
          ESCRITORIO_TEST_HIDE_WINDOW: '1',
          ESCRITORIO_USER_DATA_DIR: path.join(tmp, 'roaming', 'Escritorio'),
        }
      : {},
  );
  cleanups.push({ tmp, instDir, flavor, env });
  for (const dir of [
    path.join(tmp, 'roaming', 'Escritorio'),
    path.join(tmp, 'local'),
    path.join(tmp, 'claude'),
    path.join(tmp, 'home'),
  ])
    mkdirSync(dir, { recursive: true });

  // Install.
  const inst = runInstaller(flavor, instDir, env);
  check(
    `${name}: silent install exited 0 (hidden desktop)`,
    inst.exitCode === 0 && !inst.timedOut,
    runText(inst),
  );
  check(
    `${name}: no window of the installer on the user's desktop`,
    inst.launched && inst.violations.length === 0,
    runText(inst),
  );
  const links = shortcutsInto(tmp);
  check(
    `${name}: the install created NO shortcut (Desktop, Start menu)`,
    links.length === 0,
    links.length === 0 ? '' : `found and removed: ${links.map((s) => s.file).join('; ')}`,
  );
  const started = processesUnder(instDir);
  check(
    `${name}: the install did not start the app`,
    started.length === 0,
    started.map((p) => p.path).join(', '),
  );
  const reg = installedRegistryOk(flavor, instDir);
  check(
    `${name}: HKCU keys written for the temporary install (guid = UUID v5 of the appId)`,
    reg.ok,
    reg.detail,
  );
  await checkInstalledFiles(flavor, instDir);

  if (name === 'test') {
    // The data dir and today's spool folder exist before launch, so the ingestor's watch sees them at boot.
    const day = new Date().toISOString().slice(0, 10);
    mkdirSync(path.join(tmp, 'local', 'Escritorio', 'spool', day), { recursive: true });
    await openInstalledTest(flavor, instDir, env);
    checkDatabaseAfterClose();
  }

  // Our hooks (plus a third-party one and fake data) in the TEMPORARY settings.json, then a silent uninstall.
  const seeded = seedSettingsAndData(tmp);
  await installHooks({
    settingsPath: seeded.settingsPath,
    backupDir: path.join(seeded.dataDir, 'backups'),
    binDir: path.join(instDir, 'resources', 'hooks'),
    dataDir: seeded.dataDir,
    // USO-01: the hooks folder of the isolated profile (`isolatedEnv` sets USERPROFILE to `<tmp>\home`).
    hooksDir: path.join(tmp, 'home', '.abajur'),
    controlEnabled: true,
    appExePath: path.join(instDir, flavor.exeName),
  });
  check(
    `${name}: our hooks installed into the temporary settings.json`,
    readFileSync(seeded.settingsPath, 'utf8').includes('escritorio-hook'),
  );

  const un = runUninstaller(flavor, instDir, env);
  check(
    `${name}: silent uninstall exited 0 (in place, hidden desktop)`,
    un?.exitCode === 0 && !un.timedOut,
    runText(un),
  );
  check(
    `${name}: no window of the uninstaller on the user's desktop`,
    un?.violations.length === 0,
    runText(un),
  );
  const left = leftoversAndRemove(flavor, instDir);
  check(`${name}: the uninstaller removed the app's files`, left.length === 0, left.join(', '));
  const gone = registryGone(flavor);
  check(`${name}: the uninstaller removed its HKCU keys`, gone.ok, gone.detail);
  const after = existsSync(seeded.settingsPath) ? readFileSync(seeded.settingsPath, 'utf8') : '';
  check(
    `${name}: our hooks removed from the temporary settings.json`,
    after !== '' && !after.includes('escritorio-hook'),
  );
  check(`${name}: the third-party hook stays`, after.includes('hook-de-terceiros'));
  const backups = await listBackups(path.join(seeded.dataDir, 'backups')).catch(
    () => [] as string[],
  );
  check(
    `${name}: a settings.json backup exists`,
    backups.length > 0,
    `${String(backups.length)} backups`,
  );
  check(
    `${name}: silent uninstall preserved the data (db + bak-v*)`,
    existsSync(path.join(seeded.dataDir, 'escritorio.db')) &&
      existsSync(path.join(seeded.dataDir, 'escritorio.db.bak-v1-20261028')),
  );
  // USO-01: the hooks folder (%USERPROFILE%\.abajur) of the isolated profile is data too.
  const hooksHome = path.join(tmp, 'home', '.abajur');
  mkdirSync(path.join(hooksHome, 'control'), { recursive: true });
  writeFileSync(path.join(hooksHome, 'control', 'ctl.key'), 'smoke', 'utf8');
  check(
    `${name}: silent uninstall preserved %USERPROFILE%\\.abajur`,
    existsSync(path.join(hooksHome, 'control', 'ctl.key')),
  );

  if (name === 'test') {
    // Reinstall, then uninstall deleting the data (test flavour only: roots from ESCRITORIO_TEST_UNINSTALL_DATA_ROOT).
    const re = runInstaller(flavor, instDir, env);
    check('test: reinstall for delete-data exited 0', re.exitCode === 0, runText(re));
    check('test: the reinstall created no shortcut', shortcutsInto(tmp).length === 0);
    const del = runUninstaller(
      flavor,
      instDir,
      { ...env, ESCRITORIO_TEST_UNINSTALL_DATA_ROOT: tmp },
      ['--escritorio-test-delete-data'],
    );
    check(
      'test: uninstall --escritorio-test-delete-data exited 0',
      del?.exitCode === 0,
      runText(del),
    );
    const leftDel = leftoversAndRemove(flavor, instDir);
    check('test: ... and removed the app files', leftDel.length === 0, leftDel.join(', '));
    const leftoverDb = existsSync(seeded.dataDir)
      ? readdirSync(seeded.dataDir).filter((f) => /\.(db|db-wal|db-shm)$|\.bak-v/.test(f))
      : [];
    check(
      'test: data deleted (no *.db / *.db-wal / *.db-shm / *.bak-v*)',
      leftoverDb.length === 0,
      leftoverDb.join(', '),
    );
    check(
      'test: data deleted also removed %USERPROFILE%\\.abajur of the isolated profile',
      !existsSync(hooksHome),
    );

    // Guard counter-proof: CLAUDE_CONFIG_DIR outside %TEMP% (never created) -> exit 3, nothing removed.
    const re2 = runInstaller(flavor, instDir, env);
    check('test: reinstall for the guard counter-proof exited 0', re2.exitCode === 0, runText(re2));
    const guard = runUninstaller(flavor, instDir, {
      ...env,
      CLAUDE_CONFIG_DIR: 'C:\\nao-existe-o4\\claude',
    });
    check(
      'test: guard refused the uninstall without isolation (exit 3, app still installed)',
      guard?.exitCode === 3 && existsSync(path.join(instDir, flavor.exeName)),
      runText(guard),
    );
    check('test: the guard created nothing outside %TEMP%', !existsSync('C:\\nao-existe-o4'));
    const un3 = runUninstaller(flavor, instDir, env);
    check('test: final uninstall exited 0', un3?.exitCode === 0, runText(un3));
    const left3 = leftoversAndRemove(flavor, instDir);
    check('test: ... and removed the app files', left3.length === 0, left3.join(', '));
    const gone3 = registryGone(flavor);
    check('test: ... and its HKCU keys', gone3.ok, gone3.detail);
  }

  try {
    const info = JSON.parse(readFileSync(flavor.buildInfo, 'utf8')) as {
      installer: { bytes: number; sha256?: string };
      executable: { bytes: number };
      asar: { bytes: number };
      source?: { head?: string; headDirty?: boolean; sourcesHash?: string };
    };
    say(
      `      ${name} sizes: installer ${(info.installer.bytes / 1e6).toFixed(1)} MB, exe ${(info.executable.bytes / 1e6).toFixed(1)} MB, app.asar ${(info.asar.bytes / 1e6).toFixed(2)} MB; build-info source HEAD ${String(info.source?.head)} dirty ${String(info.source?.headDirty)}`,
    );
  } catch {
    say(`      ${name}: no build-info.json next to the installer`);
  }
}

// ---- main ------------------------------------------------------------------------------------------------------------
say(
  `smoke of the installed app - ${new Date().toISOString()} - flavours ${want.join(', ')} - release root ${RELEASE_ROOT}`,
);
say(
  `      Abajur*.lnk before: ${String(shortcutsBefore.length)}; real settings files stat-ed: ${String(realClaude.length)}`,
);
let lockOk = false;
try {
  const owner = JSON.parse(readFileSync(path.join(ELECTRON_LOCK_DIR, 'owner.json'), 'utf8')) as {
    owner?: unknown;
  };
  lockOk = true;
  say(`      electron lock held by "${String(owner.owner)}"`);
} catch {
  lockOk = false;
}
try {
  if (
    check(
      'runs under the Electron lock (pnpm electron:lock run -- ...)',
      lockOk,
      lockOk ? '' : `no ${ELECTRON_LOCK_DIR}\\owner.json`,
    )
  ) {
    for (const name of want) {
      say('');
      say(`=== ${name} ===`);
      await runFlavor(name);
    }
  }
} catch (error) {
  check(
    'smoke run completed',
    false,
    error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error),
  );
} finally {
  say('');
  say('=== cleanup ===');
  for (const c of cleanups) {
    try {
      if (existsSync(path.join(c.instDir, c.flavor.exeName))) {
        say(
          `      ${c.flavor.name}: still installed, uninstalling: ${runText(runUninstaller(c.flavor, c.instDir, c.env))}`,
        );
      }
    } catch (error) {
      say(`      ${c.flavor.name}: uninstall in cleanup failed: ${errorText(error)}`);
    }
    try {
      const killed = killProcessesUnder(c.tmp);
      if (killed.length > 0)
        say(
          `      ${c.flavor.name}: killed ${String(killed.length)} process(es) running from the smoke's folder`,
        );
    } catch (error) {
      say(`      ${c.flavor.name}: process cleanup failed: ${errorText(error)}`);
    }
    try {
      const links = removeShortcutsInto(folders, c.tmp);
      if (links.length > 0)
        check(
          `${c.flavor.name}: no shortcut into the smoke's folder at the end`,
          false,
          `removed ${links.join('; ')}`,
        );
    } catch (error) {
      check(`${c.flavor.name}: shortcut cleanup ran`, false, errorText(error));
    }
    try {
      const keys = removeRegistryInto(c.flavor.guid, c.tmp);
      if (keys.length > 0)
        check(
          `${c.flavor.name}: no HKCU key into the smoke's folder at the end`,
          false,
          `removed ${keys.join('; ')}`,
        );
    } catch (error) {
      check(`${c.flavor.name}: registry cleanup ran`, false, errorText(error));
    }
    rmSync(c.tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
  // Side folders of the real profile the smoke's installs created (rule 7; install-footprint.ts).
  for (const f of ran) {
    const before = sideBefore.get(f.name) ?? { updater: true, profile: true };
    const updater = removeSideFolder(
      path.join(folders.localAppData, f.updaterDirName),
      before.updater,
      isOnlyInstallerCopy,
    );
    const profile = removeSideFolder(
      path.join(folders.appData, f.productName),
      before.profile,
      isOnlyChromiumLeftovers,
    );
    check(
      `${f.name}: %LOCALAPPDATA%\\${f.updaterDirName} (installer copy) not left behind`,
      updater.outcome !== 'kept-unexpected',
      `${updater.outcome}${updater.entries.length > 0 ? `: ${updater.entries.join(', ')}` : ''}`,
    );
    check(
      `${f.name}: %APPDATA%\\${f.productName} (Chromium default profile of --escritorio-uninstall-hooks) not left behind`,
      profile.outcome !== 'kept-unexpected',
      `${profile.outcome}${profile.entries.length > 0 ? `: ${profile.entries.join(', ')}` : ''}`,
    );
  }
  try {
    cleanupHelper();
  } catch {
    /* best effort */
  }
}

// ---- nothing left, nothing real touched --------------------------------------------------------------------------------
say('');
say('=== the real places ===');
check(
  'real %APPDATA%\\Escritorio*, %LOCALAPPDATA%\\Escritorio, %USERPROFILE%\\.abajur and ~/.claude/settings.json untouched (stat walk)',
  isUntouched(diffSnapshots(realBefore, snapshotRealLocations(real))),
  describeDiff(diffSnapshots(realBefore, snapshotRealLocations(real))),
);
const claudeDiff = diffSnapshots(claudeBefore, statSnapshot(realClaude));
check(
  `real ~/.claude settings files unchanged (${realClaude.map((f) => path.basename(f)).join(', ')}; size + mtime, never read)`,
  isUntouched(claudeDiff),
  describeDiff(claudeDiff),
);
const shortcutsAfter = abajurShortcuts(folders);
const beforeKeys = new Set(shortcutsBefore.map(shortcutKey));
const afterKeys = new Set(shortcutsAfter.map(shortcutKey));
check(
  'Abajur*.lnk on the Desktops and in the Start menu exactly as before',
  beforeKeys.size === afterKeys.size && [...afterKeys].every((k) => beforeKeys.has(k)),
  `before ${String(beforeKeys.size)}, after ${String(afterKeys.size)}${shortcutsAfter.length > 0 ? `: ${shortcutsAfter.map((s) => s.file).join('; ')}` : ''}`,
);
for (const f of ran) {
  const gone = registryGone(f);
  check(
    `${f.name}: no HKCU key of the appId left (Software\\<guid>, Uninstall\\<guid>)`,
    gone.ok,
    gone.detail,
  );
  const entries = uninstallEntriesOf(f.productName);
  check(
    `${f.name}: no Add/Remove entry named "${f.productName}" left`,
    entries.length === 0,
    entries.map((e) => e.key).join(', '),
  );
}
for (const c of cleanups) {
  check(`${c.flavor.name}: the smoke's temporary folder is gone`, !existsSync(c.tmp), c.tmp);
}
const strays = processesUnder(os.tmpdir()).filter((p) => /\\esc-smoke-inst-/i.test(p.path));
check(
  "no process left running from a smoke's folder",
  strays.length === 0,
  strays.map((p) => `${String(p.pid)} ${p.path}`).join(', '),
);

const failed = checks.filter((c) => !c.ok);
say('');
say(
  `${failed.length === 0 ? 'OK' : 'FAILED'}: ${String(checks.length - failed.length)}/${String(checks.length)} checks`,
);
mkdirSync(path.dirname(EVIDENCE), { recursive: true });
writeFileSync(EVIDENCE, `${lines.join('\n')}\n`, 'utf8');
process.stdout.write(`\nevidence: ${EVIDENCE}\n`);
process.exit(failed.length === 0 ? 0 : 1);
