import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { dataDirsOf, ensureDataDirs, inspectDataDirs } from './data-dirs.ts';
import { realFs, type FsOps } from './fs-ops.ts';
import { buildHookConfig, writeHookConfig } from './hook-config.ts';
import { listNames, useTestEnv } from './test-utils/env.ts';

const env = useTestEnv();

describe('ensureDataDirs (MSIX, SR-012 folders only)', () => {
  it('creates spool, backups and logs, checks them and leaves no probe file', async () => {
    const e = env();
    const dirs = await ensureDataDirs({ dataDir: e.dataDir });
    expect(dirs).toEqual(dataDirsOf(e.dataDir));
    for (const folder of [dirs.spool, dirs.backups, dirs.logs]) {
      expect((await stat(folder)).isDirectory()).toBe(true);
      expect(await listNames(folder)).toEqual([]);
    }
    expect(await listNames(e.dataDir)).toEqual(['backups', 'logs', 'spool']);
  });

  it('is idempotent and keeps what is already in the folders', async () => {
    const e = env();
    await ensureDataDirs({ dataDir: e.dataDir });
    await writeFile(join(e.dataDir, 'spool', 'keep.jsonl'), 'x');
    await ensureDataDirs({ dataDir: e.dataDir });
    expect(await listNames(join(e.dataDir, 'spool'))).toEqual(['keep.jsonl']);
  });

  it('fails when a folder is really a file', async () => {
    const e = env();
    await ensureDataDirs({ dataDir: e.dataDir });
    const spool = join(e.dataDir, 'spool');
    await rm(spool, { recursive: true });
    await writeFile(spool, 'not a folder');
    await expect(ensureDataDirs({ dataDir: e.dataDir })).rejects.toMatchObject({
      code: 'DATA_DIRS_FAILED',
      path: spool,
    });
  });

  it('fails when the probe cannot be read back, and still removes the probe', async () => {
    const e = env();
    const fs: FsOps = {
      ...realFs,
      readFile: (path) =>
        path.includes('.probe-') ? Promise.resolve(new Uint8Array([1])) : realFs.readFile(path),
    };
    await expect(ensureDataDirs({ dataDir: e.dataDir, fs })).rejects.toMatchObject({
      code: 'DATA_DIRS_FAILED',
    });
    expect(await listNames(join(e.dataDir, 'spool'))).toEqual([]);
  });

  it('has no default: a relative dataDir is refused', async () => {
    await expect(ensureDataDirs({ dataDir: 'Escritorio' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('inspectDataDirs only looks', async () => {
    const e = env();
    expect((await inspectDataDirs(e.dataDir)).ok).toBe(false);
    await expect(stat(e.dataDir)).rejects.toMatchObject({ code: 'ENOENT' });
    await ensureDataDirs({ dataDir: e.dataDir });
    expect(await inspectDataDirs(e.dataDir)).toEqual({
      ok: true,
      spoolExists: true,
      backupsExists: true,
      logsExists: true,
    });
  });
});

describe('writeHookConfig', () => {
  const app = 'C:\\Users\\Ana\\AppData\\Local\\Programs\\Escritorio\\Escritorio.exe';
  const win = {
    binDir: 'C:\\Users\\Ana\\AppData\\Local\\Programs\\Escritorio\\resources\\hooks',
    hooksDir: 'C:\\Users\\Ana\\.abajur',
    appExePath: app,
  };

  it('has the exact shape the native hook reads (snapshot); USO-01: spool and key in <hooksDir>', () => {
    expect(buildHookConfig(win)).toEqual({
      schema_version: 1,
      spool_dir: 'C:\\Users\\Ana\\.abajur\\spool',
      key_file: 'C:\\Users\\Ana\\.abajur\\control\\ctl.key',
      pipe_name: 'escritorio-ctl',
      allowed_server_images: [app],
      connect_ms: 20,
      handshake_ms: 100,
      max_wait_ms: 570000,
    });
    expect(Object.keys(buildHookConfig(win))).toEqual([
      'schema_version',
      'spool_dir',
      'key_file',
      'pipe_name',
      'allowed_server_images',
      'connect_ms',
      'handshake_ms',
      'max_wait_ms',
    ]);
  });

  it('writes <binDir>\\escritorio-hook.json atomically', async () => {
    const e = env();
    const before = await listNames(e.binDir);
    const path = await writeHookConfig({
      binDir: e.binDir,
      hooksDir: e.hooksDir,
      appExePath: join(e.root, 'Escritorio.exe'),
      pipeName: 'escritorio-ctl',
      maxWaitMs: 30_000,
    });
    expect(path).toBe(join(e.binDir, 'escritorio-hook.json'));
    const written = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    expect(written.max_wait_ms).toBe(30000);
    expect(written.spool_dir).toBe(join(e.hooksDir, 'spool'));
    expect(written.key_file).toBe(join(e.hooksDir, 'control', 'ctl.key'));
    expect(written.allowed_server_images).toEqual([join(e.root, 'Escritorio.exe')]);
    expect(await listNames(e.binDir)).toEqual([...before, 'escritorio-hook.json'].sort());
  });

  it('validates maxWaitMs against timeout - 30 s (SR-037)', () => {
    expect(buildHookConfig({ ...win, maxWaitMs: 570_000 }).max_wait_ms).toBe(570000);
    for (const bad of [570_001, 600_000, 0, -1, 1.5, Number.NaN]) {
      expect(() => buildHookConfig({ ...win, maxWaitMs: bad })).toThrow(/maxWaitMs/);
    }
  });

  it('validates the pipe name and refuses relative paths', () => {
    expect(() => buildHookConfig({ ...win, pipeName: '..\\evil' })).toThrow(/pipeName/);
    expect(() => buildHookConfig({ ...win, appExePath: 'Escritorio.exe' })).toThrow(/absolute/);
    expect(() => buildHookConfig({ ...win, hooksDir: '.abajur' })).toThrow(/absolute/);
    // No silent fallback to the old field: without hooksDir the config cannot be built.
    const { hooksDir: _omitted, ...withoutHooksDir } = win;
    expect(() =>
      buildHookConfig(withoutHooksDir as unknown as Parameters<typeof buildHookConfig>[0]),
    ).toThrow(/hooksDir/);
  });
});
