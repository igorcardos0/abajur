// Hooks configuration of the main against temporary folders only: a temporary settings.json, a bin folder with copies of
// the executables and a manifest made by `createManifest`, a temporary data folder. The real ~/.claude is never used:
// one test points USERPROFILE at a decoy folder and proves it is never touched while the test variable is set.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ProblemSchema } from '@escritorio/contracts';
import { HooksInstallError, createManifest, HOOK_CONFIG_FILE } from '@escritorio/hooks';

import {
  HOOKS_BIN_DIR_VARIABLE,
  SETTINGS_PATH_VARIABLE,
  createHooksConfig,
  hooksProblem,
  isUninstallHooksMode,
  resolveHooksLocation,
  runUninstallHooksMode,
  type HooksConfigOptions,
} from './index.ts';
import { pinnedHookBinDir } from '../ingest/test-support.ts';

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
  /** USO-01: `%USERPROFILE%\.abajur` of the test. */
  readonly hooksDir: string;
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
    // QA-122: the copy pinned by the globalSetup, not the target/ another front may be rebuilding.
    const real = path.join(pinnedHookBinDir(), exe);
    if (fs.existsSync(real)) fs.copyFileSync(real, path.join(binDir, exe));
    else fs.writeFileSync(path.join(binDir, exe), `fake ${exe}`);
  }
  await createManifest({ binDir, version: '0.0.0-test' });
  const appExe = path.join(root, 'app', 'Escritorio.exe');
  fs.mkdirSync(path.dirname(appExe));
  fs.writeFileSync(appExe, 'app');
  const dataDir = path.join(root, 'local', 'Escritorio');
  const hooksDir = path.join(root, 'home', '.abajur');
  const warnings: string[] = [];
  return {
    root,
    settingsPath,
    binDir,
    dataDir,
    hooksDir,
    appExe,
    warnings,
    options: (over = {}) => ({
      settingsPath,
      binDir,
      dataDir,
      hooksDir,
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
    // USO-01: the hooks write to <hooksDir> (outside the AppData that MSIX virtualises).
    for (const sub of ['spool', 'control', 'diag'])
      expect(fs.existsSync(path.join(f.hooksDir, sub))).toBe(true);
    const config = JSON.parse(fs.readFileSync(path.join(f.binDir, HOOK_CONFIG_FILE), 'utf8')) as {
      allowed_server_images: string[];
      spool_dir: string;
    };
    expect(config.allowed_server_images).toEqual([f.appExe]);
    expect(config.spool_dir).toBe(path.join(f.hooksDir, 'spool'));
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

  it('L-05: a tampered executable makes the status broken on the next call; without a copy to repair from, install refuses with HOOKS_BINARIES_TAMPERED, no path', async () => {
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
    expect(r.error.code).toBe('HOOKS_BINARIES_TAMPERED');
    expect(r.error.errors?.[0]?.code).toBe('EXECUTABLE_TAMPERED');
    expect(JSON.stringify(r.error)).not.toContain(f.root);
    expect(f.warnings).toContain('install_failed:EXECUTABLE_TAMPERED');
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

describe('HOOKS_BINARIES_MISSING (O2-BE-03e.1, P-6)', () => {
  /** A bin folder like `target/release` before `make-manifest`: the executables, no manifest.json. */
  async function withoutManifest(): Promise<Fixture> {
    const f = await fixture();
    fs.rmSync(path.join(f.binDir, 'manifest.json'));
    return f;
  }

  it('no manifest.json: preview and install answer HOOKS_BINARIES_MISSING (412), MANIFEST_MISSING, settings untouched', async () => {
    const f = await withoutManifest();
    const before = fs.readFileSync(f.settingsPath, 'utf8');
    const cfg = createHooksConfig(f.options());
    for (const r of [await cfg.preview('install'), await cfg.install()]) {
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      expect(r.error.code).toBe('HOOKS_BINARIES_MISSING');
      expect(r.error.status).toBe(412);
      expect(r.error.errors).toEqual([
        { path: 'hooks', code: 'MANIFEST_MISSING', message: expect.any(String) as string },
      ]);
      expect(ProblemSchema.safeParse(r.error).success).toBe(true);
    }
    expect(fs.readFileSync(f.settingsPath, 'utf8')).toBe(before);
    expect(fs.existsSync(path.join(f.dataDir, 'backups'))).toBe(false);
    expect(f.warnings).toEqual([
      'preview_failed:MANIFEST_MISSING',
      'install_failed:MANIFEST_MISSING',
    ]);
    // status keeps its contract: the same condition is the `executable_missing` issue.
    const s = await cfg.status();
    expect(s.ok && s.data.issues).toEqual(['executable_missing']);
  });

  it('a corrupt manifest.json is treated as a missing manifest', async () => {
    const f = await fixture();
    fs.writeFileSync(path.join(f.binDir, 'manifest.json'), '{ not json');
    const r = await createHooksConfig(f.options()).preview('install');
    expect(!r.ok && r.error.code).toBe('HOOKS_BINARIES_MISSING');
    expect(!r.ok && r.error.errors?.[0]?.code).toBe('MANIFEST_MISSING');
  });

  it('an executable that is gone (listed in the manifest) => EXECUTABLE_MISSING', async () => {
    const f = await fixture();
    fs.rmSync(path.join(f.binDir, 'escritorio-hook-ctl.exe'));
    const cfg = createHooksConfig(f.options());
    for (const r of [await cfg.preview('install'), await cfg.install()]) {
      expect(!r.ok && r.error.code).toBe('HOOKS_BINARIES_MISSING');
      expect(!r.ok && r.error.errors?.[0]?.code).toBe('EXECUTABLE_MISSING');
    }
  });

  it('an executable that the manifest does not list => EXECUTABLE_MISSING', async () => {
    const f = await fixture();
    const file = path.join(f.binDir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      files: Record<string, unknown>;
    };
    delete manifest.files['escritorio-hook.exe'];
    fs.writeFileSync(file, JSON.stringify(manifest));
    const r = await createHooksConfig(f.options()).install();
    expect(!r.ok && r.error.errors?.[0]?.code).toBe('EXECUTABLE_MISSING');
  });

  it('a wrong hash is never CONFLICT (QA-210): HOOKS_BINARIES_TAMPERED with the reinstall text', async () => {
    const f = await fixture();
    fs.appendFileSync(path.join(f.binDir, 'escritorio-hook.exe'), 'tampered');
    const r = await createHooksConfig(f.options()).install();
    expect(!r.ok && r.error.code).toBe('HOOKS_BINARIES_TAMPERED');
    expect(!r.ok && r.error.status).toBe(412);
    expect(!r.ok && r.error.detail).toContain('Reinstale o');
    expect(!r.ok && r.error.errors?.[0]?.code).toBe('EXECUTABLE_TAMPERED');
  });

  it('uninstall does not need the executables', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    expect((await cfg.install()).ok).toBe(true);
    fs.rmSync(path.join(f.binDir, 'manifest.json'));
    expect((await cfg.preview('uninstall')).ok).toBe(true);
    expect((await cfg.uninstall()).ok).toBe(true);
  });

  it('the detail differs when packaged and in development, has no absolute path and is a valid Problem', async () => {
    const f = await withoutManifest();
    const dev = await createHooksConfig(f.options({ packaged: false })).install();
    const packaged = await createHooksConfig(f.options({ packaged: true })).install();
    const unset = await createHooksConfig(f.options()).install();
    if (dev.ok || packaged.ok || unset.ok) throw new Error('expected failures');
    expect(packaged.error.detail).toBe(
      'Os programas dos hooks não foram encontrados nesta instalação. Reinstale o Abajur.',
    );
    for (const text of [
      'pnpm --filter @escritorio/hooks build:native',
      'node packages/hooks/scripts/make-manifest.mjs packages/hooks/native/target/release',
      'pnpm --filter @escritorio/desktop stage:hooks',
      'ESCRITORIO_HOOKS_BIN_DIR',
    ]) {
      expect(dev.error.detail).toContain(text);
      expect(packaged.error.detail).not.toContain(text);
    }
    expect(unset.error.detail).toBe(dev.error.detail);
    for (const p of [dev.error, packaged.error]) {
      expect(ProblemSchema.safeParse(p).success).toBe(true);
      expect(p.detail?.length).toBeLessThanOrEqual(1000);
      expect(JSON.stringify(p)).not.toContain(f.root);
      expect(JSON.stringify(p)).not.toMatch(/[A-Za-z]:[\\/]/);
    }
  });

  it('a MANIFEST_MISSING thrown by the package anyway (race) maps to the same problem', () => {
    const thrown = new HooksInstallError('MANIFEST_MISSING', 'x', { path: 'C:\\secret\\m' });
    const p = hooksProblem(thrown, { packaged: true });
    expect(p.code).toBe('HOOKS_BINARIES_MISSING');
    expect(p.errors?.[0]?.code).toBe('MANIFEST_MISSING');
    expect(ProblemSchema.safeParse(p).success).toBe(true);
    expect(JSON.stringify(p)).not.toContain('secret');
    // A hash mismatch is HOOKS_BINARIES_TAMPERED since QA-210; the other integrity codes keep CONFLICT.
    expect(hooksProblem(new HooksInstallError('MANIFEST_VERIFICATION_FAILED', 'x')).code).toBe(
      'HOOKS_BINARIES_TAMPERED',
    );
    expect(hooksProblem(new HooksInstallError('MANIFEST_UPDATE_FAILED', 'x')).code).toBe(
      'CONFLICT',
    );
  });
});

describe('hooks location in development: variable -> staged -> monorepo (O2-BE-03e.1)', () => {
  const appPath = path.join(REPO_ROOT, 'apps', 'desktop');
  const staged = path.join(appPath, 'release', 'resources', 'hooks');
  const base = { isPackaged: false, resourcesPath: 'C:\\r', appPath } as const;
  const settingsEnv = { [SETTINGS_PATH_VARIABLE]: path.join(os.tmpdir(), 's.json') };

  it('uses the staged folder when it has manifest.json (the injected check sees the manifest path)', () => {
    const seen: string[] = [];
    const loc = resolveHooksLocation({
      ...base,
      env: settingsEnv,
      exists: (file) => {
        seen.push(file);
        return true;
      },
    });
    expect(loc.binDir).toBe(staged);
    expect(loc.binSource).toBe('staged');
    expect(seen).toEqual([path.join(staged, 'manifest.json')]);
  });

  it('falls back to target/release when the staged folder is absent, or no check is given (pure)', () => {
    const absent = resolveHooksLocation({ ...base, env: settingsEnv, exists: () => false });
    const pure = resolveHooksLocation({ ...base, env: settingsEnv });
    for (const loc of [absent, pure]) {
      expect(loc.binDir).toBe(REAL_BIN);
      expect(loc.binSource).toBe('monorepo');
    }
  });

  it('ESCRITORIO_HOOKS_BIN_DIR wins over the staged folder; packaged ignores staged', () => {
    const bin = path.join(os.tmpdir(), 'bin');
    const withVariable = resolveHooksLocation({
      ...base,
      env: { ...settingsEnv, [HOOKS_BIN_DIR_VARIABLE]: bin },
      exists: () => true,
    });
    expect(withVariable.binDir).toBe(path.win32.normalize(bin));
    expect(withVariable.binSource).toBe('variable');
    const packaged = resolveHooksLocation({
      ...base,
      isPackaged: true,
      resourcesPath: 'C:\\Program Files\\Abajur\\resources',
      env: { CLAUDE_CONFIG_DIR: 'C:\\c' },
      exists: () => true,
    });
    expect(packaged.binSource).toBe('packaged');
  });

  it('with real temporary folders: the staged folder only counts with manifest.json', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-staged-'));
    dirs.push(root);
    const app = path.join(root, 'apps', 'desktop');
    const dir = path.join(app, 'release', 'resources', 'hooks');
    fs.mkdirSync(dir, { recursive: true });
    const input = {
      ...base,
      appPath: app,
      env: { [SETTINGS_PATH_VARIABLE]: path.join(root, 's.json') },
      exists: fs.existsSync,
    };
    expect(resolveHooksLocation(input).binSource).toBe('monorepo');
    fs.writeFileSync(path.join(dir, 'manifest.json'), '{}');
    expect(resolveHooksLocation(input).binDir).toBe(dir);
  });
});

describe('QA-210: "Reparar hooks" over a tampered executable repairs from the app copy or explains', () => {
  /** A pristine copy of the fixture's executables with its own manifest: what ships with the app. */
  async function appCopy(f: Fixture): Promise<string> {
    const source = path.join(f.root, 'app-hooks');
    fs.mkdirSync(source);
    for (const exe of EXES) fs.copyFileSync(path.join(f.binDir, exe), path.join(source, exe));
    await createManifest({ binDir: source, version: '0.0.0-test' });
    return source;
  }

  it('restores the installed executables from the app copy and ends "installed" (status re-verified)', async () => {
    const f = await fixture();
    const sourceDir = await appCopy(f);
    const cfg = createHooksConfig(f.options({ sourceDir }));
    expect((await cfg.install()).ok).toBe(true);
    const original = fs.readFileSync(path.join(f.binDir, 'escritorio-hook.exe'));
    fs.appendFileSync(path.join(f.binDir, 'escritorio-hook.exe'), Buffer.from([0]));
    expect((await cfg.status()).ok && (await cfg.status())).toMatchObject({
      data: { state: 'broken', issues: ['executable_hash_mismatch'] },
    });
    // The dialog's preview is allowed (the repair is possible).
    expect((await cfg.preview('install')).ok).toBe(true);
    const r = await cfg.install();
    expect(r.ok).toBe(true);
    expect(fs.readFileSync(path.join(f.binDir, 'escritorio-hook.exe')).equals(original)).toBe(true);
    expect(await cfg.status()).toEqual({
      ok: true,
      data: { state: 'installed', version: '0.0.0-test', issues: [] },
    });
    expect(f.warnings).toContain('install_repaired_binaries');
    // No temporary file left next to the executables; the source is untouched.
    expect(fs.readdirSync(f.binDir).some((n) => n.endsWith('.repair-tmp'))).toBe(false);
    expect(fs.readFileSync(path.join(sourceDir, 'escritorio-hook.exe')).equals(original)).toBe(
      true,
    );
  });

  it('a size change (truncated executable) is repaired too', async () => {
    const f = await fixture();
    const sourceDir = await appCopy(f);
    const cfg = createHooksConfig(f.options({ sourceDir }));
    await cfg.install();
    fs.writeFileSync(path.join(f.binDir, 'escritorio-hook-ctl.exe'), 'x');
    expect((await cfg.install()).ok).toBe(true);
    expect((await cfg.status()).ok && (await cfg.status())).toMatchObject({
      data: { state: 'installed' },
    });
  });

  it('the app copy is tampered too: HOOKS_BINARIES_TAMPERED (SOURCE_TAMPERED) before the dialog, nothing copied, settings untouched', async () => {
    const f = await fixture();
    const sourceDir = await appCopy(f);
    const cfg = createHooksConfig(f.options({ sourceDir }));
    await cfg.install();
    const settingsBefore = fs.readFileSync(f.settingsPath, 'utf8');
    fs.appendFileSync(path.join(f.binDir, 'escritorio-hook.exe'), 'tampered');
    fs.appendFileSync(path.join(sourceDir, 'escritorio-hook.exe'), 'tampered-too');
    const tamperedBytes = fs.readFileSync(path.join(f.binDir, 'escritorio-hook.exe'));
    const preview = await cfg.preview('install');
    const r = await cfg.install();
    for (const result of [preview, r]) {
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error.code).toBe('HOOKS_BINARIES_TAMPERED');
      expect(result.error.title).toBe('Os programas dos hooks foram alterados');
      expect(result.error.errors?.[0]?.code).toBe('SOURCE_TAMPERED');
      expect(ProblemSchema.safeParse(result.error).success).toBe(true);
      expect(JSON.stringify(result.error)).not.toContain(f.root);
    }
    expect(fs.readFileSync(path.join(f.binDir, 'escritorio-hook.exe')).equals(tamperedBytes)).toBe(
      true,
    );
    expect(fs.readFileSync(f.settingsPath, 'utf8')).toBe(settingsBefore);
  });

  it('packaged (the app copy is the installed one): HOOKS_BINARIES_TAMPERED, reinstall text without commands', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options({ sourceDir: f.binDir, packaged: true }));
    await cfg.install();
    fs.appendFileSync(path.join(f.binDir, 'escritorio-hook.exe'), 'tampered');
    const r = await cfg.preview('install');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('HOOKS_BINARIES_TAMPERED');
    expect(r.error.errors?.[0]?.code).toBe('EXECUTABLE_TAMPERED');
    expect(r.error.detail).toContain('Reinstale o');
    expect(r.error.detail).not.toContain('pnpm');
  });

  it('a MANIFEST_VERIFICATION_FAILED thrown by the package anyway maps to HOOKS_BINARIES_TAMPERED, never CONFLICT', () => {
    const p = hooksProblem(new HooksInstallError('MANIFEST_VERIFICATION_FAILED', 'C:\\x\\bin'));
    expect(p.code).toBe('HOOKS_BINARIES_TAMPERED');
    expect(p.status).toBe(412);
    expect(JSON.stringify(p)).not.toContain('C:');
  });

  it('location: with ESCRITORIO_HOOKS_BIN_DIR the source is the staged copy (or the monorepo one); otherwise binDir itself', () => {
    const appPath = path.join(REPO_ROOT, 'apps', 'desktop');
    const staged = path.join(appPath, 'release', 'resources', 'hooks');
    const base = { isPackaged: false, resourcesPath: 'C:\\r', appPath } as const;
    const env = {
      [SETTINGS_PATH_VARIABLE]: path.join(os.tmpdir(), 's.json'),
      [HOOKS_BIN_DIR_VARIABLE]: path.join(os.tmpdir(), 'sandbox-bin'),
    };
    expect(resolveHooksLocation({ ...base, env, exists: () => true }).sourceDir).toBe(staged);
    expect(resolveHooksLocation({ ...base, env, exists: () => false }).sourceDir).toBe(REAL_BIN);
    const monorepo = resolveHooksLocation({
      ...base,
      env: { [SETTINGS_PATH_VARIABLE]: env[SETTINGS_PATH_VARIABLE] },
    });
    expect(monorepo.sourceDir).toBe(monorepo.binDir);
    const packaged = resolveHooksLocation({
      ...base,
      isPackaged: true,
      resourcesPath: 'C:\\Program Files\\Abajur\\resources',
      env: { CLAUDE_CONFIG_DIR: 'C:\\c' },
    });
    expect(packaged.sourceDir).toBe(packaged.binDir);
  });
});
