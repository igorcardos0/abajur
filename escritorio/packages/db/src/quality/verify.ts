import type { EscritorioDb } from '../client.ts';
import { computeSession, type ComputedSession } from '../metrics/compute.ts';

/*
 * verifyAggregates: recomputes ONE session in memory with the same function the refresh uses (computeSession, no
 * write) and compares, field by field, with what is materialized. `equal: false` means the stored aggregate is not
 * what the current events and definition produce (stale, or written by another version). Remedy: mark the session
 * dirty (or refresh it). `computed_ms` is the only column not compared (it is the instant of the computation).
 * The values in `diffs` can contain targets of tool calls (slowest_tools_json): show them, do not log them.
 */

export interface AggregateDiff {
  readonly table: string;
  /** Row key inside the session: agent ref, `agent_ref|tool`, `tool_use_id`, wave index... */
  readonly key: string;
  /** Column name, or `*` when the row exists on one side only. */
  readonly column: string;
  readonly stored: unknown;
  readonly computed: unknown;
}

export interface VerifyResult {
  readonly equal: boolean;
  readonly diffs: readonly AggregateDiff[];
}

type Row = Record<string, unknown>;

function compareRows(
  table: string,
  stored: readonly Row[],
  computed: readonly Row[],
  keyOf: (r: Row) => string,
  ignore: ReadonlySet<string>,
  diffs: AggregateDiff[],
): void {
  const s = new Map(stored.map((r) => [keyOf(r), r]));
  const c = new Map(computed.map((r) => [keyOf(r), r]));
  for (const [key, row] of c) {
    const other = s.get(key);
    if (other === undefined) {
      diffs.push({ table, key, column: '*', stored: null, computed: 'row' });
      continue;
    }
    for (const column of Object.keys(row)) {
      if (ignore.has(column)) continue;
      if (!Object.is(row[column] ?? null, other[column] ?? null)) {
        diffs.push({
          table,
          key,
          column,
          stored: other[column] ?? null,
          computed: row[column] ?? null,
        });
      }
    }
  }
  for (const key of s.keys()) {
    if (!c.has(key)) diffs.push({ table, key, column: '*', stored: 'row', computed: null });
  }
}

const str = (v: unknown): string =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : '';

/** Compares the materialized aggregates of a session with a fresh in-memory computation. */
export function verifyAggregates(db: EscritorioDb, sessionId: string): VerifyResult {
  const sqlite = db.sqlite;
  const run = sqlite.transaction((): VerifyResult => {
    const ref = sqlite
      .prepare('SELECT id FROM sessions WHERE session_id = ?')
      .pluck()
      .get(sessionId) as number | undefined;
    if (ref === undefined) {
      return {
        equal: false,
        diffs: [{ table: 'sessions', key: sessionId, column: '*', stored: null, computed: null }],
      };
    }
    const computed: ComputedSession | null = computeSession(db, ref);
    const diffs: AggregateDiff[] = [];
    const agentRefs = `SELECT id FROM agents WHERE session_ref = ?`;
    const storedSession = sqlite
      .prepare('SELECT * FROM session_aggregates WHERE session_ref = ?')
      .all(ref) as Row[];
    compareRows(
      'session_aggregates',
      storedSession,
      computed === null ? [] : [computed.session],
      (r) => str(r.session_ref),
      new Set(['computed_ms']),
      diffs,
    );
    compareRows(
      'agent_metrics',
      sqlite.prepare('SELECT * FROM agent_metrics WHERE session_ref = ?').all(ref) as Row[],
      computed?.agents ?? [],
      (r) => str(r.agent_ref),
      new Set(),
      diffs,
    );
    compareRows(
      'agent_tool_stats',
      sqlite
        .prepare(`SELECT * FROM agent_tool_stats WHERE agent_ref IN (${agentRefs})`)
        .all(ref) as Row[],
      computed?.toolStats ?? [],
      (r) => `${str(r.agent_ref)}|${str(r.tool)}`,
      new Set(),
      diffs,
    );
    compareRows(
      'agent_model_tokens',
      sqlite
        .prepare(`SELECT * FROM agent_model_tokens WHERE agent_ref IN (${agentRefs})`)
        .all(ref) as Row[],
      computed?.modelTokens ?? [],
      (r) => `${str(r.agent_ref)}|${str(r.model)}`,
      new Set(),
      diffs,
    );
    compareRows(
      'agent_files',
      sqlite
        .prepare(`SELECT * FROM agent_files WHERE agent_ref IN (${agentRefs})`)
        .all(ref) as Row[],
      computed?.files ?? [],
      (r) => `${str(r.agent_ref)}|${str(r.kind)}|${str(r.path)}`,
      new Set(),
      diffs,
    );
    compareRows(
      'tasks',
      sqlite.prepare('SELECT * FROM tasks WHERE session_ref = ?').all(ref) as Row[],
      computed?.tasks ?? [],
      (r) => str(r.tool_use_id),
      new Set(['id']),
      diffs,
    );
    compareRows(
      'waves',
      sqlite.prepare('SELECT * FROM waves WHERE session_ref = ?').all(ref) as Row[],
      computed?.waves ?? [],
      (r) => str(r.idx),
      new Set(),
      diffs,
    );
    return { equal: diffs.length === 0, diffs };
  });
  return run.deferred();
}
