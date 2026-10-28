/**
 * Version of the metric definitions implemented by this package (docs/dados/metricas.md §9).
 * metricas.md "1.1" maps to 2 (1.0 was 1). Must equal `METRICS_VERSION` of `packages/db`: the database stamps it on
 * every `session_aggregates` row and recomputes the rows of another version when they are opened.
 * Version 2 (P-8): the duration of an open agent is the partial `as_of - start`, marked by `open: true`.
 */
export const METRICS_VERSION = 2;
