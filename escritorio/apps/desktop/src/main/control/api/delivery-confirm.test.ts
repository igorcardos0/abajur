// Delivery confirmation (QA-101, SR-034, PI-06). Fake clock and timers everywhere: nothing here waits for real time.
import {
  EVENT_SCHEMA_VERSION,
  MessageStatusPayloadSchema,
  USER_ACTION_REDACT_VERSION,
  UserActionEventSchema,
  uuidv7,
  type UserActionEvent,
} from '@escritorio/contracts';
import type { RedactedEvent } from '@escritorio/core';
import { describe, expect, it, vi } from 'vitest';

import type { IngestedBatch } from '../../ingest/ports.ts';
import { createControlApi, type ControlApiEvent } from './control-api.ts';
import {
  attachDeliveryConfirmer,
  DELIVERY_CONFIRM_TIMEOUT_MS,
  type DeliveryConfirmerOptions,
  type TimerHandle,
} from './delivery-confirm.ts';
import { createScriptedTransport } from './test-transports.ts';

const S = 'sess-0123456789abcdef';
const OTHER = 'sess-fedcba9876543210';
const T0 = Date.parse('2026-10-28T12:00:00.000Z');

// ------------------------------------------------------------------------------------------ fakes

function fakeClock(start = T0) {
  let t = start;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number): TimerHandle => {
      seq += 1;
      timers.set(seq, { at: t + ms, fn });
      return seq;
    },
    clearTimer: (h: TimerHandle): void => {
      timers.delete(h as number);
    },
    /** Moves the clock, firing every timer due on the way, in order. */
    advance(ms: number): void {
      const target = t + ms;
      for (;;) {
        let next: [number, { at: number; fn: () => void }] | undefined;
        for (const entry of timers) {
          if (entry[1].at > target) continue;
          if (next === undefined || entry[1].at < next[1].at) next = entry;
        }
        if (next === undefined) break;
        timers.delete(next[0]);
        t = next[1].at;
        next[1].fn();
      }
      t = target;
    },
    timers: () => timers.size,
  };
}

function fakeControl(withMark = true) {
  const listeners = new Set<(e: ControlApiEvent) => void>();
  const markUnconfirmed = vi.fn((_messageId: string) => true);
  return {
    control: {
      onEvent: (l: (e: ControlApiEvent) => void) => {
        listeners.add(l);
        return () => {
          listeners.delete(l);
        };
      },
      ...(withMark ? { markUnconfirmed } : {}),
    },
    markUnconfirmed,
    emit: (e: ControlApiEvent) => {
      for (const l of [...listeners]) l(e);
    },
    listeners: () => listeners.size,
  };
}

/** Evidence time when the test has no clock: after any `queued`, so only the tests about ordering depend on it. */
const FAR_FUTURE = Date.parse('2100-01-01T00:00:00.000Z');

function fakeIngest(now: () => number = () => FAR_FUTURE) {
  const listeners = new Set<(b: IngestedBatch) => void>();
  return {
    ingest: {
      onIngested: (l: (b: IngestedBatch) => void) => {
        listeners.add(l);
        return () => {
          listeners.delete(l);
        };
      },
    },
    /**
     * Ingests events `{ source, session_id, tool_use_id, kind, agent_id }` (only what the confirmer reads matters).
     * `agent` defaults to `agent-a`, the target of {@link delivered}; `null` = the main agent (no `agent_id`).
     */
    ingested(
      ...events: {
        source: string;
        session: string;
        toolUseId?: string;
        kind?: string;
        hook?: string;
        at?: number;
        agent?: string | null;
      }[]
    ): void {
      const batch: IngestedBatch = {
        events: events.map(
          (e) =>
            ({
              event_id: uuidv7(),
              source: e.source,
              session_id: e.session,
              ts: new Date(e.at ?? now()).toISOString(),
              ...(e.hook === undefined ? {} : { hook_event_name: e.hook }),
              kind: e.kind ?? 'tool_start',
              ...(e.agent === null ? {} : { agent_id: e.agent ?? 'agent-a' }),
              ...(e.toolUseId === undefined ? {} : { tool_use_id: e.toolUseId }),
            }) as unknown as RedactedEvent,
        ),
        sessionIds: [...new Set(events.map((e) => e.session))],
      };
      for (const l of [...listeners]) l(batch);
    },
    listeners: () => listeners.size,
  };
}

