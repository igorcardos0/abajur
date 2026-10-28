import { EVENT_KINDS, type NormalizedEvent } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';
import type { RedactedEvent } from '../ports.ts';
import { assumeRedacted } from '../trusted.ts';
import {
  createOfficeState,
  reduceAll,
  reduceMany,
  reduceOffice,
  resolveOfficeOptions,
  DEFAULT_TIMING,
  MAIN_AGENT_KEY,
} from './index.ts';
import { act, again, ev, iso, PROJECT, SID, T0 } from './test-utils/events.ts';
import {
  agentOf,
  delegate,
  reduce,
  sessionAt,
  sessionOf,
  techleadStart,
  viewAt,
} from './test-utils/office.ts';

const LEAD = 'a1111111111111111';
const SUB = 'a2222222222222222';
const SUB2 = 'a3333333333333333';

/** Techlead → lead-frontend → frontend-ui, all started. */
function team(): RedactedEvent[] {
  return [
    ...techleadStart(),
    ...delegate(2_000, undefined, undefined, LEAD, 'lead-frontend', 'toolu_lead'),
    ...delegate(3_000, LEAD, 'lead-frontend', SUB, 'frontend-ui', 'toolu_sub'),
  ];
}

describe('API', () => {
  it('rejects a raw NormalizedEvent at compile time (SR-066)', () => {
    const raw: NormalizedEvent = ev('session_start', 0);
    const state = createOfficeState();
    // @ts-expect-error a NormalizedEvent that did not go through redact is not a RedactedEvent
    expect(() => reduceOffice(state, raw)).not.toThrow();
  });

  it('covers every kind of the contract', () => {
    expect(EVENT_KINDS).toHaveLength(15);
  });

  it('validates the options', () => {
    expect(resolveOfficeOptions().timing).toEqual(DEFAULT_TIMING);
    expect(resolveOfficeOptions({ visitorSeats: 2, timing: { carryMs: 1 } }).timing.carryMs).toBe(
      1,
    );
    expect(() => resolveOfficeOptions({ visitorSeats: -1 })).toThrow(RangeError);
    expect(() => resolveOfficeOptions({ visitorWaitSpots: 1.5 })).toThrow(RangeError);
    expect(() => resolveOfficeOptions({ timing: { toolErrorMs: Number.NaN } })).toThrow(RangeError);
    expect(() => resolveOfficeOptions({ timing: { toolErrorMs: -1 } })).toThrow(RangeError);
  });

  it('reduceAll = reduceMany from the empty state, and never mutates the input', () => {
    const events = team();
    const empty = createOfficeState();
    const snapshot = JSON.stringify(empty);
    expect(reduceMany(empty, events)).toEqual(reduceAll(events));
    expect(JSON.stringify(empty)).toBe(snapshot);
  });
});

describe('session_start', () => {
  it('creates the session on demand and the main thread entering by the door', () => {
    const state = reduce([ev('session_start', 0)]);
    const session = sessionOf(state);
    expect(session.status).toBe('active');
    expect(session.projectDir).toBe(PROJECT);
    expect(session.startMs).toBe(T0);
    const main = agentOf(state, MAIN_AGENT_KEY);
    expect(main.mainRole).toBe('pending');
    expect(main.startSource).toBe('session_start');
    expect(viewAt(state, 'main', 100).movement.kind).toBe('arriving');
    expect(viewAt(state, 'main', 100).place).toEqual({ kind: 'door' });
  });

  it('keeps the first start (compaction re-emits session_start) and reopens an ended session', () => {
    const state = reduce([
      ...techleadStart(),
      ev('session_start', 5_000, { payload: { source: 'compact' } }),
      ev('session_end', 6_000),
      ev('session_start', 9_000, { payload: { source: 'resume' } }),
    ]);
    expect(agentOf(state, 'main').startMs).toBe(T0);
    const session = sessionOf(state);
    expect(session.status).toBe('active');
    expect(session.endMs).toBeNull();
    expect(agentOf(state, 'main').lifecycle).toBe('running');
    expect(viewAt(state, 'main', 10_000).present).toBe(true);
  });

  it('ignores the SDK system/init repeated every turn (same dedupKey)', () => {
    const state = reduce([
      ev('session_start', 0, { source: 'sdk' }),
      ev('session_start', 10, { source: 'sdk' }),
    ]);
    expect(state.duplicates).toBe(1);
    expect(sessionOf(state).events).toBe(1);
  });
});

describe('prompt', () => {
  it('a first prompt starting with /techlead makes the main thread the TechLead in its room', () => {
    const state = reduce(techleadStart());
    const main = agentOf(state, 'main');
    expect(main.mainRole).toBe('techlead');
    expect(main.identity).toMatchObject({ kind: 'team', name: 'techlead', role: 'techlead' });
    expect(main.home).toEqual({ kind: 'techlead-room', seat: 'techlead' });
    const view = viewAt(state, 'main', 1_500);
    expect(view.phase).toBe('reading-prompt');
    expect(view.status).toBe('working');
    expect(view.movement).toMatchObject({ kind: 'arriving', sinceMs: T0 + 1_000 });
    expect(viewAt(state, 'main', 3_100).phase).toBe('thinking');
  });

  it('accepts leading spaces but not a longer command', () => {
    const spaced = reduce([ev('prompt', 0, { payload: { prompt: '  /techlead\nfaça' } })]);
    expect(agentOf(spaced, 'main').mainRole).toBe('techlead');
    const other = reduce([ev('prompt', 0, { payload: { prompt: '/techleadx faça' } })]);
    expect(agentOf(other, 'main').mainRole).toBe('visitor');
    const noText = reduce([ev('prompt', 0, { payload: { prompt: 42 } })]);
    expect(agentOf(noText, 'main').mainRole).toBe('visitor');
  });

  it('a main thread without /techlead is a visitor in the visitor area (no arrival when opened mid-way)', () => {
    const state = reduce([ev('prompt', 0, { payload: { prompt: 'Oi' } })]);
    const main = agentOf(state, 'main');
    expect(main.identity).toMatchObject({ kind: 'visitor', reason: 'main' });
    expect(main.home).toEqual({ kind: 'visitor-seat', index: 0 });
    expect(viewAt(state, 'main', 100).movement.kind).toBe('none');
  });

  it('a main thread that acts before any prompt is decided as a visitor', () => {
    const state = reduce([
      ev('tool_start', 0, { tool: 'Read', target: 'a.ts', tool_use_id: 't1' }),
    ]);
    expect(agentOf(state, 'main').mainRole).toBe('visitor');
  });

  it('a new prompt starts a new turn', () => {
    const state = reduce([
      ...techleadStart(),
      ev('stop', 2_000),
      ev('prompt', 3_000, { payload: { prompt: 'ok' } }),
    ]);
    expect(sessionOf(state).status).toBe('active');
    expect(viewAt(state, 'main', 3_500).phase).toBe('reading-prompt');
  });
});

