import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BACKUP_KEEP,
  backupFileName,
  createBackup,
  isBackupFileName,
  listBackups,
  restoreBackup,
} from './backup.ts';
import { realFs, sha256Hex, type FsOps } from './fs-ops.ts';
import { install } from './installer.ts';
import { listNames, tickingClock, useTestEnv } from './test-utils/env.ts';

const env = useTestEnv();

describe('backup (SR-014)', () => {
  it('names files settings-AAAA-MM-DDTHH-mm-ss-SSSZ.json', () => {
    expect(backupFileName(new Date(Date.UTC(2026, 9, 27, 12, 34, 56, 789)))).toBe(
      'settings-2026-10-27T12-34-56-789Z.json',
    );
    expect(isBackupFileName('settings-2026-10-27T12-34-56-789Z.json')).toBe(true);
    expect(isBackupFileName('settings-2026-10-27T12-34-56-789Z.json.bak')).toBe(false);
    expect(isBackupFileName('notes.json')).toBe(false);
  });

  it('writes an identical copy (same SHA-256) and returns its hash', async () => {
    const bytes = Uint8Array.from([
      0xef,
      0xbb,
      0xbf,
      ...new TextEncoder().encode('{"a":1}\r\n'),
      0x00,
      0xff,
    ]);
    const result = await createBackup({ backupDir: env().backupDir, bytes, now: tickingClock() });
    expect(sha256Hex(await readFile(result.backupPath))).toBe(sha256Hex(bytes));
    expect(result.sha256).toBe(sha256Hex(bytes));
    expect(result.backupPath.startsWith(env().backupDir)).toBe(true);
  });

  it('two backups in the same millisecond get different names in the same pattern', async () => {
    const now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 0));
    const a = await createBackup({ backupDir: env().backupDir, bytes: new Uint8Array([1]), now });
    const b = await createBackup({ backupDir: env().backupDir, bytes: new Uint8Array([2]), now });
    expect(a.backupPath).not.toBe(b.backupPath);
    expect(isBackupFileName(join(b.backupPath).split(/[\\/]/).pop() ?? '')).toBe(true);
    expect(await readFile(a.backupPath)).toEqual(Buffer.from([1]));
  });

  it('keeps the newest 20 and never touches foreign files', async () => {
    const e = env();
    const clock = tickingClock();
    await createBackup({ backupDir: e.backupDir, bytes: new Uint8Array([0]), now: clock });
    await writeFile(join(e.backupDir, 'notes.txt'), 'mine');
    for (let i = 1; i <= 24; i++) {
      await createBackup({ backupDir: e.backupDir, bytes: new Uint8Array([i]), now: clock });
    }
    const names = await listNames(e.backupDir);
    expect(names.filter(isBackupFileName)).toHaveLength(BACKUP_KEEP);
    expect(names).toContain('notes.txt');
    const oldest = (await listBackups(e.backupDir))[0] ?? '';
    expect(await readFile(oldest)).toEqual(Buffer.from([5]));
  });

  it('fails (and removes the copy) when the copy differs from the original', async () => {
    const fs: FsOps = {
      ...realFs,
      readFile: async (path) =>
        path.includes('settings-') ? new Uint8Array([9, 9, 9]) : realFs.readFile(path),
    };
    await expect(
      createBackup({
        backupDir: env().backupDir,
        bytes: new Uint8Array([1, 2, 3]),
        now: tickingClock(),
        fs,
      }),
    ).rejects.toMatchObject({ code: 'BACKUP_VERIFY_FAILED' });
    expect(await listBackups(env().backupDir)).toEqual([]);
  });

  it('fails when the copy cannot be read back', async () => {
    const fs: FsOps = {
      ...realFs,
      readFile: (path) =>
        path.includes('settings-') ? Promise.reject(new Error('gone')) : realFs.readFile(path),
    };
    await expect(
      createBackup({
        backupDir: env().backupDir,
        bytes: new Uint8Array([1]),
        now: tickingClock(),
        fs,
      }),
    ).rejects.toMatchObject({ code: 'BACKUP_VERIFY_FAILED' });
  });

  it('restoreBackup gives the bytes back exactly (BOM, CRLF, invalid UTF-8 included)', async () => {
    const e = env();
    const original = Uint8Array.from([0xef, 0xbb, 0xbf, 0x7b, 0x0d, 0x0a, 0x7d, 0xff, 0xfe]);
    await writeFile(e.settingsPath, original);
    const { backupPath } = await createBackup({
      backupDir: e.backupDir,
      bytes: original,
      now: tickingClock(),
    });
    await writeFile(e.settingsPath, '{"changed":true}');
    await restoreBackup({ backupPath, settingsPath: e.settingsPath });
    expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
    expect(await listNames(e.settingsDir)).toEqual(['settings.json']);
  });

  it('restoreBackup reports a missing backup with its path', async () => {
    const missing = join(env().backupDir, 'settings-2026-01-01T00-00-00-000Z.json');
    await expect(
      restoreBackup({ backupPath: missing, settingsPath: env().settingsPath }),
    ).rejects.toMatchObject({
      code: 'BACKUP_NOT_FOUND',
      path: missing,
    });
  });

  it('21 installs leave 20 backups, each one the file as it was before that install', async () => {
    const e = env();
    const clock = tickingClock();
    const options = {
      settingsPath: e.settingsPath,
      backupDir: e.backupDir,
      binDir: e.binDir,
      dataDir: e.dataDir,
      hooksDir: e.hooksDir,
      appExePath: join(e.root, 'Escritorio.exe'),
    };
    await install({ ...options, controlEnabled: false, now: clock }); // creates the file: no backup
    const seen: string[] = [];
    for (let i = 0; i < 21; i++) {
      const before = sha256Hex(await readFile(e.settingsPath));
      const result = await install({ ...options, controlEnabled: i % 2 === 0, now: clock });
      expect(result.changed).toBe(true);
      expect(sha256Hex(await readFile(result.backupPath ?? ''))).toBe(before);
      seen.push(result.backupPath ?? '');
    }
    const backups = await listBackups(e.backupDir);
    expect(backups).toHaveLength(20);
    expect(backups).toEqual(seen.slice(1));
  });
});
