import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MessageStatusPayloadSchema, UserActionEventSchema } from '@escritorio/contracts';

import { createFakeDeps, type FakeDeps } from '../service/test-fakes.ts';
import { createControlApi, type ControlApi, type ControlApiEvent } from './control-api.ts';
import {
  createLoopbackTransport,
  createScriptedTransport,
  type LoopbackTransport,
} from './test-transports.ts';

const S = 'sess-0123456789abcdef';
const A = 'agent-a';
const B = 'agent-b';

let dataDir: string;
let fake: FakeDeps;
let clock: number;
const apis: ControlApi[] = [];

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), 'escritorio-ctl-api-'));
  fake = createFakeDeps();
  clock = Date.parse('2026-10-28T12:00:00.000Z');
});
afterEach(async () => {
  for (const api of apis.splice(0)) await api.dispose();
  await rm(dataDir, { recursive: true, force: true });
});

function initMessage(options: Record<string, unknown> = {}): unknown {
  return {
    type: 'init',
    v: 1,
    dataDir,
    pipeName: '\\\\.\\pipe\\escritorio-ctl-test-api',
    key: new Uint8Array(32).fill(3),
    options: { restrictAcl: false, fileLog: false, ...options },
  };
}

async function upApi(
  over: { keyStatus?: 'loaded' | 'restored_from_sealed'; options?: Record<string, unknown> } = {},
): Promise<{ api: ControlApi; events: ControlApiEvent[]; transport: LoopbackTransport }> {
  const transport = createLoopbackTransport({
    init: initMessage(over.options),
    deps: fake.deps,
    keyStatus: over.keyStatus ?? 'loaded',
  });
  const api = createControlApi({ transport, now: () => clock, warn: () => undefined });
  apis.push(api);
  const events: ControlApiEvent[] = [];
  api.onEvent((e) => events.push(e));
  await vi.waitFor(() => {
    expect(api.getState().server).toBe('up');
  });
  return { api, events, transport };
}

function userActions(events: readonly ControlApiEvent[]) {
  return events.flatMap((e) => (e.type === 'user_action' ? [e.event] : []));
}

