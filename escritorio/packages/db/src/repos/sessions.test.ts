import { ProjectSummarySchema, SessionSummarySchema, dedupKey } from '@escritorio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type EscritorioDb } from '../client.ts';
import {
  ingestTrusted as ingestBatch,
  BASE_TS,
  counterIds,
  makeEvent,
  maskedText,
  must,
  sessionId,
} from '../ingest/test-utils.ts';
import { cloneSession, readFixtureEvents } from '../test-support.ts';
import { RepoError } from './errors.ts';
import { getProject, listProjects } from './projects.ts';
import {
  getSession,
  listAgents,
  listSessions,
  registerSession,
  setSessionLiveState,
  displayTitle,
} from './sessions.ts';

// Fixture-sized tests; the machine is shared with other builds, so leave room beyond vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const opened: EscritorioDb[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

function memDb(): EscritorioDb {
  const db = openDatabase({ path: ':memory:' });
  opened.push(db);
  return db;
}

const OPTS = () => ({ newId: counterIds(), now: () => 1_800_000_000_000 });

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof RepoError) return error.code;
    throw error;
  }
  return 'NO_ERROR';
}

describe('listProjects / getProject', () => {
  it('summarizes counts and activity in the IPC shape, most recent first, paged by keyset', () => {
    const db = memDb();
    const opts = OPTS();
    // 5 projects, session i belongs to project i; staggered activity; one session ended
    for (let i = 1; i <= 5; i += 1) {
      ingestBatch(
        db,
        [
          makeEvent({
            session: i,
            project_dir: `C:\\p\\proj${String(i)}`,
            atMs: i * 1000,
            kind: 'session_start',
          }),
          makeEvent({
            session: i + 10,
            project_dir: `C:\\p\\proj${String(i)}`,
            atMs: i * 1000 + 1,
          }),
        ],
        opts,
      );
    }
    ingestBatch(
      db,
      [makeEvent({ session: 3, project_dir: 'C:\\p\\proj3', kind: 'session_end', atMs: 3500 })],
      opts,
    );

    const names: string[] = [];
    let cursor: string | undefined;
    do {
      const page = listProjects(db, { limit: 2, ...(cursor === undefined ? {} : { cursor }) });
      for (const item of page.items) {
        ProjectSummarySchema.parse(item);
        names.push(item.name);
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(names).toEqual(['proj5', 'proj4', 'proj3', 'proj2', 'proj1']);

    const all = listProjects(db).items;
    const three = must(all.find((p) => p.name === 'proj3'));
    expect(three).toMatchObject({ sessionCount: 2, activeSessionCount: 1, dir: 'C:\\p\\proj3' });
    expect(three.lastActivityAt).toBe(new Date(BASE_TS + 3500).toISOString());
    expect(getProject(db, three.projectId)).toEqual(three);
    expect(getProject(db, 'nao-existe')).toBeNull();
    expect(code(() => listProjects(db, { cursor: 'invalido' }))).toBe('INVALID_CURSOR');
  });

  it('the project without a folder shows an empty dir (the IPC field is a string)', () => {
    const db = memDb();
    ingestBatch(db, [makeEvent({ project_dir: null })], OPTS());
    const item = must(listProjects(db).items[0]);
    expect(item).toMatchObject({ name: '(sem projeto)', dir: '' });
    ProjectSummarySchema.parse(item);
  });
});

describe('listSessions / getSession', () => {
  it('title is COALESCE(title, first_prompt); filters by project and status; most recent first; keyset pages', () => {
    const db = memDb();
    const opts = OPTS();
    const base = readFixtureEvents('landing-pequena');
    for (let copy = 1; copy <= 6; copy += 1) ingestBatch(db, cloneSession(base, copy, 2), opts);
    const projects = listProjects(db).items;
    expect(projects).toHaveLength(2);

    const all: string[] = [];
    let cursor: string | undefined;
    do {
      const page = listSessions(db, { limit: 4, ...(cursor === undefined ? {} : { cursor }) });
      for (const s of page.items) {
        SessionSummarySchema.parse(s);
        all.push(s.sessionId);
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(all).toHaveLength(6);
    const listed = listSessions(db).items;
    for (let i = 1; i < listed.length; i += 1) {
      expect(must(listed[i - 1]).lastEventAt >= must(listed[i]).lastEventAt).toBe(true);
    }
    const first = must(listed[0]);
    expect(first.title).toContain('Quero uma landing');
    expect(first.title?.length).toBeLessThanOrEqual(200);

    for (const p of projects) {
      const own = listSessions(db, { projectId: p.projectId });
      expect(own.items).toHaveLength(p.sessionCount);
      expect(own.items.every((s) => s.projectId === p.projectId)).toBe(true);
    }
    expect(listSessions(db, { projectId: 'desconhecido' })).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(listSessions(db, { status: 'ended' }).items).toHaveLength(6);
    expect(listSessions(db, { status: 'active' }).items).toHaveLength(0);
    expect(code(() => listSessions(db, { status: 'bogus' as 'ended' }))).toBe('INVALID_ARGUMENT');

    expect(setSessionLiveState(db, first.sessionId, { title: maskedText('Meu título') })).toBe(
      true,
    );
    expect(getSession(db, first.sessionId)?.title).toBe('Meu título');
    expect(setSessionLiveState(db, first.sessionId, { title: null })).toBe(true);
    // C-19: back to the first prompt, shown without the TechLead command.
    expect(getSession(db, first.sessionId)?.title).toContain('Quero uma landing');
    expect(getSession(db, 'sess-inexistente-0001')).toBeNull();
  });

  it('activeAgents counts agents with agent_start and no agent_end, and is 0 once the session is over', () => {
    const db = memDb();
    const start = (id: string, ms: number) =>
      makeEvent({ kind: 'agent_start', agent_id: id, atMs: ms, hook_event_name: 'SubagentStart' });
    const end = (id: string, ms: number) =>
      makeEvent({ kind: 'agent_end', agent_id: id, atMs: ms, hook_event_name: 'SubagentStop' });
    // the key used by the SQL is the contract's key
    expect(dedupKey(start('ag1', 0))).toBe(`agent|${sessionId(1)}|ag1|agent_start`);
    expect(dedupKey(end('ag1', 0))).toBe(`agent|${sessionId(1)}|ag1|agent_end`);

    ingestBatch(
      db,
      [
        makeEvent({ kind: 'session_start', atMs: 0 }),
        start('ag1', 10),
        start('ag2', 20),
        start('ag3', 30),
        end('ag2', 40),
      ],
      OPTS(),
    );
    expect(getSession(db, sessionId(1))?.activeAgents).toBe(2); // ag1 and ag3
    ingestBatch(db, [end('ag1', 50), makeEvent({ agent_id: 'ag4', atMs: 60 })], OPTS()); // ag4 has events but no agent_start
    expect(getSession(db, sessionId(1))?.activeAgents).toBe(1);
    // an SDK task_started for ag3 (same dedup key) does not create a second one
    ingestBatch(
      db,
      [makeEvent({ kind: 'agent_start', source: 'sdk', agent_id: 'ag3', atMs: 31 })],
      OPTS(),
    );
    expect(getSession(db, sessionId(1))?.activeAgents).toBe(1);
    ingestBatch(db, [makeEvent({ kind: 'session_end', atMs: 100 })], OPTS());
    expect(getSession(db, sessionId(1))).toMatchObject({ status: 'ended', activeAgents: 0 });
  });

  it('needsAttention and status set by the app are reflected, and the time fields are ISO with milliseconds', () => {
    const db = memDb();
    ingestBatch(db, [makeEvent({ atMs: 123 })], OPTS());
    expect(
      setSessionLiveState(db, sessionId(1), { status: 'waiting_user', needsAttention: true }),
    ).toBe(true);
    const s = must(getSession(db, sessionId(1)));
    expect(s).toMatchObject({
      status: 'waiting_user',
      needsAttention: true,
      startedAt: new Date(BASE_TS + 123).toISOString(),
    });
    SessionSummarySchema.parse(s);
    expect(setSessionLiveState(db, 'sess-inexistente-0001', { status: 'idle' })).toBe(false);
    expect(code(() => setSessionLiveState(db, sessionId(1), { status: 'bogus' as 'idle' }))).toBe(
      'INVALID_ARGUMENT',
    );
    expect(
      code(() => setSessionLiveState(db, sessionId(1), { title: maskedText('x'.repeat(257)) })),
    ).toBe('INVALID_ARGUMENT');
    // a change of live state does not touch the aggregate state
    db.sqlite.exec("UPDATE sessions SET agg_state = 'fresh'");
    setSessionLiveState(db, sessionId(1), { status: 'idle' });
    expect(db.sqlite.prepare('SELECT agg_state FROM sessions').pluck().get()).toBe('fresh');
  });
});

describe('registerSession', () => {
  it('creates a hosted session and its project before any event; idempotent; later events join it', () => {
    const db = memDb();
    const input = {
      sessionId: sessionId(5),
      projectDir: maskedText('C:\\Users\\usuario\\projetos\\novo'),
      title: maskedText('Sessão do app'),
      nowMs: BASE_TS,
      newId: counterIds(),
    };
    const created = registerSession(db, input);
    expect(created).toMatchObject({ sessionId: sessionId(5), created: true });
    expect(registerSession(db, { ...input, title: maskedText('outro'), projectDir: null })).toEqual(
      {
        ...created,
        created: false,
      },
    );
    const s = must(getSession(db, sessionId(5)));
    expect(s).toMatchObject({
      origin: 'hosted',
      status: 'active',
      title: 'Sessão do app',
      projectId: created.projectId,
      activeAgents: 0,
    });
    expect(listProjects(db).items).toHaveLength(1);

    const r = ingestBatch(
      db,
      [makeEvent({ session: 5, project_dir: 'C:\\Users\\usuario\\projetos\\novo', atMs: 1000 })],
      OPTS(),
    );
    expect(r).toMatchObject({ inserted: 1, sessions_created: 0, projects_created: 0 });
    expect(must(getSession(db, sessionId(5))).startedAt).toBe(new Date(BASE_TS).toISOString());
    expect(db.sqlite.prepare('SELECT event_count FROM sessions').pluck().get()).toBe(1);
  });

  it('validates its input and does not leave a project behind when the session cannot be created', () => {
    const db = memDb();
    expect(code(() => registerSession(db, { sessionId: 'curto', projectDir: null }))).toBe(
      'INVALID_ARGUMENT',
    );
    expect(
      code(() =>
        registerSession(db, {
          sessionId: sessionId(1),
          projectDir: null,
          title: maskedText('x'.repeat(300)),
        }),
      ),
    ).toBe('INVALID_ARGUMENT');
    expect(db.sqlite.prepare('SELECT count(*) FROM projects').pluck().get()).toBe(0);
    // A failure inside the transaction (invalid origin: CHECK violated after the project row was inserted) rolls the
    // project back, and the ingestion cache must not remember the project id that no longer exists.
    const opts = OPTS();
    ingestBatch(db, [makeEvent({ session: 2, project_dir: 'C:/x/a' })], opts);
    expect(() =>
      registerSession(db, {
        sessionId: sessionId(3),
        projectDir: maskedText('C:/x/b'),
        origin: 'bogus' as 'hosted',
      }),
    ).toThrow();
    expect(db.sqlite.prepare('SELECT count(*) FROM projects').pluck().get()).toBe(1);
    expect(ingestBatch(db, [makeEvent({ session: 4, project_dir: 'C:/x/b' })], opts).inserted).toBe(
      1,
    );
    expect(db.sqlite.pragma('foreign_key_check')).toEqual([]);
  });
});

describe('listAgents', () => {
  it('lists the main thread (agentId null) and the agents in order of first appearance', () => {
    const db = memDb();
    ingestBatch(
      db,
      [
        makeEvent({ atMs: 0 }),
        makeEvent({ agent_id: 'b2', agent_type: 'qa-e2e', atMs: 30 }),
        makeEvent({ agent_id: 'a1', agent_type: 'lead-backend', atMs: 10 }),
      ],
      OPTS(),
    );
    const agents = listAgents(db, sessionId(1));
    expect(agents.map((a) => a.agentId)).toEqual([null, 'a1', 'b2']);
    expect(agents[1]).toEqual({
      agentId: 'a1',
      agentType: 'lead-backend',
      firstAt: new Date(BASE_TS + 10).toISOString(),
      lastAt: new Date(BASE_TS + 10).toISOString(),
    });
    expect(code(() => listAgents(db, 'sess-inexistente-0001'))).toBe('SESSION_NOT_FOUND');
  });
});

describe('C-19 / R29: displayTitle', () => {
  it('drops the TechLead command and the type of project of "Novo projeto"', () => {
    expect(displayTitle('/techlead Uma landing da padaria')).toBe('Uma landing da padaria');
    expect(displayTitle('/techlead [Tipo: Site ou landing page] Uma landing da padaria')).toBe(
      'Uma landing da padaria',
    );
    expect(displayTitle('Arrumar o bug do login')).toBe('Arrumar o bug do login');
    expect(displayTitle('/techlead ')).toBeNull();
    expect(displayTitle(null)).toBeNull();
  });
});
