import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  createBackup,
  isBackupFileName,
  listBackups,
  pruneBackups,
  restoreBackup,
} from './backup.ts';
import { HooksInstallError } from './errors.ts';
import { realFs, type FsOps } from './fs-ops.ts';
import { errno } from './test-utils/install-fixture.ts';
import { listNames, tickingClock, useTestEnv } from './test-utils/env.ts';

/** Failure paths of the backup (SR-014, HI-07, HI-10): every one ends with a stable code and a clean folder. */

const env = useTestEnv();

async function failure(promise: Promise<unknown>): Promise<HooksInstallError> {
  const error = await promise.then(
    () => undefined,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(HooksInstallError);
  return error as HooksInstallError;
}

describe('createBackup: failures', () => {
  it('BACKUP_FAILED when the backup folder cannot be created', async () => {
    const e = env();
    const fs: FsOps = { ...realFs, mkdir: () => Promise.reject(errno('EACCES')) };
    const error = await failure(
      createBackup({ backupDir: e.backupDir, bytes: new Uint8Array([1]), now: tickingClock(), fs }),
    );
    expect(error.code).toBe('BACKUP_FAILED');
    expect(error.message).toContain('could not create the backup folder');
    expect(error.path).toBe(e.backupDir);
    expect(await listNames(e.backupDir)).toEqual([]);
  });

  it('BACKUP_FAILED when the file cannot be created; the half-made path is cleaned up', async () => {
    const e = env();
    const unlinked: string[] = [];
    const fs: FsOps = {
      ...realFs,
      open: () => Promise.reject(errno('EACCES')),
      unlink: (path) => {
        unlinked.push(path);
        return realFs.unlink(path);
      },
    };
    const error = await failure(
      createBackup({ backupDir: e.backupDir, bytes: new Uint8Array([1]), now: tickingClock(), fs }),
    );
    expect(error.code).toBe('BACKUP_FAILED');
    expect(error.message).toContain('could not write the backup');
    expect(error.path).toBeDefined();
    expect(unlinked).toEqual([error.path]);
    expect(await listBackups(e.backupDir)).toEqual([]);
  });

  it('BACKUP_FAILED when the disk fails in the middle of the write: no partial backup is left', async () => {
    const e = env();
    const fs: FsOps = {
      ...realFs,
      open: async (path, flags) => {
        const handle = await realFs.open(path, flags);
        return { ...handle, write: () => Promise.reject(errno('ENOSPC')) };
      },
    };
    const error = await failure(
      createBackup({
        backupDir: e.backupDir,
        bytes: new Uint8Array([1, 2]),
        now: tickingClock(),
        fs,
      }),
    );
    expect(error.code).toBe('BACKUP_FAILED');
    expect((error.cause as { code?: string }).code).toBe('ENOSPC');
    expect(await listNames(e.backupDir)).toEqual([]);
  });

  it('a failure to clean up the half-made file does not hide the BACKUP_FAILED', async () => {
    const e = env();
    const fs: FsOps = {
      ...realFs,
      open: () => Promise.reject(errno('EIO')),
      unlink: () => Promise.reject(errno('EPERM')),
    };
    const error = await failure(
      createBackup({ backupDir: e.backupDir, bytes: new Uint8Array([1]), now: tickingClock(), fs }),
    );
    expect(error.code).toBe('BACKUP_FAILED');
  });

  it("names that always exist end in BACKUP_FAILED and somebody else's files are never deleted", async () => {
    const e = env();
    const unlinked: string[] = [];
    const opened: string[] = [];
    const fs: FsOps = {
      ...realFs,
      open: (path) => {
        opened.push(path);
        return Promise.reject(errno('EEXIST'));
      },
      unlink: (path) => {
        unlinked.push(path);
        return realFs.unlink(path);
      },
    };
    const error = await failure(
      createBackup({ backupDir: e.backupDir, bytes: new Uint8Array([1]), now: tickingClock(), fs }),
    );
    expect(error.code).toBe('BACKUP_FAILED');
    expect(opened).toHaveLength(1001);
    expect(new Set(opened).size).toBe(1001);
    expect(opened.every((path) => isBackupFileName(path.split(/[\\/]/).pop() ?? ''))).toBe(true);
    expect(unlinked).toEqual([]);
  });

  it('a copy that cannot be read back or differs is deleted even when the delete fails', async () => {
    const e = env();
    const unreadable: FsOps = {
      ...realFs,
      readFile: (path) =>
        path.includes('settings-') ? Promise.reject(errno('EIO')) : realFs.readFile(path),
      unlink: () => Promise.reject(errno('EPERM')),
    };
    const first = await failure(
      createBackup({
        backupDir: e.backupDir,
        bytes: new Uint8Array([1]),
        now: tickingClock(),
        fs: unreadable,
      }),
    );
    expect(first.code).toBe('BACKUP_VERIFY_FAILED');
    expect(first.message).toContain('could not be read back');

    const different: FsOps = {
      ...realFs,
      readFile: (path) =>
        path.includes('settings-') ? Promise.resolve(new Uint8Array([7])) : realFs.readFile(path),
      unlink: () => Promise.reject(errno('EPERM')),
    };
    const second = await failure(
      createBackup({
        backupDir: e.backupDir,
        bytes: new Uint8Array([1]),
        now: tickingClock(),
        fs: different,
      }),
    );
    expect(second.code).toBe('BACKUP_VERIFY_FAILED');
    expect(second.message).toContain('differs from the original');
  });
});

describe('pruning and listing', () => {
  it('a backup that cannot be pruned does not fail the new one', async () => {
    const e = env();
    const clock = tickingClock();
    for (let i = 0; i < 3; i++) {
      await createBackup({ backupDir: e.backupDir, bytes: new Uint8Array([i]), now: clock });
    }
    const fs: FsOps = { ...realFs, unlink: () => Promise.reject(errno('EBUSY')) };
    const result = await createBackup({
      backupDir: e.backupDir,
      bytes: new Uint8Array([9]),
      now: clock,
      keep: 2,
      fs,
    });
    expect(await readFile(result.backupPath)).toEqual(Buffer.from([9]));
    // Nothing could be deleted: all four are still there.
    expect(await listBackups(e.backupDir)).toHaveLength(4);
  });

  it('pruneBackups keeps the newest `keep` and leaves foreign files alone', async () => {
    const e = env();
    const clock = tickingClock();
    for (let i = 0; i < 5; i++) {
      await createBackup({ backupDir: e.backupDir, bytes: new Uint8Array([i]), now: clock });
    }
    await writeFile(join(e.backupDir, 'notes.txt'), 'mine');
    await pruneBackups(e.backupDir, 2);
    const left = await listBackups(e.backupDir);
    expect(left).toHaveLength(2);
    expect(await readFile(left[0] ?? '')).toEqual(Buffer.from([3]));
    expect(await listNames(e.backupDir)).toContain('notes.txt');
  });

  it('listBackups: a missing folder is an empty list, any other failure is raised', async () => {
    const e = env();
    expect(await listBackups(join(e.root, 'nao-existe'))).toEqual([]);
    const fs: FsOps = { ...realFs, readdir: () => Promise.reject(errno('EACCES')) };
    await expect(listBackups(e.backupDir, fs)).rejects.toMatchObject({ code: 'EACCES' });
  });
});

describe('restoreBackup: failures', () => {
  async function backupOf(bytes: Uint8Array): Promise<string> {
    const { backupPath } = await createBackup({
      backupDir: env().backupDir,
      bytes,
      now: tickingClock(),
    });
    return backupPath;
  }

  it("RESTORE_FAILED when the restored file differs from the backup; the bytes on disk are the backup's", async () => {
    const e = env();
    const original = Uint8Array.from([0xef, 0xbb, 0xbf, 0x7b, 0x7d, 0x0a]);
    const backupPath = await backupOf(original);
    await writeFile(e.settingsPath, '{"changed":true}');
    let restored = false;
    const fs: FsOps = {
      ...realFs,
      rename: async (from, to) => {
        await realFs.rename(from, to);
        if (to === e.settingsPath) restored = true;
      },
      // Only the read-back lies: it shows other bytes than the ones written.
      readFile: (path) =>
        restored && path === e.settingsPath
          ? Promise.resolve(new Uint8Array([1, 2, 3]))
          : realFs.readFile(path),
    };
    const error = await failure(restoreBackup({ backupPath, settingsPath: e.settingsPath, fs }));
    expect(error.code).toBe('RESTORE_FAILED');
    expect(error.message).toContain('differs from the backup');
    expect(error.path).toBe(e.settingsPath);
    expect(error.backupPath).toBe(backupPath);
    expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
    expect(Buffer.compare(await readFile(backupPath), original)).toBe(0);
  });

  it('RESTORE_FAILED when the restored file cannot be read back', async () => {
    const e = env();
    const original = new TextEncoder().encode('{"a":1}\r\n');
    const backupPath = await backupOf(original);
    await writeFile(e.settingsPath, '{"changed":true}');
    let restored = false;
    const fs: FsOps = {
      ...realFs,
      rename: async (from, to) => {
        await realFs.rename(from, to);
        if (to === e.settingsPath) restored = true;
      },
      readFile: (path) =>
        restored && path === e.settingsPath ? Promise.reject(errno('EIO')) : realFs.readFile(path),
    };
    const error = await failure(restoreBackup({ backupPath, settingsPath: e.settingsPath, fs }));
    expect(error.code).toBe('RESTORE_FAILED');
    expect(error.message).toContain('could not be read back');
    expect(error.backupPath).toBe(backupPath);
    expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
  });

  it('a rename the antivirus holds is retried with the given sleep and clock, then it works', async () => {
    const e = env();
    const original = new TextEncoder().encode('{"a":1}\n');
    const backupPath = await backupOf(original);
    await writeFile(e.settingsPath, '{"changed":true}');
    let failures = 2;
    const fs: FsOps = {
      ...realFs,
      rename: (from, to) => {
        if (to === e.settingsPath && failures > 0) {
          failures -= 1;
          return Promise.reject(errno('EBUSY'));
        }
        return realFs.rename(from, to);
      },
    };
    const sleep = vi.fn(() => Promise.resolve());
    const clock = vi.fn(() => 0);
    await restoreBackup({ backupPath, settingsPath: e.settingsPath, fs, sleep, clock });
    expect(sleep.mock.calls.map((call) => (call as unknown as [number])[0])).toEqual([10, 20]);
    expect(clock).toHaveBeenCalled();
    expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
  });

  it('a restore that keeps failing is RESTORE_FAILED and the current file is left as it was', async () => {
    const e = env();
    const backupPath = await backupOf(new TextEncoder().encode('{"a":1}\n'));
    await writeFile(e.settingsPath, '{"current":true}');
    const fs: FsOps = {
      ...realFs,
      rename: (from, to) =>
        to === e.settingsPath ? Promise.reject(errno('EXDEV')) : realFs.rename(from, to),
    };
    const error = await failure(restoreBackup({ backupPath, settingsPath: e.settingsPath, fs }));
    expect(error.code).toBe('RESTORE_FAILED');
    expect(await readFile(e.settingsPath, 'utf8')).toBe('{"current":true}');
    // The temporary file of the atomic write is gone.
    expect(await listNames(e.settingsDir)).toEqual(['settings.json']);
    await expect(stat(backupPath)).resolves.toBeDefined();
  });
});
