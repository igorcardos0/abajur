// Smoke of the INSTALLED Windows app (task O4-IN-02.2, item 6). It installs each flavour silently into a temporary
// folder under %TEMP%, checks the files/hooks/fuses, (test flavour) opens it with the window hidden and proves the
// control channel, the ingestor and one event reaching the database, then uninstalls, and proves the real user data is
// untouched throughout. Every app/installer/uninstaller process is isolated: LOCALAPPDATA, APPDATA, CLAUDE_CONFIG_DIR,
// ESCRITORIO_CLAUDE_SETTINGS_PATH, ESCRITORIO_USER_DATA_DIR and ESCRITORIO_TEST_UNINSTALL_DATA_ROOT all inside <tmp>.
// The release app is NOT opened here (it would use the real profile and show a window): only items 4b/5 launch it, on
// the hidden desktop. Everything runs in a try/finally that uninstalls, kills stragglers and removes <tmp>.
//
//   pnpm electron:lock run --owner o4-in-02.2 -- node apps/desktop/scripts/smoke-installed.ts [--flavor test|release|both]
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { install as installHooks, listBackups } from '@escritorio/hooks';

import {
  browserClose,
  cdpEvaluate,
  killTree,
  waitDevToolsPort,
  waitExit,
  waitPageTarget,
} from './lib/cdp.ts';
import { uuidv7 } from './lib/contracts-runtime.mjs';
import { checkExecutableFuses, formatFuseCheck } from './lib/fuse-check.ts';
import { windowsOf } from './lib/hidden-desktop.ts';
import {
  diffSnapshots,
  isUntouched,
  realLocations,
  snapshotRealLocations,
} from './lib/smoke-sandbox.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const REPO_ROOT = path.resolve(DESKTOP_DIR, '..', '..');
const EVIDENCE = path.join(
  REPO_ROOT,
  'docs',
  'infra',
  'evidencias',
  'O4-IN-02-smoke-installed.txt',
);
const HOOK_FILES = ['escritorio-hook.exe', 'escritorio-hook-ctl.exe', 'manifest.json'];

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { flavor: { type: 'string', default: 'both' } },
  strict: true,
});
const want = values.flavor === 'both' ? ['test', 'release'] : [values.flavor];

const lines: string[] = [];
const checks: { name: string; ok: boolean }[] = [];
function say(line: string): void {
  lines.push(line);
  process.stdout.write(`${line}\n`);
}
function check(name: string, ok: boolean, detail = ''): void {
  checks.push({ name, ok });
  say(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  (${detail})`}`);
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// The real places, snapshot BEFORE anything, with the real environment (before we override it per process).
const real = realLocations(process.env, safeRealSettings());
const realBefore = snapshotRealLocations(real);
function safeRealSettings(): string | undefined {
  try {
    const dir = process.env.CLAUDE_CONFIG_DIR;
    if (dir !== undefined && dir !== '') return path.join(dir, 'settings.json');
    const profile = process.env.USERPROFILE;
    return profile === undefined ? undefined : path.join(profile, '.claude', 'settings.json');
  } catch {
    return undefined;
  }
}

interface Flavor {
  readonly name: 'test' | 'release';
  readonly productName: string;
  readonly installer: string;
  readonly uninstaller: string;
  readonly exeName: string;
  readonly appId: string;
}
function flavorOf(name: 'test' | 'release'): Flavor {
  const dir = path.join(DESKTOP_DIR, 'release', name);
  const productName = name === 'release' ? 'Abajur' : 'Abajur Teste';
  return {
    name,
    productName,
    installer: path.join(
      dir,
      name === 'release' ? 'Abajur-Setup-0.1.0.exe' : 'Abajur-Teste-Setup-0.1.0.exe',
    ),
    uninstaller: `Uninstall ${productName}.exe`,
    exeName: `${productName}.exe`,
    appId: name === 'release' ? 'app.escritorio.desktop' : 'app.escritorio.desktop.test',
  };
}

/** Full isolated environment for an installer/uninstaller/app process. */
function isolatedEnv(tmp: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.toUpperCase().startsWith('ESCRITORIO_')) env[k] = v;
  }
  env.LOCALAPPDATA = path.join(tmp, 'local');
  env.APPDATA = path.join(tmp, 'roaming');
  env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
  env.ESCRITORIO_CLAUDE_SETTINGS_PATH = path.join(tmp, 'claude', 'settings.json');
  return { ...env, ...extra };
}

