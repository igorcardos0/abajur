import { readFileSync } from 'node:fs';
import { dedupKey, type NormalizedEvent } from '@escritorio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type EscritorioDb } from '../client.ts';
import { cloneSession, readFixtureEvents } from '../test-support.ts';
import { IngestError } from './index.ts';
import {
  ingestTrusted as ingestBatch,
  BASE_TS,
  PROJECT_DIR,
  countRows,
  counterIds,
  digestDb,
  eventId,
  makeEvent,
  must,
  sessionId,
  shuffled,
  tempDb,
  type TempDb,
} from './test-utils.ts';

// Fixture-sized tests; the machine is shared with other builds, so leave room beyond vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const opened: EscritorioDb[] = [];
const temps: TempDb[] = [];

function memDb(): EscritorioDb {
  const db = openDatabase({ path: ':memory:' });
  opened.push(db);
  return db;
}

function fileDb(): { t: TempDb; db: EscritorioDb } {
  const t = tempDb();
  temps.push(t);
  const db = t.open();
  opened.push(db);
  return { t, db };
}

afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  for (const t of temps.splice(0)) t.cleanup();
});

const NOW = 1_800_000_000_000;
/** Fresh deterministic options: two databases built with equal sequences get equal `project_id`s. */
function freshOpts(): { newId: () => string; now: () => number } {
  return { newId: counterIds(), now: () => NOW };
}
const OPTS = freshOpts();

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the type parameter is the result type of this test helper
function one<T>(db: EscritorioDb, sql: string, ...params: unknown[]): T {
  return db.sqlite.prepare(sql).get(...params) as T;
}

describe('ingestBatch: what a batch creates', () => {
  it('creates project, session, agents, events and payloads, and counts everything', () => {
    const db = memDb();
    const events = [
      makeEvent({ kind: 'session_start', atMs: 0 }),
      makeEvent({ kind: 'prompt', atMs: 10, payload: { prompt: 'faça uma landing' } }),
      makeEvent({ kind: 'tool_start', atMs: 20, agent_id: 'a1', agent_type: 'lead-frontend' }),
    ];
    const result = ingestBatch(db, events, OPTS);
    expect(result).toMatchObject({
      received: 3,
      inserted: 3,
      duplicate_event_id: 0,
      duplicate_dedup_key: 0,
      sessions_touched: 1,
      projects_created: 1,
      sessions_created: 1,
      agents_created: 2,
      snapshots_invalidated: 0,
    });
    expect(result.session_ids_touched).toEqual([sessionId(1)]);
    expect(result.inserted_event_ids).toEqual(events.map((e) => e.event_id));
    expect(countRows(db, 'projects')).toBe(1);
    expect(countRows(db, 'events')).toBe(3);
    expect(countRows(db, 'event_payloads')).toBe(3);
    const session = one<Record<string, unknown>>(db, 'SELECT * FROM sessions');
    expect(session).toMatchObject({
      session_id: sessionId(1),
      origin: 'external',
      status: 'active',
      event_count: 3,
      started_ms: BASE_TS,
      last_event_ms: BASE_TS + 20,
      first_prompt: 'faça uma landing',
      agg_state: 'dirty',
      created_ms: 1_800_000_000_000,
    });
    const project = one<Record<string, unknown>>(db, 'SELECT * FROM projects');
    expect(project).toMatchObject({
      dir: PROJECT_DIR,
      dir_key: 'c:/users/usuario/projetos/demo',
      name: 'demo',
      last_event_ms: BASE_TS + 20,
    });
    const agents = db.sqlite
      .prepare('SELECT agent_id, agent_type, first_ms, last_ms FROM agents ORDER BY agent_id')
      .all();
    expect(agents).toEqual([
      { agent_id: '', agent_type: null, first_ms: BASE_TS, last_ms: BASE_TS + 10 },
      {
        agent_id: 'a1',
        agent_type: 'lead-frontend',
        first_ms: BASE_TS + 20,
        last_ms: BASE_TS + 20,
      },
    ]);
  });

  it('stores user_actions rows and groups the two spellings of one folder in one project', () => {
    const db = memDb();
    const result = ingestBatch(
      db,
      [
        makeEvent({
          kind: 'user_action',
          action: 'pause',
          outcome: 'applied',
          content_sha256: 'a'.repeat(64),
        }),
        makeEvent({
          session: 2,
          project_dir: PROJECT_DIR.toUpperCase().replaceAll('\\', '/') + '/',
        }),
        makeEvent({ session: 3, project_dir: null }),
      ],
      OPTS,
    );
    expect(result.projects_created).toBe(2);
    expect(countRows(db, 'user_actions')).toBe(1);
    expect(
      one<Record<string, unknown>>(
        db,
        'SELECT action, outcome, confirmation, content_sha256 FROM user_actions',
      ),
    ).toEqual({
      action: 'pause',
      outcome: 'applied',
      confirmation: 'none',
      content_sha256: 'a'.repeat(64),
    });
    const names = db.sqlite.prepare('SELECT name FROM projects ORDER BY id').pluck().all();
    expect(names).toEqual(['demo', '(sem projeto)']);
  });

  it('puts its connection in secure_delete = FAST (no extra I/O) and leaves a read-only handle alone', () => {
    const { t, db } = fileDb();
    expect(db.sqlite.pragma('secure_delete', { simple: true })).toBe(0);
    ingestBatch(db, [makeEvent({ atMs: 0 })], OPTS);
    expect(db.sqlite.pragma('secure_delete', { simple: true })).toBe(2);
    const ro = openDatabase({ path: t.path, readonly: true });
    opened.push(ro);
    expect(() => ingestBatch(ro, [makeEvent({ atMs: 1 })], OPTS)).toThrow();
    expect(ro.sqlite.pragma('secure_delete', { simple: true })).toBe(0);
  });

  it('an empty batch writes nothing and opens no transaction', () => {
    const db = memDb();
    expect(ingestBatch(db, [], OPTS).received).toBe(0);
    expect(db.sqlite.inTransaction).toBe(false);
    expect(countRows(db, 'sessions')).toBe(0);
  });
});

