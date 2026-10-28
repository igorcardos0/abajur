import type { JsonObject } from '@escritorio/contracts';
import type { RedactedPayload, RedactedString } from '@escritorio/core';
import { removeBackups } from '../backup.ts';
import type { EscritorioDb } from '../client.ts';
import { recomputeFirstPrompt, truncateChars } from '../ingest/refs.ts';
import { withSecureDelete } from '../ingest/secure-delete.ts';
import { handleState } from '../ingest/state.ts';
import { PAYLOAD_STORE_MAX_BYTES, decodePayload, encodePayload } from '../payload-codec.ts';
import { runVacuum, truncateWal, type VacuumMode } from '../repos/delete-project.ts';
import { RepoError } from '../repos/errors.ts';
import { prepared } from '../repos/event-reader.ts';
import { inWriteTransaction } from '../repos/tx.ts';

/*
 * Reprocessing by REDACT_VERSION (REC-23). When the masking rules change, events stored with older rules are masked
 * again with the new ones, in the background, without stopping the ingestion.
 *
 * The database does not import packages/core: the caller passes `redact` (the same function the hook and the ingestor
 * use) and the current version string. Content reaches `redact` and goes back to the same rows; nothing is logged.
 *
 * Algorithm (docs/dados/ingestao.md has the long version):
 *  - pending = events whose `redact_ref` is not the current version. For each older version, oldest first, read
 *    batches with `redact_ref = :v AND seq > :after ORDER BY seq LIMIT :n` (index idx_events_redact, no sort, plan
 *    stable before and after ANALYZE);
 *  - a batch is: read (no lock) -> redact each event in memory -> ONE write transaction that updates the rows;
 *  - resumable without a persisted cursor: finished events carry the current version, so "pending" is simply what is
 *    still not current; killing the process between batches loses nothing;
 *  - idempotent: with nothing pending it does nothing; re-running over a finished database finds no pendency;
 *  - failures: if `redact` throws or returns something unusable for an event, THAT EVENT IS SKIPPED (counted in
 *    `failed`, listed in `failures` by id and code, never by content) and keeps its old version, so it is retried by
 *    the next run. A new version is never written for content that was not masked. The other events of the batch are
 *    committed normally. Only a database error rolls a batch back (and then the call throws; earlier batches stay).
 */

export interface RedactInput {
  /** Readable target as stored (masked with the older rules); `null` when the event has none. */
  readonly target: string | null;
  /** Payload as stored (masked with the older rules). A fresh object each call: `redact` may mutate it. */
  readonly payload: JsonObject;
  /** Version the stored content was masked with (the "from" version). */
  readonly redactVersion: string;
  /** Version being applied (the "to" version): `options.currentVersion`. */
  readonly currentVersion: string;
}

/** Output of the redact: both values branded by `@escritorio/core/redact` (`redactText`, `redactPayload`), SEC-054. */
export interface RedactOutput {
  readonly target: RedactedString | null;
  readonly payload: RedactedPayload;
}

export type RedactFn = (input: RedactInput) => RedactOutput;

export interface ReprocessProgress {
  /** Events looked at so far in this run. */
  readonly processed: number;
  /** Events whose content actually changed. */
  readonly changed: number;
  readonly failed: number;
  /** Pending events when the run started. */
  readonly totalPending: number;
  readonly batches: number;
}

export interface ReprocessOptions {
  /** The version the events must end up with (1..64 characters, as in `redact_versions`). */
  readonly currentVersion: string;
  readonly redact: RedactFn;
  /** Events per batch (one write transaction each). Default 500. */
  readonly batchSize?: number;
  readonly onProgress?: (progress: ReprocessProgress) => void;
  /** Checked before each batch; `true` pauses the run (nothing is lost, call again to resume). */
  readonly shouldStop?: () => boolean;
  /** After the run: `'none'` (default), `'incremental'` or `'full'` (see deleteProject). */
  readonly vacuum?: VacuumMode;
}

