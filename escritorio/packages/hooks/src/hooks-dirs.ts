import { lstat as nodeLstat } from 'node:fs/promises';

import { probeFolder } from './data-dirs.ts';
import { errnoCode, HooksInstallError, isHooksInstallError } from './errors.ts';
import { realFs, type FsOps } from './fs-ops.ts';
import { assertAbsolutePath, joinPath, resolveProfileHome } from './paths.ts';

/**
 * USO-01: the folder the native hooks write to and read from, `%USERPROFILE%\.abajur`.
 *
 * Why not `%LOCALAPPDATA%\Escritorio` any more: Claude Desktop is an MSIX package and its child processes (Claude Code
 * and so the hooks) see a VIRTUALISED AppData. Once the private copy of the package
 * (`%LOCALAPPDATA%\Packages\<package>\LocalCache\Local\...`) has a folder, which happens the first time any process
 * inside the package touches that path (on the user's machine: development runs of the app inside Claude Desktop
 * sessions), it shadows the real one: new files land there, invisible to the app, and stale files there hide the real
 * ones (the old `ctl.key`). The SEC-016 check of the hook then sees a final path that is not the spool and the line was
 * dropped (measured by the lead with the production hook; `docs/contratos/controle-pipe.md` §8). MSIX virtualises
 * AppData (and the registry) only: the profile folder itself is the same folder for the app and for every hook,
 * packaged or not, whatever the private copy holds.
 *
 * Layout ({@link hooksDirsOf}):
 *   <hooksDir>\spool\<AAAA-MM-DD>\<session>.jsonl   spool, written by `escritorio-hook observe`
 *   <hooksDir>\control\ctl.key (+ ctl.key.sealed)    control key, written by the app, read by `escritorio-hook-ctl`
 *   <hooksDir>\diag\<hook>.jsonl                     failures of the hooks, metadata only (hook-diag.ts)
 * The database and the rest of the app data stay in `%LOCALAPPDATA%\Escritorio`: only the app reads them.
 *
 * SR-012 (protected DACL, user only) is applied by the app (apps/desktop `secrets/data-acl.ts`); this module refuses a
 * reparse point (junction or symbolic link) as the root or as any of its three folders (`HOOKS_DIR_UNSAFE`), so nothing
 * the app writes or reads there is carried somewhere else. The root's own ancestors (the profile folder) are not
 * judged: a redirected profile is the user's choice.
 *
 * Every function takes the folder explicitly; only {@link resolveHooksDataDir} looks at an environment, and only the one
 * its caller passes.
 */

export const HOOKS_DIR_NAME = '.abajur';
export const HOOKS_SPOOL_DIR_NAME = 'spool';
export const HOOKS_CONTROL_DIR_NAME = 'control';
export const HOOKS_DIAG_DIR_NAME = 'diag';
export const HOOKS_KEY_FILE_NAME = 'ctl.key';

export interface HooksDirs {
  /** `%USERPROFILE%\.abajur`. */
  readonly root: string;
  /** `<root>\spool`: `spool_dir` of `escritorio-hook.json`. */
  readonly spool: string;
  /** `<root>\control`: the control key and its sealed copy. */
  readonly control: string;
  /** `<root>\diag`: the diagnostic files of the hooks (hook-diag.ts). */
  readonly diag: string;
  /** `<root>\control\ctl.key`: `key_file` of `escritorio-hook.json`. */
  readonly keyFile: string;
}

export function hooksDirsOf(hooksDir: string): HooksDirs {
  assertAbsolutePath('hooksDir', hooksDir);
  const control = joinPath(hooksDir, HOOKS_CONTROL_DIR_NAME);
  return {
    root: hooksDir,
    spool: joinPath(hooksDir, HOOKS_SPOOL_DIR_NAME),
    control,
    diag: joinPath(hooksDir, HOOKS_DIAG_DIR_NAME),
    keyFile: joinPath(control, HOOKS_KEY_FILE_NAME),
  };
}

