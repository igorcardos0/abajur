import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { HOOK_CONFIG_FILE, readHookConfig } from './hook-config.ts';
import { install, reconcileHookConfig, status, type ReconcileOptions } from './installer.ts';
import { verifyManifest } from './manifest.ts';
import { listNames } from './test-utils/env.ts';
import { useInstallFixture } from './test-utils/install-fixture.ts';

/**
 * USO-01: install/status with `<hooksDir>` (`%USERPROFILE%\.abajur`) and `reconcileHookConfig`, the start-up repair
 * of `escritorio-hook.json` (USO-12: the update of the app removes it). Temporary folders only.
 */

const fx = useInstallFixture();

const configPath = (): string => join(fx.env().binDir, HOOK_CONFIG_FILE);
const manifestPath = (): string => join(fx.env().binDir, 'manifest.json');

async function sha(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

function reconcileOptions(over: Partial<ReconcileOptions> = {}): ReconcileOptions {
  const { backupDir: _backup, now: _now, ...rest } = fx.base(true);
  return { ...rest, ...over };
}

function statusOptions() {
  const e = fx.env();
  return {
    settingsPath: e.settingsPath,
    binDir: e.binDir,
    dataDir: e.dataDir,
    hooksDir: e.hooksDir,
    controlEnabled: true,
  };
}

const LINE = (code: string): string =>
  `{"schema_version":1,"ts":"2026-10-28T21:00:01.123Z","hook":"observe","code":"${code}","version":"0.1.0"}\n`;

/** The configuration of the versions before USO-01: spool and key under `<dataDir>`. */
async function writeOldConfig(): Promise<void> {
  const e = fx.env();
  await writeFile(
    configPath(),
    `${JSON.stringify(
      {
        schema_version: 1,
        spool_dir: join(e.dataDir, 'spool'),
        key_file: join(e.dataDir, 'ctl.key'),
        pipe_name: 'escritorio-ctl',
        allowed_server_images: [fx.appExe()],
        connect_ms: 20,
        handshake_ms: 100,
        max_wait_ms: 570000,
      },
      null,
      2,
    )}\n`,
  );
}

describe('install with hooksDir (USO-01)', () => {
  it('creates <hooksDir> and its folders, points the configuration at them, status says so', async () => {
    const e = fx.env();
    const result = await install(fx.base(true));
    expect(await listNames(e.hooksDir)).toEqual(['control', 'diag', 'spool']);
    expect(await listNames(join(e.hooksDir, 'spool'))).toEqual([]);
    const read = await readHookConfig(e.binDir);
    expect(read.ok && read.config.spool_dir).toBe(join(e.hooksDir, 'spool'));
    expect(read.ok && read.config.key_file).toBe(join(e.hooksDir, 'control', 'ctl.key'));
    expect(result.status).toMatchObject({
      state: 'instalado_integro',
      hooksDirsOk: true,
      dataDirsOk: true,
      hookConfig: 'current',
      inactiveReasons: [],
    });
  });

  it('archives the failures the hooks recorded (the user just fixed their cause)', async () => {
    const e = fx.env();
    const diag = join(e.hooksDir, 'diag');
    await mkdir(diag, { recursive: true });
    await writeFile(join(diag, 'observe.jsonl'), LINE('config-absent'));
    await writeFile(join(diag, 'ctl.1.jsonl'), LINE('x'));
    await install(fx.base(true));
    expect(await readdir(diag)).toEqual(['ctl.resolved.jsonl', 'observe.resolved.jsonl']);
  });

  it('a junction as <hooksDir>: HOOKS_DIR_UNSAFE before the configuration and the settings are written', async () => {
    const e = fx.env();
    await writeFile(e.settingsPath, '{"model":"m"}');
    const outside = join(e.root, 'outside');
    await mkdir(outside);
    await mkdir(join(e.root, 'home'));
    await symlink(outside, e.hooksDir, 'junction');
    await expect(install(fx.base(true))).rejects.toMatchObject({ code: 'HOOKS_DIR_UNSAFE' });
    expect(await readFile(e.settingsPath, 'utf8')).toBe('{"model":"m"}');
    await expect(stat(configPath())).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readdir(outside)).toEqual([]);
    expect(await listNames(e.backupDir)).toEqual([]);
  });

  it('<hooksDir> that cannot be created: DATA_DIRS_FAILED, settings untouched', async () => {
    const e = fx.env();
    await writeFile(e.settingsPath, '{"model":"m"}');
    const blocker = join(e.root, 'blocker');
    await writeFile(blocker, 'file, not folder');
    await expect(
      install({ ...fx.base(true), hooksDir: join(blocker, '.abajur') }),
    ).rejects.toMatchObject({ code: 'DATA_DIRS_FAILED' });
    expect(await readFile(e.settingsPath, 'utf8')).toBe('{"model":"m"}');
  });
});