/** Runs the installer `/S /D=<dir>` (the /D must be the last argument, unquoted). */
function runInstaller(
  installer: string,
  instDir: string,
  env: Record<string, string>,
  extraArgs: string[] = [],
): number {
  const result = spawnSync(installer, ['/S', ...extraArgs, `/D=${instDir}`], {
    env,
    windowsHide: true,
    timeout: 120_000,
  });
  return result.status ?? -1;
}

/**
 * Runs the NSIS uninstaller `/S`. The uninstaller copies itself to %TEMP% and relaunches, so the first process returns
 * at once; we poll until the install folder's exe is gone (or the timeout) and read the exit code of the copy if we can.
 */
async function runUninstaller(
  instDir: string,
  uninstaller: string,
  exeName: string,
  env: Record<string, string>,
  extraArgs: string[] = [],
): Promise<{ removed: boolean }> {
  const unExe = path.join(instDir, uninstaller);
  if (!existsSync(unExe)) return { removed: false };
  spawn(unExe, ['/S', ...extraArgs], { env, windowsHide: true, detached: false, stdio: 'ignore' });
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    await sleep(500);
    if (!existsSync(path.join(instDir, exeName))) return { removed: true };
  }
  return { removed: false };
}

/**
 * Whether an HKCU Add/Remove Programs entry of this install exists (read only). electron-builder's per-user NSIS writes
 * the Uninstall key under a hashed GUID, so we match any value (InstallLocation / UninstallString / DisplayIcon) that
 * references `instDir`, not the key name.
 */
function hkcuUninstallPresent(instDir: string): boolean {
  const root = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
  const wanted = instDir.replace(/\\+$/, '').toLowerCase();
  const r = spawnSync('reg', ['query', root, '/s'], { windowsHide: true, encoding: 'utf8' });
  if (r.status === 0 && typeof r.stdout === 'string') {
    for (const line of r.stdout.split(/\r?\n/)) {
      const value = line.trim().toLowerCase();
      if (/\breg_sz\b/.test(value) && value.includes(wanted)) return true;
    }
  }
  return false;
}

/** Reads an env value that must be present (set by isolatedEnv). */
function req(env: Record<string, string>, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') throw new Error(`env ${name} is not set`);
  return value;
}

/** Writes a foreign (third-party) hook plus fake data; returns the settings path. */
function seedSettingsAndData(tmp: string): {
  settingsPath: string;
  dataDir: string;
  roamingDir: string;
} {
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
  return { settingsPath, dataDir, roamingDir };
}

async function checkInstalledFiles(flavor: Flavor, instDir: string): Promise<void> {
  const resources = path.join(instDir, 'resources');
  const must = [
    flavor.exeName,
    path.join('resources', 'app.asar'),
    path.join('resources', 'app.asar.unpacked'),
    path.join('resources', 'hooks'),
    path.join('resources', 'THIRD-PARTY-NOTICES.txt'),
  ];
  const missing = must.filter((f) => !existsSync(path.join(instDir, f)));
  check(
    `${flavor.name}: installed files present (exe, app.asar, unpacked, hooks, notices)`,
    missing.length === 0,
    missing.join(', '),
  );
  check(
    `${flavor.name}: no resources\\renderer (renderer is inside the asar)`,
    !existsSync(path.join(resources, 'renderer')),
    '',
  );
  const hooksDir = path.join(resources, 'hooks');
  const hookMissing = HOOK_FILES.filter((f) => !existsSync(path.join(hooksDir, f)));
  check(
    `${flavor.name}: resources\\hooks has the 3 files`,
    hookMissing.length === 0,
    hookMissing.join(', '),
  );
  // Unpacked: the .node, the SDK and claude.exe.
  const unpacked = path.join(resources, 'app.asar.unpacked', 'node_modules');
  const claudeExe = existsSync(unpacked) ? findFile(unpacked, 'claude.exe') : false;
  const nodeAddon = existsSync(unpacked) ? findFile(unpacked, '.node') : false;
  check(`${flavor.name}: app.asar.unpacked has claude.exe and a .node`, claudeExe && nodeAddon, '');

  // Hook version == core REDACT_VERSION.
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
    check(
      `${flavor.name}: hook version runs`,
      false,
      error instanceof Error ? error.message : String(error),
    );
  }

  // Fuses of the installed exe.
  const fuse = await checkExecutableFuses(path.join(instDir, flavor.exeName), flavor.name);
  for (const l of formatFuseCheck(fuse)) say(`      ${flavor.name} fuse: ${l}`);
  check(`${flavor.name}: fuses of the installed exe match fusesFor("${flavor.name}")`, fuse.ok, '');
}

