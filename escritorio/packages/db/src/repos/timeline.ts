import type { NormalizedEvent } from '@escritorio/contracts';
import type { EscritorioDb } from '../client.ts';
import { decodeCursor, encodeCursor, instantMs, pageLimit, type Instant } from './cursor.ts';
import {
  agentFilterRef,
  checkKinds,
  countEventRows,
  queryEvents,
  sessionContext,
  type EventQuery,
} from './event-reader.ts';
import type { Page } from './types.ts';

/*
 * The timeline of a session: events ordered by (ts_ms, seq), keyset paginated.
 *
 * Why the order is (ts_ms, seq): `ts_ms` is the time the event happened; `seq` is the order of ingestion and breaks
 * ties between events of the same millisecond, deterministically. Transcript events can arrive later than hook events
 * that happened after them; reading by `ts_ms` puts them where they belong, and a keyset cursor
 * `(ts_ms, seq) > (?, ?)` neither repeats nor skips rows that share a millisecond.
 * A cursor taken before a late event arrives simply does not see events that sort before it.
 */

export interface TimelineFilter {
  readonly sessionId: string;
  /** Inclusive lower bound (ISO text or epoch ms). */
  readonly from?: Instant;
  /** Inclusive upper bound. */
  readonly to?: Instant;
  readonly kinds?: readonly string[];
  /** `undefined` = every agent, `null` = the main thread, text = that agent. */
  readonly agentId?: string | null;
  /** `false` skips reading and decoding the payload (events come back with `payload: {}`). Default `true`. */
  readonly withPayload?: boolean;
}

export interface TimelinePageOptions extends TimelineFilter {
  readonly cursor?: string;
  /** 1..200 (larger values are clamped to 200). Default 50. */
  readonly limit?: number;
}

function baseQuery(db: EscritorioDb, filter: TimelineFilter): Omit<EventQuery, 'limit' | 'after'> {
  checkKinds(filter.kinds);
  const ctx = sessionContext(db, filter.sessionId);
  const agentRef = agentFilterRef(ctx, filter.agentId);
  return {
    ctx,
    ...(filter.from === undefined ? {} : { fromMs: instantMs(filter.from, 'from') }),
    ...(filter.to === undefined ? {} : { toMs: instantMs(filter.to, 'to') }),
    ...(filter.kinds === undefined ? {} : { kinds: filter.kinds }),
    ...(agentRef === undefined ? {} : { agentRef }),
    withPayload: filter.withPayload ?? true,
  };
}

/** One page of the timeline. `nextCursor` is `null` on the last page. */
export function readTimelinePage(
  db: EscritorioDb,
  options: TimelinePageOptions,
): Page<NormalizedEvent> {
  const limit = pageLimit(options.limit);
  const after = options.cursor === undefined ? undefined : decodeCursor('t', options.cursor);
  const base = baseQuery(db, options);
  const batch = queryEvents({
    ...base,
    limit,
    ...(after === undefined ? {} : { after: { tsMs: after[0], seq: after[1] } }),
  });
  return {
    items: batch.events,
    nextCursor:
      batch.hasMore && batch.last !== null
        ? encodeCursor('t', batch.last.tsMs, batch.last.seq)
        : null,
  };
}

export interface IterateTimelineOptions extends TimelineFilter {
  /** Rows per internal query. Default 500. */
  readonly chunkSize?: number;
}

/**
 * Every event of the session (or of the filter) in (ts_ms, seq) order, without accumulating pages: loads a chunk,
 * yields its events, loads the next by keyset. Safe while the ingestion goes on (new events with a later position
 * show up, earlier ones are not repeated). Yields exactly the same sequence as paging with `readTimelinePage`.
 */
export function iterateTimeline(
  db: EscritorioDb,
  options: IterateTimelineOptions,
): Generator<NormalizedEvent, void, undefined> {
  const chunk = options.chunkSize ?? 500;
  if (!Number.isInteger(chunk) || chunk < 1) {
    throw new RangeError('chunkSize must be a positive integer');
  }
  // Arguments are validated and the session resolved now, not at the first `next()`.
  const base = baseQuery(db, options);
  return (function* walk(): Generator<NormalizedEvent, void, undefined> {
    let after: { tsMs: number; seq: number } | undefined;
    for (;;) {
      const batch = queryEvents({
        ...base,
        limit: chunk,
        ...(after === undefined ? {} : { after }),
      });
      yield* batch.events;
      if (!batch.hasMore || batch.last === null) return;
      after = batch.last;
    }
  })();
}

/** Number of events that match the filter (same semantics as the timeline). */
export function countEvents(db: EscritorioDb, filter: TimelineFilter): number {
  return countEventRows(baseQuery(db, filter));
}
