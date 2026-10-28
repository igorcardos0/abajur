// Hooks configuration of the main against temporary folders only: a temporary settings.json, a bin folder with copies of
// the executables and a manifest made by `createManifest`, a temporary data folder. The real ~/.claude is never used:
// one test points USERPROFILE at a decoy folder and proves it is never touched while the test variable is set.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createManifest, HOOK_CONFIG_FILE } from '@escritorio/hooks';

import {
  SETTINGS_PATH_VARIABLE,
  createHooksConfig,
  isUninstallHooksMode,
  resolveHooksLocation,
  runUninstallHooksMode,
  type HooksConfigOptions,
} from './index.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..');
const REAL_BIN = path.join(REPO_ROOT, 'packages/hooks/native/target/release');
const EXES = ['escritorio-hook.exe', 'escritorio-hook-ctl.exe'];

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 });
});

interface Fixture {
  readonly root: string;
  readonly settingsPath: string;
  readonly binDir: string;
  readonly dataDir: string;
  readonly appExe: string;
  readonly warnings: string[];
  options(over?: Partial<HooksConfigOptions>): HooksConfigOptions;
}

const USER_SETTINGS = {
  env: { ANTHROPIC_API_KEY: 'sk-ant-api03-FAKE-user-env-secret-000000000000' },
  hooks: {
    PreToolUse: [
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'C:\\tools\\audit.exe' }] },
    ],
  },
  theme: 'dark',
};

async function fixture(settings: unknown = USER_SETTINGS): Promise<Fixture> {
  // `null` = no settings.json at all.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-hookscfg-'));
  dirs.push(root);
  const settingsPath = path.join(root, 'claude', 'settings.json');
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  if (settings !== null) fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(binDir);
  for (const exe of EXES) {
    const real = path.join(REAL_BIN, exe);
    if (fs.existsSync(real)) fs.copyFileSync(real, path.join(binDir, exe));
    else fs.writeFileSync(path.join(binDir, exe), `fake ${exe}`);
  }
  await createManifest({ binDir, version: '0.0.0-test' });
  const appExe = path.join(root, 'app', 'Escritorio.exe');
  fs.mkdirSync(path.dirname(appExe));
  fs.writeFileSync(appExe, 'app');
  const dataDir = path.join(root, 'local', 'Escritorio');
  const warnings: string[] = [];
  return {
    root,
    settingsPath,
    binDir,
    dataDir,
    appExe,
    warnings,
    options: (over = {}) => ({
      settingsPath,
      binDir,
      dataDir,
      appExePath: appExe,
      warn: (c) => warnings.push(c),
      ...over,
    }),
  };
}

function readSettings(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
}

function ourCommands(settings: Record<string, unknown>): string[] {
  const out: string[] = [];
  const hooks = (settings.hooks ?? {}) as Record<string, { hooks: { command: string }[] }[]>;
  for (const groups of Object.values(hooks)) {
    for (const g of groups) for (const h of g.hooks) out.push(h.command);
  }
  return out.filter((c) => c.toLowerCase().includes('escritorio-hook'));
}

