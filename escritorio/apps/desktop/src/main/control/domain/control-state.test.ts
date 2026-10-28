import { createHash } from 'node:crypto';
import { createUuidV7Generator } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';
import {
  MAX_CONTEXT_UNITS,
  MAX_PAUSE_MS,
  MAX_QUEUED_PER_TARGET,
  MAX_QUEUED_TOTAL,
  MAX_USER_TEXT_UNITS,
  type AgentTarget,
  type ControlRequest,
} from '../shared/ports.ts';
import { ControlState, type ControlStateOptions, type Decision } from './control-state.ts';
import { MESSAGE_LABEL, utf16Length } from './message-block.ts';
import {
  PERSISTED_SCHEMA_VERSION,
  PersistedControlStateSchema,
  emptyPersistedState,
} from './persisted-state.ts';

const T0 = 1_800_000_000_000;
const SESSION = 'session-aaaaaaaa';
const OTHER_SESSION = 'session-bbbbbbbb';
const MAIN: AgentTarget = { sessionId: SESSION, agentId: null };
const A1: AgentTarget = { sessionId: SESSION, agentId: 'agent-1' };
const A2: AgentTarget = { sessionId: SESSION, agentId: 'agent-2' };
const OTHER_MAIN: AgentTarget = { sessionId: OTHER_SESSION, agentId: null };

interface Harness {
  readonly state: ControlState;
  readonly clock: { t: number };
}

function harness(extra: Partial<ControlStateOptions> = {}): Harness {
  const clock = { t: T0 };
  const newId = createUuidV7Generator({ now: () => clock.t });
  const state = new ControlState({ now: () => clock.t, newId, ...extra });
  return { state, clock };
}

let toolCounter = 0;
function request(target: AgentTarget, agentType: string | null = null): ControlRequest {
  toolCounter += 1;
  return {
    v: 1,
    hook_event_name: 'PreToolUse',
    session_id: target.sessionId,
    agent_id: target.agentId,
    agent_type: agentType,
    tool_name: 'Bash',
    tool_use_id: `toolu_${String(toolCounter)}`,
    truncated: false,
    stdin_bytes: 12,
  };
}

function enqueueOk(state: ControlState, target: AgentTarget, text: string): string {
  const result = state.enqueueMessage(target, text);
  if (!result.ok) throw new Error(`enqueue failed: ${result.error}`);
  return result.value.messageId;
}

function messageText(decision: Decision): string {
  if (decision.kind !== 'message') throw new Error(`expected message, got ${decision.kind}`);
  return decision.text;
}

describe('ControlState: enqueue and deliver', () => {
  it('delivers a queued message once, FIFO, marking it delivered with the tool_use_id', () => {
    const { state, clock } = harness();
    const first = enqueueOk(state, MAIN, 'primeira');
    const second = enqueueOk(state, MAIN, 'segunda');
    expect(state.snapshot().targets).toEqual([
      { target: MAIN, pausedUntil: null, stoppedAt: null, queued: 2 },
    ]);

    clock.t += 1000;
    const req = request(MAIN);
    const d1 = state.decide(req);
    expect(d1).toMatchObject({ kind: 'message', messageId: first });
    expect(messageText(d1)).toContain('primeira');
    expect(messageText(d1).startsWith(`[${MESSAGE_LABEL} \u{B7} id ${first}]`)).toBe(true);

    const view = state.snapshot().messages.find((m) => m.id === first);
    expect(view).toMatchObject({
      status: 'delivered',
      toolUseId: req.tool_use_id,
      deliveredAt: new Date(T0 + 1000).toISOString(),
      failure: null,
    });
    expect(state.decide(request(MAIN))).toMatchObject({ kind: 'message', messageId: second });
    expect(state.decide(request(MAIN))).toEqual({ kind: 'none' });
  });

  it('two parallel calls never get the same message', () => {
    const { state } = harness();
    enqueueOk(state, MAIN, 'única');
    const a = state.decide(request(MAIN));
    const b = state.decide(request(MAIN));
    expect([a.kind, b.kind].sort()).toEqual(['message', 'none']);
  });

  it('delivers only to the exact (session_id, agent_id); null is the main agent; agent_type is ignored', () => {
    const { state } = harness();
    const forA1 = enqueueOk(state, A1, 'para o agente 1');
    expect(state.decide(request(MAIN, 'general'))).toEqual({ kind: 'none' });
    expect(state.decide(request(A2, 'general'))).toEqual({ kind: 'none' });
    expect(state.decide(request({ sessionId: OTHER_SESSION, agentId: 'agent-1' }))).toEqual({
      kind: 'none',
    });
    // Same agent_type as another agent does not matter; the id does.
    expect(state.decide(request(A1, 'a-different-type'))).toMatchObject({
      kind: 'message',
      messageId: forA1,
    });
  });

  it('keeps the formatted block only while queued: the snapshot has no text and the file loses it once terminal', () => {
    const { state } = harness();
    const secret = 'texto-secreto-do-usuario';
    const id = enqueueOk(state, MAIN, secret);
    expect(JSON.stringify(state.snapshot())).not.toContain(secret);
    expect(JSON.stringify(state.toPersisted())).toContain(secret); // queued: the block is persisted
    state.decide(request(MAIN));
    expect(JSON.stringify(state.toPersisted())).not.toContain(secret); // delivered: only the hash stays
    const view = state.snapshot().messages.find((m) => m.id === id);
    expect(view?.contentSha256).toBe(createHash('sha256').update(secret, 'utf8').digest('hex'));
  });

  it('returns the content hash of the text as typed', () => {
    const { state } = harness();
    const text = 'olá \u{1F600}';
    const result = state.enqueueMessage(MAIN, text);
    expect(result).toMatchObject({ ok: true });
    if (result.ok)
      expect(result.value.contentSha256).toBe(
        createHash('sha256').update(text, 'utf8').digest('hex'),
      );
  });
});

