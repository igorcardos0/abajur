import { join } from 'node:path';

import { atomicWriteFile } from './atomic-write.ts';
import { errnoCode, HooksInstallError } from './errors.ts';
import { bytesEqual, realFs, sha256Hex, writeFully, type FsOps } from './fs-ops.ts';

/**
 * Dated backups of `settings.json` (SR-014, HI-07, HI-10).
 *
 * Before every write the previous bytes are copied to `<backupDir>\settings-<AAAA-MM-DDTHH-mm-ss-SSSZ>.json`, the
 * copy is read back and compared by SHA-256, and only the newest {@link BACKUP_KEEP} files of that name pattern
 * are kept (foreign files in the folder are never touched).
 */

export const BACKUP_KEEP = 20;
const BACKUP_NAME = /^settings-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/;

export function isBackupFileName(name: string): boolean {
  return BACKUP_NAME.test(name);
}

/** `2026-10-27T12:34:56.789Z` -> `settings-2026-10-27T12-34-56-789Z.json`. */
export function backupFileName(date: Date): string {
  return `settings-${date.toISOString().replace(/[:.]/g, '-')}.json`;
}

export interface CreateBackupOptions {
  readonly backupDir: string;
  /** The exact bytes of the file being replaced. */
  readonly bytes: Uint8Array;
  readonly now: () => Date;
  readonly fs?: FsOps;
  readonly keep?: number;
}

export interface BackupResult {
  readonly backupPath: string;
  readonly sha256: string;
}

/** Creates, verifies and prunes. Returns the path of the verified backup. */
export async function createBackup(options: CreateBackupOptions): Promise<BackupResult> {
  const fs = options.fs ?? realFs;
  const { backupDir, bytes } = options;
  try {
    await fs.mkdir(backupDir);
  } catch (error) {
    throw new HooksInstallError('BACKUP_FAILED', 'could not create the backup folder', {
      path: backupDir,
      cause: error,
    });
  }

  // Same-millisecond collisions move to the next millisecond so the name stays in the documented pattern.
  let at = options.now().getTime();
  let backupPath = '';
  for (let attempt = 0; ; attempt++) {
    backupPath = join(backupDir, backupFileName(new Date(at)));
    try {
      const handle = await fs.open(backupPath, 'wx');
      try {
        await writeFully(handle, bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      break;
    } catch (error) {
      const exists = errnoCode(error) === 'EEXIST';
      if (exists && attempt < 1000) {
        at += 1;
        continue;
      }
      // Never delete a file this call did not create (EEXIST means somebody else's file is there).
      if (!exists) await fs.unlink(backupPath).catch(() => undefined);
      throw new HooksInstallError('BACKUP_FAILED', 'could not write the backup', {
        path: backupPath,
        cause: error,
      });
    }
  }

  // Readable and identical (SHA-256) or it does not count as a backup.
  let copy: Uint8Array;
  try {
    copy = await fs.readFile(backupPath);
  } catch (error) {
    await fs.unlink(backupPath).catch(() => undefined);
    throw new HooksInstallError('BACKUP_VERIFY_FAILED', 'the backup could not be read back', {
      path: backupPath,
      cause: error,
    });
  }
  const expected = sha256Hex(bytes);
  if (sha256Hex(copy) !== expected) {
    await fs.unlink(backupPath).catch(() => undefined);
    throw new HooksInstallError(
      'BACKUP_VERIFY_FAILED',
      'the backup differs from the original (SHA-256)',
      {
        path: backupPath,
      },
    );
  }

  await pruneBackups(backupDir, options.keep ?? BACKUP_KEEP, fs);
  return { backupPath, sha256: expected };
}

/** Deletes the oldest backups beyond `keep`. Only files that match the backup name pattern are considered. */
export async function pruneBackups(
  backupDir: string,
  keep: number,
  fs: FsOps = realFs,
): Promise<void> {
  const names = (await fs.readdir(backupDir)).filter(isBackupFileName).sort();
  const excess = names.length - keep;
  for (let i = 0; i < excess; i++) {
    const name = names[i];
    if (name !== undefined) await fs.unlink(join(backupDir, name)).catch(() => undefined);
  }
}

/** Backups in `backupDir`, oldest first. */
export async function listBackups(backupDir: string, fs: FsOps = realFs): Promise<string[]> {
  try {
    return (await fs.readdir(backupDir))
      .filter(isBackupFileName)
      .sort()
      .map((name) => join(backupDir, name));
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return [];
    throw error;
  }
}

export interface RestoreBackupOptions {
  readonly backupPath: string;
  readonly settingsPath: string;
  readonly fs?: FsOps;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly clock?: () => number;
}

/** Puts the backup back as `settingsPath`, byte for byte, through the atomic write. */
export async function restoreBackup(options: RestoreBackupOptions): Promise<void> {
  const fs = options.fs ?? realFs;
  let bytes: Uint8Array;
  try {
    bytes = await fs.readFile(options.backupPath);
  } catch (error) {
    throw new HooksInstallError('BACKUP_NOT_FOUND', 'the backup file could not be read', {
      path: options.backupPath,
      cause: error,
    });
  }
  await atomicWriteFile(options.settingsPath, bytes, {
    fs,
    errorCode: 'RESTORE_FAILED',
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    ...(options.clock === undefined ? {} : { clock: options.clock }),
  });
  const written = await fs.readFile(options.settingsPath).catch((cause: unknown) => {
    throw new HooksInstallError('RESTORE_FAILED', 'the restored file could not be read back', {
      path: options.settingsPath,
      backupPath: options.backupPath,
      cause,
    });
  });
  if (!bytesEqual(written, bytes)) {
    throw new HooksInstallError('RESTORE_FAILED', 'the restored file differs from the backup', {
      path: options.settingsPath,
      backupPath: options.backupPath,
    });
  }
}