function findFile(dir: string, endsWith: string): boolean {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (findFile(full, endsWith)) return true;
    } else if (entry.name === endsWith || entry.name.endsWith(endsWith)) return true;
  }
  return false;
}

async function openInstalledTest(
  instDir: string,
  exeName: string,
  env: Record<string, string>,
): Promise<void> {
  const exe = path.join(instDir, exeName);
  const coldStarts: number[] = [];
  for (let run = 0; run < 3; run++) {
    let output = '';
    const userData = req(env, 'ESCRITORIO_USER_DATA_DIR');
    const t0 = Date.now();
    const child = spawn(exe, ['--remote-debugging-port=0'], {
      cwd: instDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child.stdout.on('data', (c: Buffer) => (output += c.toString('utf8')));
    child.stderr.on('data', (c: Buffer) => (output += c.toString('utf8')));
    let exitCode: number | null | undefined;
    child.on('exit', (code) => (exitCode = code));
    try {
      const port = await waitDevToolsPort(
        () => output,
        userData,
        () => exitCode !== undefined,
        30_000,
      );
      if (port === undefined) {
        check(
          `test: installed app opened (run ${String(run + 1)})`,
          false,
          `exit ${String(exitCode)}; ${output.slice(-200)}`,
        );
        if (exitCode === undefined) killTree(child);
        continue;
      }
      const page = await waitPageTarget(port, 'app://escritorio/', 'Abajur', 20_000);
      const cold = Date.now() - t0;
      coldStarts.push(cold);
      if (run === 0) {
        // Full checks only on the first run.
        await fullTestChecks(exe, env, port, page?.webSocketDebuggerUrl, () => output);
      }
      await browserClose(port).catch(() => undefined);
      await waitExit(() => exitCode, 15_000);
      check(
        `test: app closed by itself (run ${String(run + 1)})`,
        exitCode !== undefined,
        `exit ${String(exitCode)}`,
      );
    } finally {
      if (exitCode === undefined) killTree(child);
    }
    // Wait until no process of this exe is left (its utilityProcess children release the single-instance lock and pipe).
    await waitForNoAppProcess(exeName, 20_000);
    await sleep(1500);
  }
  const avg =
    coldStarts.length > 0
      ? Math.round(coldStarts.reduce((a, b) => a + b, 0) / coldStarts.length)
      : 0;
  say(
    `      cold start (spawn -> page + window.escritorio): ${coldStarts.map(String).join(', ')} ms (avg ${String(avg)}; PLANO target 3000 ms)`,
  );
  check('test: cold start measured 3x', coldStarts.length === 3, `avg ${String(avg)} ms`);
}

/** Polls `tasklist` until no process of `exeName` remains (or the timeout). */
async function waitForNoAppProcess(exeName: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = spawnSync('tasklist', ['/FI', `IMAGENAME eq ${exeName}`, '/NH'], {
      windowsHide: true,
      encoding: 'utf8',
    });
    if (typeof r.stdout === 'string' && !r.stdout.includes(exeName)) return;
    await sleep(500);
  }
}

async function fullTestChecks(
  exe: string,
  env: Record<string, string>,
  port: number,
  wsUrl: string | undefined,
  getOutput: () => string,
): Promise<void> {
  if (wsUrl === undefined) return;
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
    'test: page app://escritorio/ titled Abajur from the asar',
    state.href === 'app://escritorio/' && state.title === 'Abajur' && state.index === 200,
    JSON.stringify(state),
  );
  check(
    'test: window.escritorio frozen with the IPC methods',
    state.escritorio === 'object' && state.frozen === true && Number(state.methods) > 0,
    `${String(state.methods)} methods`,
  );
  check('test: main logged "[main] test build"', getOutput().includes('[main] test build'), '');

  // Connection state up + live.
  let connState: { controlServer?: unknown; ingest?: unknown } = {};
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const r = (await cdpEvaluate(
      wsUrl,
      '(async () => { const r = await window.escritorio.getConnectionState(); return r; })()',
    )) as { ok?: boolean; data?: { controlServer?: unknown; ingest?: unknown } } | undefined;
    if (r?.ok && r.data) {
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
  // Now that the control server is up, the log must hold "[control] server up" exactly once (read fresh).
  check(
    'test: "[control] server up" exactly once',
    (getOutput().match(/\[control\] server up/g) ?? []).length === 1,
    `count ${String((getOutput().match(/\[control\] server up/g) ?? []).length)}`,
  );

  // One spool line reaches the renderer through onEvents and the database. Subscribe first, settle, then drop the line.
  // The spool contract requires a UUIDv7 event id (a v4 id is quarantined by the ingestor), like smoke.ts.
  const eventId = uuidv7();
  const sessionId = randomUUID();
  const day = new Date().toISOString().slice(0, 10);
  const spoolDir = path.join(req(env, 'LOCALAPPDATA'), 'Escritorio', 'spool', day);
  mkdirSync(spoolDir, { recursive: true });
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
  await cdpEvaluate(
    wsUrl,
    `(() => { window.__ids = []; window.escritorio.onEvents((p) => { for (const e of (p.events||[])) window.__ids.push(e.event_id); }); })()`,
  );
  writeFileSync(path.join(spoolDir, `${sessionId}.jsonl`), `${JSON.stringify(line)}\n`, 'utf8');
  let arrived = false;
  const evDeadline = Date.now() + 25_000;
  while (Date.now() < evDeadline && !arrived) {
    arrived = (await cdpEvaluate(
      wsUrl,
      `(() => (window.__ids||[]).includes(${JSON.stringify(eventId)}))()`,
    )) as boolean;
    if (!arrived) await sleep(200);
  }
  check('test: a spool line reaches the renderer through onEvents', arrived, eventId);

  // Window hidden per the OS.
  const wins = windowsOf([path.basename(exe)]);
  check(
    'test: no visible window of the app per the OS (EnumWindows/IsWindowVisible)',
    wins.every((w) => !w.visible),
    `${String(wins.length)} windows, visible ${String(wins.filter((w) => w.visible).length)}`,
  );

  // Remember the event id for the DB check after close.
  pendingEvent = {
    eventId,
    dbFile: path.join(req(env, 'LOCALAPPDATA'), 'Escritorio', 'escritorio.db'),
  };
}
let pendingEvent: { eventId: string; dbFile: string } | undefined;

function checkDatabaseAfterClose(): void {
  if (pendingEvent === undefined) return;
  const { eventId, dbFile } = pendingEvent;
  if (!existsSync(dbFile)) {
    check('test: escritorio.db created in the temp LOCALAPPDATA', false, dbFile);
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
      'test: the spool event is stored in the database (read-only after close)',
      db.hasEvent && db.sessions >= 1,
      `event ${String(db.hasEvent)}, sessions ${String(db.sessions)}, migrations ${String(db.migrations.length)}`,
    );
  } catch (error) {
    check(
      'test: database readable after close',
      false,
      error instanceof Error ? error.message : String(error),
    );
  }
}