describe('ControlState: enqueue validation (SR-036)', () => {
  it('rejects blank text, including text made only of invisible characters', () => {
    const { state } = harness();
    expect(state.enqueueMessage(MAIN, '')).toEqual({ ok: false, error: 'text_empty' });
    expect(state.enqueueMessage(MAIN, ' \n\t ')).toEqual({ ok: false, error: 'text_empty' });
    expect(state.enqueueMessage(MAIN, '\u{200B}\u{202E}\u{0}')).toEqual({
      ok: false,
      error: 'text_empty',
    });
    expect(state.snapshot().messages).toEqual([]);
  });

  it('rejects 8 001 units and accepts exactly 8 000', () => {
    const { state } = harness();
    expect(state.enqueueMessage(MAIN, 'a'.repeat(MAX_USER_TEXT_UNITS + 1))).toEqual({
      ok: false,
      error: 'text_too_long',
    });
    expect(state.enqueueMessage(MAIN, 'a'.repeat(MAX_USER_TEXT_UNITS))).toMatchObject({ ok: true });
  });

  it('counts the limit in UTF-16 units before sanitising', () => {
    const { state } = harness();
    // 4 001 astral characters = 8 002 units
    expect(state.enqueueMessage(MAIN, '\u{1F600}'.repeat(4001))).toEqual({
      ok: false,
      error: 'text_too_long',
    });
    // 8 000 units of invisible characters + a letter is still too long before sanitising
    expect(state.enqueueMessage(MAIN, `${'\u{200B}'.repeat(MAX_USER_TEXT_UNITS)}a`)).toEqual({
      ok: false,
      error: 'text_too_long',
    });
  });

  it('refuses a block above the cap and never truncates (forced with a small cap)', () => {
    const { state } = harness({ maxContextUnits: 200 });
    expect(state.enqueueMessage(MAIN, 'a'.repeat(40))).toMatchObject({ ok: true });
    expect(state.enqueueMessage(MAIN, 'a'.repeat(120))).toEqual({
      ok: false,
      error: 'block_too_large',
    });
    expect(state.snapshot().messages).toHaveLength(1);
  });

  it('an 8 000 unit text fits the 9 000 cap with the default configuration', () => {
    const { state } = harness();
    const result = state.enqueueMessage(MAIN, 'a'.repeat(MAX_USER_TEXT_UNITS));
    expect(result.ok).toBe(true);
    const decision = state.decide(request(MAIN));
    expect(utf16Length(messageText(decision))).toBeLessThanOrEqual(MAX_CONTEXT_UNITS);
  });

  it('a hostile text expanding past the cap is refused, not cut', () => {
    // Every label gets a visible marker, so a text made of labels grows when neutralised.
    const { state } = harness({ maxContextUnits: 3000 });
    const text = `${MESSAGE_LABEL} `.repeat(75); // ~2 800 units typed, > 3 000 once neutralised and framed
    const result = state.enqueueMessage(MAIN, text);
    expect(result).toEqual({ ok: false, error: 'block_too_large' });
  });

  it('rejects options above the limits', () => {
    expect(() => harness({ maxPauseMs: MAX_PAUSE_MS + 1 })).toThrow(RangeError);
    expect(() => harness({ maxPauseMs: 0 })).toThrow(RangeError);
    expect(() => harness({ historyLimit: -1 })).toThrow(RangeError);
    expect(() => harness({ maxContextUnits: MAX_CONTEXT_UNITS + 1 })).toThrow(RangeError);
  });
});

