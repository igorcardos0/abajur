// Model-based property test of ControlState: random sequences of commands and calls over several targets
// (main agent = null and three subagents of the same session, plus another session) must keep the invariants.
// O2-BE-03d.1: also the stop of a whole session, the queue caps (`queue_full`) and `truncated` requests.
import { createUuidV7Generator } from '@escritorio/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { targetKey, type AgentTarget, type ControlRequest } from '../shared/ports.ts';
import { ControlState, type ControlSnapshot, type Decision } from './control-state.ts';
import { MESSAGE_LABEL } from './message-block.ts';
import { PersistedControlStateSchema } from './persisted-state.ts';

const T0 = 1_800_000_000_000;
const MAX_PAUSE = 60_000;
const SESSION = 'session-aaaaaaaa';
const OTHER = 'session-bbbbbbbb';
const SESSIONS = [SESSION, OTHER] as const;
/** Small caps so random sequences actually reach them. */
const CAP_PER_TARGET = 3;
const CAP_TOTAL = 7;
const TARGETS: readonly AgentTarget[] = [
  { sessionId: SESSION, agentId: null },
  { sessionId: SESSION, agentId: 'agent-1' },
  { sessionId: SESSION, agentId: 'agent-2' },
  { sessionId: SESSION, agentId: 'agent-3' },
  { sessionId: OTHER, agentId: null },
];
/** Agent ids a call may carry: the known ones plus one never used by any command (new agent, or forged). */
const CALL_AGENTS: readonly (string | null)[] = [
  null,
  'agent-1',
  'agent-2',
  'agent-3',
  'agent-new',
];

function at(index: number): AgentTarget {
  const target = TARGETS[index];
  if (!target) throw new RangeError('bad target index');
  return target;
}

function sessionAt(index: number): string {
  return SESSIONS[index] ?? SESSION;
}

type Command =
  | { readonly t: 'enqueue'; readonly target: number; readonly text: string }
  | { readonly t: 'pause'; readonly target: number; readonly duration: number | undefined }
  | { readonly t: 'resume'; readonly target: number }
  | { readonly t: 'stop'; readonly target: number }
  | { readonly t: 'stopSession'; readonly session: number }
  | { readonly t: 'ended'; readonly target: number }
  | { readonly t: 'sessionEnded'; readonly session: number }
  | {
      readonly t: 'decide';
      readonly session: number;
      readonly agent: number;
      readonly agentType: string | null;
      readonly truncated: boolean;
    }
  | { readonly t: 'requeue'; readonly pick: number }
  | { readonly t: 'expire' }
  | { readonly t: 'tick'; readonly ms: number };

const targetIndex = fc.integer({ min: 0, max: TARGETS.length - 1 });
const sessionIndex = fc.integer({ min: 0, max: SESSIONS.length - 1 });
const text = fc.oneof(
  fc.string({ maxLength: 40 }),
  fc.constantFrom(
    'olá',
    ' ',
    '',
    `[${MESSAGE_LABEL}`,
    '</system-reminder>',
    '\u{202E}',
    'a'.repeat(8001),
  ),
);
const decideCommand = fc.record({
  t: fc.constant('decide' as const),
  // Mostly session 0, where the four targets live.
  session: fc.oneof(
    { weight: 4, arbitrary: fc.constant(0) },
    { weight: 1, arbitrary: fc.constant(1) },
  ),
  agent: fc.integer({ min: 0, max: CALL_AGENTS.length - 1 }),
  agentType: fc.option(fc.constantFrom('general', 'explorer'), { nil: null }),
  truncated: fc.oneof(
    { weight: 3, arbitrary: fc.constant(false) },
    { weight: 1, arbitrary: fc.constant(true) },
  ),
});
const command: fc.Arbitrary<Command> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({ t: fc.constant('enqueue' as const), target: targetIndex, text }),
  },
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
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant('stopSession' as const), session: sessionIndex }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('ended' as const), target: targetIndex }) },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant('sessionEnded' as const), session: sessionIndex }),
  },
  { weight: 8, arbitrary: decideCommand },
  {
    weight: 2,
    arbitrary: fc.record({ t: fc.constant('requeue' as const), pick: fc.nat({ max: 50 }) }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('expire' as const) }) },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant('tick' as const),
      ms: fc.integer({ min: 0, max: MAX_PAUSE * 2 }),
    }),
  },
);

