import { readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { isBackupFileName, listBackups } from './backup.ts';
import { HooksInstallError } from './errors.ts';
import { realFs, type FsOps } from './fs-ops.ts';
import { HOOK_CONFIG_FILE } from './hook-config.ts';
import { dryRun, install, status, uninstall } from './installer.ts';
import { collectOurEntries } from './ours.ts';
import { LF2, formatJson } from './test-utils/format.ts';
import {
  afterOurRenameFs,
  errno,
  lyingReadBackFs,
  useInstallFixture,
} from './test-utils/install-fixture.ts';

/**
 * Refusals of the post-write verification (SR-019, SEC-015), one test per reason, and the other failure paths of the
 * transaction. The user's `settings.json` is a temporary file; every test says what is left on disk.
 */

const fixture = useInstallFixture();
const { env, base, readSettings } = fixture;

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

async function failure(promise: Promise<unknown>): Promise<HooksInstallError> {
  const error = await promise.then(
    () => undefined,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(HooksInstallError);
  return error as HooksInstallError;
}

/** A settings file with protected keys and a user preference, in the canonical layout. */
const ORIGINAL = {
  permissions: { deny: ['Bash(rm:*)'], allow: ['Read'] },
  env: { MY_VAR: 'a' },
  model: 'user-model',
};

describe('post-write verification: why a read-back is refused (SR-019)', () => {
  it('"the file disappeared after the write": somebody deletes the file; the backup keeps the previous bytes', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    const error = await failure(
      install({ ...base(), fs: afterOurRenameFs(e.settingsPath, (path) => unlink(path)) }),
    );
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expect(error.message).toContain('(the file disappeared after the write)');
    expect(error.message).toContain('the file no longer exists');
    expect(error.message).toContain('it was not rolled back');
    await expect(stat(e.settingsPath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(error.backupPath).toBeDefined();
    expect(Buffer.compare(await readFile(error.backupPath ?? ''), original)).toBe(0);
  });

  it('"the written file does not parse": the other writer\'s broken file is left alone', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    const broken = '{ "half": ';
    const error = await failure(
      install({
        ...base(),
        fs: afterOurRenameFs(e.settingsPath, (path) => writeFile(path, broken)),
      }),
    );
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expect(error.message).toContain('(the written file does not parse (SETTINGS_INVALID_JSON))');
    expect(error.message).toContain('the current content cannot be parsed, so it was left alone');
    expect(await readFile(e.settingsPath, 'utf8')).toBe(broken);
    expect(Buffer.compare(await readFile(error.backupPath ?? ''), original)).toBe(0);
  });

  it('"the written file is empty": an emptied file is left alone and the backup keeps the previous bytes', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    const error = await failure(
      install({ ...base(), fs: afterOurRenameFs(e.settingsPath, (path) => writeFile(path, '')) }),
    );
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expect(error.message).toContain('(the written file is empty)');
    expect(error.message).toContain('the current file is empty');
    expect((await readFile(e.settingsPath)).length).toBe(0);
    expect(Buffer.compare(await readFile(error.backupPath ?? ''), original)).toBe(0);
  });

  it('"protected keys changed": our entries are withdrawn and the permissions come back as they were', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    // The read-back shows the permissions with a deny rule less: a disk or a writer that touched a protected key.
    const lying = lyingReadBackFs(e.settingsPath, (real) => {
      const value = JSON.parse(text(real)) as { permissions: { deny: string[] } };
      value.permissions.deny = [];
      return new TextEncoder().encode(JSON.stringify(value));
    });
    const error = await failure(install({ ...base(), fs: lying }));
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expect(error.message).toContain('(protected keys changed)');
    expect(error.message).toContain('were withdrawn from the current content');
    const current = await readSettings();
    expect(collectOurEntries(current)).toEqual([]);
    expect(current).toEqual(ORIGINAL);
    // Withdrawing our entries gives the previous layout back, byte for byte.
    expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
    expect(Buffer.compare(await readFile(error.backupPath ?? ''), original)).toBe(0);
  });

  it('"the rest of the file is not equal to the previous one": a changed preference is detected too', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    const lying = lyingReadBackFs(e.settingsPath, (real) => {
      const value = JSON.parse(text(real)) as { model: string };
      value.model = 'someone-else';
      return new TextEncoder().encode(JSON.stringify(value));
    });
    const error = await failure(install({ ...base(), fs: lying }));
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expect(error.message).toContain('(the rest of the file is not equal to the previous one)');
    const current = await readSettings();
    expect(collectOurEntries(current)).toEqual([]);
    expect(current).toEqual(ORIGINAL);
    expect(Buffer.compare(await readFile(error.backupPath ?? ''), original)).toBe(0);
  });

  it('"our entries are not as expected": the read-back without our entries is refused', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    const lying = lyingReadBackFs(e.settingsPath, () => new TextEncoder().encode('{}'));
    const error = await failure(install({ ...base(), fs: lying }));
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expect(error.message).toContain('(our entries are not as expected)');
    expect(collectOurEntries(await readSettings())).toEqual([]);
  });
});

