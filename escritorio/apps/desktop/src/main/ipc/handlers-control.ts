// Control handlers (external and hosted sessions): sendMessage, pause/resume/stop of an agent, stop of a session.
//
// Routing of `sendMessage` (documented in docs/contratos/ipc.md): a hosted session (its id is in the host's list)
// with `agentId === null` goes to the SDK (`sessionHost().api.send`, `streamInput`); any other case goes to the
// control channel (`control().enqueueMessage`, delivered as `additionalContext` on the target's next tool call).
// `stopSession`: hosted -> `sessionHost().api.stop` (REC-11); external -> `control().stop` on the main thread and on
// every agent of the session (L-20: their next steps are denied).
import type { IpcContext } from './context.ts';
import { fail, ok } from './errors.ts';
import { cancelled, fromControl, hostUnavailable, type Handlers } from './handler-types.ts';
import { c7StopAgent, c8StopSession } from './texts.ts';

type ControlHandlers = Pick<
  Handlers,
  'sendMessage' | 'pauseAgent' | 'resumeAgent' | 'stopAgent' | 'stopSession'
>;

const ENDED = new Set(['stopped', 'ended']);

export function createControlHandlers(ctx: IpcContext): ControlHandlers {
  const { deps } = ctx;
  const { queries } = deps.ingest;

  /**
   * Best-effort target check for the control channel: a definitive answer of the database (unknown session, ended
   * session, agent never seen in it) refuses; a database failure does not block control.
   */
  async function checkExternalTarget(
    sessionId: string,
    agentId: string | null,
  ): Promise<'ok' | 'SESSION_NOT_FOUND' | 'SESSION_NOT_ACTIVE' | 'AGENT_NOT_FOUND'> {
    try {
      const session = await queries.getSession({ sessionId });
      if (!session.ok)
        return session.error.code === 'SESSION_NOT_FOUND' ? 'SESSION_NOT_FOUND' : 'ok';
      if (ENDED.has(session.data.status)) return 'SESSION_NOT_ACTIVE';
      if (agentId === null) return 'ok';
      const agents = await queries.listAgents({ sessionId });
      if (!agents.ok) return 'ok';
      return agents.data.some((a) => a.agentId === agentId) ? 'ok' : 'AGENT_NOT_FOUND';
    } catch {
      ctx.count('target_check_failed');
      return 'ok';
    }
  }

  return {
    async sendMessage(input) {
      const hosted = ctx.hostedSession(input.sessionId);
      if (hosted !== undefined && input.agentId === null) {
        const host = deps.sessionHost();
        if (host === undefined) return hostUnavailable();
        if (hosted.state !== 'running') return fail('SESSION_NOT_ACTIVE');
        const r = await host.api.send({
          hostedSessionId: hosted.hostedSessionId,
          text: input.text,
        });
        if (!r.ok) return r;
        ctx.rememberStatus({
          messageId: r.data.messageId,
          status: r.data.status,
          updatedAt: new Date(ctx.now()).toISOString(),
        });
        return ok({ messageId: r.data.messageId, status: r.data.status });
      }
      const control = deps.control();
      if (control === undefined) return hostUnavailable();
      const check = await checkExternalTarget(input.sessionId, input.agentId);
      if (check !== 'ok') return fail(check);
      const r = await control.enqueueMessage({
        sessionId: input.sessionId,
        agentId: input.agentId,
        text: input.text,
      });
      return fromControl(r, (v) => ({ messageId: v.messageId, status: v.status }));
    },

    async pauseAgent(input) {
      const control = deps.control();
      if (control === undefined) return hostUnavailable();
      const r = await control.pause({ sessionId: input.sessionId, agentId: input.agentId });
      if (r.ok) {
        ctx.pusher.push('onControlState', {
          sessionId: input.sessionId,
          agentId: input.agentId,
          state: 'paused',
          pausedUntil: r.value.expiresAt,
        });
      }
      return fromControl(r, (v) => ({
        status: v.status,
        maxPauseMs: v.maxPauseMs,
        expiresAt: v.expiresAt,
      }));
    },

    async resumeAgent(input) {
      const control = deps.control();
      if (control === undefined) return hostUnavailable();
      const r = await control.resume({ sessionId: input.sessionId, agentId: input.agentId });
      if (r.ok) {
        ctx.pusher.push('onControlState', {
          sessionId: input.sessionId,
          agentId: input.agentId,
          state: 'running',
          pausedUntil: null,
        });
      }
      return fromControl(r, () => ({ status: 'running' as const }));
    },

    async stopAgent(input) {
      const control = deps.control();
      if (control === undefined) return hostUnavailable();
      const text = c7StopAgent({
        agent: await ctx.agentLabel(input.sessionId, input.agentId),
        hosted: ctx.hostedSession(input.sessionId) !== undefined,
        project: await ctx.projectLabel(input.sessionId),
        session: await ctx.sessionLabel(input.sessionId),
      });
      const answer = await ctx.confirm(text);
      if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
      if (answer === 'cancelled') return ok(cancelled);
      const r = await control.stop({
        sessionId: input.sessionId,
        agentId: input.agentId,
        confirmation: 'native_dialog',
      });
      if (r.ok) {
        ctx.pusher.push('onControlState', {
          sessionId: input.sessionId,
          agentId: input.agentId,
          state: 'stopped',
          pausedUntil: null,
        });
      }
      return fromControl(r, () => ({ outcome: 'stopped' as const }));
    },

    async stopSession(input) {
      const hosted = ctx.hostedSession(input.sessionId);
      if (hosted !== undefined) {
        const host = deps.sessionHost();
        if (host === undefined) return hostUnavailable();
        if (hosted.state === 'ended') return fail('SESSION_NOT_ACTIVE');
        const answer = await ctx.confirm(
          c8StopSession({ hosted: true, project: await ctx.projectLabel(input.sessionId) }),
        );
        if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
        if (answer === 'cancelled') return ok(cancelled);
        const r = await host.api.stop({ hostedSessionId: hosted.hostedSessionId });
        return r.ok ? ok({ outcome: 'stopped' }) : r;
      }

      const control = deps.control();
      if (control === undefined) return hostUnavailable();
      const session = await queries.getSession({ sessionId: input.sessionId });
      if (!session.ok) return session;
      if (ENDED.has(session.data.status)) return fail('SESSION_NOT_ACTIVE');
      const answer = await ctx.confirm(
        c8StopSession({ hosted: false, project: await ctx.projectLabel(input.sessionId) }),
      );
      if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
      if (answer === 'cancelled') return ok(cancelled);

      const main = await control.stop({
        sessionId: input.sessionId,
        agentId: null,
        confirmation: 'native_dialog',
      });
      if (!main.ok) return { ok: false, error: main.error.problem };
      ctx.pusher.push('onControlState', {
        sessionId: input.sessionId,
        agentId: null,
        state: 'stopped',
        pausedUntil: null,
      });
      const agents = await queries.listAgents({ sessionId: input.sessionId });
      let partial = !agents.ok;
      for (const agent of agents.ok ? agents.data : []) {
        if (agent.agentId === null) continue;
        const r = await control.stop({
          sessionId: input.sessionId,
          agentId: agent.agentId,
          confirmation: 'native_dialog',
        });
        if (!r.ok) {
          partial = true;
          continue;
        }
        ctx.pusher.push('onControlState', {
          sessionId: input.sessionId,
          agentId: agent.agentId,
          state: 'stopped',
          pausedUntil: null,
        });
      }
      if (partial) ctx.count('stop_session_partial');
      // Partial: the main thread is stopped but some agent could not be (rate limit of the control API, server down).
      return ok({ outcome: partial ? 'stopping' : 'stopped' });
    },
  };
}
