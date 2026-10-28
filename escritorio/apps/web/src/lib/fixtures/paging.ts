// Cursor pagination of the fixture adapter. The cursor is opaque to callers (`^[A-Za-z0-9_-]+$`, ≤ 512 characters); here it
// is the offset in base 36 behind a letter, so a stale or hand-made cursor is recognized and refused.
import { DEFAULT_PAGE_LIMIT, problem, type Problem } from '@escritorio/contracts';

const PREFIX = 'c';

export function encodeCursor(offset: number): string {
  return `${PREFIX}${offset.toString(36)}`;
}

/** `null` = an invalid cursor. */
export function decodeCursor(cursor: string | undefined): number | null {
  if (cursor === undefined) return 0;
  if (!cursor.startsWith(PREFIX)) return null;
  const offset = Number.parseInt(cursor.slice(PREFIX.length), 36);
  return Number.isSafeInteger(offset) && offset >= 0 ? offset : null;
}

export function invalidCursor(): Problem {
  return problem('VALIDATION_FAILED', {
    errors: [
      { path: 'cursor', code: 'INVALID_CURSOR', message: 'cursor inválido ou de outra consulta' },
    ],
  });
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** A page of an array that is already filtered and ordered. */
export function paginate<T>(
  items: readonly T[],
  input: { readonly cursor?: string | undefined; readonly limit?: number | undefined },
): Page<T> | Problem {
  const offset = decodeCursor(input.cursor);
  if (offset === null) return invalidCursor();
  const limit = input.limit ?? DEFAULT_PAGE_LIMIT;
  const end = offset + limit;
  return {
    items: items.slice(offset, end),
    nextCursor: end < items.length ? encodeCursor(end) : null,
  };
}

export function isProblem(value: unknown): value is Problem {
  return (
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    'status' in value &&
    'type' in value
  );
}
