import { IPC_CONTRACT, IPC_METHOD_NAMES, type NormalizedEvent } from '@escritorio/contracts';
import { OFFICE_STATE_VERSION } from '@escritorio/core';
import { afterEach, describe, expect, it } from 'vitest';

import type { FixtureApi } from './types';
import {
  createTestApi,
  expectedOf,
  FIXTURE_NAMES,
  loadFixtureEvents,
  type FixtureName,
} from './testing';

const apis: FixtureApi[] = [];
function make(options: Parameters<typeof createTestApi>[0] = {}) {
  const test = createTestApi(options);
  apis.push(test.api);
  return test;
}
afterEach(() => {
  for (const api of apis.splice(0)) api.fixture.dispose();
});

async function unwrap<T>(
  promise: Promise<{ ok: true; data: T } | { ok: false; error: { code: string } }>,
): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(`unexpected problem ${result.error.code}`);
  return result.data;
}

describe('the adapter implements the whole contract', () => {
  it('has every method of IPC_CONTRACT and nothing else', () => {
    const { api } = make();
    for (const name of IPC_METHOD_NAMES) expect(typeof api[name], name).toBe('function');
    expect(Object.keys(api).sort()).toEqual([...IPC_METHOD_NAMES, 'fixture'].sort());
  });

  it('refuses a wrong input with VALIDATION_FAILED and a catalog problem, for every invoke method', async () => {
    const { api } = make();
    for (const name of IPC_METHOD_NAMES) {
      if (IPC_CONTRACT[name].kind !== 'invoke') continue;
      const call = api[name] as unknown as (
        input?: unknown,
      ) => Promise<{ ok: boolean; error?: { code: string; status: number; errors?: unknown[] } }>;
      const result = await call({ unexpected: 1 });
      expect(result.ok, name).toBe(false);
      expect(result.error?.code, name).toBe('VALIDATION_FAILED');
      expect(result.error?.status, name).toBe(400);
      expect(result.error?.errors?.length, name).toBeGreaterThan(0);
    }
  });

  it('subscribe methods return an unsubscribe function', () => {
    const { api } = make();
    for (const name of IPC_METHOD_NAMES) {
      if (IPC_CONTRACT[name].kind !== 'subscribe') continue;
      const off = (api[name] as unknown as (listener: () => void) => () => void)(() => undefined);
      expect(typeof off, name).toBe('function');
      off();
    }
  });
});

