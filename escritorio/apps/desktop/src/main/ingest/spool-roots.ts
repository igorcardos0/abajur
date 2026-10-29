// USO-01: the spool folders the engine reads (docs/techlead/tarefas/USO-01._comum.md §3). Every root has the same
// layout (spool-files.ts) and its files go through the same `verifyInside(<root>, file)` and the same line pipeline;
// what changes is the prefix of their checkpoint keys and what the engine may do there:
//   main    `<hooksDir>\spool`  (`%USERPROFILE%\.abajur\spool`), prefix `abajur/`: scanned every time, `fs.watch`,
//           normal cleanup (SR-048). Where the hooks write since USO-01.
//   legacy  `<dataDir>\spool`   (`%LOCALAPPDATA%\Escritorio\spool`), no prefix: the keys it always had, so the existing
//           checkpoints keep their meaning and nothing is read twice. Scanned every time, `fs.watch`, normal cleanup.
//           Without `hooksDir` it is the only root (the engine as before USO-01).
//   import  `<packagesDir>\<package>\LocalCache\Local\Escritorio\spool`, prefix `msix-<package>/`: what a hook running
//           inside an MSIX package (Claude Desktop) wrote into its virtualised AppData before USO-01. Found once at
//           start, scanned on the first scan and then every `importScanEveryMs`, NO `fs.watch` and NO cleanup: it is
//           another app's storage, never renamed, deleted or emptied; its checkpoints keep it from being read twice.
import fs from 'node:fs';
import path from 'node:path';

export type SpoolRootKind = 'main' | 'legacy' | 'import';

export interface SpoolRoot {
  readonly kind: SpoolRootKind;
  /** The spool folder itself (day folders below it). */
  readonly dir: string;
  /** Prepended to `AAAA-MM-DD/<name>` to make the checkpoint key (`''` for the legacy root). */
  readonly prefix: string;
}

export const MAIN_SPOOL_PREFIX = 'abajur/';
export const IMPORT_SPOOL_PREFIX = 'msix-';
/** Names of the packages whose spool is imported (the folder names Windows gives MSIX packages, and nothing else). */
export const PACKAGE_NAME_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
/** Below `<packagesDir>\<package>`: where `%LOCALAPPDATA%\Escritorio\spool` lands for a packaged process. */
export const PACKAGE_SPOOL_SEGMENTS = ['LocalCache', 'Local', 'Escritorio', 'spool'] as const;
/** Longest checkpoint key (`QuarantineRangeSchema.key` of protocol.ts). */
export const MAX_SPOOL_KEY_LENGTH = 256;
/** Bound of the import roots (a machine has a few hundred packages; at most a handful ever ran a hook). */
export const MAX_IMPORT_ROOTS = 64;

export function mainRoot(hooksDir: string): SpoolRoot {
  return { kind: 'main', dir: path.join(hooksDir, 'spool'), prefix: MAIN_SPOOL_PREFIX };
}

export function legacyRoot(dataDir: string): SpoolRoot {
  return { kind: 'legacy', dir: path.join(dataDir, 'spool'), prefix: '' };
}

export interface ImportDiscovery {
  readonly roots: SpoolRoot[];
  /** Packages whose `LocalCache\Local\Escritorio\spool` (or a folder on the way) is a junction/link: ignored. */
  readonly linked: number;
  /** Packages skipped for their name, or beyond {@link MAX_IMPORT_ROOTS}. */
  readonly skipped: number;
}

type Kind = 'missing' | 'dir' | 'link' | 'other';

function kindOf(p: string): Kind {
  let info: fs.Stats | undefined;
  try {
    info = fs.lstatSync(p, { throwIfNoEntry: false });
  } catch {
    return 'other';
  }
  if (info === undefined) return 'missing';
  if (info.isSymbolicLink()) return 'link';
  return info.isDirectory() ? 'dir' : 'other';
}

/**
 * The spool folders left inside MSIX packages. A package qualifies when its name matches {@link PACKAGE_NAME_PATTERN},
 * it is a real directory, and each of `LocalCache`, `Local`, `Escritorio` and `spool` below it is a real directory (no
 * junction, no symbolic link: a reparse point anywhere on the way would carry the reading somewhere else). Synchronous
 * and read only (one `readdir` and a few `lstat` per package); called once, at start. Never throws.
 */
export function discoverImportRoots(packagesDir: string): ImportDiscovery {
  const roots: SpoolRoot[] = [];
  let linked = 0;
  let skipped = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(packagesDir, { withFileTypes: true });
  } catch {
    return { roots, linked, skipped };
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const name = entry.name;
    if (!PACKAGE_NAME_PATTERN.test(name) || name === '.' || name === '..') {
      skipped += 1;
      continue;
    }
    let dir = path.join(packagesDir, name);
    let verdict: Kind = 'dir';
    for (const segment of PACKAGE_SPOOL_SEGMENTS) {
      dir = path.join(dir, segment);
      verdict = kindOf(dir);
      if (verdict !== 'dir') break;
    }
    if (verdict === 'link') {
      linked += 1;
      continue;
    }
    if (verdict !== 'dir') continue;
    if (roots.length >= MAX_IMPORT_ROOTS) {
      skipped += 1;
      continue;
    }
    roots.push({ kind: 'import', dir, prefix: `${IMPORT_SPOOL_PREFIX}${name}/` });
  }
  return { roots, linked, skipped };
}
