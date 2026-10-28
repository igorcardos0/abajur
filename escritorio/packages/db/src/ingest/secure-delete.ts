import type Database from 'better-sqlite3';

/*
 * `PRAGMA secure_delete` is per connection and not worth leaving on (every write pays to zero pages). Operations
 * that remove or rewrite personal content turn it on for their duration and restore the previous value, even on error.
 * The setting may be changed inside a transaction; it applies to pages freed from then on.
 */

/** Runs `fn` with `secure_delete = ON`, restoring the previous mode (0 off, 1 on, 2 fast) afterwards. */
export function withSecureDelete<T>(sqlite: Database.Database, fn: () => T): T {
  const previous = sqlite.pragma('secure_delete', { simple: true }) as number;
  if (previous === 1) return fn();
  sqlite.pragma('secure_delete = ON');
  try {
    return fn();
  } finally {
    // The numeral 2 would read as OFF: FAST has to be spelled.
    sqlite.pragma(`secure_delete = ${previous === 2 ? 'FAST' : 'OFF'}`);
  }
}
