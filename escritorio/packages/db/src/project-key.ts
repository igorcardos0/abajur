/**
 * Project identity helpers (docs/dados/metricas.md, convention 9).
 *
 * A project is the working directory a session ran in. Two events whose `project_dir` differ only by
 * separator style, case or a trailing slash belong to the same project, so the database keys projects by
 * {@link projectKey}. The original spelling is kept in `projects.dir` for display.
 */

/** Display name of the project that has no folder (`project_dir === null`). */
export const NO_PROJECT_NAME = '(sem projeto)';

/** `projects.dir_key` of the project that has no folder. */
export const NO_PROJECT_KEY = '';

/** Upper bound of `projects.name` (the IPC `ProjectSummary.name` accepts 256 characters). */
export const PROJECT_NAME_MAX_LENGTH = 256;

/**
 * Path comparison form of convention 9: backslash becomes slash, lowercase, no trailing slash.
 * Nothing else is touched (no `.`/`..` resolution, no duplicate-slash collapsing, no Unicode
 * normalization), so it gives exactly the same string as the pure metrics in `packages/core`.
 * The same function normalizes file paths stored in `agent_files.path`.
 *
 * Examples: `C:\Users\Ana\App\` -> `c:/users/ana/app`; UNC `\\Srv\Share\X` -> `//srv/share/x`.
 */
export function normalizePath(path: string): string {
  const out = path.replaceAll('\\', '/').toLowerCase();
  let end = out.length;
  while (end > 0 && out.charCodeAt(end - 1) === 0x2f) end -= 1;
  return end === out.length ? out : out.slice(0, end);
}

/**
 * Key of the project of a session: the normalized directory, or `''` ({@link NO_PROJECT_KEY}) when the
 * directory is absent or blank. A directory that is only a separator (`/`, `\`) keeps `/`, so it never
 * collides with "no project". Drive roots become `c:` (the trailing slash is dropped by convention 9).
 */
export function projectKey(dir: string | null | undefined): string {
  if (dir === null || dir === undefined) return NO_PROJECT_KEY;
  const trimmed = dir.trim();
  if (trimmed === '') return NO_PROJECT_KEY;
  const key = normalizePath(trimmed);
  return key === '' ? '/' : key;
}

/**
 * Display name: last path segment of the directory as it came (original case), `'(sem projeto)'` when
 * there is no directory. A directory without any segment (`/`) is shown as is. Truncated to
 * {@link PROJECT_NAME_MAX_LENGTH} characters.
 */
export function projectName(dir: string | null | undefined): string {
  if (dir === null || dir === undefined) return NO_PROJECT_NAME;
  const trimmed = dir.trim();
  if (trimmed === '') return NO_PROJECT_NAME;
  const segments = trimmed.split(/[\\/]+/).filter((s) => s !== '');
  const name = segments.at(-1) ?? trimmed;
  const chars = Array.from(name);
  return chars.length > PROJECT_NAME_MAX_LENGTH
    ? chars.slice(0, PROJECT_NAME_MAX_LENGTH).join('')
    : name;
}
