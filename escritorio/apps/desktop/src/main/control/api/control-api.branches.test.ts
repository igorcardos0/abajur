// Error and edge branches of the control API (QA-121): every case is driven by the scripted transport, synchronously;
// the only timer (command timeout) runs on Vitest's fake clock.
import { MessageStatusPayloadSchema, UserActionEventSchema, uuidv7 } from '@escritorio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HOST_ERROR_CODES } from '../host/port-protocol.ts';
import {
  createControlApi,
  MAX_DELIVERED_TRACKED,
  type ControlApiEvent,
  type ControlApiImpl,
} from './control-api.ts';
import { createScriptedTransport, type ScriptedTransport } from './test-transports.ts';

const S = 'sess-0123456789abcdef';
const A = 'agent-a';
const T0 = Date.parse('2026-10-28T12:00:00.000Z');

interface Up {
  readonly api: ControlApiImpl;
  readonly transport: ScriptedTransport;
  readonly events: ControlApiEvent[];
  readonly warn: ReturnType<typeof vi.fn<(code: string) => void>>;
  readonly clock: { t: number };
}

const apis: ControlApiImpl[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const api of apis.splice(0)) await api.dispose();
});

function make(over: { up?: boolean; commandTimeoutMs?: number; now?: () => number } = {}): Up {
  const transport = createScriptedTransport();
  const warn = vi.fn<(code: string) => void>();
  const clock = { t: T0 };
  const api = createControlApi({
    transport,
    now: over.now ?? (() => clock.t),
    warn,
    ...(over.commandTimeoutMs === undefined ? {} : { commandTimeoutMs: over.commandTimeoutMs }),
  });
  apis.push(api);
  const events: ControlApiEvent[] = [];
  api.onEvent((e) => events.push(e));
  if (over.up !== false) transport.reply({ type: 'status', server: 'up' });
  return { api, transport, events, warn, clock };
}

/** Answers the last command sent. */
function answer(
  t: ScriptedTransport,
  reply: { ok: true; value: unknown } | { ok: false; error: string },
) {
  const cmd = t.sent.at(-1);
  if (cmd === undefined) throw new Error('no command');
  t.reply({ type: 'response', id: cmd.id, ...reply });
}

function actions(events: readonly ControlApiEvent[]) {
  return events.flatMap((e) => (e.type === 'user_action' ? [e.event] : []));
}
function statuses(events: readonly ControlApiEvent[]) {
  return events.flatMap((e) => (e.type === 'message_status' ? [e.payload] : []));
}
function notices(events: readonly ControlApiEvent[]) {
  return events.flatMap((e) => (e.type === 'notice' ? [e.notice.kind] : []));
}

function delivered(t: ScriptedTransport, messageId: string, toolUseId: string | null = 'toolu_1') {
  t.reply({
    type: 'event',
    event: {
      type: 'message_delivered',
      messageId,
      target: { sessionId: S, agentId: A },
      toolUseId,
      at: new Date(T0).toISOString(),
    },
  });
}

