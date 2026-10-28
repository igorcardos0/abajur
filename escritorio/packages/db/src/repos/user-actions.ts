import type { EscritorioDb } from '../client.ts';
import { decodeCursor, encodeCursor, isoOf, pageLimit } from './cursor.ts';
import { RepoError } from './errors.ts';
import { prepared } from './event-reader.ts';
import type { Page, UserActionRecord } from './types.ts';

/*
 * Audit trail of the user's actions in the app (RF-21): metadata of the `user_action` events of a session, in
 * (ts_ms, seq) order. Never the content of a message: the event carries only its SHA-256; `target` and `payload`
 * are not read.
 *
 * Cost: `kind` is not indexed (docs/dados/modelo.md, D-12), so this walks the session's index range and filters;
 * about 3 ms for a session of 21,000 events.
 */

export interface ListUserActionsOptions {
  readonly sessionId: string;
  readonly cursor?: string;
  readonly limit?: number;
}

interface Row {
  ts_ms: number;
  seq: number;
  event_id: string;
  agent_id: string;
  action: string;
  outcome: string;
  confirmation: string;
  content_sha256: string | null;
}

export function listUserActions(
  db: EscritorioDb,
  options: ListUserActionsOptions,
): Page<UserActionRecord> {
  const limit = pageLimit(options.limit);
  const ref = prepared(db.sqlite, 'SELECT id FROM sessions WHERE session_id = ?')
    .pluck()
    .get(options.sessionId) as number | undefined;
  if (ref === undefined) throw new RepoError('SESSION_NOT_FOUND', 'session not found');
  const after = options.cursor === undefined ? undefined : decodeCursor('u', options.cursor);
  const rows = prepared(
    db.sqlite,
    `SELECT e.ts_ms, e.seq, e.event_id, a.agent_id, u.action, u.outcome, u.confirmation, u.content_sha256
       FROM events e
       JOIN user_actions u ON u.seq = e.seq
       JOIN agents a ON a.id = e.agent_ref
      WHERE e.session_ref = ? AND e.kind = 'user_action'
        AND (e.ts_ms, e.seq) > (?, ?)
      ORDER BY e.ts_ms, e.seq LIMIT ?`,
  ).all(ref, after?.[0] ?? -1, after?.[1] ?? 0, limit + 1) as Row[];
  const hasMore = rows.length > limit;
  const shown = hasMore ? rows.slice(0, limit) : rows;
  const last = shown.at(-1);
  return {
    items: shown.map((r) => ({
      eventId: r.event_id,
      ts: isoOf(r.ts_ms),
      agentId: r.agent_id === '' ? null : r.agent_id,
      action: r.action,
      outcome: r.outcome,
      confirmation: r.confirmation,
      contentSha256: r.content_sha256,
    })),
    nextCursor: hasMore && last !== undefined ? encodeCursor('u', last.ts_ms, last.seq) : null,
  };
}