describe('ControlState: stop (SR-038, REC-11)', () => {
  it('denies every call of the stopped target, even with a message queued, and only that target', () => {
    const { state } = harness();
    enqueueOk(state, A1, 'na fila');
    const stop = state.stop(A1);
    expect(stop.alreadyStopped).toBe(false);
    expect(state.decide(request(A1))).toEqual({ kind: 'deny' });
    expect(state.decide(request(A1))).toEqual({ kind: 'deny' });
    expect(state.decide(request(MAIN))).toEqual({ kind: 'none' });
    expect(state.decide(request(A2))).toEqual({ kind: 'none' });
    expect(state.isStopped(A1)).toBe(true);
    expect(state.isStopped(MAIN)).toBe(false);
  });

  it('cancels the queue (failed, cancelled) in FIFO order and refuses new messages and pauses', () => {
    const { state } = harness();
    const first = enqueueOk(state, MAIN, 'um');
    const second = enqueueOk(state, MAIN, 'dois');
    const other = enqueueOk(state, A1, 'de outro alvo');
    expect(state.stop(MAIN)).toEqual({
      alreadyStopped: false,
      cancelledMessageIds: [first, second],
    });
    const views = state.snapshot().messages;
    expect(views.find((m) => m.id === first)).toMatchObject({
      status: 'failed',
      failure: 'cancelled',
    });
    expect(views.find((m) => m.id === second)).toMatchObject({
      status: 'failed',
      failure: 'cancelled',
    });
    expect(views.find((m) => m.id === other)?.status).toBe('queued');
    expect(state.enqueueMessage(MAIN, 'mais um')).toEqual({ ok: false, error: 'target_stopped' });
    expect(state.pause(MAIN, 1000)).toEqual({ ok: false, error: 'target_stopped' });
    expect(state.stop(MAIN)).toEqual({ alreadyStopped: true, cancelledMessageIds: [] });
  });

  it('a stop replaces a pause: the held call gets deny when decided again', () => {
    const { state } = harness();
    state.pause(MAIN, 60_000);
    expect(state.decide(request(MAIN)).kind).toBe('hold');
    state.stop(MAIN);
    expect(state.isPaused(MAIN)).toBe(false);
    expect(state.decide(request(MAIN))).toEqual({ kind: 'deny' });
  });

  it('survives a restart: toPersisted -> new ControlState keeps deny', () => {
    const { state } = harness();
    state.stop(A1);
    const reloaded = harness({ initial: state.toPersisted() }).state;
    expect(reloaded.isStopped(A1)).toBe(true);
    expect(reloaded.decide(request(A1))).toEqual({ kind: 'deny' });
    expect(reloaded.decide(request(MAIN))).toEqual({ kind: 'none' });
  });

  it('is cleared only by targetEnded of that exact target', () => {
    const { state } = harness();
    state.stop(A1);
    state.stop(MAIN);
    state.targetEnded(A2);
    state.targetEnded(OTHER_MAIN);
    expect(state.isStopped(A1)).toBe(true);
    state.targetEnded(A1);
    expect(state.isStopped(A1)).toBe(false);
    expect(state.isStopped(MAIN)).toBe(true);
    expect(state.decide(request(A1))).toEqual({ kind: 'none' });
  });
});

describe('ControlState: targetEnded / sessionEnded', () => {
  it('fails the queue with agent_ended for a subagent and session_ended for the main agent', () => {
    const { state } = harness();
    const forAgent = enqueueOk(state, A1, 'a');
    const forMain = enqueueOk(state, MAIN, 'b');
    const forOther = enqueueOk(state, A2, 'c');
    expect(state.targetEnded(A1)).toEqual({ failedMessageIds: [forAgent] });
    expect(state.targetEnded(MAIN)).toEqual({ failedMessageIds: [forMain] });
    const views = state.snapshot().messages;
    expect(views.find((m) => m.id === forAgent)).toMatchObject({
      status: 'failed',
      failure: 'agent_ended',
    });
    expect(views.find((m) => m.id === forMain)).toMatchObject({
      status: 'failed',
      failure: 'session_ended',
    });
    expect(views.find((m) => m.id === forOther)?.status).toBe('queued');
  });

  it('clears the pause of the target and bumps the revision only when something changed', () => {
    const { state } = harness();
    state.pause(A1, 10_000);
    const before = state.revision;
    state.targetEnded(A1);
    expect(state.isPaused(A1)).toBe(false);
    expect(state.revision).toBe(before); // pauses are not persisted
    state.stop(A2);
    const afterStop = state.revision;
    state.targetEnded(A2);
    expect(state.revision).toBe(afterStop + 1);
  });

  it('does not touch delivered messages', () => {
    const { state } = harness();
    const id = enqueueOk(state, A1, 'entregue');
    state.decide(request(A1));
    expect(state.targetEnded(A1)).toEqual({ failedMessageIds: [] });
    expect(state.snapshot().messages.find((m) => m.id === id)?.status).toBe('delivered');
  });

  it('sessionEnded ends the main agent and every subagent of that session only', () => {
    const { state } = harness();
    const m1 = enqueueOk(state, MAIN, 'a');
    const m2 = enqueueOk(state, A1, 'b');
    const m3 = enqueueOk(state, OTHER_MAIN, 'c');
    state.stop(A2);
    state.pause(A1, 10_000);
    const ended = state.sessionEnded(SESSION);
    expect(ended.failedMessageIds).toEqual([m1, m2]);
    const views = state.snapshot().messages;
    expect(views.find((m) => m.id === m1)?.failure).toBe('session_ended');
    expect(views.find((m) => m.id === m2)?.failure).toBe('session_ended');
    expect(views.find((m) => m.id === m3)?.status).toBe('queued');
    expect(state.isStopped(A2)).toBe(false);
    expect(state.isPaused(A1)).toBe(false);
  });
});

