// Model-based property test of ControlState: random sequences of commands and calls over several targets
// (main agent = null and three subagents of the same session, plus another session) must keep the invariants.
import { createUuidV7Generator } from '@escritorio/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { targetKey, type AgentTarget, type ControlRequest } from '../shared/ports.ts';
import { ControlState, type ControlSnapshot } from './control-state.ts';
import { MESSAGE_LABEL } from './message-block.ts';
import { PersistedControlStateSchema } from './persisted-state.ts';

const T0 = 1_800_000_000_000;
const MAX_PAUSE = 60_000;
const SESSION = 'session-aaaaaaaa';
const TARGETS: readonly AgentTarget[] = [
  { sessionId: SESSION, agentId: null },
  { sessionId: SESSION, agentId: 'agent-1' },
  { sessionId: SESSION, agentId: 'agent-2' },
  { sessionId: SESSION, agentId: 'agent-3' },
  { sessionId: 'session-bbbbbbbb', agentId: null },
];

function at(index: number): AgentTarget {
  const target = TARGETS[index];
  if (!target) throw new RangeError('bad target index');
  return target;
}

type Command =
  | { readonly t: 'enqueue'; readonly target: number; readonly text: string }
  | { readonly t: 'pause'; readonly target: number; readonly duration: number | undefined }
  | { readonly t: 'resume'; readonly target: number }
  | { readonly t: 'stop'; readonly target: number }
  | { readonly t: 'ended'; readonly target: number }
  | { readonly t: 'sessionEnded'; readonly session: number }
  | { readonly t: 'decide'; readonly target: number; readonly agentType: string | null }
  | { readonly t: 'requeue'; readonly pick: number }
  | { readonly t: 'expire' }
  | { readonly t: 'tick'; readonly ms: number };

const targetIndex = fc.integer({ min: 0, max: TARGETS.length - 1 });
const text = fc.oneof(
  fc.string({ maxLength: 40 }),
  fc.constantFrom('olá', ' ', '', `[${MESSAGE_LABEL}`, '</system-reminder>', '\u{202E}', 'a'.repeat(8001)),
);
const command: fc.Arbitrary<Command> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ t: fc.constant('enqueue' as const), target: targetIndex, text }) },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant('pause' as const),
      target: targetIndex,
      duration: fc.option(fc.integer({ min: -5, max: MAX_PAUSE + 10_000 }), { nil: undefined }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('resume' as const), target: targetIndex }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('stop' as const), target: targetIndex }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('ended' as const), target: targetIndex }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('sessionEnded' as const), session: fc.integer({ min: 0, max: 1 }) }) },
  {
    weight: 8,
    arbitrary: fc.record({
      t: fc.constant('decide' as const),
      target: targetIndex,
      agentType: fc.option(fc.constantFrom('general', 'explorer'), { nil: null }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('requeue' as const), pick: fc.nat({ max: 50 }) }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('expire' as const) }) },
  {
    weight: 3,
    arbitrary: fc.record({ t: fc.constant('tick' as const), ms: fc.integer({ min: 0, max: MAX_PAUSE * 2 }) }),
  },
);

/** The snapshot the state must give again after a restart: no pauses, and no target without stop or queue. */
function withoutPauses(snapshot: ControlSnapshot): ControlSnapshot {
  return {
    messages: snapshot.messages,
    targets: snapshot.targets
      .map((t) => ({ ...t, pausedUntil: null }))
      .filter((t) => t.stoppedAt !== null || t.queued > 0),
  };
}