describe('tool_start', () => {
  it('opens the tool: working, balloon with tool and target, counted', () => {
    const state = reduce([
      ...team(),
      ev('tool_start', 5_000, {
        agent_id: SUB,
        agent_type: 'frontend-ui',
        tool: 'Edit',
        target: 'a.tsx',
        tool_use_id: 'e1',
      }),
    ]);
    const view = viewAt(state, SUB, 5_100);
    expect(view.status).toBe('working');
    expect(view.phase).toBe('tool');
    expect(view.balloon).toEqual({
      phase: 'tool',
      tool: 'Edit',
      target: 'a.tsx',
      projectDir: PROJECT,
    });
    expect(view.counters.toolCalls).toBe(1);
    expect(view.pendingToolUseIds).toEqual(['e1']);
  });

  it('parallel tools: shows the latest still open', () => {
    const who = { agent_id: SUB, agent_type: 'frontend-ui' };
    const state = reduce([
      ...team(),
      ev('tool_start', 5_000, { ...who, tool: 'Read', target: 'a', tool_use_id: 'r1' }),
      ev('tool_start', 5_010, { ...who, tool: 'Grep', target: 'b', tool_use_id: 'g1' }),
      ev('tool_end', 5_020, { ...who, tool: 'Grep', target: 'b', tool_use_id: 'g1' }),
    ]);
    expect(viewAt(state, SUB, 5_030).balloon.tool).toBe('Read');
    const both = reduce([
      ...team(),
      ev('tool_start', 5_000, { ...who, tool: 'Read', target: 'a', tool_use_id: 'r1' }),
      ev('tool_start', 5_010, { ...who, tool: 'Grep', target: 'b', tool_use_id: 'g1' }),
    ]);
    expect(viewAt(both, SUB, 5_030).balloon.tool).toBe('Grep');
  });

  it('a tool without tool_use_id is closed by the next end of the same tool without id', () => {
    const state = reduce([
      ...techleadStart(),
      ev('tool_start', 2_000, { tool: 'Bash', target: 'ls' }),
      ev('tool_end', 2_500, { tool: 'Bash', target: 'ls' }),
    ]);
    expect(agentOf(state, 'main').pendingTools).toEqual([]);
  });

  it('an Agent call is remembered until it closes (delegate balloon)', () => {
    const state = reduce([
      ...techleadStart(),
      ev('tool_start', 2_000, { tool: 'Agent', target: 'lead-qa', tool_use_id: 'q' }),
    ]);
    expect(sessionOf(state).agentCalls).toEqual([
      {
        toolUseId: 'q',
        callerKey: 'main',
        subagentType: 'lead-qa',
        startMs: T0 + 2_000,
        childKey: null,
      },
    ]);
    expect(viewAt(state, 'main', 2_100).balloon).toMatchObject({
      phase: 'tool',
      tool: 'Agent',
      target: 'lead-qa',
    });
  });
});

describe('question', () => {
  it('AskUserQuestion is a tool call that needs you until it closes', () => {
    const q = { tool: 'AskUserQuestion', target: 'Pode?', tool_use_id: 'ask1' };
    const open = reduce([...techleadStart(), ev('question', 2_000, q)]);
    const view = viewAt(open, 'main', 2_100);
    expect(view.status).toBe('needs-you');
    expect(view.needsYou).toBe(true);
    expect(view.balloon).toMatchObject({ phase: 'tool', tool: 'AskUserQuestion' });
    expect(view.counters.toolCalls).toBe(1);
    expect(sessionAt(open, 2_100).needsYou).toEqual({ count: 1, agentKeys: ['main'] });
    const answered = reduceOffice(open, ev('tool_end', 30_000, q));
    expect(viewAt(answered, 'main', 30_100).status).toBe('working');
    expect(viewAt(answered, 'main', 40_000).status).toBe('thinking');
  });
});

