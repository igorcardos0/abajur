/**
 * The three versioned fixtures (tests/fixtures/events) against the ground truth of their `.expected.json`
 * (calculated by the generator from the simulation model, not from the events).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { NormalizedEvent } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';

import { assumeRedacted, type RedactedEvent } from '../ports.ts';
import {
  computeSessionMetrics,
  createMetricsAccumulator,
  type AgentMetrics,
  type SessionMetrics,
} from './index.ts';

function required(metrics: SessionMetrics | null): SessionMetrics {
  if (metrics === null) throw new Error('expected a session');
  return metrics;
}

const FIXTURES = join(import.meta.dirname, '../../../../tests/fixtures/events');
const NAMES = ['landing-pequena', 'produto-medio', 'com-erro-e-correcao'] as const;

interface ExpectedAgent {
  agent_id: string | null;
  agent_type: string | null;
  name: string;
  role: string;
  parent: string | null;
  start: string;
  end: string | null;
  duration_ms: number | null;
  tool_calls: number;
  tool_errors: number;
  messages: number;
  tokens: { input: number; output: number; cache_creation: number; cache_read: number } | null;
  files_written: string[];
  files_read: number;
}

interface Expected {
  events: number;
  kinds: Record<string, number>;
  sources: Record<string, number>;
  agents: Record<string, ExpectedAgent>;
  waves: {
    index: number;
    id: string;
    leads: string[];
    start: string;
    end: string;
    duration_ms: number;
  }[];
  corrections: { agent: string; agent_type: string; files: string[] }[];
  reverifications: { agent: string; agent_type: string; command: string }[];
  pending_tool_uses: { tool_use_id: string; agent: string; tool: string; reason: string }[];
  internal_agents: { agent_id: string; end: string }[];
  totals: {
    agents: number;
    team_agents: number;
    visitors: number;
    tool_calls: number;
    tool_errors: number;
    tokens: { input: number; output: number; cache_creation: number; cache_read: number } | null;
  };
}

function load(name: string): { events: RedactedEvent[]; expected: Expected } {
  const lines = readFileSync(join(FIXTURES, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line !== '');
  const events = lines.map((line) => assumeRedacted(JSON.parse(line) as NormalizedEvent));
  const expected = JSON.parse(
    readFileSync(join(FIXTURES, `${name}.expected.json`), 'utf8'),
  ) as Expected;
  return { events, expected };
}

/** Same fields the generator records for an agent (our result carries more). */
function expectedView(agent: AgentMetrics): ExpectedAgent {
  return {
    agent_id: agent.agent_id,
    agent_type: agent.agent_type,
    name: agent.name,
    role: agent.role,
    parent: agent.parent,
    start: agent.start,
    end: agent.end,
    duration_ms: agent.duration_ms,
    tool_calls: agent.tool_calls,
    tool_errors: agent.tool_errors,
    messages: agent.messages,
    tokens:
      agent.tokens === null
        ? null
        : {
            input: agent.tokens.input,
            output: agent.tokens.output,
            cache_creation: agent.tokens.cache_creation,
            cache_read: agent.tokens.cache_read,
          },
    files_written: agent.files_written,
    files_read: agent.files_read,
  };
}

