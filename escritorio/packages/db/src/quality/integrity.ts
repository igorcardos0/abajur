import type { EscritorioDb } from '../client.ts';
import { METRICS_VERSION } from '../metrics/definitions.ts';

/*
 * Integrity checks of the stored data (docs/dados/qualidade.md, "Verificadores"). Used by the app (diagnostics
 * screen) and by the tests. Every finding carries a code, a severity, a count and at most a few internal ids as a
 * sample (seq, session_id, agent id): NEVER event content (target, payload, prompts), so a report can be logged.
 *
 * Cost: the checks scan `events` (one pass per check through an index); on 1 million events the full report takes
 * seconds. Pass `sessionId` to restrict the per-session checks. `foreign_key_check` and `quick_check` are always
 * database-wide.
 */

export type Severity = 'error' | 'warn' | 'info';

export type FindingCode =
  | 'quick_check_failed'
  | 'foreign_key_violation'
  | 'dedup_key_mismatch'
  | 'dedup_key_duplicate'
  | 'event_agent_other_session'
  | 'event_payload_missing'
  | 'session_event_count_mismatch'
  | 'session_time_range_mismatch'
  | 'agent_time_range_mismatch'
  | 'agent_without_events'
  | 'user_action_row_without_event'
  | 'user_action_event_without_row'
  | 'partial_token_columns'
  | 'snapshot_anchor_missing'
  | 'snapshot_anchor_mismatch'
  | 'fresh_aggregate_behind_events'
  | 'fresh_session_without_aggregate'
  | 'aggregate_event_count_mismatch'
  | 'aggregate_outdated_version'
  | 'session_dirty';

export interface Finding {
  readonly code: FindingCode;
  readonly severity: Severity;
  /** Number of affected rows. */
  readonly count: number;
  /** Up to 5 internal identifiers of affected rows (never content). */
  readonly sample: readonly (string | number)[];
}

export interface QualityReport {
  /** True when there is no `error` finding. */
  readonly ok: boolean;
  readonly findings: readonly Finding[];
}

export interface IntegrityOptions {
  /** Restrict the per-session checks to this session (public id). */
  readonly sessionId?: string;
  /** Include `info` findings (dirty sessions, agents without events). Default true. */
  readonly includeInfo?: boolean;
}

const SAMPLE = 5;

interface Check {
  readonly code: FindingCode;
  readonly severity: Severity;
  /** SQL returning one column (an identifier) per affected row; {@link SESSION_FILTER} marks the session filter. */
  readonly sql: string;
}

/** The contract's dedupKey (packages/contracts events.ts) rebuilt from the columns, NULL when it is `event|<id>`. */
const EXPECTED_DEDUP_KEY = `CASE
  WHEN e.tool_use_id IS NOT NULL AND e.kind NOT IN ('agent_start', 'agent_end') THEN
    'tool|' || s.session_id || '|' || e.tool_use_id || '|' || coalesce(e.hook_event_name, CASE e.kind
      WHEN 'tool_start' THEN 'PreToolUse' WHEN 'question' THEN 'PreToolUse' WHEN 'tool_end' THEN 'PostToolUse'
      WHEN 'tool_error' THEN 'PostToolUseFailure' WHEN 'permission_request' THEN 'PermissionRequest'
      ELSE e.kind END)
  WHEN e.kind IN ('agent_start', 'agent_end') AND a.agent_id <> '' THEN
    'agent|' || s.session_id || '|' || a.agent_id || '|' || e.kind
  WHEN e.kind = 'usage' AND e.message_id IS NOT NULL THEN 'usage|' || s.session_id || '|' || e.message_id
  WHEN e.kind = 'session_start' AND e.source = 'sdk' THEN 'sdk-init|' || s.session_id
  ELSE NULL END`;

/** Replaced by `s.id = @session` (one session, uses the indexes) or `1` (whole database). */
const SESSION_FILTER = '__SESSION__';