export type ReprocessFailureCode = 'REDACT_THREW' | 'INVALID_OUTPUT' | 'PAYLOAD_UNREADABLE';

export interface ReprocessFailure {
  readonly eventId: string;
  readonly code: ReprocessFailureCode;
}

export interface ReprocessStats {
  readonly currentVersion: string;
  readonly pendingBefore: number;
  /** Still pending at the end (stopped early, or events that failed). */
  readonly pendingAfter: number;
  readonly processed: number;
  /** Content (target or payload) was different after `redact`. */
  readonly changed: number;
  /** Skipped, see {@link ReprocessStats.failures}. */
  readonly failed: number;
  /** Deleted by someone else between the read and the write of their batch. */
  readonly gone: number;
  readonly batches: number;
  /** Sessions that had at least one event changed: marked dirty, snapshots deleted. */
  readonly sessionsAffected: number;
  readonly snapshotsDeleted: number;
  /** Paused by `shouldStop`. */
  readonly stopped: boolean;
  /** The `-wal` was truncated at the end, so no old text is left in it. */
  readonly walTruncated: boolean;
  /** Up to 100 failures (ids and codes only). */
  readonly failures: ReprocessFailure[];
  readonly elapsedMs: number;
}

/**
 * One batch of pending events of a version, in seq order: `redact_ref = ? AND seq > ? ORDER BY seq LIMIT ?` is served
 * by `idx_events_redact (redact_ref, seq)` with no sort. `INDEXED BY` pins it: after ANALYZE (which `close()` runs) the
 * planner would otherwise walk the rowid range and filter on `redact_ref`, which reads the whole table when the
 * pending events are few. The form `redact_ref IN (subquery) ... ORDER BY seq` sorts every pending event per batch.
 */
export const REPROCESS_BATCH_SQL = `SELECT e.seq, e.event_id, e.kind, e.target, e.session_ref, a.agent_id, p.enc, p.data
    FROM events e INDEXED BY idx_events_redact
    JOIN agents a ON a.id = e.agent_ref
    LEFT JOIN event_payloads p ON p.seq = e.seq
   WHERE e.redact_ref = ? AND e.seq > ?
   ORDER BY e.seq LIMIT ?`;

const MAX_FAILURES_LISTED = 100;
const TARGET_MAX_CHARS = 1000;
const VERSION_MAX_CHARS = 64;

interface OldVersion {
  readonly id: number;
  readonly version: string;
}

function oldVersions(db: EscritorioDb, currentVersion: string): OldVersion[] {
  return prepared(
    db.sqlite,
    'SELECT id, version FROM redact_versions WHERE version <> ? ORDER BY id',
  ).all(currentVersion) as OldVersion[];
}

function countOf(db: EscritorioDb, versions: readonly OldVersion[]): number {
  const stmt = prepared(db.sqlite, 'SELECT count(*) FROM events WHERE redact_ref = ?').pluck();
  let total = 0;
  for (const v of versions) total += stmt.get(v.id) as number;
  return total;
}

function checkVersion(currentVersion: string): void {
  const length = Array.from(currentVersion).length;
  if (length < 1 || length > VERSION_MAX_CHARS) {
    throw new RepoError(
      'INVALID_ARGUMENT',
      `currentVersion must have 1 to ${String(VERSION_MAX_CHARS)} characters`,
    );
  }
}

/**
 * Events stored with a redact version other than `currentVersion`. A full count per older version over the
 * `(redact_ref, seq)` index: about 5 ms for 200,000 events, 130 ms for 5 million. Use it for a progress bar, not in
 * a loop.
 */
export function countPendingRedaction(db: EscritorioDb, currentVersion: string): number {
  checkVersion(currentVersion);
  return countOf(db, oldVersions(db, currentVersion));
}

export interface PendingVersion {
  /** A `redact_versions.version` other than the current one that still has events. */
  readonly version: string;
  readonly events: number;
}

