import type { NormalizedEvent } from '@escritorio/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { RedactedEvent } from '../ports.ts';
import { assumeRedacted } from '../trusted.ts';
import {
  computeMetricsBySession,
  computeSessionMetrics,
  createMetricsAccumulator,
  normalizePath,
  percentile,
  rollupByAgentType,
  type AgentMetrics,
  type SessionMetrics,
} from './index.ts';

const SESSION = 'sess-0000-1111-2222';
const PROJECT = 'C:\\Users\\usuario\\projetos\\loja';

let counter = 0;
const eventId = (): string => `00000000-0000-7000-8000-${String(++counter).padStart(12, '0')}`;

/** Instants of a made-up session: seconds after a fixed start. */
const at = (seconds: number): string =>
  new Date(Date.UTC(2026, 9, 21, 13, 0, 0) + seconds * 1000).toISOString();

type Extra = Record<string, unknown>;

function ev(kind: NormalizedEvent['kind'], seconds: number, extra: Extra = {}): RedactedEvent {
  const base = {
    event_id: eventId(),
    schema_version: 1,
    source: 'hook',
    session_id: SESSION,
    project_dir: PROJECT,
    ts: at(seconds),
    redact_version: 'test',
    payload: {},
    kind,
  };
  return assumeRedacted({ ...base, ...extra } as NormalizedEvent);
}

const sub = (id: string, type: string, extra: Extra = {}): Extra => ({
  agent_id: id,
  agent_type: type,
  ...extra,
});

function start(seconds: number, id: string, type: string, extra: Extra = {}): RedactedEvent {
  return ev('agent_start', seconds, sub(id, type, extra));
}
function stop(seconds: number, id: string, type: string): RedactedEvent {
  return ev('agent_end', seconds, sub(id, type));
}
function usage(
  seconds: number,
  messageId: string | undefined,
  extra: Extra = {},
  tokens = 10,
): RedactedEvent {
  return ev('usage', seconds, {
    source: 'transcript',
    ...(messageId !== undefined && { message_id: messageId }),
    usage: {
      input_tokens: 1,
      output_tokens: tokens,
      cache_creation_input_tokens: 2,
      cache_read_input_tokens: 100,
      model: 'm1',
    },
    ...extra,
  });
}
function call(
  seconds: number,
  id: string,
  tool: string,
  target: string | undefined,
  who: Extra = {},
): RedactedEvent {
  return ev('tool_start', seconds, {
    tool_use_id: id,
    tool,
    ...(target !== undefined && { target }),
    ...who,
  });
}
function done(
  seconds: number,
  id: string,
  tool: string,
  target: string | undefined,
  who: Extra = {},
  kind: 'tool_end' | 'tool_error' = 'tool_end',
  extra: Extra = {},
): RedactedEvent {
  return ev(kind, seconds, {
    tool_use_id: id,
    tool,
    ...(target !== undefined && { target }),
    ...who,
    ...extra,
  });
}
function action(seconds: number, name: string, outcome: string, who: Extra = {}): RedactedEvent {
  return ev('user_action', seconds, {
    source: 'app',
    action: name,
    outcome,
    confirmation: 'none',
    ...who,
  });
}

function metricsOf(
  events: RedactedEvent[],
  options?: Parameters<typeof computeSessionMetrics>[1],
): SessionMetrics {
  const result = computeSessionMetrics(events, options);
  if (result === null) throw new Error('expected a session');
  return result;
}

describe('input: only RedactedEvent (SR-066)', () => {
  it('does not compile with a raw NormalizedEvent', () => {
    const raw = { kind: 'stop' } as unknown as NormalizedEvent;
    // @ts-expect-error a NormalizedEvent that did not go through redact is not accepted by the metrics
    const rejected = (): unknown => computeSessionMetrics([raw]);
    // @ts-expect-error neither by the incremental form
    const rejectedAdd = (): unknown => createMetricsAccumulator().add(raw);
    expect(rejected).toBeTypeOf('function');
    expect(rejectedAdd).toBeTypeOf('function');
  });
});

describe('sessions', () => {
  it('has no result for no events', () => {
    expect(computeSessionMetrics([])).toBeNull();
    expect(computeMetricsBySession([])).toEqual([]);
    expect(createMetricsAccumulator().snapshot()).toBeNull();
  });

  it('rejects an event of another session in the same accumulator and splits by session otherwise', () => {
    const other = ev('stop', 5, { session_id: 'other-session-9999' });
    expect(() => computeSessionMetrics([ev('stop', 1), other])).toThrow(RangeError);
    const both = computeMetricsBySession([other, ev('stop', 1)]);
    expect(both.map((metrics) => metrics.session_id)).toEqual([SESSION, 'other-session-9999']);
  });

  it('fails loudly on a malformed timestamp instead of inventing a duration', () => {
    expect(() => computeSessionMetrics([ev('stop', 1, { ts: 'ontem' })])).toThrow(
      /invalid timestamp/,
    );
  });

  it('M-02: from, to and duration use every event, the app ones included; ends only with session_end', () => {
    const open = metricsOf([
      ev('session_start', 0),
      ev('stop', 10),
      action(25, 'message', 'queued'),
    ]);
    expect(open).toMatchObject({ from: at(0), to: at(25), duration_ms: 25_000, active: true });
    const closed = metricsOf([ev('session_start', 0), ev('session_end', 9)]);
    expect(closed.active).toBe(false);
  });

  it('is idempotent: the same batch twice gives the same metrics (metricas.md §8, case 1)', () => {
    const batch = [
      ev('session_start', 0),
      call(1, 'toolu_1', 'Read', 'a.ts'),
      done(2, 'toolu_1', 'Read', 'a.ts', {}, 'tool_end', { duration_ms: 100 }),
      usage(3, 'msg_1'),
      ev('session_end', 9),
    ];
    expect(metricsOf([...batch, ...batch])).toEqual(metricsOf(batch));
  });
});