const CHECKS: readonly Check[] = [
  {
    code: 'dedup_key_mismatch',
    severity: 'error',
    sql: `SELECT e.seq FROM sessions s JOIN events e ON e.session_ref = s.id JOIN agents a ON a.id = e.agent_ref
      WHERE ${SESSION_FILTER} AND e.dedup_key IS NOT (${EXPECTED_DEDUP_KEY})`,
  },
  {
    code: 'dedup_key_duplicate',
    severity: 'error',
    sql: `SELECT e.dedup_key FROM events e WHERE e.dedup_key IS NOT NULL
      GROUP BY e.dedup_key HAVING count(*) > 1`,
  },
  {
    code: 'event_agent_other_session',
    severity: 'error',
    sql: `SELECT e.seq FROM sessions s JOIN events e ON e.session_ref = s.id JOIN agents a ON a.id = e.agent_ref
      WHERE ${SESSION_FILTER} AND a.session_ref <> e.session_ref`,
  },
  {
    code: 'event_payload_missing',
    severity: 'error',
    sql: `SELECT e.seq FROM sessions s JOIN events e ON e.session_ref = s.id
      LEFT JOIN event_payloads p ON p.seq = e.seq
      WHERE ${SESSION_FILTER} AND p.seq IS NULL`,
  },
  {
    code: 'session_event_count_mismatch',
    severity: 'error',
    sql: `SELECT s.session_id FROM sessions s
      WHERE ${SESSION_FILTER} AND s.event_count <> (SELECT count(*) FROM events e WHERE e.session_ref = s.id)`,
  },
  {
    code: 'session_time_range_mismatch',
    severity: 'error',
    sql: `SELECT s.session_id FROM sessions s
      WHERE ${SESSION_FILTER} AND EXISTS (SELECT 1 FROM events e WHERE e.session_ref = s.id)
        AND (s.started_ms <> (SELECT min(e.ts_ms) FROM events e WHERE e.session_ref = s.id)
          OR s.last_event_ms <> (SELECT max(e.ts_ms) FROM events e WHERE e.session_ref = s.id))`,
  },
  {
    code: 'agent_time_range_mismatch',
    severity: 'error',
    sql: `SELECT a.id FROM sessions s JOIN agents a ON a.session_ref = s.id
      WHERE ${SESSION_FILTER} AND EXISTS (SELECT 1 FROM events e WHERE e.agent_ref = a.id)
        AND (a.first_ms <> (SELECT min(e.ts_ms) FROM events e WHERE e.agent_ref = a.id)
          OR a.last_ms <> (SELECT max(e.ts_ms) FROM events e WHERE e.agent_ref = a.id))`,
  },
  {
    code: 'agent_without_events',
    severity: 'info',
    sql: `SELECT a.id FROM sessions s JOIN agents a ON a.session_ref = s.id
      WHERE ${SESSION_FILTER} AND NOT EXISTS (SELECT 1 FROM events e WHERE e.agent_ref = a.id)`,
  },
  {
    code: 'user_action_row_without_event',
    severity: 'error',
    sql: `SELECT u.seq FROM user_actions u LEFT JOIN events e ON e.seq = u.seq
      LEFT JOIN sessions s ON s.id = e.session_ref
      WHERE (e.seq IS NULL OR e.kind <> 'user_action') AND ${SESSION_FILTER}`,
  },
  {
    code: 'user_action_event_without_row',
    severity: 'error',
    sql: `SELECT e.seq FROM sessions s JOIN events e ON e.session_ref = s.id LEFT JOIN user_actions u ON u.seq = e.seq
      WHERE ${SESSION_FILTER} AND e.kind = 'user_action' AND u.seq IS NULL`,
  },
  {
    code: 'partial_token_columns',
    severity: 'error',
    sql: `SELECT e.seq FROM sessions s JOIN events e ON e.session_ref = s.id
      WHERE ${SESSION_FILTER} AND NOT (
        (e.tok_input IS NULL AND e.tok_output IS NULL AND e.tok_cache_creation IS NULL AND e.tok_cache_read IS NULL)
        OR (e.tok_input IS NOT NULL AND e.tok_output IS NOT NULL AND e.tok_cache_creation IS NOT NULL
            AND e.tok_cache_read IS NOT NULL))`,
  },
  {
    code: 'snapshot_anchor_missing',
    severity: 'error',
    sql: `SELECT r.session_ref || ':' || r.anchor_seq FROM sessions s JOIN replay_snapshots r ON r.session_ref = s.id
      LEFT JOIN events e ON e.seq = r.anchor_seq AND e.session_ref = r.session_ref
      WHERE ${SESSION_FILTER} AND e.seq IS NULL`,
  },
  {
    code: 'snapshot_anchor_mismatch',
    severity: 'error',
    sql: `SELECT r.session_ref || ':' || r.anchor_seq FROM sessions s JOIN replay_snapshots r ON r.session_ref = s.id
      JOIN events e ON e.seq = r.anchor_seq AND e.session_ref = r.session_ref
      WHERE ${SESSION_FILTER} AND (e.ts_ms <> r.anchor_ts_ms OR e.event_id <> r.event_id)`,
  },
  {
    code: 'fresh_aggregate_behind_events',
    severity: 'error',
    sql: `SELECT s.session_id FROM sessions s JOIN session_aggregates g ON g.session_ref = s.id
      WHERE ${SESSION_FILTER} AND s.agg_state = 'fresh'
        AND g.through_seq < coalesce((SELECT max(e.seq) FROM events e WHERE e.session_ref = s.id), 0)`,
  },
  {
    code: 'fresh_session_without_aggregate',
    severity: 'error',
    sql: `SELECT s.session_id FROM sessions s LEFT JOIN session_aggregates g ON g.session_ref = s.id
      WHERE ${SESSION_FILTER} AND s.agg_state = 'fresh' AND g.session_ref IS NULL
        AND EXISTS (SELECT 1 FROM events e WHERE e.session_ref = s.id)`,
  },
  {
    code: 'aggregate_event_count_mismatch',
    severity: 'error',
    sql: `SELECT s.session_id FROM sessions s JOIN session_aggregates g ON g.session_ref = s.id
      WHERE ${SESSION_FILTER} AND s.agg_state = 'fresh' AND g.events <> s.event_count`,
  },
  {
    code: 'aggregate_outdated_version',
    severity: 'warn',
    sql: `SELECT s.session_id FROM sessions s JOIN session_aggregates g ON g.session_ref = s.id
      WHERE ${SESSION_FILTER} AND g.metrics_version <> ${String(METRICS_VERSION)}`,
  },
  {
    code: 'session_dirty',
    severity: 'info',
    sql: `SELECT s.session_id FROM sessions s WHERE ${SESSION_FILTER} AND s.agg_state = 'dirty'`,
  },
];

