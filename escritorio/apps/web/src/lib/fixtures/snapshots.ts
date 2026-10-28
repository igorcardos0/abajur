// Replay snapshots of a session (`getReplaySnapshots`): the `office-state` of @escritorio/core after every N events, as
// the database will store them (`ReplaySnapshot.state` = `OfficeSnapshot`, `stateVersion` = `OFFICE_STATE_VERSION`).
// Built progressively and cached, so asking for the first page of a 20 thousand event session reduces only what is needed.
import {
  assumeRedacted,
  createOfficeState,
  createSnapshot,
  OFFICE_STATE_VERSION,
  reduceOffice,
  type OfficeState,
} from '@escritorio/core';
import type { IpcOutput } from '@escritorio/contracts';

import type { SessionRecord } from './world';

export type ReplaySnapshot = IpcOutput<'getReplaySnapshots'>['items'][number];

interface Progress {
  state: OfficeState;
  applied: number;
  readonly list: ReplaySnapshot[];
}

const progress = new WeakMap<SessionRecord, Progress>();

/** The snapshots of `session` taken so far, extended to cover `upTo` events (all of them by default). */
export function snapshotsOf(
  session: SessionRecord,
  every: number,
  upTo?: number,
): readonly ReplaySnapshot[] {
  let current = progress.get(session);
  if (current === undefined) {
    current = { state: createOfficeState(), applied: 0, list: [] };
    progress.set(session, current);
  }
  const events = session.timeline;
  const target = Math.min(upTo ?? events.length, events.length);
  while (current.applied < target) {
    const event = events[current.applied];
    if (event === undefined) break;
    current.state = reduceOffice(current.state, assumeRedacted(event));
    current.applied += 1;
    if (current.applied % every === 0) {
      current.list.push({
        seq: current.applied,
        ts: event.ts,
        eventId: event.event_id,
        stateVersion: OFFICE_STATE_VERSION,
        state: createSnapshot(current.state),
      });
    }
  }
  return current.list;
}
