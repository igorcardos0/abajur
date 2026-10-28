// The fixture adapter on contract v1.2 (O2-FE-02): metrics v1 in the three scopes, the new optional fields, the simulated
// link, the message statuses of a hosted session, the automatic release of a pause, and the end-of-turn text.
import {
  MetricsV1Schema,
  NotificationPayloadSchema,
  type ControlNotice,
  type IpcOutput,
  type NormalizedEvent,
} from '@escritorio/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { registerNativeConfirmHandler } from '@/lib/ipc/native-confirm';

import { MAX_PAUSE_MS } from './handlers-control';
import { TURN_RESULT } from './hosted-script';
import { parseWave } from './handlers-queries';
import { createTestApi, expectedOf, FIXTURE_NAMES, must, type TestApi } from './testing';
import type { FixtureApiOptions } from './types';

const made: TestApi[] = [];
let unregister: (() => void) | null = null;
beforeEach(() => {
  unregister = registerNativeConfirmHandler(() => Promise.resolve(true));
});
afterEach(() => {
  unregister?.();
  for (const { api } of made.splice(0)) api.fixture.dispose();
});

function make(options: FixtureApiOptions = {}): TestApi {
  const env = createTestApi({ hostedStepDelayMs: 10, cardMinAgeMs: 0, ...options });
  made.push(env);
  return env;
}

async function data<T>(
  promise: Promise<{ ok: true; data: T } | { ok: false; error: { code: string } }>,
): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(`unexpected problem ${result.error.code}`);
  return result.data;
}

const tokensOf = (t: {
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
}) => ({
  input: t.input,
  output: t.output,
  cache_creation: t.cacheCreation,
  cache_read: t.cacheRead,
});

async function hostedSession(env: TestApi): Promise<string> {
  const picked = await data(env.api.pickProjectFolder());
  if (picked.outcome !== 'picked') throw new Error('expected a folder');
  const created = await data(
    env.api.createHostedSession({
      folderToken: picked.folderToken,
      access: 'claude-login',
      permissionMode: 'default',
      description: 'Quero uma loja',
      loadProjectSettings: false,
    }),
  );
  if (created.outcome !== 'created') throw new Error('expected a session');
  return created.hostedSessionId;
}

type Pending = IpcOutput<'listPendingInteractions'>['items'][number];

async function waitPending(
  env: TestApi,
  sessionId: string,
  kind: Pending['kind'],
): Promise<Pending> {
  for (let i = 0; i < 100; i += 1) {
    const found = (await data(env.api.listPendingInteractions({ sessionId }))).items.find(
      (p) => p.kind === kind,
    );
    if (found !== undefined) return found;
    await env.clock.advance(20);
  }
  throw new Error(`no pending ${kind}`);
}

/** Runs the hosted script to its end (answers the questions, approves the plan and the three permissions). */
async function runToEnd(env: TestApi, sessionId: string): Promise<void> {
  const q = await waitPending(env, sessionId, 'question');
  const answers: Record<string, string> = {};
  for (const question of q.questions ?? [])
    answers[question.question] = must(question.options[0]).label;
  await data(
    env.api.answerQuestion({
      sessionId,
      requestId: q.requestId,
      toolUseId: q.toolUseId,
      inputSha256: q.inputSha256,
      answers,
    }),
  );
  for (let i = 0; i < 4; i += 1) {
    const p = await waitPending(env, sessionId, 'permission');
    await data(
      env.api.answerPermission({
        sessionId,
        requestId: p.requestId,
        toolUseId: p.toolUseId,
        inputSha256: p.inputSha256,
        decision: 'allow_once',
      }),
    );
  }
  await env.clock.advance(200);
}

async function metricsOf(env: TestApi, sessionId: string) {
  const m = await data(env.api.getMetricsV1({ scope: 'session', sessionId }));
  if (m.scope !== 'session') throw new Error('expected the session scope');
  expect(MetricsV1Schema.safeParse(m).success).toBe(true);
  return m;
}