describe.each(NAMES)('fixture %s', (name) => {
  const { events, expected } = load(name);
  const metrics = required(computeSessionMetrics(events));

  it('has a result', () => {
    expect(metrics).not.toBeNull();
    expect(metrics.session_id).toBeTruthy();
  });

  it('agents: every field of the expected.json', () => {
    expect(Object.keys(metrics.agents).sort()).toEqual(Object.keys(expected.agents).sort());
    for (const [key, agent] of Object.entries(expected.agents)) {
      const mine = metrics.agents[key];
      expect(mine, `agent ${key}`).toBeDefined();
      if (mine === undefined) throw new Error(`missing agent ${key}`);
      expect(expectedView(mine), `agent ${key} (${agent.name})`).toEqual(agent);
    }
  });

  it('waves: index, id, leads, start, end and duration', () => {
    expect(
      metrics.waves.map(({ index, id, leads, start, end, duration_ms }) => ({
        index,
        id,
        leads,
        start,
        end,
        duration_ms,
      })),
    ).toEqual(expected.waves);
  });

  it('corrections and reverifications', () => {
    expect(metrics.corrections).toEqual(expected.corrections);
    expect(metrics.reverifications).toEqual(expected.reverifications);
  });

  it('totals', () => {
    const { tokens, ...rest } = metrics.totals;
    const wanted = expected.totals;
    expect({
      agents: rest.agents,
      team_agents: rest.team_agents,
      visitors: rest.visitors,
      tool_calls: rest.tool_calls,
      tool_errors: rest.tool_errors,
    }).toEqual({
      agents: wanted.agents,
      team_agents: wanted.team_agents,
      visitors: wanted.visitors,
      tool_calls: wanted.tool_calls,
      tool_errors: wanted.tool_errors,
    });
    expect(
      tokens === null
        ? null
        : {
            input: tokens.input,
            output: tokens.output,
            cache_creation: tokens.cache_creation,
            cache_read: tokens.cache_read,
          },
    ).toEqual(wanted.tokens);
    expect(tokens?.total).toBe(
      (wanted.tokens?.input ?? 0) +
        (wanted.tokens?.output ?? 0) +
        (wanted.tokens?.cache_creation ?? 0) +
        (wanted.tokens?.cache_read ?? 0),
    );
  });

  it('kinds, sources and events: the expected.json counts the raw lines, M-12 counts after the dedup', () => {
    // The transcript repeats the same usage once per content block (the fixtures do it on purpose): metricas.md
    // convention 1 keeps one per message_id, the generator counts the lines of the file.
    const usageLines = events.filter((event) => event.kind === 'usage');
    const distinct = new Set(usageLines.map((event) => event.message_id ?? event.event_id)).size;
    const repeated = usageLines.length - distinct;
    expect(repeated).toBeGreaterThan(0);
    expect(usageLines.length).toBe(expected.kinds.usage);

    expect(metrics.events_by_kind).toEqual({ ...expected.kinds, usage: distinct });
    expect(metrics.events_by_source).toEqual({
      ...expected.sources,
      transcript: (expected.sources.transcript ?? 0) - repeated,
    });
    expect(metrics.events).toBe(expected.events - repeated);
    expect(Object.values(metrics.events_by_kind).reduce((a, b) => a + b, 0)).toBe(metrics.events);
  });

  it('internal agents and unfinished tool calls', () => {
    expect(metrics.internal_agents).toEqual(expected.internal_agents);
    expect(metrics.unfinished_tool_calls).toBe(expected.pending_tool_uses.length);
  });

  it('a session that ended is not active; the totals add up the agents', () => {
    expect(metrics.active).toBe(false);
    const agents = Object.values(metrics.agents);
    expect(metrics.totals.tool_calls).toBe(
      agents.reduce((sum, agent) => sum + agent.tool_calls, 0),
    );
    expect(metrics.totals.tokens_coverage).toBe(
      agents.filter((agent) => agent.tokens !== null).length / agents.length,
    );
  });

  it('the incremental accumulator gives the same result as the one-shot function', () => {
    const accumulator = createMetricsAccumulator();
    accumulator.addAll(events);
    expect(accumulator.snapshot()).toEqual(metrics);
  });

  it('usage lines that arrive late (after the following events) give the same numbers (metricas.md §8, case 2)', () => {
    const inOrder = events.filter((event) => event.kind !== 'usage');
    const usage = events.filter((event) => event.kind === 'usage');
    const late = createMetricsAccumulator();
    late.addAll([...inOrder, ...usage]);
    const result = required(late.snapshot());
    expect(result.totals).toEqual(metrics.totals);
    expect(result.waves).toEqual(metrics.waves);
    for (const [key, agent] of Object.entries(metrics.agents)) {
      expect(result.agents[key]?.tokens).toEqual(agent.tokens);
      expect(result.agents[key]?.messages).toEqual(agent.messages);
      expect(result.agents[key]?.tool_calls).toEqual(agent.tool_calls);
    }
  });
});

describe('fixture values written in docs/dados/metricas.md §7', () => {
  it('landing-pequena: 11 agents, 380 calls, 1 error, tokens, 3 waves, no correction or reverification', () => {
    const metrics = required(computeSessionMetrics(load('landing-pequena').events));
    expect(metrics.totals).toMatchObject({
      agents: 11,
      team_agents: 10,
      visitors: 1,
      tool_calls: 380,
      tool_errors: 1,
      tokens: { input: 1160, output: 212_895, cache_creation: 548_939, cache_read: 16_352_443 },
    });
    expect(metrics.waves.map((wave) => wave.id)).toEqual(['O1', 'O2', 'O3']);
    expect(metrics.corrections).toEqual([]);
    expect(metrics.reverifications).toEqual([]);
    expect(metrics.events_by_kind.usage).toBe(
      load('landing-pequena').events.filter((event) => event.kind === 'usage').length - 54,
    );
  });

  it('produto-medio: 4 waves, one correction by lead-backend in 1 file, no reverification', () => {
    const metrics = required(computeSessionMetrics(load('produto-medio').events));
    expect(metrics.waves).toHaveLength(4);
    expect(metrics.corrections).toHaveLength(1);
    expect(metrics.corrections[0]).toMatchObject({ agent_type: 'lead-backend' });
    expect(metrics.corrections[0]?.files).toHaveLength(1);
    expect(metrics.reverifications).toEqual([]);
    expect(metrics.internal_agents).toHaveLength(1);
  });

  it('com-erro-e-correcao: 14 agents, 4 waves, 2 corrections, 3 reverifications', () => {
    const metrics = required(computeSessionMetrics(load('com-erro-e-correcao').events));
    expect(metrics.totals.agents).toBe(14);
    expect(metrics.waves).toHaveLength(4);
    expect(metrics.corrections.map((c) => [c.agent_type, c.files.length])).toEqual([
      ['lead-backend', 2],
      ['lead-frontend', 5],
    ]);
    expect(metrics.reverifications).toHaveLength(3);
  });
});