/**
 * Pending events broken down by the version they were masked with (only versions that still have events), oldest
 * version first. The app can show "N eventos com regras antigas" and decide whether to start the reprocess.
 */
export function pendingRedactionByVersion(db: EscritorioDb, currentVersion: string): PendingVersion[] {
  checkVersion(currentVersion);
  const stmt = prepared(db.sqlite, 'SELECT count(*) FROM events WHERE redact_ref = ?').pluck();
  const out: PendingVersion[] = [];
  for (const v of oldVersions(db, currentVersion)) {
    const events = stmt.get(v.id) as number;
    if (events > 0) out.push({ version: v.version, events });
  }
  return out;
}

interface BatchRow {
  seq: number;
  event_id: string;
  kind: string;
  target: string | null;
  session_ref: number;
  agent_id: string;
  enc: number | null;
  data: Uint8Array | null;
}

interface Decision {
  readonly row: BatchRow;
  readonly target: string | null;
  readonly payload: JsonObject | null;
  readonly changedTarget: boolean;
  readonly changedPayload: boolean;
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validates what `redact` returned and turns it into the writes of the event; `null` = unusable output. */
function decide(row: BatchRow, before: string, output: unknown): Decision | null {
  if (!isJsonObject(output)) return null;
  const target: unknown = output.target;
  const body: unknown = output.payload;
  if ((target !== null && typeof target !== 'string') || !isJsonObject(body)) return null;
  let after: string;
  try {
    after = JSON.stringify(body);
  } catch {
    return null; // circular, BigInt...
  }
  // A mask can be longer than what it hides: cut to the column limit (ck_events_target) rather than fail.
  const newTarget = target === null ? null : truncateChars(target, TARGET_MAX_CHARS);
  return {
    row,
    target: newTarget,
    payload: after === before ? null : body,
    changedTarget: newTarget !== row.target,
    changedPayload: after !== before,
  };
}

/**
 * Masks stored events with the current rules. See the header of this file for the guarantees. Run it in a worker or
 * in a background process: it is synchronous and keeps the connection busy between its short write transactions.
 */
export function reprocessRedaction(db: EscritorioDb, options: ReprocessOptions): ReprocessStats {
  if (db.readOnly) throw new RepoError('READ_ONLY', 'cannot write through a read-only handle');
  const sqlite = db.sqlite;
  if (sqlite.inTransaction) {
    throw new RepoError(
      'IN_TRANSACTION',
      'reprocessRedaction runs its own transactions; none may be open',
    );
  }
  const { currentVersion, redact } = options;
  checkVersion(currentVersion);
  const batchSize = options.batchSize ?? 500;
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new RepoError('INVALID_ARGUMENT', 'batchSize must be a positive integer');
  }
  const started = performance.now();
  const versions = oldVersions(db, currentVersion);
  const totalPending = countOf(db, versions);

  let processed = 0;
  let changed = 0;
  let failed = 0;
  let gone = 0;
  let batches = 0;
  let snapshotsDeleted = 0;
  let stopped = false;
  const affected = new Set<number>();
  const failures: ReprocessFailure[] = [];
  const fail = (eventId: string, code: ReprocessFailureCode): void => {
    failed += 1;
    if (failures.length < MAX_FAILURES_LISTED) failures.push({ eventId, code });
  };
  const report = (): void => {
    options.onProgress?.({ processed, changed, failed, totalPending, batches });
  };

