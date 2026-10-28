import type Database from 'better-sqlite3';
import { isBusy } from '../ingest/errors.ts';
import { RepoError } from './errors.ts';
import { prepared } from './event-reader.ts';

function stillOpen(sqlite: Database.Database): boolean {
  return sqlite.inTransaction;
}

/** Runs `fn` in one `BEGIN IMMEDIATE` transaction; a busy lock becomes `RepoError('BUSY')`. */
export function inWriteTransaction<T>(sqlite: Database.Database, fn: () => T): T {
  if (sqlite.inTransaction) {
    throw new RepoError('IN_TRANSACTION', 'this operation owns its transaction; none may be open');
  }
  try {
    prepared(sqlite, 'BEGIN IMMEDIATE').run();
  } catch (error) {
    if (isBusy(error)) {
      throw new RepoError('BUSY', 'the database is locked by another connection', { cause: error });
    }
    throw error;
  }
  try {
    const result = fn();
    prepared(sqlite, 'COMMIT').run();
    return result;
  } catch (error) {
    if (stillOpen(sqlite)) {
      try {
        prepared(sqlite, 'ROLLBACK').run();
      } catch {
        // the original error is the useful one
      }
    }
    if (isBusy(error)) {
      throw new RepoError('BUSY', 'the database is locked by another connection', { cause: error });
    }
    throw error;
  }
}