describe('ControlState: pause (SR-037)', () => {
  it('holds until endsAt, then lets the queue through', () => {
    const { state, clock } = harness();
    const id = enqueueOk(state, MAIN, 'depois da pausa');
    const paused = state.pause(MAIN, 5000);
    expect(paused).toEqual({ ok: true, value: { endsAt: T0 + 5000 } });
    expect(state.decide(request(MAIN))).toEqual({ kind: 'hold', pauseEndsAt: T0 + 5000 });
    expect(state.isPaused(MAIN)).toBe(true);
    clock.t = T0 + 4999;
    expect(state.decide(request(MAIN)).kind).toBe('hold');
    clock.t = T0 + 5000;
    expect(state.isPaused(MAIN)).toBe(false);
    expect(state.decide(request(MAIN))).toMatchObject({ kind: 'message', messageId: id });
  });

  it('is exact-target only', () => {
    const { state } = harness();
    state.pause(A1, 5000);
    expect(state.decide(request(A1)).kind).toBe('hold');
    expect(state.decide(request(MAIN)).kind).toBe('none');
    expect(state.decide(request(A2)).kind).toBe('none');
  });

  it('defaults to maxPauseMs and rejects durations outside 1..maxPauseMs', () => {
    const { state } = harness({ maxPauseMs: 60_000 });
    expect(state.pause(MAIN)).toEqual({ ok: true, value: { endsAt: T0 + 60_000 } });
    for (const bad of [0, -1, 60_001, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(state.pause(MAIN, bad)).toEqual({ ok: false, error: 'duration_invalid' });
    }
    expect(state.pause(MAIN, 1)).toEqual({ ok: true, value: { endsAt: T0 + 1 } });
    expect(state.pause(MAIN, 60_000)).toMatchObject({ ok: true });
  });

  it('the default ceiling is MAX_PAUSE_MS (hook timeout - 30 s - margin)', () => {
    const { state } = harness();
    expect(state.pause(MAIN)).toEqual({ ok: true, value: { endsAt: T0 + MAX_PAUSE_MS } });
    expect(state.pause(MAIN, MAX_PAUSE_MS + 1)).toEqual({ ok: false, error: 'duration_invalid' });
  });

  it('pausing a paused target restarts the window', () => {
    const { state, clock } = harness();
    state.pause(MAIN, 10_000);
    clock.t += 8000;
    expect(state.pause(MAIN, 10_000)).toEqual({ ok: true, value: { endsAt: T0 + 18_000 } });
    expect(state.snapshot().targets[0]?.pausedUntil).toBe(T0 + 18_000);
  });

  it('resume reports whether it was paused and releases the target', () => {
    const { state } = harness();
    expect(state.resume(MAIN)).toEqual({ wasPaused: false });
    state.pause(MAIN, 10_000);
    expect(state.resume(MAIN)).toEqual({ wasPaused: true });
    expect(state.decide(request(MAIN)).kind).toBe('none');
  });

  it('expirePauses removes the expired ones and returns their targets', () => {
    const { state, clock } = harness();
    state.pause(MAIN, 1000);
    state.pause(A1, 3000);
    clock.t += 1000;
    expect(state.expirePauses()).toEqual([MAIN]);
    expect(state.expirePauses()).toEqual([]);
    clock.t += 2000;
    expect(state.expirePauses()).toEqual([A1]);
  });

  it('pauses are not persisted and do not bump the revision', () => {
    const { state } = harness();
    const before = state.revision;
    state.pause(MAIN, 5000);
    expect(state.revision).toBe(before);
    expect(state.toPersisted()).toEqual(emptyPersistedState());
  });
});

describe('ControlState: requeue', () => {
  it('puts an undelivered message back at the head of the queue and delivers it again', () => {
    const { state } = harness();
    const first = enqueueOk(state, MAIN, 'um');
    const second = enqueueOk(state, MAIN, 'dois');
    expect(state.decide(request(MAIN))).toMatchObject({ messageId: first });
    expect(state.requeue(first)).toBe(true);
    expect(state.snapshot().messages.find((m) => m.id === first)).toMatchObject({
      status: 'queued',
      deliveredAt: null,
      toolUseId: null,
    });
    expect(state.decide(request(MAIN))).toMatchObject({ messageId: first });
    expect(state.decide(request(MAIN))).toMatchObject({ messageId: second });
  });

  it('keeps creation order when two parallel deliveries are both undone, whatever the order', () => {
    const { state } = harness();
    const first = enqueueOk(state, MAIN, 'um');
    const second = enqueueOk(state, MAIN, 'dois');
    state.decide(request(MAIN));
    state.decide(request(MAIN));
    expect(state.requeue(first)).toBe(true);
    expect(state.requeue(second)).toBe(true);
    expect(state.decide(request(MAIN))).toMatchObject({ messageId: first });
    expect(state.decide(request(MAIN))).toMatchObject({ messageId: second });
  });

  it('returns false for unknown, queued or already requeued messages', () => {
    const { state } = harness();
    const id = enqueueOk(state, MAIN, 'um');
    expect(state.requeue('nope')).toBe(false);
    expect(state.requeue(id)).toBe(false); // still queued
    state.decide(request(MAIN));
    expect(state.requeue(id)).toBe(true);
    expect(state.requeue(id)).toBe(false); // queued again
  });

  it('cancels instead when the target was stopped meanwhile', () => {
    const { state } = harness();
    const id = enqueueOk(state, MAIN, 'um');
    state.decide(request(MAIN));
    state.stop(MAIN);
    expect(state.requeue(id)).toBe(false);
    expect(state.snapshot().messages.find((m) => m.id === id)).toMatchObject({
      status: 'failed',
      failure: 'cancelled',
    });
  });

  it('cannot undo a delivery after the target ended, after releaseDelivered, or after a restart', () => {
    const { state } = harness();
    const ended = enqueueOk(state, A1, 'a');
    const released = enqueueOk(state, A2, 'b');
    state.decide(request(A1));
    state.decide(request(A2));
    state.targetEnded(A1);
    state.releaseDelivered(released);
    expect(state.requeue(ended)).toBe(false);
    expect(state.requeue(released)).toBe(false);

    const { state: fresh } = harness();
    const id = enqueueOk(fresh, MAIN, 'c');
    fresh.decide(request(MAIN));
    const reloaded = harness({ initial: fresh.toPersisted() }).state;
    expect(reloaded.requeue(id)).toBe(false);
  });
});

describe('ControlState: history, revision, persistence', () => {
  it('keeps only historyLimit terminal messages (oldest leave) and never drops queued ones', () => {
    const { state } = harness({ historyLimit: 3 });
    const queued = enqueueOk(state, A2, 'fica na fila');
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      ids.push(enqueueOk(state, MAIN, `m${String(i)}`));
      state.decide(request(MAIN));
    }
    const views = state.snapshot().messages;
    expect(views.map((m) => m.id)).toEqual([queued, ...ids.slice(3)]);
    expect(views[0]?.status).toBe('queued');
  });

  it('bumps the revision on every persistable change and only then', () => {
    const { state } = harness();
    const revisions: number[] = [state.revision];
    const note = () => revisions.push(state.revision);
    enqueueOk(state, MAIN, 'a');
    note(); // +
    state.decide(request(MAIN));
    note(); // + (delivered)
    state.decide(request(MAIN));
    note(); // none: same
    state.pause(MAIN, 1000);
    note(); // not persistable
    state.resume(MAIN);
    note();
    state.stop(MAIN);
    note(); // +
    state.stop(MAIN);
    note(); // already stopped: same
    state.targetEnded(MAIN);
    note(); // + (stop cleared)
    expect(revisions).toEqual([0, 1, 2, 2, 2, 2, 3, 3, 4]);
  });

  it('toPersisted always satisfies the file schema and survives a JSON round trip', () => {
    const { state } = harness();
    enqueueOk(state, MAIN, 'a');
    const second = enqueueOk(state, A1, 'b');
    enqueueOk(state, A2, 'c');
    state.decide(request(A1));
    state.stop(A2);
    state.targetEnded(MAIN);
    expect(second).toBeTruthy();
    const persisted = state.toPersisted();
    const reparsed = PersistedControlStateSchema.parse(JSON.parse(JSON.stringify(persisted)));
    const reloaded = harness({ initial: reparsed }).state;
    expect(reloaded.snapshot()).toEqual(state.snapshot());
  });

  it('a queued message loaded from the file is delivered after the restart', () => {
    const { state } = harness();
    const id = enqueueOk(state, A1, 'sobrevive ao reinício');
    const reloaded = harness({ initial: state.toPersisted() }).state;
    expect(reloaded.decide(request(A1))).toMatchObject({ kind: 'message', messageId: id });
    expect(reloaded.decide(request(A1))).toEqual({ kind: 'none' });
  });

  it('never sends a block above the cap that came from the file: it fails with block_too_large', () => {
    const { state } = harness();
    const big = enqueueOk(state, MAIN, 'a'.repeat(300));
    const small = enqueueOk(state, MAIN, 'curta');
    // Same file, loaded by an instance with a smaller cap (as if the file had been edited).
    const reloaded = harness({ initial: state.toPersisted(), maxContextUnits: 200 }).state;
    const decision = reloaded.decide(request(MAIN));
    expect(decision).toMatchObject({ kind: 'message', messageId: small });
    expect(reloaded.snapshot().messages.find((m) => m.id === big)).toMatchObject({
      status: 'failed',
      failure: 'block_too_large',
    });
  });

  it('repairs a file that has a queued message for a stopped target (cancels it)', () => {
    const { state } = harness();
    const id = enqueueOk(state, MAIN, 'x');
    const persisted = state.toPersisted();
    const edited = {
      ...persisted,
      stops: [{ sessionId: MAIN.sessionId, agentId: null, stoppedAt: new Date(T0).toISOString() }],
    };
    const reloaded = harness({ initial: edited }).state;
    expect(reloaded.snapshot().messages.find((m) => m.id === id)).toMatchObject({
      status: 'failed',
      failure: 'cancelled',
    });
    expect(reloaded.revision).toBeGreaterThan(0);
    expect(reloaded.decide(request(MAIN))).toEqual({ kind: 'deny' });
  });

  it('keeps a stray tool_use_id out of the file', () => {
    const { state } = harness();
    enqueueOk(state, MAIN, 'x');
    state.decide({ ...request(MAIN), tool_use_id: 'not valid!!' });
    expect(PersistedControlStateSchema.safeParse(state.toPersisted()).success).toBe(true);
    expect(state.snapshot().messages[0]?.toolUseId).toBeNull();
  });
});