describe('failures before the settings file is written', () => {
  it('a hooks block of the wrong type stops the install, names the file and leaves it untouched', async () => {
    const e = env();
    const original = formatJson({ hooks: 'not an object', model: 'm' }, LF2);
    await writeFile(e.settingsPath, original);
    const error = await failure(install(base()));
    expect(error.code).toBe('SETTINGS_HOOKS_SHAPE_INVALID');
    expect(error.path).toBe(e.settingsPath);
    expect(error.message).toContain(`settings file ${e.settingsPath}`);
    expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
    expect(await listBackups(e.backupDir)).toEqual([]);
  });

  it('dryRun reports the same shape error with the path and writes nothing', async () => {
    const e = env();
    const original = formatJson({ hooks: { PreToolUse: 'oops' } }, LF2);
    await writeFile(e.settingsPath, original);
    const error = await failure(
      dryRun({ settingsPath: e.settingsPath, binDir: e.binDir, controlEnabled: false }),
    );
    expect(error.code).toBe('SETTINGS_HOOKS_SHAPE_INVALID');
    expect(error.path).toBe(e.settingsPath);
    expect(error.message).toContain('hooks.PreToolUse');
    expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
  });

  it('a settings folder that cannot be created is WRITE_FAILED and nothing is written', async () => {
    const e = env();
    const nested = join(e.root, 'novo', 'claude', 'settings.json');
    const fs: FsOps = {
      ...realFs,
      mkdir: (path) =>
        path === join(e.root, 'novo', 'claude')
          ? Promise.reject(errno('EACCES'))
          : realFs.mkdir(path),
    };
    const error = await failure(install({ ...base(), settingsPath: nested, fs }));
    expect(error.code).toBe('WRITE_FAILED');
    expect(error.message).toContain('could not create the folder of the settings file');
    expect(error.path).toBe(join(e.root, 'novo', 'claude'));
    await expect(stat(nested)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('a previous escritorio-hook.json that cannot be read stops the install before settings.json', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    const fs: FsOps = {
      ...realFs,
      readFile: (path) =>
        path.endsWith(HOOK_CONFIG_FILE) ? Promise.reject(errno('EACCES')) : realFs.readFile(path),
    };
    const error = await failure(install({ ...base(), fs }));
    expect(error.code).toBe('HOOK_CONFIG_WRITE_FAILED');
    expect(error.message).toContain('could not read the previous configuration');
    expect(error.path).toBe(join(e.binDir, HOOK_CONFIG_FILE));
    expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
    expect(await listBackups(e.backupDir)).toEqual([]);
  });
});

describe('the race with another writer', () => {
  it('a backup of an abandoned attempt that cannot be deleted does not stop the next attempt', async () => {
    const e = env();
    await writeFile(e.settingsPath, JSON.stringify({ model: 'a' }));
    let injected = false;
    const fs: FsOps = {
      ...realFs,
      unlink: (path) =>
        path.startsWith(e.backupDir) ? Promise.reject(errno('EPERM')) : realFs.unlink(path),
    };
    const result = await install({
      ...base(),
      fs,
      beforeRecheck: async () => {
        if (injected) return;
        injected = true;
        await writeFile(e.settingsPath, JSON.stringify({ model: 'a', theme: 'dark' }));
      },
    });
    expect(result.changed).toBe(true);
    const after = await readSettings();
    expect(after.theme).toBe('dark');
    expect(after.model).toBe('a');
    expect(collectOurEntries(after).length).toBeGreaterThan(0);
    // The stale backup stayed (it could not be deleted); the last one holds what the other writer wrote.
    const backups = await listBackups(e.backupDir);
    expect(backups).toHaveLength(2);
    expect(JSON.parse(await readFile(result.backupPath ?? '', 'utf8'))).toEqual({
      model: 'a',
      theme: 'dark',
    });
  });
});

describe('default clock', () => {
  it('install and uninstall without `now` name their backups by the current time', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    const { now: _now, ...withoutClock } = base();
    const before = Date.now();
    const installed = await install(withoutClock);
    expect(installed.backupPath).not.toBeNull();
    const name = (installed.backupPath ?? '').split(/[\\/]/).pop() ?? '';
    expect(isBackupFileName(name)).toBe(true);
    const stamp = name.slice('settings-'.length, -'.json'.length);
    const parsed = Date.parse(stamp.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/, 'T$1:$2:$3.$4Z'));
    expect(Math.abs(parsed - before)).toBeLessThan(60_000);
    expect(Buffer.compare(await readFile(installed.backupPath ?? ''), original)).toBe(0);

    const removed = await uninstall({ settingsPath: e.settingsPath, backupDir: e.backupDir });
    expect(removed.changed).toBe(true);
    expect(removed.backupPath).not.toBeNull();
    expect(await listBackups(e.backupDir)).toHaveLength(2);
    expect(await readSettings()).toEqual(ORIGINAL);
  });
});