describe('tool_end', () => {
  const who = { agent_id: SUB, agent_type: 'frontend-ui' };

  it('keeps the balloon for 1.5 s, then thinking', () => {
    const state = reduce([
      ...team(),
      ev('tool_start', 5_000, { ...who, tool: 'Read', target: 'a', tool_use_id: 'r1' }),
      ev('tool_end', 5_100, { ...who, tool: 'Read', target: 'a', tool_use_id: 'r1' }),
    ]);
    expect(viewAt(state, SUB, 6_000)).toMatchObject({ phase: 'tool', status: 'working' });
    expect(viewAt(state, SUB, 6_700)).toMatchObject({
      phase: 'thinking',
      status: 'thinking',
      phaseSinceMs: T0 + 6_600,
    });
  });

  it('counts distinct files written and read', () => {
    const files = [
      ['Write', 'a.ts'],
      ['Edit', 'a.ts'],
      ['MultiEdit', 'b.ts'],
      ['NotebookEdit', 'n.ipynb'],
      ['Read', 'a.ts'],
      ['Read', 'a.ts'],
      ['Read', 'c.ts'],
      ['Grep', 'x'],
    ] as const;
    const events = files.flatMap(([tool, target], i) => [
      ev('tool_start', 5_000 + i * 10, { ...who, tool, target, tool_use_id: `f${String(i)}` }),
      ev('tool_end', 5_005 + i * 10, { ...who, tool, target, tool_use_id: `f${String(i)}` }),
    ]);
    const counters = agentOf(
      reduce([...team(), ...events, ev('tool_end', 6_000, { ...who, tool: 'Write' })]),
      SUB,
    ).counters;
    expect(counters.filesWritten).toEqual(['a.ts', 'b.ts', 'n.ipynb']);
    expect(counters.filesRead).toEqual(['a.ts', 'c.ts']);
    expect(counters.toolCalls).toBe(8);
  });

  it('an end that arrives before its start does not leave the tool open', () => {
    const state = reduce([
      ...team(),
      ev('tool_end', 5_000, { ...who, tool: 'Read', target: 'a', tool_use_id: 'late' }),
      ev('tool_start', 4_900, { ...who, tool: 'Read', target: 'a', tool_use_id: 'late' }),
    ]);
    const sub = agentOf(state, SUB);
    expect(sub.pendingTools).toEqual([]);
    expect(sub.closedEarly).toEqual([]);
    expect(sub.counters.toolCalls).toBe(1);
  });

  it('spawned_agent_id confirms the parent and corrects a wrong inference', () => {
    // Two calls for frontend-ui from two leads; the child is inferred to the first, the spawn says the second.
    const LEAD2 = 'a4444444444444444';
    const state = reduce([
      ...techleadStart(),
      ...delegate(2_000, undefined, undefined, LEAD, 'lead-frontend', 'tl1'),
      ev('tool_start', 2_500, { tool: 'Agent', target: 'lead-frontend', tool_use_id: 'tl2' }),
      ev('agent_start', 2_600, { agent_id: LEAD2, agent_type: 'lead-frontend' }),
      ev('tool_start', 3_000, {
        agent_id: LEAD,
        agent_type: 'lead-frontend',
        tool: 'Agent',
        target: 'frontend-ui',
        tool_use_id: 'c1',
      }),
      ev('tool_start', 3_010, {
        agent_id: LEAD2,
        agent_type: 'lead-frontend',
        tool: 'Agent',
        target: 'frontend-ui',
        tool_use_id: 'c2',
      }),
      ev('agent_start', 3_100, { agent_id: SUB, agent_type: 'frontend-ui' }),
    ]);
    expect(agentOf(state, SUB).parent).toEqual({ key: LEAD, source: 'inferred' });
    const fixed = reduceOffice(
      state,
      ev('tool_end', 9_000, {
        agent_id: LEAD2,
        agent_type: 'lead-frontend',
        tool: 'Agent',
        target: 'frontend-ui',
        tool_use_id: 'c2',
        spawned_agent_id: SUB,
      }),
    );
    expect(agentOf(fixed, SUB).parent).toEqual({ key: LEAD2, source: 'spawned' });
    expect(agentOf(fixed, SUB).spawnToolUseId).toBe('c2');
    const fixedWrong = reduceOffice(
      state,
      ev('tool_end', 9_000, {
        agent_id: LEAD,
        agent_type: 'lead-frontend',
        tool: 'Agent',
        target: 'frontend-ui',
        tool_use_id: 'c1',
        spawned_agent_id: SUB2,
      }),
    );
    // c1 actually launched SUB2: SUB loses the inference (catalog fallback to the first lead instance).
    expect(agentOf(fixedWrong, SUB).parent).toEqual({ key: LEAD, source: 'catalog' });
    expect(agentOf(fixedWrong, SUB2).parent).toEqual({ key: LEAD, source: 'spawned' });
  });

  it('async_launched does not end the child; a completed spawn of an unseen child creates it ended', () => {
    const asyncEnd = ev('tool_end', 2_200, {
      tool: 'Agent',
      target: 'Explore',
      tool_use_id: 'x1',
      spawned_agent_id: SUB,
      payload: { tool_response: { status: 'async_launched', agentId: SUB } },
    });
    const state = reduce([
      ...techleadStart(),
      ...delegate(2_000, undefined, undefined, SUB, 'Explore', 'x1'),
      asyncEnd,
    ]);
    expect(agentOf(state, SUB).lifecycle).toBe('running');
    expect(agentOf(state, SUB).parent.source).toBe('spawned');
    expect(sessionOf(state).agentCalls).toEqual([]);

    const unseen = reduce([
      ...techleadStart(),
      ev('tool_start', 2_000, { tool: 'Agent', target: 'Explore', tool_use_id: 'x2' }),
      ev('tool_end', 3_000, {
        tool: 'Agent',
        target: 'Explore',
        tool_use_id: 'x2',
        spawned_agent_id: SUB2,
        payload: { tool_response: { status: 'completed' } },
      }),
      ev('tool_end', 3_100, {
        tool: 'Agent',
        target: 'Explore',
        tool_use_id: 'x3',
        spawned_agent_id: SUB,
        payload: { tool_response: 'texto' },
      }),
    ]);
    expect(agentOf(unseen, SUB2)).toMatchObject({
      lifecycle: 'ended',
      agentType: 'Explore',
      leavesAfterEnd: true,
    });
    expect(agentOf(unseen, SUB2).parent).toEqual({ key: 'main', source: 'spawned' });
    expect(agentOf(unseen, SUB).lifecycle).toBe('running');
    // A spawn pointing to the caller itself or to "main" is ignored.
    const self = reduce([
      ...techleadStart(),
      ev('tool_end', 3_000, {
        tool: 'Agent',
        target: 'x',
        tool_use_id: 'y',
        spawned_agent_id: 'main',
      }),
    ]);
    expect(sessionOf(self).agentOrder).toEqual(['main']);
  });
});

describe('tool_error', () => {
  it('error for 6 s or until the next action', () => {
    const who = { agent_id: SUB, agent_type: 'frontend-ui' };
    const base = [
      ...team(),
      ev('tool_start', 5_000, { ...who, tool: 'Bash', target: 'pnpm test', tool_use_id: 'b1' }),
      ev('tool_error', 6_000, { ...who, tool: 'Bash', target: 'pnpm test', tool_use_id: 'b1' }),
    ];
    const state = reduce(base);
    const view = viewAt(state, SUB, 7_000);
    expect(view).toMatchObject({ status: 'error', phase: 'tool-error', needsYou: false });
    expect(view.balloon).toMatchObject({ tool: 'Bash', target: 'pnpm test' });
    expect(view.counters.toolErrors).toBe(1);
    expect(viewAt(state, SUB, 12_100).status).toBe('thinking');
    const next = reduceOffice(
      state,
      ev('tool_start', 7_000, { ...who, tool: 'Read', target: 'a', tool_use_id: 'r' }),
    );
    expect(viewAt(next, SUB, 7_100).phase).toBe('tool');
    const orphan = reduce([
      ...team(),
      ev('tool_error', 6_000, { ...who, tool: 'Read', tool_use_id: 'zz' }),
    ]);
    expect(agentOf(orphan, SUB).closedEarly).toEqual(['zz']);
  });
});

