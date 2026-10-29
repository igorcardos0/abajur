import { mkdir, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { errno } from './test-utils/install-fixture.ts';
import { listNames, useTestEnv } from './test-utils/env.ts';
import { realFs, type FsOps } from './fs-ops.ts';
import {
  ensureHooksDirs,
  hooksDirsOf,
  inspectHooksDirs,
  resolveHooksDataDir,
  type LstatFn,
} from './hooks-dirs.ts';

const env = useTestEnv({ withBinaries: false });

const ALL_MISSING = {
  ok: false,
  unsafe: false,
  rootExists: false,
  spoolExists: false,
  controlExists: false,
  diagExists: false,
};

/** A fake `lstat` (the cases a real Windows folder cannot easily produce): `kind` per path suffix. */
function fakeLstat(kinds: Record<string, 'dir' | 'link' | 'file' | Error>): LstatFn {
  return (path) => {
    const key = Object.keys(kinds).find((suffix) => path.endsWith(suffix));
    const kind = key === undefined ? 'dir' : kinds[key];
    if (kind instanceof Error) return Promise.reject(kind);
    return Promise.resolve({
      isSymbolicLink: () => kind === 'link',
      isDirectory: () => kind === 'dir',
    });
  };
}

describe('hooksDirsOf / resolveHooksDataDir', () => {
  it('layout of %USERPROFILE%\\.abajur', () => {
    expect(hooksDirsOf('C:\\Users\\Ana\\.abajur')).toEqual({
      root: 'C:\\Users\\Ana\\.abajur',
      spool: 'C:\\Users\\Ana\\.abajur\\spool',
      control: 'C:\\Users\\Ana\\.abajur\\control',
      diag: 'C:\\Users\\Ana\\.abajur\\diag',
      keyFile: 'C:\\Users\\Ana\\.abajur\\control\\ctl.key',
    });
    expect(() => hooksDirsOf('.abajur')).toThrow(/absolute/);
  });

  it('the profile comes only from the environment passed in (USERPROFILE, HOMEDRIVE+HOMEPATH, HOME)', () => {
    expect(resolveHooksDataDir({ env: { USERPROFILE: 'C:\\Users\\Ana' } })).toBe(
      'C:\\Users\\Ana\\.abajur',
    );
    expect(resolveHooksDataDir({ env: { HOMEDRIVE: 'D:', HOMEPATH: '\\Perfis\\Bia' } })).toBe(
      'D:\\Perfis\\Bia\\.abajur',
    );
    // CLAUDE_CONFIG_DIR plays no part.
    expect(
      resolveHooksDataDir({
        env: { USERPROFILE: 'C:\\Users\\Ana', CLAUDE_CONFIG_DIR: 'C:\\outro\\claude' },
      }),
    ).toBe('C:\\Users\\Ana\\.abajur');
    expect(() => resolveHooksDataDir({ env: {} })).toThrow(
      expect.objectContaining({ code: 'HOME_NOT_RESOLVED' }) as Error,
    );
  });
});

describe('ensureHooksDirs', () => {
  it('creates the root and its three folders, leaves no probe file and is idempotent', async () => {
    const e = env();
    const dirs = await ensureHooksDirs({ hooksDir: e.hooksDir });
    expect(dirs).toEqual(hooksDirsOf(e.hooksDir));
    expect(await listNames(e.hooksDir)).toEqual(['control', 'diag', 'spool']);
    expect(await listNames(dirs.spool)).toEqual([]);
    await writeFile(join(dirs.spool, 'keep.jsonl'), 'x');
    await ensureHooksDirs({ hooksDir: e.hooksDir });
    expect(await listNames(dirs.spool)).toEqual(['keep.jsonl']);
    expect(await inspectHooksDirs(e.hooksDir)).toEqual({
      ok: true,
      unsafe: false,
      rootExists: true,
      spoolExists: true,
      controlExists: true,
      diagExists: true,
    });
  });

  it('a junction as the root: HOOKS_DIR_UNSAFE before anything is created through it', async () => {
    const e = env();
    const outside = join(e.root, 'outside');
    await mkdir(outside);
    await mkdir(join(e.root, 'home'));
    await symlink(outside, e.hooksDir, 'junction');
    await expect(ensureHooksDirs({ hooksDir: e.hooksDir })).rejects.toMatchObject({
      code: 'HOOKS_DIR_UNSAFE',
      path: e.hooksDir,
    });
    expect(await readdir(outside)).toEqual([]);
    expect(await inspectHooksDirs(e.hooksDir)).toMatchObject({ ok: false, unsafe: true });
  });

  it('a junction as one of the folders (diag): HOOKS_DIR_UNSAFE, nothing written through it', async () => {
    const e = env();
    const outside = join(e.root, 'outside');
    await mkdir(outside);
    await mkdir(e.hooksDir, { recursive: true });
    await symlink(outside, join(e.hooksDir, 'diag'), 'junction');
    await expect(ensureHooksDirs({ hooksDir: e.hooksDir })).rejects.toMatchObject({
      code: 'HOOKS_DIR_UNSAFE',
      path: join(e.hooksDir, 'diag'),
    });
    expect(await readdir(outside)).toEqual([]);
    expect(await inspectHooksDirs(e.hooksDir)).toMatchObject({
      ok: false,
      unsafe: true,
      rootExists: true,
      diagExists: false,
    });
  });

  it('without Windows links (fake lstat): link -> HOOKS_DIR_UNSAFE; not a folder or lstat error -> DATA_DIRS_FAILED', async () => {
    const e = env();
    const fs: FsOps = { ...realFs, mkdir: () => Promise.resolve() };
    await expect(
      ensureHooksDirs({ hooksDir: e.hooksDir, fs, lstat: fakeLstat({ control: 'link' }) }),
    ).rejects.toMatchObject({ code: 'HOOKS_DIR_UNSAFE', path: join(e.hooksDir, 'control') });
    await expect(
      ensureHooksDirs({ hooksDir: e.hooksDir, fs, lstat: fakeLstat({ spool: 'file' }) }),
    ).rejects.toMatchObject({ code: 'DATA_DIRS_FAILED', path: join(e.hooksDir, 'spool') });
    await expect(
      ensureHooksDirs({
        hooksDir: e.hooksDir,
        fs,
        lstat: fakeLstat({ '.abajur': errno('EPERM') }),
      }),
    ).rejects.toMatchObject({ code: 'DATA_DIRS_FAILED', path: e.hooksDir });
  });

  it('the root is a file, or the spool is not writable: DATA_DIRS_FAILED', async () => {
    const e = env();
    await mkdir(join(e.root, 'home'));
    await writeFile(e.hooksDir, 'a file');
    await expect(ensureHooksDirs({ hooksDir: e.hooksDir })).rejects.toMatchObject({
      code: 'DATA_DIRS_FAILED',
    });
    const other = join(e.root, 'other', '.abajur');
    const noWrite: FsOps = { ...realFs, open: () => Promise.reject(errno('EACCES')) };
    await expect(ensureHooksDirs({ hooksDir: other, fs: noWrite })).rejects.toMatchObject({
      code: 'DATA_DIRS_FAILED',
      path: join(other, 'spool'),
    });
  });
});

describe('inspectHooksDirs (read only)', () => {
  it('missing: everything false, nothing created', async () => {
    const e = env();
    expect(await inspectHooksDirs(e.hooksDir)).toEqual(ALL_MISSING);
    await expect(stat(e.hooksDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('a folder missing is reported alone; an unexpected lstat error propagates', async () => {
    const e = env();
    await ensureHooksDirs({ hooksDir: e.hooksDir });
    const missingDiag = fakeLstat({ diag: errno('ENOENT') });
    expect(await inspectHooksDirs(e.hooksDir, { lstat: missingDiag })).toEqual({
      ok: false,
      unsafe: false,
      rootExists: true,
      spoolExists: true,
      controlExists: true,
      diagExists: false,
    });
    expect(
      await inspectHooksDirs(e.hooksDir, { lstat: fakeLstat({ spool: 'link' }) }),
    ).toMatchObject({ ok: false, unsafe: true, spoolExists: false });
    await expect(
      inspectHooksDirs(e.hooksDir, { lstat: fakeLstat({ spool: errno('EACCES') }) }),
    ).rejects.toMatchObject({ code: 'EACCES' });
  });
});
