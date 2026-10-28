// Public API of src/metrics (O1-BE-02a.3): pure session metrics, defined by docs/dados/metricas.md (version 1.1).
import { dedupKey } from '@escritorio/contracts';

import type { RedactedEvent } from '../ports.ts';
import { verifiedEvent } from '../redacted.ts';
import { computeSession } from './session.ts';
import type { Entry } from './session.ts';
import type { MetricsOptions, SessionMetrics } from './types.ts';
import { compareCodeUnits, parseTimestamp } from './util.ts';

export * from './types.ts';
export { normalizePath, percentile } from './util.ts';
export { METRICS_VERSION } from './version.ts';
export {
  averageTokensPerMessage,
  rollupByAgentType,
  rollupCorrections,
  rollupUserActions,
} from './rollup.ts';
export type { AgentTypeRollup, CorrectionRollup, UserActionRollup } from './rollup.ts';

/** Incremental accumulator of ONE session: `add` events as they arrive, `snapshot` whenever the screen needs it. */
export interface MetricsAccumulator {
  readonly sessionId: string | null;
  /** Events kept after the deduplication by `dedupKey` (the first of each key wins). */
  readonly size: number;
  /** Adds an event; returns false when it was a duplicate. Throws for an event of another session. */
  add: (event: RedactedEvent) => boolean;
  addAll: (events: Iterable<RedactedEvent>) => void;
  /**
   * The metrics up to now (or up to `options.asOf`). Recomputes from the kept events, sorted by `(ts, arrival)`, so
   * an event that arrives late gives the same numbers as the chronological order (metricas.md §8, case 2). `null` for
   * a session without events.
   */
  snapshot: (options?: MetricsOptions) => SessionMetrics | null;
}

/** Entry point of the incremental form: `createMetricsAccumulator()` -> `add` -> `snapshot`. */
export function createMetricsAccumulator(): MetricsAccumulator {
  const seen = new Set<string>();
  const entries: Entry[] = [];
  let sessionId: string | null = null;
  let arrivals = 0;

  const add = (input: RedactedEvent): boolean => {
    // SEC-009: unverified events count, but without their free text (target, payload).
    const event = verifiedEvent(input);
    if (sessionId !== null && event.session_id !== sessionId) {
      throw new RangeError(
        `the accumulator holds session ${sessionId}; got an event of session ${event.session_id} (use computeMetricsBySession)`,
      );
    }
    const t = parseTimestamp(event.ts, event.event_id);
    arrivals += 1;
    const key = dedupKey(event);
    if (seen.has(key)) return false;
    seen.add(key);
    sessionId ??= event.session_id;
    entries.push({ event, t, order: arrivals });
    return true;
  };

  return {
    get sessionId() {
      return sessionId;
    },
    get size() {
      return entries.length;
    },
    add,
    addAll(events) {
      for (const event of events) add(event);
    },
    snapshot: (options) => computeSession(entries, options),
  };
}

/**
 * Metrics of a session whose events are all in `events`. Deduplicates by `dedupKey` (the first wins), sorts by
 * `(ts, arrival)` and computes every figure of metricas.md. `null` when there is no event. Throws a `RangeError` when
 * the events belong to more than one session: use {@link computeMetricsBySession}.
 */
export function computeSessionMetrics(
  events: Iterable<RedactedEvent>,
  options?: MetricsOptions,
): SessionMetrics | null {
  const accumulator = createMetricsAccumulator();
  accumulator.addAll(events);
  return accumulator.snapshot(options);
}

/** One `SessionMetrics` per session found in `events`, ordered by start and session id. */
export function computeMetricsBySession(
  events: Iterable<RedactedEvent>,
  options?: MetricsOptions,
): SessionMetrics[] {
  const bySession = new Map<string, MetricsAccumulator>();
  for (const event of events) {
    let accumulator = bySession.get(event.session_id);
    if (accumulator === undefined) {
      accumulator = createMetricsAccumulator();
      bySession.set(event.session_id, accumulator);
    }
    accumulator.add(event);
  }
  return [...bySession.values()]
    .flatMap((accumulator) => accumulator.snapshot(options) ?? [])
    .sort(
      (a, b) =>
        Date.parse(a.from) - Date.parse(b.from) || compareCodeUnits(a.session_id, b.session_id),
    );
}
