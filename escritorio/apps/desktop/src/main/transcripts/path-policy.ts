// Path checks of the readers that follow a path coming from data (SR-044 transcripts, SR-045 session documents).
// Two stages: a LEXICAL one that needs no filesystem call at all (UNC, device paths, ADS, `..`, reserved names,
// outside the allowed root, wrong extension) and a FILESYSTEM one (no link/junction in any component below the root,
// regular file, real path inside the real root). A path that fails the first stage is never given to `fs`.
import fs from 'node:fs';
import path from 'node:path';

/** The few `fs` calls the policy makes (injected in tests to prove that rejected paths never reach the disk). */
export interface PolicyFs {
  lstatSync(p: string): {
    isSymbolicLink(): boolean;
    isFile(): boolean;
    isDirectory(): boolean;
    size: number;
    mtimeMs: number;
  };
  realpathSync(p: string): string;
}

export const realPolicyFs: PolicyFs = {
  lstatSync: (p) => fs.lstatSync(p),
  realpathSync: (p) => fs.realpathSync.native(p),
};

const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(?:\..*)?$/i;
const DRIVE_PATH = /^[A-Za-z]:\\/;

/** Absolute local drive path: `X:\...`, no UNC / `\\?\` / `\\.\` / `//`, no ADS (`:`), no NUL, no `..`/`.` segment. */
export function isLocalAbsolute(value: string): boolean {
  if (value.length < 3 || value.length > 4096) return false;
  if (value.includes('\0')) return false;
  const normalized = value.replaceAll('/', '\\');
  if (!DRIVE_PATH.test(normalized)) return false;
  if (normalized.slice(2).includes(':')) return false;
  const segments = normalized.slice(3).split('\\');
  for (const segment of segments) {
    if (segment === '') continue;
    if (segment === '..' || segment === '.') return false;
    // Windows silently drops trailing dots and spaces: `a.jsonl.` opens `a.jsonl`.
    if (segment.endsWith('.') || segment.endsWith(' ')) return false;
    if (RESERVED.test(segment)) return false;
  }
  return true;
}

/** Lexical containment, case-insensitive (NTFS): `child` strictly below `root`. */
export function isUnder(root: string, child: string): boolean {
  const r = path.win32.resolve(root).toLowerCase();
  const c = path.win32.resolve(child).toLowerCase();
  const prefix = r.endsWith('\\') ? r : `${r}\\`;
  return c.startsWith(prefix) && c.length > prefix.length;
}

export type PolicyRejection =
  | 'not_local_absolute'
  | 'outside_root'
  | 'bad_extension'
  | 'link_or_junction'
  | 'not_regular_file'
  | 'missing'
  | 'real_path_outside';

export type PolicyResult =
  | { readonly ok: true; readonly path: string; readonly size: number; readonly mtimeMs: number }
  | { readonly ok: false; readonly reason: PolicyRejection };

/** Lexical stage only. Returns the resolved path, or why it is refused. Makes no filesystem call. */
export function checkLexical(
  root: string,
  candidate: string,
  extensions: readonly string[],
): { ok: true; path: string } | { ok: false; reason: PolicyRejection } {
  if (!isLocalAbsolute(candidate) || !isLocalAbsolute(root))
    return { ok: false, reason: 'not_local_absolute' };
  const resolved = path.win32.resolve(candidate);
  if (!isUnder(root, resolved)) return { ok: false, reason: 'outside_root' };
  const lower = resolved.toLowerCase();
  if (!extensions.some((ext) => lower.endsWith(ext))) return { ok: false, reason: 'bad_extension' };
  return { ok: true, path: resolved };
}

function errnoOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/**
 * Full check of a file below `root`: lexical stage, then every component from `root` (inclusive) down to the file is
 * looked at with `lstat` (no symbolic link, no junction: libuv reports both as links), the file is regular and its
 * real path is inside the real path of `root`.
 */
export function checkFile(
  root: string,
  candidate: string,
  extensions: readonly string[],
  fsx: PolicyFs = realPolicyFs,
): PolicyResult {
  const lexical = checkLexical(root, candidate, extensions);
  if (!lexical.ok) return lexical;
  const resolvedRoot = path.win32.resolve(root);
  const relative = path.win32.relative(resolvedRoot, lexical.path);
  const parts = relative.split('\\').filter((p) => p !== '');
  let current = resolvedRoot;
  try {
    const rootInfo = fsx.lstatSync(current);
    if (rootInfo.isSymbolicLink()) return { ok: false, reason: 'link_or_junction' };
    if (!rootInfo.isDirectory()) return { ok: false, reason: 'missing' };
    let last = rootInfo;
    for (const part of parts) {
      current = path.win32.join(current, part);
      last = fsx.lstatSync(current);
      if (last.isSymbolicLink()) return { ok: false, reason: 'link_or_junction' };
    }
    if (!last.isFile()) return { ok: false, reason: 'not_regular_file' };
    const realRoot = fsx.realpathSync(resolvedRoot);
    const realFile = fsx.realpathSync(lexical.path);
    if (!isUnder(realRoot, realFile)) return { ok: false, reason: 'real_path_outside' };
    return { ok: true, path: lexical.path, size: last.size, mtimeMs: last.mtimeMs };
  } catch (error) {
    const code = errnoOf(error);
    return {
      ok: false,
      reason: code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'not_regular_file',
    };
  }
}