describe('injected clock and status of a corrupted file', () => {
  it('install passes the injected clock to the atomic writes', async () => {
    const e = env();
    await writeFile(e.settingsPath, formatJson(ORIGINAL, LF2));
    let ticks = 0;
    const result = await install({
      ...base(),
      clock: () => {
        ticks += 1;
        return ticks;
      },
    });
    expect(result.changed).toBe(true);
    expect(ticks).toBeGreaterThan(0);
  });

  it('a settings file that cannot be parsed is instalado_corrompido and the spool being there is not a reason', async () => {
    const e = env();
    await install(base(true));
    await writeFile(e.settingsPath, '{ "hooks": ');
    const result = await status({
      settingsPath: e.settingsPath,
      binDir: e.binDir,
      dataDir: e.dataDir,
      hooksDir: e.hooksDir,
      controlEnabled: true,
    });
    expect(result.state).toBe('instalado_corrompido');
    expect(result.dataDirsOk).toBe(true);
    expect(result.inactiveReasons).toEqual(['settings_invalido:SETTINGS_INVALID_JSON']);
    // Nothing was written to the broken file by the status.
    expect(await readFile(e.settingsPath, 'utf8')).toBe('{ "hooks": ');
  });

  it('a settings file that cannot be read is instalado_corrompido too (the cause is the code, not the content)', async () => {
    const e = env();
    await install(base());
    const fs: FsOps = {
      ...realFs,
      readFile: (path) =>
        path === e.settingsPath ? Promise.reject(errno('EACCES')) : realFs.readFile(path),
    };
    const result = await status({
      settingsPath: e.settingsPath,
      binDir: e.binDir,
      dataDir: e.dataDir,
      hooksDir: e.hooksDir,
      controlEnabled: false,
      fs,
    });
    expect(result.state).toBe('instalado_corrompido');
    expect(result.inactiveReasons).toEqual(['settings_invalido:SETTINGS_READ_FAILED']);
  });
});