export interface ResolveHooksDataDirOptions {
  /** Environment to read. Always passed by the caller: this function never touches `process.env`. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

/**
 * `<profile>\.abajur`, the profile resolved like `resolveSettingsPath` does (`USERPROFILE`, `HOMEDRIVE`+`HOMEPATH`,
 * `HOME`). `CLAUDE_CONFIG_DIR` plays no part. Throws HOME_NOT_RESOLVED when no profile folder can be resolved.
 */
export function resolveHooksDataDir(options: ResolveHooksDataDirOptions): string {
  return joinPath(resolveProfileHome({ env: options.env }), HOOKS_DIR_NAME);
}

/** `lstat` as the checks below need it (test seam; default `node:fs/promises`). */
export type LstatFn = (
  path: string,
) => Promise<{ isSymbolicLink(): boolean; isDirectory(): boolean }>;

export interface EnsureHooksDirsOptions {
  /** `%USERPROFILE%\.abajur` in production (`resolveHooksDataDir`), a temporary folder in tests. No default. */
  readonly hooksDir: string;
  readonly fs?: FsOps;
  readonly lstat?: LstatFn;
}

function unsafe(path: string): HooksInstallError {
  return new HooksInstallError(
    'HOOKS_DIR_UNSAFE',
    'a folder of the hooks is a junction or a symbolic link; it is not used',
    { path },
  );
}

/**
 * Creates the root and its three folders and checks each one right after (root first, so a junction at the root is
 * refused before anything is created through it): a real directory, not a reparse point. Then a probe file is written,
 * read back and removed in the spool. Throws `HOOKS_DIR_UNSAFE` for a reparse point and `DATA_DIRS_FAILED` for any
 * other failure. Idempotent.
 */
export async function ensureHooksDirs(options: EnsureHooksDirsOptions): Promise<HooksDirs> {
  const dirs = hooksDirsOf(options.hooksDir);
  const fs = options.fs ?? realFs;
  const lstat = options.lstat ?? nodeLstat;
  for (const folder of [dirs.root, dirs.spool, dirs.control, dirs.diag]) {
    try {
      await fs.mkdir(folder);
      const info = await lstat(folder);
      if (info.isSymbolicLink()) throw unsafe(folder);
      if (!info.isDirectory()) throw new Error('not a directory');
    } catch (error) {
      if (isHooksInstallError(error)) throw error;
      throw new HooksInstallError(
        'DATA_DIRS_FAILED',
        'could not create or verify a folder of the hooks',
        { path: folder, cause: error },
      );
    }
  }
  try {
    await probeFolder(dirs.spool, fs);
  } catch (error) {
    throw new HooksInstallError(
      'DATA_DIRS_FAILED',
      'the spool folder of the hooks is not writable',
      {
        path: dirs.spool,
        cause: error,
      },
    );
  }
  return dirs;
}

export interface HooksDirsInspection {
  /** The root and its three folders exist as real directories (no reparse point). */
  readonly ok: boolean;
  /** One of them exists as a junction or symbolic link: none of them may be used (`hooks_dir_unsafe`). */
  readonly unsafe: boolean;
  readonly rootExists: boolean;
  readonly spoolExists: boolean;
  readonly controlExists: boolean;
  readonly diagExists: boolean;
}

type Kind = 'missing' | 'dir' | 'link' | 'other';

async function kindOf(path: string, lstat: LstatFn): Promise<Kind> {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) return 'link';
    return info.isDirectory() ? 'dir' : 'other';
  } catch (error) {
    const code = errnoCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'missing';
    throw error;
  }
}

/** Read-only check (creates nothing, writes nothing): used by `status` and before reading the folders. */
export async function inspectHooksDirs(
  hooksDir: string,
  options: { readonly lstat?: LstatFn } = {},
): Promise<HooksDirsInspection> {
  const dirs = hooksDirsOf(hooksDir);
  const lstat = options.lstat ?? nodeLstat;
  const [root, spool, control, diag] = await Promise.all(
    [dirs.root, dirs.spool, dirs.control, dirs.diag].map((p) => kindOf(p, lstat)),
  );
  const kinds = [root, spool, control, diag];
  return {
    ok: kinds.every((k) => k === 'dir'),
    unsafe: kinds.includes('link'),
    rootExists: root === 'dir',
    spoolExists: root === 'dir' && spool === 'dir',
    controlExists: root === 'dir' && control === 'dir',
    diagExists: root === 'dir' && diag === 'dir',
  };
}
