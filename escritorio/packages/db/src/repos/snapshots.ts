import type { JsonObject, NormalizedEvent } from '@escritorio/contracts';
import type { RedactedState } from '@escritorio/core';
import { isRedactedState } from '@escritorio/core/trusted';
import type { EscritorioDb } from '../client.ts';
import { withSecureDelete } from '../ingest/secure-delete.ts';
import { PayloadCodecError, decodePayload, encodePayload } from '../payload-codec.ts';
import { decodeCursor, encodeCursor, instantMs, isoOf, pageLimit, type Instant } from './cursor.ts';
import { RepoError } from './errors.ts';
import {
  agentFilterRef,
  checkKinds,
  prepared,
  queryEvents,
  sessionContext,
} from './event-reader.ts';
import { inWriteTransaction } from './tx.ts';
import type { Page, ReplaySnapshot, SnapshotInfo } from './types.ts';

/*
 * Replay snapshots (seek = snapshot + delta).
 *
 * SEMANTICS (decision of the techlead, documented in docs/dados/ingestao.md):
 *  - `ReplaySnapshot.seq` is `events.seq` of the LAST event applied to `state`, and `ts` that event's time;
 *  - the canonical read order stays (ts_ms, seq); resuming from a snapshot applies the events whose
 *    (ts_ms, seq) is greater than the anchor's, in that order;
 *  - ingestBatch deletes a session's snapshots whose anchor is after a late event, so a stored snapshot is always a
 *    valid PREFIX of the session in canonical order. In the normal case (events arrive in `ts` order) "after the
 *    anchor in (ts_ms, seq) order" is the same set as "seq > snapshot.seq".
 *  - the state is opaque to the database: a JSON object, stored deflated (`enc` 1).
 */

export interface SaveSnapshotInput {
  readonly sessionId: string;
  /** `events.seq` of the last event applied to `state`. */
  readonly anchorSeq: number;
  /**
   * State of the reducer, produced by `createSnapshot` of packages/core (SR-129 / SEC-054): it can only be built from
   * `RedactedEvent`s. A plain object does not compile, and a cast fails at runtime with `NOT_REDACTED` (the core
   * registry `isRedactedState`, SEC-054 ciclo 2).
   */
  readonly state: RedactedState;
  /** Version of the state format; the reader of the snapshot decides what to do with an old one. */
  readonly stateVersion: number;
  /**
   * Guard against a state built from an outdated read: the number of events of the session at or before the anchor
   * (in (ts_ms, seq) order) that `state` covers. When given, the snapshot is saved only if the database still has
   * exactly that many; otherwise `STALE_STATE` (a late event arrived meanwhile: rebuild and retry).
   */
  readonly expectedPrefixCount?: number;
  /** Clock for `created_ms`. Default `Date.now()`. */
  readonly nowMs?: number;
}

interface SnapshotRow {
  anchor_seq: number;
  anchor_ts_ms: number;
  event_id: string;
  state_version: number;
  enc: number;
  state: Uint8Array;
}

function sessionRefOf(db: EscritorioDb, sessionId: string): number {
  const ref = prepared(db.sqlite, 'SELECT id FROM sessions WHERE session_id = ?')
    .pluck()
    .get(sessionId) as number | undefined;
  if (ref === undefined) throw new RepoError('SESSION_NOT_FOUND', 'session not found');
  return ref;
}

function infoOf(
  row: Pick<SnapshotRow, 'anchor_seq' | 'anchor_ts_ms' | 'event_id' | 'state_version'>,
): SnapshotInfo {
  return {
    seq: row.anchor_seq,
    ts: isoOf(row.anchor_ts_ms),
    eventId: row.event_id,
    stateVersion: row.state_version,
  };
}

function snapshotOf(row: SnapshotRow): ReplaySnapshot {
  try {
    return { ...infoOf(row), state: decodePayload(row.enc, row.state) };
  } catch (cause) {
    if (cause instanceof PayloadCodecError) {
      throw new RepoError(
        'CORRUPT_SNAPSHOT',
        `snapshot at seq ${String(row.anchor_seq)} cannot be decoded (${cause.code})`,
        {
          cause,
        },
      );
    }
    throw cause;
  }
}

/**
 * Stores (or replaces) the snapshot anchored at `anchorSeq`. Looks up the anchor event for `anchor_ts_ms` and
 * `event_id`. Check and write happen under the write lock, so they are atomic with respect to the ingestion.
 */