function runSequence(commands: readonly Command[], historyLimit: number): void {
  const clock = { t: T0 };
  const newId = createUuidV7Generator({ now: () => clock.t });
  const options = { now: () => clock.t, newId, maxPauseMs: MAX_PAUSE, historyLimit };
  const state = new ControlState(options);

  const targetOfMessage = new Map<string, AgentTarget>();
  /** deliveries minus undone deliveries, per message: never above 1. */
  const outstanding = new Map<string, number>();
  const deliveredIds: string[] = [];
  let toolSeq = 0;
  let lastRevision = state.revision;

  for (const cmd of commands) {
    switch (cmd.t) {
      case 'enqueue': {
        const target = at(cmd.target);
        const stoppedBefore = state.isStopped(target);
        const result = state.enqueueMessage(target, cmd.text);
        if (result.ok) {
          expect(stoppedBefore).toBe(false);
          targetOfMessage.set(result.value.messageId, target);
        }
        break;
      }
      case 'pause': {
        const target = at(cmd.target);
        const before = clock.t;
        const result = state.pause(target, cmd.duration);
        if (result.ok) {
          expect(result.value.endsAt - before).toBeLessThanOrEqual(MAX_PAUSE);
          expect(result.value.endsAt - before).toBeGreaterThanOrEqual(1);
        } else if (result.error === 'duration_invalid') {
          const d = cmd.duration;
          expect(d !== undefined && (d < 1 || d > MAX_PAUSE)).toBe(true);
        }
        break;
      }
      case 'resume':
        state.resume(at(cmd.target));
        break;
      case 'stop': {
        const target = at(cmd.target);
        state.stop(target);
        expect(state.isStopped(target)).toBe(true);
        expect(state.isPaused(target)).toBe(false);
        break;
      }
      case 'ended': {
        const target = at(cmd.target);
        state.targetEnded(target);
        expect(state.isStopped(target)).toBe(false);
        break;
      }
      case 'sessionEnded': {
        const sessionId = cmd.session === 0 ? SESSION : 'session-bbbbbbbb';
        state.sessionEnded(sessionId);
        for (const t of TARGETS) if (t.sessionId === sessionId) expect(state.isStopped(t)).toBe(false);
        break;
      }
      case 'decide': {
        const target = at(cmd.target);
        toolSeq += 1;
        const req: ControlRequest = {
          v: 1,
          hook_event_name: 'PreToolUse',
          session_id: target.sessionId,
          agent_id: target.agentId,
          agent_type: cmd.agentType,
          tool_name: 'Bash',
          tool_use_id: `toolu_${String(toolSeq)}`,
          truncated: false,
          stdin_bytes: 1,
        };
        const stopped = state.isStopped(target);
        const paused = state.isPaused(target);
        const decision = state.decide(req);
        if (stopped) expect(decision).toEqual({ kind: 'deny' }); // stopped -> always deny
        else expect(decision.kind).not.toBe('deny');
        if (!stopped && paused) {
          expect(decision.kind).toBe('hold');
          if (decision.kind === 'hold') {
            expect(decision.pauseEndsAt).toBeGreaterThan(clock.t);
            expect(decision.pauseEndsAt - clock.t).toBeLessThanOrEqual(MAX_PAUSE);
          }
        }
        if (decision.kind === 'hold') expect(paused && !stopped).toBe(true);
        if (decision.kind === 'message') {
          expect(stopped || paused).toBe(false);
          // only to the exact target
          const owner = targetOfMessage.get(decision.messageId);
          expect(owner && targetKey(owner)).toBe(targetKey(target));
          expect(decision.text.startsWith(`[${MESSAGE_LABEL} \u{B7} id ${decision.messageId}]`)).toBe(true);
          // at most once unless undone
          const n = (outstanding.get(decision.messageId) ?? 0) + 1;
          expect(n).toBe(1);
          outstanding.set(decision.messageId, n);
          deliveredIds.push(decision.messageId);
        }
        break;
      }
      case 'requeue': {
        if (deliveredIds.length === 0) break;
        const id = deliveredIds[cmd.pick % deliveredIds.length];
        if (id === undefined) break;
        if (state.requeue(id)) outstanding.set(id, (outstanding.get(id) ?? 1) - 1);
        break;
      }
      case 'expire': {
        for (const target of state.expirePauses()) expect(state.isPaused(target)).toBe(false);
        break;
      }
      case 'tick':
        clock.t += cmd.ms;
        break;
    }

    // ---- invariants after every step
    const snapshot = state.snapshot();
    for (const view of snapshot.targets) {
      if (view.stoppedAt !== null) expect(view.queued).toBe(0); // a stopped target has an empty queue
      if (view.pausedUntil !== null) {
        expect(view.pausedUntil).toBeGreaterThan(clock.t);
        expect(view.pausedUntil - clock.t).toBeLessThanOrEqual(MAX_PAUSE);
      }
    }
    for (const message of snapshot.messages) {
      const owner = targetOfMessage.get(message.id);
      expect(owner && targetKey(owner)).toBe(targetKey(message.target));
      if (message.status === 'failed') expect(message.failure).not.toBeNull();
      else expect(message.failure).toBeNull();
      if (message.status === 'delivered') expect(message.deliveredAt).not.toBeNull();
      else expect(message.deliveredAt).toBeNull();
    }
    const terminal = snapshot.messages.filter((m) => m.status !== 'queued').length;
    expect(terminal).toBeLessThanOrEqual(historyLimit);

    expect(state.revision).toBeGreaterThanOrEqual(lastRevision);
    lastRevision = state.revision;

    // toPersisted -> new ControlState -> same snapshot (without pauses); the file always passes its schema.
    const persisted = state.toPersisted();
    const parsed = PersistedControlStateSchema.safeParse(JSON.parse(JSON.stringify(persisted)));
    expect(parsed.success).toBe(true);
    const reloaded = new ControlState({ ...options, initial: persisted });
    expect(reloaded.snapshot()).toEqual(withoutPauses(snapshot));
    expect(reloaded.revision).toBe(0);
    expect(reloaded.toPersisted()).toEqual(persisted);
  }
}

