import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type EscritorioDb } from '../client.ts';
import { stateOf,
  ingestTrusted as ingestBatch,
  PROJECT_DIR,
  counterIds,
  fileContains,
  makeEvent,
  must,
  sessionId,
  tempDb,
  type TempDb,
} from '../ingest/test-utils.ts';
import { cloneSession, readFixtureEvents } from '../test-support.ts';
import {
  databaseFileBytes,
  deleteProject,
  truncateWal,
  type DeleteProgress,
} from './delete-project.ts';
import { RepoError } from './errors.ts';
import { listProjects } from './projects.ts';
import { saveSnapshot } from './snapshots.ts';

// Fixture-sized tests; the machine is shared with other builds, so leave room beyond vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const MARKER = 'SEGREDO-XYZ';
const DIR_A = `C:\\clientes\\${MARKER}-corp\\app`;
const DIR_B = 'C:\\Users\\usuario\\projetos\\outro';

const opened: EscritorioDb[] = [];
const temps: TempDb[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  for (const t of temps.splice(0)) t.cleanup();
});

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof RepoError) return error.code;
    throw error;
  }
  return 'NO_ERROR';
}

interface World {
  readonly t: TempDb;
  readonly db: EscritorioDb;
  readonly projectA: string;
  readonly projectB: string;
  readonly refA: number;
  readonly refB: number;
}

/**
 * Project A (the one to delete): 1,546 events from a fixture under a folder whose name contains the marker, plus
 * events that carry the marker in `target`, in a small (uncompressed) payload, in a prompt (-> first_prompt), in a
 * `tool_use_id` (-> dedup_key index) and in a snapshot state. Project B: 200 events of another fixture, with a snapshot.
 */
function world(): World {
  const t = tempDb();
  temps.push(t);
  const db = t.open();
  opened.push(db);
  const opts = { newId: counterIds(), now: () => 1_800_000_000_000 };
  const base = cloneSession(readFixtureEvents('com-erro-e-correcao'), 1, 2).map((e) => ({
    ...e,
    project_dir: e.project_dir === null ? null : DIR_A,
  }));
  ingestBatch(db, base, opts);
  ingestBatch(
    db,
    [
      makeEvent({
        session: 90,
        project_dir: DIR_A,
        kind: 'prompt',
        atMs: 0,
        payload: { prompt: `${MARKER} faça isto` },
      }),
      makeEvent({
        session: 90,
        project_dir: DIR_A,
        kind: 'tool_start',
        atMs: 10,
        tool: 'Bash',
        target: `cat ${MARKER}.txt`,
        tool_use_id: `toolu_${MARKER}`,
        hook_event_name: 'PreToolUse',
        payload: { cmd: MARKER },
      }),
    ],
    opts,
  );
  const landing = cloneSession(readFixtureEvents('landing-pequena'), 3, 2)
    .slice(0, 200)
    .map((e) => ({ ...e, project_dir: DIR_B }));
  ingestBatch(db, landing, opts);

  const refs = db.sqlite.prepare('SELECT id, project_id, dir FROM projects ORDER BY id').all() as {
    id: number;
    project_id: string;
    dir: string;
  }[];
  const a = must(refs.find((r) => r.dir === DIR_A));
  const b = must(refs.find((r) => r.dir === DIR_B));
  // snapshots with the marker in the state (one per project)
  for (const [ref, label] of [
    [a.id, MARKER],
    [b.id, 'inocente'],
  ] as const) {
    const sess = db.sqlite
      .prepare('SELECT session_id, id FROM sessions WHERE project_ref = ? ORDER BY id LIMIT 1')
      .get(ref) as {
      session_id: string;
      id: number;
    };
    const seq = db.sqlite
      .prepare('SELECT seq FROM events WHERE session_ref = ? ORDER BY ts_ms, seq LIMIT 1')
      .pluck()
      .get(sess.id) as number;
    saveSnapshot(db, {
      sessionId: sess.session_id,
      anchorSeq: seq,
      state: stateOf({ note: `${label} ${label} ${label}` }),
      stateVersion: 1,
    });
  }
  // Rows the refresh would have written for every session (derived tables), so the cascade has something to remove.
  db.sqlite.exec(`
    INSERT INTO tasks (session_ref, tool_use_id, level, caller_agent_ref, start_ms, status)
      SELECT id, 'toolu_t' || id, 'sub', 0, started_ms, 'open' FROM sessions;
    INSERT INTO waves (session_ref, idx, wave_id, start_ms, tasks, leads_json, critical_path_json)
      SELECT id, 1, 'O1', started_ms, 1, '[]', '[]' FROM sessions;
    INSERT INTO agent_tool_stats (agent_ref, tool, calls, errors) SELECT id, 'Read', 1, 0 FROM agents;
    INSERT INTO session_aggregates (session_ref, metrics_version, computed_ms, through_seq, from_ms, to_ms, duration_ms,
      active, events, kinds_json, sources_json, unfinished_tool_calls, user_actions_json, reverifications_json,
      internal_agents_json, slowest_tools_json, n_agents, n_team_agents, n_visitors, tool_calls, tool_errors,
      agents_with_tokens, user_wait_ms)
      SELECT id, 1, 0, 0, 0, 0, 0, 0, 0, '{}', '{}', 0, '{}', '[]', '[]', '[]', 0, 0, 0, 0, 0, 0, 0 FROM sessions;
  `);
  return { t, db, projectA: a.project_id, projectB: b.project_id, refA: a.id, refB: b.id };
}