describe('getMetricsV1', () => {
  it.each(FIXTURE_NAMES)(
    '%s: session and agent scopes pass the schema and match the expected.json',
    async (name) => {
      const env = make();
      const expected = expectedOf(name);
      const sessionId = must(expected.sessions[0]);
      const session = await data(env.api.getMetricsV1({ scope: 'session', sessionId }));
      expect(MetricsV1Schema.safeParse(session).success).toBe(true);
      if (session.scope !== 'session') throw new Error('expected the session scope');
      expect(session).toMatchObject({
        version: 1,
        sessionId,
        from: expected.first_ts,
        to: expected.last_ts,
        durationMs: Date.parse(expected.last_ts) - Date.parse(expected.first_ts),
      });
      expect(session.totals).toMatchObject({
        agents: expected.totals.agents,
        teamAgents: expected.totals.team_agents,
        visitors: expected.totals.visitors,
        toolCalls: expected.totals.tool_calls,
        toolErrors: expected.totals.tool_errors,
      });
      expect(session.totals.tokens && tokensOf(session.totals.tokens)).toEqual(
        expected.totals.tokens,
      );
      expect(session.waves.map((w) => ({ id: w.id, start: w.start, end: w.end }))).toEqual(
        expected.waves.map((w) => ({ id: w.id, start: w.start, end: w.end })),
      );
      for (const [key, agent] of Object.entries(expected.agents)) {
        const got = must(session.agents[key]);
        expect(got).toMatchObject({
          agentId: agent.agent_id,
          agentType: agent.agent_type,
          role: agent.role,
          durationMs: agent.duration_ms,
          toolCalls: agent.tool_calls,
          toolErrors: agent.tool_errors,
        });
        expect(got.tokens && tokensOf(got.tokens)).toEqual(agent.tokens);
        // per-model tokens of the agent add up to its tokens
        const models = Object.values(got.byModel);
        if (got.tokens === null) expect(models).toEqual([]);
        else expect(models.reduce((s, m) => s + m.total, 0)).toBe(got.tokens.total);
      }
      expect(session.tasks.length).toBeGreaterThan(0);
      expect(session.tasks.every((t) => t.subagentType === null)).toBe(true);

      const main = await data(env.api.getMetricsV1({ scope: 'agent', sessionId, agentId: null }));
      expect(MetricsV1Schema.safeParse(main).success).toBe(true);
      expect(main).toMatchObject({ scope: 'agent', sessionId, agentKey: 'main' });
      const unknown = await env.api.getMetricsV1({
        scope: 'agent',
        sessionId,
        agentId: 'nope-agent-0',
      });
      expect(unknown).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    },
  );

  it('project scope passes the schema and adds the sessions up; unknown ids are NOT_FOUND', async () => {
    const env = make();
    const projects = (await data(env.api.listProjects({}))).items;
    for (const project of projects) {
      const m = await data(
        env.api.getMetricsV1({ scope: 'project', projectId: project.projectId }),
      );
      expect(MetricsV1Schema.safeParse(m).success).toBe(true);
      if (m.scope !== 'project') throw new Error('expected the project scope');
      expect(m.sessions + m.sessionsWithoutMetrics).toBe(project.sessionCount);
      expect(m.sessionsList).toHaveLength(m.sessions);
    }
    const patas = must(projects.find((p) => p.name === 'Clínica Patas'));
    const m = await data(env.api.getMetricsV1({ scope: 'project', projectId: patas.projectId }));
    if (m.scope !== 'project') throw new Error('expected the project scope');
    const expected = expectedOf('com-erro-e-correcao');
    expect(m.totals).toMatchObject({
      agents: expected.totals.agents,
      toolCalls: expected.totals.tool_calls,
      toolErrors: expected.totals.tool_errors,
    });
    expect(m.workMs).toBe(Date.parse(expected.last_ts) - Date.parse(expected.first_ts));
    expect(m.waves.count).toBe(expected.waves.length);
    expect(Object.keys(m.byAgentType).length).toBeGreaterThan(0);
    expect(Object.keys(m.byArea)).toContain('techlead');
    for (const stat of Object.values(m.byAgentType)) {
      if (stat.runs === 0) expect(stat).toMatchObject({ avgMs: null, p50Ms: null, p95Ms: null });
    }
    expect(
      await env.api.getMetricsV1({
        scope: 'project',
        projectId: '018f0000-0000-7000-8000-000000000000',
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(
      await env.api.getMetricsV1({
        scope: 'session',
        sessionId: '018f0000-0000-7000-8000-000000000000',
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('a session without events is unavailable (null), never invented', async () => {
    const env = make({ scenario: { emptySession: true } });
    const m = await data(
      env.api.getMetricsV1({ scope: 'session', sessionId: 'empty-0000-session' }),
    );
    expect(MetricsV1Schema.safeParse(m).success).toBe(true);
    expect(m).toMatchObject({
      events: 0,
      agents: {},
      totals: { tokens: null, tokensCoverage: null },
    });
    const project = must(
      (await data(env.api.listProjects({}))).items.find((p) => p.name === 'Sessão vazia'),
    );
    const pm = await data(env.api.getMetricsV1({ scope: 'project', projectId: project.projectId }));
    expect(pm).toMatchObject({
      sessions: 0,
      sessionsWithoutMetrics: 1,
      firstTs: null,
      totals: { tokens: null },
    });
  });

  it('v1.1 (P-8): an agent still working has a PARTIAL duration and open=true; the project roll-ups count closed runs only', async () => {
    const env = make();
    const sessionId = await hostedSession(env);
    const q = await waitPending(env, sessionId, 'question');
    const answers: Record<string, string> = {};
    for (const question of q.questions ?? [])
      answers[question.question] = must(question.options[0]).label;
    await data(
      env.api.answerQuestion({
        sessionId,
        requestId: q.requestId,
        toolUseId: q.toolUseId,
        inputSha256: q.inputSha256,
        answers,
      }),
    );
    // The team works through four permissions: stop at the first moment a subagent has started and not ended.
    let m: Awaited<ReturnType<typeof metricsOf>> | null = null;
    for (let i = 0; i < 4 && m === null; i += 1) {
      const p = await waitPending(env, sessionId, 'permission');
      const now = await metricsOf(env, sessionId);
      if (Object.values(now.agents).some((agent) => agent.open && agent.agentId !== null)) m = now;
      else
        await data(
          env.api.answerPermission({
            sessionId,
            requestId: p.requestId,
            toolUseId: p.toolUseId,
            inputSha256: p.inputSha256,
            decision: 'allow_once',
          }),
        );
    }
    if (m === null) throw new Error('no subagent was open at any permission');
    const open = Object.values(m.agents).filter((agent) => agent.open && agent.agentId !== null);
    expect(open.length).toBeGreaterThan(0);
    for (const agent of open) {
      expect(agent.end).toBeNull();
      expect(agent.durationMs).not.toBeNull();
      expect(agent.durationMs).toBe(agent.elapsedMs);
    }
    // The roll-ups of the project use closed runs only: the open agent counts as seen, without a duration.
    const summary = must(
      (await data(env.api.listSessions({}))).items.find((item) => item.sessionId === sessionId),
    );
    const project = { projectId: summary.projectId };
    const pm = await data(env.api.getMetricsV1({ scope: 'project', projectId: project.projectId }));
    if (pm.scope !== 'project') throw new Error('expected the project scope');
    const closedTotal = Object.values(m.agents)
      .filter((agent) => !agent.open && agent.agentType !== null && agent.agentId !== null)
      .reduce((sum, agent) => sum + (agent.durationMs ?? 0), 0);
    const rolledUp = Object.values(pm.byAgentType).reduce((sum, stat) => sum + stat.totalMs, 0);
    expect(rolledUp).toBe(closedTotal);
  });

  it('a hosted session has v1 metrics too, with the agents of the script', async () => {
    const env = make();
    const sessionId = await hostedSession(env);
    await runToEnd(env, sessionId);
    const m = await data(env.api.getMetricsV1({ scope: 'session', sessionId }));
    expect(MetricsV1Schema.safeParse(m).success).toBe(true);
    if (m.scope !== 'session') throw new Error('expected the session scope');
    expect(Object.keys(m.agents).sort()).toEqual(['fx-frontend-ui', 'fx-lead-frontend', 'main']);
    expect(m.byModel['claude-opus-5-5']?.output).toBe(410);
  });
});

describe('SessionSummary v1.2', () => {
  it('eventCount comes from the manifest until the JSONL is read, then from the events (L-17)', async () => {
    const env = make();
    await env.api.fixture.ready();
    const before = must(
      (await data(env.api.listSessions({}))).items.find(
        (s) => s.sessionId === expectedOf('landing-pequena').sessions[0],
      ),
    );
    expect(before.eventCount).toBe(expectedOf('landing-pequena').events);
    const summary = await data(env.api.getSession({ sessionId: before.sessionId }));
    expect(summary.eventCount).toBe(expectedOf('landing-pequena').events);
    for (const s of (await data(env.api.listSessions({}))).items) {
      expect(s.eventCount).toBeTypeOf('number');
      expect(s.activeAgentTypes).toBeInstanceOf(Array);
    }
  });

  it('activeAgentTypes lists the agents running now, without duplicates (L-01)', async () => {
    const env = make();
    const sessionId = await hostedSession(env);
    // during the permissions both the lead and the sub are working
    await waitPending(env, sessionId, 'question').then(async (q) => {
      const answers: Record<string, string> = {};
      for (const question of q.questions ?? [])
        answers[question.question] = must(question.options[0]).label;
      await data(
        env.api.answerQuestion({
          sessionId,
          requestId: q.requestId,
          toolUseId: q.toolUseId,
          inputSha256: q.inputSha256,
          answers,
        }),
      );
    });
    const plan = await waitPending(env, sessionId, 'permission');
    await data(
      env.api.answerPermission({
        sessionId,
        requestId: plan.requestId,
        toolUseId: plan.toolUseId,
        inputSha256: plan.inputSha256,
        decision: 'allow_once',
      }),
    );
    const bash = await waitPending(env, sessionId, 'permission');
    expect(bash.toolName).toBe('Bash');
    const running = await data(env.api.getSession({ sessionId }));
    expect(running.activeAgentTypes).toEqual(['lead-frontend', 'frontend-ui']);
    await data(
      env.api.answerPermission({
        sessionId,
        requestId: bash.requestId,
        toolUseId: bash.toolUseId,
        inputSha256: bash.inputSha256,
        decision: 'allow_once',
      }),
    );
    for (let i = 0; i < 2; i += 1) {
      const p = await waitPending(env, sessionId, 'permission');
      await data(
        env.api.answerPermission({
          sessionId,
          requestId: p.requestId,
          toolUseId: p.toolUseId,
          inputSha256: p.inputSha256,
          decision: 'allow_once',
        }),
      );
    }
    await env.clock.advance(200);
    expect((await data(env.api.getSession({ sessionId }))).activeAgentTypes).toEqual([]);
  });
});

describe('ConnectionState v1.2 and the simulated link', () => {
  it('pendingEvents only while catching up, electronSupport from the scenario, both changed by setConnection', async () => {
    const env = make({
      scenario: { connection: 'catching_up', pendingEvents: 42, electronSupport: 'eol' },
    });
    expect(await data(env.api.getConnectionState())).toMatchObject({
      ingest: 'catching_up',
      pendingEvents: 42,
      electronSupport: 'eol',
    });
    const pushed: IpcOutput<'getConnectionState'>[] = [];
    env.api.onConnectionState((s) => pushed.push(s));
    env.api.fixture.setConnection({
      ingest: 'live',
      electronSupport: 'supported',
      pendingEvents: 5,
    });
    expect(pushed.at(-1)).toMatchObject({
      ingest: 'live',
      pendingEvents: 0,
      electronSupport: 'supported',
    });
    env.api.fixture.setConnection({ ingest: 'catching_up' });
    expect(pushed.at(-1)).toMatchObject({ ingest: 'catching_up', pendingEvents: 5 });
    expect(await data(env.api.getConnectionState())).toMatchObject({ pendingEvents: 5 });
  });

  it('setLink("down") makes every invoke INTERNAL_ERROR and tells the listeners; "up" brings it back', async () => {
    const env = make();
    let changes = 0;
    const off = env.api.fixture.onLinkChange(() => {
      changes += 1;
    });
    expect(env.api.fixture.link).toBe('up');
    env.api.fixture.setLink('down');
    env.api.fixture.setLink('down');
    expect(changes).toBe(1);
    expect(await env.api.getConnectionState()).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL_ERROR' },
    });
    expect(await env.api.listProjects({})).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL_ERROR' },
    });
    env.api.fixture.setLink('up');
    expect(changes).toBe(2);
    expect((await env.api.getConnectionState()).ok).toBe(true);
    off();
    env.api.fixture.setLink('down');
    expect(changes).toBe(2);
    expect(make({ scenario: { link: 'down' } }).api.fixture.link).toBe('down');
  });

  it('getConnectionState answers before the fixtures are parsed (it is the heartbeat of the link)', async () => {
    const never = new Promise<never>(() => undefined);
    const { api } = make({
      source: {
        manifest: () => never,
        open: () => ({
          [Symbol.asyncIterator]: () => ({ next: () => never }),
        }),
      },
    });
    expect(await api.getConnectionState()).toMatchObject({ ok: true, data: { lastEventAt: null } });
  });
});

describe('message status of a hosted session (v1.2)', () => {
  it('the main thread goes queued -> sent -> delivered', async () => {
    const env = make();
    const sessionId = await hostedSession(env);
    const statuses: string[] = [];
    env.api.onMessageStatus((p) => statuses.push(p.status));
    const sent = await data(
      env.api.sendMessage({ sessionId, agentId: null, text: 'Use a paleta azul' }),
    );
    expect(sent.status).toBe('queued');
    await env.clock.advance(2_000);
    expect(statuses).toEqual(['queued', 'sent', 'delivered']);
    expect(await data(env.api.getMessageStatus({ messageId: sent.messageId }))).toMatchObject({
      status: 'delivered',
    });
  });

  it.each(['interruptSession', 'stopSession'] as const)(
    '%s takes the messages still in the queue to cancelled',
    async (method) => {
      const env = make();
      const sessionId = await hostedSession(env);
      const statuses: string[] = [];
      env.api.onMessageStatus((p) => statuses.push(p.status));
      const first = await data(env.api.sendMessage({ sessionId, agentId: null, text: 'Primeira' }));
      await env.clock.advance(500);
      const second = await data(env.api.sendMessage({ sessionId, agentId: null, text: 'Segunda' }));
      expect((await env.api[method]({ sessionId })).ok).toBe(true);
      await env.clock.advance(3_000);
      expect(await data(env.api.getMessageStatus({ messageId: first.messageId }))).toMatchObject({
        status: 'cancelled',
      });
      expect(await data(env.api.getMessageStatus({ messageId: second.messageId }))).toMatchObject({
        status: 'cancelled',
      });
      expect(statuses).toEqual(['queued', 'sent', 'queued', 'cancelled', 'cancelled']);
      const events: NormalizedEvent[] = (
        await data(env.api.getSessionTimeline({ sessionId, limit: 200 }))
      ).items;
      const cancelled = events.filter(
        (e) => e.kind === 'user_action' && e.action === 'message' && e.outcome === 'cancelled',
      );
      expect(cancelled).toHaveLength(2);
    },
  );

  it('an external session keeps queued -> delivered', async () => {
    const env = make();
    const sessionId = must(expectedOf('com-erro-e-correcao').sessions[0]);
    const statuses: string[] = [];
    env.api.onMessageStatus((p) => statuses.push(p.status));
    await data(env.api.sendMessage({ sessionId, agentId: null, text: 'Oi' }));
    await env.clock.advance(1_000);
    expect(statuses).toEqual(['queued', 'delivered']);
  });
});

describe('pause, board, notifications and the end of the turn', () => {
  it('a pause is released at expiresAt with onControlState running and the pause_auto_released notice', async () => {
    const env = make();
    const sessionId = must(expectedOf('com-erro-e-correcao').sessions[0]);
    const notices: ControlNotice[] = [];
    const states: string[] = [];
    env.api.onControlNotice((n) => notices.push(n));
    env.api.onControlState((s) => states.push(s.state));
    const paused = await data(env.api.pauseAgent({ sessionId, agentId: null }));
    expect(Date.parse(paused.expiresAt) - env.clock.now()).toBe(MAX_PAUSE_MS);
    await env.clock.advance(MAX_PAUSE_MS - 1);
    expect(notices).toEqual([]);
    await env.clock.advance(1);
    expect(states).toEqual(['paused', 'running']);
    expect(notices).toEqual([
      {
        kind: 'pause_auto_released',
        target: { sessionId, agentId: null },
        at: paused.expiresAt,
        message: 'Pausa encerrada: liberado automaticamente.',
      },
    ]);
  });

  it('the board of the hosted session has its wave (L-02); a fixture board without the header has null', async () => {
    const env = make();
    const sessionId = await hostedSession(env);
    await runToEnd(env, sessionId);
    expect(await data(env.api.getSessionBoard({ sessionId }))).toMatchObject({
      outcome: 'available',
      wave: { current: 1, total: 2 },
    });
    const fixture = await data(
      env.api.getSessionBoard({ sessionId: must(expectedOf('produto-medio').sessions[0]) }),
    );
    if (fixture.outcome === 'available') expect(fixture.wave).toBeNull();
    expect(parseWave('# Status\n\n**Onda 2 de 3** — backend')).toEqual({ current: 2, total: 3 });
    expect(parseWave('Onda 4 de 3')).toBeNull();
    expect(parseWave('texto\n'.repeat(11) + 'Onda 1 de 2')).toBeNull();
  });

  it('notifications carry subkind and systemSound (L-12)', async () => {
    const env = make({ scenario: { windowFocused: false } });
    const notes: unknown[] = [];
    env.api.onNotification((n) => {
      expect(NotificationPayloadSchema.safeParse(n).success).toBe(true);
      notes.push(n);
    });
    const sessionId = await hostedSession(env);
    await waitPending(env, sessionId, 'question');
    expect(notes[0]).toMatchObject({ kind: 'needs_you', subkind: 'question', systemSound: true });
  });

  it('the end of the turn of the hosted TechLead is a stop with payload.result (P-3)', async () => {
    const env = make();
    const sessionId = await hostedSession(env);
    await runToEnd(env, sessionId);
    const stops = (await data(env.api.getSessionTimeline({ sessionId, kinds: ['stop'] }))).items;
    expect(stops).toHaveLength(1);
    expect(must(stops[0]).payload).toMatchObject({ subtype: 'success', result: TURN_RESULT });
    expect(TURN_RESULT).toContain('[REDACTED:');
  });
});