// ---- hooks in a temporary settings.json --------------------------------------------------------------------
async function installHooksInTemp(
  settingsPath: string,
  instDir: string,
  dataDir: string,
  exeName: string,
): Promise<void> {
  const binDir = path.join(instDir, 'resources', 'hooks');
  await installHooks({
    settingsPath,
    backupDir: path.join(dataDir, 'backups'),
    binDir,
    dataDir,
    controlEnabled: true,
    appExePath: path.join(instDir, exeName),
  });
}

interface Cleanup {
  tmp: string;
  instDir: string;
  flavor: Flavor;
}
const cleanups: Cleanup[] = [];

async function runFlavor(name: 'test' | 'release'): Promise<void> {
  const flavor = flavorOf(name);
  if (!existsSync(flavor.installer)) {
    check(`${name}: installer exists`, false, flavor.installer);
    return;
  }
  const tmp = await mkdtemp(path.join(os.tmpdir(), `esc-smoke-inst-${name}-`));
  const instDir = path.join(tmp, name === 'release' ? 'inst-rel' : 'inst');
  cleanups.push({ tmp, instDir, flavor });
  const env = isolatedEnv(
    tmp,
    name === 'test'
      ? {
          ESCRITORIO_TEST_HIDE_WINDOW: '1',
          ESCRITORIO_USER_DATA_DIR: path.join(tmp, 'roaming', 'Escritorio'),
        }
      : {},
  );
  mkdirSync(path.join(tmp, 'roaming', 'Escritorio'), { recursive: true });

  // Record what is running before install (no app process should be started by the installer).
  const code = runInstaller(flavor.installer, instDir, env);
  check(`${name}: silent install exited 0`, code === 0, `exit ${String(code)}`);
  check(`${name}: install did not start the app`, windowsOf([flavor.exeName]).length === 0, '');
  check(`${name}: HKCU uninstall entry created`, hkcuUninstallPresent(instDir), '');
  await checkInstalledFiles(flavor, instDir);

  if (name === 'test') {
    // Pre-create the data dir and today's spool folder before launch, so the ingestor's watch sees them at boot.
    const day = new Date().toISOString().slice(0, 10);
    mkdirSync(path.join(tmp, 'local', 'Escritorio', 'spool', day), { recursive: true });
    await openInstalledTest(instDir, flavor.exeName, env);
    checkDatabaseAfterClose();
  }

  // Hooks + fake data, then uninstall preserving data.
  const seeded = seedSettingsAndData(tmp);
  await installHooksInTemp(seeded.settingsPath, instDir, seeded.dataDir, flavor.exeName);
  const afterInstall = JSON.parse(readFileSync(seeded.settingsPath, 'utf8')) as {
    hooks?: Record<string, unknown>;
  };
  check(
    `${name}: our hooks installed into the temp settings.json`,
    JSON.stringify(afterInstall.hooks ?? {}).includes('escritorio-hook'),
    '',
  );

  const un = await runUninstaller(instDir, flavor.uninstaller, flavor.exeName, env);
  check(`${name}: silent uninstall removed the install folder`, un.removed, instDir);
  if (existsSync(seeded.settingsPath)) {
    const afterUn = readFileSync(seeded.settingsPath, 'utf8');
    check(
      `${name}: our hooks removed from the temp settings.json`,
      !afterUn.includes('escritorio-hook'),
      '',
    );
    check(`${name}: the third-party hook stays`, afterUn.includes('hook-de-terceiros'), '');
  } else {
    check(`${name}: temp settings.json still present after uninstall`, false, '');
  }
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
    '',
  );
  check(`${name}: HKCU uninstall entry removed`, !hkcuUninstallPresent(instDir), '');

  if (name === 'test') {
    // Reinstall and uninstall with data deletion (test flavour only).
    const code2 = runInstaller(flavor.installer, instDir, env);
    check('test: reinstall for delete-data exited 0', code2 === 0, `exit ${String(code2)}`);
    const un2 = await runUninstaller(
      instDir,
      flavor.uninstaller,
      flavor.exeName,
      { ...env, ESCRITORIO_TEST_UNINSTALL_DATA_ROOT: tmp },
      ['--escritorio-test-delete-data'],
    );
    check('test: uninstall --escritorio-test-delete-data removed the folder', un2.removed, '');
    const leftoverDb = existsSync(seeded.dataDir)
      ? readdirSync(seeded.dataDir).filter((f) => /\.(db|db-wal|db-shm)$|\.bak-v/.test(f))
      : [];
    check(
      'test: data deleted (no *.db / *.db-wal / *.db-shm / *.bak-v*)',
      leftoverDb.length === 0,
      leftoverDb.join(', '),
    );

    // Guard counter-proof: a non-temp CLAUDE_CONFIG_DIR that we never create -> exit 3, nothing removed.
    const code3 = runInstaller(flavor.installer, instDir, env);
    check('test: reinstall for the guard counter-proof exited 0', code3 === 0, '');
    const guardEnv = {
      ...env,
      LOCALAPPDATA: path.join(tmp, 'local'),
      CLAUDE_CONFIG_DIR: 'C:\\nao-existe-o4\\claude',
    };
    const guard = await runUninstaller(instDir, flavor.uninstaller, flavor.exeName, guardEnv, []);
    check(
      'test: guard refused the uninstall (install folder still there)',
      !guard.removed && existsSync(path.join(instDir, flavor.exeName)),
      '',
    );
    // Real uninstall to clean up.
    await runUninstaller(instDir, flavor.uninstaller, flavor.exeName, env);
  }

  // Package size (item 7): record after a fresh install folder measurement where possible.
  const info = JSON.parse(
    readFileSync(path.join(DESKTOP_DIR, 'release', name, 'build-info.json'), 'utf8'),
  ) as { installer: { bytes: number }; executable: { bytes: number }; asar: { bytes: number } };
  say(
    `      ${name} sizes: installer ${mb(info.installer.bytes)} MB, exe ${mb(info.executable.bytes)} MB, app.asar ${(info.asar.bytes / 1e6).toFixed(2)} MB`,
  );
}