/** Digest of every row that belongs to one project. */
function projectDigest(db: EscritorioDb, projectRef: number): string {
  const hash = createHash('sha256');
  const own = '(SELECT id FROM sessions WHERE project_ref = ?)';
  const queries = [
    'SELECT * FROM projects WHERE id = ?',
    'SELECT * FROM sessions WHERE project_ref = ?',
    `SELECT * FROM agents WHERE session_ref IN ${own}`,
    `SELECT * FROM events WHERE session_ref IN ${own}`,
    `SELECT p.* FROM event_payloads p JOIN events e ON e.seq = p.seq WHERE e.session_ref IN ${own}`,
    `SELECT u.* FROM user_actions u JOIN events e ON e.seq = u.seq WHERE e.session_ref IN ${own}`,
    `SELECT * FROM replay_snapshots WHERE session_ref IN ${own}`,
    `SELECT * FROM tasks WHERE session_ref IN ${own}`,
    `SELECT * FROM waves WHERE session_ref IN ${own}`,
    `SELECT * FROM session_aggregates WHERE session_ref IN ${own}`,
    `SELECT * FROM agent_tool_stats WHERE agent_ref IN (SELECT id FROM agents WHERE session_ref IN ${own})`,
  ];
  for (const sql of queries) {
    hash.update(`\n#${sql}\n`);
    for (const row of db.sqlite.prepare(sql).raw().all(projectRef) as unknown[][]) {
      hash.update(
        JSON.stringify(row, (_k, v: unknown) => (Buffer.isBuffer(v) ? v.toString('hex') : v)),
      );
    }
  }
  return hash.digest('hex');
}

function markerInFiles(db: EscritorioDb): boolean {
  return fileContains(db.path, MARKER) || fileContains(`${db.path}-wal`, MARKER);
}

function count(db: EscritorioDb, sql: string, ...params: unknown[]): number {
  return db.sqlite
    .prepare(sql)
    .pluck()
    .get(...params) as number;
}