describe('ControlApi error branches', () => {
  it('inputs that are not objects are refused without an audit record (no target to blame)', async () => {
    const { api, transport, events } = make();
    for (const bad of [null, 'x', 42]) {
      expect((await api.enqueueMessage(bad as never)).ok).toBe(false);
      expect((await api.pause(bad as never)).ok).toBe(false);
      expect((await api.resume(bad as never)).ok).toBe(false);
      expect((await api.stop(bad as never)).ok).toBe(false);
      expect((await api.stopSession(bad as never)).ok).toBe(false);
      expect((await api.targetEnded(bad as never)).ok).toBe(false);
    }
    expect(transport.sent).toHaveLength(0);
    expect(actions(events)).toHaveLength(0);
  });

  it('maps every host error code to the API code and audits domain refusals vs. failures', async () => {
    const { api, transport, events, clock } = make();
    const expected: Record<string, [string, string]> = {
      text_empty: ['text_empty', 'rejected'],
      text_too_long: ['text_too_long', 'rejected'],
      target_stopped: ['target_stopped', 'rejected'],
      queue_full: ['queue_full', 'rejected'],
      block_too_large: ['block_too_large', 'rejected'],
      duration_invalid: ['duration_invalid', 'rejected'],
      persist_failed: ['persist_failed', 'failed'],
      invalid_command: ['internal', 'failed'],
      shutting_down: ['control_unavailable', 'failed'],
      internal: ['internal', 'failed'],
    };
    expect(Object.keys(expected).sort()).toEqual([...HOST_ERROR_CODES].sort());
    for (const code of HOST_ERROR_CODES) {
      clock.t += 60_001; // MESSAGE_RATE
      const pending = api.enqueueMessage({ sessionId: S, agentId: A, text: 'oi' });
      answer(transport, { ok: false, error: code });
      const r = await pending;
      expect(r.ok ? 'ok' : r.error.code).toBe(expected[code]?.[0]);
      expect(actions(events).at(-1)?.outcome).toBe(expected[code]?.[1]);
    }
  });

  it('a transport that refuses or throws on send fails the command at once', async () => {
    const { api, transport, events } = make();
    transport.connected = false;
    const refused = await api.pause({ sessionId: S, agentId: A });
    expect(refused.ok ? 'ok' : refused.error.code).toBe('control_unavailable');
    transport.connected = true;
    vi.spyOn(transport, 'send').mockImplementation(() => {
      throw new Error('port closed');
    });
    const thrown = await api.resume({ sessionId: S, agentId: A });
    expect(thrown.ok ? 'ok' : thrown.error.code).toBe('control_unavailable');
    expect(actions(events).map((a) => `${a.action}:${a.outcome}`)).toEqual([
      'pause:failed',
      'resume:failed',
    ]);
  });

  it('a command without an answer times out; a late answer is ignored', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { api, transport, warn } = make({ commandTimeoutMs: 10_000 });
    const pending = api.stop({ sessionId: S, agentId: A });
    vi.advanceTimersByTime(9_999);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    vi.advanceTimersByTime(1);
    const r = await pending;
    expect(r.ok ? 'ok' : r.error.code).toBe('control_unavailable');
    expect(warn).toHaveBeenCalledWith('command_timeout');
    answer(transport, { ok: true, value: { alreadyStopped: false, cancelledMessageIds: [] } });
    expect(warn).not.toHaveBeenCalledWith('response_invalid');
  });

  it('pause, resume, stop, stopSession and targetEnded report failed commands', async () => {
    const { api, transport, events } = make();
    const calls: [() => Promise<{ ok: boolean }>, string][] = [
      [() => api.pause({ sessionId: S, agentId: A }), 'pause'],
      [() => api.resume({ sessionId: S, agentId: A }), 'resume'],
      [() => api.stop({ sessionId: S, agentId: A, confirmation: 'card' }), 'stop_agent'],
      [() => api.stopSession({ sessionId: S, confirmation: 'card' }), 'stop_session'],
    ];
    for (const [call, action] of calls) {
      const p = call();
      answer(transport, { ok: false, error: 'persist_failed' });
      expect((await p).ok).toBe(false);
      expect(actions(events).at(-1)).toMatchObject({ action, outcome: 'failed' });
    }
    const ended = api.targetEnded({ sessionId: S, agentId: null });
    answer(transport, { ok: false, error: 'internal' });
    const r = await ended;
    expect(r.ok ? 'ok' : r.error.code).toBe('internal');
  });

  it('targetEnded of the main thread fails its messages with session_ended', async () => {
    const { api, transport, events } = make();
    const m = uuidv7();
    const p = api.targetEnded({ sessionId: S, agentId: null });
    answer(transport, { ok: true, value: { failedMessageIds: [m] } });
    expect(await p).toEqual({ ok: true, value: { failedMessageIds: [m] } });
    expect(statuses(events).at(-1)).toMatchObject({
      messageId: m,
      status: 'failed',
      reason: 'session_ended',
    });
  });

  it('pause and resume are rate limited for the app (30/min) and audit the refusal', async () => {
    const { api, transport, events } = make();
    for (let i = 0; i < 30; i++) {
      const p = api.pause({ sessionId: S, agentId: A });
      answer(transport, { ok: true, value: { endsAt: T0 + 1_000 } });
      expect((await p).ok).toBe(true);
    }
    const pause = await api.pause({ sessionId: S, agentId: A });
    const resume = await api.resume({ sessionId: S, agentId: A });
    expect(pause.ok ? 'ok' : pause.error.code).toBe('rate_limited');
    expect(resume.ok ? 'ok' : resume.error.code).toBe('rate_limited');
    expect(
      actions(events)
        .slice(-2)
        .map((a) => [a.action, a.outcome, a.payload.error]),
    ).toEqual([
      ['pause', 'rejected', 'rate_limited'],
      ['resume', 'rejected', 'rate_limited'],
    ]);
  });

  it('server status `failed`, transport `failed`, repeated downs and `starting` during pipe_in_use', () => {
    const { api, transport, events, warn } = make();
    transport.reply({ type: 'status', server: 'failed', code: 'restart_limit' });
    expect(api.getState().server).toBe('down');
    transport.emit({ type: 'exited', code: null, willRestart: false }); // already notified: no second notice
    transport.reply({ type: 'status', server: 'up' });
    transport.reply({ type: 'status', server: 'failed' });
    transport.reply({ type: 'status', server: 'up' });
    transport.emit({ type: 'failed', code: 'entry missing!' }); // not a valid code: the notice is dropped
    expect(warn).toHaveBeenCalledWith('notice_invalid');
    expect(api.getState().server).toBe('down');
    transport.reply({ type: 'status', server: 'pipe_in_use' });
    transport.emit({ type: 'starting', attempt: 3 });
    transport.emit({ type: 'failed', code: 'restart_limit' });
    expect(api.getState().server).toBe('pipe_in_use');
    expect(notices(events)).toEqual([
      'server_down',
      'server_restarted',
      'server_down',
      'server_restarted',
      'pipe_in_use',
    ]);
  });

  it('message_requeued sets the message back to queued', () => {
    const { transport, events } = make();
    const m = uuidv7();
    transport.reply({
      type: 'event',
      event: { type: 'message_requeued', messageId: m, target: { sessionId: S, agentId: A } },
    });
    expect(statuses(events)).toEqual([
      { messageId: m, status: 'queued', updatedAt: new Date(T0).toISOString() },
    ]);
  });

  it('a delivery of a message this API did not enqueue takes its hash from the snapshot', () => {
    const { transport, events } = make();
    const m = uuidv7();
    const sha = 'c'.repeat(64);
    transport.reply({
      type: 'snapshot',
      snapshot: {
        targets: [],
        stoppedSessions: [],
        messages: [
          {
            id: m,
            target: { sessionId: S, agentId: A },
            status: 'queued',
            createdAt: new Date(T0).toISOString(),
            deliveredAt: null,
            toolUseId: null,
            failure: null,
            contentSha256: sha,
          },
        ],
      },
    });
    delivered(transport, m);
    expect(actions(events).at(-1)).toMatchObject({ outcome: 'delivered', content_sha256: sha });
    // Without a known hash the audit simply has none.
    delivered(transport, uuidv7());
    expect(actions(events).at(-1)?.content_sha256).toBeUndefined();
  });

  it('a clock out of the ISO range never lets an invalid status or audit record out', () => {
    // Year 10000+: `toISOString()` gives "+010000-…", which the contract timestamps refuse.
    const far = Date.parse('9999-12-31T23:59:59.000Z') + 400 * 86_400_000;
    const { transport, events, warn } = make({ now: () => far });
    transport.reply({
      type: 'event',
      event: {
        type: 'message_requeued',
        messageId: uuidv7(),
        target: { sessionId: S, agentId: A },
      },
    });
    delivered(transport, uuidv7());
    expect(warn).toHaveBeenCalledWith('message_status_invalid');
    expect(warn).toHaveBeenCalledWith('user_action_invalid');
    for (const p of statuses(events))
      expect(MessageStatusPayloadSchema.safeParse(p).success).toBe(true);
    for (const a of actions(events)) expect(UserActionEventSchema.safeParse(a).success).toBe(true);
  });

  it('a throwing listener is reported and the others still get the event', () => {
    const { api, transport, warn } = make();
    const seen: string[] = [];
    api.onEvent(() => {
      throw new Error('listener bug');
    });
    api.onEvent((e) => seen.push(e.type));
    transport.reply({ type: 'event', event: { type: 'state_quarantined' } });
    expect(warn).toHaveBeenCalledWith('listener_error');
    expect(seen).toEqual(['notice']);
  });

  it('uses console.warn with a code when no sink is given', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const transport = createScriptedTransport();
    const api = createControlApi({ transport });
    apis.push(api);
    transport.reply({ type: 'nope' });
    expect(spy).toHaveBeenCalledWith('[control] port_message_invalid');
  });

  it('keeps at most MAX_DELIVERED_TRACKED delivered messages for markUnconfirmed (the oldest goes first)', () => {
    const { api, transport } = make();
    const ids = Array.from({ length: MAX_DELIVERED_TRACKED + 1 }, () => uuidv7());
    for (const id of ids) delivered(transport, id);
    expect(api.markUnconfirmed(ids[0] ?? '')).toBe(false);
    expect(api.markUnconfirmed(ids[1] ?? '')).toBe(true);
    expect(api.markUnconfirmed(ids.at(-1) ?? '')).toBe(true);
  });

  it('keeps at most 10 000 enqueued hashes (the oldest goes first)', async () => {
    const { api, transport, events, clock } = make();
    const ids: string[] = [];
    for (let i = 0; i < 10_001; i++) {
      // A new agent every 10 messages keeps MESSAGE_RATE out of the way.
      const p = api.enqueueMessage({
        sessionId: S,
        agentId: `a${String(Math.floor(i / 10))}`,
        text: 'x',
      });
      const id = uuidv7();
      ids.push(id);
      answer(transport, { ok: true, value: { messageId: id, contentSha256: 'd'.repeat(64) } });
      expect((await p).ok).toBe(true);
    }
    clock.t += 1;
    delivered(transport, ids[0] ?? '');
    expect(actions(events).at(-1)?.content_sha256).toBeUndefined();
    delivered(transport, ids[1] ?? '');
    expect(actions(events).at(-1)?.content_sha256).toBe('d'.repeat(64));
  });

  it('dispose fails pending commands, survives a throwing shutdown and ignores later transport events', async () => {
    const { api, transport, events } = make();
    vi.spyOn(transport, 'shutdown').mockImplementation(() => Promise.reject(new Error('gone')));
    const pending = api.pause({ sessionId: S, agentId: A });
    const before = events.length;
    await api.dispose();
    const r = await pending;
    expect(r.ok ? 'ok' : r.error.code).toBe('control_unavailable');
    transport.reply({ type: 'status', server: 'up' });
    transport.emit({ type: 'exited', code: 1, willRestart: false });
    expect(api.getState().server).toBe('down');
    expect(events.length).toBe(before);
    await api.dispose(); // idempotent
  });

  it('markUnconfirmed ignores ids that are not strings', () => {
    const { api } = make();
    expect(api.markUnconfirmed(42 as unknown as string)).toBe(false);
  });
});