describe('M-01 agent duration, start and end (2.1)', () => {
  it('main thread: first session_start to last session_end; the others: agent_start to agent_end', () => {
    const metrics = metricsOf([
      ev('session_start', 0),
      ev('prompt', 1, { payload: { prompt: '/techlead faz um site' } }),
      start(10, 'a1', 'lead-backend'),
      stop(70, 'a1', 'lead-backend'),
      ev('session_end', 100),
    ]);
    expect(metrics.agents.main).toMatchObject({
      name: 'techlead',
      role: 'techlead',
      area: 'techlead',
      agent_id: null,
      agent_type: null,
      start: at(0),
      end: at(100),
      duration_ms: 100_000,
      open: false,
      elapsed_ms: null,
      start_inferred: false,
    });
    expect(metrics.agents.a1).toMatchObject({
      name: 'lead-backend',
      role: 'lead',
      area: 'backend',
      start: at(10),
      end: at(70),
      duration_ms: 60_000,
    });
  });

  it('an agent without agent_end is open: partial duration (as_of - start), marked open, until the last event or as_of', () => {
    const events = [ev('session_start', 0), start(10, 'a1', 'frontend-ui'), ev('stop', 40)];
    const metrics = metricsOf(events);
    expect(metrics.agents.a1).toMatchObject({
      open: true,
      end: null,
      duration_ms: 30_000,
      elapsed_ms: 30_000,
    });
    expect(metrics.agents.main).toMatchObject({ open: true, duration_ms: 40_000 });
    const later = metricsOf(events, { asOf: at(100) });
    expect(later.agents.a1).toMatchObject({ duration_ms: 90_000, elapsed_ms: 90_000 });
    expect(metrics.active).toBe(true);
  });

  it('an as_of before the start never gives a negative partial duration (clamped at 0)', () => {
    const metrics = metricsOf([ev('session_start', 0), start(10, 'a1', 'frontend-ui')], {
      asOf: at(5),
    });
    expect(metrics.agents.a1).toMatchObject({ open: true, duration_ms: 0, elapsed_ms: 0 });
  });

  it('without agent_start the start is the first event, marked as inferred', () => {
    const metrics = metricsOf([
      call(5, 'toolu_1', 'Read', 'a.ts', sub('a1', 'frontend-ui')),
      stop(9, 'a1', 'frontend-ui'),
    ]);
    expect(metrics.agents.a1).toMatchObject({
      start: at(5),
      start_inferred: true,
      duration_ms: 4000,
    });
  });

  it('a main thread that is not the techlead is a visitor called "main"', () => {
    const metrics = metricsOf([
      ev('session_start', 0),
      ev('prompt', 1, { payload: { prompt: 'olá' } }),
    ]);
    expect(metrics.agents.main).toMatchObject({ name: 'main', role: 'visitor', area: null });
    expect(metrics.totals).toMatchObject({ agents: 1, team_agents: 0, visitors: 1 });
  });

  it('the main thread is also the techlead when an event carries agent_type "techlead"', () => {
    const metrics = metricsOf([ev('stop', 1, { agent_type: 'techlead' })]);
    expect(metrics.agents.main).toMatchObject({ role: 'techlead', agent_type: null });
  });

  it('a visitor outside the catalog is a visitor with its own type as name', () => {
    const metrics = metricsOf([
      start(1, 'v1', 'general-purpose'),
      stop(5, 'v1', 'general-purpose'),
    ]);
    expect(metrics.agents.v1).toMatchObject({
      role: 'visitor',
      area: null,
      name: 'general-purpose',
    });
  });

  it('the /compact summarizer (agent_type "" without agent_start) is internal: out of the agents, listed apart', () => {
    const metrics = metricsOf([
      ev('session_start', 0),
      usage(2, 'msg_x', sub('i1', '')),
      call(3, 'toolu_9', 'Read', 'x', sub('i1', '')),
      ev('agent_end', 4, sub('i1', '')),
    ]);
    expect(Object.keys(metrics.agents)).toEqual(['main']);
    expect(metrics.internal_agents).toEqual([{ agent_id: 'i1', end: at(4) }]);
    expect(metrics.totals).toMatchObject({ agents: 1, tool_calls: 0, tokens: null });
    expect(metrics.unfinished_tool_calls).toBe(0);
    expect(metrics.events).toBe(4); // every event still counts as an event (M-12)
  });

  it('M-01 hierarchy: parent from the Agent tool_end, else from parent_agent_id, never itself', () => {
    const metrics = metricsOf([
      call(1, 'toolu_a', 'Agent', 'lead-backend'),
      start(2, 'a1', 'lead-backend'),
      done(30, 'toolu_a', 'Agent', 'lead-backend', {}, 'tool_end', { spawned_agent_id: 'a1' }),
      start(5, 'a2', 'backend-api', { parent_agent_id: 'a1' }),
      start(6, 'a3', 'backend-dados-cache', { parent_agent_id: 'a3' }),
    ]);
    expect(metrics.agents.a1?.parent).toBe('main');
    expect(metrics.agents.a2?.parent).toBe('a1');
    expect(metrics.agents.a3?.parent).toBeNull();
    expect(metrics.agents.main?.parent).toBeNull();
  });

  it('orders the agents by start and key, not by arrival', () => {
    const metrics = metricsOf([
      start(9, 'b', 'frontend-ui'),
      start(2, 'z', 'frontend-ui'),
      start(2, 'a', 'frontend-ui'),
    ]);
    expect(Object.keys(metrics.agents)).toEqual(['a', 'z', 'b']);
  });

  it('keeps hostile keys as data: an agent_id "__proto__" does not touch the prototype', () => {
    const metrics = metricsOf([
      start(1, '__proto__', 'frontend-ui'),
      call(2, 'toolu_1', '__proto__', undefined, sub('__proto__', 'frontend-ui')),
    ]);
    expect(Object.hasOwn(metrics.agents, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(metrics.agents)).toBe(Object.prototype);
    expect(Object.hasOwn(metrics.agents.__proto__?.by_tool ?? {}, '__proto__')).toBe(true);
  });
});

describe('M-05 tokens, M-06 messages', () => {
  it('unavailable is null, never zero', () => {
    const metrics = metricsOf([
      ev('session_start', 0),
      call(1, 'toolu_1', 'Read', 'a'),
      ev('session_end', 3),
    ]);
    const main = metrics.agents.main;
    expect(main).toMatchObject({ tokens: null, tokens_subtree: null, messages: 0 });
    expect(metrics.totals).toMatchObject({ tokens: null, tokens_coverage: 0 });
    expect(metrics.totals.tokens_by_model).toEqual({});
  });

  it('counts a message once even when its usage appears once per content block', () => {
    const metrics = metricsOf([
      usage(1, 'msg_1'),
      usage(1.1, 'msg_1'),
      usage(1.2, 'msg_1'),
      usage(2, 'msg_2', {}, 20),
    ]);
    expect(metrics.agents.main).toMatchObject({
      messages: 2,
      tokens: { input: 2, output: 30, cache_creation: 4, cache_read: 200, total: 236 },
    });
    expect(metrics.events_by_kind.usage).toBe(2);
  });

  it('a usage without message_id counts each time', () => {
    const metrics = metricsOf([usage(1, undefined), usage(2, undefined)]);
    expect(metrics.agents.main).toMatchObject({
      messages: 2,
      tokens: { output: 20, total: 226 },
    });
  });

  it('subtree: the agent plus all its descendants, only those that have tokens', () => {
    const metrics = metricsOf([
      start(1, 'lead', 'lead-backend', { parent_agent_id: 'root' }),
      start(2, 'sub1', 'backend-api', { parent_agent_id: 'lead' }),
      start(3, 'sub2', 'backend-dados-cache', { parent_agent_id: 'lead' }),
      start(4, 'deep', 'dados-modelagem', { parent_agent_id: 'sub2' }),
      usage(5, 'm1', sub('sub1', 'backend-api')),
      usage(6, 'm2', sub('deep', 'dados-modelagem'), 30),
    ]);
    expect(metrics.agents.lead).toMatchObject({ tokens: null });
    expect(metrics.agents.lead?.tokens_subtree?.output).toBe(40);
    expect(metrics.agents.sub2).toMatchObject({ tokens: null });
    expect(metrics.agents.sub2?.tokens_subtree?.output).toBe(30);
    expect(metrics.agents.sub1?.tokens_subtree?.output).toBe(10);
    expect(metrics.totals.tokens?.output).toBe(40);
    expect(metrics.totals.tokens_coverage).toBe(2 / 4); // sub1 and deep, out of lead, sub1, sub2 and deep
  });

  it('survives a parent cycle without looping', () => {
    const metrics = metricsOf([
      start(1, 'a', 'frontend-ui', { parent_agent_id: 'b' }),
      start(2, 'b', 'frontend-ui', { parent_agent_id: 'a' }),
      usage(3, 'm1', sub('a', 'frontend-ui')),
    ]);
    expect(metrics.agents.a?.tokens_subtree).not.toBeNull();
  });

  it('groups the totals by model, "desconhecido" when the model is missing', () => {
    const noModel = usage(2, 'm2', {
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    });
    const metrics = metricsOf([usage(1, 'm1'), noModel]);
    expect(Object.keys(metrics.totals.tokens_by_model)).toEqual(['desconhecido', 'm1']);
    expect(metrics.totals.tokens_by_model.desconhecido?.total).toBe(2);
  });
});

describe('M-07 actions, M-08 errors, M-09 time in tools', () => {
  const events = [
    call(1, 't1', 'Read', 'a.ts'),
    done(2, 't1', 'Read', 'a.ts', {}, 'tool_end', { duration_ms: 100 }),
    call(3, 't2', 'Bash', 'pnpm test'),
    done(5, 't2', 'Bash', 'pnpm test', {}, 'tool_error', {
      duration_ms: 2000,
      payload: { is_interrupt: true },
    }),
    call(6, 't3', 'mcp__github__issue', undefined),
    done(7, 't3', 'mcp__github__issue', undefined),
    ev('question', 8, { tool_use_id: 't4', tool: 'AskUserQuestion', target: 'Qual?' }),
    done(9, 't4', 'AskUserQuestion', 'Qual?'),
    call(10, 't5', 'CronCreate', undefined),
  ];
  const main = metricsOf(events).agents.main;

  it('tool_calls = tool_start + question; errors = tool_error; the rate is a plain ratio', () => {
    expect(main).toMatchObject({ tool_calls: 5, tool_errors: 1, interrupts: 1, error_rate: 1 / 5 });
  });

  it('by_tool: calls, errors and the durations (null when no event of the tool has one)', () => {
    expect(main?.by_tool.Read).toEqual({ calls: 1, errors: 0, total_ms: 100, max_ms: 100 });
    expect(main?.by_tool.Bash).toEqual({ calls: 1, errors: 1, total_ms: 2000, max_ms: 2000 });
    expect(main?.by_tool.mcp__github__issue).toEqual({
      calls: 1,
      errors: 0,
      total_ms: null,
      max_ms: null,
    });
  });

  it('by_category follows the fixed table', () => {
    expect(main?.by_category).toEqual({ leitura: 1, comando: 1, mcp: 1, interacao: 1, outras: 1 });
  });

  it('tool_ms sums tool_end and tool_error; null without any duration', () => {
    expect(main?.tool_ms).toBe(2100);
    expect(
      metricsOf([call(1, 'x', 'Read', 'a'), done(2, 'x', 'Read', 'a')]).agents.main?.tool_ms,
    ).toBeNull();
  });

  it('error_rate is null without calls', () => {
    expect(metricsOf([ev('stop', 1)]).agents.main?.error_rate).toBeNull();
  });

  it('files: distinct targets by the path convention, the stored value untouched', () => {
    const metrics = metricsOf([
      done(1, 'w1', 'Write', 'C:\\Proj\\SRC\\a.ts'),
      done(2, 'w2', 'Edit', 'c:/proj/src/a.ts'),
      done(3, 'w3', 'NotebookEdit', 'C:\\Proj\\b.ipynb'),
      done(4, 'w4', 'MultiEdit', 'C:\\Proj\\ignored.ts'),
      done(5, 'r1', 'Read', 'C:\\Proj\\x.ts'),
      done(6, 'r2', 'Read', 'c:/proj/X.ts'),
      done(7, 'r3', 'Read', undefined),
      call(8, 'w5', 'Write', 'C:\\Proj\\started-only.ts'),
    ]).agents.main;
    expect(metrics?.files_written).toEqual(['C:\\Proj\\SRC\\a.ts', 'C:\\Proj\\b.ipynb']);
    expect(metrics?.files_read).toBe(1);
    expect(normalizePath('C:\\Proj\\Dir\\')).toBe('c:/proj/dir');
  });

  it('unfinished calls: started with an id and never closed; a denied call is not an error', () => {
    const metrics = metricsOf([
      call(1, 'denied', 'Read', 'a', sub('a1', 'frontend-ui')),
      call(2, 'ok', 'Read', 'a'),
      done(3, 'ok', 'Read', 'a'),
      call(4, 'no-id-never-closed', 'Read', 'a'),
    ]);
    expect(metrics.unfinished_tool_calls).toBe(2);
    expect(metrics.totals.tool_errors).toBe(0);
  });
});

describe('M-10 user waits and pauses, M-11 gaps', () => {
  it('a question waits until the end of the same tool_use_id; a permission until the next end of the same agent', () => {
    const who = sub('a1', 'frontend-ui');
    const metrics = metricsOf([
      start(0, 'a1', 'frontend-ui'),
      ev('question', 10, { ...who, tool_use_id: 'q1', tool: 'AskUserQuestion' }),
      done(40, 'q1', 'AskUserQuestion', undefined, who),
      call(50, 'b1', 'Bash', 'rm x', who),
      ev('permission_request', 51, who),
      done(61, 'b1', 'Bash', 'rm x', who),
    ]);
    expect(metrics.agents.a1).toMatchObject({
      user_wait_ms: 40_000,
      user_waits: 2,
      open_waits: 0,
    });
    expect(metrics.totals.user_wait_ms).toBe(40_000);
    expect(metrics.bottlenecks.most_waiting[0]).toMatchObject({ key: 'a1', value: 40_000 });
  });

  it('waits that never close are counted apart and stay out of the sum', () => {
    const who = sub('a1', 'frontend-ui');
    const metrics = metricsOf([
      ev('question', 10, { ...who, tool_use_id: 'q1', tool: 'AskUserQuestion' }),
      ev('question', 11, { ...who, tool: 'AskUserQuestion' }),
      ev('permission_request', 12, who),
    ]);
    expect(metrics.agents.a1).toMatchObject({ user_wait_ms: 0, user_waits: 0, open_waits: 3 });
  });

  it('pause to resume of the target agent only, applied outcomes only; stop marks the agent', () => {
    const who = sub('a1', 'frontend-ui');
    const metrics = metricsOf([
      start(0, 'a1', 'frontend-ui'),
      start(0, 'a2', 'frontend-ui'),
      action(10, 'pause', 'queued', who),
      action(11, 'pause', 'applied', who),
      action(21, 'resume', 'applied', { agent_id: 'a2' }),
      action(31, 'resume', 'applied', who),
      action(40, 'pause', 'applied', who),
      action(50, 'stop_agent', 'queued', who),
      action(51, 'stop_agent', 'applied', who),
      action(52, 'stop_session', 'applied'),
    ]);
    expect(metrics.agents.a1).toMatchObject({ paused_ms: 20_000, stopped_by_user: true });
    expect(metrics.agents.a2).toMatchObject({ paused_ms: 0, stopped_by_user: false });
    expect(metrics.agents.main).toBeUndefined(); // user actions are not activity of the agent
    expect(metrics.user_actions.pause).toEqual({ applied: 2, queued: 1 });
  });

  it('M-16: user actions by action and outcome, and the delivered/queued ratio of messages', () => {
    const metrics = metricsOf([
      action(1, 'message', 'queued'),
      action(2, 'message', 'queued'),
      action(3, 'message', 'delivered'),
      action(4, 'approve_once', 'applied'),
    ]);
    expect(metrics.user_actions).toEqual({
      approve_once: { applied: 1 },
      message: { delivered: 1, queued: 2 },
    });
    expect(metrics.messages_delivered_ratio).toBe(0.5);
    expect(metricsOf([ev('stop', 1)]).messages_delivered_ratio).toBeNull();
    expect(metricsOf([ev('stop', 1)]).user_actions).toEqual({});
  });

  it('the largest silence between two events of the agent, with its edges; fewer than two events: null', () => {
    const who = sub('a1', 'frontend-ui');
    const metrics = metricsOf([
      start(0, 'a1', 'frontend-ui'),
      call(5, 'g1', 'Bash', 'x', who),
      done(65, 'g1', 'Bash', 'x', who),
      call(70, 'g2', 'Read', 'y', who),
      ev('stop', 5, { agent_id: 'lone', agent_type: 'frontend-ui' }),
    ]);
    expect(metrics.agents.a1).toMatchObject({
      max_gap_ms: 60_000,
      max_gap_start: at(5),
      max_gap_end: at(65),
    });
    expect(metrics.agents.lone).toMatchObject({
      max_gap_ms: null,
      max_gap_start: null,
      max_gap_end: null,
    });
    expect(metrics.bottlenecks.largest_gaps[0]).toMatchObject({ key: 'a1', value: 60_000 });
  });

  it('a gap after a question or a permission request, or across a pause, is not silence', () => {
    const who = sub('a1', 'frontend-ui');
    const metrics = metricsOf([
      start(0, 'a1', 'frontend-ui'),
      ev('question', 1, { ...who, tool_use_id: 'q', tool: 'AskUserQuestion' }),
      done(100, 'q', 'AskUserQuestion', undefined, who),
      ev('permission_request', 101, who),
      done(300, 'p', 'Bash', 'x', who),
      call(301, 'z', 'Read', 'y', who),
      action(310, 'pause', 'applied', who),
      action(900, 'resume', 'applied', who),
      done(910, 'z', 'Read', 'y', who),
    ]);
    // 0->1 (1 s), 1->100 skipped (question), 100->101 (1 s), 101->300 skipped (permission), 300->301 (1 s),
    // 301->910 skipped (the pause started inside it).
    expect(metrics.agents.a1?.max_gap_ms).toBe(1000);
  });
});

describe('M-13 corrections, M-14 reverifications', () => {
  const lead = sub('l1', 'lead-backend');
  const write = (seconds: number, id: string, path: string, who: Extra = lead): RedactedEvent =>
    done(seconds, id, 'Edit', path, who);

  it('a lead writing code inside the project, outside docs/ and .claude/, is a correction', () => {
    const metrics = metricsOf([
      start(0, 'l1', 'lead-backend'),
      write(1, 'w1', `${PROJECT}\\apps\\api\\src\\a.ts`),
      write(2, 'w2', `${PROJECT.toUpperCase()}/APPS/API/SRC/A.ts`),
      write(3, 'w3', `${PROJECT}\\docs\\techlead\\relatorio.md`),
      write(4, 'w4', `${PROJECT}\\.claude\\settings.json`),
      write(5, 'w5', 'C:\\outro\\projeto\\b.ts'),
      write(6, 'w6', `${PROJECT}\\apps\\api\\src\\docs\\c.ts`),
      write(7, 'w7', `${PROJECT}\\apps\\api\\src\\a.ts`, sub('s1', 'backend-api')),
      stop(9, 'l1', 'lead-backend'),
    ]);
    expect(metrics.agents.l1).toMatchObject({ correction_files: 2, correction_edits: 3 });
    expect(metrics.corrections).toEqual([
      {
        agent: 'l1',
        agent_type: 'lead-backend',
        files: [`${PROJECT}\\apps\\api\\src\\a.ts`, `${PROJECT}\\apps\\api\\src\\docs\\c.ts`],
      },
    ]);
    expect(metrics.bottlenecks.most_corrected[0]).toMatchObject({
      key: 'l1',
      value: 2,
      detail: { edits: 3 },
    });
    expect(metrics.agents.s1).toMatchObject({ correction_files: 0 });
  });

  it('without project_dir: anything not under a docs/ or .claude/ folder', () => {
    const noProject = { project_dir: null };
    const metrics = metricsOf([
      start(0, 'l1', 'lead-backend', noProject),
      write(1, 'w1', 'C:\\x\\src\\a.ts', { ...lead, ...noProject }),
      write(2, 'w2', 'C:\\x\\docs\\a.md', { ...lead, ...noProject }),
      write(3, 'w3', 'C:\\x\\.claude\\a.md', { ...lead, ...noProject }),
      write(4, 'w4', 'C:\\x\\docs', { ...lead, ...noProject }),
    ]);
    expect(metrics.agents.l1).toMatchObject({ correction_files: 2, correction_edits: 2 });
  });

  it('the techlead and subs never produce corrections', () => {
    const metrics = metricsOf([
      ev('prompt', 0, { payload: { prompt: '/techlead x' } }),
      done(1, 'w1', 'Write', `${PROJECT}\\src\\a.ts`),
      done(2, 'w2', 'Write', `${PROJECT}\\src\\b.ts`, sub('s1', 'backend-api')),
    ]);
    expect(metrics.corrections).toEqual([]);
  });

  it('a QA agent that succeeds on a command that failed before is a reverification (distinct pairs)', () => {
    const qa = sub('q1', 'qa-unit-integracao');
    const dev = sub('d1', 'backend-api');
    const lead = sub('lq', 'lead-qa');
    const metrics = metricsOf([
      done(1, 'f1', 'Bash', 'pnpm test', dev, 'tool_error'),
      done(2, 'ok0', 'Bash', 'pnpm test', dev), // not QA
      done(3, 'ok1', 'Bash', 'pnpm test', qa),
      done(4, 'ok2', 'Bash', 'pnpm test', qa), // same pair again
      done(5, 'ok3', 'PowerShell', 'pnpm test', lead),
      done(6, 'ok4', 'Bash', 'pnpm lint', qa), // never failed
      done(7, 'f2', 'Bash', 'pnpm lint', qa, 'tool_error'),
      done(8, 'ok5', 'Bash', 'pnpm lint', qa),
      done(0.5, 'early', 'Bash', 'pnpm build', qa), // before the failure
      done(9, 'f3', 'Bash', 'pnpm build', dev, 'tool_error'),
      done(10, 'v1', 'Bash', 'pnpm test', sub('v', 'general-purpose')),
    ]);
    expect(metrics.reverifications).toEqual([
      { agent: 'lq', agent_type: 'lead-qa', command: 'pnpm test' },
      { agent: 'q1', agent_type: 'qa-unit-integracao', command: 'pnpm lint' },
      { agent: 'q1', agent_type: 'qa-unit-integracao', command: 'pnpm test' },
    ]);
  });
});

describe('tasks (2.2) and waves (2.3)', () => {
  const lead = (seconds: number, id: string, type: string, description: string): RedactedEvent =>
    ev('tool_start', seconds, {
      tool_use_id: id,
      tool: 'Agent',
      target: type,
      payload: { tool_input: { description } },
    });
  const back = (
    seconds: number,
    id: string,
    type: string,
    child: string,
    status = 'completed',
    kind: 'tool_end' | 'tool_error' = 'tool_end',
  ): RedactedEvent =>
    ev(kind, seconds, {
      tool_use_id: id,
      tool: 'Agent',
      target: type,
      spawned_agent_id: child,
      payload: { tool_response: { status } },
    });

  it('overlapping lead tasks of the main thread form one wave; the next one that starts after it is another', () => {
    const metrics = metricsOf([
      lead(0, 'T1', 'lead-backend', 'O1-BE-01 API'),
      start(1, 'b', 'lead-backend'),
      lead(2, 'T2', 'lead-frontend', 'O1-FE-01 Telas'),
      start(3, 'f', 'lead-frontend'),
      stop(50, 'f', 'lead-frontend'),
      back(51, 'T2', 'lead-frontend', 'f'),
      stop(60, 'b', 'lead-backend'),
      back(61, 'T1', 'lead-backend', 'b'),
      lead(100, 'T3', 'lead-qa', 'Revisar tudo'),
      start(101, 'q', 'lead-qa'),
      stop(120, 'q', 'lead-qa'),
      back(121, 'T3', 'lead-qa', 'q'),
    ]);
    expect(metrics.waves).toHaveLength(2);
    expect(metrics.waves[0]).toMatchObject({
      index: 1,
      id: 'O1',
      leads: ['lead-backend', 'lead-frontend'],
      tasks: 2,
      start: at(0),
      end: at(61),
      duration_ms: 61_000,
      work_ms: 61_000 + 49_000,
      critical_lead: 'lead-backend',
      critical_path: ['b'],
    });
    expect(metrics.waves[0]?.parallelism).toBeCloseTo(110 / 61);
    expect(metrics.waves[1]).toMatchObject({
      index: 2,
      id: 'W2',
      leads: ['lead-qa'],
      duration_ms: 21_000,
    });
    expect(metrics.tasks.map((task) => [task.task_id, task.level, task.wave_number])).toEqual([
      ['O1-BE-01', 'lead', 1],
      ['O1-FE-01', 'lead', 1],
      [null, 'lead', null],
    ]);
  });

  it('the critical path follows the child that ended last', () => {
    const metrics = metricsOf([
      lead(0, 'T1', 'lead-backend', 'O2-BE-01 x'),
      start(1, 'b', 'lead-backend'),
      start(2, 's1', 'backend-api', { parent_agent_id: 'b' }),
      start(3, 's2', 'backend-dados-cache', { parent_agent_id: 'b' }),
      stop(20, 's1', 'backend-api'),
      stop(40, 's2', 'backend-dados-cache'),
      stop(45, 'b', 'lead-backend'),
      back(46, 'T1', 'lead-backend', 'b'),
    ]);
    expect(metrics.waves[0]?.critical_path).toEqual(['b', 's2']);
    expect(metrics.waves[0]?.id).toBe('O2');
  });

  it('an open lead task opens the wave and absorbs the later ones; nothing is invented', () => {
    const metrics = metricsOf([
      lead(0, 'T1', 'lead-backend', 'O1-BE-01 x'),
      lead(500, 'T2', 'lead-qa', 'O2-QA-01 y'),
      start(501, 'q', 'lead-qa'),
      stop(520, 'q', 'lead-qa'),
      back(521, 'T2', 'lead-qa', 'q'),
    ]);
    expect(metrics.waves).toHaveLength(1);
    expect(metrics.waves[0]).toMatchObject({
      tasks: 2,
      end: null,
      duration_ms: null,
      work_ms: null,
      parallelism: null,
      critical_lead: null,
      critical_path: [],
    });
    expect(metrics.tasks[0]).toMatchObject({
      status: 'open',
      end: null,
      duration_ms: null,
      executor: null,
    });
  });

  it('task fields: id from the description or from the briefing path, level by the type, executor, error and duration', () => {
    const long = 'x'.repeat(250);
    const metrics = metricsOf([
      lead(0, 'A', 'backend-api', 'O1-BE-01.1 Implementar'),
      ev('tool_start', 1, {
        tool_use_id: 'B',
        tool: 'Agent',
        target: 'Explore',
        payload: {
          tool_input: {
            description: long,
            prompt: 'Leia docs/techlead/tarefas/O3-QA-02.4-qa-x.md',
          },
        },
      }),
      ev('tool_start', 2, {
        tool_use_id: 'C',
        tool: 'Task',
        target: 'frontend-ui',
        payload: { tool_input: {} },
      }),
      back(10, 'A', 'backend-api', 'x1'),
      ev('tool_error', 12, { tool_use_id: 'B', tool: 'Agent', target: 'Explore' }),
      start(1, 'x1', 'backend-api'),
      stop(9, 'x1', 'backend-api'),
    ]);
    const [a, b, c] = metrics.tasks;
    expect(a).toMatchObject({
      task_id: 'O1-BE-01.1',
      level: 'sub',
      caller: 'main',
      executor: 'x1',
      executor_type: 'backend-api',
      status: 'completed',
      duration_ms: 10_000,
      executor_duration_ms: 8000,
      wave_number: 1,
    });
    expect(b).toMatchObject({
      task_id: 'O3-QA-02.4',
      level: 'adhoc',
      status: 'error',
      duration_ms: 11_000,
    });
    expect(Array.from(b?.description ?? '')).toHaveLength(200);
    expect(c).toMatchObject({ task_id: null, level: 'sub', description: '', status: 'open' });
    expect(metrics.waves).toEqual([]);
  });

  it('an asynchronous task ends when its executor ends; a visitor in the background is not among the slowest agents', () => {
    const events = [
      lead(0, 'A', 'Explore', 'olhar o repo'),
      start(1, 'bg', 'Explore'),
      back(2, 'A', 'Explore', 'bg', 'async_launched'),
    ];
    const running = metricsOf(events);
    expect(running.tasks[0]).toMatchObject({
      status: 'async',
      end: null,
      duration_ms: null,
      executor: 'bg',
    });
    const finished = metricsOf([...events, stop(300, 'bg', 'Explore')]);
    expect(finished.tasks[0]).toMatchObject({
      status: 'async',
      end: at(300),
      duration_ms: 300_000,
    });
    expect(finished.bottlenecks.slowest_agents.map((item) => item.key)).not.toContain('bg');
    expect(finished.bottlenecks.slowest_tasks[0]).toMatchObject({ key: 'A', value: 300_000 });
  });

  it('SDK form: the executor is the agent whose agent_start carries the tool_use_id', () => {
    const metrics = metricsOf([
      lead(0, 'A', 'lead-qa', 'O1-QA-01 x'),
      start(1, 'q', 'lead-qa', { tool_use_id: 'A' }),
      stop(9, 'q', 'lead-qa'),
      ev('tool_end', 10, { tool_use_id: 'A', tool: 'Agent', target: 'lead-qa' }),
    ]);
    expect(metrics.tasks[0]?.executor).toBe('q');
  });

  it('task tokens, calls and corrections come from the executor and its subtree', () => {
    const metrics = metricsOf([
      lead(0, 'A', 'lead-backend', 'O1-BE-01 x'),
      start(1, 'b', 'lead-backend'),
      start(2, 's', 'backend-api', { parent_agent_id: 'b' }),
      usage(3, 'm', sub('s', 'backend-api')),
      call(4, 'c1', 'Bash', 'x', sub('b', 'lead-backend')),
      done(5, 'c1', 'Bash', 'x', sub('b', 'lead-backend'), 'tool_error'),
      done(6, 'w', 'Edit', `${PROJECT}\\src\\a.ts`, sub('b', 'lead-backend')),
      stop(8, 'b', 'lead-backend'),
      back(9, 'A', 'lead-backend', 'b'),
    ]);
    expect(metrics.tasks[0]).toMatchObject({
      tool_calls: 1,
      tool_errors: 1,
      correction_files: 1,
      correction_edits: 1,
      tokens_subtree: { output: 10 },
    });
    expect(metrics.waves[0]?.tokens?.output).toBe(10);
  });
});

describe('M-01 / convention 10: partial duration of an open agent (P-8, metricas.md 1.1)', () => {
  // The same scenario, with the same numbers, is tested by packages/db (edge-cases.test.ts): the two must agree.
  // Instants (ms from the start): main 0; lead L 1100 (open); sub S 2000 (open); sub C 3000-4000 (closed); last event 6000.
  const scenario = (): RedactedEvent[] => [
    ev('session_start', 0),
    ev('tool_start', 1, {
      tool_use_id: 'T1',
      tool: 'Agent',
      target: 'lead-backend',
      payload: { tool_input: { description: 'O2-BE-03e.3 duracao parcial' } },
    }),
    start(1.1, 'L', 'lead-backend', { tool_use_id: 'T1' }),
    start(2, 'S', 'backend-api', { parent_agent_id: 'L' }),
    start(3, 'C', 'frontend-ui'),
    stop(4, 'C', 'frontend-ui'),
    ev('stop', 6),
  ];
  const partial = (metrics: SessionMetrics, key: string): unknown => {
    const agent = metrics.agents[key];
    return [agent?.open, agent?.end, agent?.duration_ms, agent?.elapsed_ms];
  };

  it('(a) default as_of = the last event: open agents get as_of - start, flagged open', () => {
    const metrics = metricsOf(scenario());
    expect(partial(metrics, 'L')).toEqual([true, null, 4900, 4900]);
    expect(partial(metrics, 'S')).toEqual([true, null, 4000, 4000]);
    expect(partial(metrics, 'main')).toEqual([true, null, 6000, 6000]);
    expect(partial(metrics, 'C')).toEqual([false, at(4), 1000, null]);
    expect(metrics.active).toBe(true);
  });

  it('(b) explicit as_of moves the partial duration; the closed agent does not move', () => {
    const metrics = metricsOf(scenario(), { asOf: at(20) });
    expect(partial(metrics, 'L')).toEqual([true, null, 18_900, 18_900]);
    expect(partial(metrics, 'S')).toEqual([true, null, 18_000, 18_000]);
    expect(partial(metrics, 'main')).toEqual([true, null, 20_000, 20_000]);
    expect(partial(metrics, 'C')).toEqual([false, at(4), 1000, null]);
  });

  it('(c) an agent that closes later gets the closed duration (end - start) and loses the elapsed time', () => {
    const before = metricsOf(scenario());
    expect(partial(before, 'S')).toEqual([true, null, 4000, 4000]);
    const after = metricsOf([...scenario(), stop(8, 'S', 'backend-api')]);
    expect(partial(after, 'S')).toEqual([false, at(8), 6000, null]);
    // the default as_of followed the new last event
    expect(partial(after, 'L')).toEqual([true, null, 6900, 6900]);
    // and an as_of after the end never changes a closed agent
    const late = metricsOf([...scenario(), stop(8, 'S', 'backend-api')], { asOf: at(500) });
    expect(partial(late, 'S')).toEqual([false, at(8), 6000, null]);
  });

  it('(d) active session: the main thread is partial; a session_end closes it', () => {
    const active = metricsOf(scenario());
    expect(active.active).toBe(true);
    expect(active.agents.main).toMatchObject({ open: true, duration_ms: 6000 });
    const ended = metricsOf([...scenario(), ev('session_end', 7)]);
    expect(ended.active).toBe(false);
    expect(partial(ended, 'main')).toEqual([false, at(7), 7000, null]);
    expect(partial(ended, 'L')).toEqual([true, null, 5900, 5900]);
  });

  it('(e) the open agents stay out of slowest_agents and out of the per-type roll-up; task and wave durations stay null', () => {
    const metrics = metricsOf(scenario());
    expect(metrics.bottlenecks.slowest_agents.map((item) => [item.key, item.value])).toEqual([
      ['C', 1000],
    ]);
    expect(
      rollupByAgentType([metrics]).map((row) => [row.agent_type, row.runs, row.total_ms]),
    ).toEqual([['frontend-ui', 1, 1000]]);
    // M-03 "M-01 of the executor": partial while the executor is open; the task itself is open and has no duration
    expect(metrics.tasks[0]).toMatchObject({
      status: 'open',
      executor: 'L',
      duration_ms: null,
      executor_duration_ms: 4900,
    });
    expect(metrics.waves[0]).toMatchObject({ duration_ms: null, work_ms: null });
    expect(metrics.bottlenecks.slowest_tasks).toEqual([]);
    const closed = metricsOf([...scenario(), stop(8, 'S', 'backend-api')]);
    expect(closed.bottlenecks.slowest_agents.map((item) => [item.key, item.value])).toEqual([
      ['S', 6000],
      ['C', 1000],
    ]);
    expect(
      rollupByAgentType([closed]).map((row) => [row.agent_type, row.runs, row.total_ms]),
    ).toEqual([
      ['backend-api', 1, 6000],
      ['frontend-ui', 1, 1000],
    ]);
  });
});

describe('M-15 rankings', () => {
  it('value descending, ties by key in code-unit order, limited by rankingSize; slowest agents leave out the main thread', () => {
    const events = [
      ev('session_start', 0),
      ev('session_end', 1000),
      ...['b', 'a', 'c', 'd'].flatMap((id, index) => [
        start(0, id, 'frontend-ui'),
        stop(index === 3 ? 50 : 10, id, 'frontend-ui'),
      ]),
    ];
    const metrics = metricsOf(events, { rankingSize: 3 });
    expect(metrics.bottlenecks.slowest_agents.map((item) => [item.key, item.value])).toEqual([
      ['d', 50_000],
      ['a', 10_000],
      ['b', 10_000],
    ]);
  });

  it('most errors breaks ties by error rate; slowest tools lists the events with a duration', () => {
    const a = sub('a', 'frontend-ui');
    const b = sub('b', 'frontend-ui');
    const metrics = metricsOf([
      call(1, '1', 'Bash', 'x', a),
      done(2, '1', 'Bash', 'x', a, 'tool_error', { duration_ms: 70 }),
      call(1, '2', 'Bash', 'x', b),
      call(1, '3', 'Bash', 'y', b),
      done(2, '2', 'Bash', 'x', b, 'tool_error', { duration_ms: 90 }),
      done(2, '3', 'Bash', 'y', b, 'tool_error', { duration_ms: 10 }),
      call(1, '4', 'Bash', 'z', b),
      call(1, '5', 'Bash', 'z', b),
    ]);
    expect(metrics.bottlenecks.most_errors.map((item) => [item.key, item.value])).toEqual([
      ['b', 2],
      ['a', 1],
    ]);
    expect(metrics.bottlenecks.slowest_tools.map((item) => [item.key, item.value])).toEqual([
      ['2', 90],
      ['1', 70],
      ['3', 10],
    ]);
    expect(metrics.bottlenecks.slowest_tools[0]?.detail).toMatchObject({
      tool: 'Bash',
      target: 'x',
      agent: 'b',
    });
  });
});

describe('percentile (convention 8)', () => {
  it('nearest rank without interpolation; null for an empty list', () => {
    const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(values, 50)).toBe(50);
    expect(percentile(values, 95)).toBe(100);
    expect(percentile(values, 0)).toBe(10);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 50)).toBeNull();
  });
});