describe('HooksConfig', () => {
  it('status before install: not_installed, manifest version, no issues', async () => {
    const f = await fixture();
    const r = await createHooksConfig(f.options()).status();
    expect(r).toEqual({
      ok: true,
      data: { state: 'not_installed', version: '0.0.0-test', issues: [] },
    });
  });

  it('preview(install): masked lines with the executable name, no folder path, no user secret', async () => {
    const f = await fixture();
    const r = await createHooksConfig(f.options()).preview('install');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.settingsPath).toBe(f.settingsPath);
    expect(r.data.removed).toEqual([]);
    expect(r.data.added.length).toBe(14); // 13 observed events + the control hook
    expect(r.data.added).toContain('+ PreToolUse (*)  escritorio-hook-ctl.exe ctl');
    expect(r.data.added).toContain('+ SessionStart  escritorio-hook.exe observe');
    const text = r.data.added.join('\n');
    expect(text).not.toContain(f.binDir);
    expect(text).not.toMatch(/[A-Za-z]:\\/);
    expect(text).not.toContain('sk-ant');
  });

  it('install: allowed_server_images = app exe, user hooks kept, backup by name only, then installed', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    const r = await cfg.install();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.backupCreated).toBe(true);
    expect(r.data.backupFileName).toMatch(/^settings-[0-9T-]+Z\.json$/);
    expect(fs.existsSync(path.join(f.dataDir, 'backups', r.data.backupFileName ?? ''))).toBe(true);
    for (const sub of ['spool', 'backups', 'logs'])
      expect(fs.existsSync(path.join(f.dataDir, sub))).toBe(true);
    const config = JSON.parse(fs.readFileSync(path.join(f.binDir, HOOK_CONFIG_FILE), 'utf8')) as {
      allowed_server_images: string[];
      spool_dir: string;
    };
    expect(config.allowed_server_images).toEqual([f.appExe]);
    expect(config.spool_dir).toBe(path.join(f.dataDir, 'spool'));
    const after = readSettings(f.settingsPath);
    expect(after.theme).toBe('dark');
    expect(JSON.stringify(after)).toContain('C:\\\\tools\\\\audit.exe');
    expect(ourCommands(after).length).toBe(14);
    expect(await cfg.status()).toEqual({
      ok: true,
      data: { state: 'installed', version: '0.0.0-test', issues: [] },
    });
    // Installing again changes nothing (no new backup).
    const again = await cfg.install();
    expect(again).toEqual({ ok: true, data: { backupCreated: false, backupFileName: null } });
  });

  it('settings.json absent: install creates it without a backup', async () => {
    const f = await fixture(null);
    const r = await createHooksConfig(f.options()).install();
    expect(r).toEqual({ ok: true, data: { backupCreated: false, backupFileName: null } });
    expect(ourCommands(readSettings(f.settingsPath)).length).toBe(14);
  });

  it('another app exe in allowed_server_images => outdated (control would refuse the app); install repairs', async () => {
    const f = await fixture();
    const otherExe = path.join(f.root, 'old', 'Escritorio.exe');
    fs.mkdirSync(path.dirname(otherExe));
    fs.writeFileSync(otherExe, 'old');
    await createHooksConfig(f.options({ appExePath: otherExe })).install();
    const cfg = createHooksConfig(f.options());
    const s = await cfg.status();
    expect(s.ok && s.data.state).toBe('outdated');
    expect(f.warnings).toContain('control_image_mismatch');
    expect((await cfg.install()).ok).toBe(true);
    const repaired = await cfg.status();
    expect(repaired.ok && repaired.data.state).toBe('installed');
  });

  it('development: electron.exe as the server image is reported once as a warning code', async () => {
    const f = await fixture();
    const electronExe = path.join(f.root, 'node_modules', 'electron', 'dist', 'electron.exe');
    fs.mkdirSync(path.dirname(electronExe), { recursive: true });
    fs.writeFileSync(electronExe, 'electron');
    const cfg = createHooksConfig(f.options({ appExePath: electronExe }));
    await cfg.install();
    await cfg.status();
    await cfg.status();
    expect(f.warnings.filter((w) => w === 'control_image_dev_electron')).toHaveLength(1);
  });

  it('L-05: a tampered executable makes the status broken on the next call; install refuses by code, no path', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    fs.appendFileSync(path.join(f.binDir, 'escritorio-hook.exe'), 'tampered');
    const s = await cfg.status();
    expect(s).toEqual({
      ok: true,
      data: { state: 'broken', version: '0.0.0-test', issues: ['executable_hash_mismatch'] },
    });
    const r = await cfg.install();
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('CONFLICT');
    expect(r.error.errors?.[0]?.code).toBe('MANIFEST_VERIFICATION_FAILED');
    expect(JSON.stringify(r.error)).not.toContain(f.root);
    expect(f.warnings).toContain('install_failed:MANIFEST_VERIFICATION_FAILED');
  });

  it('missing executable => executable_missing', async () => {
    const f = await fixture();
    fs.rmSync(path.join(f.binDir, 'escritorio-hook-ctl.exe'));
    const s = await createHooksConfig(f.options()).status();
    expect(s.ok && s.data.issues).toEqual(['executable_missing']);
  });

  it('disableAllHooks and allowManagedHooksOnly become issues', async () => {
    const f = await fixture({
      ...USER_SETTINGS,
      disableAllHooks: true,
      allowManagedHooksOnly: true,
    });
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    const s = await cfg.status();
    expect(s.ok && s.data.issues).toEqual(['disable_all_hooks', 'allow_managed_hooks_only']);
  });

  it('unparsable settings.json: status broken + settings_unreadable; install refuses and leaves the file as it was', async () => {
    const f = await fixture();
    fs.writeFileSync(f.settingsPath, '{ "theme": "dark", }');
    const before = fs.readFileSync(f.settingsPath);
    const cfg = createHooksConfig(f.options());
    const s = await cfg.status();
    expect(s.ok && s.data).toEqual({
      state: 'broken',
      version: '0.0.0-test',
      issues: ['settings_unreadable'],
    });
    for (const r of [await cfg.install(), await cfg.preview('install'), await cfg.uninstall()]) {
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      expect(r.error.code).toBe('CONFLICT');
      expect(r.error.errors?.[0]?.code).toBe('SETTINGS_TRAILING_COMMA');
      expect(JSON.stringify(r.error)).not.toContain(f.root);
    }
    expect(fs.readFileSync(f.settingsPath).equals(before)).toBe(true);
  });

  it('preview(uninstall) lists our entries; uninstall removes only ours, with a backup', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    const p = await cfg.preview('uninstall');
    expect(p.ok && p.data.added).toEqual([]);
    expect(p.ok && p.data.removed.length).toBe(14);
    expect(p.ok && p.data.removed.every((l) => l.startsWith('- '))).toBe(true);
    const r = await cfg.uninstall();
    expect(r.ok && r.data.backupCreated).toBe(true);
    const after = readSettings(f.settingsPath);
    expect(ourCommands(after)).toEqual([]);
    expect(after).toEqual(USER_SETTINGS);
    const s = await cfg.status();
    expect(s.ok && s.data.state).toBe('not_installed');
    expect(await cfg.uninstall()).toEqual({
      ok: true,
      data: { backupCreated: false, backupFileName: null },
    });
  });
});

