import type { NormalizedEvent } from '@escritorio/contracts';
import type { EscritorioDb } from '../client.ts';
import { instantMs, type Instant } from './cursor.ts';
import { queryEvents, sessionContext } from './event-reader.ts';
import { snapshotIndex } from './snapshots.ts';
import type { SnapshotInfo } from './types.ts';

/*
 * The database half of "open a session in replay" (RNF-05: 20,000 events in <= 2 s).
 * Events are read in keyset chunks of (ts_ms, seq); the payload is decoded unless `withPayload: false`
 * (decoding 20,000 payloads costs 0.4 to 0.9 s on its own: skip it for views that only need the skeleton).
 */

export interface LoadReplayOptions {
  /** Only events up to this instant, inclusive (epoch ms or ISO text). Default: the whole session. */
  readonly untilTs?: Instant;
  /** `false` leaves `payload` as `{}` on every event and reads no payload row. Default `true`. */
  readonly withPayload?: boolean;
  /** `'meta'` (default): list the snapshots (without state) up to `untilTs`; `'none'`: skip. */
  readonly snapshots?: 'meta' | 'none';
  /** Rows per internal query. Default 2000. */
  readonly chunkSize?: number;
}

export interface ReplayLoad {
  readonly sessionId: string;
  /** In canonical (ts_ms, seq) order. */
  readonly events: NormalizedEvent[];
  /** Snapshots in order; fetch a state with `getSnapshotAtOrBefore`. */
  readonly snapshots: SnapshotInfo[];
}

/** Events (ordered) and snapshot index of a session. Throws `SESSION_NOT_FOUND`. */
export function loadReplay(
  db: EscritorioDb,
  sessionId: string,
  options: LoadReplayOptions = {},
): ReplayLoad {
  const ctx = sessionContext(db, sessionId);
  const chunk = options.chunkSize ?? 2000;
  if (!Number.isInteger(chunk) || chunk < 1)
    throw new RangeError('chunkSize must be a positive integer');
  const untilMs = options.untilTs === undefined ? undefined : instantMs(options.untilTs, 'untilTs');
  const withPayload = options.withPayload ?? true;
  const events: NormalizedEvent[] = [];
  let after: { tsMs: number; seq: number } | undefined;
  for (;;) {
    const batch = queryEvents({
      ctx,
      limit: chunk,
      withPayload,
      ...(untilMs === undefined ? {} : { toMs: untilMs }),
      ...(after === undefined ? {} : { after }),
    });
    for (const event of batch.events) events.push(event);
    if (!batch.hasMore || batch.last === null) break;
    after = batch.last;
  }
  const snapshots = options.snapshots === 'none' ? [] : snapshotIndex(db, sessionId, untilMs);
  return { sessionId, events, snapshots };
}
