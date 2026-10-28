import { METRICS_VERSION as CORE_METRICS_VERSION } from '@escritorio/core';
import { IPC_CONTRACT, MetricsV1Schema } from '@escritorio/contracts';
import { METRICS_VERSION as DB_METRICS_VERSION } from '@escritorio/db';
import { describe, expect, it } from 'vitest';

import { toMetricsV0, toMetricsV1, toSessionSummary, toTargetState } from './mappers.ts';
import {
  agentMetricsDb,
  openAgentMetricsDb,
  projectMetricsDb,
  sessionMetricsDb,
} from './mappers.test-fixtures.ts';
import { AGENT, SESSION, sessionRow } from './test-support.ts';

describe('toMetricsV1 (snake_case db -> camelCase contract)', () => {
  it.each([
    ['session', sessionMetricsDb],
    ['project', projectMetricsDb],
    ['agent', agentMetricsDb],
  ] as const)('%s scope passes the contract', (_scope, db) => {
    const v1 = toMetricsV1(db);
    expect(MetricsV1Schema.safeParse(v1).error).toBeUndefined();
    expect(JSON.stringify(v1)).not.toMatch(
      /"(?:duration_ms|tool_calls|session_id|cache_read|agent_type|user_wait_ms)":/,
    );
  });

  it('converts field names, keeps data keys and drops prototype names', () => {
    const v1 = toMetricsV1(sessionMetricsDb);
    if (v1.scope !== 'session') throw new Error('scope');
    expect(Object.keys(v1.agents)).toEqual(['a7ef54b8dcf846b4e']);
    expect(v1.eventsByKind.tool_start).toBe(12);
    const agent = v1.agents.a7ef54b8dcf846b4e;
    expect(agent?.byTool.Bash).toEqual({ calls: 3, errors: 1, totalMs: 900, maxMs: 500 });
    expect(agent?.byModel['claude-opus-5-5']).toEqual({
      input: 1,
      output: 2,
      cacheCreation: 3,
      cacheRead: 4,
      total: 10,
    });
    expect(v1.bottlenecks.slowestAgents[0]?.detail).toEqual({
      agentType: 'backend-api',
      userWaitMs: 0,
    });
    expect(v1.freshness).toEqual({
      metricsVersion: 2,
      computedMs: 1_700_000_000_000,
      throughSeq: 40,
      stale: false,
    });
    expect(v1.userActions).toEqual({ message: { queued: 1, delivered: 1 } });
  });

  it('an open agent keeps the partial duration and the open marker (P-8): same number, same shape', () => {
    const v1 = toMetricsV1(openAgentMetricsDb);
    expect(MetricsV1Schema.safeParse(v1).error).toBeUndefined();
    if (v1.scope !== 'agent') throw new Error('scope');
    expect(v1).toMatchObject({ open: true, end: null, durationMs: 4_900, elapsedMs: 4_900 });
    // the obsolete v0 shape carries the same partial number (its `to` is null: the agent is still running)
    expect(toMetricsV0(v1)).toMatchObject({ scope: 'agent', to: null, durationMs: 4_900 });
    // a closed agent is untouched: duration is end - start and there is no elapsed time
    const closed = toMetricsV1(agentMetricsDb);
    expect(closed).toMatchObject({ open: false, durationMs: 1_800_000, elapsedMs: null });
  });

  it('caps long lists so a big session stays valid', () => {
    const many = Array.from({ length: 1_500 }, (_, i) => ({
      ...(sessionMetricsDb.scope === 'session' ? sessionMetricsDb.tasks[0] : undefined),
      task_key: `t${String(i)}`,
    }));
    const db = { ...sessionMetricsDb, tasks: many } as typeof sessionMetricsDb;
    const v1 = toMetricsV1(db);
    expect(v1.scope === 'session' ? v1.tasks.length : 0).toBe(1_000);
    expect(MetricsV1Schema.safeParse(v1).success).toBe(true);
  });
});

describe('toMetricsV0 (obsolete shape derived from v1)', () => {
  it('session: totals and one entry per agent', () => {
    const v0 = toMetricsV0(toMetricsV1(sessionMetricsDb));
    expect(IPC_CONTRACT.getMetrics.output.safeParse(v0).success).toBe(true);
    expect(v0).toMatchObject({
      version: 0,
      scope: 'session',
      id: SESSION,
      durationMs: 1_800_000,
      toolCalls: 12,
      errors: 1,
    });
    expect(v0.tokens).toEqual({ input: 1, output: 2, cacheCreation: 3, cacheRead: 4 });
    expect(v0.agents).toEqual([
      {
        agentId: AGENT,
        agentType: 'backend-api',
        durationMs: 1_800_000,
        tokens: v0.tokens,
        toolCalls: 12,
        errors: 1,
      },
    ]);
  });

  it('project: rounds the duration and leaves agents empty (no invented numbers)', () => {
    const v0 = toMetricsV0(toMetricsV1(projectMetricsDb));
    expect(IPC_CONTRACT.getMetrics.output.safeParse(v0).success).toBe(true);
    expect(v0.durationMs).toBe(1_800_000);
    expect(v0.agents).toEqual([]);
  });

  it('agent: itself as the only entry', () => {
    const v0 = toMetricsV0(toMetricsV1(agentMetricsDb));
    expect(IPC_CONTRACT.getMetrics.output.safeParse(v0).success).toBe(true);
    expect(v0.id).toBe(AGENT);
    expect(v0.agents).toHaveLength(1);
  });
});

describe('toSessionSummary', () => {
  it('copies the v1.2 fields, dedupes and caps agent types at 33', () => {
    const types = Array.from({ length: 40 }, (_, i) => `t${String(i % 35)}`);
    const s = toSessionSummary(sessionRow({ activeAgentTypes: ['a', 'a', ...types] }));
    expect(s.activeAgentTypes).toHaveLength(33);
    expect(new Set(s.activeAgentTypes).size).toBe(33);
    expect(s.eventCount).toBe(12);
    expect(IPC_CONTRACT.getSession.output.safeParse(s).success).toBe(true);
  });
});

describe('toTargetState (L-06)', () => {
  const now = 1_000_000;
  const base = { target: { sessionId: SESSION, agentId: AGENT }, queued: 1 };
  it('stopped wins, a pause in the past is running', () => {
    expect(
      toTargetState({ ...base, pausedUntil: now + 1, stoppedAt: '2026-10-28T00:00:00.000Z' }, now)
        .state,
    ).toBe('stopped');
    expect(toTargetState({ ...base, pausedUntil: now + 1, stoppedAt: null }, now)).toMatchObject({
      state: 'paused',
      pausedUntil: new Date(now + 1).toISOString(),
    });
    expect(toTargetState({ ...base, pausedUntil: now, stoppedAt: null }, now)).toMatchObject({
      state: 'running',
      pausedUntil: null,
    });
  });
});

describe('metrics definition version (metricas.md §9)', () => {
  // The desktop is the one package that depends on both implementations, so the parity test lives here.
  it('packages/core and packages/db implement the same version (2: partial duration of an open agent, P-8)', () => {
    expect(CORE_METRICS_VERSION).toBe(DB_METRICS_VERSION);
    expect(DB_METRICS_VERSION).toBe(2);
  });
});
