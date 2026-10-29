// USO-01: where the native hooks write and read now, outside the AppData that the MSIX package of Claude Desktop
// virtualises (docs/techlead/tarefas/USO-01._comum.md §2-3):
//   hooksDir    = `%USERPROFILE%\.abajur` (spool, control key, diagnostics of the hooks);
//   packagesDir = `%LOCALAPPDATA%\Packages` (where a hook running inside an MSIX package left its spool before USO-01;
//                 the ingestor imports it once, read only).
// Pure: it reads only the environment it is given. The database and the rest of the app data stay in
// `%LOCALAPPDATA%\Escritorio` (`resolveControlDataDir`).
import path from 'node:path';

import { resolveHooksDataDir, resolveProfileHome } from '@escritorio/hooks';

// The control one (zod + contracts only): the ingest one pulls the database module in through its query list.
import { isAbsoluteLocalPath } from './control/host/port-protocol.ts';

export const PACKAGES_DIR_NAME = 'Packages';

/** The hooks folder could not be resolved as an absolute local path (no profile, UNC, `..`). Carries no path. */
export class HooksDataPathError extends Error {
  readonly code = 'hooks_dir_invalid' as const;
  constructor() {
    super('hooks data: the folder of the hooks could not be resolved');
    this.name = 'HooksDataPathError';
  }
}

export interface HooksDataPaths {
  /** `%USERPROFILE%\.abajur`, normalized, absolute and local. */
  readonly hooksDir: string;
  /** `%LOCALAPPDATA%\Packages`, or `undefined` when LOCALAPPDATA is not an absolute local path (no MSIX import). */
  readonly packagesDir: string | undefined;
}

type Env = Readonly<Record<string, string | undefined>>;

/** Throws {@link HooksDataPathError} (`hooks_dir_invalid`) when `hooksDir` cannot be resolved. */
export function resolveHooksDataPaths(env: Env): HooksDataPaths {
  let resolved: string;
  try {
    // `..` in the profile is refused as written (the join below would silently resolve it).
    if (resolveProfileHome({ env }).split(/[\\/]/).includes('..')) throw new HooksDataPathError();
    resolved = resolveHooksDataDir({ env });
  } catch {
    throw new HooksDataPathError();
  }
  const hooksDir = path.win32.normalize(resolved);
  if (!isAbsoluteLocalPath(hooksDir)) throw new HooksDataPathError();

  const local = env.LOCALAPPDATA;
  let packagesDir: string | undefined;
  if (local !== undefined && isAbsoluteLocalPath(local)) {
    const candidate = path.win32.join(path.win32.normalize(local), PACKAGES_DIR_NAME);
    packagesDir = isAbsoluteLocalPath(candidate) ? candidate : undefined;
  }
  return { hooksDir, packagesDir };
}
