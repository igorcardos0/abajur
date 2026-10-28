// Unit tests of the control service with a fake pipe server (fake PendingCalls), a fake store and fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ControlState } from '../domain/control-state.ts';
import type { PersistedControlState } from '../domain/persisted-state.ts';
import type { PipeServer, PipeServerOptions } from '../server/pipe-server.ts';
import {
  MAX_HELD_PER_SESSION,
  MAX_QUEUED_PER_TARGET,
  type ControlLogRecord,
  type ControlRequest,
  type ControlResponse,
  type PendingCall,
} from '../shared/ports.ts';
import type { LoadOutcome, StateFileStore } from '../store/state-file.ts';
import {
  ControlServiceError,
  createControlService,
  type ControlService,
  type ControlServiceEvent,
  type ControlServiceOptions,
} from './control-service.ts';

const S = 'sess-0123456789abcdef';
const A = 'agent-a';
const B = 'agent-b';
const KEY = new Uint8Array(32).fill(7);

interface FakeCall extends PendingCall {
  readonly responses: ControlResponse[];
  /** The client goes away (e.g. hit its max_wait). */
  hangUp(): void;
}

function makeCall(
  req: {
    session_id?: string;
    agent_id?: string | null;
    tool_use_id?: string | null;
    truncated?: boolean;
  },
  opts: { failRespond?: boolean } = {},
): FakeCall {
  const responses: ControlResponse[] = [];
  const listeners: (() => void)[] = [];
  let closed = false;
  const request: ControlRequest = {
    v: 1,
    hook_event_name: 'PreToolUse',
    session_id: req.session_id ?? S,
    agent_id: req.agent_id === undefined ? A : req.agent_id,
    agent_type: 'worker',
    tool_name: 'Bash',
    tool_use_id: req.tool_use_id === undefined ? 'toolu_1' : req.tool_use_id,
    truncated: req.truncated ?? false,
    stdin_bytes: req.truncated === true ? 2 * 1024 * 1024 : 100,
  };
  return {
    request,
    receivedAt: Date.now(),
    get closed() {
      return closed;
    },
    responses,
    respond(r) {
      if (closed) return false;
      closed = true;
      if (opts.failRespond === true) return false;
      responses.push(r);
      return true;
    },
    onClose(l) {
      listeners.push(l);
    },
    hangUp() {
      if (closed) return;
      closed = true;
      for (const l of listeners) l();
    },
  };
}

interface Harness {
  service: ControlService;
  events: ControlServiceEvent[];
  saves: PersistedControlState[];
  call(req?: Parameters<typeof makeCall>[0], opts?: Parameters<typeof makeCall>[1]): FakeCall;
  serverClosed: () => boolean;
  serverOptions: () => PipeServerOptions;
}

async function harness(
  over: Partial<ControlServiceOptions> = {},
  store: { initial?: PersistedControlState | null; outcome?: LoadOutcome; failSave?: boolean } = {},
): Promise<Harness> {
  const events: ControlServiceEvent[] = [];
  const saves: PersistedControlState[] = [];
  let onCall: ((c: PendingCall) => void) | undefined;
  let captured: PipeServerOptions | undefined;
  let closed = false;
  const fakeStore: StateFileStore = {
    load: () =>
      Promise.resolve({ state: store.initial ?? null, outcome: store.outcome ?? 'missing' }),
    save: (s) => {
      if (store.failSave === true) return Promise.reject(new Error('disk full'));
      saves.push(s);
      return Promise.resolve();
    },
  };
  const service = await createControlService({
    pipeName: '\\\\.\\pipe\\escritorio-ctl-test-unit',
    key: KEY,
    stateDir: 'C:\\nowhere',
    onEvent: (e) => events.push(e),
    restrictAcl: false,
    now: () => Date.now(),
    monotonic: () => Date.now(),
    ...over,
    deps: {
      startPipeServer: (o) => {
        onCall = o.onCall;
        captured = o;
        const server: PipeServer = {
          pipeName: o.pipeName,
          pendingCount: 0,
          close: () => {
            closed = true;
            return Promise.resolve();
          },
        };
        return Promise.resolve(server);
      },
      createStateFileStore: () => fakeStore,
      ...over.deps,
    },
  });
  return {
    service,
    events,
    saves,
    call(req = {}, opts = {}) {
      const c = makeCall(req, opts);
      if (onCall === undefined) throw new Error('no server');
      onCall(c);
      return c;
    },
    serverClosed: () => closed,
    serverOptions: () => {
      if (captured === undefined) throw new Error('no server');
      return captured;
    },
  };
}

