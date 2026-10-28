/*
 * Typed errors of the repositories. SR-061: messages carry ids and field names only, never event content, and
 * never echo a cursor or a path the caller supplied.
 */

export type RepoErrorCode =
  /** The opaque cursor is malformed or belongs to another listing. */
  | 'INVALID_CURSOR'
  /** A parameter is out of range or not of the expected shape (`limit`, `from`/`to`, `kinds`, title length...). */
  | 'INVALID_ARGUMENT'
  | 'SESSION_NOT_FOUND'
  | 'PROJECT_NOT_FOUND'
  /** `saveSnapshot`: the anchor event does not exist in that session. */
  | 'ANCHOR_NOT_FOUND'
  /** `saveSnapshot`: the number of events up to the anchor is not what the caller built the state from. */
  | 'STALE_STATE'
  /** A stored row cannot be turned back into an event (missing payload, undecodable payload, unknown version). */
  | 'CORRUPT_EVENT'
  /** A stored snapshot cannot be decoded. */
  | 'CORRUPT_SNAPSHOT'
  /** The write lock was not obtained within `busy_timeout`; nothing was written. */
  | 'BUSY'
  | 'READ_ONLY'
  | 'IN_TRANSACTION'
  /** `saveSnapshot`: the state was not produced by `createSnapshot` of packages/core (SR-129, SEC-054). */
  | 'NOT_REDACTED';

export class RepoError extends Error {
  readonly code: RepoErrorCode;

  constructor(code: RepoErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'RepoError';
    this.code = code;
  }
}
