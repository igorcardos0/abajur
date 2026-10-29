import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import { HooksInstallError } from './errors.ts';
import { realFs, type FsOps } from './fs-ops.ts';
import { buildHooksPlan } from './hooks-block.ts';
import { dryRun, install, status, uninstall, verify, MAX_RACE_ATTEMPTS } from './installer.ts';
import { nodeToValue, parseJson, type JsonObject } from './json.ts';
import { listBackups } from './backup.ts';
import { createManifest } from './manifest.ts';
import { collectOurEntries } from './ours.ts';
import { decode, formatJson, LF2 } from './test-utils/format.ts';
import { fixtureData } from './test-utils/scenarios.ts';
import { listNames, tickingClock, useTestEnv } from './test-utils/env.ts';

const env = useTestEnv();
const noSleep = (): Promise<void> => Promise.resolve();

/** The fake app executable (the server image of the control pipe), created for every test. */
function appExe(): string {
  return join(env().root, 'Programs', 'Escritório', 'Escritorio.exe');
}

beforeEach(async () => {
  await mkdir(dirname(appExe()), { recursive: true });
  await writeFile(appExe(), 'MZ fake Escritorio.exe\n');
});

function base(controlEnabled = false) {
  const e = env();
  return {
    settingsPath: e.settingsPath,
    backupDir: e.backupDir,
    binDir: e.binDir,
    dataDir: e.dataDir,
    hooksDir: e.hooksDir,
    appExePath: appExe(),
    controlEnabled,
    now: tickingClock(),
    sleep: noSleep,
  };
}

async function read(): Promise<JsonObject> {
  return nodeToValue(parseJson(decode(await readFile(env().settingsPath)))) as JsonObject;
}

describe('race with another writer (SR-018, HI-02)', () => {
  it('a change between read and rename is merged on top: both changes survive', async () => {
    const e = env();
    await writeFile(e.settingsPath, JSON.stringify({ model: 'a' }, null, 2));
    let injected = false;
    const result = await install({
      ...base(),
      beforeRecheck: async () => {
        if (injected) return;
        injected = true;
        // Claude Code saves a new preference at the worst moment.
        await writeFile(e.settingsPath, JSON.stringify({ model: 'a', theme: 'dark' }, null, 2));
      },
    });
    expect(result.changed).toBe(true);
    const after = await read();
    expect(after.theme).toBe('dark');
    expect(after.model).toBe('a');
    expect(collectOurEntries(after)).toHaveLength(
      buildHooksPlan({ binDir: e.binDir, controlEnabled: false }).length,
    );
    // The stale backup of the first attempt was discarded; the surviving one holds what the writer wrote.
    const backups = await listBackups(e.backupDir);
    expect(backups).toHaveLength(1);
    expect(JSON.parse(await readFile(backups[0] ?? '', 'utf8'))).toEqual({
      model: 'a',
      theme: 'dark',
    });
  });

  it('a writer that never stops makes the install abort, and nothing is lost', async () => {
    const e = env();
    await writeFile(e.settingsPath, '{"n":0}');
    let n = 0;
    const attempts: number[] = [];
    await expect(
      install({
        ...base(),
        beforeRecheck: async (attempt) => {
          attempts.push(attempt);
          n++;
          await writeFile(e.settingsPath, `{"n":${String(n)}}`);
        },
      }),
    ).rejects.toMatchObject({ code: 'CONCURRENT_MODIFICATION', path: e.settingsPath });
    expect(attempts).toEqual(Array.from({ length: MAX_RACE_ATTEMPTS }, (_, i) => i + 1));
    expect(await readFile(e.settingsPath, 'utf8')).toBe(`{"n":${String(n)}}`);
    expect(await listNames(e.settingsDir)).toEqual(['settings.json']);
    expect(await listBackups(e.backupDir)).toEqual([]);
  });

  it('a file created by somebody else after our read (it did not exist) is not overwritten', async () => {
    const e = env();
    let done = false;
    await install({
      ...base(),
      beforeRecheck: async () => {
        if (done) return;
        done = true;
        await writeFile(e.settingsPath, '{"fromOther":1}');
      },
    });
    const after = await read();
    expect(after.fromOther).toBe(1);
    expect('hooks' in after).toBe(true);
  });
});