describe('deleteProject', () => {
  it('removes every row of the project, keeps the other project byte for byte, shrinks the file and leaves no trace of the text', () => {
    const w = world();
    const { db } = w;
    expect(markerInFiles(db)).toBe(true); // the scan can see it: it is in the file or in the -wal before
    const digestB = projectDigest(db, w.refB);
    const totals = {
      sessionsB: count(db, 'SELECT count(*) FROM sessions WHERE project_ref = ?', w.refB),
      eventsB: count(
        db,
        'SELECT count(*) FROM events WHERE session_ref IN (SELECT id FROM sessions WHERE project_ref = ?)',
        w.refB,
      ),
    };
    const eventsA = count(
      db,
      'SELECT count(*) FROM events WHERE session_ref IN (SELECT id FROM sessions WHERE project_ref = ?)',
      w.refA,
    );
    expect(eventsA).toBe(1546 + 2);

    const progress: DeleteProgress[] = [];
    const stats = deleteProject(db, w.projectA, {
      batchSize: 500,
      onProgress: (p) => progress.push(p),
    });

    expect(stats).toMatchObject({
      projectId: w.projectA,
      sessionsDeleted: 2,
      eventsDeleted: eventsA,
      vacuum: 'incremental',
      walTruncated: true,
    });
    expect(stats.fileBytesBefore).toBeGreaterThan(0);
    expect(stats.fileBytesAfter).toBeLessThan(stats.fileBytesBefore);
    expect(stats.bytesFreed).toBe(stats.fileBytesBefore - stats.fileBytesAfter);
    expect(stats.fileBytesAfter).toBe(databaseFileBytes(db));
    // progress: batches of events, then sessions, project, vacuum, checkpoint, done; totals consistent
    expect(progress.map((p) => p.phase)).toEqual(
      expect.arrayContaining(['events', 'session', 'project', 'vacuum', 'checkpoint', 'done']),
    );
    expect(progress.filter((p) => p.phase === 'events').length).toBeGreaterThanOrEqual(3); // 1,546 in batches of 500
    expect(must(progress.at(-1))).toMatchObject({
      phase: 'done',
      sessionsDone: 2,
      sessionsTotal: 2,
      eventsDeleted: eventsA,
      eventsTotal: eventsA,
    });

    // nothing of A anywhere; B untouched
    expect(count(db, 'SELECT count(*) FROM projects')).toBe(1);
    expect(count(db, 'SELECT count(*) FROM sessions')).toBe(totals.sessionsB);
    expect(count(db, 'SELECT count(*) FROM events')).toBe(totals.eventsB);
    expect(count(db, 'SELECT count(*) FROM event_payloads')).toBe(totals.eventsB);
    const ownSessions = '(SELECT id FROM sessions WHERE project_ref = ?)';
    expect(count(db, 'SELECT count(*) FROM agents')).toBe(
      count(db, `SELECT count(*) FROM agents WHERE session_ref IN ${ownSessions}`, w.refB),
    );
    expect(count(db, 'SELECT count(*) FROM replay_snapshots')).toBe(1); // B's own
    expect(count(db, 'SELECT count(*) FROM user_actions')).toBe(
      count(
        db,
        `SELECT count(*) FROM user_actions u JOIN events e ON e.seq = u.seq WHERE e.session_ref IN ${ownSessions}`,
        w.refB,
      ),
    );
    for (const table of ['tasks', 'waves', 'session_aggregates']) {
      expect(count(db, `SELECT count(*) FROM ${table}`)).toBe(totals.sessionsB); // one row per session of B, none of A
    }
    expect(count(db, 'SELECT count(*) FROM agent_tool_stats')).toBe(
      count(db, 'SELECT count(*) FROM agents'),
    );
    expect(projectDigest(db, w.refB)).toBe(digestB);
    expect(db.sqlite.pragma('foreign_key_check')).toEqual([]);
    expect(db.sqlite.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(listProjects(db).items.map((p) => p.projectId)).toEqual([w.projectB]);

    // the text is gone from the bytes of the file and of the WAL
    expect(markerInFiles(db)).toBe(false);
    expect(db.sqlite.pragma('secure_delete', { simple: true })).toBe(2); // back to FAST (the ingestion's setting)
    expect(code(() => deleteProject(db, w.projectA))).toBe('PROJECT_NOT_FOUND');
  });

  it('control: a plain DELETE (no secure_delete) leaves the text in the file, which is why deleteProject exists', () => {
    const w = world();
    w.db.sqlite.prepare('DELETE FROM projects WHERE id = ?').run(w.refA);
    truncateWal(w.db);
    expect(
      count(
        w.db,
        'SELECT count(*) FROM events WHERE session_ref IN (SELECT id FROM sessions WHERE project_ref = ?)',
        w.refA,
      ),
    ).toBe(0);
    expect(fileContains(w.db.path, MARKER)).toBe(true);
  });

  it("vacuum: 'full' rewrites the file (smaller, no trace); vacuum: 'none' keeps the size but zeroes the text", () => {
    const full = world();
    const sFull = deleteProject(full.db, full.projectA, { vacuum: 'full' });
    expect(sFull).toMatchObject({ vacuum: 'full', walTruncated: true });
    expect(sFull.fileBytesAfter).toBeLessThan(sFull.fileBytesBefore);
    expect(markerInFiles(full.db)).toBe(false);
    expect(full.db.sqlite.pragma('temp_store', { simple: true })).toBe(2); // MEMORY restored
    expect(full.db.sqlite.pragma('integrity_check', { simple: true })).toBe('ok');

    const none = world();
    const sNone = deleteProject(none.db, none.projectA, { vacuum: 'none' });
    expect(sNone.vacuum).toBe('none');
    expect(sNone.fileBytesAfter).toBeGreaterThan(sFull.fileBytesAfter); // free pages stay inside the file
    expect(markerInFiles(none.db)).toBe(false);
    expect(count(none.db, 'PRAGMA freelist_count')).toBeGreaterThan(0);
  });

  it('is resumable: if the progress callback throws half way, the project is still there and a second call finishes', () => {
    const w = world();
    let calls = 0;
    expect(() =>
      deleteProject(w.db, w.projectA, {
        batchSize: 300,
        onProgress: () => {
          calls += 1;
          if (calls === 3) throw new Error('interrompido');
        },
      }),
    ).toThrow('interrompido');
    expect(w.db.sqlite.pragma('secure_delete', { simple: true })).toBe(2); // restored even on error
    const left = count(
      w.db,
      'SELECT count(*) FROM events WHERE session_ref IN (SELECT id FROM sessions WHERE project_ref = ?)',
      w.refA,
    );
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(1548);
    const stats = deleteProject(w.db, w.projectA);
    expect(stats.sessionsDeleted).toBe(2);
    expect(count(w.db, 'SELECT count(*) FROM projects')).toBe(1);
    expect(markerInFiles(w.db)).toBe(false);
  });

  it('clears the ingestion caches of the handle: the same sessions can be ingested again and get a new project', () => {
    const w = world();
    const opts = { newId: counterIds(), now: () => 1_800_000_000_000 };
    // warm the caches of this handle with project A and its session 90
    ingestBatch(w.db, [makeEvent({ session: 90, project_dir: DIR_A, atMs: 500 })], opts);
    deleteProject(w.db, w.projectA);
    const r = ingestBatch(w.db, [makeEvent({ session: 90, project_dir: DIR_A, atMs: 900 })], {
      ...opts,
      newId: () => '01900000-0000-7000-8000-0000000000aa',
    });
    expect(r).toMatchObject({ inserted: 1, projects_created: 1, sessions_created: 1 });
    expect(w.db.sqlite.pragma('foreign_key_check')).toEqual([]);
    expect(count(w.db, 'SELECT count(*) FROM projects')).toBe(2);
  });

  it('works on :memory: (no files) and rejects bad calls', () => {
    const db = openDatabase({ path: ':memory:' });
    opened.push(db);
    const opts = { newId: counterIds(), now: () => 1_800_000_000_000 };
    ingestBatch(
      db,
      [makeEvent({ atMs: 0 }), makeEvent({ session: 2, project_dir: DIR_B, atMs: 5 })],
      opts,
    );
    const id = db.sqlite
      .prepare('SELECT project_id FROM projects WHERE dir = ?')
      .pluck()
      .get(PROJECT_DIR) as string;
    const stats = deleteProject(db, id);
    expect(stats).toMatchObject({
      sessionsDeleted: 1,
      eventsDeleted: 1,
      fileBytesBefore: 0,
      fileBytesAfter: 0,
      bytesFreed: 0,
      walTruncated: true,
    });
    expect(count(db, 'SELECT count(*) FROM sessions')).toBe(1);
    expect(code(() => deleteProject(db, id, { batchSize: 0 }))).toBe('INVALID_ARGUMENT');
    db.sqlite.exec('BEGIN');
    expect(code(() => deleteProject(db, id))).toBe('IN_TRANSACTION');
    db.sqlite.exec('ROLLBACK');
    expect(sessionId(2)).toBeTruthy();
  });

  it('refuses a read-only handle', () => {
    const w = world();
    const ro = openDatabase({ path: w.t.path, readonly: true });
    opened.push(ro);
    expect(code(() => deleteProject(ro, w.projectA))).toBe('READ_ONLY');
  });
});
