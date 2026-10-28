import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from '@escritorio/contracts';
import { RepoError } from './errors.ts';

/*
 * Opaque cursors (`[A-Za-z0-9_-]{1,512}`, the CursorSchema of the IPC contract). A cursor is the keyset position of
 * the last row of a page: base64url of `<tag><a>.<b>` where the tag says which listing issued it. It carries no
 * secret and no content; "opaque" only means callers must not build or parse it.
 */

export type CursorTag = 't' | 's' | 'p' | 'n' | 'u';

const PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const BODY = /^([a-z])(-?\d{1,16})\.(-?\d{1,16})$/;

export function encodeCursor(tag: CursorTag, a: number, b: number): string {
  return Buffer.from(`${tag}${String(a)}.${String(b)}`, 'latin1').toString('base64url');
}

/** Position `[a, b]` of a cursor issued by the listing `tag`. Throws `INVALID_CURSOR` otherwise. */
export function decodeCursor(tag: CursorTag, cursor: string): [number, number] {
  if (!PATTERN.test(cursor)) throw new RepoError('INVALID_CURSOR', 'the cursor is malformed');
  const text = Buffer.from(cursor, 'base64url').toString('latin1');
  // Non-canonical base64 (decodes fine but re-encodes differently) is refused: one position, one spelling.
  if (Buffer.from(text, 'latin1').toString('base64url') !== cursor) {
    throw new RepoError('INVALID_CURSOR', 'the cursor is malformed');
  }
  const match = BODY.exec(text);
  if (match?.[1] !== tag) throw new RepoError('INVALID_CURSOR', 'the cursor is malformed');
  const a = Number(match[2]);
  const b = Number(match[3]);
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) {
    throw new RepoError('INVALID_CURSOR', 'the cursor is malformed');
  }
  return [a, b];
}

/** Page size: default {@link DEFAULT_PAGE_LIMIT}, at most {@link MAX_PAGE_LIMIT} (larger values are clamped). */
export function pageLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RepoError('INVALID_ARGUMENT', 'limit must be a positive integer');
  }
  return Math.min(limit, MAX_PAGE_LIMIT);
}

/** An instant given as ISO 8601 text or as epoch milliseconds. */
export type Instant = string | number;

export function instantMs(value: Instant, name: string): number {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new RepoError('INVALID_ARGUMENT', `${name} is not a valid instant`);
  }
  return ms;
}

export function isoOf(ms: number): string {
  return new Date(ms).toISOString();
}