function truncatedRequest(target: AgentTarget): ControlRequest {
  // What the client sends above 1 MiB: only level-1 pairs of the prefix, tool_use_id usually lost (contract v0.3 §5).
  return {
    ...request(target),
    tool_name: null,
    tool_use_id: null,
    truncated: true,
    stdin_bytes: 2 * 1024 * 1024,
  };
}

describe('ControlState: queue caps (queue_full, O2-BE-03b §2.3)', () => {
  it(`refuses message ${String(MAX_QUEUED_PER_TARGET + 1)} of a target, without enqueuing it`, () => {
    const { state } = harness();
    for (let i = 0; i < MAX_QUEUED_PER_TARGET; i++) enqueueOk(state, A1, `m${String(i)}`);
    const revision = state.revision;
    const count = state.snapshot().messages.length;
    expect(state.enqueueMessage(A1, 'a mais')).toEqual({ ok: false, error: 'queue_full' });
    expect(state.revision).toBe(revision);
    expect(state.snapshot().messages).toHaveLength(count);
    // Only that target is full; a delivery frees one slot.
    expect(state.enqueueMessage(A2, 'outro alvo').ok).toBe(true);
    expect(state.decide(request(A1)).kind).toBe('message');
    expect(state.enqueueMessage(A1, 'agora cabe').ok).toBe(true);
    expect(state.enqueueMessage(A1, 'cheia de novo')).toEqual({ ok: false, error: 'queue_full' });
  });

  it(`refuses message ${String(MAX_QUEUED_TOTAL + 1)} in total, whatever the target`, () => {
    const { state } = harness();
    let n = 0;
    for (let t = 0; n < MAX_QUEUED_TOTAL; t++) {
      const target: AgentTarget = { sessionId: SESSION, agentId: `agent-${String(t)}` };
      for (let i = 0; i < MAX_QUEUED_PER_TARGET && n < MAX_QUEUED_TOTAL; i++, n++) {
        enqueueOk(state, target, `m${String(n)}`);
      }
    }
    expect(state.snapshot().targets.reduce((sum, t) => sum + t.queued, 0)).toBe(MAX_QUEUED_TOTAL);
    const fresh: AgentTarget = { sessionId: OTHER_SESSION, agentId: 'agent-fresh' };
    expect(state.enqueueMessage(fresh, 'alvo vazio, total cheio')).toEqual({
      ok: false,
      error: 'queue_full',
    });
    expect(state.enqueueMessage(MAIN, 'idem')).toEqual({ ok: false, error: 'queue_full' });
    // Validation and stop still come first.
    expect(state.enqueueMessage(fresh, '   ')).toEqual({ ok: false, error: 'text_empty' });
    state.stop(fresh);
    expect(state.enqueueMessage(fresh, 'parado')).toEqual({ ok: false, error: 'target_stopped' });
  });

  it('a file edited above the caps keeps every queued message and only refuses new ones', () => {
    const { state } = harness({ maxQueuedPerTarget: 3, maxQueuedTotal: 5 });
    const ids = [0, 1, 2].map((i) => enqueueOk(state, A1, `m${String(i)}`));
    // The same file loaded with smaller caps (as if it had been edited by hand above them).
    const reloaded = harness({
      initial: state.toPersisted(),
      maxQueuedPerTarget: 2,
      maxQueuedTotal: 2,
    }).state;
    expect(reloaded.snapshot().targets.find((t) => t.target.agentId === A1.agentId)?.queued).toBe(
      3,
    );
    expect(reloaded.enqueueMessage(A1, 'nova')).toEqual({ ok: false, error: 'queue_full' });
    expect(reloaded.enqueueMessage(A2, 'total cheio')).toEqual({ ok: false, error: 'queue_full' });
    for (const id of ids)
      expect(reloaded.decide(request(A1))).toMatchObject({ kind: 'message', messageId: id });
    expect(reloaded.enqueueMessage(A1, 'cabe').ok).toBe(true);
  });

  it('the caps are the ports constants and cannot be raised', () => {
    expect(MAX_QUEUED_PER_TARGET).toBe(100);
    expect(MAX_QUEUED_TOTAL).toBe(1_000);
    expect(() => harness({ maxQueuedPerTarget: MAX_QUEUED_PER_TARGET + 1 })).toThrow(RangeError);
    expect(() => harness({ maxQueuedTotal: MAX_QUEUED_TOTAL + 1 })).toThrow(RangeError);
    expect(() => harness({ maxQueuedTotal: 0 })).toThrow(RangeError);
  });
});

