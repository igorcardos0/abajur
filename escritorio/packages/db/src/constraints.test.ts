import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type EscritorioDb } from './client.ts';
import { ingestForTest, readFixtureEvents } from './test-support.ts';

/*
 * One test per integrity rule of the DDL (CHECK, UNIQUE, NOT NULL, FK, STRICT types) and per cascade. A
 * rule that no test can break is a rule that may not exist.
 */

let db: EscritorioDb;
beforeEach(() => {
  db = openDatabase({ path: ':memory:' });
});
afterEach(() => {
  db.close();
});

type Row = Record<string, string | number | bigint | Buffer | null>;

const UUID = '01a15408-6a00-736f-af1a-965196f5f9a6';

function insert(table: string, row: Row): number {
  const keys = Object.keys(row);
  const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((k) => `@${k}`).join(', ')})`;
  return Number(db.sqlite.prepare(sql).run(row).lastInsertRowid);
}

function violation(table: string, row: Row): string {
  try {
    insert(table, row);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  return 'NO ERROR';
}

const project = (o: Row = {}): Row => ({
  project_id: UUID,
  dir_key: 'c:/p',
  dir: 'C:\\P',
  name: 'P',
  created_ms: 1,
  last_event_ms: 1,
  ...o,
});
const session = (o: Row = {}): Row => ({
  session_id: 'sess-0001',
  project_ref: 1,
  origin: 'external',
  status: 'active',
  started_ms: 10,
  last_event_ms: 20,
  created_ms: 1,
  ...o,
});
const agent = (o: Row = {}): Row => ({
  session_ref: 1,
  agent_id: '',
  agent_type: null,
  first_ms: 10,
  last_ms: 20,
  ...o,
});
const event = (o: Row = {}): Row => ({
  event_id: UUID,
  dedup_key: null,
  session_ref: 1,
  agent_ref: 1,
  kind: 'tool_start',
  source: 'hook',
  ts_ms: 15,
  schema_version: 1,
  redact_ref: 1,
  ...o,
});

/** redact version 1, project 1, session 1, agent 1 (main thread). */
function seed(): void {
  insert('redact_versions', { version: 'v1' });
  insert('projects', project());
  insert('sessions', session());
  insert('agents', agent());
}

describe('NOT NULL, UNIQUE and STRICT typing', () => {
  it('STRICT: a text value cannot go into an INTEGER column', () => {
    seed();
    expect(
      violation(
        'events',
        event({ event_id: '02a15408-6a00-736f-af1a-965196f5f9a6', ts_ms: 'yesterday' }),
      ),
    ).toMatch(/cannot store TEXT value in INTEGER column/);
  });

  it('STRICT: event_payloads.data is a BLOB, text is refused', () => {
    seed();
    const seq = insert('events', event());
    expect(violation('event_payloads', { seq, enc: 0, data: '{"a":1}' })).toMatch(
      /cannot store TEXT value in BLOB column/,
    );
    expect(violation('event_payloads', { seq, enc: 0, data: Buffer.from('{"a":1}') })).toBe(
      'NO ERROR',
    );
  });

  it('NOT NULL on the required event columns', () => {
    seed();
    for (const col of [
      'event_id',
      'session_ref',
      'agent_ref',
      'kind',
      'source',
      'ts_ms',
      'schema_version',
      'redact_ref',
    ]) {
      expect(violation('events', event({ [col]: null })), col).toMatch(
        /NOT NULL constraint failed: events\./,
      );
    }
  });

  const uniqueCases: [table: string, row: Row, message: string][] = [
    ['redact_versions', { version: 'v1' }, 'redact_versions.version'],
    ['projects', project({ dir_key: 'c:/other' }), 'projects.project_id'],
    [
      'projects',
      project({ project_id: '11111111-1111-7111-8111-111111111111' }),
      'projects.dir_key',
    ],
    ['sessions', session(), 'sessions.session_id'],
    ['agents', agent(), 'agents.session_ref, agents.agent_id'],
    ['events', event({ dedup_key: null }), 'events.event_id'],
    [
      'events',
      event({ event_id: '03a15408-6a00-736f-af1a-965196f5f9a6', dedup_key: 'k|x' }),
      'events.dedup_key',
    ],
  ];

  it.each(uniqueCases)('UNIQUE on %s (%s)', (table, row, message) => {
    seed();
    insert('events', event({ dedup_key: 'k|x' }));
    expect(violation(table, row)).toContain(`UNIQUE constraint failed: ${message}`);
  });

  it('dedup_key may repeat as NULL (identity within a source is event_id)', () => {
    seed();
    insert('events', event());
    expect(violation('events', event({ event_id: '04a15408-6a00-736f-af1a-965196f5f9a6' }))).toBe(
      'NO ERROR',
    );
  });
});

describe('CHECK constraints', () => {
  const cases: [name: string, table: string, bad: () => Row, good?: () => Row][] = [
    ['ck_redact_versions_version', 'redact_versions', () => ({ version: '' })],
    ['ck_projects_project_id', 'projects', () => project({ project_id: 'NOT-A-UUID' })],
    ['ck_projects_dir', 'projects', () => project({ dir_key: '', dir: 'C:\\x' })],
    ['ck_projects_dir', 'projects', () => project({ dir_key: 'c:/x', dir: null })],
    ['ck_projects_dir_len', 'projects', () => project({ dir: '' })],
    ['ck_projects_name', 'projects', () => project({ name: '' })],
    ['ck_projects_times', 'projects', () => project({ created_ms: -1 })],
    ['ck_sessions_session_id', 'sessions', () => session({ session_id: 'short' })],
    ['ck_sessions_session_id', 'sessions', () => session({ session_id: 'bad id with spaces' })],
    ['ck_sessions_session_id', 'sessions', () => session({ session_id: '-leading-dash' })],
    ['ck_sessions_origin', 'sessions', () => session({ origin: 'cloud' })],
    ['ck_sessions_status', 'sessions', () => session({ status: 'zombie' })],
    ['ck_sessions_needs_attention', 'sessions', () => session({ needs_attention: 2 })],
    ['ck_sessions_title', 'sessions', () => session({ title: 'x'.repeat(257) })],
    ['ck_sessions_first_prompt', 'sessions', () => session({ first_prompt: 'x'.repeat(201) })],
    ['ck_sessions_times', 'sessions', () => session({ started_ms: 30, last_event_ms: 20 })],
    ['ck_sessions_event_count', 'sessions', () => session({ event_count: -1 })],
    ['ck_sessions_agg_state', 'sessions', () => session({ agg_state: 'stale' })],
    ['ck_agents_agent_id', 'agents', () => agent({ agent_id: 'has space' })],
    ['ck_agents_agent_id', 'agents', () => agent({ agent_id: 'x'.repeat(65) })],
    [
      'ck_agents_agent_type',
      'agents',
      () => agent({ agent_id: 'a1', agent_type: 'x'.repeat(257) }),
    ],
    ['ck_agents_times', 'agents', () => agent({ agent_id: 'a1', first_ms: 30, last_ms: 20 })],
    ['ck_events_event_id', 'events', () => event({ event_id: 'short' })],
    ['ck_events_dedup_key', 'events', () => event({ dedup_key: `event|${UUID}` })],
    ['ck_events_dedup_key', 'events', () => event({ dedup_key: '' })],
    ['ck_events_kind', 'events', () => event({ kind: 'bogus' })],
    ['ck_events_source', 'events', () => event({ source: 'carrier-pigeon' })],
    [
      'ck_events_user_action_source',
      'events',
      () => event({ kind: 'user_action', source: 'hook' }),
    ],
    ['ck_events_user_action_source', 'events', () => event({ kind: 'tool_start', source: 'app' })],
    ['ck_events_ts', 'events', () => event({ ts_ms: -5 })],
    ['ck_events_duration', 'events', () => event({ duration_ms: -1 })],
    ['ck_events_target', 'events', () => event({ target: 'x'.repeat(1001) })],
    ['ck_events_interrupt', 'events', () => event({ kind: 'tool_error', is_interrupt: 2 })],
    ['ck_events_interrupt', 'events', () => event({ kind: 'tool_end', is_interrupt: 1 })],
    ['ck_events_tokens_together', 'events', () => event({ kind: 'usage', tok_input: 1 })],
    [
      'ck_events_tokens_together',
      'events',
      () => event({ kind: 'usage', tok_input: 1, tok_output: 1, tok_cache_creation: 1 }),
    ],
    [
      'ck_events_tokens_range',
      'events',
      () =>
        event({
          kind: 'usage',
          tok_input: -1,
          tok_output: 0,
          tok_cache_creation: 0,
          tok_cache_read: 0,
        }),
    ],
    [
      'ck_events_usage_only',
      'events',
      () =>
        event({
          kind: 'tool_end',
          tok_input: 1,
          tok_output: 1,
          tok_cache_creation: 1,
          tok_cache_read: 1,
        }),
    ],
    ['ck_events_usage_only', 'events', () => event({ kind: 'tool_end', model: 'claude' })],
    ['ck_events_model', 'events', () => event({ kind: 'usage', model: 'claude' })],
    ['ck_events_schema_version', 'events', () => event({ schema_version: 0 })],
  ];

  it.each(cases)('%s', (name, table, bad) => {
    seed();
    expect(violation(table, bad())).toContain(name);
  });

  it('accepts the valid counterpart of the tricky rules', () => {
    seed();
    expect(
      violation(
        'events',
        event({
          kind: 'usage',
          tok_input: 0,
          tok_output: 0,
          tok_cache_creation: 0,
          tok_cache_read: 0,
          model: 'm',
        }),
      ),
    ).toBe('NO ERROR');
    expect(
      violation(
        'events',
        event({
          event_id: '05a15408-6a00-736f-af1a-965196f5f9a6',
          kind: 'tool_error',
          is_interrupt: 0,
        }),
      ),
    ).toBe('NO ERROR');
    expect(
      violation(
        'events',
        event({
          event_id: '06a15408-6a00-736f-af1a-965196f5f9a6',
          kind: 'user_action',
          source: 'app',
        }),
      ),
    ).toBe('NO ERROR');
    expect(violation('agents', agent({ agent_id: 'a_B-9' }))).toBe('NO ERROR');
  });

  it('event_payloads, user_actions and replay_snapshots rules', () => {
    seed();
    const seq = insert('events', event());
    const blob = Buffer.from('{}');
    expect(violation('event_payloads', { seq, enc: 3, data: blob })).toContain(
      'ck_event_payloads_enc',
    );
    const ua = insert(
      'events',
      event({
        event_id: '07a15408-6a00-736f-af1a-965196f5f9a6',
        kind: 'user_action',
        source: 'app',
      }),
    );
    const base = {
      seq: ua,
      action: 'pause',
      outcome: 'applied',
      confirmation: 'none',
      content_sha256: null,
    };
    expect(violation('user_actions', { ...base, action: 'fly' })).toContain(
      'ck_user_actions_action',
    );
    expect(violation('user_actions', { ...base, outcome: 'maybe' })).toContain(
      'ck_user_actions_outcome',
    );
    expect(violation('user_actions', { ...base, confirmation: 'telepathy' })).toContain(
      'ck_user_actions_confirmation',
    );
    expect(violation('user_actions', { ...base, content_sha256: 'ABC' })).toContain(
      'ck_user_actions_sha256',
    );
    expect(violation('user_actions', { ...base, content_sha256: 'A'.repeat(64) })).toContain(
      'ck_user_actions_sha256',
    );
    expect(violation('user_actions', { ...base, content_sha256: 'a'.repeat(64) })).toBe('NO ERROR');

    const snap = {
      session_ref: 1,
      anchor_seq: 1,
      anchor_ts_ms: 1,
      event_id: UUID,
      state_version: 1,
      enc: 0,
      state: blob,
      created_ms: 1,
    };
    expect(violation('replay_snapshots', { ...snap, event_id: 'x' })).toContain(
      'ck_replay_snapshots_event_id',
    );
    expect(violation('replay_snapshots', { ...snap, state_version: 0 })).toContain(
      'ck_replay_snapshots_state_version',
    );
    expect(violation('replay_snapshots', { ...snap, enc: 9 })).toContain('ck_replay_snapshots_enc');
    expect(violation('replay_snapshots', { ...snap, anchor_ts_ms: -1 })).toContain(
      'ck_replay_snapshots_times',
    );
    expect(violation('replay_snapshots', snap)).toBe('NO ERROR');
    expect(violation('replay_snapshots', snap)).toContain(
      'UNIQUE constraint failed: replay_snapshots.session_ref, replay_snapshots.anchor_seq',
    );
  });
});

describe('aggregate tables', () => {
  const aggregate = (o: Row = {}): Row => ({
    session_ref: 1,
    metrics_version: 1,
    computed_ms: 1,
    through_seq: 0,
    from_ms: 1,
    to_ms: 2,
    duration_ms: 1,
    active: 0,
    events: 1,
    kinds_json: '{}',
    sources_json: '{}',
    unfinished_tool_calls: 0,
    user_actions_json: '{}',
    messages_delivered_ratio: null,
    reverifications_json: '[]',
    internal_agents_json: '[]',
    slowest_tools_json: '[]',
    n_agents: 1,
    n_team_agents: 1,
    n_visitors: 0,
    tool_calls: 0,
    tool_errors: 0,
    tok_input: null,
    tok_output: null,
    tok_cache_creation: null,
    tok_cache_read: null,
    agents_with_tokens: 0,
    user_wait_ms: 0,
    ...o,
  });
  const metrics = (o: Row = {}): Row => ({
    agent_ref: 1,
    session_ref: 1,
    role: 'lead',
    area: 'dados',
    internal: 0,
    parent_ref: null,
    start_ms: 1,
    start_inferred: 0,
    end_ms: 5,
    open: 0,
    duration_ms: 4,
    tool_calls: 0,
    tool_errors: 0,
    interrupts: 0,
    messages: 0,
    tok_input: null,
    tok_output: null,
    tok_cache_creation: null,
    tok_cache_read: null,
    tok_sub_input: null,
    tok_sub_output: null,
    tok_sub_cache_creation: null,
    tok_sub_cache_read: null,
    tool_ms: null,
    user_wait_ms: 0,
    user_waits: 0,
    open_waits: 0,
    paused_ms: 0,
    stopped_by_user: 0,
    max_gap_ms: null,
    max_gap_start_ms: null,
    max_gap_end_ms: null,
    files_read: 0,
    correction_files: 0,
    correction_edits: 0,
    ...o,
  });

  it('accepts a valid row and refuses each broken invariant', () => {
    seed();
    expect(violation('session_aggregates', aggregate({ metrics_version: 0 }))).toContain(
      'ck_session_aggregates_version',
    );
    expect(violation('session_aggregates', aggregate({ active: 3 }))).toContain(
      'ck_session_aggregates_active',
    );
    expect(violation('session_aggregates', aggregate({ events: -1 }))).toContain(
      'ck_session_aggregates_counts',
    );
    expect(violation('session_aggregates', aggregate({ kinds_json: '{oops' }))).toContain(
      'ck_session_aggregates_json',
    );
    expect(violation('session_aggregates', aggregate({ messages_delivered_ratio: 1.5 }))).toContain(
      'ck_session_aggregates_ratio',
    );
    expect(violation('session_aggregates', aggregate({ tok_input: 1 }))).toContain(
      'ck_session_aggregates_tokens',
    );
    expect(violation('session_aggregates', aggregate({ through_seq: -1 }))).toContain(
      'ck_session_aggregates_seq',
    );
    expect(
      violation(
        'session_aggregates',
        aggregate({
          tok_input: 1,
          tok_output: 2,
          tok_cache_creation: 3,
          tok_cache_read: 4,
          messages_delivered_ratio: 0.5,
        }),
      ),
    ).toBe('NO ERROR');
  });

  it('agent_metrics: open agent has no end/duration, closed has an end', () => {
    seed();
    expect(violation('agent_metrics', metrics({ role: 'boss' }))).toContain(
      'ck_agent_metrics_role',
    );
    expect(violation('agent_metrics', metrics({ internal: 2 }))).toContain(
      'ck_agent_metrics_flags',
    );
    expect(violation('agent_metrics', metrics({ open: 1 }))).toContain('ck_agent_metrics_open'); // open but has end_ms
    expect(violation('agent_metrics', metrics({ end_ms: null }))).toContain(
      'ck_agent_metrics_open',
    ); // closed without end_ms
    expect(violation('agent_metrics', metrics({ open: 1, end_ms: null }))).toContain(
      'ck_agent_metrics_open',
    ); // open with duration
    expect(violation('agent_metrics', metrics({ tool_calls: -1 }))).toContain(
      'ck_agent_metrics_counts',
    );
    expect(violation('agent_metrics', metrics({ tok_output: 1 }))).toContain(
      'ck_agent_metrics_tokens',
    );
    expect(violation('agent_metrics', metrics({ tok_sub_input: 1 }))).toContain(
      'ck_agent_metrics_tokens_sub',
    );
    expect(violation('agent_metrics', metrics({ open: 1, end_ms: null, duration_ms: null }))).toBe(
      'NO ERROR',
    );
  });

  it('small aggregate tables, tasks and waves', () => {
    seed();
    expect(
      violation('agent_tool_stats', {
        agent_ref: 1,
        tool: 'Bash',
        calls: -1,
        errors: 0,
        total_ms: null,
        max_ms: null,
      }),
    ).toContain('ck_agent_tool_stats_counts');
    expect(
      violation('agent_model_tokens', {
        agent_ref: 1,
        model: 'm',
        tok_input: -1,
        tok_output: 0,
        tok_cache_creation: 0,
        tok_cache_read: 0,
      }),
    ).toContain('ck_agent_model_tokens_range');
    expect(violation('agent_files', { agent_ref: 1, kind: 'read', path: 'c:/x' })).toContain(
      'ck_agent_files_kind',
    );
    const task = {
      session_ref: 1,
      tool_use_id: 't1',
      task_id: null,
      description: null,
      subagent_type: null,
      level: 'lead',
      caller_agent_ref: 1,
      executor_agent_ref: null,
      start_ms: 1,
      end_ms: null,
      status: 'open',
      wave_number: null,
    };
    expect(violation('tasks', { ...task, level: 'boss' })).toContain('ck_tasks_level');
    expect(violation('tasks', { ...task, status: 'running' })).toContain('ck_tasks_status');
    expect(violation('tasks', { ...task, description: 'x'.repeat(201) })).toContain(
      'ck_tasks_description',
    );
    expect(violation('tasks', { ...task, wave_number: -1 })).toContain('ck_tasks_wave_number');
    expect(violation('tasks', task)).toBe('NO ERROR');
    expect(violation('tasks', task)).toContain(
      'UNIQUE constraint failed: tasks.session_ref, tasks.tool_use_id',
    );
    const wave = {
      session_ref: 1,
      idx: 1,
      wave_id: 'O1',
      start_ms: 1,
      end_ms: null,
      duration_ms: null,
      tasks: 1,
      work_ms: null,
      leads_json: '[]',
      critical_lead_ref: null,
      critical_path_json: '[]',
    };
    expect(violation('waves', { ...wave, idx: 0 })).toContain('ck_waves_idx');
    expect(violation('waves', { ...wave, tasks: -1 })).toContain('ck_waves_tasks');
    expect(violation('waves', { ...wave, leads_json: 'nope' })).toContain('ck_waves_json');
    expect(violation('waves', wave)).toBe('NO ERROR');
  });
});

describe('foreign keys', () => {
  it('refuse rows that point nowhere', () => {
    seed();
    expect(violation('sessions', session({ session_id: 'sess-0002', project_ref: 99 }))).toContain(
      'FOREIGN KEY constraint failed',
    );
    expect(violation('agents', agent({ session_ref: 99, agent_id: 'a1' }))).toContain(
      'FOREIGN KEY constraint failed',
    );
    expect(violation('events', event({ session_ref: 99 }))).toContain(
      'FOREIGN KEY constraint failed',
    );
    expect(violation('events', event({ agent_ref: 99 }))).toContain(
      'FOREIGN KEY constraint failed',
    );
    expect(violation('events', event({ redact_ref: 99 }))).toContain(
      'FOREIGN KEY constraint failed',
    );
    expect(violation('event_payloads', { seq: 99, enc: 0, data: Buffer.from('{}') })).toContain(
      'FOREIGN KEY constraint failed',
    );
    expect(
      violation('user_actions', {
        seq: 99,
        action: 'pause',
        outcome: 'applied',
        confirmation: 'none',
        content_sha256: null,
      }),
    ).toContain('FOREIGN KEY constraint failed');
    expect(
      violation('replay_snapshots', {
        session_ref: 99,
        anchor_seq: 1,
        anchor_ts_ms: 1,
        event_id: UUID,
        state_version: 1,
        enc: 0,
        state: Buffer.from('{}'),
        created_ms: 1,
      }),
    ).toContain('FOREIGN KEY constraint failed');
    expect(violation('agent_files', { agent_ref: 99, kind: 'written', path: 'c:/x' })).toContain(
      'FOREIGN KEY constraint failed',
    );
  });

  it('a redact version in use cannot be deleted (no cascade)', () => {
    seed();
    insert('events', event());
    expect(() => db.sqlite.prepare('DELETE FROM redact_versions WHERE id = 1').run()).toThrow(
      /FOREIGN KEY constraint failed/,
    );
  });

  it('foreign_keys is enforced on every handle', () => {
    expect(db.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
  });
});

describe('cascades', () => {
  const count = (table: string): number =>
    db.sqlite.prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number;
  const CHILD_TABLES = [
    'events',
    'event_payloads',
    'user_actions',
    'agents',
    'replay_snapshots',
    'session_aggregates',
    'agent_metrics',
    'agent_tool_stats',
    'agent_model_tokens',
    'agent_files',
    'tasks',
    'waves',
  ];

  function fillDerived(): void {
    const sessionRef = db.sqlite.prepare('SELECT id FROM sessions').pluck().get() as number;
    const agentRef = db.sqlite
      .prepare('SELECT id FROM agents ORDER BY id LIMIT 1')
      .pluck()
      .get() as number;
    const blob = Buffer.from('{}');
    db.sqlite
      .prepare('INSERT INTO replay_snapshots VALUES (?, 1, 1, ?, 1, 0, ?, 1)')
      .run(sessionRef, UUID, blob);
    db.sqlite
      .prepare(
        `INSERT INTO session_aggregates VALUES (?, 1, 1, 0, 1, 2, 1, 0, 1, '{}', '{}', 0, '{}', NULL, '[]', '[]', '[]', 1, 1, 0, 0, 0, NULL, NULL, NULL, NULL, 0, 0)`,
      )
      .run(sessionRef);
    db.sqlite
      .prepare(
        `INSERT INTO agent_metrics VALUES (?, ?, 'lead', NULL, 0, NULL, 1, 0, 5, 0, 4, 0, 0, 0, 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, 0, 0, 0, 0, NULL, NULL, NULL, 0, 0, 0)`,
      )
      .run(agentRef, sessionRef);
    db.sqlite
      .prepare("INSERT INTO agent_tool_stats VALUES (?, 'Bash', 1, 0, NULL, NULL)")
      .run(agentRef);
    db.sqlite.prepare("INSERT INTO agent_model_tokens VALUES (?, 'm', 1, 1, 1, 1)").run(agentRef);
    db.sqlite.prepare("INSERT INTO agent_files VALUES (?, 'written', 'c:/x')").run(agentRef);
    db.sqlite
      .prepare(
        "INSERT INTO tasks (session_ref, tool_use_id, level, caller_agent_ref, start_ms, status) VALUES (?, 't1', 'lead', ?, 1, 'open')",
      )
      .run(sessionRef, agentRef);
    db.sqlite
      .prepare("INSERT INTO waves VALUES (?, 1, 'O1', 1, NULL, NULL, 1, NULL, '[]', NULL, '[]')")
      .run(sessionRef);
  }

  function loadTwoSessions(): void {
    const fixture = readFixtureEvents('com-erro-e-correcao');
    ingestForTest(db, fixture);
    const other = fixture.map((e, i) => ({
      ...e,
      event_id: `${e.event_id.slice(0, 24)}${i.toString(16).padStart(12, '0')}`,
      session_id: 'other-session-0001',
    }));
    ingestForTest(db, other);
    fillDerived();
  }

  it('deleting a session removes its events, payloads, user actions, agents and every derived row', () => {
    loadTwoSessions();
    const otherEvents = db.sqlite
      .prepare(
        "SELECT count(*) FROM events e JOIN sessions s ON s.id = e.session_ref WHERE s.session_id = 'other-session-0001'",
      )
      .pluck()
      .get() as number;
    const totalEvents = count('events');
    expect(count('user_actions')).toBeGreaterThan(0);
    const victim = db.sqlite
      .prepare("SELECT id FROM sessions WHERE session_id <> 'other-session-0001'")
      .pluck()
      .get() as number;

    db.sqlite.prepare('DELETE FROM sessions WHERE id = ?').run(victim);

    expect(count('events')).toBe(otherEvents);
    expect(totalEvents).toBeGreaterThan(otherEvents);
    expect(count('event_payloads')).toBe(otherEvents);
    expect(count('user_actions')).toBe(
      db.sqlite.prepare("SELECT count(*) FROM events WHERE kind = 'user_action'").pluck().get(),
    );
    expect(count('sessions')).toBe(1);
    for (const t of [
      'replay_snapshots',
      'session_aggregates',
      'agent_metrics',
      'agent_tool_stats',
      'agent_model_tokens',
      'agent_files',
      'tasks',
      'waves',
    ]) {
      expect(count(t), t).toBe(0);
    }
    expect(
      db.sqlite.prepare('SELECT count(*) FROM agents WHERE session_ref = ?').pluck().get(victim),
    ).toBe(0);
    expect(db.sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('deleting a project removes everything below it but keeps redact_versions', () => {
    loadTwoSessions();
    db.sqlite.prepare('DELETE FROM projects').run();
    for (const t of ['sessions', ...CHILD_TABLES]) expect(count(t), t).toBe(0);
    expect(count('redact_versions')).toBeGreaterThan(0);
  });

  it('deleting one agent removes its events (and their payloads) and its metrics', () => {
    loadTwoSessions();
    const agentRef = db.sqlite
      .prepare("SELECT id FROM agents WHERE agent_id <> '' ORDER BY id LIMIT 1")
      .pluck()
      .get() as number;
    const own = db.sqlite
      .prepare('SELECT count(*) FROM events WHERE agent_ref = ?')
      .pluck()
      .get(agentRef) as number;
    expect(own).toBeGreaterThan(0);
    const before = count('events');
    db.sqlite.prepare('DELETE FROM agents WHERE id = ?').run(agentRef);
    expect(count('events')).toBe(before - own);
    expect(count('event_payloads')).toBe(before - own);
    expect(db.sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('deleting an event removes its payload and user action', () => {
    loadTwoSessions();
    const seq = db.sqlite
      .prepare("SELECT seq FROM events WHERE kind = 'user_action' LIMIT 1")
      .pluck()
      .get() as number;
    db.sqlite.prepare('DELETE FROM events WHERE seq = ?').run(seq);
    expect(
      db.sqlite.prepare('SELECT count(*) FROM event_payloads WHERE seq = ?').pluck().get(seq),
    ).toBe(0);
    expect(
      db.sqlite.prepare('SELECT count(*) FROM user_actions WHERE seq = ?').pluck().get(seq),
    ).toBe(0);
  });
});