describe('post-write verification and rollback (SR-019, HI-10)', () => {
  /**
   * A file system whose first read of the settings file after its rename returns `corrupt`. Only renames onto the
   * settings file count: `install` writes `escritorio-hook.json` and `manifest.json` before it.
   */
  function corruptingFs(
    corrupt: Uint8Array,
    options: { failFurtherRenames?: boolean } = {},
  ): FsOps {
    let renamed = false;
    let corrupted = false;
    return {
      ...realFs,
      rename: async (from, to) => {
        if (renamed && options.failFurtherRenames === true) {
          throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
        }
        await realFs.rename(from, to);
        if (to === env().settingsPath) renamed = true;
      },
      readFile: async (path) => {
        if (renamed && !corrupted && path === env().settingsPath) {
          corrupted = true;
          return corrupt;
        }
        return realFs.readFile(path);
      },
    };
  }

  /** A real concurrent writer: right after our rename onto the settings file, it writes `content` over it. */
  function concurrentWriterFs(content: string): FsOps {
    let done = false;
    return {
      ...realFs,
      rename: async (from, to) => {
        await realFs.rename(from, to);
        if (!done && to === env().settingsPath) {
          done = true;
          await writeFile(to, content);
        }
      },
    };
  }

  it('a write by somebody else right after ours is kept: the backup is not put back over it (SEC-015)', async () => {
    const e = env();
    const original = formatJson(fixtureData('04-sem-hooks.json'), LF2);
    await writeFile(e.settingsPath, original);
    const other = '{"fromOther":1}\n';
    const error = (await install({ ...base(), fs: concurrentWriterFs(other) }).then(
      () => undefined,
      (err: unknown) => err,
    )) as HooksInstallError;
    expect(error).toBeInstanceOf(HooksInstallError);
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expect(error.backupPath).toBeDefined();
    expect(error.message).toContain(error.backupPath ?? 'missing');
    expect(error.message).toContain('nothing of ours');
    // The other writer's file survives; the backup still holds the previous content byte for byte.
    expect(await readFile(e.settingsPath, 'utf8')).toBe(other);
    expect(Buffer.compare(await readFile(error.backupPath ?? ''), original)).toBe(0);
    expect(await listNames(e.settingsDir)).toEqual(['settings.json']);
  });

  it('a read-back that differs from what we wrote withdraws our entries from the current content', async () => {
    const e = env();
    const original = formatJson({ permissions: { deny: ['x'] }, model: 'm' }, LF2);
    await writeFile(e.settingsPath, original);
    const error = (await install({
      ...base(),
      fs: corruptingFs(new TextEncoder().encode('{}')),
    }).then(
      () => undefined,
      (err: unknown) => err,
    )) as HooksInstallError;
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expect(error.message).toContain('withdrawn');
    const current = nodeToValue(parseJson(decode(await readFile(e.settingsPath)))) as JsonObject;
    expect(collectOurEntries(current)).toHaveLength(0);
    expect(current.model).toBe('m');
    expect(current.permissions).toEqual({ deny: ['x'] });
    expect(Buffer.compare(await readFile(error.backupPath ?? ''), original)).toBe(0);
  });

  it('when there was no file, a file somebody else created meanwhile is not removed', async () => {
    const e = env();
    const other = '{"fromOther":1}\n';
    const error = (await install({ ...base(), fs: concurrentWriterFs(other) }).then(
      () => undefined,
      (err: unknown) => err,
    )) as HooksInstallError;
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expect(error.backupPath).toBeUndefined();
    expect(await readFile(e.settingsPath, 'utf8')).toBe(other);
  });

  it('if our entries cannot be withdrawn, the error still says where the backup is', async () => {
    const e = env();
    const original = '{"model":"m"}\n';
    await writeFile(e.settingsPath, original);
    const error = (await install({
      ...base(),
      fs: corruptingFs(new TextEncoder().encode('{}'), { failFurtherRenames: true }),
    }).then(
      () => undefined,
      (err: unknown) => err,
    )) as HooksInstallError;
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expect(error.message).toContain('could not be withdrawn');
    expect(error.backupPath).toBeDefined();
    expect(error.message).toContain(error.backupPath ?? 'missing');
    expect(await readFile(error.backupPath ?? '', 'utf8')).toBe(original);
  });

  it('uninstall is verified the same way', async () => {
    const e = env();
    await install(base());
    const installed = await readFile(e.settingsPath);
    let renames = 0;
    let corrupted = false;
    const fs: FsOps = {
      ...realFs,
      rename: async (a, b) => {
        renames++;
        await realFs.rename(a, b);
      },
      readFile: async (path) => {
        if (renames > 0 && !corrupted && path === e.settingsPath) {
          corrupted = true;
          return installed; // pretends the hooks are still there
        }
        return realFs.readFile(path);
      },
    };
    // The read-back (the old content) is not what we wrote: treated as a concurrent writer (SEC-015). Nothing is
    // rolled back; the second look sees the real file, where our entries are already gone.
    await expect(
      uninstall({ settingsPath: e.settingsPath, backupDir: e.backupDir, fs }),
    ).rejects.toMatchObject({
      code: 'CONCURRENT_MODIFICATION',
    });
    const current = nodeToValue(parseJson(decode(await readFile(e.settingsPath)))) as JsonObject;
    expect(collectOurEntries(current)).toHaveLength(0);
  });
});