describe('projects and sessions', () => {
  it('lists the three demo projects, one live, one that needs you, one ended', async () => {
    const { api } = make({ speed: 30, liveStartEvents: 150 });
    const projects = await unwrap(api.listProjects({}));
    expect(projects.items.map((p) => p.name).sort()).toEqual([
      'Bistrô Ponto',
      'Café Aurora',
      'Clínica Patas',
    ]);
    expect(projects.nextCursor).toBeNull();
    for (const p of projects.items) expect(p.sessionCount).toBe(1);

    const sessions = await unwrap(api.listSessions({}));
    const byStatus = Object.fromEntries(sessions.items.map((s) => [s.status, s]));
    expect(byStatus.active?.activeAgents).toBeGreaterThan(0);
    expect(byStatus.waiting_user?.needsAttention).toBe(true);
    expect(byStatus.ended?.activeAgents).toBe(0);

    const onlyEnded = await unwrap(api.listSessions({ status: 'ended' }));
    expect(onlyEnded.items).toHaveLength(1);
    const ofProject = await unwrap(
      api.listSessions({ projectId: projects.items[0]?.projectId ?? '' }),
    );
    expect(ofProject.items).toHaveLength(1);
  });

  it('pages the sessions with a cursor', async () => {
    const { api } = make();
    const first = await unwrap(api.listSessions({ limit: 2 }));
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await unwrap(api.listSessions({ limit: 2, cursor: first.nextCursor ?? '' }));
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    const bad = await api.listSessions({ cursor: 'zzz' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });
});

describe('timeline', () => {
  it.each(FIXTURE_NAMES)(
    '%s: pages through every event, in order, once',
    async (name: FixtureName) => {
      const { api } = make();
      const expected = expectedOf(name);
      const sessionId = expected.sessions[0] ?? '';
      const all: NormalizedEvent[] = [];
      let cursor: string | undefined;
      do {
        const page = await unwrap(
          api.getSessionTimeline({
            sessionId,
            limit: 200,
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        all.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      expect(all).toHaveLength(expected.events);
      expect(new Set(all.map((e) => e.event_id)).size).toBe(expected.events);
      for (let i = 1; i < all.length; i += 1) {
        expect(Date.parse(all[i]?.ts ?? '')).toBeGreaterThanOrEqual(
          Date.parse(all[i - 1]?.ts ?? ''),
        );
      }
      const kinds = Object.fromEntries(Object.entries(expected.kinds).filter(([, n]) => n > 0));
      const counted: Record<string, number> = {};
      for (const e of all) counted[e.kind] = (counted[e.kind] ?? 0) + 1;
      expect(counted).toEqual(kinds);
    },
  );

  it('filters by kind, agent and time, and refuses an unknown session', async () => {
    const { api } = make();
    const expected = expectedOf('landing-pequena');
    const sessionId = expected.sessions[0] ?? '';
    const errors = await unwrap(api.getSessionTimeline({ sessionId, kinds: ['tool_error'] }));
    expect(errors.items).toHaveLength(expected.kinds.tool_error ?? -1);

    const main = await unwrap(api.getSessionTimeline({ sessionId, agentId: null, limit: 200 }));
    expect(main.items.length).toBeGreaterThan(0);
    expect(main.items.every((e) => e.agent_id === undefined)).toBe(true);

    const agentId = Object.values(expected.agents).find((a) => a.agent_id !== null)?.agent_id ?? '';
    const sub = await unwrap(api.getSessionTimeline({ sessionId, agentId, limit: 200 }));
    expect(sub.items.every((e) => e.agent_id === agentId)).toBe(true);

    const window = await unwrap(
      api.getSessionTimeline({
        sessionId,
        from: '2026-10-19T12:10:00.000Z',
        to: '2026-10-19T12:20:00.000Z',
        limit: 200,
      }),
    );
    expect(window.items.length).toBeGreaterThan(0);
    for (const e of window.items) {
      expect(e.ts >= '2026-10-19T12:10:00.000Z' && e.ts <= '2026-10-19T12:20:00.000Z').toBe(true);
    }

    expect(await api.getSessionTimeline({ sessionId: 'nao-existe-123' })).toMatchObject({
      ok: false,
      error: { code: 'SESSION_NOT_FOUND', status: 404 },
    });
  });

  it('an empty session has an empty page and unavailable metrics', async () => {
    const { api } = make({ scenario: { emptySession: true } });
    const page = await unwrap(api.getSessionTimeline({ sessionId: 'empty-0000-session' }));
    expect(page).toEqual({ items: [], nextCursor: null });
    const metrics = await unwrap(
      api.getMetrics({ scope: 'session', sessionId: 'empty-0000-session' }),
    );
    expect(metrics).toMatchObject({
      durationMs: null,
      tokens: null,
      toolCalls: 0,
      errors: 0,
      agents: [],
    });
  });
});

describe('replay snapshots', () => {
  it('gives the office-state every N events, versioned, and only reduces as far as the page needs', async () => {
    const { api } = make({ snapshotEvery: 500 });
    const sessionId = expectedOf('produto-medio').sessions[0] ?? '';
    const first = await unwrap(api.getReplaySnapshots({ sessionId, limit: 2 }));
    expect(first.items.map((s) => s.seq)).toEqual([500, 1000]);
    expect(first.nextCursor).not.toBeNull();
    for (const s of first.items) {
      expect(s.stateVersion).toBe(OFFICE_STATE_VERSION);
      expect(s.state).toMatchObject({ format: 'escritorio.office-state', position: s.seq });
    }
    const all = await unwrap(api.getReplaySnapshots({ sessionId, limit: 200 }));
    expect(all.items).toHaveLength(Math.floor(4445 / 500));
    expect(all.items[0]?.eventId).toBe(first.items[0]?.eventId);
  });
});

describe('metrics', () => {
  it.each(FIXTURE_NAMES)(
    '%s: session metrics equal the expected.json',
    async (name: FixtureName) => {
      const { api } = make();
      const expected = expectedOf(name);
      const sessionId = expected.sessions[0] ?? '';
      const metrics = await unwrap(api.getMetrics({ scope: 'session', sessionId }));
      expect(metrics.version).toBe(0);
      expect(metrics.from).toBe(expected.first_ts);
      expect(metrics.to).toBe(expected.last_ts);
      expect(metrics.durationMs).toBe(Date.parse(expected.last_ts) - Date.parse(expected.first_ts));
      expect(metrics.toolCalls).toBe(expected.totals.tool_calls);
      expect(metrics.errors).toBe(expected.totals.tool_errors);
      expect(metrics.tokens).toEqual({
        input: expected.totals.tokens?.input,
        output: expected.totals.tokens?.output,
        cacheCreation: expected.totals.tokens?.cache_creation,
        cacheRead: expected.totals.tokens?.cache_read,
      });
      expect(metrics.agents).toHaveLength(expected.totals.agents);
      for (const [key, agent] of Object.entries(expected.agents)) {
        const got = metrics.agents.find((a) => a.agentId === (key === 'main' ? null : key));
        expect(got, key).toBeDefined();
        expect(got?.durationMs, key).toBe(agent.duration_ms);
        expect(got?.toolCalls, key).toBe(agent.tool_calls);
        expect(got?.errors, key).toBe(agent.tool_errors);
        expect(got?.tokens, key).toEqual(
          agent.tokens === null
            ? null
            : {
                input: agent.tokens.input,
                output: agent.tokens.output,
                cacheCreation: agent.tokens.cache_creation,
                cacheRead: agent.tokens.cache_read,
              },
        );
      }
    },
  );

  it('project scope adds up the sessions of the project; agent scope is one agent', async () => {
    const { api } = make();
    const expected = expectedOf('com-erro-e-correcao');
    const projects = await unwrap(api.listProjects({}));
    const project = projects.items.find((p) => p.name === 'Clínica Patas');
    const metrics = await unwrap(
      api.getMetrics({ scope: 'project', projectId: project?.projectId ?? '' }),
    );
    expect(metrics).toMatchObject({
      scope: 'project',
      toolCalls: expected.totals.tool_calls,
      errors: expected.totals.tool_errors,
    });
    expect(metrics.durationMs).toBe(Date.parse(expected.last_ts) - Date.parse(expected.first_ts));
    expect(metrics.agents.every((a) => a.agentId === null)).toBe(true);

    const sessionId = expected.sessions[0] ?? '';
    const agent = Object.values(expected.agents).find((a) => a.agent_id !== null);
    const one = await unwrap(
      api.getMetrics({ scope: 'agent', sessionId, agentId: agent?.agent_id ?? '' }),
    );
    expect(one).toMatchObject({
      scope: 'agent',
      toolCalls: agent?.tool_calls,
      durationMs: agent?.duration_ms,
    });
    expect(
      await api.getMetrics({ scope: 'agent', sessionId, agentId: 'nao-existe' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(
      await api.getMetrics({ scope: 'project', projectId: '018f0000-0000-7000-8000-000000000000' }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('metrics of the live session grow with the events shown (partial, never invented)', async () => {
    const { api, clock } = make({ speed: 60, liveStartEvents: 300 });
    await api.fixture.ready();
    const sessionId = expectedOf('produto-medio').sessions[0] ?? '';
    const before = await unwrap(api.getMetrics({ scope: 'session', sessionId }));
    await clock.advance(120_000);
    const after = await unwrap(api.getMetrics({ scope: 'session', sessionId }));
    expect(after.toolCalls).toBeGreaterThan(before.toolCalls);
    expect(Date.parse(after.to ?? '')).toBeGreaterThan(Date.parse(before.to ?? ''));
  });
});

describe('board and report', () => {
  it('the board comes from the last write of docs/techlead/status.md, as plain markdown', async () => {
    const { api } = make();
    const sessionId = expectedOf('produto-medio').sessions[0] ?? '';
    const board = await unwrap(api.getSessionBoard({ sessionId }));
    expect(board).toMatchObject({
      outcome: 'available',
      relativePath: 'docs/techlead/status.md',
      truncated: false,
    });
    if (board.outcome === 'available') {
      expect(board.markdown).toContain('status.md');
      expect(board.relativePath?.startsWith('/')).toBe(false);
    }
  });

  it('the report of an agent is its last assistant message; the main thread and unknown agents are handled', async () => {
    const { api } = make();
    const expected = expectedOf('produto-medio');
    const sessionId = expected.sessions[0] ?? '';
    const lead = Object.values(expected.agents).find((a) => a.agent_type === 'lead-backend');
    const report = await unwrap(api.getAgentReport({ sessionId, agentId: lead?.agent_id ?? '' }));
    expect(report).toMatchObject({
      outcome: 'available',
      source: 'last_assistant_message',
      relativePath: null,
    });
    expect(await api.getAgentReport({ sessionId, agentId: 'nao-existe' })).toMatchObject({
      ok: false,
      error: { code: 'AGENT_NOT_FOUND' },
    });
    const main = await unwrap(api.getAgentReport({ sessionId, agentId: null }));
    expect(['available', 'unavailable']).toContain(main.outcome);
  });

  it('events of the fixtures are never rewritten by the adapter', async () => {
    const { api } = make();
    const expected = expectedOf('landing-pequena');
    const sessionId = expected.sessions[0] ?? '';
    const [original] = await loadFixtureEvents('landing-pequena');
    const page = await unwrap(api.getSessionTimeline({ sessionId, limit: 1 }));
    expect(page.items[0]).toEqual(original);
  });
});
