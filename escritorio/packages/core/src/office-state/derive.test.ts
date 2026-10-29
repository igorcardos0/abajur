import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIMING,
  deriveAgentView,
  deriveSessionView,
  reduceMany,
  reduceOffice,
} from './index.ts';
import { act, ev, SID, T0 } from './test-utils/events.ts';
import {
  agentOf,
  delegate,
  reduce,
  sessionAt,
  techleadStart,
  viewAt,
} from './test-utils/office.ts';

const LEAD = 'a1111111111111111';
const SUB = 'a2222222222222222';
const VIS = 'a3333333333333333';

function office() {
  return reduce([
    ...techleadStart(),
    ...delegate(2_000, undefined, undefined, LEAD, 'lead-frontend', 'tl'),
    ...delegate(3_000, LEAD, 'lead-frontend', SUB, 'frontend-ui', 'ts'),
    ev('agent_start', 3_500, { agent_id: VIS, agent_type: 'Explore' }),
  ]);
}

describe('deriveAgentView / deriveSessionView', () => {
  it('returns null for an unknown session or agent', () => {
    const state = office();
    expect(deriveAgentView(state, 'missing-session', 'main', T0)).toBeNull();
    expect(deriveAgentView(state, SID, 'a0000000000000000', T0)).toBeNull();
    expect(deriveSessionView(state, 'missing-session', T0)).toBeNull();
  });

  it('lists agents in hierarchy order with status counts, active agents and totals', () => {
    const state = office();
    const view = sessionAt(state, 4_000);
    expect(view.agents.map((a) => a.key)).toEqual(['main', LEAD, SUB, VIS]);
    expect(view.inScene).toEqual(['main', LEAD, SUB, VIS]);
    expect(view.activeAgents).toBe(4);
    expect(view.statusCounts).toMatchObject({ working: 2, thinking: 2, 'needs-you': 0 });
    expect(view.totals).toMatchObject({
      agents: 4,
      teamAgents: 3,
      visitors: 1,
      toolCalls: 2,
      tokens: null,
    });
    expect(view.status).toBe('active');
    expect(view.inactive).toBe(false);
  });

  it('puts a second TechLead instance with the team, not first', () => {
    const state = reduceOffice(
      office(),
      ev('agent_start', 4_000, { agent_id: 'a7777777777777777', agent_type: 'techlead' }),
    );
    const keys = sessionAt(state, 4_100).agents.map((a) => a.key);
    expect(keys[0]).toBe('main');
    expect(keys[1]).toBe('a7777777777777777');
  });

  it('sleeps after 5 min without events of the agent, never with an open tool', () => {
    const s = reduceOffice(
      reduceOffice(office(), ev('stop', 4_000)),
      ev('tool_end', 4_100, {
        agent_id: LEAD,
        agent_type: 'lead-frontend',
        tool: 'Agent',
        target: 'frontend-ui',
        tool_use_id: 'ts',
      }),
    );
    const later = 4_100 + DEFAULT_TIMING.sleepAfterMs + 10;
    expect(viewAt(s, LEAD, later)).toMatchObject({
      phase: 'sleeping',
      status: 'idle',
      phaseSinceMs: T0 + 4_100 + DEFAULT_TIMING.sleepAfterMs,
    });
    // The main thread is idle (turn ended) but still delegating to the lead: it does not sleep.
    expect(viewAt(s, 'main', later).phase).toBe('tool');
    const idle = reduceOffice(
      s,
      ev('tool_end', 4_200, { tool: 'Agent', target: 'lead-frontend', tool_use_id: 'tl' }),
    );
    expect(viewAt(idle, 'main', 4_000 + DEFAULT_TIMING.sleepAfterMs + 300).phase).toBe('sleeping');
    const compacting = reduceOffice(idle, ev('compact', 5_000, { hook_event_name: 'PreCompact' }));
    expect(viewAt(compacting, 'main', 5_000 + DEFAULT_TIMING.sleepAfterMs + 1).phase).toBe(
      'sleeping',
    );
  });

  it('a session without events for 10 min empties the office in C18 order', () => {
    const state = reduceOffice(
      office(),
      ev('agent_end', 3_600, { agent_id: VIS, agent_type: 'Explore' }),
    );
    const base = 3_600 + DEFAULT_TIMING.sessionIdleMs;
    const view = sessionAt(state, base + 100);
    expect(view.inactive).toBe(true);
    // The visitor already left on its own; SUB leaves first, then the lead, the TechLead last.
    expect(viewAt(state, SUB, base + 100)).toMatchObject({
      phase: 'ended',
      movement: { kind: 'leaving', sinceMs: T0 + base },
    });
    expect(viewAt(state, LEAD, base + 100).movement.kind).toBe('none');
    expect(viewAt(state, LEAD, base + 400).movement).toMatchObject({
      kind: 'leaving',
      sinceMs: T0 + base + 300,
    });
    expect(viewAt(state, 'main', base + 700).movement).toMatchObject({ sinceMs: T0 + base + 600 });
    expect(sessionAt(state, base + 600 + DEFAULT_TIMING.leaveMs).inScene).toEqual([]);
    // Any new event wakes the office.
    const woke = reduceOffice(
      state,
      ev('tool_start', base + 1_000, { tool: 'Read', target: 'a', tool_use_id: 'r' }),
    );
    expect(sessionAt(woke, base + 1_100).inScene).toContain(SUB);
  });

  it('a session with only app events measures inactivity from them', () => {
    const state = reduce([
      act('message', 'queued', 0, { agent_id: SUB, agent_type: 'frontend-ui' }),
    ]);
    expect(sessionAt(state, DEFAULT_TIMING.sessionIdleMs + 1).inactive).toBe(true);
    expect(viewAt(state, SUB, DEFAULT_TIMING.sessionIdleMs + 1).phase).toBe('ended');
  });

  it('the duration and the parent name come from the state', () => {
    const state = reduceOffice(
      office(),
      ev('agent_end', 9_000, { agent_id: SUB, agent_type: 'frontend-ui' }),
    );
    const view = viewAt(state, SUB, 9_100);
    expect(view.durationMs).toBe(9_000 - 3_100);
    expect(view.parent.name).toBe('lead-frontend');
    expect(viewAt(state, 'main', 9_100).parent).toEqual({
      key: null,
      source: 'unknown',
      name: null,
    });
    expect(agentOf(state, VIS).identity).toMatchObject({ kind: 'visitor', reason: 'builtin' });
  });

  it('a report to a sub (not a lead) walks to the sub wherever it is', () => {
    const state = reduceMany(office(), [
      ev('agent_start', 5_000, {
        agent_id: 'a8888888888888888',
        agent_type: 'Plan',
        parent_agent_id: SUB,
      }),
      ev('agent_end', 6_000, {
        agent_id: 'a8888888888888888',
        agent_type: 'Plan',
        payload: { last_assistant_message: 'ok' },
      }),
      ev('agent_end', 6_100, {
        agent_id: 'a9999999999999999',
        agent_type: 'Plan',
        parent_agent_id: 'a0000000000000000',
        payload: { last_assistant_message: 'ok' },
      }),
    ]);
    expect(viewAt(state, 'a8888888888888888', 6_100).place).toEqual({
      kind: 'deliver',
      agentKey: SUB,
      seat: null,
    });
    expect(viewAt(state, 'a9999999999999999', 6_200).place).toEqual({
      kind: 'deliver',
      agentKey: 'a0000000000000000',
      seat: null,
    });
  });

  it('thinking starts after the last transient overlay', () => {
    const state = reduce([
      ...techleadStart(),
      ev('tool_start', 2_000, { tool: 'Read', target: 'a', tool_use_id: 'r' }),
      ev('tool_error', 2_100, { tool: 'Read', target: 'a', tool_use_id: 'r' }),
    ]);
    expect(viewAt(state, 'main', 9_000)).toMatchObject({
      phase: 'thinking',
      phaseSinceMs: T0 + 2_100 + DEFAULT_TIMING.toolErrorMs,
    });
    const delivered = reduceOffice(state, act('message', 'delivered', 20_000));
    expect(viewAt(delivered, 'main', 30_000).phaseSinceMs).toBe(T0 + 22_000);
  });
});

