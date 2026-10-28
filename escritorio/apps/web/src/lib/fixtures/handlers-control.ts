// Control methods of the fixture adapter (RF-15, RF-16, RF-21): send a message, pause, resume, stop an agent, stop a
// session. Each one leaves a `user_action` event in the session timeline (what the main audit trail does) and respects
// the native confirmation and the rate limits of the contract.
import { codePointLength, type Result } from '@escritorio/contracts';

import { buildUserActionEvent, type UserActionSpec } from './event-factory';
import { fail, ok } from './problems';
import type { HandlerGroup, MessagePayload, Runtime } from './runtime';
import { sha256Hex } from './sha256';
import type { SessionRecord } from './world';

type ControlMethods = 'sendMessage' | 'pauseAgent' | 'resumeAgent' | 'stopAgent' | 'stopSession';

/** A pause holds the next step for up to the hook timeout minus 30 s (docs/design/ux/painel-agente.md §5.2). */
export const MAX_PAUSE_MS = 570_000;
const MESSAGE_DELIVERY_MS = 800;
const STOP_APPLY_MS = 600;

export function createControlHandlers(rt: Runtime): HandlerGroup<ControlMethods> {
  const { world, store } = rt;

  function record(session: SessionRecord, spec: UserActionSpec): void {
    world.append(session, [buildUserActionEvent(rt.eventContext, session, spec)]);
  }

  /** The session (and agent) a control call targets, or the problem to answer. */
  async function target(
    sessionId: string,
    agentId?: string | null,
  ): Promise<{ readonly session: SessionRecord } | { readonly failure: Result<never> }> {
    const session = world.sessions.get(sessionId);
    if (session === undefined) return { failure: fail('SESSION_NOT_FOUND') };
    await world.ensureLoaded(session);
    world.reveal(session);
    if (session.origin === 'external' && store.controlServer === 'down') {
      return { failure: fail('HOST_UNAVAILABLE', 'O servidor de controle do app está desligado.') };
    }
    if (agentId !== undefined) {
      if (agentId !== null && !session.agentTypes.has(agentId))
        return { failure: fail('AGENT_NOT_FOUND') };
      const finished = session.status === 'ended' || session.status === 'stopped';
      if (finished || (agentId !== null && session.endedAgents.has(agentId))) {
        return { failure: fail('AGENT_ENDED') };
      }
    }
    return { session };
  }

  const key = (sessionId: string, agentId: string | null): string =>
    `${sessionId}|${agentId ?? 'main'}`;

  function setMessage(payload: MessagePayload): void {
    store.messages.set(payload.messageId, payload);
    rt.bus.emit('onMessageStatus', payload);
  }

  function release(sessionId: string, agentId: string | null): void {
    const pause = store.pauses.get(key(sessionId, agentId));
    if (pause === undefined) return;
    rt.clock.clearTimeout(pause.timer);
    store.pauses.delete(key(sessionId, agentId));
  }

  /** `onControlState` (v1.2, L-06): a target changed state. */
  function announce(
    sessionId: string,
    agentId: string | null,
    state: 'running' | 'paused' | 'stopped',
    pausedUntilMs: number | null,
  ): void {
    rt.bus.emit('onControlState', {
      sessionId,
      agentId,
      state,
      pausedUntil: pausedUntilMs === null ? null : new Date(pausedUntilMs).toISOString(),
    });
  }

  return {
    async sendMessage(input) {
      const found = await target(input.sessionId, input.agentId);
      if ('failure' in found) return found.failure;
      const { session } = found;
      const messageId = rt.newId();
      const sha = sha256Hex(input.text);
      const base = {
        action: 'message',
        confirmation: 'none',
        agentId: input.agentId,
        contentSha256: sha,
        payload: { message_ref: messageId, chars: codePointLength(input.text) },
      } as const;
      const stamp = () => new Date(rt.clock.now()).toISOString();

      if (session.origin === 'hosted') {
        // Hosted: delivered straight to the SDK stream (`streamInput`).
        record(session, { ...base, outcome: 'queued' });
        setMessage({ messageId, status: 'delivered', updatedAt: stamp() });
        record(session, { ...base, outcome: 'delivered' });
        return ok({ messageId, status: 'delivered' });
      }

      record(session, { ...base, outcome: 'queued' });
      setMessage({ messageId, status: 'queued', updatedAt: stamp() });
      const outcome = rt.scenario.messageOutcome ?? 'delivered';
      rt.after(MESSAGE_DELIVERY_MS, () => {
        if (outcome === 'failed') {
          setMessage({ messageId, status: 'failed', reason: 'agent_ended', updatedAt: stamp() });
          record(session, { ...base, outcome: 'failed' });
        } else if (outcome === 'unconfirmed') {
          setMessage({ messageId, status: 'unconfirmed', updatedAt: stamp() });
          record(session, { ...base, outcome: 'unconfirmed' });
        } else {
          setMessage({ messageId, status: 'delivered', updatedAt: stamp() });
          record(session, { ...base, outcome: 'delivered' });
        }
      });
      return ok({ messageId, status: 'queued' });
    },

    async pauseAgent(input) {
      const found = await target(input.sessionId, input.agentId);
      if ('failure' in found) return found.failure;
      const { session } = found;
      release(input.sessionId, input.agentId);
      const expiresAtMs = rt.clock.now() + MAX_PAUSE_MS;
      const timer = rt.clock.setTimeout(() => {
        // The pause frees itself at the limit (docs/design/ux/painel-agente.md §5.2).
        if (store.pauses.get(key(input.sessionId, input.agentId))?.timer !== timer) return;
        store.pauses.delete(key(input.sessionId, input.agentId));
        announce(input.sessionId, input.agentId, 'running', null);
        record(session, {
          action: 'resume',
          outcome: 'applied',
          confirmation: 'none',
          agentId: input.agentId,
          payload: { automatic: true },
        });
      }, MAX_PAUSE_MS);
      store.pauses.set(key(input.sessionId, input.agentId), { expiresAtMs, timer });
      announce(input.sessionId, input.agentId, 'paused', expiresAtMs);
      record(session, {
        action: 'pause',
        outcome: 'applied',
        confirmation: 'none',
        agentId: input.agentId,
      });
      return ok({
        status: 'paused' as const,
        maxPauseMs: MAX_PAUSE_MS,
        expiresAt: new Date(expiresAtMs).toISOString(),
      });
    },

    async resumeAgent(input) {
      const found = await target(input.sessionId, input.agentId);
      if ('failure' in found) return found.failure;
      if (store.pauses.has(key(input.sessionId, input.agentId))) {
        release(input.sessionId, input.agentId);
        announce(input.sessionId, input.agentId, 'running', null);
        record(found.session, {
          action: 'resume',
          outcome: 'applied',
          confirmation: 'none',
          agentId: input.agentId,
        });
      }
      return ok({ status: 'running' as const });
    },

    async stopAgent(input) {
      const found = await target(input.sessionId, input.agentId);
      if ('failure' in found) return found.failure;
      const { session } = found;
      if (!(await rt.confirm('stopAgent', input))) {
        record(session, {
          action: 'stop_agent',
          outcome: 'cancelled',
          confirmation: 'native_dialog',
          agentId: input.agentId,
        });
        return ok({ outcome: 'cancelled' as const });
      }
      release(input.sessionId, input.agentId);
      store.stoppedAgents.add(key(input.sessionId, input.agentId));
      announce(input.sessionId, input.agentId, 'stopped', null);
      const spec = {
        action: 'stop_agent',
        confirmation: 'native_dialog',
        agentId: input.agentId,
      } as const;
      if (session.origin === 'hosted') {
        record(session, { ...spec, outcome: 'applied' });
        return ok({ outcome: 'stopped' as const });
      }
      // External: the stop applies on the agent's next tool call, so the answer is "stopping".
      record(session, { ...spec, outcome: 'queued' });
      rt.after(STOP_APPLY_MS, () => {
        record(session, { ...spec, outcome: 'applied' });
      });
      return ok({ outcome: 'stopping' as const });
    },

    async stopSession(input) {
      const found = await target(input.sessionId);
      if ('failure' in found) return found.failure;
      const { session } = found;
      if (session.status === 'ended' || session.status === 'stopped')
        return fail('SESSION_NOT_ACTIVE');
      if (!(await rt.confirm('stopSession', input))) {
        record(session, {
          action: 'stop_session',
          outcome: 'cancelled',
          confirmation: 'native_dialog',
        });
        return ok({ outcome: 'cancelled' as const });
      }
      const spec = { action: 'stop_session', confirmation: 'native_dialog' } as const;
      const finish = (): void => {
        world.stopPlayback(session);
        session.status = 'stopped';
        store.scripts.get(session.id)?.cancel();
        rt.registry.closeSession(session.id);
        record(session, { ...spec, outcome: 'applied' });
      };
      if (session.origin === 'hosted') {
        // Hosted: interrupt + close() take a moment; "stopped" only after the confirmed end (REC-11/SR-096).
        record(session, { ...spec, outcome: 'queued' });
        rt.after(STOP_APPLY_MS, finish);
        return ok({ outcome: 'stopping' as const });
      }
      finish();
      return ok({ outcome: 'stopped' as const });
    },
  };
}
