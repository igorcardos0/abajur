import type { IpcOutput, NormalizedEvent } from '@escritorio/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { registerNativeConfirmHandler } from '@/lib/ipc/native-confirm';

import { sha256Hex } from './sha256';
import { createTestApi, expectedOf } from './testing';
import type { FixtureApi, FixtureApiOptions } from './types';

const apis: FixtureApi[] = [];
let confirmations: { method: string; input: unknown }[] = [];
let confirmAnswer = true;
let unregister: (() => void) | null = null;

beforeEach(() => {
  confirmations = [];
  confirmAnswer = true;
  unregister = registerNativeConfirmHandler((request) => {
    confirmations.push({ method: request.method, input: request.input });
    return Promise.resolve(confirmAnswer);
  });
});
afterEach(() => {
  unregister?.();
  for (const api of apis.splice(0)) api.fixture.dispose();
});

function make(options: FixtureApiOptions = {}) {
  const test = createTestApi({ speed: 1, liveStartEvents: 2500, ...options });
  apis.push(test.api);
  return test;
}

async function ok<T>(
  promise: Promise<{ ok: true; data: T } | { ok: false; error: { code: string } }>,
): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(`unexpected problem ${result.error.code}`);
  return result.data;
}

const LIVE = expectedOf('produto-medio').sessions[0] ?? '';

/** An agent of the live session that has started and not ended. */
async function runningAgent(api: FixtureApi): Promise<string> {
  const page = await ok(
    api.getSessionTimeline({ sessionId: LIVE, kinds: ['agent_start', 'agent_end'], limit: 200 }),
  );
  const ended = new Set(
    page.items.flatMap((e) =>
      e.kind === 'agent_end' && e.agent_id !== undefined ? [e.agent_id] : [],
    ),
  );
  const running = page.items.find(
    (e) => e.kind === 'agent_start' && e.agent_id !== undefined && !ended.has(e.agent_id),
  );
  if (running?.agent_id === undefined)
    throw new Error('no running agent at this point of the fixture');
  return running.agent_id;
}

async function endedAgent(api: FixtureApi): Promise<string> {
  const page = await ok(
    api.getSessionTimeline({ sessionId: LIVE, kinds: ['agent_end'], limit: 200 }),
  );
  const ended = page.items.find((e) => e.agent_id !== undefined);
  if (ended?.agent_id === undefined) throw new Error('no ended agent');
  return ended.agent_id;
}

/** The user actions of an agent that happened after `skip` of them (the fixture already has some of its own). */
async function userActions(
  api: FixtureApi,
  agentId: string | null,
  skip = 0,
): Promise<NormalizedEvent[]> {
  const page = await ok(
    api.getSessionTimeline({ sessionId: LIVE, kinds: ['user_action'], agentId, limit: 200 }),
  );
  return page.items.slice(skip);
}

async function actionCount(api: FixtureApi, agentId: string | null): Promise<number> {
  return (await userActions(api, agentId)).length;
}