export function saveSnapshot(db: EscritorioDb, input: SaveSnapshotInput): SnapshotInfo {
  if (db.readOnly) throw new RepoError('READ_ONLY', 'cannot write through a read-only handle');
  if (!Number.isInteger(input.stateVersion) || input.stateVersion < 1) {
    throw new RepoError('INVALID_ARGUMENT', 'stateVersion must be a positive integer');
  }
  if (!Number.isSafeInteger(input.anchorSeq) || input.anchorSeq < 0) {
    throw new RepoError('INVALID_ARGUMENT', 'anchorSeq must be a non-negative integer');
  }
  // SR-129 runtime half (SEC-054): only a state made by `createSnapshot` (or an explicit trust boundary) is stored.
  if (!isRedactedState(input.state)) {
    throw new RepoError('NOT_REDACTED', 'state was not produced by createSnapshot');
  }
  const encoded = encodePayload(input.state as unknown as JsonObject, { dictionary: false });
  const sqlite = db.sqlite;
  return inWriteTransaction(sqlite, () => {
    const ref = sessionRefOf(db, input.sessionId);
    const anchor = prepared(
      sqlite,
      'SELECT ts_ms, event_id FROM events WHERE seq = ? AND session_ref = ?',
    ).get(input.anchorSeq, ref) as { ts_ms: number; event_id: string } | undefined;
    if (anchor === undefined)
      throw new RepoError('ANCHOR_NOT_FOUND', 'the anchor event is not in this session');
    if (input.expectedPrefixCount !== undefined) {
      const count = prepared(
        sqlite,
        'SELECT count(*) FROM events WHERE session_ref = ? AND (ts_ms, seq) <= (?, ?)',
      )
        .pluck()
        .get(ref, anchor.ts_ms, input.anchorSeq) as number;
      if (count !== input.expectedPrefixCount) {
        throw new RepoError(
          'STALE_STATE',
          'the events before the anchor changed since the state was built',
        );
      }
    }
    prepared(
      sqlite,
      `INSERT INTO replay_snapshots
         (session_ref, anchor_seq, anchor_ts_ms, event_id, state_version, enc, state, created_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (session_ref, anchor_seq) DO UPDATE SET
         anchor_ts_ms = excluded.anchor_ts_ms, event_id = excluded.event_id,
         state_version = excluded.state_version, enc = excluded.enc, state = excluded.state,
         created_ms = excluded.created_ms`,
    ).run(
      ref,
      input.anchorSeq,
      anchor.ts_ms,
      anchor.event_id,
      input.stateVersion,
      encoded.enc,
      encoded.data,
      input.nowMs ?? Date.now(),
    );
    return infoOf({
      anchor_seq: input.anchorSeq,
      anchor_ts_ms: anchor.ts_ms,
      event_id: anchor.event_id,
      state_version: input.stateVersion,
    });
  });
}

/**
 * The latest snapshot whose anchor is at or before `at` (ISO text or epoch ms), or `null`. One index seek.
 * To seek to `at`: apply `readEventsAfter({ afterTsMs: snapshot.ts, afterSeq: snapshot.seq, untilTsMs: at })` on it.
 */
export function getSnapshotAtOrBefore(
  db: EscritorioDb,
  sessionId: string,
  at: Instant,
): ReplaySnapshot | null {
  const ref = sessionRefOf(db, sessionId);
  const row = prepared(
    db.sqlite,
    `SELECT anchor_seq, anchor_ts_ms, event_id, state_version, enc, state FROM replay_snapshots
      WHERE session_ref = ? AND anchor_ts_ms <= ? ORDER BY anchor_ts_ms DESC, anchor_seq DESC LIMIT 1`,
  ).get(ref, instantMs(at, 'at')) as SnapshotRow | undefined;
  return row === undefined ? null : snapshotOf(row);
}

export interface ListSnapshotsOptions {
  readonly sessionId: string;
  /** Inclusive bounds on the anchor time. */
  readonly from?: Instant;
  readonly to?: Instant;
  readonly cursor?: string;
  readonly limit?: number;
  /** `false`: list only seq/ts/eventId/stateVersion (the states can be large). Default `true`. */
  readonly withState?: boolean;
}

export function listSnapshots(
  db: EscritorioDb,
  options: ListSnapshotsOptions & { readonly withState: false },
): Page<SnapshotInfo>;
export function listSnapshots(
  db: EscritorioDb,
  options: ListSnapshotsOptions,
): Page<ReplaySnapshot>;
export function listSnapshots(
  db: EscritorioDb,
  options: ListSnapshotsOptions,
): Page<ReplaySnapshot> | Page<SnapshotInfo> {
  const limit = pageLimit(options.limit);
  const ref = sessionRefOf(db, options.sessionId);
  const withState = options.withState ?? true;
  const where = ['session_ref = ?'];
  const params: number[] = [ref];
  if (options.from !== undefined) {
    where.push('anchor_ts_ms >= ?');
    params.push(instantMs(options.from, 'from'));
  }
  if (options.to !== undefined) {
    where.push('anchor_ts_ms <= ?');
    params.push(instantMs(options.to, 'to'));
  }
  if (options.cursor !== undefined) {
    const [ts, seq] = decodeCursor('n', options.cursor);
    where.push('(anchor_ts_ms, anchor_seq) > (?, ?)');
    params.push(ts, seq);
  }
  params.push(limit + 1);
  const stateColumns = withState ? ', enc, state' : ", 0 AS enc, x'' AS state";
  const rows = prepared(
    db.sqlite,
    `SELECT anchor_seq, anchor_ts_ms, event_id, state_version${stateColumns} FROM replay_snapshots
      WHERE ${where.join(' AND ')} ORDER BY anchor_ts_ms, anchor_seq LIMIT ?`,
  ).all(...params) as SnapshotRow[];
  const hasMore = rows.length > limit;
  const shown = hasMore ? rows.slice(0, limit) : rows;
  const last = shown.at(-1);
  const nextCursor =
    hasMore && last !== undefined ? encodeCursor('n', last.anchor_ts_ms, last.anchor_seq) : null;
  return withState
    ? { items: shown.map(snapshotOf), nextCursor }
    : { items: shown.map(infoOf), nextCursor };
}