function sqlOf(check: Check, perSession: boolean): string {
  return check.sql.replaceAll(SESSION_FILTER, perSession ? 's.id = @session' : '1');
}

/** The SQL of every check (whole database / one session), for the EXPLAIN evidence in the report. */
export const INTEGRITY_CHECKS: readonly { code: FindingCode; sql: string; sessionSql: string }[] =
  CHECKS.map((c) => ({ code: c.code, sql: sqlOf(c, false), sessionSql: sqlOf(c, true) }));

/** Runs every integrity check. A database just loaded by a correct ingestion has no `error`/`warn` finding. */
export function checkIntegrity(db: EscritorioDb, options: IntegrityOptions = {}): QualityReport {
  const sqlite = db.sqlite;
  const findings: Finding[] = [];
  const includeInfo = options.includeInfo ?? true;
  let session: number | null = null;
  if (options.sessionId !== undefined) {
    const ref = sqlite
      .prepare('SELECT id FROM sessions WHERE session_id = ?')
      .pluck()
      .get(options.sessionId) as number | undefined;
    session = ref ?? -1;
  }

  const quick = sqlite.pragma('quick_check') as { quick_check: string }[];
  const bad = quick.filter((r) => r.quick_check !== 'ok');
  if (bad.length > 0) {
    findings.push({ code: 'quick_check_failed', severity: 'error', count: bad.length, sample: [] });
  }
  const fk = sqlite.pragma('foreign_key_check') as { table: string; rowid: number | null }[];
  if (fk.length > 0) {
    findings.push({
      code: 'foreign_key_violation',
      severity: 'error',
      count: fk.length,
      sample: fk.slice(0, SAMPLE).map((r) => `${r.table}:${String(r.rowid)}`),
    });
  }
  for (const check of CHECKS) {
    if (check.severity === 'info' && !includeInfo) continue;
    const stmt = sqlite.prepare(sqlOf(check, session !== null)).pluck();
    const ids = (session === null ? stmt.all() : stmt.all({ session })) as (string | number)[];
    if (ids.length === 0) continue;
    findings.push({
      code: check.code,
      severity: check.severity,
      count: ids.length,
      sample: ids.slice(0, SAMPLE),
    });
  }
  return { ok: !findings.some((f) => f.severity === 'error'), findings };
}