describe('R29: waiting for the team', () => {
  it('an agent whose turn ended while a child launched in the background is busy shows thinking, then sleeps', () => {
    // The TechLead launches the lead in the background: the Agent call returns at once and its turn ends.
    let s = reduceOffice(
      reduce([...techleadStart()]),
      ev('tool_start', 1_000, { tool: 'Agent', target: 'lead-frontend', tool_use_id: 'bg' }),
    );
    s = reduceOffice(
      s,
      ev('tool_end', 1_100, { tool: 'Agent', target: 'lead-frontend', tool_use_id: 'bg' }),
    );
    s = reduceOffice(s, ev('agent_start', 1_200, { agent_id: LEAD, agent_type: 'lead-frontend' }));
    s = reduceOffice(s, ev('stop', 1_300));
    s = reduceOffice(
      s,
      ev('tool_start', 60_000, {
        agent_id: LEAD,
        agent_type: 'lead-frontend',
        tool: 'Read',
        tool_use_id: 'r1',
      }),
    );
    expect(viewAt(s, 'main', 61_000)).toMatchObject({ phase: 'thinking', status: 'thinking' });
    // The lead ends: the TechLead is idle again.
    const done = reduceOffice(
      s,
      ev('agent_end', 62_000, { agent_id: LEAD, agent_type: 'lead-frontend' }),
    );
    expect(viewAt(done, 'main', 63_000).status).toBe('idle');
  });
});