describe('ControlState: stop of a whole session (L-20)', () => {
  it('denies every agent of the session, also one never seen before, and nothing else', () => {
    const { state } = harness();
    expect(state.stopSession(SESSION)).toEqual({ alreadyStopped: false, cancelledMessageIds: [] });
    for (const agentId of [null, 'agent-1', 'agent-2', 'agent-novo-depois-da-parada']) {
      expect(state.decide(request({ sessionId: SESSION, agentId }))).toEqual({ kind: 'deny' });
      expect(state.isStopped({ sessionId: SESSION, agentId })).toBe(true);
    }
    expect(state.decide(request(OTHER_MAIN))).toEqual({ kind: 'none' });
    expect(state.isSessionStopped(SESSION)).toBe(true);
    expect(state.isSessionStopped(OTHER_SESSION)).toBe(false);
    expect(state.stopSession(SESSION)).toEqual({ alreadyStopped: true, cancelledMessageIds: [] });
  });

  it('cancels every queued message of the session in creation order, clears its pauses, refuses new ones', () => {
    const { state } = harness();
    const m1 = enqueueOk(state, A1, 'um');
    const m2 = enqueueOk(state, MAIN, 'dois');
    const m3 = enqueueOk(state, A1, 'três');
    const other = enqueueOk(state, OTHER_MAIN, 'outra sessão');
    state.pause(A2, 60_000);
    state.pause(OTHER_MAIN, 60_000);
    const revision = state.revision;
    expect(state.stopSession(SESSION)).toEqual({
      alreadyStopped: false,
      cancelledMessageIds: [m1, m2, m3],
    });
    expect(state.revision).toBeGreaterThan(revision);
    const views = state.snapshot().messages;
    for (const id of [m1, m2, m3]) {
      expect(views.find((m) => m.id === id)).toMatchObject({
        status: 'failed',
        failure: 'cancelled',
      });
    }
    expect(views.find((m) => m.id === other)?.status).toBe('queued');
    expect(state.isPaused(A2)).toBe(false);
    expect(state.isPaused(OTHER_MAIN)).toBe(true);
    expect(state.enqueueMessage({ sessionId: SESSION, agentId: 'agent-novo' }, 'x')).toEqual({
      ok: false,
      error: 'target_stopped',
    });
    expect(state.pause(A2, 1_000)).toEqual({ ok: false, error: 'target_stopped' });
  });

  it('a delivery undone after the session stop is cancelled, not requeued', () => {
    const { state } = harness();
    const id = enqueueOk(state, A1, 'em voo');
    expect(state.decide(request(A1)).kind).toBe('message');
    state.stopSession(SESSION);
    expect(state.requeue(id)).toBe(false);
    expect(state.snapshot().messages.find((m) => m.id === id)).toMatchObject({
      status: 'failed',
      failure: 'cancelled',
    });
  });

  it('shows in the snapshot: stoppedSessions and the main agent as stopped', () => {
    const { state, clock } = harness();
    clock.t += 5_000;
    state.stopSession(SESSION);
    const at = new Date(T0 + 5_000).toISOString();
    const snapshot = state.snapshot();
    expect(snapshot.stoppedSessions).toEqual([{ sessionId: SESSION, stoppedAt: at }]);
    expect(snapshot.targets).toEqual([
      { target: MAIN, pausedUntil: null, stoppedAt: at, queued: 0 },
    ]);
  });

  it('survives a restart and is cleared only by sessionEnded (not by targetEnded of an agent)', () => {
    const { state } = harness();
    state.stopSession(SESSION);
    const persisted = state.toPersisted();
    expect(persisted.schema_version).toBe(PERSISTED_SCHEMA_VERSION);
    expect(persisted.sessionStops).toHaveLength(1);
    const reparsed = PersistedControlStateSchema.parse(JSON.parse(JSON.stringify(persisted)));
    const reloaded = harness({ initial: reparsed }).state;
    expect(
      reloaded.decide(request({ sessionId: SESSION, agentId: 'agent-depois-do-reinicio' })),
    ).toEqual({
      kind: 'deny',
    });
    reloaded.targetEnded(A1);
    reloaded.targetEnded(MAIN);
    expect(reloaded.decide(request(A1))).toEqual({ kind: 'deny' });
    const revision = reloaded.revision;
    reloaded.sessionEnded(SESSION);
    expect(reloaded.revision).toBeGreaterThan(revision);
    expect(reloaded.isSessionStopped(SESSION)).toBe(false);
    expect(reloaded.decide(request(A1))).toEqual({ kind: 'none' });
    expect(reloaded.toPersisted().sessionStops).toEqual([]);
  });

  it('an exact stop inside a stopped session reports alreadyStopped; sessionEnded clears both', () => {
    const { state } = harness();
    state.stopSession(SESSION);
    expect(state.stop(A1)).toEqual({ alreadyStopped: true, cancelledMessageIds: [] });
    state.sessionEnded(SESSION);
    expect(state.isStopped(A1)).toBe(false);
  });

  it('a hand-edited file with a queued message in a stopped session is repaired (cancelled)', () => {
    const { state } = harness();
    const id = enqueueOk(state, A2, 'x');
    const edited = {
      ...state.toPersisted(),
      sessionStops: [{ sessionId: SESSION, stoppedAt: new Date(T0).toISOString() }],
    };
    const reloaded = harness({ initial: edited }).state;
    expect(reloaded.snapshot().messages.find((m) => m.id === id)).toMatchObject({
      status: 'failed',
      failure: 'cancelled',
    });
    expect(reloaded.revision).toBeGreaterThan(0);
  });
});