describe('fixture numbers written in docs/dados/metricas.md §7 (events in the file and after the dedup)', () => {
  it.each([
    ['landing-pequena', 1182, 54],
    ['produto-medio', 4445, 150],
    ['com-erro-e-correcao', 1623, 77],
  ] as const)(
    '%s: %i events in the file, %i repeated usage lines dropped',
    (name, inFile, repeated) => {
      const { events } = load(name);
      expect(events).toHaveLength(inFile);
      const metrics = required(computeSessionMetrics(events));
      expect(metrics.events).toBe(inFile - repeated);
      expect(metrics.events_by_kind.usage).toBe(
        events.filter((event) => event.kind === 'usage').length - repeated,
      );
    },
  );

  it('the repeated usage lines never add tokens: re-adding the whole file changes nothing', () => {
    const { events } = load('landing-pequena');
    const once = required(computeSessionMetrics(events));
    const twice = required(computeSessionMetrics([...events, ...events]));
    expect(twice.totals).toEqual(once.totals);
    expect(twice.events).toBe(once.events);
  });

  it('lead rounds: lead-frontend and lead-qa ran twice in com-erro-e-correcao', () => {
    const metrics = required(computeSessionMetrics(load('com-erro-e-correcao').events));
    expect(metrics.lead_runs).toEqual({ 'lead-backend': 1, 'lead-frontend': 2, 'lead-qa': 2 });
  });
});

describe('fixtures: extensions of the definition (checked against the raw events)', () => {
  const { events } = load('com-erro-e-correcao');
  const metrics = required(computeSessionMetrics(events));

  it('tasks: one per Agent call, with the protocol id, the executor and the duration seen by the caller', () => {
    const calls = events.filter((event) => event.kind === 'tool_start' && event.tool === 'Agent');
    expect(metrics.tasks).toHaveLength(calls.length);
    const first = metrics.tasks[0];
    expect(first).toMatchObject({
      task_id: 'O1-BE-01',
      level: 'lead',
      caller: 'main',
      status: 'completed',
    });
    expect(first?.executor).toBeTruthy();
    expect(first?.duration_ms).toBeGreaterThan(0);
    expect(metrics.tasks.every((task) => task.task_id !== null)).toBe(true);
    expect(new Set(metrics.tasks.map((task) => task.level))).toEqual(new Set(['lead', 'sub']));
  });

  it('stopped agent: stopped_by_user and the denied call is unfinished, not an error', () => {
    const stopped = Object.values(metrics.agents).filter((agent) => agent.stopped_by_user);
    expect(stopped.map((agent) => agent.agent_type)).toEqual(['frontend-performance-seo']);
    expect(metrics.unfinished_tool_calls).toBe(1);
    expect(metrics.user_actions.stop_agent).toEqual({ applied: 1, queued: 1 });
  });

  it('critical path of a wave ends at the agent that held it', () => {
    const wave = metrics.waves[0];
    expect(wave?.critical_lead).toBe('lead-backend');
    expect(wave?.critical_path[0]).toBe(metrics.tasks[0]?.executor);
    expect(wave?.critical_path.length).toBeGreaterThanOrEqual(2);
  });

  it('rankings are sorted by value descending with a stable tie-break and limited', () => {
    for (const list of Object.values(metrics.bottlenecks)) {
      expect(list.length).toBeLessThanOrEqual(10);
      for (let index = 1; index < list.length; index++) {
        const a = list[index - 1];
        const b = list[index];
        expect((a?.value ?? 0) >= (b?.value ?? 0)).toBe(true);
      }
    }
    expect(
      computeSessionMetrics(events, { rankingSize: 2 })?.bottlenecks.slowest_tools,
    ).toHaveLength(2);
  });
});