const tA = { sessionId: S, agentId: A };
const tB = { sessionId: S, agentId: B };
const tMain = { sessionId: S, agentId: null };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-10-28T12:00:00.000Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createControlService', () => {
  it('answers synchronously for a target that is not paused (no await between onCall and respond)', async () => {
    const h = await harness();
    const c = h.call();
    expect(c.responses).toEqual([{ action: 'none' }]);
  });

  it('delivers a message only to the exact target and emits message_delivered', async () => {
    const h = await harness();
    const r = await h.service.enqueueMessage(tA, 'olá');
    expect(r.ok).toBe(true);
    const main = h.call({ agent_id: null });
    const other = h.call({ agent_id: B });
    expect(main.responses).toEqual([{ action: 'none' }]);
    expect(other.responses).toEqual([{ action: 'none' }]);
    const a = h.call({ agent_id: A, tool_use_id: 'toolu_abc' });
    expect(a.responses[0]?.action).toBe('message');
    const delivered = h.events.find((e) => e.type === 'message_delivered');
    expect(delivered).toMatchObject({
      type: 'message_delivered',
      target: tA,
      toolUseId: 'toolu_abc',
    });
    expect(h.call().responses).toEqual([{ action: 'none' }]);
    await vi.waitFor(() => {
      expect(h.saves.length).toBeGreaterThanOrEqual(2); // enqueue + background save of the delivery
    });
  });

  it('resolves enqueueMessage only after the state was saved', async () => {
    const h = await harness();
    await h.service.enqueueMessage(tA, 'x');
    expect(h.saves.at(-1)?.messages.length).toBe(1);
  });

  it('requeues the message when respond returns false, then delivers it to the next call', async () => {
    const h = await harness();
    const r = await h.service.enqueueMessage(tA, 'tente de novo');
    if (!r.ok) throw new Error('enqueue failed');
    h.call({}, { failRespond: true });
    expect(h.events).toContainEqual({
      type: 'message_requeued',
      messageId: r.value.messageId,
      target: tA,
    });
    const next = h.call();
    expect(next.responses[0]?.action).toBe('message');
    expect(h.events.filter((e) => e.type === 'message_delivered')).toHaveLength(1);
  });

  it(`answers none at once above ${String(MAX_HELD_PER_SESSION)} held calls in a session`, async () => {
    const h = await harness();
    await h.service.pause(tA, 60_000);
    await h.service.pause(tB, 60_000);
    const held: FakeCall[] = [];
    for (let i = 0; i < MAX_HELD_PER_SESSION; i++)
      held.push(h.call({ agent_id: i % 2 === 0 ? A : B }));
    expect(h.service.heldCount).toBe(MAX_HELD_PER_SESSION);
    expect(held.every((c) => c.responses.length === 0)).toBe(true);
    const extra = h.call({ agent_id: A });
    expect(extra.responses).toEqual([{ action: 'none' }]);
    // Another session is not affected by this session's cap.
    await h.service.pause({ sessionId: 'sess-other-session', agentId: A }, 60_000);
    const otherSession = h.call({ session_id: 'sess-other-session' });
    expect(otherSession.responses).toEqual([]);
  });

  it('auto-releases at the end of the pause with none and emits pause_auto_released', async () => {
    const h = await harness({ maxPauseMs: 1_500 });
    await h.service.pause(tA, 1_500);
    const c1 = h.call();
    const c2 = h.call();
    expect(h.service.heldCount).toBe(2);
    vi.advanceTimersByTime(1_499);
    expect(c1.responses).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(c1.responses).toEqual([{ action: 'none' }]);
    expect(c2.responses).toEqual([{ action: 'none' }]);
    expect(h.events).toContainEqual(
      expect.objectContaining({ type: 'pause_auto_released', target: tA, heldReleased: 2 }),
    );
    expect(h.call().responses).toEqual([{ action: 'none' }]); // not held anymore
  });

  it('emits pause_auto_released even with no held call', async () => {
    const h = await harness();
    await h.service.pause(tMain, 1_000);
    vi.advanceTimersByTime(1_000);
    expect(h.events).toContainEqual(
      expect.objectContaining({ type: 'pause_auto_released', target: tMain, heldReleased: 0 }),
    );
  });

  it('resume releases at once and a message queued during the pause goes to the first released call', async () => {
    const h = await harness();
    await h.service.pause(tA, 60_000);
    const first = h.call({ tool_use_id: 'toolu_first' });
    const second = h.call({ tool_use_id: 'toolu_second' });
    await h.service.enqueueMessage(tA, 'durante a pausa');
    expect(first.responses).toEqual([]);
    const r = await h.service.resume(tA);
    expect(r).toEqual({ wasPaused: true, released: 2 });
    expect(first.responses[0]?.action).toBe('message');
    expect(second.responses).toEqual([{ action: 'none' }]);
    expect(h.events).toContainEqual(
      expect.objectContaining({ type: 'message_delivered', toolUseId: 'toolu_first' }),
    );
  });

  it('releases a held call at receivedAt + clientMaxWait − margin with none, while the pause stays on', async () => {
    const h = await harness({ maxPauseMs: 60_000, clientMaxWaitMs: 3_000, releaseMarginMs: 500 });
    await h.service.pause(tA, 60_000);
    const c = h.call();
    vi.advanceTimersByTime(2_499);
    expect(c.responses).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(c.responses).toEqual([{ action: 'none' }]);
    expect(h.events.some((e) => e.type === 'pause_auto_released')).toBe(false);
    expect(h.call().responses).toEqual([]); // still paused: the next call is held again
  });

  it('a pause renewed while calls are held keeps them until the new end', async () => {
    const h = await harness();
    await h.service.pause(tA, 1_000);
    const c = h.call();
    vi.advanceTimersByTime(500);
    await h.service.pause(tA, 1_000);
    vi.advanceTimersByTime(999);
    expect(c.responses).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(c.responses).toEqual([{ action: 'none' }]);
  });

  it('stop during a pause answers deny to the held calls, persists, and keeps denying', async () => {
    const h = await harness();
    await h.service.pause(tA, 60_000);
    const c1 = h.call();
    const c2 = h.call();
    const r = await h.service.stop(tA);
    expect(r.alreadyStopped).toBe(false);
    expect(c1.responses).toEqual([{ action: 'deny' }]);
    expect(c2.responses).toEqual([{ action: 'deny' }]);
    expect(h.saves.at(-1)?.stops).toHaveLength(1);
    expect(h.call().responses).toEqual([{ action: 'deny' }]);
    expect(h.call({ agent_id: B }).responses).toEqual([{ action: 'none' }]);
    vi.advanceTimersByTime(60_000);
    expect(h.events.some((e) => e.type === 'pause_auto_released')).toBe(false);
  });

  it('targetEnded clears the stop', async () => {
    const h = await harness();
    await h.service.stop(tA);
    expect(h.call().responses).toEqual([{ action: 'deny' }]);
    await h.service.targetEnded(tA);
    expect(h.call().responses).toEqual([{ action: 'none' }]);
  });

  it('targetEnded of a subagent acts on the exact target only', async () => {
    const h = await harness();
    await h.service.stop(tA);
    await h.service.stop(tB);
    await h.service.targetEnded(tA);
    expect(h.call({ agent_id: A }).responses).toEqual([{ action: 'none' }]);
    expect(h.call({ agent_id: B }).responses).toEqual([{ action: 'deny' }]); // sibling untouched
  });

  it('targetEnded of the main agent ends the whole session: subagents, pauses, held calls and queues', async () => {
    const h = await harness();
    const C = 'agent-c';
    const OTHER = 'sess-other-session';
    const tC = { sessionId: S, agentId: C };
    const tOther = { sessionId: OTHER, agentId: A };
    const tOtherStopped = { sessionId: OTHER, agentId: B };

    // Session S: A stopped, B has two queued messages, C paused with a held call and a queued message.
    await h.service.stop(tA);
    const b1 = await h.service.enqueueMessage(tB, 'b1');
    const b2 = await h.service.enqueueMessage(tB, 'b2');
    await h.service.pause(tC, 60_000);
    const heldC = h.call({ agent_id: C });
    const c1 = await h.service.enqueueMessage(tC, 'c1');
    if (!b1.ok || !b2.ok || !c1.ok) throw new Error('enqueue failed');
    expect(heldC.responses).toEqual([]);

    // Another session: a stop, a pause with a held call and a queued message.
    await h.service.stop(tOtherStopped);
    await h.service.pause(tOther, 60_000);
    const heldOther = h.call({ session_id: OTHER, agent_id: A });
    const o1 = await h.service.enqueueMessage(tOther, 'o1');
    if (!o1.ok) throw new Error('enqueue failed');

    const result = await h.service.targetEnded(tMain);

    // Messages of the session failed, in creation order; none from the other session.
    expect(result.failedMessageIds).toEqual([
      b1.value.messageId,
      b2.value.messageId,
      c1.value.messageId,
    ]);
    // The held call of C was released with none (never deny, never the failed message).
    expect(heldC.responses).toEqual([{ action: 'none' }]);
    expect(h.service.heldCount).toBe(1); // only the other session's call is still held
    // Nothing denies anymore in the ended session.
    for (const agent of [A, B, C, null]) {
      expect(h.call({ agent_id: agent }).responses).toEqual([{ action: 'none' }]);
    }
    // Persisted: no stop left in S, the stop of the other session survives.
    const saved = h.saves.at(-1);
    expect(saved?.stops.map((s) => s.sessionId)).toEqual([OTHER]);
    // The pause timer of S is gone (no auto-release notice), the other session keeps its own.
    vi.advanceTimersByTime(60_000);
    const autoReleased = h.events.filter((e) => e.type === 'pause_auto_released');
    expect(autoReleased).toHaveLength(1);
    expect(autoReleased[0]).toMatchObject({ target: tOther, heldReleased: 1 });
    // Other session: held call got the queued message on release, stop still denies.
    expect(heldOther.responses[0]?.action).toBe('message');
    expect(h.call({ session_id: OTHER, agent_id: B }).responses).toEqual([{ action: 'deny' }]);
    const view = h.service.snapshot();
    expect(view.messages.filter((m) => m.target.sessionId === S && m.status === 'queued')).toEqual(
      [],
    );
    expect(
      view.messages.filter((m) => m.target.sessionId === S && m.status === 'failed'),
    ).toHaveLength(3);
  });

  it('a client that goes away is removed from the held calls', async () => {
    const h = await harness();
    await h.service.pause(tA, 60_000);
    const c = h.call();
    expect(h.service.heldCount).toBe(1);
    c.hangUp();
    expect(h.service.heldCount).toBe(0);
    await h.service.resume(tA);
    expect(c.responses).toEqual([]);
  });

  it('close() releases every held call with none and closes the server', async () => {
    const h = await harness();
    await h.service.pause(tA, 60_000);
    await h.service.pause(tMain, 60_000);
    const calls = Array.from({ length: 10 }, (_, i) =>
      h.call({ agent_id: i % 2 === 0 ? A : null }),
    );
    await h.service.close();
    expect(calls.every((c) => c.responses.length === 1 && c.responses[0]?.action === 'none')).toBe(
      true,
    );
    expect(h.serverClosed()).toBe(true);
    expect(h.service.heldCount).toBe(0);
    await expect(h.service.enqueueMessage(tA, 'x')).rejects.toBeInstanceOf(ControlServiceError);
  });

  it('loads the persisted state before opening the pipe: a stop denies the first call', async () => {
    const prev = new ControlState({
      now: () => Date.now(),
      newId: () => '01890000-0000-7000-8000-000000000001',
    });
    prev.stop(tA);
    const h = await harness({}, { initial: prev.toPersisted(), outcome: 'loaded' });
    expect(h.call().responses).toEqual([{ action: 'deny' }]);
  });

  it('emits state_quarantined when the store quarantined a corrupt file', async () => {
    const h = await harness({}, { initial: null, outcome: 'corrupt_quarantined' });
    expect(h.events).toContainEqual({ type: 'state_quarantined' });
  });

  it('rejects a command with persist_failed when the disk write fails, without breaking decisions', async () => {
    const h = await harness({}, { failSave: true });
    await expect(h.service.stop(tA)).rejects.toMatchObject({ code: 'persist_failed' });
    expect(h.call().responses).toEqual([{ action: 'deny' }]); // in-memory state still applies
  });

  it('passes pipe server tuning through and never keeps decisions waiting on onEvent errors', async () => {
    const h = await harness({
      pipeServerOptions: { msFrom: 'connection' },
      onEvent: () => {
        throw new Error('listener bug');
      },
    });
    expect(h.serverOptions().msFrom).toBe('connection');
    await h.service.enqueueMessage(tA, 'x');
    expect(h.call().responses[0]?.action).toBe('message');
  });

  it('rejects invalid options with a code', async () => {
    await expect(harness({ key: new Uint8Array(16) })).rejects.toMatchObject({
      code: 'invalid_options',
    });
    await expect(harness({ clientMaxWaitMs: 1_000, releaseMarginMs: 1_000 })).rejects.toMatchObject(
      {
        code: 'invalid_options',
      },
    );
  });

  it('applies the ACL after listen when asked and reports it in status', async () => {
    const restrict = vi.fn(() => Promise.resolve({ applied: true }));
    const h = await harness({
      restrictAcl: true,
      userSid: 'S-1-5-21-1-2-3-1001',
      deps: { restrictPipeToUser: restrict },
    });
    expect(restrict).toHaveBeenCalledWith(
      '\\\\.\\pipe\\escritorio-ctl-test-unit',
      'S-1-5-21-1-2-3-1001',
    );
    expect(h.service.status.aclApplied).toBe(true);
    const h2 = await harness({
      restrictAcl: true,
      userSid: 'S-1-5-21-1-2-3-1001',
      deps: { restrictPipeToUser: () => Promise.resolve({ applied: false, code: 'TIMEOUT' }) },
    });
    expect(h2.service.status.aclApplied).toBe(false);
  });
});