describe('ControlState: truncated request (contract v0.3 §5, SEC-007)', () => {
  const FORGED: AgentTarget = { sessionId: SESSION, agentId: 'agent-forjado' };

  it('stop of ANY target of the session -> deny, whatever agent the request claims', () => {
    const { state } = harness();
    state.stop(MAIN);
    for (const who of [MAIN, A1, FORGED])
      expect(state.decide(truncatedRequest(who))).toEqual({ kind: 'deny' });
    // Not truncated: the exact target rules (the forged id is not stopped).
    expect(state.decide(request(FORGED))).toEqual({ kind: 'none' });
    // Other session: untouched.
    expect(state.decide(truncatedRequest(OTHER_MAIN))).toEqual({ kind: 'none' });
  });

  it('a stopped subagent also makes truncated calls of the main agent deny', () => {
    const { state } = harness();
    state.stop(A2);
    expect(state.decide(truncatedRequest(MAIN))).toEqual({ kind: 'deny' });
  });

  it('stop of the session -> deny', () => {
    const { state } = harness();
    state.stopSession(SESSION);
    expect(state.decide(truncatedRequest(FORGED))).toEqual({ kind: 'deny' });
  });

  it('no stop, a pause of ANY target of the session -> hold until the latest pause end', () => {
    const { state, clock } = harness();
    state.pause(A1, 10_000);
    state.pause(MAIN, 20_000);
    expect(state.decide(truncatedRequest(FORGED))).toEqual({
      kind: 'hold',
      pauseEndsAt: T0 + 20_000,
    });
    clock.t += 15_000;
    expect(state.decide(truncatedRequest(A1))).toEqual({ kind: 'hold', pauseEndsAt: T0 + 20_000 });
    clock.t += 5_000;
    expect(state.decide(truncatedRequest(A1))).toEqual({ kind: 'none' });
  });

  it('stop wins over pause', () => {
    const { state } = harness();
    state.pause(A1, 10_000);
    state.stop(A2);
    expect(state.decide(truncatedRequest(A1))).toEqual({ kind: 'deny' });
  });

  it('nothing in the session -> none, and NEVER a message: no queue is touched', () => {
    const { state } = harness();
    const id = enqueueOk(state, MAIN, 'não sai para chamada truncada');
    enqueueOk(state, FORGED, 'nem esta');
    const revision = state.revision;
    for (const who of [MAIN, FORGED, A1])
      expect(state.decide(truncatedRequest(who))).toEqual({ kind: 'none' });
    expect(state.revision).toBe(revision);
    expect(state.snapshot().messages.every((m) => m.status === 'queued')).toBe(true);
    // The exact, non-truncated call still gets it.
    expect(state.decide(request(MAIN))).toMatchObject({ kind: 'message', messageId: id });
  });

  it('follows the table in every combination of (session stop, any target stop, any active pause)', () => {
    for (const sessionStop of [false, true]) {
      for (const targetStop of [false, true]) {
        for (const pause of ['none', 'active', 'expired'] as const) {
          const { state, clock } = harness();
          enqueueOk(state, MAIN, 'fila');
          if (pause !== 'none') state.pause(A1, 1_000);
          if (targetStop) state.stop(A2);
          if (sessionStop) state.stopSession(SESSION);
          if (pause === 'expired') clock.t += 1_000;
          const expected =
            sessionStop || targetStop ? 'deny' : pause === 'active' ? 'hold' : 'none';
          const decision = state.decide(truncatedRequest(FORGED));
          expect(decision.kind, JSON.stringify({ sessionStop, targetStop, pause })).toBe(expected);
        }
      }
    }
  });
});

