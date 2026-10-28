/*
 * Typed errors of the ingestion. SR-061: messages carry ids, indexes and field paths only, never event content.
 */

export type IngestErrorCode =
  /** `validate: true` and the event at `index` does not satisfy NormalizedEventSchema (`fields` = zod paths). */
  | 'INVALID_EVENT'
  /** The event at `index` cannot be represented (MappingError) or violates a table CHECK (`constraint`). */
  | 'REJECTED_EVENT'
  /** Another connection held the write lock for longer than `busy_timeout`. Nothing was written; retry. */
  | 'BUSY'
  /** `ingestBatch` was called inside an open transaction of the same handle (it owns its own transaction). */
  | 'NESTED_TRANSACTION'
  /** Read-only handle. */
  | 'READ_ONLY'
  /** The event at `index` is not a `RedactedEvent` verified by `@escritorio/core` (SR-129, SEC-041): nothing was written. */
  | 'NOT_REDACTED'
  /** Any other SQLite failure (disk full, I/O, corruption): the batch was rolled back; see `sqliteCode`. */
  | 'FAILED';

export interface IngestErrorDetails {
  readonly index?: number;
  readonly fields?: readonly string[];
  readonly constraint?: string;
  readonly sqliteCode?: string;
  readonly cause?: unknown;
}

/** The whole batch was rolled back (nothing of it is stored). `index` is the offending event, when known. */
export class IngestError extends Error {
  readonly code: IngestErrorCode;
  /** Position of the offending event in the batch given to `ingestBatch`; `null` when not about one event. */
  readonly index: number | null;
  /** Field paths (validation) with the problem; never values. */
  readonly fields: readonly string[];
  /** Name of the violated table constraint (`ck_events_...`, `uq_...`), when SQLite reported one. */
  readonly constraint: string | null;
  /** SQLite result code name (`SQLITE_BUSY`, `SQLITE_CONSTRAINT_CHECK`, ...), when the cause was SQLite. */
  readonly sqliteCode: string | null;

  constructor(code: IngestErrorCode, message: string, details: IngestErrorDetails = {}) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = 'IngestError';
    this.code = code;
    this.index = details.index ?? null;
    this.fields = details.fields ?? [];
    this.constraint = details.constraint ?? null;
    this.sqliteCode = details.sqliteCode ?? null;
  }
}

/** SQLite error shape of better-sqlite3 (`SqliteError`): `code` is the result code name. */
export function sqliteCodeOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code.startsWith('SQLITE_') ? code : null;
}

/** True for SQLITE_BUSY / SQLITE_LOCKED and their extended codes (the lock outlived `busy_timeout`). */
export function isBusy(error: unknown): boolean {
  const code = sqliteCodeOf(error);
  return code !== null && (code.startsWith('SQLITE_BUSY') || code.startsWith('SQLITE_LOCKED'));
}

/** `ck_events_target` out of `CHECK constraint failed: ck_events_target`. Never includes values. */
export function constraintNameOf(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const match =
    /(?:CHECK|FOREIGN KEY|NOT NULL|UNIQUE) constraint failed: ([A-Za-z0-9_.,: ]{1,200})/.exec(
      error.message,
    );
  return match?.[1] ?? null;
}
