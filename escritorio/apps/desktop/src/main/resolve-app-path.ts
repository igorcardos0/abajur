// Maps the path of an `app://escritorio/...` URL to a file inside the root of the static export.
// Pure function (no I/O): the protocol handler checks existence and symlinks afterwards.
import path from 'node:path';

import { isServedExtension } from './mime.ts';

export type ResolvedAppPath =
  | { readonly kind: 'file'; readonly filePath: string }
  | { readonly kind: 'invalid'; readonly reason: string };

/** Longest URL path accepted. Real export paths are far shorter. */
const MAX_PATHNAME_LENGTH = 1024;

/** Characters that are never valid in a decoded segment: separators, drive/stream colon, wildcards, controls. */
// eslint-disable-next-line no-control-regex -- control characters are exactly what this pattern rejects
const FORBIDDEN_SEGMENT_CHARS = /[/\\:*?"<>|%\u0000-\u001f\u007f]/;

/** Windows device names (CON, NUL, COM1...), also with an extension (nul.txt): they open devices, not files. */
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

const DIRECTORY_INDEX = 'index.html';

function invalid(reason: string): ResolvedAppPath {
  return { kind: 'invalid', reason };
}

function decodeSegment(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

function segmentProblem(segment: string): string | undefined {
  if (segment === '') return 'empty segment';
  if (segment === '.' || segment === '..') return 'dot segment';
  // Dotfiles (.env, .git, .npmrc) are never part of the export.
  if (segment.startsWith('.')) return 'dot-prefixed name';
  if (FORBIDDEN_SEGMENT_CHARS.test(segment)) return 'forbidden character';
  if (WINDOWS_DEVICE_NAME.test(segment)) return 'windows device name';
  // Windows silently drops trailing dots and spaces ("index.html." opens "index.html").
  if (/[. ]$/.test(segment)) return 'trailing dot or space';
  return undefined;
}

/**
 * Resolves the pathname of a request URL (`new URL(request.url).pathname`, still percent-encoded) to an
 * absolute file path inside `rootDir`.
 *
 * Rules (Next export with `trailingSlash: true`):
 * - `/` → `index.html`; `/route/` → `route/index.html`; `/route` (no extension) → `route/index.html`;
 * - each segment is percent-decoded once and must not contain `/`, `\`, `:`, NUL/control characters,
 *   a `%` (a second layer of encoding), be `.`/`..` or start with a dot, be a Windows device name or end with a
 *   dot/space; a file name must have an extension of the MIME allowlist (mime.ts). This blocks `..%2f`, `%2e%2e`, `%5c`,
 *   drive letters (`C:`), UNC paths (`//server`) and alternate data streams (`file:stream`);
 * - defence in depth: the joined path must still be inside `rootDir`.
 */
export function resolveAppPath(rootDir: string, pathname: string): ResolvedAppPath {
  if (!pathname.startsWith('/')) return invalid('path must start with /');
  if (pathname.length > MAX_PATHNAME_LENGTH) return invalid('path too long');

  const rawSegments = pathname.slice(1).split('/');
  const isDirectory = rawSegments.at(-1) === '';
  if (isDirectory) rawSegments.pop();

  const segments: string[] = [];
  for (const raw of rawSegments) {
    const decoded = decodeSegment(raw);
    if (decoded === undefined) return invalid('malformed percent-encoding');
    const problem = segmentProblem(decoded);
    if (problem !== undefined) return invalid(problem);
    segments.push(decoded);
  }

  const last = segments.at(-1);
  if (isDirectory || !last?.includes('.')) segments.push(DIRECTORY_INDEX);
  // SEC-026: only the extensions of the MIME table are served (no .exe, .db, .map).
  else if (!isServedExtension(last)) return invalid('extension not served');

  const root = path.resolve(rootDir);
  const filePath = path.resolve(root, ...segments);
  const relative = path.relative(root, filePath);
  const escapes = relative === '..' || relative.startsWith(`..${path.sep}`);
  if (relative === '' || escapes || path.isAbsolute(relative)) {
    return invalid('outside of the root');
  }
  return { kind: 'file', filePath };
}