describe('createControlService: stop of a whole session (L-20)', () => {
  it('one command: held calls of every agent get deny, the stop is on disk first, a new agent is denied', async () => {
    const h = await harness();
    const q = await h.service.enqueueMessage(tB, 'na fila');
    if (!q.ok) throw new Error('enqueue failed');
    await h.service.pause(tA, 60_000);
    await h.service.pause(tMain, 60_000);
    const heldA = h.call({ agent_id: A });
    const heldMain = h.call({ agent_id: null });
    const heldTruncated = h.call({ agent_id: 'agent-forjado', truncated: true });
    expect(h.service.heldCount).toBe(3);

    const savesBefore = h.saves.length;
    const r = await h.service.stopSession(S);
    expect(r).toEqual({ alreadyStopped: false, cancelledMessageIds: [q.value.messageId] });
    expect(h.saves.length).toBeGreaterThan(savesBefore);
    expect(h.saves.at(-1)?.sessionStops.map((x) => x.sessionId)).toEqual([S]);
    for (const c of [heldA, heldMain, heldTruncated])
      expect(c.responses).toEqual([{ action: 'deny' }]);
    expect(h.service.heldCount).toBe(0);
    for (const agent of [A, B, null, 'agent-nunca-visto']) {
      expect(h.call({ agent_id: agent }).responses).toEqual([{ action: 'deny' }]);
    }
    expect(h.call({ session_id: 'sess-other-session', agent_id: A }).responses).toEqual([
      { action: 'none' },
    ]);
    // The pause timers of the session are gone: no auto-release notice later.
    vi.advanceTimersByTime(60_000);
    expect(h.events.some((e) => e.type === 'pause_auto_released')).toBe(false);
    expect(await h.service.stopSession(S)).toEqual({
      alreadyStopped: true,
      cancelledMessageIds: [],
    });
  });

  it('survives a restart of the service and is cleared when the session ends', async () => {
    const h1 = await harness();
    await h1.service.stopSession(S);
    const saved = h1.saves.at(-1);
    if (saved === undefined) throw new Error('no save');
    await h1.service.close();
    const h2 = await harness({}, { initial: saved, outcome: 'loaded' });
    expect(h2.call({ agent_id: 'agent-depois-do-reinicio' }).responses).toEqual([
      { action: 'deny' },
    ]);
    await h2.service.targetEnded(tMain);
    expect(h2.call({ agent_id: 'agent-depois-do-reinicio' }).responses).toEqual([
      { action: 'none' },
    ]);
    expect(h2.saves.at(-1)?.sessionStops).toEqual([]);
  });
});

