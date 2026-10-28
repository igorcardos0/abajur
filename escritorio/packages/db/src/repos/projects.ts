import type { EscritorioDb } from '../client.ts';
import { decodeCursor, encodeCursor, isoOf, pageLimit } from './cursor.ts';
import { prepared } from './event-reader.ts';
import type { Page, ProjectSummary } from './types.ts';

/*
 * Projects. Counts come from `sessions` only (never `events`): `idx_sessions_project_last` leads with project_ref,
 * so each correlated count is an index range over that project's sessions (a few dozen projects, ~600 sessions).
 */

interface Row {
  id: number;
  project_id: string;
  name: string;
  dir: string | null;
  last_event_ms: number;
  session_count: number;
  active_count: number;
}

const SELECT = `SELECT p.id, p.project_id, p.name, p.dir, p.last_event_ms,
    (SELECT count(*) FROM sessions s WHERE s.project_ref = p.id) AS session_count,
    (SELECT count(*) FROM sessions s WHERE s.project_ref = p.id AND s.status NOT IN ('stopped', 'ended')) AS active_count
  FROM projects p`;

function summaryOf(r: Row): ProjectSummary {
  return {
    projectId: r.project_id,
    name: r.name,
    dir: r.dir ?? '',
    lastActivityAt: isoOf(r.last_event_ms),
    sessionCount: r.session_count,
    activeSessionCount: r.active_count,
  };
}

export interface ListProjectsOptions {
  readonly cursor?: string;
  /** 1..200, default 50. */
  readonly limit?: number;
}

/** Projects, most recent activity first (`last_event_ms DESC, id`). */
export function listProjects(
  db: EscritorioDb,
  options: ListProjectsOptions = {},
): Page<ProjectSummary> {
  const limit = pageLimit(options.limit);
  const after = options.cursor === undefined ? undefined : decodeCursor('p', options.cursor);
  const where =
    after === undefined ? '' : 'WHERE (p.last_event_ms < ? OR (p.last_event_ms = ? AND p.id > ?))';
  const params = after === undefined ? [limit + 1] : [after[0], after[0], after[1], limit + 1];
  const rows = prepared(
    db.sqlite,
    `${SELECT} ${where} ORDER BY p.last_event_ms DESC, p.id LIMIT ?`,
  ).all(...params) as Row[];
  const hasMore = rows.length > limit;
  const shown = hasMore ? rows.slice(0, limit) : rows;
  const last = shown.at(-1);
  return {
    items: shown.map(summaryOf),
    nextCursor:
      hasMore && last !== undefined ? encodeCursor('p', last.last_event_ms, last.id) : null,
  };
}

/** One project by its public id (`projectId`), or `null`. */
export function getProject(db: EscritorioDb, projectId: string): ProjectSummary | null {
  const row = prepared(db.sqlite, `${SELECT} WHERE p.project_id = ?`).get(projectId) as
    Row | undefined;
  return row === undefined ? null : summaryOf(row);
}