describe('integrity manifest gate (REC-05, SR-008)', () => {
  it('refuses to install when a binary no longer matches the manifest, and writes nothing', async () => {
    const e = env();
    await writeFile(e.settingsPath, '{"model":"m"}');
    await writeFile(join(e.binDir, 'escritorio-hook.exe'), 'tampered');
    const error = (await install(base()).then(
      () => undefined,
      (err: unknown) => err,
    )) as HooksInstallError;
    expect(error.code).toBe('MANIFEST_VERIFICATION_FAILED');
    expect(error.message).toContain('escritorio-hook.exe');
    expect(await readFile(e.settingsPath, 'utf8')).toBe('{"model":"m"}');
    expect(await listNames(e.backupDir)).toEqual([]);
    await expect(stat(e.dataDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses when the manifest is missing or invalid', async () => {
    const e = env();
    await rm(join(e.binDir, 'manifest.json'));
    await expect(install(base())).rejects.toMatchObject({ code: 'MANIFEST_MISSING' });
    await writeFile(join(e.binDir, 'manifest.json'), '{"schema_version":2}');
    await expect(install(base())).rejects.toMatchObject({ code: 'MANIFEST_INVALID' });
    await expect(stat(e.settingsPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('skipManifest is the explicit escape hatch for merge tests', async () => {
    const e = env();
    await rm(join(e.binDir, 'manifest.json'));
    const result = await install({ ...base(), skipManifest: true });
    expect(result.changed).toBe(true);
    expect(result.status.state).toBe('instalado_corrompido'); // no manifest = cannot be vouched for
  });
});

describe('data folders come first (MSIX)', () => {
  it('install creates spool, backups and logs and verifies them', async () => {
    const e = env();
    const result = await install(base());
    for (const name of ['spool', 'backups', 'logs']) {
      expect((await stat(join(e.dataDir, name))).isDirectory()).toBe(true);
    }
    expect(result.status.dataDirsOk).toBe(true);
    expect(await listNames(join(e.dataDir, 'spool'))).toEqual([]); // probe file removed
  });

  it('does not register hooks when the data folders cannot be created', async () => {
    const e = env();
    await writeFile(e.settingsPath, '{"model":"m"}');
    const blocker = join(e.root, 'blocker');
    await writeFile(blocker, 'file, not folder');
    await expect(
      install({ ...base(), dataDir: join(blocker, 'Escritorio') }),
    ).rejects.toMatchObject({
      code: 'DATA_DIRS_FAILED',
    });
    expect(await readFile(e.settingsPath, 'utf8')).toBe('{"model":"m"}');
  });
});

describe('dryRun (SR-021, HI-14)', () => {
  it('shows only our entries and writes nothing', async () => {
    const e = env();
    const original = formatJson(fixtureData('04-sem-hooks.json'), LF2);
    await writeFile(e.settingsPath, original);
    const result = await dryRun({
      settingsPath: e.settingsPath,
      binDir: e.binDir,
      controlEnabled: true,
    });
    const plan = buildHooksPlan({ binDir: e.binDir, controlEnabled: true });
    expect(result.ourEntriesBefore).toEqual([]);
    expect(result.ourEntriesAfter).toHaveLength(plan.length);
    expect(result.diff.added).toHaveLength(plan.length);
    expect(result.diff.removed).toEqual([]);
    expect(result.willChange).toBe(true);
    const printed = JSON.stringify(result);
    for (const forbidden of [
      'sk-ant-FAKE',
      'ANTHROPIC_API_KEY',
      '"model"',
      'claude-opus',
      'Bash(npm',
    ]) {
      expect(printed).not.toContain(forbidden);
    }
    expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
    expect(await listNames(e.settingsDir)).toEqual(['settings.json']);
    await expect(stat(e.dataDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('masks tokens of the old product and any env value that reaches the report', async () => {
    const e = env();
    const legacy = {
      hooks: {
        PreToolUse: [
          {
            hooks: [
              {
                type: 'http',
                url: 'http://127.0.0.1:4000/hooks/control',
                headers: {
                  'X-Escritorio-Hook': 'v1',
                  'X-Escritorio-Token': 'SYNTHETIC-TOKEN-0000',
                },
                env: { ANTHROPIC_API_KEY: 'sk-ant-FAKE-0000-canario' },
              },
              {
                type: 'command',
                command: 'C:\\x\\escritorio-hook.exe',
                args: [
                  'observe',
                  '--escritorio-hook=v0',
                  '--token=SYNTHETIC-ARG-TOKEN',
                  '--api-key',
                  'SYNTHETIC-NEXT',
                ],
              },
            ],
          },
        ],
      },
    };
    await writeFile(e.settingsPath, JSON.stringify(legacy));
    const result = await dryRun({
      settingsPath: e.settingsPath,
      binDir: e.binDir,
      controlEnabled: false,
    });
    expect(result.diff.removed).toHaveLength(2);
    const printed = JSON.stringify(result);
    for (const secret of [
      'SYNTHETIC-TOKEN-0000',
      'sk-ant-FAKE',
      'SYNTHETIC-ARG-TOKEN',
      'SYNTHETIC-NEXT',
    ]) {
      expect(printed).not.toContain(secret);
    }
    expect(printed).toContain('***');
  });

  it('reports willChange false once installed', async () => {
    await install(base());
    const e = env();
    const result = await dryRun({
      settingsPath: e.settingsPath,
      binDir: e.binDir,
      controlEnabled: false,
    });
    expect(result.willChange).toBe(false);
    expect(result.diff.added).toEqual([]);
    expect(result.diff.unchanged).toBe(result.ourEntriesAfter.length);
  });

  it('refuses an unreadable file just like install does', async () => {
    const e = env();
    await writeFile(e.settingsPath, '{"a":1,}');
    await expect(
      dryRun({ settingsPath: e.settingsPath, binDir: e.binDir, controlEnabled: false }),
    ).rejects.toMatchObject({ code: 'SETTINGS_TRAILING_COMMA' });
  });
});

describe('verify and status', () => {
  const statusOptions = (controlEnabled = false) => {
    const e = env();
    return {
      settingsPath: e.settingsPath,
      binDir: e.binDir,
      dataDir: e.dataDir,
      hooksDir: e.hooksDir,
      controlEnabled,
    };
  };

  it('ausente: no file, or a file without our entries', async () => {
    expect((await status(statusOptions())).state).toBe('ausente');
    await writeFile(env().settingsPath, formatJson(fixtureData('05-hooks-de-terceiros.json'), LF2));
    const result = await status(statusOptions());
    expect(result.state).toBe('ausente');
    expect((await verify(statusOptions())).settings).toBe('missing');
    expect(await listNames(env().settingsDir)).toEqual(['settings.json']);
  });

  it('instalado_integro after install, with the paths and flags the UI shows', async () => {
    const result = await status({ ...statusOptions(true) }).catch(() => undefined);
    expect(result?.state).toBe('ausente');
    await install(base(true));
    const after = await status(statusOptions(true));
    expect(after).toEqual({
      state: 'instalado_integro',
      inactiveReasons: [],
      settingsPath: env().settingsPath,
      binDir: env().binDir,
      dataDirsOk: true,
      hooksDirsOk: true,
      hookConfig: 'current',
      controlEnabled: true,
      control: { configured: true, allowedServerImages: [appExe()], warnings: [] },
    });
    const verification = await verify(statusOptions(true));
    expect(verification.settings).toBe('ok');
    expect(verification.manifest.ok).toBe(true);
  });

  it('instalado_desatualizado: other timeout, args, folder, or control switched', async () => {
    const e = env();
    await install(base(true));
    // Control now off: the installed ctl entry is not in the plan.
    expect((await status(statusOptions(false))).state).toBe('instalado_desatualizado');
    expect((await verify(statusOptions(false))).settings).toBe('outdated');
    // Control on but one entry edited by hand.
    const edited = await read();
    const text = JSON.stringify(edited).replace('"timeout":10', '"timeout":99');
    await writeFile(e.settingsPath, text);
    expect((await status(statusOptions(true))).state).toBe('instalado_desatualizado');
    // A different installation folder.
    await install(base(true));
    const otherBin = join(e.root, 'Outra Pasta');
    await realFs.mkdir(otherBin);
    await writeFile(join(otherBin, 'escritorio-hook.exe'), 'x');
    await writeFile(join(otherBin, 'escritorio-hook-ctl.exe'), 'y');
    await createManifest({ binDir: otherBin, version: '2' });
    expect((await status({ ...statusOptions(true), binDir: otherBin })).state).toBe(
      'instalado_desatualizado',
    );
    // Reinstalling brings it up to date.
    await install({ ...base(true), binDir: otherBin });
    expect((await status({ ...statusOptions(true), binDir: otherBin })).state).toBe(
      'instalado_integro',
    );
  });

  it('partial: some of our entries are missing', async () => {
    const e = env();
    await install(base());
    const value = await read();
    const hooks = value.hooks as JsonObject;
    const { Stop: _stop, ...rest } = hooks as Record<string, unknown>;
    await writeFile(e.settingsPath, JSON.stringify({ ...value, hooks: rest }));
    expect((await verify(statusOptions())).settings).toBe('partial');
    expect((await status(statusOptions())).state).toBe('instalado_desatualizado');
  });

  it('instalado_corrompido: a binary differs from the manifest', async () => {
    const e = env();
    await install(base());
    await writeFile(join(e.binDir, 'escritorio-hook-ctl.exe'), 'one byte changed');
    const result = await status(statusOptions());
    expect(result.state).toBe('instalado_corrompido');
    const verification = await verify(statusOptions());
    expect(verification.manifest.ok).toBe(false);
    expect(verification.manifest.mismatches).toEqual([
      expect.objectContaining({ file: 'escritorio-hook-ctl.exe', reason: 'hash_mismatch' }),
    ]);
  });

  it('instalado_corrompido: the settings file cannot be parsed (Claude Code would ignore it)', async () => {
    await writeFile(env().settingsPath, '{ // broken');
    const result = await status(statusOptions());
    expect(result.state).toBe('instalado_corrompido');
    expect(result.inactiveReasons[0]).toBe('settings_invalido:SETTINGS_COMMENTS_NOT_ALLOWED');
  });

  it('inactiveReasons: disableAllHooks, allowManagedHooksOnly and a missing spool (SR-019, HI-12)', async () => {
    const e = env();
    await install(base());
    const value = await read();
    await writeFile(
      e.settingsPath,
      JSON.stringify({ ...value, disableAllHooks: true, allowManagedHooksOnly: true }),
    );
    // USO-01: the spool of the hooks is <hooksDir>\spool (the one of <dataDir> is only the old one).
    await rm(join(e.hooksDir, 'spool'), { recursive: true });
    const result = await status(statusOptions());
    expect(result.state).toBe('instalado_integro');
    expect(result.inactiveReasons).toEqual([
      'disableAllHooks',
      'allowManagedHooksOnly',
      'spool_ausente',
    ]);
    expect(result.dataDirsOk).toBe(true);
    expect(result.hooksDirsOk).toBe(false);
  });

  it('inactiveReasons from the fixture with hooks disabled', async () => {
    const e = env();
    await writeFile(e.settingsPath, formatJson(fixtureData('10-hooks-desativados.json'), LF2));
    await install(base());
    const result = await status(statusOptions());
    expect(result.inactiveReasons).toEqual(['disableAllHooks', 'allowManagedHooksOnly']);
  });

  it('status does not create anything', async () => {
    await status(statusOptions());
    await expect(stat(env().dataDir)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(env().hooksDir)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(env().settingsPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('uninstall', () => {
  it('removes everything of ours, makes a backup and reports the count', async () => {
    const e = env();
    await install(base(true));
    const installed = await readFile(e.settingsPath);
    const plan = buildHooksPlan({ binDir: e.binDir, controlEnabled: true });
    const result = await uninstall({
      settingsPath: e.settingsPath,
      backupDir: e.backupDir,
      now: tickingClock(),
    });
    expect(result.changed).toBe(true);
    expect(result.removed).toBe(plan.length);
    expect(Buffer.compare(await readFile(result.backupPath ?? ''), installed)).toBe(0);
    expect(collectOurEntries(await read())).toEqual([]);
    expect(
      (
        await status({
          settingsPath: e.settingsPath,
          binDir: e.binDir,
          dataDir: e.dataDir,
          hooksDir: e.hooksDir,
          controlEnabled: true,
        })
      ).state,
    ).toBe('ausente');
  });

  it('does nothing, and creates nothing, when there is nothing to remove', async () => {
    const e = env();
    expect(await uninstall({ settingsPath: e.settingsPath, backupDir: e.backupDir })).toEqual({
      changed: false,
      backupPath: null,
      removed: 0,
    });
    await expect(stat(e.settingsPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await writeFile(e.settingsPath, formatJson(fixtureData('06-hook-parecido.json'), LF2));
    const result = await uninstall({ settingsPath: e.settingsPath, backupDir: e.backupDir });
    expect(result).toEqual({ changed: false, backupPath: null, removed: 0 });
    await expect(stat(e.backupDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('restoring the backup undoes an uninstall', async () => {
    const { restoreBackup } = await import('./backup.ts');
    const e = env();
    await install(base());
    const installed = await readFile(e.settingsPath);
    const result = await uninstall({
      settingsPath: e.settingsPath,
      backupDir: e.backupDir,
      now: tickingClock(),
    });
    await restoreBackup({ backupPath: result.backupPath ?? '', settingsPath: e.settingsPath });
    expect(Buffer.compare(await readFile(e.settingsPath), installed)).toBe(0);
  });
});

describe('arguments', () => {
  it('rejects relative paths: there are no defaults to a real folder', async () => {
    const e = env();
    for (const bad of [
      { settingsPath: 'settings.json' },
      { backupDir: 'backups' },
      { binDir: 'bin' },
      { dataDir: 'data' },
      { appExePath: 'Escritorio.exe' },
      { appExePath: '' },
    ]) {
      await expect(install({ ...base(), ...bad })).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
      });
    }
    await expect(stat(join(e.root, 'settings.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('creates the folder of the settings file when it does not exist', async () => {
    const e = env();
    const nested = join(e.root, 'novo', 'claude', 'settings.json');
    const result = await install({ ...base(), settingsPath: nested });
    expect(result.changed).toBe(true);
    expect(JSON.parse(await readFile(nested, 'utf8'))).toHaveProperty('hooks');
  });
});