describe('createControlService: truncated requests (contract v0.3 §5, SEC-007)', () => {
  function logged(): { logs: ControlLogRecord[]; log: (r: ControlLogRecord) => void } {
    const logs: ControlLogRecord[] = [];
    return { logs, log: (r) => logs.push(r) };
  }

  it('a stop of the main agent denies a truncated call that claims to be a subagent', async () => {
    const { logs, log } = logged();
    const h = await harness({ log });
    await h.service.stop(tMain);
    expect(h.call({ agent_id: 'agent-forjado', truncated: true }).responses).toEqual([
      { action: 'deny' },
    ]);
    // The same claim without truncated is the exact target: not stopped.
    expect(h.call({ agent_id: 'agent-forjado' }).responses).toEqual([{ action: 'none' }]);
    expect(logs.map((r) => r.status)).toContain('truncated-deny');
  });

  it('never delivers a message to a truncated call, nor takes it from the queue', async () => {
    const { logs, log } = logged();
    const h = await harness({ log });
    const q = await h.service.enqueueMessage(tA, 'só para a chamada exata');
    if (!q.ok) throw new Error('enqueue failed');
    expect(h.call({ agent_id: A, truncated: true }).responses).toEqual([{ action: 'none' }]);
    expect(h.events.some((e) => e.type === 'message_delivered')).toBe(false);
    expect(h.call({ agent_id: A }).responses[0]?.action).toBe('message');
    const truncatedLogs = logs.filter((r) => r.status.startsWith('truncated-'));
    expect(truncatedLogs.map((r) => r.status)).toEqual(['truncated-none']);
    // Only allowlisted fields (SR-033).
    for (const r of truncatedLogs) {
      expect(Object.keys(r).sort()).toEqual([
        'agent_id',
        'hook_event_name',
        'session_id',
        'status',
        'tool_name',
        'ts',
      ]);
    }
  });

  it('a pause of any target holds it; released only when no pause of the session is left', async () => {
    const { logs, log } = logged();
    const h = await harness({ log });
    await h.service.pause(tA, 60_000);
    await h.service.pause(tB, 30_000);
    const c = h.call({ agent_id: null, truncated: true });
    expect(c.responses).toEqual([]);
    expect(h.service.heldCount).toBe(1);
    expect(logs.map((r) => r.status)).toContain('truncated-held');
    await h.service.resume(tA); // B still paused: keeps holding
    expect(c.responses).toEqual([]);
    vi.advanceTimersByTime(30_000); // B's pause expires: nothing paused, nothing stopped -> none
    expect(c.responses).toEqual([{ action: 'none' }]);
    expect(h.service.heldCount).toBe(0);
  });

  it('a stop of any target while it is held answers deny at once', async () => {
    const h = await harness();
    await h.service.pause(tA, 60_000);
    const c = h.call({ agent_id: A, truncated: true });
    expect(c.responses).toEqual([]);
    await h.service.stop(tB);
    expect(c.responses).toEqual([{ action: 'deny' }]);
  });

  it('is released at receivedAt + clientMaxWait − margin with none, like any held call', async () => {
    const h = await harness({ maxPauseMs: 60_000, clientMaxWaitMs: 3_000, releaseMarginMs: 500 });
    await h.service.pause(tA, 60_000);
    const c = h.call({ agent_id: 'agent-forjado', truncated: true });
    vi.advanceTimersByTime(2_499);
    expect(c.responses).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(c.responses).toEqual([{ action: 'none' }]);
  });

  it('the end of the session releases it with none', async () => {
    const h = await harness();
    await h.service.pause(tA, 60_000);
    const c = h.call({ agent_id: A, truncated: true });
    await h.service.targetEnded(tMain);
    expect(c.responses).toEqual([{ action: 'none' }]);
    expect(h.service.heldCount).toBe(0);
  });
});

describe('createControlService: queue_full', () => {
  it(`passes the domain refusal through: message ${String(MAX_QUEUED_PER_TARGET + 1)} of a target`, async () => {
    const h = await harness();
    for (let i = 0; i < MAX_QUEUED_PER_TARGET; i++) {
      expect((await h.service.enqueueMessage(tA, `m${String(i)}`)).ok).toBe(true);
    }
    const saves = h.saves.length;
    expect(await h.service.enqueueMessage(tA, 'a mais')).toEqual({
      ok: false,
      error: 'queue_full',
    });
    expect(h.saves.length).toBe(saves);
  });
});