describe('ingestBatch: idempotency', () => {
  const fixture = readFixtureEvents('landing-pequena');

  it('the same batch 2x and 5x gives exactly the same database (digest of every table)', () => {
    const db = memDb();
    const opts = freshOpts();
    const first = ingestBatch(db, fixture, opts);
    expect(first.inserted + first.duplicate_dedup_key + first.duplicate_event_id).toBe(
      fixture.length,
    );
    const digest = digestDb(db);
    for (let i = 0; i < 4; i += 1) {
      const again = ingestBatch(db, fixture, opts);
      expect(again.inserted).toBe(0);
      expect(again.duplicate_event_id + again.duplicate_dedup_key).toBe(fixture.length);
      expect(again.sessions_touched).toBe(0);
      expect(again.projects_created).toBe(0);
      expect(digestDb(db)).toBe(digest);
    }
  });

  it('overlapping batches of different sizes converge to the same database as one big batch', () => {
    const one_shot = memDb();
    ingestBatch(one_shot, fixture, freshOpts());
    const pieces = memDb();
    const piecesOpts = freshOpts();
    // [0,400) [300,700) [600,1000) [900,end): every event is offered at least once, some three times.
    for (const [from, to] of [
      [0, 400],
      [300, 700],
      [600, 1000],
      [900, fixture.length],
      [0, 100],
    ] as const) {
      ingestBatch(pieces, fixture.slice(from, to), piecesOpts);
    }
    expect(digestDb(pieces)).toBe(digestDb(one_shot));
  });

  it('counts the colliding identity: event_id for a resent event, dedup_key for another source', () => {
    const db = memDb();
    const hook = makeEvent({
      kind: 'tool_start',
      hook_event_name: 'PreToolUse',
      tool_use_id: 'toolu_01',
      tool: 'Read',
    });
    const sdk = makeEvent({
      kind: 'tool_start',
      source: 'sdk',
      tool_use_id: 'toolu_01',
      tool: 'Read',
      payload: { from: 'sdk' },
    });
    expect(dedupKey(hook)).toBe(dedupKey(sdk));
    const r = ingestBatch(db, [hook, sdk, hook], OPTS);
    expect(r).toMatchObject({ inserted: 1, duplicate_dedup_key: 1, duplicate_event_id: 1 });
    // The first to arrive wins: the stored event is the hook one, the session is not "hosted" because of the sdk copy.
    expect(one<{ source: string }>(db, 'SELECT source FROM events').source).toBe('hook');
    expect(one<{ origin: string }>(db, 'SELECT origin FROM sessions').origin).toBe('external');
  });

  it('an agent opened by a duplicate takes its times and type from the events that were really stored', () => {
    const db = memDb();
    const orig = makeEvent({ kind: 'tool_start', tool_use_id: 'toolu_77', hook_event_name: 'PreToolUse', atMs: 50 });
    ingestBatch(db, [orig], OPTS);
    const twin = makeEvent({ kind: 'tool_start', source: 'sdk', tool_use_id: 'toolu_77', agent_id: 'ag9', agent_type: 'duplicata', atMs: 5 });
    const real = makeEvent({ agent_id: 'ag9', agent_type: 'real', atMs: 100 });
    const r = ingestBatch(db, [twin, real], OPTS);
    expect(r).toMatchObject({ inserted: 1, duplicate_dedup_key: 1, agents_created: 1 });
    expect(one(db, "SELECT agent_type, first_ms, last_ms FROM agents WHERE agent_id = 'ag9'")).toEqual({
      agent_type: 'real',
      first_ms: BASE_TS + 100,
      last_ms: BASE_TS + 100,
    });
  });

  it('a duplicate creates no agent, no session and no project', () => {
    const db = memDb();
    const orig = makeEvent({
      kind: 'tool_start',
      tool_use_id: 'toolu_09',
      hook_event_name: 'PreToolUse',
    });
    ingestBatch(db, [orig], OPTS);
    const before = digestDb(db);
    // Same dedup identity but claims another agent: dropped before it can create anything.
    const twin = makeEvent({
      kind: 'tool_start',
      source: 'sdk',
      tool_use_id: 'toolu_09',
      agent_id: 'zz9',
      agent_type: 'x',
    });
    const r = ingestBatch(db, [twin], OPTS);
    expect(r).toMatchObject({
      inserted: 0,
      duplicate_dedup_key: 1,
      agents_created: 0,
      sessions_touched: 0,
    });
    expect(digestDb(db)).toBe(before);
    // An event that is a duplicate of one stored under another session id leaves no empty session behind.
    const stray = makeEvent({
      n: 1,
      session: 7,
      kind: 'tool_start',
      tool_use_id: 'toolu_09',
      hook_event_name: 'PreToolUse',
    });
    const clash = { ...stray, event_id: orig.event_id };
    const r2 = ingestBatch(db, [clash], OPTS);
    expect(r2).toMatchObject({
      inserted: 0,
      duplicate_event_id: 1,
      sessions_created: 0,
      projects_created: 0,
    });
    expect(digestDb(db)).toBe(before);
  });
});

