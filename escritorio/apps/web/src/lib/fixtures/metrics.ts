// `getMetrics` of the fixture adapter: the pure metrics of @escritorio/core (docs/dados/metricas.md) mapped to the
// provisional `MetricsV0` of the IPC contract. `null` stays `null` ("indisponível"), never 0 and never an estimate.
import type { IpcOutput } from '@escritorio/contracts';
import {
  computeSessionMetrics,
  type AgentMetrics,
  type SessionMetrics,
  type TokenTotals,
} from '@escritorio/core';
import { trustRedacted } from '@escritorio/core/trusted';

import type { SessionRecord } from './world';

type MetricsV0 = IpcOutput<'getMetrics'>;
type Tokens = NonNullable<MetricsV0['tokens']>;

function tokensOf(totals: TokenTotals | null): Tokens | null {
  if (totals === null) return null;
  return {
    input: totals.input,
    output: totals.output,
    cacheCreation: totals.cache_creation,
    cacheRead: totals.cache_read,
  };
}

function addTokens(a: Tokens | null, b: Tokens | null): Tokens | null {
  if (a === null) return b;
  if (b === null) return a;
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheCreation: a.cacheCreation + b.cacheCreation,
    cacheRead: a.cacheRead + b.cacheRead,
  };
}

function agentType(agent: AgentMetrics): string | null {
  if (agent.agent_type !== null) return agent.agent_type;
  return agent.agent_id === null && agent.name === 'techlead' ? 'techlead' : null;
}

function agentEntry(agent: AgentMetrics): MetricsV0['agents'][number] {
  return {
    agentId: agent.agent_id,
    agentType: agentType(agent),
    durationMs: agent.duration_ms,
    tokens: tokensOf(agent.tokens),
    toolCalls: agent.tool_calls,
    errors: agent.tool_errors,
  };
}

const cache = new WeakMap<
  SessionRecord,
  { readonly length: number; readonly metrics: SessionMetrics | null }
>();

/** Core metrics of the events visible now, memoized per session and event count (21 thousand events take ~100 ms). */
export function sessionMetrics(session: SessionRecord): SessionMetrics | null {
  const length = session.timeline.length;
  const hit = cache.get(session);
  if (hit?.length === length) return hit.metrics;
  const metrics = length === 0 ? null : computeSessionMetrics(session.timeline.map((e) => trustRedacted(e, 'fixture')));
  cache.set(session, { length, metrics });
  return metrics;
}

const EMPTY = (scope: MetricsV0['scope'], id: string): MetricsV0 => ({
  version: 0,
  scope,
  id,
  from: null,
  to: null,
  durationMs: null,
  tokens: null,
  toolCalls: 0,
  errors: 0,
  agents: [],
});

export function sessionScope(session: SessionRecord): MetricsV0 {
  const metrics = sessionMetrics(session);
  if (metrics === null) return EMPTY('session', session.id);
  return {
    version: 0,
    scope: 'session',
    id: session.id,
    from: metrics.from,
    to: metrics.to,
    durationMs: metrics.duration_ms,
    tokens: tokensOf(metrics.totals.tokens),
    toolCalls: metrics.totals.tool_calls,
    errors: metrics.totals.tool_errors,
    agents: Object.values(metrics.agents).map(agentEntry),
  };
}

/** `undefined` = the session has no such agent. */
export function agentScope(session: SessionRecord, agentId: string | null): MetricsV0 | undefined {
  const metrics = sessionMetrics(session);
  const agent = metrics === null ? undefined : metrics.agents[agentId ?? 'main'];
  if (agent === undefined) return undefined;
  return {
    version: 0,
    scope: 'agent',
    id: agentId ?? 'main',
    from: agent.start,
    to: agent.end,
    durationMs: agent.duration_ms,
    tokens: tokensOf(agent.tokens),
    toolCalls: agent.tool_calls,
    errors: agent.tool_errors,
    agents: [agentEntry(agent)],
  };
}

/**
 * Project scope: the sessions are added up. `durationMs` is the time worked (sum of the sessions), and `agents` are grouped
 * by `agent_type` (`agentId: null`), because an agent id only exists inside one session.
 */
export function projectScope(projectId: string, sessions: readonly SessionRecord[]): MetricsV0 {
  const parts = sessions.map(sessionScope).filter((m) => m.from !== null);
  if (parts.length === 0) return EMPTY('project', projectId);
  let tokens: Tokens | null = null;
  let toolCalls = 0;
  let errors = 0;
  let durationMs = 0;
  let durationKnown = false;
  const byType = new Map<string | null, MetricsV0['agents'][number]>();
  for (const part of parts) {
    tokens = addTokens(tokens, part.tokens);
    toolCalls += part.toolCalls;
    errors += part.errors;
    if (part.durationMs !== null) {
      durationMs += part.durationMs;
      durationKnown = true;
    }
    for (const agent of part.agents) {
      const merged = byType.get(agent.agentType);
      byType.set(
        agent.agentType,
        merged === undefined
          ? { ...agent, agentId: null }
          : {
              agentId: null,
              agentType: agent.agentType,
              durationMs:
                merged.durationMs === null && agent.durationMs === null
                  ? null
                  : (merged.durationMs ?? 0) + (agent.durationMs ?? 0),
              tokens: addTokens(merged.tokens, agent.tokens),
              toolCalls: merged.toolCalls + agent.toolCalls,
              errors: merged.errors + agent.errors,
            },
      );
    }
  }
  const froms = parts.flatMap((p) => (p.from === null ? [] : [p.from])).sort();
  const tos = parts.flatMap((p) => (p.to === null ? [] : [p.to])).sort();
  return {
    version: 0,
    scope: 'project',
    id: projectId,
    from: froms[0] ?? null,
    to: tos.at(-1) ?? null,
    durationMs: durationKnown ? durationMs : null,
    tokens,
    toolCalls,
    errors,
    agents: [...byType.values()],
  };
}