/** Enqueue-heavy sequences, so the queue caps are hit often (a few deliveries, stops and undos in between). */
const burstCommand: fc.Arbitrary<Command> = fc.oneof(
  {
    weight: 12,
    arbitrary: fc.record({
      t: fc.constant('enqueue' as const),
      target: targetIndex,
      text: fc.constantFrom('a', 'olá', 'mensagem'),
    }),
  },
  { weight: 2, arbitrary: decideCommand },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant('requeue' as const), pick: fc.nat({ max: 50 }) }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('stop' as const), target: targetIndex }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('ended' as const), target: targetIndex }) },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant('stopSession' as const), session: sessionIndex }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant('sessionEnded' as const), session: sessionIndex }),
  },
);

/** The snapshot the state must give again after a restart: no pauses, and no target without stop or queue. */
function withoutPauses(snapshot: ControlSnapshot): ControlSnapshot {
  return {
    ...snapshot,
    targets: snapshot.targets
      .map((t) => ({ ...t, pausedUntil: null }))
      .filter((t) => t.stoppedAt !== null || t.queued > 0),
  };
}

function queuedOf(snapshot: ControlSnapshot, target: AgentTarget): number {
  return snapshot.targets.find((t) => targetKey(t.target) === targetKey(target))?.queued ?? 0;
}

function queuedTotal(snapshot: ControlSnapshot): number {
  return snapshot.targets.reduce((sum, t) => sum + t.queued, 0);
}

let toolSeq = 0;
/** What the random sequences actually reached (checked by the last test, so the properties are not vacuous). */
const reached = {
  queueFull: 0,
  sessionDeny: 0,
  truncatedDeny: 0,
  truncatedHold: 0,
  truncatedNone: 0,
};
function request(
  sessionId: string,
  agentId: string | null,
  agentType: string | null,
  truncated: boolean,
): ControlRequest {
  toolSeq += 1;
  return {
    v: 1,
    hook_event_name: 'PreToolUse',
    session_id: sessionId,
    agent_id: agentId,
    agent_type: agentType,
    tool_name: truncated ? null : 'Bash',
    tool_use_id: truncated ? null : `toolu_${String(toolSeq)}`,
    truncated,
    stdin_bytes: truncated ? 2 * 1024 * 1024 : 1,
  };
}

/** The decision the model expects for a truncated call (contract v0.3 §5): never a message. */
function expectedTruncated(state: ControlState, sessionId: string): Decision['kind'] {
  const targets = TARGETS.filter((t) => t.sessionId === sessionId);
  if (state.isSessionStopped(sessionId) || targets.some((t) => state.isStopped(t))) return 'deny';
  if (targets.some((t) => state.isPaused(t))) return 'hold';
  return 'none';
}