describe('agent_start', () => {
  it('a team agent walks from the door to its own desk, thinking', () => {
    const state = reduce(team());
    const view = viewAt(state, SUB, 3_200);
    expect(view.place).toEqual({ kind: 'desk', seat: 'frontend-ui' });
    expect(view.movement).toMatchObject({ kind: 'arriving', sinceMs: T0 + 3_100 });
    expect(view.phase).toBe('thinking');
    expect(view.parent).toEqual({ key: LEAD, source: 'inferred', name: 'lead-frontend' });
    expect(view.badge).toEqual({ name: 'frontend-ui', label: 'UI', instance: 1, suffix: '' });
    expect(viewAt(state, SUB, 20_000).movement.kind).toBe('none');
  });

  it('inference takes the oldest open unlinked call of the same type', () => {
    const state = reduce([
      ...techleadStart(),
      ev('tool_start', 2_000, { tool: 'Agent', target: 'Explore', tool_use_id: 'old' }),
      ev('tool_start', 2_010, { tool: 'Agent', target: 'Explore', tool_use_id: 'new' }),
      ev('agent_start', 2_100, { agent_id: SUB, agent_type: 'Explore' }),
      ev('agent_start', 2_110, { agent_id: SUB2, agent_type: 'Explore' }),
    ]);
    expect(agentOf(state, SUB).spawnToolUseId).toBe('old');
    expect(agentOf(state, SUB2).spawnToolUseId).toBe('new');
  });

  it('falls back to the catalog (sub → running lead instance, lead → main) and to unknown', () => {
    const state = reduce([
      ...techleadStart(),
      ev('agent_start', 2_000, { agent_id: LEAD, agent_type: 'lead-frontend' }),
      ev('agent_start', 2_100, { agent_id: SUB, agent_type: 'frontend-ui' }),
      ev('agent_start', 2_200, { agent_id: SUB2, agent_type: 'backend-api' }),
      ev('agent_start', 2_300, { agent_id: 'a5555555555555555', agent_type: 'meu-agente' }),
      ev('agent_start', 2_400, { agent_id: 'a6666666666666666', agent_type: 'techlead' }),
    ]);
    expect(agentOf(state, LEAD).parent).toEqual({ key: 'main', source: 'catalog' });
    expect(agentOf(state, SUB).parent).toEqual({ key: LEAD, source: 'catalog' });
    expect(agentOf(state, SUB2).parent).toEqual({ key: null, source: 'unknown' });
    expect(agentOf(state, 'a5555555555555555').parent.source).toBe('unknown');
    // A `techlead` subagent while the main thread is the TechLead: second instance in the visitor area.
    expect(agentOf(state, 'a6666666666666666')).toMatchObject({
      instance: 2,
      home: { kind: 'visitor-seat' },
    });
  });

  it('parent_agent_id of the event wins over everything', () => {
    const state = reduce([
      ...team(),
      ev('usage', 4_000, {
        source: 'transcript',
        agent_id: SUB,
        parent_agent_id: 'a9999999999999999',
        message_id: 'msg_1',
        usage: {
          input_tokens: 1,
          output_tokens: 2,
          cache_creation_input_tokens: 3,
          cache_read_input_tokens: 4,
        },
      }),
      ev('tool_end', 9_000, {
        agent_id: LEAD,
        agent_type: 'lead-frontend',
        tool: 'Agent',
        target: 'frontend-ui',
        tool_use_id: 'toolu_sub',
        spawned_agent_id: SUB,
      }),
    ]);
    expect(agentOf(state, SUB).parent).toEqual({ key: 'a9999999999999999', source: 'event' });
  });

  it('SDK task_started carries the tool_use_id of the Agent call', () => {
    const state = reduce([
      ...techleadStart(),
      ev('tool_start', 2_000, { tool: 'Agent', target: 'lead-qa', tool_use_id: 'sdk1' }),
      ev('tool_start', 2_001, { tool: 'Agent', target: 'lead-qa', tool_use_id: 'sdk2' }),
      ev('agent_start', 2_100, {
        source: 'sdk',
        agent_id: LEAD,
        agent_type: 'lead-qa',
        tool_use_id: 'sdk2',
      }),
    ]);
    expect(agentOf(state, LEAD).parent).toEqual({ key: 'main', source: 'spawned' });
    expect(agentOf(state, LEAD).spawnToolUseId).toBe('sdk2');
  });

  it('a second simultaneous instance (C4) sits in the visitor area with the ·2 suffix and leaves after the end', () => {
    const state = reduce([
      ...team(),
      ev('agent_start', 4_000, { agent_id: SUB2, agent_type: 'frontend-ui' }),
      ev('agent_end', 5_000, {
        agent_id: SUB2,
        agent_type: 'frontend-ui',
        payload: { last_assistant_message: '' },
      }),
    ]);
    const second = viewAt(state, SUB2, 4_500);
    expect(second.badge).toEqual({ name: 'frontend-ui', label: 'UI', instance: 2, suffix: '·2' });
    expect(agentOf(state, SUB2).home).toEqual({ kind: 'visitor-seat', index: 0 });
    expect(viewAt(state, SUB2, 5_100)).toMatchObject({
      phase: 'ended',
      movement: { kind: 'leaving' },
    });
    expect(viewAt(state, SUB2, 5_000 + DEFAULT_TIMING.leaveMs + 1)).toMatchObject({
      present: false,
      inScene: false,
    });
  });

  it('sequential runs reuse the desk: the earlier run leaves the scene', () => {
    const state = reduce([
      ...team(),
      ev('agent_end', 4_000, { agent_id: SUB, agent_type: 'frontend-ui' }),
      ev('agent_start', 5_000, { agent_id: SUB2, agent_type: 'frontend-ui' }),
    ]);
    expect(agentOf(state, SUB2)).toMatchObject({
      instance: 1,
      home: { kind: 'desk', seat: 'frontend-ui' },
    });
    expect(viewAt(state, SUB, 5_100)).toMatchObject({ present: false, phase: 'ended' });
  });

  it('visitors fill the seats, then the waiting spots, then "+N"; leaving promotes the next ones', () => {
    const ids = ['v1', 'v2', 'v3', 'v4'].map((v) => `${v}aaaaaaaaaaaaaaa`);
    const start = ids.map((id, i) =>
      ev('agent_start', 2_000 + i, { agent_id: id, agent_type: 'Explore' }),
    );
    const options = { visitorSeats: 1, visitorWaitSpots: 2 };
    const state = reduce([...techleadStart(), ...start], options);
    expect(ids.map((id) => agentOf(state, id).home)).toEqual([
      { kind: 'visitor-seat', index: 0 },
      { kind: 'visitor-wait', index: 0 },
      { kind: 'visitor-wait', index: 1 },
      { kind: 'visitor-overflow' },
    ]);
    expect(sessionAt(state, 3_000).visitorOverflow).toBe(1);
    const left = reduceOffice(
      state,
      ev('agent_end', 4_000, { agent_id: ids[0], agent_type: 'Explore' }),
    );
    expect(ids.slice(1).map((id) => agentOf(left, id).home)).toEqual([
      { kind: 'visitor-seat', index: 0 },
      { kind: 'visitor-wait', index: 1 },
      { kind: 'visitor-wait', index: 0 },
    ]);
    expect(viewAt(left, ids[1] ?? '', 4_100).movement).toMatchObject({ kind: 'relocating' });
    const waitingLeft = reduceOffice(
      left,
      ev('agent_end', 5_000, { agent_id: ids[2], agent_type: 'Explore' }),
    );
    expect(sessionOf(waitingLeft).visitorWait).toEqual([ids[3], null]);
    const noWait = reduce(
      [
        ...techleadStart(),
        ...start.slice(0, 2),
        ev('agent_end', 4_000, { agent_id: ids[0], agent_type: 'Explore' }),
      ],
      { visitorSeats: 1, visitorWaitSpots: 0 },
    );
    expect(agentOf(noWait, ids[1] ?? '').home).toEqual({ kind: 'visitor-seat', index: 0 });
    const overflowLeft = reduceOffice(
      state,
      ev('agent_end', 5_000, { agent_id: ids[3], agent_type: 'Explore' }),
    );
    expect(sessionOf(overflowLeft).visitorOverflow).toEqual([]);
  });

  it('an agent first seen without agent_type learns its identity later', () => {
    const state = reduce([
      ...techleadStart(),
      ev('usage', 2_000, {
        source: 'transcript',
        agent_id: SUB,
        message_id: 'm1',
        usage: {
          input_tokens: 1,
          output_tokens: 1,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      }),
    ]);
    expect(agentOf(state, SUB)).toMatchObject({
      agentType: null,
      home: { kind: 'visitor-seat', index: 0 },
    });
    const team1 = reduceOffice(
      state,
      ev('agent_start', 2_100, { agent_id: SUB, agent_type: 'frontend-ui' }),
    );
    expect(agentOf(team1, SUB)).toMatchObject({
      agentType: 'frontend-ui',
      home: { kind: 'desk', seat: 'frontend-ui' },
    });
    expect(sessionOf(team1).visitorSeats[0]).toBeNull();
    const visitor = reduceOffice(
      state,
      ev('agent_start', 2_100, { agent_id: SUB, agent_type: 'Plan' }),
    );
    expect(agentOf(visitor, SUB)).toMatchObject({
      agentType: 'Plan',
      home: { kind: 'visitor-seat', index: 0 },
    });
    const internal = reduceOffice(state, ev('agent_end', 2_100, { agent_id: SUB, agent_type: '' }));
    expect(agentOf(internal, SUB)).toMatchObject({ internal: true, home: { kind: 'hidden' } });
  });

  it('a start arriving after the end keeps the agent ended', () => {
    const state = reduce([
      ...techleadStart(),
      ev('agent_end', 3_000, { agent_id: SUB, agent_type: 'frontend-ui' }),
      ev('agent_start', 2_000, { agent_id: SUB, agent_type: 'frontend-ui' }),
    ]);
    expect(agentOf(state, SUB)).toMatchObject({
      lifecycle: 'ended',
      startMs: T0 + 2_000,
      endMs: T0 + 3_000,
      arrivedMs: null,
    });
  });
});

describe('agent_end', () => {
  it('with a report: carrying to the caller, delivered (walking back), then idle at the desk (C15)', () => {
    const state = reduce([
      ...team(),
      ev('agent_end', 10_000, {
        agent_id: SUB,
        agent_type: 'frontend-ui',
        payload: { last_assistant_message: 'STATUS: CONCLUIDO' },
      }),
    ]);
    const sub = agentOf(state, SUB);
    expect(sub.report).toEqual({ eventId: expect.any(String) as string });
    expect(JSON.stringify(sub)).not.toContain('CONCLUIDO');
    const t = DEFAULT_TIMING;
    const carrying = viewAt(state, SUB, 10_100);
    expect(carrying).toMatchObject({
      phase: 'carrying',
      status: 'delivered',
      movement: { kind: 'carrying' },
    });
    expect(carrying.place).toEqual({ kind: 'deliver', agentKey: LEAD, seat: 'lead-frontend' });
    expect(carrying.balloon).toEqual({
      phase: 'carrying',
      projectDir: PROJECT,
      parent: 'lead-frontend',
    });
    const back = viewAt(state, SUB, 10_000 + t.carryMs + 100);
    expect(back).toMatchObject({
      phase: 'delivered',
      movement: { kind: 'returning' },
      place: { kind: 'desk' },
    });
    expect(viewAt(state, SUB, 10_000 + t.carryMs + t.returnMs + 100)).toMatchObject({
      phase: 'delivered',
      movement: { kind: 'none' },
    });
    expect(viewAt(state, SUB, 10_000 + t.carryMs + t.deliveredMs + 100)).toMatchObject({
      phase: 'idle',
      status: 'idle',
    });
    // The lead delivers to the TechLead room.
    const lead = reduceOffice(
      state,
      ev('agent_end', 20_000, {
        agent_id: LEAD,
        agent_type: 'lead-frontend',
        payload: { last_assistant_message: 'ok' },
      }),
    );
    expect(viewAt(lead, LEAD, 20_100).place).toEqual({
      kind: 'deliver',
      agentKey: 'main',
      seat: 'techlead',
    });
  });

  it('without a report: idle at the desk (C16); a report with no known caller is delivered in place', () => {
    const state = reduce([
      ...team(),
      ev('agent_end', 10_000, { agent_id: SUB, agent_type: 'frontend-ui' }),
    ]);
    expect(viewAt(state, SUB, 10_100)).toMatchObject({
      phase: 'idle',
      place: { kind: 'desk' },
      report: null,
    });
    const orphan = reduce([
      ev('agent_start', 0, { agent_id: SUB2, agent_type: 'backend-api' }),
      ev('agent_end', 1_000, {
        agent_id: SUB2,
        agent_type: 'backend-api',
        payload: { last_assistant_message: 'x' },
      }),
    ]);
    expect(viewAt(orphan, SUB2, 1_100)).toMatchObject({
      phase: 'delivered',
      place: { kind: 'desk' },
    });
    expect(viewAt(orphan, SUB2, 1_000 + DEFAULT_TIMING.deliveredMs + 1).phase).toBe('idle');
  });

  it('a visitor with a report carries it, hands it over and walks out (C17)', () => {
    const state = reduce([
      ...techleadStart(),
      ...delegate(2_000, undefined, undefined, SUB, 'general-purpose'),
      ev('agent_end', 5_000, {
        agent_id: SUB,
        agent_type: 'general-purpose',
        payload: { last_assistant_message: 'feito' },
      }),
    ]);
    const t = DEFAULT_TIMING;
    expect(viewAt(state, SUB, 5_100).place).toEqual({
      kind: 'deliver',
      agentKey: 'main',
      seat: 'techlead',
    });
    expect(viewAt(state, SUB, 5_000 + t.carryMs + 100).phase).toBe('delivered');
    expect(viewAt(state, SUB, 5_000 + t.carryMs + t.handoverMs + 100)).toMatchObject({
      phase: 'ended',
      place: { kind: 'door' },
    });
    const gone = viewAt(state, SUB, 5_000 + t.carryMs + t.handoverMs + t.leaveMs + 1);
    expect(gone).toMatchObject({ present: false, place: { kind: 'outside' }, status: 'idle' });
  });

  it('the internal agent of /compact ends without a start and never enters the scene', () => {
    const state = reduce([
      ...techleadStart(),
      ev('agent_end', 5_000, {
        agent_id: SUB,
        agent_type: '',
        payload: { last_assistant_message: 'resumo' },
      }),
    ]);
    const view = viewAt(state, SUB, 5_100);
    expect(view).toMatchObject({
      internal: true,
      inScene: false,
      place: { kind: 'hidden' },
      phase: 'ended',
    });
    expect(agentOf(state, SUB).startMs).toBeNull();
    expect(sessionAt(state, 5_100).internalAgents.map((a) => a.key)).toEqual([SUB]);
    const running = reduce([
      ...techleadStart(),
      ev('tool_start', 5_000, { agent_id: SUB, agent_type: '', tool: 'Read', tool_use_id: 'i' }),
    ]);
    expect(viewAt(running, SUB, 5_100)).toMatchObject({
      phase: 'tool',
      movement: { kind: 'none' },
      place: { kind: 'hidden' },
    });
  });
});

describe('notification', () => {
  it('permission_prompt: needs-you on the main thread unless another agent already waits for a permission', () => {
    const alone = reduce([
      ...techleadStart(),
      ev('notification', 2_000, {
        target: 'permission_prompt',
        payload: { notification_type: 'permission_prompt' },
      }),
    ]);
    expect(viewAt(alone, 'main', 2_100)).toMatchObject({ phase: 'needs-you', status: 'needs-you' });
    const withPending = reduce([
      ...team(),
      ev('permission_request', 4_000, {
        agent_id: SUB,
        agent_type: 'frontend-ui',
        tool: 'Bash',
        target: 'rm -rf dist',
      }),
      ev('notification', 4_100, { target: 'permission_prompt' }),
    ]);
    expect(viewAt(withPending, 'main', 4_200).phase).not.toBe('needs-you');
    expect(sessionAt(withPending, 4_200).needsYou.agentKeys).toEqual([SUB]);
    const onAgent = reduce([
      ...team(),
      ev('notification', 4_000, {
        agent_id: SUB,
        agent_type: 'frontend-ui',
        payload: { notification_type: 'permission_prompt' },
      }),
    ]);
    expect(viewAt(onAgent, SUB, 4_100).phase).toBe('needs-you');
  });

  it('idle_prompt: the main thread is idle (not an alert); other types change nothing', () => {
    const state = reduce([
      ...techleadStart(),
      ev('notification', 2_000, { target: 'idle_prompt' }),
    ]);
    expect(viewAt(state, 'main', 4_000)).toMatchObject({ phase: 'idle', needsYou: false });
    const other = reduce([
      ...techleadStart(),
      ev('notification', 2_000, { target: 'auth_success' }),
    ]);
    expect(viewAt(other, 'main', 4_000).phase).toBe('thinking');
  });
});

describe('permission_request', () => {
  const who = { agent_id: SUB, agent_type: 'frontend-ui' };
  const request = (): RedactedEvent[] => [
    ...team(),
    ev('tool_start', 4_000, { ...who, tool: 'Bash', target: 'rm -rf dist', tool_use_id: 'b' }),
    ev('permission_request', 4_010, { ...who, tool: 'Bash', target: 'rm -rf dist' }),
  ];

  it('needs you (over the tool) until the next step of the agent', () => {
    const state = reduce(request());
    const view = viewAt(state, SUB, 4_100);
    expect(view).toMatchObject({ phase: 'waiting-permission', status: 'needs-you' });
    expect(view.balloon).toMatchObject({ tool: 'Bash', target: 'rm -rf dist' });
    const usage = reduceOffice(
      state,
      ev('usage', 5_000, { source: 'transcript', agent_id: SUB, message_id: 'm' }),
    );
    expect(viewAt(usage, SUB, 5_100).status).toBe('needs-you');
    const ran = reduceOffice(
      state,
      ev('tool_end', 9_000, { ...who, tool: 'Bash', target: 'rm -rf dist', tool_use_id: 'b' }),
    );
    expect(viewAt(ran, SUB, 9_100).status).toBe('working');
  });

  it('is answered by approve/deny from the app (applied or delivered)', () => {
    for (const action of ['approve_once', 'approve_session', 'deny'] as const) {
      const state = reduceOffice(reduce(request()), act(action, 'delivered', 5_000, who));
      expect(viewAt(state, SUB, 5_100).status, action).toBe('working');
    }
    const queued = reduceOffice(reduce(request()), act('approve_once', 'queued', 5_000, who));
    expect(viewAt(queued, SUB, 5_100).status).toBe('needs-you');
  });
});

describe('stop', () => {
  it('ends the turn of the main thread: idle, session turn-ended, the next action wakes it', () => {
    const state = reduce([...techleadStart(), ev('stop', 2_000)]);
    expect(sessionOf(state).status).toBe('turn-ended');
    expect(viewAt(state, 'main', 2_100)).toMatchObject({ phase: 'idle', status: 'idle' });
    expect(sessionAt(state, 2_100).status).toBe('turn-ended');
    const next = reduceOffice(
      state,
      ev('tool_start', 3_000, { tool: 'Read', target: 'a', tool_use_id: 'r' }),
    );
    expect(sessionOf(next).status).toBe('active');
  });
});

describe('compact', () => {
  it('PreCompact → compacting until PostCompact; an SDK boundary until the next action', () => {
    const state = reduce([
      ...techleadStart(),
      ev('compact', 2_000, { hook_event_name: 'PreCompact' }),
    ]);
    expect(viewAt(state, 'main', 3_000)).toMatchObject({ phase: 'compacting', status: 'thinking' });
    const post = reduceOffice(state, ev('compact', 4_000, { hook_event_name: 'PostCompact' }));
    expect(viewAt(post, 'main', 4_100).phase).toBe('thinking');
    const sdk = reduce([...techleadStart(), ev('compact', 2_000, { source: 'sdk' })]);
    expect(viewAt(sdk, 'main', 3_000).phase).toBe('compacting');
    const next = reduceOffice(
      sdk,
      ev('tool_start', 4_000, { tool: 'Read', target: 'a', tool_use_id: 'r' }),
    );
    expect(viewAt(next, 'main', 4_100).phase).toBe('tool');
  });
});

describe('session_end', () => {
  it('everyone leaves in order subs → leads → TechLead, 300 ms apart (C18)', () => {
    const state = reduce([
      ...team(),
      ev('agent_start', 4_000, { agent_id: SUB2, agent_type: 'Explore' }),
      ev('session_end', 10_000),
    ]);
    const session = sessionOf(state);
    expect(session.status).toBe('ended');
    expect(session.endMs).toBe(T0 + 10_000);
    expect(agentOf(state, 'main')).toMatchObject({ lifecycle: 'ended', endMs: T0 + 10_000 });
    const order = [SUB, SUB2, LEAD, 'main'].map((k) => agentOf(state, k).exit);
    expect(order).toEqual([
      { atMs: T0 + 10_000, order: 0 },
      { atMs: T0 + 10_300, order: 1 },
      { atMs: T0 + 10_600, order: 2 },
      { atMs: T0 + 10_900, order: 3 },
    ]);
    expect(viewAt(state, 'main', 10_100)).toMatchObject({
      phase: 'idle',
      movement: { kind: 'none' },
    });
    expect(viewAt(state, 'main', 11_000)).toMatchObject({
      phase: 'ended',
      movement: { kind: 'leaving' },
    });
    expect(sessionAt(state, 10_000 + 900 + DEFAULT_TIMING.leaveMs).inScene).toEqual([]);
  });

  it('a session stopped by the user stays stopped', () => {
    const state = reduce([
      ...team(),
      act('stop_session', 'applied', 5_000),
      ev('session_end', 6_000),
    ]);
    expect(sessionOf(state).status).toBe('stopped');
  });
});

describe('usage', () => {
  const usage = {
    input_tokens: 2,
    output_tokens: 3,
    cache_creation_input_tokens: 5,
    cache_read_input_tokens: 7,
  };

  it('tokens are unavailable (null) until the first usage, then summed, deduplicated by message_id', () => {
    const base = reduce(team());
    expect(agentOf(base, SUB).counters.tokens).toBeNull();
    const state = reduceMany(base, [
      ev('usage', 4_000, { source: 'transcript', agent_id: SUB, message_id: 'msg_a', usage }),
      ev('usage', 4_001, { source: 'transcript', agent_id: SUB, message_id: 'msg_a', usage }),
      ev('usage', 4_002, { source: 'sdk', agent_id: SUB, message_id: 'msg_a', usage }),
      ev('usage', 4_003, { source: 'transcript', agent_id: SUB, message_id: 'msg_b', usage }),
      ev('usage', 4_004, { source: 'sdk', agent_id: SUB, usage }),
      ev('usage', 4_005, { source: 'sdk', agent_id: SUB }),
    ]);
    const counters = agentOf(state, SUB).counters;
    expect(counters.messages).toBe(4);
    expect(counters.tokens).toEqual({ input: 6, output: 9, cacheCreation: 15, cacheRead: 21 });
    expect(state.duplicates).toBe(2);
    expect(sessionAt(state, 5_000).totals.tokens).toEqual(counters.tokens);
    expect(sessionAt(base, 5_000).totals.tokens).toBeNull();
  });
});

describe('user_action', () => {
  const who = { agent_id: SUB, agent_type: 'frontend-ui' };

  it('message: queued counts, delivered reads for 2 s, failures leave the queue', () => {
    const state = reduce([
      ...team(),
      act('message', 'queued', 4_000, who),
      act('message', 'queued', 4_001, who),
      act('message', 'failed', 4_002, who),
      act('message', 'queued', 4_003, who),
      act('message', 'delivered', 5_000, who),
      act('message', 'unconfirmed', 5_001, who),
    ]);
    const sub = agentOf(state, SUB);
    expect(sub).toMatchObject({ messagesQueued: 1, messagesDelivered: 1 });
    expect(viewAt(state, SUB, 5_100)).toMatchObject({
      phase: 'reading-message',
      status: 'working',
    });
    expect(viewAt(state, SUB, 7_100).phase).toBe('thinking');
    expect(sessionAt(state, 5_100).messagesQueued).toBe(1);
    // App events are not activity of the agent (sleep is measured from its own events).
    expect(sub.lastEventMs).toBe(T0 + 3_100);
  });

  it('pause/resume: only applied changes the state', () => {
    const paused = reduce([
      ...team(),
      act('pause', 'queued', 4_000, who),
      act('pause', 'applied', 4_100, who),
    ]);
    expect(viewAt(paused, SUB, 4_200)).toMatchObject({
      phase: 'paused',
      status: 'paused',
      phaseSinceMs: T0 + 4_100,
    });
    const stillPaused = reduceOffice(paused, act('resume', 'queued', 5_000, who));
    expect(viewAt(stillPaused, SUB, 5_100).status).toBe('paused');
    const resumed = reduceOffice(paused, act('resume', 'applied', 5_000, who));
    expect(viewAt(resumed, SUB, 5_100).status).toBe('thinking');
  });

  it('stop_agent applied: stopped for good, open tools denied, later tools denied too', () => {
    const state = reduce([
      ...team(),
      ev('tool_start', 4_000, { ...who, tool: 'Read', target: 'a', tool_use_id: 'r1' }),
      act('stop_agent', 'queued', 4_050, who),
      ev('tool_start', 4_060, { ...who, tool: 'Read', target: 'b', tool_use_id: 'r2' }),
      act('stop_agent', 'applied', 4_100, who),
      ev('tool_start', 4_200, { ...who, tool: 'Read', target: 'c', tool_use_id: 'r3' }),
      ev('tool_start', 4_250, { ...who, tool: 'Read', target: 'd' }),
      act('pause', 'applied', 4_300, who),
    ]);
    const sub = agentOf(state, SUB);
    expect(sub.pendingTools).toEqual([]);
    expect(sub.deniedToolUseIds).toEqual(['r1', 'r2', 'r3']);
    expect(sub.counters.toolCalls).toBe(4);
    expect(viewAt(state, SUB, 4_400)).toMatchObject({ phase: 'stopped', status: 'stopped' });
    // A denied tool that ends after all is no longer denied.
    const ended = reduceOffice(
      state,
      ev('tool_end', 4_500, { ...who, tool: 'Read', target: 'a', tool_use_id: 'r1' }),
    );
    expect(agentOf(ended, SUB).deniedToolUseIds).toEqual(['r2', 'r3']);
    // After the end, the stopped agent leaves with the others; its status stays "stopped".
    const over = reduceMany(state, [ev('agent_end', 5_000, who), ev('session_end', 6_000)]);
    expect(viewAt(over, SUB, 6_100)).toMatchObject({ phase: 'ended', status: 'stopped' });
  });

  it('stop_session: queued → stopping; rejected cancels; applied stops every running agent', () => {
    const queued = reduce([...team(), act('stop_session', 'queued', 5_000)]);
    expect(sessionAt(queued, 5_100).status).toBe('stopping');
    const rejected = reduceOffice(queued, act('stop_session', 'rejected', 5_200));
    expect(sessionAt(rejected, 5_300).status).toBe('active');
    const applied = reduceOffice(queued, act('stop_session', 'applied', 6_000));
    expect(sessionOf(applied)).toMatchObject({ status: 'stopped', stopRequested: false });
    for (const key of ['main', LEAD, SUB])
      expect(viewAt(applied, key, 6_100).status, key).toBe('stopped');
    expect(sessionOf(applied).agentCalls).toEqual([]);
  });

  it('other actions do not change the scene; an action can create its target agent', () => {
    const state = reduce([
      ...team(),
      act('answer_question', 'applied', 4_000),
      act('set_permission_mode', 'applied', 4_001),
      act('message', 'queued', 4_002, { agent_id: SUB2, agent_type: 'backend-api' }),
      act('message', 'queued', 4_003, { agent_id: SUB, agent_type: 'frontend-ui' }),
    ]);
    expect(agentOf(state, SUB2)).toMatchObject({ agentType: 'backend-api', messagesQueued: 1 });
    // The main thread keeps delegating (its Agent call is still open): the actions did not touch it.
    expect(viewAt(state, 'main', 4_100).balloon).toMatchObject({ phase: 'tool', tool: 'Agent' });
    const learned = reduce([
      act('message', 'queued', 0, { agent_id: SUB }),
      act('pause', 'applied', 10, who),
    ]);
    expect(agentOf(learned, SUB).agentType).toBe('frontend-ui');
  });
});

describe('robustness', () => {
  it('an exact duplicate of event_id is ignored', () => {
    const start = ev('agent_start', 2_000, { agent_id: SUB, agent_type: 'frontend-ui' });
    const state = reduce([...techleadStart(), start, again(start)]);
    expect(state.duplicates).toBe(1);
    expect(sessionOf(state).duplicates).toBe(1);
    expect(agentOf(state, SUB).instance).toBe(1);
    const sessionDup = reduce([
      ev('session_start', 0),
      act('message', 'queued', 1, { session_id: 'other-session-1' }),
    ]);
    expect(sessionDup.sessionOrder).toEqual([SID, 'other-session-1']);
    const first = act('pause', 'applied', 0, { session_id: 'dup-session-01' });
    const dupFirst = reduceMany(createOfficeState(), [first, again(first)]);
    expect(dupFirst.duplicates).toBe(1);
  });

  it('ids that look like Object.prototype keys are plain keys', () => {
    const state = reduce([
      ev('agent_start', 0, { agent_id: '__proto__', agent_type: 'frontend-ui' }),
      ev('tool_start', 10, {
        agent_id: 'constructor',
        agent_type: 'backend-api',
        tool: 'Read',
        tool_use_id: 'constructor',
      }),
      ev('tool_end', 20, {
        agent_id: 'constructor',
        agent_type: 'backend-api',
        tool: 'Read',
        tool_use_id: 'toString',
      }),
    ]);
    expect(Object.getPrototypeOf(sessionOf(state).agents)).toBe(Object.prototype);
    expect(agentOf(state, '__proto__').identity).toMatchObject({ name: 'frontend-ui' });
    expect(agentOf(state, 'constructor').pendingTools).toHaveLength(1);
    expect(agentOf(state, 'constructor').closedEarly).toEqual(['toString']);
    const restored = JSON.parse(JSON.stringify(state)) as typeof state;
    expect(agentOf(restored, '__proto__').key).toBe('__proto__');
  });

  it('several sessions stay independent', () => {
    const other = 'other-session-2';
    const state = reduce([
      ...techleadStart(),
      ev('prompt', 5, { session_id: other, payload: { prompt: 'oi' } }),
    ]);
    expect(state.sessionOrder).toEqual([SID, other]);
    expect(agentOf(state, 'main').mainRole).toBe('techlead');
    expect(agentOf(state, 'main', other).mainRole).toBe('visitor');
  });

  it('an unparsable ts falls back to the last known instant instead of throwing', () => {
    const good = ev('session_start', 1_000);
    const bad = assumeRedacted({ ...ev('prompt', 2_000), ts: 'not-a-date' });
    const state = reduce([good, bad]);
    expect(sessionOf(state).lastEventMs).toBe(T0 + 1_000);
    const first = reduce([assumeRedacted({ ...ev('session_start', 0), ts: 'x' })]);
    expect(sessionOf(first).firstEventMs).toBe(0);
  });

  it('keeps the last instants monotonic with out-of-order events and fills a missing project_dir', () => {
    const state = reduce([
      ev('session_start', 5_000, { project_dir: null }),
      ev('prompt', 1_000, { payload: { prompt: '/techlead' } }),
      act('message', 'queued', 9_000),
    ]);
    const session = sessionOf(state);
    expect(session).toMatchObject({
      firstEventMs: T0 + 1_000,
      lastEventMs: T0 + 9_000,
      lastObservedMs: T0 + 5_000,
    });
    expect(session.projectDir).toBe(PROJECT);
    expect(iso(session.lastEventMs)).toBe('2026-10-27T12:00:09.000Z');
  });
});