describe('ingestBatch: deduplication across sources (REC-07)', () => {
  it('PreToolUse (hook) and tool_start (sdk/transcript) of the same tool_use_id leave one event', () => {
    const db = memDb();
    ingestBatch(
      db,
      [
        makeEvent({ kind: 'tool_start', hook_event_name: 'PreToolUse', tool_use_id: 'toolu_A' }),
        makeEvent({ kind: 'tool_end', hook_event_name: 'PostToolUse', tool_use_id: 'toolu_A' }),
        makeEvent({ kind: 'tool_start', source: 'transcript', tool_use_id: 'toolu_A' }),
        makeEvent({ kind: 'tool_end', source: 'sdk', tool_use_id: 'toolu_A' }),
        makeEvent({ kind: 'tool_error', source: 'sdk', tool_use_id: 'toolu_A' }),
      ],
      OPTS,
    );
    const kinds = db.sqlite.prepare('SELECT kind FROM events ORDER BY seq').pluck().all();
    // tool_error maps to PostToolUseFailure: a different phase, so it is a distinct event.
    expect(kinds).toEqual(['tool_start', 'tool_end', 'tool_error']);
  });

  it('usage repeated per message_id and agent_start from hook + sdk leave one row each', () => {
    const db = memDb();
    const usage = {
      input_tokens: 1,
      output_tokens: 2,
      cache_creation_input_tokens: 3,
      cache_read_input_tokens: 4,
      model: 'm',
    };
    const r = ingestBatch(
      db,
      [
        makeEvent({ kind: 'usage', source: 'transcript', message_id: 'msg_1', usage }),
        makeEvent({ kind: 'usage', source: 'transcript', message_id: 'msg_1', usage }),
        makeEvent({ kind: 'usage', source: 'sdk', message_id: 'msg_1', usage }),
        makeEvent({ kind: 'usage', source: 'transcript', message_id: 'msg_2', usage }),
        makeEvent({ kind: 'agent_start', agent_id: 'ag1', hook_event_name: 'SubagentStart' }),
        makeEvent({ kind: 'agent_start', source: 'sdk', agent_id: 'ag1' }),
        makeEvent({ kind: 'session_start', source: 'sdk', atMs: 0 }),
        makeEvent({ kind: 'session_start', source: 'sdk', atMs: 5000 }),
      ],
      OPTS,
    );
    expect(r).toMatchObject({ inserted: 4, duplicate_dedup_key: 4, duplicate_event_id: 0 });
    expect(countRows(db, 'events')).toBe(4);
    expect(
      db.sqlite.prepare("SELECT count(*) FROM events WHERE kind = 'usage'").pluck().get(),
    ).toBe(2);
  });

  it.each([
    ['landing-pequena', 1182, 54, 1128],
    ['com-erro-e-correcao', 1623, 77, 1546],
    ['produto-medio', 4445, 150, 4295],
  ] as const)(
    'fixture %s: %i events in the file - %i repetitions = %i in the database',
    (name, total, repeats, stored) => {
      const events = readFixtureEvents(name);
      // Independent calculation from the ground truth of the generator (expected.json): the repetitions are the
      // `usage` lines that the transcript repeats for each content block of one message_id.
      const expected = readExpected(name);
      const messages = Object.values(expected.agents).reduce((sum, a) => sum + a.messages, 0);
      expect(expected.events).toBe(total);
      expect(expected.kinds.usage - messages).toBe(repeats);

      const db = memDb();
      const r = ingestBatch(db, events, OPTS);
      expect(r.received).toBe(total);
      expect(r.duplicate_dedup_key).toBe(repeats);
      expect(r.duplicate_event_id).toBe(0);
      expect(r.inserted).toBe(stored);
      expect(countRows(db, 'events')).toBe(stored);
      expect(countRows(db, 'event_payloads')).toBe(stored);
      expect(
        db.sqlite.prepare("SELECT count(*) FROM events WHERE kind = 'usage'").pluck().get(),
      ).toBe(messages);
    },
  );
});