describe('properties', () => {
  /** A made-up session with distinct instants, so that the chronological order is unambiguous. */
  const scenario = (): RedactedEvent[] => {
    const a = sub('a', 'lead-backend');
    const b = sub('b', 'backend-api');
    return [
      ev('session_start', 0),
      ev('prompt', 1, { payload: { prompt: '/techlead go' } }),
      ev('tool_start', 2, {
        tool_use_id: 'T1',
        tool: 'Agent',
        target: 'lead-backend',
        payload: { tool_input: { description: 'O1-BE-01 x' } },
      }),
      start(3, 'a', 'lead-backend'),
      start(4, 'b', 'backend-api', { parent_agent_id: 'a' }),
      call(5, 'c1', 'Bash', 'pnpm test', b),
      done(8.5, 'c1', 'Bash', 'pnpm test', b, 'tool_error', { duration_ms: 3500 }),
      ev('question', 9, { ...b, tool_use_id: 'q1', tool: 'AskUserQuestion' }),
      done(20, 'q1', 'AskUserQuestion', undefined, b),
      usage(21, 'm1', b),
      usage(22, 'm2', a, 7),
      done(23, 'w1', 'Edit', `${PROJECT}\\src\\a.ts`, a),
      call(24, 'c2', 'Bash', 'pnpm test', sub('q', 'qa-unit-integracao')),
      done(26, 'c2', 'Bash', 'pnpm test', sub('q', 'qa-unit-integracao')),
      stop(30, 'b', 'backend-api'),
      stop(31, 'a', 'lead-backend'),
      ev('tool_end', 32, {
        tool_use_id: 'T1',
        tool: 'Agent',
        target: 'lead-backend',
        spawned_agent_id: 'a',
        payload: { tool_response: { status: 'completed' } },
      }),
      action(33, 'message', 'queued'),
      ev('session_end', 40),
    ];
  };

  it('the order of arrival does not change the metrics (metricas.md §8, case 2)', () => {
    const events = scenario();
    const reference = metricsOf(events);
    fc.assert(
      fc.property(
        fc.shuffledSubarray(events, { minLength: events.length, maxLength: events.length }),
        (shuffled) => {
          expect(metricsOf(shuffled)).toEqual(reference);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('duplicates never change the metrics', () => {
    const events = scenario();
    const reference = metricsOf(events);
    fc.assert(
      fc.property(fc.subarray(events), (extra) => {
        expect(metricsOf([...events, ...extra])).toEqual(reference);
      }),
      { numRuns: 100 },
    );
  });

  it('as_of never changes anything but the partial duration of the open agents (and the tasks that echo it)', () => {
    const events = scenario().filter((event) => event.kind !== 'agent_end');
    const early = metricsOf(events, { asOf: at(100) });
    const late = metricsOf(events, { asOf: at(200) });
    const blank = (agent: AgentMetrics | undefined): unknown =>
      agent === undefined ? undefined : { ...agent, duration_ms: null, elapsed_ms: null };
    let openAgents = 0;
    for (const [key, agent] of Object.entries(early.agents)) {
      const other = late.agents[key];
      expect(blank(agent)).toEqual(blank(other));
      if (agent.open) {
        openAgents += 1;
        expect((other?.duration_ms ?? 0) - (agent.duration_ms ?? 0)).toBe(100_000);
        expect((other?.elapsed_ms ?? 0) - (agent.elapsed_ms ?? 0)).toBe(100_000);
        expect(agent.duration_ms).toBe(agent.elapsed_ms);
      } else {
        expect(agent.duration_ms).toBe(other?.duration_ms);
      }
    }
    expect(openAgents).toBeGreaterThan(0);
    const noExecutorDuration = (tasks: SessionMetrics['tasks']): unknown =>
      tasks.map((task) => ({ ...task, executor_duration_ms: null }));
    expect(noExecutorDuration(early.tasks)).toEqual(noExecutorDuration(late.tasks));
    expect({ ...early.bottlenecks, slowest_tasks: [] }).toEqual({
      ...late.bottlenecks,
      slowest_tasks: [],
    });
  });

  it('never negative, never NaN: durations, waits, counts and ratios are sane for random event soups', () => {
    const kinds = [
      'tool_start',
      'tool_end',
      'tool_error',
      'question',
      'permission_request',
      'usage',
      'agent_start',
      'agent_end',
      'stop',
    ] as const;
    const soup = fc.array(
      fc.record({
        kind: fc.constantFrom(...kinds),
        seconds: fc.integer({ min: 0, max: 600 }),
        agent: fc.constantFrom('a', 'b', undefined),
        tool: fc.constantFrom('Read', 'Bash', 'Agent', 'Edit', 'AskUserQuestion'),
        id: fc.constantFrom('t1', 't2', 't3', undefined),
        message: fc.constantFrom('m1', 'm2', undefined),
      }),
      { maxLength: 60 },
    );
    fc.assert(
      fc.property(soup, (rows) => {
        const events = rows.map((row) =>
          ev(row.kind, row.seconds, {
            ...(row.agent !== undefined && sub(row.agent, 'frontend-ui')),
            tool: row.tool,
            ...(row.id !== undefined && { tool_use_id: row.id }),
            ...(row.message !== undefined && { message_id: row.message }),
            ...(row.kind === 'usage' && {
              usage: {
                input_tokens: 1,
                output_tokens: 2,
                cache_creation_input_tokens: 3,
                cache_read_input_tokens: 4,
              },
            }),
          }),
        );
        const metrics = computeSessionMetrics(events);
        if (metrics === null) return;
        for (const agent of Object.values(metrics.agents)) {
          for (const value of [
            agent.duration_ms,
            agent.elapsed_ms,
            agent.tool_ms,
            agent.max_gap_ms,
            agent.error_rate,
          ]) {
            if (value !== null) expect(value).toBeGreaterThanOrEqual(0);
          }
          expect(agent.user_wait_ms).toBeGreaterThanOrEqual(0);
          expect(agent.tool_calls).toBeGreaterThanOrEqual(0);
          expect(agent.tokens === null || agent.messages > 0).toBe(true);
        }
        expect(metrics.duration_ms).toBeGreaterThanOrEqual(0);
        expect(Object.values(metrics.events_by_kind).reduce((a, b) => a + b, 0)).toBe(
          metrics.events,
        );
      }),
      { numRuns: 300 },
    );
  });
});