function mb(bytes: number): string {
  return (bytes / 1e6).toFixed(1);
}

try {
  say(`smoke of the installed app — ${new Date().toISOString()}`);
  for (const name of want as ('test' | 'release')[]) {
    say('');
    say(`=== ${name} ===`);
    await runFlavor(name);
  }
} catch (error) {
  check(
    'smoke run completed',
    false,
    error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error),
  );
} finally {
  for (const c of cleanups) {
    try {
      if (existsSync(path.join(c.instDir, c.flavor.exeName))) {
        await runUninstaller(c.instDir, c.flavor.uninstaller, c.flavor.exeName, isolatedEnv(c.tmp));
      }
    } catch {
      /* ignore */
    }
    // Kill any straggler of this flavour.
    try {
      spawnSync('taskkill', ['/IM', c.flavor.exeName, '/T', '/F'], { windowsHide: true });
    } catch {
      /* ignore */
    }
    rmSync(c.tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

// Real places untouched.
const diff = diffSnapshots(realBefore, snapshotRealLocations(real));
check(
  'real %APPDATA%\\Escritorio*, %LOCALAPPDATA%\\Escritorio and settings.json untouched',
  isUntouched(diff),
  `+${String(diff.added.length)} -${String(diff.removed.length)} ~${String(diff.changed.length)}`,
);
// No stray installed folder / HKCU key pointing at any of our temporary install dirs.
for (const c of cleanups) {
  check(
    `no stray HKCU uninstall entry for ${c.flavor.name} (${path.basename(c.instDir)})`,
    !hkcuUninstallPresent(c.instDir),
    '',
  );
  check(
    `no stray install folder for ${c.flavor.name}`,
    !existsSync(path.join(c.instDir, c.flavor.exeName)),
    '',
  );
}

const failed = checks.filter((c) => !c.ok);
say('');
say(
  `${failed.length === 0 ? 'OK' : 'FAILED'}: ${String(checks.length - failed.length)}/${String(checks.length)} checks`,
);
mkdirSync(path.dirname(EVIDENCE), { recursive: true });
writeFileSync(EVIDENCE, `${lines.join('\n')}\n`, 'utf8');
process.stdout.write(`\nevidence: ${path.relative(REPO_ROOT, EVIDENCE)}\n`);
process.exit(failed.length === 0 ? 0 : 1);
