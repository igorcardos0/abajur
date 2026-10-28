import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, type EscritorioDb } from '../client.ts';
import { FIXTURE_NAMES, readFixtureEvents } from '../test-support.ts';
import { verifyAggregates } from '../quality/verify.ts';
import { getSessionMetrics } from './queries.ts';
import {
  METRICS_VERSION,
  MetricsError,
  markSessionsDirty,
  refreshDirtyAggregates,
  refreshSessionAggregates,
  staleSessionRefs,
} from './refresh.ts';
import { cloneDb, loadEvents, loadFixture, memoryDb, projectIdOf } from './testing/load-events.ts';

let template: EscritorioDb;
let ids: string[];

beforeAll(() => {
  template = memoryDb();
  ids = FIXTURE_NAMES.flatMap((n) => [...loadFixture(template, n).sessionIds]);
});
afterAll(() => {
  template.close();
});

const aggState = (db: EscritorioDb): string[] =>
  db.sqlite.prepare('SELECT agg_state FROM sessions ORDER BY id').pluck().all() as string[];

describe('refreshSessionAggregates', () => {
  it('writes every aggregate table of the session, marks it fresh and records version and through_seq', () => {
    const db = cloneDb(template);
    const id = ids[2] ?? '';
    const result = refreshSessionAggregates(db, id, { asOfMs: 42 });
    const ref = db.sqlite
      .prepare('SELECT id FROM sessions WHERE session_id = ?')
      .pluck()
      .get(id) as number;
    const maxSeq = db.sqlite
      .prepare('SELECT max(seq) FROM events WHERE session_ref = ?')
      .pluck()
      .get(ref);
    expect(result).toEqual({
      session_id: id,
      events: 4295,
      agents: 27,
      tasks: 26,
      waves: 4,
      payload_errors: 0,
      through_seq: maxSeq,
    });
    const agg = db.sqlite
      .prepare(
        'SELECT metrics_version, computed_ms, through_seq FROM session_aggregates WHERE session_ref = ?',
      )
      .get(ref);
    expect(agg).toEqual({ metrics_version: METRICS_VERSION, computed_ms: 42, through_seq: maxSeq });
    expect(METRICS_VERSION).toBe(2);
    expect(aggState(db)).toEqual(['dirty', 'dirty', 'fresh']);
    const count = (table: string): number =>
      db.sqlite.prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number;
    expect([count('agent_metrics'), count('tasks'), count('waves')]).toEqual([28, 26, 4]);
    expect(count('agent_tool_stats')).toBeGreaterThan(0);
    expect(count('agent_model_tokens')).toBeGreaterThan(0);
    expect(count('agent_files')).toBeGreaterThan(0);
    // a second refresh replaces (never accumulates)
    refreshSessionAggregates(db, id, { asOfMs: 43 });
    expect([count('agent_metrics'), count('tasks'), count('waves')]).toEqual([28, 26, 4]);
    expect(verifyAggregates(db, id).equal).toBe(true);
    db.close();
  });

  it('reads the payload only of Agent/Task calls and of the prompts of the main thread', () => {
    const db = cloneDb(template);
    const sqlite = db.sqlite as unknown as { prepare: (s: string) => Database.Statement };
    const original = sqlite.prepare.bind(sqlite);
    let payloadReads = 0;
    sqlite.prepare = (source: string) => {
      const stmt = original(source);
      if (!source.includes('FROM event_payloads')) return stmt;
      const get = stmt.get.bind(stmt);
      return Object.assign(stmt, {
        get: (...args: unknown[]) => {
          payloadReads += 1;
          return get(...args);
        },
      });
    };
    refreshSessionAggregates(db, ids[2] ?? '');
    sqlite.prepare = original;
    const events = readFixtureEvents('produto-medio');
    const delegations = events.filter(
      (e) =>
        (e.kind === 'tool_start' || e.kind === 'tool_end') &&
        (e.tool === 'Agent' || e.tool === 'Task'),
    ).length;
    const mainPrompts = events.filter(
      (e) => e.kind === 'prompt' && e.agent_id === undefined,
    ).length;
    // the first prompt already starts with /techlead: the loop stops there
    expect(payloadReads).toBe(delegations + 1);
    expect(payloadReads).toBeLessThan(events.length / 40);
    expect(mainPrompts).toBe(3);
    db.close();
  });

  it('unknown session -> SESSION_NOT_FOUND; read-only handle -> READ_ONLY', () => {
    const db = cloneDb(template);
    expect(() => refreshSessionAggregates(db, 'nope-nope-nope')).toThrow(MetricsError);
    db.close();
    const dir = mkdtempSync(join(tmpdir(), 'escritorio-metrics-'));
    try {
      const path = join(dir, 'm.db');
      const rw = openDatabase({ path });
      loadEvents(rw, readFixtureEvents('landing-pequena'));
      rw.close();
      const ro = openDatabase({ path, readonly: true });
      const id = ids[0] ?? '';
      expect(() => refreshSessionAggregates(ro, id)).toThrow(/read-only/);
      // readers never refresh on a read-only handle: nothing materialized -> NOT_COMPUTED
      expect(() => getSessionMetrics(ro, id)).toThrow(/no materialized metrics/);
      ro.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('refreshDirtyAggregates and markSessionsDirty', () => {
  it('refreshes only what needs it, honours limit, projectId and sessionIds', () => {
    const db = cloneDb(template);
    expect(refreshDirtyAggregates(db, { limit: 1 }).remaining).toBe(2);
    expect(aggState(db)).toEqual(['fresh', 'dirty', 'dirty']);
    const byProject = refreshDirtyAggregates(db, { projectId: projectIdOf(db, ids[2] ?? '') });
    expect(byProject.refreshed.map((r) => r.session_id)).toEqual([ids[2]]);
    expect(refreshDirtyAggregates(db, { sessionIds: [ids[0] ?? ''] }).refreshed).toEqual([]);
    expect(refreshDirtyAggregates(db).refreshed.map((r) => r.session_id)).toEqual([ids[1]]);
    expect(refreshDirtyAggregates(db).refreshed).toEqual([]);
    expect(staleSessionRefs(db)).toEqual([]);
    // an old metrics_version is stale even when the session is fresh
    db.sqlite
      .prepare('UPDATE session_aggregates SET metrics_version = 99 WHERE session_ref = 1')
      .run();
    expect(staleSessionRefs(db)).toEqual([1]);
    expect(refreshDirtyAggregates(db).refreshed.map((r) => r.session_id)).toEqual([ids[0]]);
    expect(() =>
      refreshDirtyAggregates(db, { projectId: '00000000-0000-7000-8000-000000000000' }),
    ).toThrow(/unknown project/);
    db.close();
  });

  it('markSessionsDirty by ids, by project and all; returns how many changed', () => {
    const db = cloneDb(template);
    refreshDirtyAggregates(db);
    expect(markSessionsDirty(db, { sessionIds: [ids[0] ?? '', 'unknown-0000-0000'] })).toBe(1);
    expect(markSessionsDirty(db, { sessionIds: [ids[0] ?? ''] })).toBe(0);
    expect(markSessionsDirty(db, { projectId: projectIdOf(db, ids[1] ?? '') })).toBe(1);
    expect(markSessionsDirty(db, { all: true })).toBe(1);
    expect(aggState(db)).toEqual(['dirty', 'dirty', 'dirty']);
    db.close();
  });

  it('a session whose events were all deleted loses its aggregates and is fresh', () => {
    const db = cloneDb(template);
    refreshDirtyAggregates(db);
    db.sqlite.prepare('DELETE FROM events WHERE session_ref = 1').run();
    db.sqlite.prepare('UPDATE sessions SET event_count = 0 WHERE id = 1').run();
    markSessionsDirty(db, { all: true });
    const result = refreshSessionAggregates(db, ids[0] ?? '');
    expect(result.events).toBe(0);
    expect(
      db.sqlite
        .prepare('SELECT count(*) FROM session_aggregates WHERE session_ref = 1')
        .pluck()
        .get(),
    ).toBe(0);
    expect(
      db.sqlite.prepare('SELECT count(*) FROM agent_metrics WHERE session_ref = 1').pluck().get(),
    ).toBe(0);
    db.close();
  });
});