  let walTruncated = true;
  if (totalPending > 0) {
    const state = handleState(db);
    // The current version must exist before events can point at it.
    const currentRef = inWriteTransaction(sqlite, () => {
      prepared(sqlite, 'INSERT OR IGNORE INTO redact_versions (version) VALUES (?)').run(
        currentVersion,
      );
      return prepared(sqlite, 'SELECT id FROM redact_versions WHERE version = ?')
        .pluck()
        .get(currentVersion) as number;
    });
    const selectBatch = prepared(sqlite, REPROCESS_BATCH_SQL);
    const updEvent = prepared(
      sqlite,
      'UPDATE events SET target = ?, redact_ref = ? WHERE seq = ? AND redact_ref = ?',
    );
    const updPayload = prepared(
      sqlite,
      'UPDATE event_payloads SET enc = ?, data = ? WHERE seq = ?',
    );
    const dirty = prepared(sqlite, "UPDATE sessions SET agg_state = 'dirty' WHERE id = ?");
    const dropSnapshots = prepared(sqlite, 'DELETE FROM replay_snapshots WHERE session_ref = ?');

    withSecureDelete(sqlite, () => {
      outer: for (const version of versions) {
        let after = 0;
        for (;;) {
          if (options.shouldStop?.() === true) {
            stopped = true;
            break outer;
          }
          const rows = selectBatch.all(version.id, after, batchSize) as BatchRow[];
          if (rows.length === 0) break;
          const lastRow = rows.at(-1);
          if (lastRow === undefined) break;
          after = lastRow.seq;

          // 1. redact in memory (no lock held)
          const decisions: Decision[] = [];
          for (const row of rows) {
            if (row.enc === null || row.data === null) {
              fail(row.event_id, 'PAYLOAD_UNREADABLE');
              continue;
            }
            let payload: JsonObject;
            try {
              payload = decodePayload(row.enc, row.data);
            } catch {
              fail(row.event_id, 'PAYLOAD_UNREADABLE');
              continue;
            }
            const before = JSON.stringify(payload);
            let output: RedactOutput;
            try {
              output = redact({
                target: row.target,
                payload,
                redactVersion: version.version,
                currentVersion,
              });
            } catch {
              fail(row.event_id, 'REDACT_THREW');
              continue;
            }
            const decision = decide(row, before, output);
            if (decision === null) fail(row.event_id, 'INVALID_OUTPUT');
            else decisions.push(decision);
          }

          // 2. one write transaction for the batch
          const touched = new Set<number>();
          const promptTouched = new Set<number>();
          inWriteTransaction(sqlite, () => {
            for (const d of decisions) {
              const updated = updEvent.run(d.target, currentRef, d.row.seq, version.id).changes;
              if (updated === 0) {
                gone += 1; // deleted (or already reprocessed) since the read
                continue;
              }
              if (d.payload !== null) {
                const encoded = encodePayload(d.payload, { maxBytes: PAYLOAD_STORE_MAX_BYTES });
                updPayload.run(encoded.enc, encoded.data, d.row.seq);
              }
              if (d.changedTarget || d.changedPayload) {
                changed += 1;
                touched.add(d.row.session_ref);
                if (d.row.kind === 'prompt' && d.row.agent_id === '')
                  promptTouched.add(d.row.session_ref);
              }
            }
            for (const sessionRef of touched) {
              dirty.run(sessionRef);
              snapshotsDeleted += dropSnapshots.run(sessionRef).changes;
            }
            for (const sessionRef of promptTouched) recomputeFirstPrompt(state, sessionRef, true);
          });
          for (const sessionRef of touched) affected.add(sessionRef);
          processed += rows.length;
          batches += 1;
          report();
        }
      }
      // The old text may still sit in the -wal (page images before the update): truncate it.
      walTruncated = truncateWal(db);
      if (options.vacuum !== undefined && options.vacuum !== 'none') {
        runVacuum(db, options.vacuum);
        walTruncated = truncateWal(db);
      }
    });
  }

  // The copies made before migrations (SR-127) still hold the text this run just masked: drop them (SR-125, RX-22).
  if (changed > 0 && db.path !== ':memory:' && db.path !== '') removeBackups(db.path);

  return {
    currentVersion,
    pendingBefore: totalPending,
    pendingAfter: countOf(db, oldVersions(db, currentVersion)),
    processed,
    changed,
    failed,
    gone,
    batches,
    sessionsAffected: affected.size,
    snapshotsDeleted,
    stopped,
    walTruncated,
    failures,
    elapsedMs: performance.now() - started,
  };
}