describe('hooks location', () => {
  it('not packaged: ESCRITORIO_CLAUDE_SETTINGS_PATH replaces the real path (no IO, nothing under the home folder)', () => {
    const home = os.homedir();
    const temp = path.join(os.tmpdir(), 'x', 'settings.json');
    const loc = resolveHooksLocation({
      env: { USERPROFILE: home, [SETTINGS_PATH_VARIABLE]: temp },
      isPackaged: false,
      resourcesPath: 'C:\\app\\resources',
      appPath: path.join(REPO_ROOT, 'apps', 'desktop'),
    });
    expect(loc.settingsPath).toBe(path.win32.normalize(temp));
    expect(loc.settingsSource).toBe('test_variable');
    expect(loc.settingsPath.startsWith(path.join(home, '.claude'))).toBe(false);
    expect(loc.binDir).toBe(REAL_BIN);
    expect(loc.binSource).toBe('monorepo');
  });

  it('packaged: the test variables are ignored, bin is <resources>\\hooks', () => {
    const loc = resolveHooksLocation({
      env: {
        CLAUDE_CONFIG_DIR: 'C:\\decoy\\claude',
        [SETTINGS_PATH_VARIABLE]: 'C:\\temp\\settings.json',
        ESCRITORIO_HOOKS_BIN_DIR: 'C:\\temp\\bin',
      },
      isPackaged: true,
      resourcesPath: 'C:\\Program Files\\Escritorio\\resources',
      appPath: 'C:\\Program Files\\Escritorio\\resources\\app.asar',
    });
    expect(loc.settingsPath).toBe('C:\\decoy\\claude\\settings.json');
    expect(loc.binDir).toBe('C:\\Program Files\\Escritorio\\resources\\hooks');
  });

  it('relative or UNC values of the variables are refused', () => {
    for (const bad of [
      'settings.json',
      '..\\x\\settings.json',
      '\\\\server\\share\\settings.json',
    ]) {
      expect(() =>
        resolveHooksLocation({
          env: { [SETTINGS_PATH_VARIABLE]: bad },
          isPackaged: false,
          resourcesPath: 'C:\\r',
          appPath: 'C:\\a',
        }),
      ).toThrow();
    }
  });

  it('with the variable set, a decoy home .claude\\settings.json is never touched by status/install/uninstall', async () => {
    const f = await fixture();
    const decoyHome = path.join(f.root, 'decoy-home');
    const decoy = path.join(decoyHome, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(decoy), { recursive: true });
    fs.writeFileSync(decoy, '{"decoy":true}\n');
    const before = fs.statSync(decoy);
    const loc = resolveHooksLocation({
      env: { USERPROFILE: decoyHome, [SETTINGS_PATH_VARIABLE]: f.settingsPath },
      isPackaged: false,
      resourcesPath: f.root,
      appPath: f.root,
    });
    const cfg = createHooksConfig(f.options({ settingsPath: loc.settingsPath }));
    await cfg.status();
    await cfg.install();
    await cfg.uninstall();
    const code = await runUninstallHooksMode({
      env: { USERPROFILE: decoyHome, [SETTINGS_PATH_VARIABLE]: f.settingsPath },
      isPackaged: false,
      resourcesPath: f.root,
      appPath: f.root,
      resolveDataDir: () => f.dataDir,
      print: () => undefined,
    });
    expect(code).toBe(0);
    const after = fs.statSync(decoy);
    expect(fs.readFileSync(decoy, 'utf8')).toBe('{"decoy":true}\n');
    expect(after.mtimeMs).toBe(before.mtimeMs);
    expect(fs.readdirSync(path.dirname(decoy))).toEqual(['settings.json']);
  });
});

