// Layout of the spool written by the native hook (packages/hooks/native/crates/escritorio-hook/src/spool.rs):
//   <spool>\<AAAA-MM-DD>\<session>.jsonl        (session = sanitized `session_id` or its SHA-256, or `unknown`)
//   <spool>\<AAAA-MM-DD>\<session>-r<N>.jsonl   (rotation from 64 MiB, N = 2, 3, ...)
// plus the files the cleanup renamed before deleting them (`<stem>.c<8 hex>.jsonl`, see cleanup in engine.ts).
// Only regular files whose real path stays inside the spool are ever read (no link, no junction).
import fs from 'node:fs';
import path from 'node:path';

export const DAY_DIR_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const SPOOL_FILE_PATTERN = /^[A-Za-z0-9_-]{1,64}(?:-r\d{1,4})?(?:\.c[0-9a-f]{8})?\.jsonl$/;
const TOMB_PATTERN = /\.c[0-9a-f]{8}\.jsonl$/;

export interface SpoolFileRef {
  /**
   * `<prefix>AAAA-MM-DD/<name>`: stable key of the checkpoint (never absolute). The prefix names the spool root
   * (spool-roots.ts, USO-01): `''` for `<dataDir>\spool`, `abajur/` for `<hooksDir>\spool`, `msix-<package>/`.
   */
  readonly key: string;
  readonly path: string;
  readonly day: string;
  /** Renamed by the cleanup and waiting to be deleted. */
  readonly tomb: boolean;
}

export function keyOf(day: string, name: string, prefix = ''): string {
  return `${prefix}${day}/${name}`;
}

export function isTombName(name: string): boolean {
  return TOMB_PATTERN.test(name);
}

/** `<stem>.c<hex>.jsonl` for `<stem>.jsonl`. */
export function tombNameOf(name: string, hex8: string): string {
  return `${name.slice(0, -'.jsonl'.length)}.c${hex8}.jsonl`;
}

/** UTC day of an instant (`AAAA-MM-DD`), the folder the hook writes to. */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function realOrNull(p: string): string | null {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

/** True when `child` is strictly below `parent` (case-insensitive, as NTFS). */
export function isInside(parent: string, child: string): boolean {
  const p = path.resolve(parent).toLowerCase();
  const c = path.resolve(child).toLowerCase();
  const withSep = p.endsWith(path.sep) ? p : p + path.sep;
  return c.startsWith(withSep) && c.length > withSep.length;
}

export interface SpoolListing {
  readonly files: SpoolFileRef[];
  /** Day folders seen (sorted), for the cleanup of empty past days. */
  readonly days: string[];
  /** Entries skipped because they are links/junctions or escape the spool. */
  readonly rejected: number;
}

/**
 * Lists every spool file of every day folder. Links and junctions are skipped (a `Dirent` of a reparse point is a
 * symbolic link for libuv) and the real path of each new file is checked by the caller with {@link verifyInside}.
 */
export function listSpoolFiles(spoolDir: string, prefix = ''): SpoolListing {
  const files: SpoolFileRef[] = [];
  const days: string[] = [];
  let rejected = 0;
  let dayEntries: fs.Dirent[];
  try {
    dayEntries = fs.readdirSync(spoolDir, { withFileTypes: true });
  } catch {
    return { files, days, rejected };
  }
  for (const dayEntry of dayEntries) {
    if (!DAY_DIR_PATTERN.test(dayEntry.name)) continue;
    if (dayEntry.isSymbolicLink() || !dayEntry.isDirectory()) {
      rejected += 1;
      continue;
    }
    days.push(dayEntry.name);
    const dayPath = path.join(spoolDir, dayEntry.name);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dayPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!SPOOL_FILE_PATTERN.test(entry.name)) continue;
      if (entry.isSymbolicLink() || !entry.isFile()) {
        rejected += 1;
        continue;
      }
      files.push({
        key: keyOf(dayEntry.name, entry.name, prefix),
        path: path.join(dayPath, entry.name),
        day: dayEntry.name,
        tomb: isTombName(entry.name),
      });
    }
  }
  days.sort();
  return { files, days, rejected };
}

/** The real path of `file` is a regular file inside the real path of `spoolDir`. */
export function verifyInside(spoolDir: string, file: string): boolean {
  const realSpool = realOrNull(spoolDir);
  const realFile = realOrNull(file);
  if (realSpool === null || realFile === null) return false;
  try {
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink()) return false;
  } catch {
    return false;
  }
  return isInside(realSpool, realFile);
}