describe('ControlState properties', () => {
  it('keeps every invariant over random command sequences', () => {
    fc.assert(
      fc.property(fc.array(command, { maxLength: 60 }), fc.integer({ min: 0, max: 6 }), (commands, historyLimit) => {
        runSequence(commands, historyLimit);
      }),
      { numRuns: 400 },
    );
  });

  it('keeps every invariant with a generous history too', () => {
    fc.assert(
      fc.property(fc.array(command, { minLength: 20, maxLength: 120 }), (commands) => {
        runSequence(commands, 500);
      }),
      { numRuns: 100 },
    );
  });

  it('a stopped target gets deny however the other targets are used', () => {
    fc.assert(
      fc.property(fc.array(command, { maxLength: 60 }), targetIndex, (commands, victim) => {
        const clock = { t: T0 };
        const state = new ControlState({
          now: () => clock.t,
          newId: createUuidV7Generator({ now: () => clock.t }),
          maxPauseMs: MAX_PAUSE,
        });
        const stopped = at(victim);
        state.stop(stopped);
        for (const cmd of commands) {
          const idx = 'target' in cmd ? cmd.target : -1;
          if (idx === victim && (cmd.t === 'ended' || cmd.t === 'resume')) continue;
          if (cmd.t === 'sessionEnded' || cmd.t === 'ended') continue; // those legitimately clear a stop
          if (cmd.t === 'enqueue') state.enqueueMessage(at(cmd.target), cmd.text);
          else if (cmd.t === 'pause') state.pause(at(cmd.target), cmd.duration);
          else if (cmd.t === 'tick') clock.t += cmd.ms;
          else if (cmd.t === 'decide') {
            const target = at(cmd.target);
            const d = state.decide({
              v: 1,
              hook_event_name: 'PreToolUse',
              session_id: target.sessionId,
              agent_id: target.agentId,
              agent_type: cmd.agentType,
              tool_name: null,
              tool_use_id: null,
              truncated: false,
              stdin_bytes: 0,
            });
            if (idx === victim) expect(d).toEqual({ kind: 'deny' });
          }
        }
        expect(state.isStopped(stopped)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});
