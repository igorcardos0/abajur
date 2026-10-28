// Techlead, O3-CORR ciclo 2: at boot the ingestor ends targets (sessions already ended in the spool) before the
// control server is up. Before: one `control_target_ended:control_unavailable` warning per target and the target was
// lost for the control. Now: queued, de-duplicated, delivered when the control is up, without a warning.
import { describe, expect, it } from 'vitest';

import type { ControlServerState } from '../control/api/control-api.ts';
import { createEndedTargetRelay } from './ended-targets.ts';

type Code = 'control_unavailable' | 'internal' | null;

function fakeControl(initial: ControlServerState) {
  const calls: { sessionId: string; agentId: string | null }[] = [];
  const state = { server: initial, answer: null as Code };
  const control = {
    getState: () => ({ server: state.server }) as never,
    targetEnded: (t: { sessionId: string; agentId: string | null }) => {
      calls.push(t);
      const code = state.answer;
      return Promise.resolve(
        code === null
          ? { ok: true as const, value: { failedMessageIds: [] } }
          : { ok: false as const, error: { code, problem: {} as never } },
      );
    },
  };
  return { control, calls, state };
}

const tick = () => new Promise((r) => setImmediate(r));
const A = { sessionId: 'sess-aaaaaaaa', agentId: null };
const B = { sessionId: 'sess-bbbbbbbb', agentId: 'agent-1' };

describe('ended targets relay', () => {
  it('control absent or not up: queued without any warning, delivered once when it comes up', async () => {
    const warns: string[] = [];
    const slot: { current?: ReturnType<typeof fakeControl> } = {};
    const relay = createEndedTargetRelay({
      getControl: () => slot.current?.control,
      warn: (c) => warns.push(c),
    });
    relay.push(A);
    relay.push(B);
    relay.push(A); // the same target twice: once
    expect(relay.size()).toBe(2);
    const current = fakeControl('starting');
    slot.current = current;
    relay.flush();
    expect(current.calls).toEqual([]);
    current.state.server = 'up';
    relay.flush();
    await tick();
    expect(current.calls).toEqual([B, A]);
    expect(relay.size()).toBe(0);
    expect(warns).toEqual([]);
  });

  it('with the control up a target goes at once; a race with control_unavailable re-queues silently', async () => {
    const warns: string[] = [];
    const c = fakeControl('up');
    const relay = createEndedTargetRelay({
      getControl: () => c.control,
      warn: (x) => warns.push(x),
    });
    relay.push(A);
    await tick();
    expect(c.calls).toEqual([A]);
    c.state.answer = 'control_unavailable';
    relay.push(B);
    await tick();
    expect(relay.size()).toBe(1);
    expect(warns).toEqual([]);
    c.state.answer = null;
    relay.flush();
    await tick();
    expect(c.calls).toEqual([A, B, B]);
    expect(relay.size()).toBe(0);
  });

  it('other failures are still warnings; the queue is bounded (oldest dropped, one warning)', async () => {
    const warns: string[] = [];
    const c = fakeControl('up');
    c.state.answer = 'internal';
    const relay = createEndedTargetRelay({
      getControl: () => c.control,
      warn: (x) => warns.push(x),
      max: 2,
    });
    relay.push(A);
    await tick();
    expect(warns).toEqual(['control_target_ended:internal']);
    warns.length = 0;
    c.state.server = 'down';
    for (let i = 0; i < 5; i += 1)
      relay.push({ sessionId: `sess-cccccc0${String(i)}`, agentId: null });
    expect(relay.size()).toBe(2);
    expect(warns).toEqual(['control_target_ended_dropped']);
  });
});