describe('ControlState: persisted state versions', () => {
  it('loads a version 1 file (no sessionStops) without losing anything', () => {
    const { state } = harness();
    const queued = enqueueOk(state, A1, 'fila v1');
    state.stop(A2);
    const v2 = state.toPersisted();
    const v1 = { schema_version: 1, stops: v2.stops, messages: v2.messages };
    const parsed = PersistedControlStateSchema.safeParse(JSON.parse(JSON.stringify(v1)));
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toEqual({ ...v2, sessionStops: [] });
    const reloaded = harness({ initial: parsed.data }).state;
    expect(reloaded.snapshot()).toEqual(state.snapshot());
    expect(reloaded.decide(request(A2))).toEqual({ kind: 'deny' });
    expect(reloaded.decide(request(A1))).toMatchObject({ kind: 'message', messageId: queued });
    expect(reloaded.toPersisted().schema_version).toBe(PERSISTED_SCHEMA_VERSION);
  });

  it('refuses v1 with sessionStops, v2 without them, duplicate session stops and unknown versions', () => {
    const stop = { sessionId: SESSION, stoppedAt: new Date(T0).toISOString() };
    const cases: unknown[] = [
      { schema_version: 1, stops: [], sessionStops: [], messages: [] },
      { schema_version: 2, stops: [], messages: [] },
      { schema_version: 2, stops: [], sessionStops: [stop, stop], messages: [] },
      { schema_version: 2, stops: [], sessionStops: [{ ...stop, sessionId: 'x' }], messages: [] },
      { schema_version: 3, stops: [], sessionStops: [], messages: [] },
    ];
    for (const value of cases)
      expect(PersistedControlStateSchema.safeParse(value).success).toBe(false);
  });
});