describe('--escritorio-uninstall-hooks (SR-023)', () => {
  it('detects only the exact flag; any other argument is ignored', () => {
    expect(isUninstallHooksMode(['app.exe', '--escritorio-uninstall-hooks'])).toBe(true);
    expect(isUninstallHooksMode(['electron.exe', '.', '--x', '--escritorio-uninstall-hooks'])).toBe(
      true,
    );
    expect(isUninstallHooksMode(['app.exe', '--escritorio-uninstall-hooks=1'])).toBe(false);
    expect(isUninstallHooksMode(['app.exe', '--ESCRITORIO-UNINSTALL-HOOKS'])).toBe(false);
    expect(isUninstallHooksMode(['--escritorio-uninstall-hooks'])).toBe(false);
  });

  it('removes only our entries with a backup: exit 0; nothing to remove: exit 0; invalid settings: exit 1', async () => {
    const f = await fixture();
    await createHooksConfig(f.options()).install();
    const lines: string[] = [];
    const run = () =>
      runUninstallHooksMode({
        env: {
          [SETTINGS_PATH_VARIABLE]: f.settingsPath,
          CLAUDE_CONFIG_DIR: path.join(f.root, 'decoy'),
        },
        isPackaged: false,
        resourcesPath: f.root,
        appPath: f.root,
        resolveDataDir: () => f.dataDir,
        print: (l) => lines.push(l),
      });
    expect(await run()).toBe(0);
    expect(readSettings(f.settingsPath)).toEqual(USER_SETTINGS);
    expect(fs.readdirSync(path.join(f.dataDir, 'backups')).length).toBeGreaterThanOrEqual(2);
    expect(await run()).toBe(0);
    fs.writeFileSync(f.settingsPath, '[1,2');
    expect(await run()).toBe(1);
    expect(lines).toEqual([
      '[uninstall-hooks] OK removed=14',
      '[uninstall-hooks] OK nothing_to_remove',
      '[uninstall-hooks] FAILED SETTINGS_INVALID_JSON',
    ]);
    expect(lines.join('\n')).not.toContain(f.root);
  });

  it('as a child process (no window): exit code 0 then 1, output with codes only', async () => {
    const f = await fixture();
    await createHooksConfig(f.options()).install();
    const child = path.join(import.meta.dirname, 'uninstall-child.fixture.ts');
    const env = {
      SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
      LOCALAPPDATA: path.join(f.root, 'local'),
      [SETTINGS_PATH_VARIABLE]: f.settingsPath,
      CLAUDE_CONFIG_DIR: path.join(f.root, 'decoy'),
    };
    const ok = spawnSync(process.execPath, [child, '--escritorio-uninstall-hooks', '--unknown'], {
      env,
      windowsHide: true,
      timeout: 30_000,
      encoding: 'utf8',
    });
    expect(ok.status).toBe(0);
    expect(ok.stdout.trim()).toBe('[uninstall-hooks] OK removed=14');
    expect(ourCommands(readSettings(f.settingsPath))).toEqual([]);
    fs.writeFileSync(f.settingsPath, '{"a":1,"a":2}');
    const bad = spawnSync(process.execPath, [child, '--escritorio-uninstall-hooks'], {
      env,
      windowsHide: true,
      timeout: 30_000,
      encoding: 'utf8',
    });
    expect(bad.status).toBe(1);
    expect(bad.stderr.trim()).toBe('[uninstall-hooks] FAILED SETTINGS_DUPLICATE_KEY');
    expect(`${ok.stdout}${bad.stdout}${bad.stderr}`).not.toContain(f.root);
  }, 60_000);
});
