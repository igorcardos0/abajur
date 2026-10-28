import type { NormalizedEvent } from '@escritorio/contracts';
import type { EscritorioDb } from './client.ts';

/*
 * The hot queries of the product, written as the repos will write them (docs/dados/modelo.md, Indexes). Shared by
 * indexes.test.ts (plan assertions) and by the measurement scripts. Test support: not exported by the package.
 */

export const HOT_QUERIES = {
  /** (a) timeline page of a session, keyset cursor on (ts_ms, seq). First page: no cursor. */
  timelineFirst: `SELECT * FROM events WHERE session_ref = @session ORDER BY ts_ms, seq LIMIT 200`,
  timelinePage: `SELECT * FROM events WHERE session_ref = @session AND (ts_ms, seq) > (@ts, @seq)
    ORDER BY ts_ms, seq LIMIT 200`,
  timelineRange: `SELECT * FROM events WHERE session_ref = @session AND ts_ms >= @from AND ts_ms <= @to
    ORDER BY ts_ms, seq LIMIT 200`,
  /** (b) same page filtered by agent: the agent id already implies the session. */
  agentPage: `SELECT * FROM events WHERE agent_ref = @agent AND (ts_ms, seq) > (@ts, @seq)
    ORDER BY ts_ms, seq LIMIT 200`,
  agentInSessionPage: `SELECT * FROM events WHERE session_ref = @session AND agent_ref = @agent
    AND (ts_ms, seq) > (@ts, @seq) ORDER BY ts_ms, seq LIMIT 200`,
  /** (c) filtered by kind, rare and common. */
  kindsRare: `SELECT * FROM events WHERE session_ref = @session AND kind IN ('user_action', 'permission_request')
    AND (ts_ms, seq) > (@ts, @seq) ORDER BY ts_ms, seq LIMIT 200`,
  kindsCommon: `SELECT * FROM events WHERE session_ref = @session AND kind IN ('tool_start', 'tool_end')
    AND (ts_ms, seq) > (@ts, @seq) ORDER BY ts_ms, seq LIMIT 200`,
  /** (d) full load of a session for the replay (events + payload + user action). */
  sessionLoad: `SELECT e.*, p.enc AS payload_enc, p.data AS payload_data, u.action, u.outcome, u.confirmation,
      u.content_sha256 FROM events e JOIN event_payloads p ON p.seq = e.seq LEFT JOIN user_actions u ON u.seq = e.seq
    WHERE e.session_ref = @session ORDER BY e.ts_ms, e.seq`,
  /** (e) last snapshot at or before t. */
  snapshotAt: `SELECT session_ref, anchor_seq, anchor_ts_ms, event_id, state_version, enc, state
    FROM replay_snapshots WHERE session_ref = @session AND anchor_ts_ms <= @t
    ORDER BY anchor_ts_ms DESC, anchor_seq DESC LIMIT 1`,
  /** (f) pending reprocessing: the literal shape of the briefing and the two shapes that avoid the sort. */
  pendingBriefing: `SELECT seq FROM events WHERE redact_ref IN (SELECT id FROM redact_versions WHERE id <> @current)
    AND seq > @after ORDER BY seq LIMIT 500`,
  pendingByVersionOrder: `SELECT seq FROM events WHERE redact_ref IN (SELECT id FROM redact_versions WHERE id <> @current)
    AND seq > @after ORDER BY redact_ref, seq LIMIT 500`,
  pendingOneVersion: `SELECT seq FROM events WHERE redact_ref = @version AND seq > @after ORDER BY seq LIMIT 500`,
  pendingCount: `SELECT count(*) FROM events WHERE redact_ref = @version`,
  /** (g) listSessions of a project and global, newest first, cursor on (last_event_ms DESC, id). */
  sessionsOfProject: `SELECT * FROM sessions WHERE project_ref = @project ORDER BY last_event_ms DESC, id LIMIT 200`,
  sessionsGlobal: `SELECT * FROM sessions ORDER BY last_event_ms DESC, id LIMIT 200`,
  sessionsGlobalPage: `SELECT * FROM sessions WHERE (last_event_ms < @ts OR (last_event_ms = @ts AND id > @id))
    ORDER BY last_event_ms DESC, id LIMIT 200`,
  sessionsByStatus: `SELECT * FROM sessions WHERE status = @status ORDER BY last_event_ms DESC, id LIMIT 200`,
  /** Metrics of a project never touch `events`: sessions -> agent_metrics (justifies idx_agent_metrics_session). */
  agentMetricsOfProject: `SELECT m.* FROM sessions s JOIN agent_metrics m ON m.session_ref = s.id
    WHERE s.project_ref = @project`,
  /** Every IPC call that names a session starts by translating its public id. */
  sessionByPublicId: `SELECT id FROM sessions WHERE session_id = @sid`,
  /** Snapshot upsert / delete by anchor. */
  snapshotByAnchor: `SELECT created_ms FROM replay_snapshots WHERE session_ref = @session AND anchor_seq = @seq`,
  /** (h) lookup of an event by public id and by cross-source identity. */
  byEventId: `SELECT seq FROM events WHERE event_id = @id`,
  byDedupKey: `SELECT seq FROM events WHERE dedup_key = @key`,
  /** (i) deleting in batches (what deleteProject does before dropping the session row). */
  deleteBatch: `DELETE FROM events WHERE seq IN (SELECT seq FROM events WHERE session_ref = @session LIMIT 5000)`,
} as const;

export type HotQueryName = keyof typeof HOT_QUERIES;

/** `EXPLAIN QUERY PLAN` details, one string per plan row. */
export function explain(
  db: EscritorioDb,
  name: HotQueryName,
  params: Record<string, unknown>,
): string[] {
  const sql = HOT_QUERIES[name];
  const rows = db.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(params) as { detail: string }[];
  return rows.map((r) => r.detail);
}

/** A full scan of `events` (through the table or through any index) is what the plans must never contain. */
export function scansEvents(plan: readonly string[]): boolean {
  return plan.some((d) => /^SCAN (events|e)\b/.test(d));
}

export function usesTempSort(plan: readonly string[]): boolean {
  return plan.some((d) => d.includes('USE TEMP B-TREE'));
}

function hex(value: number, width: number): string {
  return value.toString(16).padStart(width, '0');
}

/**
 * Stretches one fixture into a long session: part `part` gets its own event_id, tool_use_id, message_id and
 * agent ids (so nothing is deduplicated) and its `ts` continues after the previous part.
 */
export function stretchedSession(
  events: readonly NormalizedEvent[],
  part: number,
  sessionId: string,
  idBase: number,
): NormalizedEvent[] {
  const suffix = `x${String(part)}`;
  const shift = part * 7 * 86_400_000;
  return events.map((e, i) => {
    const out: NormalizedEvent = {
      ...e,
      event_id: `${hex(idBase + part, 8)}-0000-7000-8000-${hex(i, 12)}`,
      session_id: sessionId,
      ts: new Date(Date.parse(e.ts) + shift).toISOString(),
    };
    if (out.tool_use_id !== undefined) out.tool_use_id = `${out.tool_use_id}${suffix}`;
    if (out.message_id !== undefined) out.message_id = `${out.message_id}${suffix}`;
    if (out.agent_id !== undefined) out.agent_id = `${out.agent_id}${suffix}`;
    if (out.parent_agent_id !== undefined) out.parent_agent_id = `${out.parent_agent_id}${suffix}`;
    if (out.spawned_agent_id !== undefined)
      out.spawned_agent_id = `${out.spawned_agent_id}${suffix}`;
    return out;
  });
}