/** Seq/ts/id of every snapshot of the session in order, without states (what the replay needs to plan seeks). */
export function snapshotIndex(
  db: EscritorioDb,
  sessionId: string,
  untilMs?: number,
): SnapshotInfo[] {
  const ref = sessionRefOf(db, sessionId);
  const rows = prepared(
    db.sqlite,
    `SELECT anchor_seq, anchor_ts_ms, event_id, state_version FROM replay_snapshots
      WHERE session_ref = ? AND anchor_ts_ms <= ? ORDER BY anchor_ts_ms, anchor_seq`,
  ).all(ref, untilMs ?? Number.MAX_SAFE_INTEGER) as SnapshotRow[];
  return rows.map(infoOf);
}

export interface DeleteSnapshotsOptions {
  /** Delete only snapshots anchored strictly after this instant; default: all of the session's. */
  readonly anchoredAfter?: Instant;
}

/** Deletes snapshots of a session (their states may hold text: pages are zeroed). Returns how many. */
export function deleteSnapshots(
  db: EscritorioDb,
  sessionId: string,
  options: DeleteSnapshotsOptions = {},
): number {
  if (db.readOnly) throw new RepoError('READ_ONLY', 'cannot write through a read-only handle');
  const ref = sessionRefOf(db, sessionId);
  const after =
    options.anchoredAfter === undefined ? -1 : instantMs(options.anchoredAfter, 'anchoredAfter');
  return withSecureDelete(
    db.sqlite,
    () =>
      prepared(
        db.sqlite,
        'DELETE FROM replay_snapshots WHERE session_ref = ? AND anchor_ts_ms > ?',
      ).run(ref, after).changes,
  );
}

export interface ReadEventsAfterOptions {
  readonly sessionId: string;
  /**
   * Position of the anchor: events strictly after (afterTsMs, afterSeq) are returned. Epoch ms or ISO text (a
   * snapshot's `ts` can be passed as it is). Use `-1, 0` for "from the start".
   */
  readonly afterTsMs: Instant;
  readonly afterSeq: number;
  /** Inclusive upper bound on the event time (epoch ms or ISO text). */
  readonly untilTsMs?: Instant;
  /** Maximum number of events returned (positive). */
  readonly limit: number;
  readonly kinds?: readonly string[];
  readonly agentId?: string | null;
  readonly withPayload?: boolean;
}

export interface EventsAfter {
  readonly events: NormalizedEvent[];
  /** Position of the last event returned (continue from it); `null` when empty. */
  readonly last: { readonly tsMs: number; readonly seq: number } | null;
  /** There are more events after `last` within the bounds. */
  readonly hasMore: boolean;
}

/**
 * The delta of a seek: events after the snapshot anchor, in (ts_ms, seq) order, up to `untilTsMs`.
 * `snapshot + readEventsAfter` yields the same events as reading from the start (tested).
 */
export function readEventsAfter(db: EscritorioDb, options: ReadEventsAfterOptions): EventsAfter {
  if (!Number.isInteger(options.limit) || options.limit < 1) {
    throw new RepoError('INVALID_ARGUMENT', 'limit must be a positive integer');
  }
  if (!Number.isFinite(options.afterSeq)) {
    throw new RepoError('INVALID_ARGUMENT', 'afterSeq must be a number');
  }
  checkKinds(options.kinds);
  const ctx = sessionContext(db, options.sessionId);
  const agentRef = agentFilterRef(ctx, options.agentId);
  const batch = queryEvents({
    ctx,
    after: { tsMs: instantMs(options.afterTsMs, 'afterTsMs'), seq: options.afterSeq },
    limit: options.limit,
    withPayload: options.withPayload ?? true,
    ...(options.untilTsMs === undefined ? {} : { toMs: instantMs(options.untilTsMs, 'untilTsMs') }),
    ...(options.kinds === undefined ? {} : { kinds: options.kinds }),
    ...(agentRef === undefined ? {} : { agentRef }),
  });
  return { events: batch.events, last: batch.last, hasMore: batch.hasMore };
}