describe('status with hooksDir (USO-01)', () => {
  it('hooks_dir_unsafe when a folder of <hooksDir> became a junction; the spool of <hooksDir> decides spool_ausente', async () => {
    const e = fx.env();
    await install(fx.base(true));
    await rm(join(e.hooksDir, 'diag'), { recursive: true });
    const outside = join(e.root, 'outside');
    await mkdir(outside);
    await symlink(outside, join(e.hooksDir, 'diag'), 'junction');
    const result = await status(statusOptions());
    expect(result.inactiveReasons).toEqual(['hooks_dir_unsafe']);
    expect(result.hooksDirsOk).toBe(false);
    await rm(join(e.hooksDir, 'spool'), { recursive: true });
    expect((await status(statusOptions())).inactiveReasons).toEqual([
      'spool_ausente',
      'hooks_dir_unsafe',
    ]);
  });

  it('hookConfig: current, missing, stale_paths, invalid', async () => {
    await install(fx.base(true));
    expect((await status(statusOptions())).hookConfig).toBe('current');
    await writeOldConfig();
    expect((await status(statusOptions())).hookConfig).toBe('stale_paths');
    await writeFile(configPath(), '{"schema_version":1,"spool_dir":"C:\\\\x","extra":1}');
    expect((await status(statusOptions())).hookConfig).toBe('invalid');
    await rm(configPath());
    expect((await status(statusOptions())).hookConfig).toBe('missing');
    // Only spool_dir (key_file left to the defaults of the hooks): not the expected paths.
    await writeFile(
      configPath(),
      JSON.stringify({ schema_version: 1, spool_dir: join(fx.env().hooksDir, 'spool') }),
    );
    expect((await status(statusOptions())).hookConfig).toBe('stale_paths');
  });
});