describe('sendMessage', () => {
  it('queues, then delivers; the audit trail keeps the hash, never the text', async () => {
    const { api, clock } = make();
    await api.fixture.ready();
    const agentId = await runningAgent(api);
    const statuses: IpcOutput<'getMessageStatus'>[] = [];
    api.onMessageStatus((s) => statuses.push(s));
    const text = 'Use o layout de duas colunas';
    const skip = await actionCount(api, agentId);
    const sent = await ok(api.sendMessage({ sessionId: LIVE, agentId, text }));
    expect(sent.status).toBe('queued');
    expect(await ok(api.getMessageStatus({ messageId: sent.messageId }))).toMatchObject({
      status: 'queued',
    });

    await clock.advance(900);
    expect(statuses.map((s) => s.status)).toEqual(['queued', 'delivered']);
    expect(await ok(api.getMessageStatus({ messageId: sent.messageId }))).toMatchObject({
      status: 'delivered',
    });

    const actions = await userActions(api, agentId, skip);
    expect(
      actions.map((e) => (e.kind === 'user_action' ? `${e.action}/${e.outcome}` : '')),
    ).toEqual(['message/queued', 'message/delivered']);
    for (const e of actions) {
      expect(e.kind === 'user_action' && e.content_sha256).toBe(sha256Hex(text));
      expect(JSON.stringify(e)).not.toContain('layout de duas colunas');
    }
  });

  it('refuses the 11th message in a minute to the same agent, but not to another, and lets the minute pass', async () => {
    const { api, clock } = make();
    await api.fixture.ready();
    const agentId = await runningAgent(api);
    for (let i = 0; i < 10; i += 1)
      await ok(api.sendMessage({ sessionId: LIVE, agentId, text: `mensagem ${String(i)}` }));
    expect(await api.sendMessage({ sessionId: LIVE, agentId, text: 'mais uma' })).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED', status: 429 },
    });
    await ok(api.sendMessage({ sessionId: LIVE, agentId: null, text: 'para o TechLead' }));
    await clock.advance(61_000);
    await ok(api.sendMessage({ sessionId: LIVE, agentId, text: 'agora vai' }));
  });

  it('knows who is there: unknown session, unknown agent, ended agent, empty text, control server down', async () => {
    const { api } = make();
    await api.fixture.ready();
    expect(
      await api.sendMessage({ sessionId: 'nao-existe-123', agentId: null, text: 'oi' }),
    ).toMatchObject({ ok: false, error: { code: 'SESSION_NOT_FOUND' } });
    expect(
      await api.sendMessage({ sessionId: LIVE, agentId: 'nao-existe', text: 'oi' }),
    ).toMatchObject({ ok: false, error: { code: 'AGENT_NOT_FOUND' } });
    expect(
      await api.sendMessage({ sessionId: LIVE, agentId: await endedAgent(api), text: 'oi' }),
    ).toMatchObject({ ok: false, error: { code: 'AGENT_ENDED', status: 409 } });
    expect(await api.sendMessage({ sessionId: LIVE, agentId: null, text: '   ' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(
      await api.sendMessage({ sessionId: LIVE, agentId: null, text: 'x'.repeat(8001) }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });

    const down = make({ scenario: { controlServer: 'down' } });
    expect(
      await down.api.sendMessage({ sessionId: LIVE, agentId: null, text: 'oi' }),
    ).toMatchObject({ ok: false, error: { code: 'HOST_UNAVAILABLE', status: 503 } });
  });

  it.each([
    ['unconfirmed', 'unconfirmed', undefined],
    ['failed', 'failed', 'agent_ended'],
  ] as const)('scenario messageOutcome %s ends in %s', async (outcome, status, reason) => {
    const { api, clock } = make({ scenario: { messageOutcome: outcome } });
    await api.fixture.ready();
    const sent = await ok(api.sendMessage({ sessionId: LIVE, agentId: null, text: 'oi' }));
    await clock.advance(900);
    const final = await ok(api.getMessageStatus({ messageId: sent.messageId }));
    expect(final.status).toBe(status);
    expect(final.reason).toBe(reason);
  });
});

describe('pause, resume and stop', () => {
  it('a pause holds for at most the limit the main reports, then frees itself', async () => {
    const { api, clock } = make();
    await api.fixture.ready();
    const agentId = await runningAgent(api);
    const skip = await actionCount(api, agentId);
    const paused = await ok(api.pauseAgent({ sessionId: LIVE, agentId }));
    expect(paused).toMatchObject({ status: 'paused', maxPauseMs: 570_000 });
    expect(Date.parse(paused.expiresAt)).toBe(clock.now() + 570_000);
    let actions = await userActions(api, agentId, skip);
    expect(
      actions.map((e) => (e.kind === 'user_action' ? `${e.action}/${e.outcome}` : '')),
    ).toEqual(['pause/applied']);
    await clock.advance(571_000);
    actions = await userActions(api, agentId, skip);
    expect(
      actions.map((e) => (e.kind === 'user_action' ? `${e.action}/${e.outcome}` : '')),
    ).toEqual(['pause/applied', 'resume/applied']);
  });

  it('resume frees a pause at once and is harmless when nothing is paused', async () => {
    const { api } = make();
    await api.fixture.ready();
    const agentId = await runningAgent(api);
    const skip = await actionCount(api, agentId);
    expect(await ok(api.resumeAgent({ sessionId: LIVE, agentId }))).toEqual({ status: 'running' });
    expect(await userActions(api, agentId, skip)).toHaveLength(0);
    await ok(api.pauseAgent({ sessionId: LIVE, agentId }));
    expect(await ok(api.resumeAgent({ sessionId: LIVE, agentId }))).toEqual({ status: 'running' });
    expect(await userActions(api, agentId, skip)).toHaveLength(2);
  });

  it('stopping an agent asks the native dialog first; cancelled changes nothing but the audit trail', async () => {
    const { api, clock } = make();
    await api.fixture.ready();
    const agentId = await runningAgent(api);
    const skip = await actionCount(api, agentId);
    confirmAnswer = false;
    expect(await ok(api.stopAgent({ sessionId: LIVE, agentId }))).toEqual({ outcome: 'cancelled' });
    expect(confirmations).toEqual([{ method: 'stopAgent', input: { sessionId: LIVE, agentId } }]);
    let actions = await userActions(api, agentId, skip);
    expect(
      actions.map((e) =>
        e.kind === 'user_action' ? `${e.action}/${e.outcome}/${e.confirmation}` : '',
      ),
    ).toEqual(['stop_agent/cancelled/native_dialog']);

    confirmAnswer = true;
    expect(await ok(api.stopAgent({ sessionId: LIVE, agentId }))).toEqual({ outcome: 'stopping' });
    await clock.advance(700);
    actions = await userActions(api, agentId, skip);
    expect(
      actions.map((e) => (e.kind === 'user_action' ? `${e.action}/${e.outcome}` : '')),
    ).toEqual(['stop_agent/cancelled', 'stop_agent/queued', 'stop_agent/applied']);
  });

  it('without a registered dialog host the confirmation is a cancel (the safe default)', async () => {
    unregister?.();
    unregister = null;
    const { api } = make();
    await api.fixture.ready();
    expect(await ok(api.stopAgent({ sessionId: LIVE, agentId: await runningAgent(api) }))).toEqual({
      outcome: 'cancelled',
    });
  });

  it('R29: an external session stopped as a whole shows sessionStoppedAt and can be resumed', async () => {
    const { api } = make();
    await api.fixture.ready();
    expect(await ok(api.resumeSession({ sessionId: LIVE }))).toEqual({ outcome: 'not_stopped' });
    expect((await ok(api.getControlState({ sessionId: LIVE }))).sessionStoppedAt).toBeNull();
    expect(await ok(api.stopSession({ sessionId: LIVE }))).toEqual({ outcome: 'stopped' });
    expect((await ok(api.getControlState({ sessionId: LIVE }))).sessionStoppedAt).not.toBeNull();
    expect(await ok(api.resumeSession({ sessionId: LIVE }))).toEqual({ outcome: 'resumed' });
    expect((await ok(api.getControlState({ sessionId: LIVE }))).sessionStoppedAt).toBeNull();
  });

  it('stopping a session stops the playback; a second stop and an ended session say it is not active', async () => {
    const { api, clock } = make();
    await api.fixture.ready();
    expect(await ok(api.stopSession({ sessionId: LIVE }))).toEqual({ outcome: 'stopped' });
    expect(confirmations.map((c) => c.method)).toEqual(['stopSession']);
    const before = await ok(
      api.getSessionTimeline({ sessionId: LIVE, limit: 1, kinds: ['tool_end'] }),
    );
    await clock.advance(120_000);
    const after = await ok(
      api.getSessionTimeline({ sessionId: LIVE, limit: 1, kinds: ['tool_end'] }),
    );
    expect(after.items[0]?.event_id).toBe(before.items[0]?.event_id);
    const total = (
      await ok(api.getSessionTimeline({ sessionId: LIVE, kinds: ['tool_end'], limit: 200 }))
    ).items.length;
    await clock.advance(120_000);
    expect(
      (await ok(api.getSessionTimeline({ sessionId: LIVE, kinds: ['tool_end'], limit: 200 }))).items
        .length,
    ).toBe(total);
    expect(await api.stopSession({ sessionId: LIVE })).toMatchObject({
      ok: false,
      error: { code: 'SESSION_NOT_ACTIVE' },
    });
    const ended = expectedOf('landing-pequena').sessions[0] ?? '';
    expect(await api.stopSession({ sessionId: ended })).toMatchObject({
      ok: false,
      error: { code: 'SESSION_NOT_ACTIVE' },
    });
  });

  it('resuming is limited to 30 a minute (CONTROL_LIMIT), pausing has its own counter', async () => {
    const { api } = make();
    await api.fixture.ready();
    const agentId = await runningAgent(api);
    for (let i = 0; i < 30; i += 1) await ok(api.resumeAgent({ sessionId: LIVE, agentId }));
    expect(await api.resumeAgent({ sessionId: LIVE, agentId })).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });
    await ok(api.pauseAgent({ sessionId: LIVE, agentId }));
  });
});
