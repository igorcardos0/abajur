import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildSeekIndex,
  createOfficeState,
  createSnapshot,
  deriveAgentView,
  deriveSessionView,
  reduceAll,
  reduceMany,
  reduceOffice,
  restoreSnapshot,
  seek,
  type AgentState,
  type OfficeState,
} from './index.ts';
import { getOwn } from './records.ts';
import { deepFreeze, FIXTURES, loadFixture, type ExpectedAgent } from './test-utils/events.ts';

function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

function sorted(list: readonly string[]): string[] {
  return [...list].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function agentSummary(agent: AgentState): ExpectedAgent {
  const tokens = agent.counters.tokens;
  return {
    agent_id: agent.agentId,
    agent_type: agent.agentType,
    name: agent.identity.name ?? '',
    role: agent.identity.kind === 'team' ? agent.identity.role : 'visitor',
    parent: agent.parent.key,
    start: iso(agent.startMs) ?? '',
    end: iso(agent.endMs) ?? '',
    duration_ms: agent.startMs !== null && agent.endMs !== null ? agent.endMs - agent.startMs : -1,
    tool_calls: agent.counters.toolCalls,
    tool_errors: agent.counters.toolErrors,
    messages: agent.counters.messages,
    tokens: {
      input: tokens?.input ?? -1,
      output: tokens?.output ?? -1,
      cache_creation: tokens?.cacheCreation ?? -1,
      cache_read: tokens?.cacheRead ?? -1,
    },
    files_written: sorted(agent.counters.filesWritten),
    files_read: agent.counters.filesRead.length,
  };
}

describe.each(FIXTURES)('fixture %s', (name) => {
  const { events, expected } = loadFixture(name);
  const sid = expected.sessions[0] ?? '';

  it('plays to the end without throwing and matches every agent of the .expected.json', () => {
    const state = reduceAll(events);
    expect(state.events).toBe(expected.events - state.duplicates);
    const session = getOwn(state.sessions, sid);
    expect(session).toBeDefined();
    if (session === undefined) return;
    for (const [key, want] of Object.entries(expected.agents)) {
      const agent = getOwn(session.agents, key);
      expect(agent, key).toBeDefined();
      if (agent === undefined) continue;
      expect(agentSummary(agent), key).toEqual({
        ...want,
        files_written: sorted(want.files_written),
      });
      expect(agent.parent.source === 'unknown', key).toBe(key === 'main');
    }
    // Every non-internal agent of the state is in the expected list (no phantom agents).
    const visible = session.agentOrder.filter((k) => getOwn(session.agents, k)?.internal === false);
    expect(sorted(visible)).toEqual(sorted(Object.keys(expected.agents)));
  });

  it('ends the session, keeps internal agents out of the scene and denies the pending tool uses', () => {
    const state = reduceAll(events);
    const session = getOwn(state.sessions, sid);
    if (session === undefined) throw new Error('missing session');
    expect(session.status).toBe('ended');
    const lastMs = session.lastEventMs;
    const view = deriveSessionView(state, sid, lastMs);
    expect(view?.status).toBe('ended');
    // Internal agents (the /compact summarizer) stay in the state, never in the scene.
    for (const internal of expected.internal_agents) {
      const agent = getOwn(session.agents, internal.agent_id);
      expect(agent?.internal).toBe(true);
      expect(iso(agent?.endMs ?? null)).toBe(internal.end);
      const agentView = deriveAgentView(state, sid, internal.agent_id, lastMs);
      expect(agentView?.inScene).toBe(false);
      expect(agentView?.place).toEqual({ kind: 'hidden' });
    }
    expect(view?.internalAgents.map((a) => a.key)).toEqual(
      expected.internal_agents.map((a) => a.agent_id),
    );
    // Tools denied by stop_agent are listed as denied, never pending.
    for (const pending of expected.pending_tool_uses) {
      const agent = getOwn(session.agents, pending.agent);
      expect(agent?.deniedToolUseIds).toContain(pending.tool_use_id);
      expect(agent?.pendingTools.some((p) => p.toolUseId === pending.tool_use_id)).toBe(false);
    }
    // Every other tool call was closed.
    for (const key of session.agentOrder) {
      expect(getOwn(session.agents, key)?.pendingTools, key).toEqual([]);
    }
    expect(session.agentCalls).toEqual([]);
    // Totals of the session view.
    const totals = view?.totals;
    expect(totals?.agents).toBe(expected.totals.agents);
    expect(totals?.teamAgents).toBe(expected.totals.team_agents);
    expect(totals?.visitors).toBe(expected.totals.visitors);
    expect(totals?.toolCalls).toBe(expected.totals.tool_calls);
    expect(totals?.toolErrors).toBe(expected.totals.tool_errors);
    expect(totals?.tokens).toEqual({
      input: expected.totals.tokens.input,
      output: expected.totals.tokens.output,
      cacheCreation: expected.totals.tokens.cache_creation,
      cacheRead: expected.totals.tokens.cache_read,
    });
    // C18: some time after the end everyone has left.
    const later = deriveSessionView(state, sid, lastMs + 60_000);
    expect(later?.inScene).toEqual([]);
  });

  it('is pure: deep-frozen intermediate states reduce to the same result', () => {
    let frozen: OfficeState = deepFreeze(createOfficeState());
    for (const event of events) frozen = deepFreeze(reduceOffice(frozen, event));
    expect(frozen).toEqual(reduceAll(events));
  });

  it('is deterministic and idempotent for repeated events', () => {
    const once = reduceAll(events);
    expect(reduceAll(events)).toEqual(once);
    const twice = reduceMany(once, events);
    expect(twice.duplicates).toBe(once.duplicates + events.length);
    expect(twice.sessions).not.toBe(once.sessions);
    const s1 = getOwn(once.sessions, sid);
    const s2 = getOwn(twice.sessions, sid);
    expect(s2?.agents).toBe(s1?.agents);
  });

  it('property: seek(index, events, k) equals reduceAll(events.slice(0, k))', () => {
    const index = buildSeekIndex(events, { every: 250 });
    fc.assert(
      fc.property(fc.integer({ min: 0, max: events.length }), (k) => {
        expect(seek(index, events, k)).toEqual(reduceAll(events.slice(0, k)));
      }),
      { numRuns: 25, seed: 4242 },
    );
  });

  it('property: snapshot → JSON → restore → continue gives the same final state', () => {
    const final = reduceAll(events);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: events.length }), (k) => {
        const partial = reduceAll(events.slice(0, k));
        const json = JSON.stringify(createSnapshot(partial));
        const restored = restoreSnapshot(JSON.parse(json));
        expect(restored).toEqual(partial);
        expect(reduceMany(restored, events.slice(k))).toEqual(final);
      }),
      { numRuns: 15, seed: 777 },
    );
  });

  it('derives a view for every agent at every 50th event without throwing', () => {
    let state = createOfficeState();
    events.forEach((event, i) => {
      state = reduceOffice(state, event);
      if (i % 50 !== 0) return;
      const now = Date.parse(event.ts);
      const view = deriveSessionView(state, sid, now);
      expect(view).not.toBeNull();
      const count = view?.agents.length ?? 0;
      expect(count).toBeGreaterThan(0);
    });
  });
});