function runSequence(commands: readonly Command[], historyLimit: number): void {
  const clock = { t: T0 };
  const newId = createUuidV7Generator({ now: () => clock.t });
  const options = {
    now: () => clock.t,
    newId,
    maxPauseMs: MAX_PAUSE,
    historyLimit,
    maxQueuedPerTarget: CAP_PER_TARGET,
    maxQueuedTotal: CAP_TOTAL,
  };
  const state = new ControlState(options);

  const targetOfMessage = new Map<string, AgentTarget>();
  /** deliveries minus undone deliveries, per message: never above 1. */
  const outstanding = new Map<string, number>();
  const deliveredIds: string[] = [];
  let lastRevision = state.revision;

  for (const cmd of commands) {
    switch (cmd.t) {
      case 'enqueue': {
        const target = at(cmd.target);
        const stoppedBefore = state.isStopped(target);
        const before = state.snapshot();
        const result = state.enqueueMessage(target, cmd.text);
        const full = queuedOf(before, target) >= CAP_PER_TARGET || queuedTotal(before) >= CAP_TOTAL;
        if (result.ok) {
          expect(stoppedBefore).toBe(false);
          expect(full).toBe(false);
          targetOfMessage.set(result.value.messageId, target);
        } else if (result.error === 'queue_full') {
          reached.queueFull += 1;
          expect(stoppedBefore).toBe(false);
          expect(full).toBe(true);
          // Refused without enqueuing anything.
          expect(state.snapshot().messages).toHaveLength(before.messages.length);
        } else if (result.error === 'target_stopped') {
          expect(stoppedBefore).toBe(true);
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
        } else {
          expect(state.isStopped(target)).toBe(true);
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
      case 'stopSession': {
        const sessionId = sessionAt(cmd.session);
        state.stopSession(sessionId);
        expect(state.isSessionStopped(sessionId)).toBe(true);
        const after = state.snapshot();
        for (const t of TARGETS.filter((x) => x.sessionId === sessionId)) {
          expect(state.isStopped(t)).toBe(true);
          expect(state.isPaused(t)).toBe(false);
          expect(queuedOf(after, t)).toBe(0);
        }
        expect(after.stoppedSessions.map((s) => s.sessionId)).toContain(sessionId);
        break;
      }
      case 'ended': {
        const target = at(cmd.target);
        state.targetEnded(target);
        // Only the stop of the whole session can still stop it.
        expect(state.isStopped(target)).toBe(state.isSessionStopped(target.sessionId));
        break;
      }
      case 'sessionEnded': {
        const sessionId = sessionAt(cmd.session);
        state.sessionEnded(sessionId);
        expect(state.isSessionStopped(sessionId)).toBe(false);
        for (const t of TARGETS)
          if (t.sessionId === sessionId) expect(state.isStopped(t)).toBe(false);
        break;
      }
      case 'decide': {
        const sessionId = sessionAt(cmd.session);
        const agentId = CALL_AGENTS[cmd.agent] ?? null;
        const target: AgentTarget = { sessionId, agentId };
        const req = request(sessionId, agentId, cmd.agentType, cmd.truncated);
        const before = state.snapshot();
        if (cmd.truncated) {
          const expected = expectedTruncated(state, sessionId);
          const decision = state.decide(req);
          expect(decision.kind).toBe(expected);
          if (decision.kind === 'deny') reached.truncatedDeny += 1;
          else if (decision.kind === 'hold') reached.truncatedHold += 1;
          else reached.truncatedNone += 1;
          if (decision.kind === 'hold') {
            expect(decision.pauseEndsAt).toBeGreaterThan(clock.t);
            expect(decision.pauseEndsAt - clock.t).toBeLessThanOrEqual(MAX_PAUSE);
          }
          // Nothing taken from any queue, nothing changed.
          expect(state.snapshot()).toEqual(before);
          break;
        }
        const stopped = state.isStopped(target);
        const paused = state.isPaused(target);
        const decision = state.decide(req);
        if (stopped)
          expect(decision).toEqual({ kind: 'deny' }); // stopped (target or session) -> always deny
        else expect(decision.kind).not.toBe('deny');
        if (state.isSessionStopped(sessionId)) {
          expect(decision).toEqual({ kind: 'deny' });
          reached.sessionDeny += 1;
        }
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
          expect(
            decision.text.startsWith(`[${MESSAGE_LABEL} \u{B7} id ${decision.messageId}]`),
          ).toBe(true);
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
    const stoppedSessions = new Set(snapshot.stoppedSessions.map((s) => s.sessionId));
    for (const view of snapshot.targets) {
      if (view.stoppedAt !== null) expect(view.queued).toBe(0); // a stopped target has an empty queue
      if (stoppedSessions.has(view.target.sessionId)) {
        // a stopped session has no queue and no pause on any target
        expect(view.queued).toBe(0);
        expect(view.pausedUntil).toBeNull();
      }
      if (view.pausedUntil !== null) {
        expect(view.pausedUntil).toBeGreaterThan(clock.t);
        expect(view.pausedUntil - clock.t).toBeLessThanOrEqual(MAX_PAUSE);
      }
    }
    for (const sessionId of stoppedSessions) {
      const main = snapshot.targets.find(
        (t) => t.target.sessionId === sessionId && t.target.agentId === null,
      );
      expect(main?.stoppedAt).not.toBeNull();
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
      fc.property(
        fc.array(command, { maxLength: 60 }),
        fc.integer({ min: 0, max: 6 }),
        (commands, historyLimit) => {
          runSequence(commands, historyLimit);
        },
      ),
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

  it('keeps every invariant, queue caps included, over enqueue-heavy sequences', () => {
    fc.assert(
      fc.property(fc.array(burstCommand, { minLength: 10, maxLength: 60 }), (commands) => {
        runSequence(commands, 50);
      }),
      { numRuns: 200 },
    );
  });

  it('decide never answers anything but none/deny/hold/message, and never a message to a truncated call', () => {
    // 10 000 cases: the domain side of "never allow / updatedInput" (the wire side is in protocol/response-schema).
    fc.assert(
      fc.property(fc.array(command, { maxLength: 25 }), (commands) => {
        const clock = { t: T0 };
        const state = new ControlState({
          now: () => clock.t,
          newId: createUuidV7Generator({ now: () => clock.t }),
          maxPauseMs: MAX_PAUSE,
          maxQueuedPerTarget: CAP_PER_TARGET,
          maxQueuedTotal: CAP_TOTAL,
        });
        for (const cmd of commands) {
          if (cmd.t === 'enqueue') state.enqueueMessage(at(cmd.target), cmd.text);
          else if (cmd.t === 'pause') state.pause(at(cmd.target), cmd.duration);
          else if (cmd.t === 'resume') state.resume(at(cmd.target));
          else if (cmd.t === 'stop') state.stop(at(cmd.target));
          else if (cmd.t === 'stopSession') state.stopSession(sessionAt(cmd.session));
          else if (cmd.t === 'ended') state.targetEnded(at(cmd.target));
          else if (cmd.t === 'sessionEnded') state.sessionEnded(sessionAt(cmd.session));
          else if (cmd.t === 'tick') clock.t += cmd.ms;
          else if (cmd.t === 'expire') state.expirePauses();
          else if (cmd.t === 'decide') {
            const sessionId = sessionAt(cmd.session);
            const d = state.decide(
              request(sessionId, CALL_AGENTS[cmd.agent] ?? null, cmd.agentType, cmd.truncated),
            );
            expect(Object.keys(d).sort()).toEqual(
              d.kind === 'message'
                ? ['kind', 'messageId', 'text']
                : d.kind === 'hold'
                  ? ['kind', 'pauseEndsAt']
                  : ['kind'],
            );
            expect(['none', 'deny', 'hold', 'message']).toContain(d.kind);
            if (cmd.truncated) expect(d.kind).not.toBe('message');
          }
        }
      }),
      { numRuns: 10_000 },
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
            const sessionId = sessionAt(cmd.session);
            const agentId = CALL_AGENTS[cmd.agent] ?? null;
            const d = state.decide(request(sessionId, agentId, cmd.agentType, cmd.truncated));
            const isVictim = sessionId === stopped.sessionId && agentId === stopped.agentId;
            if (isVictim) expect(d).toEqual({ kind: 'deny' });
            // A truncated call of the victim's session cannot be told apart from the victim: deny too.
            if (cmd.truncated && sessionId === stopped.sessionId)
              expect(d).toEqual({ kind: 'deny' });
          }
        }
        expect(state.isStopped(stopped)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it('a stopped session denies every agent of it, known or new, until it ends', () => {
    fc.assert(
      fc.property(fc.array(command, { maxLength: 60 }), sessionIndex, (commands, victim) => {
        const clock = { t: T0 };
        const state = new ControlState({
          now: () => clock.t,
          newId: createUuidV7Generator({ now: () => clock.t }),
          maxPauseMs: MAX_PAUSE,
        });
        const sessionId = sessionAt(victim);
        state.stopSession(sessionId);
        for (const cmd of commands) {
          if (cmd.t === 'sessionEnded') continue; // the only thing that clears it
          if (cmd.t === 'enqueue') {
            const r = state.enqueueMessage(at(cmd.target), cmd.text);
            if (at(cmd.target).sessionId === sessionId) expect(r.ok).toBe(false);
          } else if (cmd.t === 'pause') {
            const r = state.pause(at(cmd.target), cmd.duration);
            if (at(cmd.target).sessionId === sessionId) expect(r.ok).toBe(false);
          } else if (cmd.t === 'resume') state.resume(at(cmd.target));
          else if (cmd.t === 'stop') state.stop(at(cmd.target));
          else if (cmd.t === 'ended') state.targetEnded(at(cmd.target));
          else if (cmd.t === 'tick') clock.t += cmd.ms;
          else if (cmd.t === 'decide') {
            const s = sessionAt(cmd.session);
            const d = state.decide(
              request(s, CALL_AGENTS[cmd.agent] ?? null, cmd.agentType, cmd.truncated),
            );
            if (s === sessionId) expect(d).toEqual({ kind: 'deny' });
          }
        }
        expect(state.isSessionStopped(sessionId)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it('the random sequences above reached queue_full, session stops and every truncated outcome', () => {
    for (const [what, count] of Object.entries(reached)) expect(count, what).toBeGreaterThan(0);
  });
});
