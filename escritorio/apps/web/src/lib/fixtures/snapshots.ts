// Replay snapshots of a session (`getReplaySnapshots`): the `office-state` of @escritorio/core after every N events, as
// the database will store them (`ReplaySnapshot.state` = `OfficeSnapshot`, `stateVersion` = `OFFICE_STATE_VERSION`).
// Built progressively and cached, so asking for the first page of a 20 thousand event session reduces only what is needed.
import {
  createOfficeState,
  createSnapshot,
  OFFICE_STATE_VERSION,
  reduceMany,
  type OfficeState,
} from '@escritorio/core';
import { trustRedacted } from '@escritorio/core/trusted';
import { toSafeJson, type IpcOutput, type JsonValue } from '@escritorio/contracts';

import type { SessionRecord } from './world';

export type ReplaySnapshot = IpcOutput<'getReplaySnapshots'>['items'][number];

interface Progress {
  state: OfficeState;
  applied: number;
  readonly list: ReplaySnapshot[];
}

const progress = new WeakMap<SessionRecord, Progress>();

/**
 * `ReplaySnapshot.state` is JSON (SEC-039: bounded, `JsonValueSchema`), as the database stores it. The snapshot of the core is
 * plain data; the copy also drops anything that is not JSON, exactly as the main does before it answers.
 */
function jsonState(snapshot: unknown): JsonValue {
  const copy = toSafeJson(snapshot);
  if (!copy.ok) throw new Error(`the office snapshot is not JSON (${copy.code})`);
  return copy.value;
}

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
    // One batch per snapshot interval (`reduceMany` is linear, SEC-006); the fixtures are a trusted source (SEC-009).
    const end = Math.min(target, (Math.floor(current.applied / every) + 1) * every);
    const batch = events.slice(current.applied, end).map((e) => trustRedacted(e, 'fixture'));
    current.state = reduceMany(current.state, batch);
    current.applied = end;
    const event = events[end - 1];
    if (event === undefined) break;
    if (current.applied % every === 0) {
      current.list.push({
        seq: current.applied,
        ts: event.ts,
        eventId: event.event_id,
        stateVersion: OFFICE_STATE_VERSION,
        state: jsonState(createSnapshot(current.state)),
      });
    }
  }
  return current.list;
}