function delivered(
  messageId: string,
  session = S,
  toolUseId?: string,
  atMs = T0,
  outcome: 'delivered' | 'queued' = 'delivered',
  agent: string | null = 'agent-a',
): ControlApiEvent {
  const event: UserActionEvent = UserActionEventSchema.parse({
    event_id: uuidv7(),
    schema_version: EVENT_SCHEMA_VERSION,
    source: 'app',
    session_id: session,
    project_dir: null,
    ...(agent === null ? {} : { agent_id: agent }),
    ...(toolUseId === undefined ? {} : { tool_use_id: toolUseId }),
    ts: new Date(atMs).toISOString(),
    redact_version: USER_ACTION_REDACT_VERSION,
    payload: { message_id: messageId },
    kind: 'user_action',
    action: 'message',
    outcome,
    confirmation: 'none',
    content_sha256: 'a'.repeat(64),
  });
  return { type: 'user_action', event };
}

function setup(over: Partial<DeliveryConfirmerOptions> = {}, withMark = true) {
  const clock = fakeClock();
  const ctl = fakeControl(withMark);
  const ing = fakeIngest(clock.now);
  const warn = vi.fn<(code: string) => void>();
  const off = attachDeliveryConfirmer({
    control: ctl.control,
    ingest: ing.ingest,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    warn,
    ...over,
  });
  return { clock, ctl, ing, warn, off };
}

// ------------------------------------------------------------------------------------------ tests