interface ExpectedFixture {
  readonly events: number;
  readonly kinds: { readonly usage: number };
  readonly agents: Record<string, { readonly messages: number }>;
}

function readExpected(name: string): ExpectedFixture {
  const url = new URL(`../../../../tests/fixtures/events/${name}.expected.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')) as ExpectedFixture;
}

describe('ingestBatch: RNF-03 (5 sessions, restart in the middle, resent batch)', () => {
  it('loses nothing and duplicates nothing', () => {
    const base = readFixtureEvents('com-erro-e-correcao'); // 1,623 events, 1,546 once deduplicated
    const sessions = [1, 2, 3, 4, 5].map((copy) => cloneSession(base, copy));
    // Round-robin interleaving, as with 5 simultaneous sessions.
    const stream: NormalizedEvent[] = [];
    for (let i = 0; i < base.length; i += 1) {
      for (const s of sessions) stream.push(must(s[i]));
    }
    expect(stream).toHaveLength(5 * 1623);
    const batches = chunks(stream, 250);

    const { t, db } = fileDb();
    const half = Math.floor(batches.length / 2);
    for (const batch of batches.slice(0, half)) ingestBatch(db, batch, OPTS);
    const lastSent = must(batches[half - 1]);
    // Crash: the process dies, the file is reopened (a new handle, empty caches).
    db.close();
    opened.splice(opened.indexOf(db), 1);
    const reopened = t.open();
    opened.push(reopened);
    // The sender did not get the acknowledgement of the last batch and sends it again, then goes on.
    const resent = ingestBatch(reopened, lastSent, OPTS);
    expect(resent.inserted).toBe(0);
    for (const batch of batches.slice(half)) ingestBatch(reopened, batch, OPTS);
    // ...and a second, late resend of an old batch.
    expect(ingestBatch(reopened, must(batches[1]), OPTS).inserted).toBe(0);

    expect(countRows(reopened, 'sessions')).toBe(5);
    expect(countRows(reopened, 'events')).toBe(5 * 1546);
    const perSession = reopened.sqlite
      .prepare(
        'SELECT event_count, (SELECT count(*) FROM events e WHERE e.session_ref = s.id) AS n FROM sessions s',
      )
      .all() as { event_count: number; n: number }[];
    expect(perSession).toHaveLength(5);
    for (const row of perSession) expect(row).toEqual({ event_count: 1546, n: 1546 });
    // Every event_id of the stream that is not a repetition is present, exactly once.
    const keys = new Set<string>();
    const wanted = new Set<string>();
    for (const e of stream) {
      const k = dedupKey(e);
      if (!keys.has(k)) {
        keys.add(k);
        wanted.add(e.event_id);
      }
    }
    const stored = new Set(
      reopened.sqlite.prepare('SELECT event_id FROM events').pluck().all() as string[],
    );
    expect(stored).toEqual(wanted);
    expect(reopened.sqlite.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(reopened.sqlite.pragma('foreign_key_check')).toEqual([]);
  }, 60_000);
});

describe('ingestBatch: order of arrival', () => {
  /** The events of the fixture without repeated identities, so nothing depends on which copy arrives first. */
  function unique(events: readonly NormalizedEvent[]): NormalizedEvent[] {
    const seen = new Set<string>();
    return events.filter((e) => {
      const k = dedupKey(e);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  function snapshot(db: EscritorioDb) {
    const events = db.sqlite
      .prepare(
        `SELECT e.*, a.agent_id AS agent_key, hex(p.data) AS payload_hex, p.enc AS payload_enc
           FROM events e JOIN agents a ON a.id = e.agent_ref JOIN event_payloads p ON p.seq = e.seq`,
      )
      .all() as Record<string, unknown>[];
    const rows = events
      .map((r) => {
        const { seq: _s, session_ref: _a, agent_ref: _b, redact_ref: _c, ...rest } = r;
        return rest;
      })
      .sort((a, b) => String(a.event_id).localeCompare(String(b.event_id)));
    const readOrder = db.sqlite
      .prepare('SELECT event_id FROM events ORDER BY session_ref, ts_ms, seq')
      .pluck()
      .all();
    const session = db.sqlite
      .prepare(
        'SELECT origin, status, first_prompt, started_ms, last_event_ms, event_count, agg_state FROM sessions',
      )
      .all();
    const agents = db.sqlite
      .prepare('SELECT agent_id, agent_type, first_ms, last_ms FROM agents ORDER BY agent_id')
      .all();
    const project = db.sqlite.prepare('SELECT dir, name, last_event_ms FROM projects').all();
    return { rows, readOrder, session, agents, project };
  }

  it('a shuffled arrival (different batch sizes) stores the same rows and reads in the same order', () => {
    // landing-pequena has no two events with the same millisecond, so the (ts_ms, seq) order is unique.
    const events = unique(readFixtureEvents('landing-pequena'));
    const inOrder = memDb();
    for (const b of chunks(events, 100)) ingestBatch(inOrder, b, OPTS);
    const mixed = memDb();
    for (const b of chunks(shuffled(events, 42), 77)) ingestBatch(mixed, b, OPTS);
    const a = snapshot(inOrder);
    const b = snapshot(mixed);
    expect(b.rows).toEqual(a.rows);
    expect(b.readOrder).toEqual(a.readOrder);
    expect(b.session).toEqual(a.session);
    expect(b.agents).toEqual(a.agents);
    expect(b.project).toEqual(a.project);
  });

  it('is also order-independent when events tie on the millisecond (same rows, same read order of timestamps)', () => {
    const events = unique(readFixtureEvents('produto-medio'));
    const inOrder = memDb();
    for (const b of chunks(events, 500)) ingestBatch(inOrder, b, OPTS);
    const mixed = memDb();
    for (const b of chunks(shuffled(events, 7), 333)) ingestBatch(mixed, b, OPTS);
    const a = snapshot(inOrder);
    const b = snapshot(mixed);
    expect(b.rows).toEqual(a.rows);
    expect(b.session).toEqual(a.session);
    expect(b.agents).toEqual(a.agents);
    const tsOrder = (db: EscritorioDb) =>
      db.sqlite.prepare('SELECT ts_ms FROM events ORDER BY session_ref, ts_ms, seq').pluck().all();
    expect(tsOrder(mixed)).toEqual(tsOrder(inOrder));
  });
});

describe('ingestBatch: effects on the session', () => {
  it('first_prompt: earliest main-thread prompt, 200 characters, never from a subagent or a blank prompt', () => {
    const db = memDb();
    const long = 'ab😀'.repeat(100); // 300 characters, surrogate pairs inside
    ingestBatch(
      db,
      [
        makeEvent({
          kind: 'prompt',
          atMs: 5,
          agent_id: 'sub1',
          payload: { prompt: 'de um subagente' },
        }),
        makeEvent({ kind: 'prompt', atMs: 6, payload: { prompt: '   ' } }),
        makeEvent({ kind: 'prompt', atMs: 7, payload: { prompt: 42 } }),
        makeEvent({ kind: 'prompt', atMs: 20, payload: { prompt: long } }),
        makeEvent({ kind: 'prompt', atMs: 30, payload: { prompt: 'segundo' } }),
      ],
      OPTS,
    );
    const stored = one<{ first_prompt: string }>(
      db,
      'SELECT first_prompt FROM sessions',
    ).first_prompt;
    expect(Array.from(stored)).toHaveLength(200);
    expect(stored).toBe(Array.from(long).slice(0, 200).join(''));
    expect(stored.endsWith('\ud83d')).toBe(false); // no lone surrogate
  });

  it('first_prompt follows the earliest prompt even when an earlier one arrives later', () => {
    const db = memDb();
    ingestBatch(
      db,
      [makeEvent({ kind: 'prompt', atMs: 100, payload: { prompt: 'B segundo' } })],
      OPTS,
    );
    expect(
      one<{ first_prompt: string }>(db, 'SELECT first_prompt FROM sessions').first_prompt,
    ).toBe('B segundo');
    // later in arrival, later in time: does not replace
    ingestBatch(
      db,
      [makeEvent({ kind: 'prompt', atMs: 200, payload: { prompt: 'C terceiro' } })],
      OPTS,
    );
    expect(
      one<{ first_prompt: string }>(db, 'SELECT first_prompt FROM sessions').first_prompt,
    ).toBe('B segundo');
    // later in arrival, EARLIER in time: replaces
    ingestBatch(
      db,
      [makeEvent({ kind: 'prompt', atMs: 50, payload: { prompt: 'A primeiro' } })],
      OPTS,
    );
    expect(
      one<{ first_prompt: string }>(db, 'SELECT first_prompt FROM sessions').first_prompt,
    ).toBe('A primeiro');
  });

  it('status: session_start -> active, session_end -> ended, applied stop_session -> stopped, nothing else', () => {
    const db = memDb();
    const status = () => one<{ status: string }>(db, 'SELECT status FROM sessions').status;
    ingestBatch(db, [makeEvent({ kind: 'session_start', atMs: 0 })], OPTS);
    expect(status()).toBe('active');
    ingestBatch(db, [makeEvent({ kind: 'stop', atMs: 100 })], OPTS);
    expect(status()).toBe('active');
    ingestBatch(db, [makeEvent({ kind: 'session_end', atMs: 200 })], OPTS);
    expect(status()).toBe('ended');
    // A late session_start (older than the session's last event) does not revive it.
    ingestBatch(db, [makeEvent({ kind: 'session_start', atMs: 50 })], OPTS);
    expect(status()).toBe('ended');
    // A newer one does (resume).
    ingestBatch(db, [makeEvent({ kind: 'session_start', atMs: 300 })], OPTS);
    expect(status()).toBe('active');
    ingestBatch(
      db,
      [makeEvent({ kind: 'user_action', action: 'stop_session', outcome: 'rejected', atMs: 400 })],
      OPTS,
    );
    expect(status()).toBe('active');
    ingestBatch(
      db,
      [makeEvent({ kind: 'user_action', action: 'stop_session', outcome: 'applied', atMs: 500 })],
      OPTS,
    );
    expect(status()).toBe('stopped');
  });

  it('status inside one batch does not depend on the order of the events', () => {
    const a = memDb();
    const b = memDb();
    const evs = [
      makeEvent({ kind: 'session_start', atMs: 0 }),
      makeEvent({ kind: 'session_end', atMs: 900 }),
      makeEvent({ kind: 'tool_end', atMs: 500 }),
    ];
    ingestBatch(a, evs, OPTS);
    ingestBatch(b, [...evs].reverse(), OPTS);
    expect(one<{ status: string }>(a, 'SELECT status FROM sessions').status).toBe('ended');
    expect(one<{ status: string }>(b, 'SELECT status FROM sessions').status).toBe('ended');
  });

  it("origin becomes 'hosted' with a source sdk event or a create_session action, and never goes back", () => {
    const db = memDb();
    const origin = () => one<{ origin: string }>(db, 'SELECT origin FROM sessions').origin;
    ingestBatch(db, [makeEvent({ atMs: 0 })], OPTS);
    expect(origin()).toBe('external');
    ingestBatch(db, [makeEvent({ source: 'sdk', atMs: 10 })], OPTS);
    expect(origin()).toBe('hosted');
    ingestBatch(db, [makeEvent({ source: 'transcript', atMs: 20 })], OPTS);
    expect(origin()).toBe('hosted');
    const other = memDb();
    ingestBatch(
      other,
      [makeEvent({ kind: 'user_action', action: 'create_session', outcome: 'applied' })],
      OPTS,
    );
    expect(one<{ origin: string }>(other, 'SELECT origin FROM sessions').origin).toBe('hosted');
  });

  it('agent_type is filled when it shows up later, and first_ms/last_ms are min/max over events that arrive in any order', () => {
    const db = memDb();
    ingestBatch(db, [makeEvent({ agent_id: 'ag1', atMs: 500 })], OPTS);
    ingestBatch(db, [makeEvent({ agent_id: 'ag1', agent_type: 'qa-e2e', atMs: 100 })], OPTS);
    ingestBatch(db, [makeEvent({ agent_id: 'ag1', agent_type: 'outro', atMs: 900 })], OPTS);
    expect(
      one(db, "SELECT agent_type, first_ms, last_ms FROM agents WHERE agent_id = 'ag1'"),
    ).toEqual({
      agent_type: 'qa-e2e',
      first_ms: BASE_TS + 100,
      last_ms: BASE_TS + 900,
    });
    const s = one<{ started_ms: number; last_event_ms: number; event_count: number }>(
      db,
      'SELECT started_ms, last_event_ms, event_count FROM sessions',
    );
    expect(s).toEqual({ started_ms: BASE_TS + 100, last_event_ms: BASE_TS + 900, event_count: 3 });
    expect(
      one<{ last_event_ms: number }>(db, 'SELECT last_event_ms FROM projects').last_event_ms,
    ).toBe(BASE_TS + 900);
  });

  it('marks the session dirty again after the refresh left it fresh', () => {
    const db = memDb();
    ingestBatch(db, [makeEvent({ atMs: 0 })], OPTS);
    db.sqlite.exec("UPDATE sessions SET agg_state = 'fresh'");
    ingestBatch(db, [makeEvent({ atMs: 10 })], OPTS);
    expect(one<{ agg_state: string }>(db, 'SELECT agg_state FROM sessions').agg_state).toBe(
      'dirty',
    );
    // A batch that only repeats events changes nothing, so a fresh session stays fresh.
    db.sqlite.exec("UPDATE sessions SET agg_state = 'fresh'");
    const again = makeEvent({ n: 5, atMs: 20 });
    ingestBatch(db, [again], OPTS);
    db.sqlite.exec("UPDATE sessions SET agg_state = 'fresh'");
    ingestBatch(db, [again], OPTS);
    expect(one<{ agg_state: string }>(db, 'SELECT agg_state FROM sessions').agg_state).toBe(
      'fresh',
    );
  });
});

describe('ingestBatch: snapshot invalidation', () => {
  function putSnapshot(
    db: EscritorioDb,
    sessionRef: number,
    anchorSeq: number,
    anchorTs: number,
  ): void {
    db.sqlite
      .prepare(
        `INSERT INTO replay_snapshots (session_ref, anchor_seq, anchor_ts_ms, event_id, state_version, enc, state, created_ms)
         VALUES (?, ?, ?, ?, 1, 0, x'7b7d', 0)`,
      )
      .run(sessionRef, anchorSeq, anchorTs, eventId(anchorSeq));
  }

  it('deletes only the snapshots whose anchor is after the late event; in-order and same-ms events delete nothing', () => {
    const db = memDb();
    ingestBatch(
      db,
      [0, 1, 2, 3, 4, 5].map((i) => makeEvent({ atMs: i * 100, n: i + 1 })),
      OPTS,
    );
    const ref = one<{ id: number }>(db, 'SELECT id FROM sessions').id;
    putSnapshot(db, ref, 2, BASE_TS + 100);
    putSnapshot(db, ref, 4, BASE_TS + 300);
    putSnapshot(db, ref, 6, BASE_TS + 500);
    const remaining = () =>
      db.sqlite
        .prepare('SELECT anchor_seq FROM replay_snapshots ORDER BY anchor_seq')
        .pluck()
        .all();

    expect(ingestBatch(db, [makeEvent({ atMs: 600 })], OPTS).snapshots_invalidated).toBe(0); // in order
    expect(remaining()).toEqual([2, 4, 6]);
    expect(ingestBatch(db, [makeEvent({ atMs: 500 })], OPTS).snapshots_invalidated).toBe(0); // same ms as the last anchor: sorts after it
    expect(remaining()).toEqual([2, 4, 6]);
    expect(ingestBatch(db, [makeEvent({ atMs: 250 })], OPTS).snapshots_invalidated).toBe(2); // before anchors 4 and 6
    expect(remaining()).toEqual([2]);
    expect(ingestBatch(db, [makeEvent({ atMs: 50 })], OPTS).snapshots_invalidated).toBe(1);
    expect(remaining()).toEqual([]);
  });

  it('a late DUPLICATE does not invalidate anything', () => {
    const db = memDb();
    const early = makeEvent({ atMs: 0, n: 1 });
    ingestBatch(db, [early, makeEvent({ atMs: 100, n: 2 })], OPTS);
    putSnapshot(db, one<{ id: number }>(db, 'SELECT id FROM sessions').id, 2, BASE_TS + 100);
    expect(ingestBatch(db, [early], OPTS).snapshots_invalidated).toBe(0);
    expect(countRows(db, 'replay_snapshots')).toBe(1);
  });
});

describe('ingestBatch: validation, rollback and errors', () => {
  it('validate: true rejects the batch with the index and the field paths, and writes nothing', () => {
    const db = memDb();
    const bad = {
      ...makeEvent({ atMs: 30 }),
      schema_version: 2,
      secret_field: 'SEGREDO-XYZ',
    } as unknown as NormalizedEvent;
    let error: unknown;
    try {
      ingestBatch(db, [makeEvent({ atMs: 0 }), makeEvent({ atMs: 10 }), bad], {
        ...OPTS,
        validate: true,
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(IngestError);
    const err = error as IngestError;
    expect(err.code).toBe('INVALID_EVENT');
    expect(err.index).toBe(2);
    expect(err.fields).toEqual(expect.arrayContaining(['schema_version', 'secret_field']));
    expect(err.message).not.toContain('SEGREDO-XYZ');
    expect(countRows(db, 'events')).toBe(0);
    expect(countRows(db, 'sessions')).toBe(0);
    // Without validate the schema is not checked (the caller validated already); fast path.
    expect(() => ingestBatch(db, [makeEvent({ atMs: 0 })], OPTS)).not.toThrow();
  });

  it('a poison event (CHECK violated) rolls the whole batch back, names the event and the constraint, and leaves no transaction open', () => {
    const db = memDb();
    ingestBatch(db, [makeEvent({ atMs: 0, session: 9 })], OPTS);
    const before = digestDb(db);
    const batch = [
      makeEvent({ atMs: 10, session: 2 }),
      makeEvent({ atMs: 20, session: 2, agent_id: 'novo' }),
      makeEvent({ atMs: 30, session: 3, target: 'x'.repeat(1500) }), // ck_events_target (<= 1000)
      makeEvent({ atMs: 40, session: 3 }),
    ];
    let error: unknown;
    try {
      ingestBatch(db, batch, OPTS);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(IngestError);
    const err = error as IngestError;
    expect(err).toMatchObject({ code: 'REJECTED_EVENT', index: 2, constraint: 'ck_events_target' });
    expect(err.message).not.toContain('xxxx');
    expect(db.sqlite.inTransaction).toBe(false);
    expect(digestDb(db)).toBe(before);
    // The next batch works, and caches of the rolled-back sessions/agents did not leak into it.
    const ok = ingestBatch(db, [must(batch[0]), must(batch[1]), must(batch[3])], OPTS);
    expect(ok.inserted).toBe(3);
    expect(db.sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('rejects unrepresentable events (invalid ts) as REJECTED_EVENT with the index', () => {
    const db = memDb();
    const bad: NormalizedEvent = { ...makeEvent({ atMs: 0 }), ts: 'not-a-date' };
    expect(() => ingestBatch(db, [makeEvent({ atMs: 0 }), bad], OPTS)).toThrow(
      expect.objectContaining({ code: 'REJECTED_EVENT', index: 1 }) as Error,
    );
    expect(countRows(db, 'events')).toBe(0);
  });

  it('SQLITE_BUSY after busy_timeout is a typed BUSY error, nothing is written and the next try works', () => {
    const { t, db } = fileDb();
    ingestBatch(db, [makeEvent({ atMs: 0 })], OPTS);
    db.sqlite.pragma('busy_timeout = 50');
    const other = t.open();
    opened.push(other);
    other.sqlite.exec('BEGIN IMMEDIATE'); // another writer holds the lock
    let error: unknown;
    try {
      ingestBatch(db, [makeEvent({ atMs: 10 })], OPTS);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(IngestError);
    expect(error).toMatchObject({ code: 'BUSY', sqliteCode: 'SQLITE_BUSY' });
    expect(db.sqlite.inTransaction).toBe(false);
    other.sqlite.exec('ROLLBACK');
    expect(ingestBatch(db, [makeEvent({ atMs: 10 })], OPTS).inserted).toBe(1);
  });

  it('refuses to run inside an open transaction and through a read-only handle', () => {
    const { t, db } = fileDb();
    ingestBatch(db, [makeEvent({ atMs: 0 })], OPTS);
    db.sqlite.exec('BEGIN');
    expect(() => ingestBatch(db, [makeEvent({ atMs: 10 })], OPTS)).toThrow(
      expect.objectContaining({ code: 'NESTED_TRANSACTION' }) as Error,
    );
    db.sqlite.exec('ROLLBACK');
    db.close();
    opened.splice(opened.indexOf(db), 1);
    const ro = openDatabase({ path: t.path, readonly: true });
    opened.push(ro);
    expect(() => ingestBatch(ro, [makeEvent({ atMs: 10 })], OPTS)).toThrow(
      expect.objectContaining({ code: 'READ_ONLY' }) as Error,
    );
  });

  it('WAL: a reader on another connection reads the committed data while a writer holds an open write transaction', () => {
    const { t, db } = fileDb();
    ingestBatch(db, [makeEvent({ atMs: 0 })], OPTS);
    const reader = openDatabase({ path: t.path, readonly: true });
    opened.push(reader);
    db.sqlite.exec('BEGIN IMMEDIATE');
    db.sqlite.prepare("UPDATE sessions SET title = 'em andamento'").run();
    const started = Date.now();
    expect(countRows(reader, 'events')).toBe(1);
    expect(one<{ title: string | null }>(reader, 'SELECT title FROM sessions').title).toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
    db.sqlite.exec('ROLLBACK');
  });
});

describe('ingestBatch: caches', () => {
  it('rows deleted by ANOTHER connection are noticed (data_version): the next batch recreates them, no FK error', () => {
    const { t, db } = fileDb();
    const e1 = makeEvent({ atMs: 0, agent_id: 'ag1' });
    ingestBatch(db, [e1], OPTS);
    const other = t.open();
    opened.push(other);
    other.sqlite.exec('DELETE FROM projects'); // cascades everything
    expect(countRows(other, 'events')).toBe(0);
    const r = ingestBatch(db, [makeEvent({ atMs: 10, agent_id: 'ag1' })], OPTS);
    expect(r).toMatchObject({
      inserted: 1,
      projects_created: 1,
      sessions_created: 1,
      agents_created: 1,
    });
    expect(countRows(db, 'events')).toBe(1);
    expect(db.sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('keeps working across many batches with the same handle (cache hits) and equals a cache-less run', () => {
    const events = readFixtureEvents('landing-pequena');
    const cached = memDb();
    const cachedOpts = freshOpts();
    for (const b of chunks(events, 50)) ingestBatch(cached, b, cachedOpts);
    const whole = memDb();
    ingestBatch(whole, events, freshOpts());
    // Same rows; `created_ms`/ids are fixed by OPTS so even the digest is the same except seq grouping: it is equal.
    expect(digestDb(cached)).toBe(digestDb(whole));
  });
});