describe('reconcileHookConfig (USO-01, USO-12)', () => {
  /** Runs reconcile and proves `settings.json` and the backups did not change. */
  async function reconcileUntouched(options = reconcileOptions()) {
    const e = fx.env();
    const before = await sha(e.settingsPath).catch(() => null);
    const backups = await listNames(e.backupDir);
    const result = await reconcileHookConfig(options);
    expect(await sha(e.settingsPath).catch(() => null)).toBe(before);
    expect(await listNames(e.backupDir)).toEqual(backups);
    return result;
  }

  it('not_installed: no settings.json, or one without our entries; nothing is written', async () => {
    const e = fx.env();
    expect(await reconcileUntouched()).toEqual({ outcome: 'not_installed' });
    await writeFile(
      e.settingsPath,
      '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"x"}]}]}}',
    );
    expect(await reconcileUntouched()).toEqual({ outcome: 'not_installed' });
    await expect(stat(configPath())).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(e.hooksDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('settings_unreadable: nothing is written', async () => {
    await install(fx.base(true));
    await rm(configPath());
    await writeFile(fx.env().settingsPath, '{ "hooks": {}, }');
    expect(await reconcileUntouched()).toEqual({ outcome: 'settings_unreadable' });
    await expect(stat(configPath())).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('up_to_date right after install; a different image list does not count', async () => {
    await install(fx.base(true));
    const config = await sha(configPath());
    const manifest = await sha(manifestPath());
    expect(await reconcileUntouched()).toEqual({ outcome: 'up_to_date' });
    const otherApp = join(fx.env().root, 'Outro', 'Escritorio.exe');
    expect(await reconcileUntouched(reconcileOptions({ appExePath: otherApp }))).toEqual({
      outcome: 'up_to_date',
    });
    expect(await sha(configPath())).toBe(config);
    expect(await sha(manifestPath())).toBe(manifest);
  });

  it('rewritten (missing): the update removed only the configuration; the manifest still lists it', async () => {
    await install(fx.base(true));
    const config = await readFile(configPath());
    await rm(configPath());
    expect(await reconcileUntouched()).toEqual({ outcome: 'rewritten', previous: 'missing' });
    expect(Buffer.compare(await readFile(configPath()), config)).toBe(0);
    expect((await verifyManifest({ binDir: fx.env().binDir })).ok).toBe(true);
    expect((await status(statusOptions())).state).toBe('instalado_integro');
  });

  it('rewritten (missing): the update also put back the build manifest (no entry for the configuration)', async () => {
    const buildManifest = await readFile(manifestPath());
    await install(fx.base(true));
    await rm(configPath());
    await writeFile(manifestPath(), buildManifest);
    expect(await reconcileUntouched()).toEqual({ outcome: 'rewritten', previous: 'missing' });
    const manifest = JSON.parse(await readFile(manifestPath(), 'utf8')) as {
      files: Record<string, unknown>;
    };
    expect(Object.keys(manifest.files)).toContain(HOOK_CONFIG_FILE);
    expect((await verifyManifest({ binDir: fx.env().binDir })).ok).toBe(true);
  });

  it('rewritten (stale_paths): the configuration of the versions before USO-01 now points at <hooksDir>', async () => {
    const e = fx.env();
    await install(fx.base(true));
    await writeOldConfig();
    expect(await reconcileUntouched()).toEqual({ outcome: 'rewritten', previous: 'stale_paths' });
    const read = await readHookConfig(e.binDir);
    expect(read.ok && read.config.spool_dir).toBe(join(e.hooksDir, 'spool'));
    expect(read.ok && read.config.key_file).toBe(join(e.hooksDir, 'control', 'ctl.key'));
    expect((await verifyManifest({ binDir: e.binDir })).ok).toBe(true);
    expect(await reconcileUntouched()).toEqual({ outcome: 'up_to_date' });
  });

  it('rewritten (invalid), and the failures of the hooks are archived', async () => {
    const e = fx.env();
    await install(fx.base(true));
    await writeFile(configPath(), 'not json');
    await writeFile(join(e.hooksDir, 'diag', 'observe.jsonl'), LINE('config-ignored'));
    expect(await reconcileUntouched()).toEqual({ outcome: 'rewritten', previous: 'invalid' });
    expect(await readdir(join(e.hooksDir, 'diag'))).toEqual(['observe.resolved.jsonl']);
  });

  it('rewritten creates <hooksDir> when it is gone', async () => {
    const e = fx.env();
    await install(fx.base(true));
    await rm(e.hooksDir, { recursive: true });
    await rm(configPath());
    expect(await reconcileUntouched()).toEqual({ outcome: 'rewritten', previous: 'missing' });
    expect(await listNames(e.hooksDir)).toEqual(['control', 'diag', 'spool']);
  });

  it('binaries_unverified: a tampered executable; nothing written', async () => {
    const e = fx.env();
    await install(fx.base(true));
    await rm(configPath());
    await writeFile(join(e.binDir, 'escritorio-hook.exe'), 'tampered');
    expect(await reconcileUntouched()).toEqual({ outcome: 'binaries_unverified' });
    await expect(stat(configPath())).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('hooks_dir_unsafe: <hooksDir> became a junction; nothing written', async () => {
    const e = fx.env();
    await install(fx.base(true));
    await writeOldConfig();
    const old = await sha(configPath());
    await rm(e.hooksDir, { recursive: true });
    const outside = join(e.root, 'outside');
    await mkdir(outside);
    await symlink(outside, e.hooksDir, 'junction');
    expect(await reconcileUntouched()).toEqual({ outcome: 'hooks_dir_unsafe' });
    expect(await sha(configPath())).toBe(old);
    expect(await readdir(outside)).toEqual([]);
  });

  it('skipManifest writes only the file', async () => {
    await install(fx.base(true));
    await rm(configPath());
    const manifest = await sha(manifestPath());
    expect(await reconcileUntouched(reconcileOptions({ skipManifest: true }))).toEqual({
      outcome: 'rewritten',
      previous: 'missing',
    });
    expect(await sha(manifestPath())).toBe(manifest);
    expect((await readHookConfig(fx.env().binDir)).ok).toBe(true);
  });

  it('bad arguments are refused before anything is read', async () => {
    await expect(
      reconcileHookConfig(reconcileOptions({ hooksDir: '.abajur' })),
    ).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    await expect(
      reconcileHookConfig(reconcileOptions({ maxWaitMs: 570_001 })),
    ).rejects.toMatchObject({ code: 'HOOK_CONFIG_INVALID' });
  });
});
