import type { EscritorioDb } from '../client.ts';
import { METRICS_VERSION } from '../metrics/definitions.ts';

/*
 * How current the materialized aggregates are (docs/dados/qualidade.md). Reads only `sessions` and
 * `session_aggregates` (hundreds of rows): cheap enough for a status bar.
 */

export interface FreshnessReport {
  readonly sessions: number;
  /** `agg_state = 'fresh'` with an aggregate of the current metrics version. */
  readonly fresh: number;
  /** `agg_state = 'dirty'` (new events, reprocessed redact, explicit mark). */
  readonly dirty: number;
  /** Sessions without any aggregate row. */
  readonly missing: number;
  /** Aggregates written by another `metrics_version` (recomputed on read). */
  readonly outdated_version: number;
  /** Events of the sessions that need a refresh (`sessions.event_count`): a proxy of the refresh cost. */
  readonly pending_events: number;
  /** Oldest `computed_ms` among the aggregates (null without aggregates). */
  readonly oldest_computed_ms: number | null;
  /** `now - oldest_computed_ms` (null without aggregates). */
  readonly max_age_ms: number | null;
}

export function freshnessReport(
  db: EscritorioDb,
  options: { readonly nowMs?: number } = {},
): FreshnessReport {
  const row = db.sqlite
    .prepare(
      `SELECT count(*) AS sessions,
         sum(s.agg_state = 'fresh' AND a.session_ref IS NOT NULL AND a.metrics_version = @v) AS fresh,
         sum(s.agg_state = 'dirty') AS dirty,
         sum(a.session_ref IS NULL) AS missing,
         sum(a.session_ref IS NOT NULL AND a.metrics_version <> @v) AS outdated,
         sum(CASE WHEN s.agg_state = 'dirty' OR a.session_ref IS NULL OR a.metrics_version <> @v
             THEN s.event_count ELSE 0 END) AS pending,
         min(a.computed_ms) AS oldest
       FROM sessions s LEFT JOIN session_aggregates a ON a.session_ref = s.id`,
    )
    .get({ v: METRICS_VERSION }) as {
    sessions: number;
    fresh: number | null;
    dirty: number | null;
    missing: number | null;
    outdated: number | null;
    pending: number | null;
    oldest: number | null;
  };
  const now = options.nowMs ?? Date.now();
  return {
    sessions: row.sessions,
    fresh: row.fresh ?? 0,
    dirty: row.dirty ?? 0,
    missing: row.missing ?? 0,
    outdated_version: row.outdated ?? 0,
    pending_events: row.pending ?? 0,
    oldest_computed_ms: row.oldest,
    max_age_ms: row.oldest === null ? null : now - row.oldest,
  };
}
