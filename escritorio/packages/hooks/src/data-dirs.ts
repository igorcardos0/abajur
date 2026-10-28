import { join } from 'node:path';

import { errnoCode, HooksInstallError } from './errors.ts';
import { randomSuffix, realFs, writeFully, type FsOps } from './fs-ops.ts';
import { assertAbsolutePath } from './paths.ts';

/**
 * Data folders of the app (`<dataDir>\spool`, `<dataDir>\backups`, `<dataDir>\logs`).
 *
 * Why they are created BEFORE the hooks are registered (spike O0-BE-01 (b)): Claude Desktop runs its sessions inside
 * an MSIX package, which virtualises writes to `%LOCALAPPDATA%` that target a folder that does not exist. A hook
 * running there would write the spool into the package's private copy of the folder, invisible to the app. If the
 * real folder already exists (created by the app, outside the package) the hook writes to the real one, sub-folders
 * included. So the folders must exist before the first hook runs, and are re-checked on every open.
 *
 * ACLs (SR-012) are the O2 task and are deliberately not touched here.
 */

export const SPOOL_DIR_NAME = 'spool';
export const BACKUPS_DIR_NAME = 'backups';
export const LOGS_DIR_NAME = 'logs';

export interface DataDirs {
  readonly dataDir: string;
  readonly spool: string;
  readonly backups: string;
  readonly logs: string;
}

export function dataDirsOf(dataDir: string): DataDirs {
  return {
    dataDir,
    spool: join(dataDir, SPOOL_DIR_NAME),
    backups: join(dataDir, BACKUPS_DIR_NAME),
    logs: join(dataDir, LOGS_DIR_NAME),
  };
}

export interface EnsureDataDirsOptions {
  /** Production value: `%LOCALAPPDATA%\Escritorio`, resolved by the caller. There is no default. */
  readonly dataDir: string;
  readonly fs?: FsOps;
}

async function probe(folder: string, fs: FsOps): Promise<void> {
  const file = join(folder, `.probe-${randomSuffix()}`);
  const payload = new TextEncoder().encode(`escritorio-probe-${randomSuffix()}`);
  let created = false;
  try {
    const handle = await fs.open(file, 'wx');
    created = true;
    try {
      await writeFully(handle, payload);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const back = await fs.readFile(file);
    if (Buffer.compare(back, payload) !== 0) throw new Error('probe file read back differently');
  } finally {
    if (created) await fs.unlink(file).catch(() => undefined);
  }
}

/** Creates the three folders, then checks each: it is a directory and a probe file can be written, read and removed. */
export async function ensureDataDirs(options: EnsureDataDirsOptions): Promise<DataDirs> {
  assertAbsolutePath('dataDir', options.dataDir);
  const fs = options.fs ?? realFs;
  const dirs = dataDirsOf(options.dataDir);
  for (const folder of [dirs.spool, dirs.backups, dirs.logs]) {
    try {
      await fs.mkdir(folder);
      const info = await fs.stat(folder);
      if (!info.isDirectory()) throw new Error('not a directory');
      await probe(folder, fs);
    } catch (error) {
      throw new HooksInstallError('DATA_DIRS_FAILED', 'could not create or verify a data folder', {
        path: folder,
        cause: error,
      });
    }
  }
  return dirs;
}

export interface DataDirsInspection {
  readonly ok: boolean;
  readonly spoolExists: boolean;
  readonly backupsExists: boolean;
  readonly logsExists: boolean;
}

async function isDirectory(path: string, fs: FsOps): Promise<boolean> {
  try {
    return (await fs.stat(path)).isDirectory();
  } catch (error) {
    if (errnoCode(error) === 'ENOENT' || errnoCode(error) === 'ENOTDIR') return false;
    throw error;
  }
}

/** Read-only check (creates nothing, writes nothing): used by `status`. */
export async function inspectDataDirs(
  dataDir: string,
  fs: FsOps = realFs,
): Promise<DataDirsInspection> {
  assertAbsolutePath('dataDir', dataDir);
  const dirs = dataDirsOf(dataDir);
  const [spoolExists, backupsExists, logsExists] = await Promise.all([
    isDirectory(dirs.spool, fs),
    isDirectory(dirs.backups, fs),
    isDirectory(dirs.logs, fs),
  ]);
  return { ok: spoolExists && backupsExists && logsExists, spoolExists, backupsExists, logsExists };
}