describe('attachDeliveryConfirmer', () => {
  it('uses the 60 s of the contract by default', () => {
    expect(DELIVERY_CONFIRM_TIMEOUT_MS).toBe(60_000);
  });

  it('a delivery whose tool_use_id shows up in the spool in time stays delivered', () => {
    const { clock, ctl, ing } = setup();
    const m = uuidv7();
    ctl.emit(delivered(m, S, 'toolu_ok1'));
    clock.advance(59_000);
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_ok1' });
    expect(clock.timers()).toBe(0);
    clock.advance(10 * 60_000);
    expect(ctl.markUnconfirmed).not.toHaveBeenCalled();
  });

  it('becomes unconfirmed at exactly 60 000 ms: 59 999 ms is still delivered', () => {
    const { clock, ctl } = setup();
    const m = uuidv7();
    ctl.emit(delivered(m, S, 'toolu_late'));
    clock.advance(59_999);
    expect(ctl.markUnconfirmed).not.toHaveBeenCalled();
    clock.advance(1);
    expect(ctl.markUnconfirmed).toHaveBeenCalledTimes(1);
    expect(ctl.markUnconfirmed).toHaveBeenCalledWith(m);
    expect(clock.now() - T0).toBe(60_000);
  });

  it('a forged tool_use_id (never seen) or one seen only in ANOTHER session does not confirm (PI-06)', () => {
    const { clock, ctl, ing } = setup();
    const forged = uuidv7();
    const stolen = uuidv7();
    ctl.emit(delivered(forged, S, 'toolu_forged'));
    ctl.emit(delivered(stolen, S, 'toolu_real_elsewhere'));
    // The real call happened in another session, and the spool of S only shows other ids.
    ing.ingested(
      { source: 'hook', session: OTHER, toolUseId: 'toolu_real_elsewhere' },
      { source: 'hook', session: S, toolUseId: 'toolu_something_else' },
      { source: 'hook', session: S },
    );
    clock.advance(60_000);
    expect(ctl.markUnconfirmed.mock.calls.map((c) => c[0]).sort()).toEqual([forged, stolen].sort());
  });

  it('the app trail (`app`) never confirms, even with the same session and id', () => {
    const { clock, ctl, ing } = setup();
    const m = uuidv7();
    ctl.emit(delivered(m, S, 'toolu_self'));
    // This is exactly what the runtime ingests from our own `delivered` record.
    ing.ingested({ source: 'app', session: S, toolUseId: 'toolu_self', kind: 'user_action' });
    ing.ingested({ source: 'app', session: S, toolUseId: 'toolu_self' });
    clock.advance(60_000);
    expect(ctl.markUnconfirmed).toHaveBeenCalledWith(m);
  });

  it('transcript and SDK copies confirm too (the ingestor broadcasts only the first copy of a tool call)', () => {
    const { clock, ctl, ing } = setup();
    const a = uuidv7();
    const b = uuidv7();
    ctl.emit(delivered(a, S, 'toolu_tr'));
    ctl.emit(delivered(b, S, 'toolu_sdk'));
    ing.ingested({ source: 'transcript', session: S, toolUseId: 'toolu_tr' });
    ing.ingested({ source: 'sdk', session: S, toolUseId: 'toolu_sdk', kind: 'tool_start' });
    clock.advance(120_000);
    expect(ctl.markUnconfirmed).not.toHaveBeenCalled();
  });

  it('reverse order: the spool line ingested BEFORE the delivered event confirms it', () => {
    const { clock, ctl, ing } = setup();
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_fast' });
    clock.advance(30_000);
    const m = uuidv7();
    ctl.emit(delivered(m, S, 'toolu_fast'));
    expect(clock.timers()).toBe(0);
    clock.advance(120_000);
    expect(ctl.markUnconfirmed).not.toHaveBeenCalled();
  });

  it('reverse order only within the memory TTL: an id seen too long ago does not confirm', () => {
    const { clock, ctl, ing } = setup({ recentTtlMs: 120_000 });
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_old' });
    clock.advance(120_001);
    const m = uuidv7();
    ctl.emit(delivered(m, S, 'toolu_old'));
    clock.advance(60_000);
    expect(ctl.markUnconfirmed).toHaveBeenCalledWith(m);
  });

  // Security review of a5e6555: the same spool evidence used to confirm any number of deliveries.
  it('one evidence confirms at most ONE delivery: replayed evidence and a reused id do not confirm', () => {
    const { clock, ctl, ing, warn } = setup();
    const first = uuidv7();
    const second = uuidv7();
    const third = uuidv7();
    ctl.emit(delivered(first, S, 'toolu_once'));
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_once' });
    // A forged call that reuses the id after it was used: refused at once.
    ctl.emit(delivered(second, S, 'toolu_once'));
    expect(warn).toHaveBeenCalledWith('delivery_tool_use_id_reused');
    // Reverse order (evidence first) is consumed too: the second delivery with that id gets nothing.
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_rev' });
    ctl.emit(delivered(third, S, 'toolu_rev'));
    const fourth = uuidv7();
    ctl.emit(delivered(fourth, S, 'toolu_rev'));
    // Replaying the evidence confirms nothing.
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_rev' });
    clock.advance(60_000);
    expect(ctl.markUnconfirmed.mock.calls.map((c) => c[0]).sort()).toEqual([second, fourth].sort());
  });

  it('two pending deliveries waiting for the same id: one evidence confirms only one', () => {
    const { clock, ctl, ing } = setup();
    const a = uuidv7();
    const b = uuidv7();
    ctl.emit(delivered(a, S, 'toolu_dup'));
    ctl.emit(delivered(b, S, 'toolu_dup'));
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_dup' });
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_dup' });
    clock.advance(60_000);
    expect(ctl.markUnconfirmed).toHaveBeenCalledTimes(1);
  });

  it('evidence older than the queued of the message does not confirm it (also in reverse order)', () => {
    const { clock, ctl, ing } = setup();
    // The call happened at T0; the message was queued 5 s later and "delivered" on that old id.
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_before', at: T0 });
    const m = uuidv7();
    ctl.emit(delivered(m, S, undefined, T0 + 5_000, 'queued'));
    clock.advance(6_000);
    ctl.emit(delivered(m, S, 'toolu_before', T0 + 6_000));
    expect(clock.timers()).toBe(1);
    // Evidence ingested now but dated before the queued: still not enough.
    const n = uuidv7();
    ctl.emit(delivered(n, S, undefined, T0 + 6_000, 'queued'));
    ctl.emit(delivered(n, S, 'toolu_old_call', T0 + 7_000));
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_old_call', at: T0 + 1_000 });
    clock.advance(60_000);
    expect(ctl.markUnconfirmed.mock.calls.map((c) => c[0]).sort()).toEqual([m, n].sort());
  });

  it('only the CALL confirms: a result, an error or a permission event with the id does not', () => {
    const { clock, ctl, ing } = setup();
    const m = uuidv7();
    ctl.emit(delivered(m, S, 'toolu_phase'));
    ing.ingested(
      {
        source: 'hook',
        session: S,
        toolUseId: 'toolu_phase',
        kind: 'tool_end',
        hook: 'PostToolUse',
      },
      { source: 'hook', session: S, toolUseId: 'toolu_phase', kind: 'tool_error' },
      { source: 'hook', session: S, toolUseId: 'toolu_phase', kind: 'permission_request' },
      {
        source: 'hook',
        session: S,
        toolUseId: 'toolu_phase',
        kind: 'tool_start',
        hook: 'PostToolUse',
      },
    );
    clock.advance(60_000);
    expect(ctl.markUnconfirmed).toHaveBeenCalledWith(m);
    const q = uuidv7();
    ctl.emit(delivered(q, S, 'toolu_question', clock.now()));
    ing.ingested({ source: 'sdk', session: S, toolUseId: 'toolu_question', kind: 'question' });
    clock.advance(60_000);
    expect(ctl.markUnconfirmed).not.toHaveBeenCalledWith(q);
  });

  it('a delivered without tool_use_id becomes unconfirmed right after the event, never inside it', () => {
    const { clock, ctl, warn } = setup();
    const m = uuidv7();
    ctl.emit(delivered(m, S));
    expect(ctl.markUnconfirmed).not.toHaveBeenCalled(); // not re-entrant in the emit loop
    clock.advance(0);
    expect(ctl.markUnconfirmed).toHaveBeenCalledWith(m);
    expect(warn).toHaveBeenCalledWith('delivery_without_tool_use_id');
  });

  it('is idempotent: the same delivery twice arms one deadline; late evidence after the deadline changes nothing', () => {
    const { clock, ctl, ing } = setup();
    const m = uuidv7();
    ctl.emit(delivered(m, S, 'toolu_twice'));
    clock.advance(10_000);
    ctl.emit(delivered(m, S, 'toolu_twice'));
    clock.advance(50_000);
    expect(ctl.markUnconfirmed).toHaveBeenCalledTimes(1);
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_twice' });
    clock.advance(120_000);
    expect(ctl.markUnconfirmed).toHaveBeenCalledTimes(1);
    // Once confirmed, a repeated `delivered` is confirmed by the memory of recent ids.
    const n = uuidv7();
    ctl.emit(delivered(n, S, 'toolu_n'));
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_n' });
    ctl.emit(delivered(n, S, 'toolu_n'));
    clock.advance(120_000);
    expect(ctl.markUnconfirmed).toHaveBeenCalledTimes(1);
  });

  it('SEC-064: only a call of the TARGET agent confirms; another agent of the same session does not', () => {
    const { clock, ctl, ing } = setup();
    // PoC E of the gate (AUT-R2-02): agent A2 uses its OWN fresh PreToolUse id to confirm a message sent to X.
    const toX = uuidv7();
    ctl.emit(delivered(toX, S, undefined, T0, 'queued', 'agent-x'));
    clock.advance(1_000);
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_A2_OWN', agent: 'agent-a2' });
    clock.advance(500);
    ctl.emit(delivered(toX, S, 'toolu_A2_OWN', clock.now(), 'delivered', 'agent-x'));
    // Same in direct order, and the main agent's call (no agent_id) for a subagent target.
    const toX2 = uuidv7();
    ctl.emit(delivered(toX2, S, 'toolu_A2_late', clock.now(), 'delivered', 'agent-x'));
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_A2_late', agent: 'agent-a2' });
    const toX3 = uuidv7();
    ctl.emit(delivered(toX3, S, 'toolu_main', clock.now(), 'delivered', 'agent-x'));
    ing.ingested({ source: 'transcript', session: S, toolUseId: 'toolu_main', agent: null });
    // A subagent's call never confirms a message to the main agent.
    const toMain = uuidv7();
    ctl.emit(delivered(toMain, S, 'toolu_sub', clock.now(), 'delivered', null));
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_sub', agent: 'agent-x' });
    clock.advance(DELIVERY_CONFIRM_TIMEOUT_MS + 1);
    expect(ctl.markUnconfirmed.mock.calls.map((c) => c[0]).sort()).toEqual(
      [toX, toX2, toX3, toMain].sort(),
    );
  });

  it('SEC-064: the target agent confirms (both orders); an SDK event without agent_id still does (documented)', () => {
    const { clock, ctl, ing } = setup();
    const toX = uuidv7();
    ctl.emit(delivered(toX, S, 'toolu_x', T0, 'delivered', 'agent-x'));
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_x', agent: 'agent-x' });
    // Reverse order: the target's evidence remembered before the delivered event.
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_rev_x', agent: 'agent-x' });
    const rev = uuidv7();
    ctl.emit(delivered(rev, S, 'toolu_rev_x', clock.now(), 'delivered', 'agent-x'));
    const toMain = uuidv7();
    ctl.emit(delivered(toMain, S, 'toolu_m', clock.now(), 'delivered', null));
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_m', agent: null });
    // Hosted session: the SDK stream has no agent_id for a subagent call.
    const viaSdk = uuidv7();
    ctl.emit(delivered(viaSdk, S, 'toolu_sdk_sub', clock.now(), 'delivered', 'agent-x'));
    ing.ingested({ source: 'sdk', session: S, toolUseId: 'toolu_sdk_sub', agent: null });
    clock.advance(10 * DELIVERY_CONFIRM_TIMEOUT_MS);
    expect(ctl.markUnconfirmed).not.toHaveBeenCalled();
  });

  it('ignores every other control event', () => {
    const { clock, ctl } = setup();
    const base = delivered(uuidv7(), S, 'toolu_x');
    if (base.type !== 'user_action') throw new Error('unreachable');
    ctl.emit({ type: 'user_action', event: { ...base.event, outcome: 'queued' } });
    ctl.emit({ type: 'user_action', event: { ...base.event, action: 'pause' } });
    ctl.emit({ type: 'user_action', event: { ...base.event, payload: {} } });
    ctl.emit({ type: 'user_action', event: { ...base.event, payload: { message_id: '' } } });
    ctl.emit({
      type: 'message_status',
      payload: { messageId: uuidv7(), status: 'delivered', updatedAt: new Date(T0).toISOString() },
    });
    expect(clock.timers()).toBe(0);
    clock.advance(120_000);
    expect(ctl.markUnconfirmed).not.toHaveBeenCalled();
  });

  it('bounds the pending deliveries: the oldest is dropped (still delivered) with a warning', () => {
    const { clock, ctl, warn } = setup({ maxPending: 3 });
    const ids = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
    ids.forEach((m, i) => {
      ctl.emit(delivered(m, S, `toolu_cap${String(i)}`));
    });
    expect(warn).toHaveBeenCalledWith('delivery_confirm_evicted');
    expect(clock.timers()).toBe(3);
    clock.advance(60_000);
    expect(ctl.markUnconfirmed.mock.calls.map((c) => c[0])).toEqual(ids.slice(1));
  });

  it('bounds the memory of recent ids per session and the number of sessions', () => {
    const { clock, ctl, ing } = setup({ maxRecentPerSession: 2, maxRecentSessions: 2 });
    ing.ingested(
      { source: 'hook', session: S, toolUseId: 'toolu_r1' },
      { source: 'hook', session: S, toolUseId: 'toolu_r2' },
      { source: 'hook', session: S, toolUseId: 'toolu_r3' },
    );
    ing.ingested({ source: 'hook', session: 'sess-second-000001', toolUseId: 'toolu_s2' });
    ing.ingested({ source: 'hook', session: 'sess-third-0000001', toolUseId: 'toolu_s3' });
    const evicted = uuidv7(); // r1: pushed out by r3
    const keptButSessionGone = uuidv7(); // r3: its session was pushed out by the third one
    const kept = uuidv7(); // s3: still there
    ctl.emit(delivered(evicted, S, 'toolu_r1'));
    ctl.emit(delivered(keptButSessionGone, S, 'toolu_r3'));
    ctl.emit(delivered(kept, 'sess-third-0000001', 'toolu_s3'));
    clock.advance(60_000);
    expect(ctl.markUnconfirmed.mock.calls.map((c) => c[0]).sort()).toEqual(
      [evicted, keptButSessionGone].sort(),
    );
  });

  it('re-arms a timer that fires early: the deadline is the clock, not the timer', () => {
    const clock = fakeClock();
    const ctl = fakeControl();
    const ing = fakeIngest();
    let first = true;
    attachDeliveryConfirmer({
      control: ctl.control,
      ingest: ing.ingest,
      now: clock.now,
      // The first timer fires after half of the delay (a sloppy timer).
      setTimer: (fn, ms) => {
        const h = clock.setTimer(fn, first ? Math.floor(ms / 2) : ms);
        first = false;
        return h;
      },
      clearTimer: clock.clearTimer,
      warn: () => undefined,
    });
    const m = uuidv7();
    ctl.emit(delivered(m, S, 'toolu_early'));
    clock.advance(30_000);
    expect(ctl.markUnconfirmed).not.toHaveBeenCalled();
    clock.advance(29_999);
    expect(ctl.markUnconfirmed).not.toHaveBeenCalled();
    clock.advance(1);
    expect(ctl.markUnconfirmed).toHaveBeenCalledWith(m);
  });

  it('dispose clears every timer and listener; later events do nothing', () => {
    const { clock, ctl, ing, off } = setup();
    ctl.emit(delivered(uuidv7(), S, 'toolu_d1'));
    ctl.emit(delivered(uuidv7(), S, 'toolu_d2'));
    expect(clock.timers()).toBe(2);
    off();
    off();
    expect(clock.timers()).toBe(0);
    expect(ctl.listeners()).toBe(0);
    expect(ing.listeners()).toBe(0);
    ctl.emit(delivered(uuidv7(), S, 'toolu_d3'));
    clock.advance(120_000);
    expect(ctl.markUnconfirmed).not.toHaveBeenCalled();
  });

  it('a control API without markUnconfirmed: nothing is attached and the gap is reported', () => {
    const { ctl, ing, warn, off } = setup({}, false);
    expect(warn).toHaveBeenCalledWith('delivery_confirm_unsupported');
    expect(ctl.listeners()).toBe(0);
    expect(ing.listeners()).toBe(0);
    off();
  });

  it('a throwing markUnconfirmed is reported, never thrown into the timer', () => {
    const { clock, ctl, warn } = setup();
    ctl.markUnconfirmed.mockImplementation(() => {
      throw new Error('boom');
    });
    ctl.emit(delivered(uuidv7(), S, 'toolu_throw'));
    expect(() => {
      clock.advance(60_000);
    }).not.toThrow();
    expect(warn).toHaveBeenCalledWith('delivery_unconfirm_failed');
  });

  it('disposed inside an emit, or with a timer that was not cleared, it does nothing more', () => {
    const clock = fakeClock();
    const ctl = fakeControl();
    const ing = fakeIngest();
    let off: () => void = () => undefined;
    let disposeIn: 'control' | 'ingest' | null = null;
    // Registered BEFORE the confirmer: they dispose it while the emitters still iterate their listener copies.
    ctl.control.onEvent(() => {
      if (disposeIn === 'control') off();
    });
    ing.ingest.onIngested(() => {
      if (disposeIn === 'ingest') off();
    });
    const attach = (): (() => void) =>
      attachDeliveryConfirmer({
        control: ctl.control,
        ingest: ing.ingest,
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: () => undefined, // a timer that keeps running after dispose
        warn: () => undefined,
      });
    off = attach();
    ctl.emit(delivered(uuidv7(), S, 'toolu_kept_timer'));
    disposeIn = 'control';
    ctl.emit(delivered(uuidv7(), S, 'toolu_inside'));
    off = attach();
    disposeIn = 'ingest';
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_x' });
    clock.advance(120_000);
    expect(ctl.markUnconfirmed).not.toHaveBeenCalled();
  });

  it('defaults: real timers (unref) and console.warn with a code', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const ctl = fakeControl();
      const ing = fakeIngest();
      const off = attachDeliveryConfirmer({ control: ctl.control, ingest: ing.ingest });
      const m = uuidv7();
      ctl.emit(delivered(m, S, 'toolu_default'));
      vi.advanceTimersByTime(59_999);
      expect(ctl.markUnconfirmed).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(ctl.markUnconfirmed).toHaveBeenCalledWith(m);
      ctl.emit(delivered(uuidv7(), S, 'toolu_cleared'));
      off();
      expect(vi.getTimerCount()).toBe(0);
      ctl.emit(delivered(uuidv7(), S));
      attachDeliveryConfirmer({ control: { onEvent: ctl.control.onEvent }, ingest: ing.ingest });
      expect(spy).toHaveBeenCalledWith('[control] delivery_confirm_unsupported');
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('a malformed batch or event is reported, never thrown into the emitter', () => {
    const { ctl, warn } = setup();
    const ingestListeners: ((b: IngestedBatch) => void)[] = [];
    attachDeliveryConfirmer({
      control: ctl.control,
      ingest: {
        onIngested: (l) => {
          ingestListeners.push(l);
          return () => undefined;
        },
      },
      warn,
    });
    expect(() => {
      ingestListeners[0]?.({ events: null, sessionIds: [] } as unknown as IngestedBatch);
    }).not.toThrow();
    expect(() => {
      ctl.emit({ type: 'user_action', event: null } as unknown as ControlApiEvent);
    }).not.toThrow();
    expect(warn).toHaveBeenCalledWith('delivery_confirm_failed');
  });
});

// ------------------------------------------------------------------------- with the real control API

describe('delivery confirmation with the real ControlApi (scripted transport)', () => {
  it('markUnconfirmed reaches the listeners as a valid message_status and user_action (contract schemas)', async () => {
    const clock = fakeClock();
    const transport = createScriptedTransport();
    const api = createControlApi({ transport, now: clock.now, warn: () => undefined });
    const events: ControlApiEvent[] = [];
    api.onEvent((e) => events.push(e));
    const ing = fakeIngest();
    const off = attachDeliveryConfirmer({
      control: api,
      ingest: ing.ingest,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      warn: () => undefined,
    });
    transport.reply({ type: 'status', server: 'up' });

    // Enqueue through the API, so the delivery carries the text hash the API computed.
    const messageId = uuidv7();
    const sha = 'b'.repeat(64);
    const pending = api.enqueueMessage({
      sessionId: S,
      agentId: 'agent-a',
      text: 'texto secreto do usuário',
    });
    const cmd = transport.sent[0];
    transport.reply({
      type: 'response',
      id: cmd?.id,
      ok: true,
      value: { messageId, contentSha256: sha },
    });
    expect((await pending).ok).toBe(true);
    transport.reply({
      type: 'event',
      event: {
        type: 'message_delivered',
        messageId,
        target: { sessionId: S, agentId: 'agent-a' },
        toolUseId: 'toolu_forjado',
        at: new Date(clock.now()).toISOString(),
      },
    });
    clock.advance(59_999);
    expect(events.filter((e) => e.type === 'message_status').map((e) => e.payload.status)).toEqual([
      'queued',
      'delivered',
    ]);
    clock.advance(1);

    const statuses = events.flatMap((e) => (e.type === 'message_status' ? [e.payload] : []));
    expect(statuses.map((p) => p.status)).toEqual(['queued', 'delivered', 'unconfirmed']);
    const last = statuses.at(-1);
    expect(MessageStatusPayloadSchema.safeParse(last).success).toBe(true);
    expect(last).toEqual({
      messageId,
      status: 'unconfirmed',
      updatedAt: new Date(T0 + 60_000).toISOString(),
    });
    const actions = events.flatMap((e) => (e.type === 'user_action' ? [e.event] : []));
    expect(actions.map((a) => a.outcome)).toEqual(['queued', 'delivered', 'unconfirmed']);
    const unconfirmed = actions.at(-1);
    expect(UserActionEventSchema.safeParse(unconfirmed).success).toBe(true);
    expect(unconfirmed).toMatchObject({
      source: 'app',
      action: 'message',
      outcome: 'unconfirmed',
      session_id: S,
      agent_id: 'agent-a',
      content_sha256: sha,
      payload: { message_id: messageId },
      confirmation: 'none',
    });
    // No tool_use_id: it would share the trail's dedup key with the `delivered` record and be dropped.
    expect(unconfirmed?.tool_use_id).toBeUndefined();
    expect(actions[1]?.tool_use_id).toBe('toolu_forjado');
    expect(JSON.stringify(events)).not.toContain('texto secreto');

    // Idempotent in the API too: a second call (or an unknown id) emits nothing.
    const count = events.length;
    expect(api.markUnconfirmed(messageId)).toBe(false);
    expect(api.markUnconfirmed(uuidv7())).toBe(false);
    expect(events.length).toBe(count);
    off();
    await api.dispose();
    expect(api.markUnconfirmed(messageId)).toBe(false);
  });

  it('a confirmed delivery stays delivered in the real API', async () => {
    const clock = fakeClock();
    const transport = createScriptedTransport();
    const api = createControlApi({ transport, now: clock.now, warn: () => undefined });
    const statuses: string[] = [];
    api.onEvent((e) => {
      if (e.type === 'message_status') statuses.push(e.payload.status);
    });
    const ing = fakeIngest();
    attachDeliveryConfirmer({
      control: api,
      ingest: ing.ingest,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      warn: () => undefined,
    });
    transport.reply({ type: 'status', server: 'up' });
    const messageId = uuidv7();
    transport.reply({
      type: 'event',
      event: {
        type: 'message_delivered',
        messageId,
        target: { sessionId: S, agentId: null },
        toolUseId: 'toolu_real',
        at: new Date(clock.now()).toISOString(),
      },
    });
    ing.ingested({ source: 'hook', session: S, toolUseId: 'toolu_real', agent: null });
    clock.advance(120_000);
    expect(statuses).toEqual(['delivered']);
    await api.dispose();
  });
});
