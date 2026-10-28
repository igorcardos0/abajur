// Extra defence on the folder of a hosted session (SR-091, SD-09). The main decides first (native picker,
// warning for Desktop/Documents); the host refuses again, so a compromised caller cannot start a session in
// a folder where `acceptEdits` would be the whole user profile.
//
// Pure: Windows path rules (`path.win32`) on any platform, environment passed in. It does not touch the disk, so
// it cannot see through junctions or symlinks: resolving them (realpath) is the main's job before it calls us.
import path from 'node:path';

export type FolderRejection =
  | 'invalid'
  | 'not_absolute'
  | 'unc'
  | 'drive_root'
  | 'user_profile'
  | 'windows_dir'
  | 'program_files'
  | 'claude_config'
  | 'short_name';

export type FolderAssessment =
  | { readonly ok: true; readonly cwd: string }
  | { readonly ok: false; readonly reason: FolderRejection };

export type FolderEnv = Readonly<Record<string, string | undefined>>;

const w = path.win32;
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;
// Characters that cannot appear in a Windows path (':' only as the drive designator, handled separately).
const INVALID_CHARS = /[<>"|?*]/;
// 8.3 aliases such as PROGRA~1 hide the real folder name from the checks below.
const SHORT_NAME = /^[^\s~.]{1,6}~[1-9][0-9]*(?:\.[^.]{0,3})?$/;

/** Case-insensitive environment lookup (Windows variable names ignore case; plain objects do not). */
function envValue(env: FolderEnv, name: string): string | undefined {
  const exact = env[name];
  if (typeof exact === 'string' && exact.length > 0) return exact;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === wanted && typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

interface Canonical {
  readonly drive: string;
  /** Lowercase segments, trailing dots/spaces stripped (Windows ignores them). */
  readonly segments: readonly string[];
  readonly normalized: string;
}

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) if (value.charCodeAt(i) < 0x20) return true;
  return false;
}

function canonicalize(input: string): Canonical | 'invalid' | 'short_name' {
  if (INVALID_CHARS.test(input) || hasControlCharacter(input) || input.slice(2).includes(':')) {
    return 'invalid';
  }
  let normalized = w.normalize(input);
  while (normalized.length > 3 && normalized.endsWith('\\')) normalized = normalized.slice(0, -1);
  const drive = normalized.slice(0, 2).toLowerCase();
  const rest = normalized.slice(3);
  const raw = rest.length === 0 ? [] : rest.split('\\');
  const segments: string[] = [];
  for (const segment of raw) {
    if (SHORT_NAME.test(segment)) return 'short_name';
    const stripped = segment.replace(/[. ]+$/, '').toLowerCase();
    if (stripped.length === 0) return 'invalid';
    segments.push(stripped);
  }
  return { drive, segments, normalized };
}

function isSameOrInside(candidate: Canonical, base: Canonical): boolean {
  if (candidate.drive !== base.drive) return false;
  if (candidate.segments.length < base.segments.length) return false;
  return base.segments.every((segment, i) => candidate.segments[i] === segment);
}

function isSameFolder(a: Canonical, b: Canonical): boolean {
  return a.segments.length === b.segments.length && isSameOrInside(a, b);
}

function canonicalOfEnv(env: FolderEnv, ...names: string[]): Canonical | undefined {
  for (const name of names) {
    const value = envValue(env, name);
    if (value === undefined || !DRIVE_PATH.test(value) || value.startsWith('\\\\')) continue;
    const canon = canonicalize(value);
    if (typeof canon !== 'string') return canon;
  }
  return undefined;
}

/**
 * Decides whether `cwd` may host a session. Refuses: relative paths, UNC and device paths (`\\server\share`,
 * `\\?\`), drive roots, `%USERPROFILE%` itself (subfolders are fine), `%WINDIR%`, `Program Files*`, the Claude
 * Code configuration folder (`~/.claude` and `CLAUDE_CONFIG_DIR`) and anything inside them, 8.3 short names and
 * paths with characters Windows does not allow. On success returns the normalised path to use.
 */
export function assessSessionFolder(cwd: string, env: FolderEnv): FolderAssessment {
  if (typeof cwd !== 'string' || cwd.length === 0 || cwd.length > 4096) {
    return { ok: false, reason: 'invalid' };
  }
  if (cwd.startsWith('\\\\') || cwd.startsWith('//')) return { ok: false, reason: 'unc' };
  if (!DRIVE_PATH.test(cwd)) return { ok: false, reason: 'not_absolute' };

  const canon = canonicalize(cwd);
  if (canon === 'invalid') return { ok: false, reason: 'invalid' };
  if (canon === 'short_name') return { ok: false, reason: 'short_name' };
  if (canon.segments.length === 0) return { ok: false, reason: 'drive_root' };

  const profile = canonicalOfEnv(env, 'USERPROFILE');
  if (profile !== undefined && isSameFolder(canon, profile)) {
    return { ok: false, reason: 'user_profile' };
  }

  const windows = canonicalOfEnv(env, 'WINDIR', 'SystemRoot');
  if (canon.segments[0] === 'windows' || (windows !== undefined && isSameOrInside(canon, windows))) {
    return { ok: false, reason: 'windows_dir' };
  }

  const programFiles = ['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432']
    .map((name) => canonicalOfEnv(env, name))
    .filter((c): c is Canonical => c !== undefined);
  if (
    canon.segments[0]?.startsWith('program files') === true ||
    programFiles.some((base) => isSameOrInside(canon, base))
  ) {
    return { ok: false, reason: 'program_files' };
  }

  const claudeDirs: Canonical[] = [];
  if (profile !== undefined) {
    const home = canonicalize(w.join(profile.normalized, '.claude'));
    if (typeof home !== 'string') claudeDirs.push(home);
  }
  const configured = canonicalOfEnv(env, 'CLAUDE_CONFIG_DIR');
  if (configured !== undefined) claudeDirs.push(configured);
  if (claudeDirs.some((base) => isSameOrInside(canon, base))) {
    return { ok: false, reason: 'claude_config' };
  }

  return { ok: true, cwd: canon.normalized };
}