describe('ControlApi', () => {
  it('enqueues, reports queued then delivered, and audits without the text', async () => {
    const { api, events } = await upApi();
    const text = 'segredo sk-ant-api03-FAKE-NAO-REAL-0000 do usuário';
    const r = await api.enqueueMessage({ sessionId: S, agentId: A, text });
    if (!r.ok) throw new Error(r.error.code);
    expect(r.value.status).toBe('queued');
    const call = fake.call({ session_id: S, agent_id: A, tool_use_id: 'toolu_d1' });
    expect(call.responses[0]?.action).toBe('message');
    await vi.waitFor(() => {
      expect(
        events.some((e) => e.type === 'message_status' && e.payload.status === 'delivered'),
      ).toBe(true);
    });
    const actions = userActions(events);
    expect(actions.map((a) => a.outcome)).toEqual(['queued', 'delivered']);
    for (const a of actions) {
      expect(UserActionEventSchema.safeParse(a).success).toBe(true);
      expect(a.action).toBe('message');
      expect(a.source).toBe('app');
      expect(a.agent_id).toBe(A);
      expect(a.content_sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(actions[1]?.tool_use_id).toBe('toolu_d1');
    for (const e of events) {
      if (e.type === 'message_status')
        expect(MessageStatusPayloadSchema.safeParse(e.payload).success).toBe(true);
    }
    expect(JSON.stringify(events)).not.toContain('segredo');
    expect(JSON.stringify(api.getState())).not.toContain('segredo');
  });

  it('validates inputs before anything leaves the main', async () => {
    const { api, transport } = await upApi();
    const before = transport.sent.length;
    const bad = [
      { sessionId: 'x', agentId: A, text: 'ok' },
      { sessionId: S, agentId: 'bad id!', text: 'ok' },
      { sessionId: S, agentId: A, text: '   ' },
      { sessionId: S, agentId: A, text: 'x'.repeat(8_001) },
      { sessionId: S, agentId: A, text: 'ok', extra: true },
    ];
    for (const input of bad) {
      const r = await api.enqueueMessage(input);
      expect(r.ok ? 'ok' : r.error.code).toBe('validation_failed');
      if (!r.ok) expect(r.error.problem.code).toBe('VALIDATION_FAILED');
    }
    expect((await api.pause({ sessionId: S, agentId: A, durationMs: 0 })).ok).toBe(false);
    expect((await api.pause({ sessionId: S, agentId: A, durationMs: 600_000 })).ok).toBe(false);
    expect(
      (await api.stop({ sessionId: S, agentId: A, confirmation: 'whatever' as never })).ok,
    ).toBe(false);
    expect(transport.sent.length).toBe(before);
  });

  it('limits messages to 10 per minute per agent (SR-039)', async () => {
    const { api, events } = await upApi();
    for (let i = 0; i < 10; i++) {
      expect(
        (await api.enqueueMessage({ sessionId: S, agentId: A, text: `m${String(i)}` })).ok,
      ).toBe(true);
    }
    const eleventh = await api.enqueueMessage({ sessionId: S, agentId: A, text: 'm10' });
    expect(eleventh.ok ? 'ok' : eleventh.error.code).toBe('rate_limited');
    if (!eleventh.ok) expect(eleventh.error.problem.code).toBe('RATE_LIMITED');
    expect((await api.enqueueMessage({ sessionId: S, agentId: B, text: 'other agent' })).ok).toBe(
      true,
    );
    expect((await api.enqueueMessage({ sessionId: S, agentId: null, text: 'main agent' })).ok).toBe(
      true,
    );
    clock += 60_001;
    expect((await api.enqueueMessage({ sessionId: S, agentId: A, text: 'later' })).ok).toBe(true);
    expect(userActions(events).some((a) => a.outcome === 'rejected')).toBe(true);
  });

  it('limits pause/resume/stop to 30 per minute for the app (SR-039)', async () => {
    const { api } = await upApi();
    for (let i = 0; i < 15; i++) {
      expect((await api.pause({ sessionId: S, agentId: A })).ok).toBe(true);
      expect((await api.resume({ sessionId: S, agentId: A })).ok).toBe(true);
    }
    const r = await api.stop({ sessionId: S, agentId: B });
    expect(r.ok ? 'ok' : r.error.code).toBe('rate_limited');
    clock += 60_001;
    expect((await api.stop({ sessionId: S, agentId: B })).ok).toBe(true);
  });

  it('pause returns maxPauseMs and expiresAt; resume runs; audits as applied', async () => {
    const { api, events } = await upApi({ options: { maxPauseMs: 120_000 } });
    const p = await api.pause({ sessionId: S, agentId: null, durationMs: 60_000 });
    if (!p.ok) throw new Error(p.error.code);
    // The server has its own clock (real time here): expiresAt ≈ now + 60 s.
    expect(p.value).toMatchObject({ status: 'paused', maxPauseMs: 120_000 });
    expect(Math.abs(Date.parse(p.value.expiresAt) - (Date.now() + 60_000))).toBeLessThan(5_000);
    expect((await api.pause({ sessionId: S, agentId: null, durationMs: 120_001 })).ok).toBe(false);
    const held = fake.call({ session_id: S, agent_id: null });
    expect(held.responses).toEqual([]);
    const r = await api.resume({ sessionId: S, agentId: null });
    expect(r).toEqual({ ok: true, value: { status: 'running' } });
    expect(held.responses).toEqual([{ action: 'none' }]);
    const actions = userActions(events);
    expect(actions.map((a) => `${a.action}:${a.outcome}`)).toContain('pause:applied');
    expect(actions.map((a) => `${a.action}:${a.outcome}`)).toContain('resume:applied');
    expect(actions.find((a) => a.action === 'pause')?.agent_id).toBeUndefined();
  });

  it('stop cancels queued messages, records the confirmation, and targetEnded fails the rest', async () => {
    const { api, events } = await upApi();
    const m1 = await api.enqueueMessage({ sessionId: S, agentId: A, text: 'a' });
    const m2 = await api.enqueueMessage({ sessionId: S, agentId: B, text: 'b' });
    if (!m1.ok || !m2.ok) throw new Error('enqueue');
    const s = await api.stop({ sessionId: S, agentId: A, confirmation: 'native_dialog' });
    expect(s).toEqual({ ok: true, value: { outcome: 'stopped' } });
    expect(
      events.some(
        (ev) =>
          ev.type === 'message_status' &&
          ev.payload.messageId === m1.value.messageId &&
          ev.payload.status === 'failed' &&
          ev.payload.reason === 'cancelled',
      ),
    ).toBe(true);
    const stopAction = userActions(events).find((a) => a.action === 'stop_agent');
    expect(stopAction?.confirmation).toBe('native_dialog');
    expect(fake.call({ session_id: S, agent_id: A }).responses).toEqual([{ action: 'deny' }]);
    const rejected = await api.enqueueMessage({ sessionId: S, agentId: A, text: 'no' });
    expect(rejected.ok ? 'ok' : rejected.error.code).toBe('target_stopped');

    const ended = await api.targetEnded({ sessionId: S, agentId: B });
    expect(ended).toEqual({ ok: true, value: { failedMessageIds: [m2.value.messageId] } });
    expect(
      events.some(
        (ev) =>
          ev.type === 'message_status' &&
          ev.payload.messageId === m2.value.messageId &&
          ev.payload.reason === 'agent_ended',
      ),
    ).toBe(true);
    await vi.waitFor(() => {
      expect(
        api.getState().targets.some((t) => t.target.agentId === A && t.stoppedAt !== null),
      ).toBe(true);
    });
  });

  it('stopSession consumes ONE token of CONTROL_RATE: 40 agents stop with one call', async () => {
    const { api, events, transport } = await upApi();
    const agents = Array.from({ length: 40 }, (_, i) => `agent-${String(i).padStart(2, '0')}`);
    const queued = await api.enqueueMessage({ sessionId: S, agentId: 'agent-07', text: 'na fila' });
    if (!queued.ok) throw new Error(queued.error.code);
    const before = transport.sent.length;
    const r = await api.stopSession({ sessionId: S, confirmation: 'native_dialog' });
    expect(r).toEqual({ ok: true, value: { outcome: 'stopped', cancelledMessages: 1 } });
    expect(transport.sent.slice(before).map((c) => c.cmd)).toEqual(['stopSession']);
    for (const agentId of [null, ...agents, 'agent-never-seen']) {
      expect(fake.call({ session_id: S, agent_id: agentId }).responses).toEqual([
        { action: 'deny' },
      ]);
    }
    expect(fake.call({ session_id: 'sess-another-0000001', agent_id: null }).responses).toEqual([
      { action: 'none' },
    ]);
    // Audit: one stop_session applied, no agent_id, the confirmation, no text; the queued message is cancelled.
    const stops = userActions(events).filter((a) => a.action === 'stop_session');
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({
      outcome: 'applied',
      confirmation: 'native_dialog',
      session_id: S,
    });
    expect(stops[0]?.agent_id).toBeUndefined();
    expect(UserActionEventSchema.safeParse(stops[0]).success).toBe(true);
    expect(
      events.some(
        (ev) =>
          ev.type === 'message_status' &&
          ev.payload.messageId === queued.value.messageId &&
          ev.payload.status === 'failed' &&
          ev.payload.reason === 'cancelled',
      ),
    ).toBe(true);
    // 29 tokens left in the minute.
    for (let i = 0; i < 29; i++)
      expect((await api.pause({ sessionId: 'sess-another-0000001', agentId: A })).ok).toBe(true);
    const over = await api.stopSession({ sessionId: 'sess-another-0000001' });
    expect(over.ok ? 'ok' : over.error.code).toBe('rate_limited');
    expect(
      userActions(events)
        .filter((a) => a.action === 'stop_session')
        .map((a) => a.outcome),
    ).toEqual(['applied', 'rejected']);
    await vi.waitFor(() => {
      const main = api
        .getState()
        .targets.find((t) => t.target.sessionId === S && t.target.agentId === null);
      expect(main?.stoppedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(api.getState().stoppedSessions.map((x) => x.sessionId)).toEqual([S]);
    });
  });

  it('stopSession validates its input before anything leaves the main', async () => {
    const { api, transport, events } = await upApi();
    const before = transport.sent.length;
    for (const input of [
      { sessionId: 'x' },
      { sessionId: S, agentId: null },
      { sessionId: S, confirmation: 'sim' },
    ]) {
      const r = await api.stopSession(input as never);
      expect(r.ok ? 'ok' : r.error.code).toBe('validation_failed');
    }
    expect(transport.sent.length).toBe(before);
    expect(
      userActions(events)
        .filter((a) => a.action === 'stop_session')
        .map((a) => a.outcome),
    ).toEqual(['rejected', 'rejected']);
  });

  it('message 101 of a target is refused with queue_full (QUEUE_FULL, 429) and audited without text', async () => {
    const { api, events } = await upApi();
    for (let i = 0; i < 100; i++) {
      if (i > 0 && i % 10 === 0) clock += 60_001; // MESSAGE_RATE is 10/min per agent
      const r = await api.enqueueMessage({ sessionId: S, agentId: A, text: `m${String(i)}` });
      expect(r.ok ? 'ok' : r.error.code).toBe('ok');
    }
    clock += 60_001;
    const r = await api.enqueueMessage({ sessionId: S, agentId: A, text: 'texto-da-101' });
    expect(r.ok ? 'ok' : r.error.code).toBe('queue_full');
    if (!r.ok) {
      expect(r.error.problem.code).toBe('QUEUE_FULL');
      expect(r.error.problem.status).toBe(429);
    }
    const last = userActions(events).at(-1);
    expect(last).toMatchObject({
      action: 'message',
      outcome: 'rejected',
      payload: { error: 'queue_full' },
    });
    expect(last?.content_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(events)).not.toContain('texto-da-101');
  });

  it('fails with control_unavailable when the server is not up, with no queue in the main', async () => {
    const transport = createScriptedTransport();
    const api = createControlApi({ transport, now: () => clock, warn: () => undefined });
    apis.push(api);
    const events: ControlApiEvent[] = [];
    api.onEvent((e) => events.push(e));
    expect(api.getState().server).toBe('starting');
    const r = await api.enqueueMessage({ sessionId: S, agentId: A, text: 'oi' });
    expect(r.ok ? 'ok' : r.error.code).toBe('control_unavailable');
    if (!r.ok) expect(r.error.problem.code).toBe('HOST_UNAVAILABLE');
    expect(transport.sent).toHaveLength(0);
    expect(userActions(events)[0]?.outcome).toBe('failed');
  });

  it('pending commands fail when the server exits; state and notices follow the transport', async () => {
    const transport = createScriptedTransport();
    const api = createControlApi({ transport, now: () => clock, warn: () => undefined });
    apis.push(api);
    const notices: string[] = [];
    api.onEvent((e) => {
      if (e.type === 'notice') notices.push(e.notice.kind);
    });
    transport.emit({ type: 'setup', keyStatus: 'restored_from_sealed' });
    transport.reply({
      type: 'status',
      server: 'up',
      pipeName: '\\\\.\\pipe\\x',
      aclApplied: false,
      maxPauseMs: 1000,
    });
    expect(api.getState()).toMatchObject({
      server: 'up',
      aclApplied: false,
      keyStatus: 'restored_from_sealed',
      maxPauseMs: 1000,
    });
    const pending = api.pause({ sessionId: S, agentId: A });
    transport.emit({ type: 'exited', code: 1, willRestart: true });
    const r = await pending;
    expect(r.ok ? 'ok' : r.error.code).toBe('control_unavailable');
    expect(api.getState().server).toBe('down');
    transport.emit({ type: 'starting', attempt: 2 });
    expect(api.getState().server).toBe('starting');
    transport.reply({ type: 'status', server: 'up', aclApplied: true });
    transport.reply({ type: 'event', event: { type: 'state_quarantined' } });
    transport.reply({ type: 'status', server: 'pipe_in_use' });
    transport.emit({ type: 'exited', code: 3, willRestart: false });
    expect(api.getState().server).toBe('pipe_in_use');
    expect(notices).toEqual([
      'key_restored',
      'acl_not_applied',
      'server_down',
      'server_restarted',
      'state_quarantined',
      'pipe_in_use',
    ]);
  });

  it('ignores invalid port messages and responses that do not match their command', async () => {
    const transport = createScriptedTransport();
    const warn = vi.fn();
    const api = createControlApi({ transport, now: () => clock, warn, commandTimeoutMs: 50 });
    apis.push(api);
    transport.reply({ type: 'status', server: 'up' });
    transport.reply({ type: 'status', server: 'up', secret: 'x' });
    expect(warn).toHaveBeenCalledWith('port_message_invalid');
    const p = api.pause({ sessionId: S, agentId: A });
    const id = transport.sent[0]?.id;
    transport.reply({ type: 'response', id, ok: true, value: { endsAt: 'soon' } });
    const r = await p;
    expect(r.ok ? 'ok' : r.error.code).toBe('internal');
    const timeout = await api.resume({ sessionId: S, agentId: A });
    expect(timeout.ok ? 'ok' : timeout.error.code).toBe('control_unavailable');
  });

  it('pause_auto_released from the server becomes a notice with the target', async () => {
    const { events } = await upApi({ options: { maxPauseMs: 1_000 } });
    const transportApi = apis[0];
    if (transportApi === undefined) throw new Error('no api');
    await transportApi.pause({ sessionId: S, agentId: A, durationMs: 50 });
    await vi.waitFor(() => {
      expect(
        events.some(
          (ev) =>
            ev.type === 'notice' &&
            ev.notice.kind === 'pause_auto_released' &&
            ev.notice.target.sessionId === S &&
            ev.notice.target.agentId === A,
        ),
      ).toBe(true);
    });
  });

  it('dispose shuts the transport down and later calls fail', async () => {
    const { api } = await upApi();
    await api.dispose();
    expect(api.getState().server).toBe('down');
    const r = await api.resume({ sessionId: S, agentId: A });
    expect(r.ok).toBe(false);
  });
});
