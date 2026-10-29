// Control handlers (external and hosted sessions): sendMessage, pause/resume/stop of an agent, stop of a session.
//
// Routing of `sendMessage` (documented in docs/contratos/ipc.md): a hosted session (its id is in the host's list)
// with `agentId === null` goes to the SDK (`sessionHost().api.send`, `streamInput`); any other case goes to the
// control channel (`control().enqueueMessage`, delivered as `additionalContext` on the target's next tool call).
// `stopSession`: hosted -> `sessionHost().api.stop` (REC-11); external -> one `control().stopSession` (L-20: every next
// step of the session is denied, whatever its agent, also agents that appear later), then `onControlState` `stopped`
// for the main thread and every agent the database knows.
// `pauseAgent` / `resumeAgent` / `stopAgent` (USO-09): a hosted session goes to its host (`pauseAgent`, `resumeAgent`,
// `stopAgent` of the session host API: the tool gate of the session holds or denies the agent at its next tool call),
// whatever the hooks; an external one goes to the control channel, as before.
//
// Trail (RF-21/SR-040): the control API records every command it receives; these handlers record what never reaches it
// (control unavailable, a refused precondition, a cancelled dialog) and the whole hosted path (`note.delegated` marks
// the hand-off, so nothing is recorded twice). Messages are recorded by the SHA-256 of the text, never the text.
import { createHash } from 'node:crypto';

import { audited, type AuditNote } from './audit-trail.ts';
import type { IpcContext } from './context.ts';
import { fail, ok } from './errors.ts';
import {
  cancelled,
  fromControl,
  hostUnavailable,
  type HandlerInput,
  type Handlers,
} from './handler-types.ts';
import { c7StopAgent, c8StopSession } from './texts.ts';

type ControlHandlers = Pick<
  Handlers,
  'sendMessage' | 'pauseAgent' | 'resumeAgent' | 'stopAgent' | 'stopSession' | 'resumeSession'
>;
type Out<K extends keyof ControlHandlers> = ReturnType<ControlHandlers[K]>;

const ENDED = new Set(['stopped', 'ended']);

/** The same hash the control host keeps for an enqueued message (UTF-8 of the text). */
export function messageSha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Trail outcome of a hosted message status (`sent` = handed to the SDK input, not read yet: still `queued`). */
const MESSAGE_OUTCOME = {
  queued: 'queued',
  sent: 'queued',
  delivered: 'delivered',
  unconfirmed: 'unconfirmed',
  failed: 'failed',
  cancelled: 'cancelled',
} as const;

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

  async function sendMessage(
    input: HandlerInput<'sendMessage'>,
    note: AuditNote,
  ): Out<'sendMessage'> {
    note.contentSha256 = messageSha256(input.text);
    const hosted = ctx.hostedSession(input.sessionId);
    if (hosted !== undefined && input.agentId === null) {
      note.payload.hosted = true;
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
      note.payload.message_id = r.data.messageId;
      note.payload.status = r.data.status;
      note.okOutcome = MESSAGE_OUTCOME[r.data.status];
      return ok({ messageId: r.data.messageId, status: r.data.status });
    }
    const control = deps.control();
    if (control === undefined) return hostUnavailable();
    const check = await checkExternalTarget(input.sessionId, input.agentId);
    if (check !== 'ok') return fail(check);
    note.delegated = true;
    const r = await control.enqueueMessage({
      sessionId: input.sessionId,
      agentId: input.agentId,
      text: input.text,
    });
    return fromControl(r, (v) => ({ messageId: v.messageId, status: v.status }));
  }

  async function pauseAgent(input: HandlerInput<'pauseAgent'>, note: AuditNote): Out<'pauseAgent'> {
    const hosted = ctx.hostedSession(input.sessionId);
    if (hosted !== undefined) {
      note.payload.hosted = true;
      const host = deps.sessionHost();
      if (host === undefined) return hostUnavailable();
      if (hosted.state !== 'running') return fail('SESSION_NOT_ACTIVE');
      const r = await host.api.pauseAgent({
        hostedSessionId: hosted.hostedSessionId,
        agentId: input.agentId,
      });
      if (!r.ok) return r;
      ctx.pusher.push('onControlState', {
        sessionId: input.sessionId,
        agentId: input.agentId,
        state: 'paused',
        pausedUntil: r.data.expiresAt,
      });
      return ok({ status: 'paused', maxPauseMs: r.data.maxPauseMs, expiresAt: r.data.expiresAt });
    }
    const control = deps.control();
    if (control === undefined) return hostUnavailable();
    note.delegated = true;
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
  }

  async function resumeAgent(
    input: HandlerInput<'resumeAgent'>,
    note: AuditNote,
  ): Out<'resumeAgent'> {
    const hosted = ctx.hostedSession(input.sessionId);
    if (hosted !== undefined) {
      note.payload.hosted = true;
      const host = deps.sessionHost();
      if (host === undefined) return hostUnavailable();
      if (hosted.state !== 'running') return fail('SESSION_NOT_ACTIVE');
      const r = await host.api.resumeAgent({
        hostedSessionId: hosted.hostedSessionId,
        agentId: input.agentId,
      });
      if (!r.ok) return r;
      ctx.pusher.push('onControlState', {
        sessionId: input.sessionId,
        agentId: input.agentId,
        state: 'running',
        pausedUntil: null,
      });
      return ok({ status: 'running' });
    }
    const control = deps.control();
    if (control === undefined) return hostUnavailable();
    note.delegated = true;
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
  }

  async function stopAgent(input: HandlerInput<'stopAgent'>, note: AuditNote): Out<'stopAgent'> {
    const hosted = ctx.hostedSession(input.sessionId);
    const host = hosted === undefined ? undefined : deps.sessionHost();
    const control = hosted === undefined ? deps.control() : undefined;
    if (hosted !== undefined) {
      note.payload.hosted = true;
      if (host === undefined) return hostUnavailable();
      if (hosted.state !== 'running') return fail('SESSION_NOT_ACTIVE');
    } else if (control === undefined) {
      return hostUnavailable();
    }
    const text = c7StopAgent({
      agent: await ctx.agentLabel(input.sessionId, input.agentId),
      hosted: hosted !== undefined,
      project: await ctx.projectLabel(input.sessionId),
      session: await ctx.sessionLabel(input.sessionId),
    });
    const answer = await ctx.confirm(text);
    if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
    note.confirmation = 'native_dialog';
    if (answer === 'cancelled') return ok(cancelled);
    if (hosted !== undefined && host !== undefined) {
      const r = await host.api.stopAgent({
        hostedSessionId: hosted.hostedSessionId,
        agentId: input.agentId,
      });
      if (!r.ok) return r;
      note.payload.denied = r.data.denied;
      ctx.pusher.push('onControlState', {
        sessionId: input.sessionId,
        agentId: input.agentId,
        state: 'stopped',
        pausedUntil: null,
      });
      return ok({ outcome: 'stopped' });
    }
    if (control === undefined) return hostUnavailable();
    note.delegated = true;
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
  }

  async function stopSession(
    input: HandlerInput<'stopSession'>,
    note: AuditNote,
  ): Out<'stopSession'> {
    const hosted = ctx.hostedSession(input.sessionId);
    if (hosted !== undefined) {
      note.payload.hosted = true;
      const host = deps.sessionHost();
      if (host === undefined) return hostUnavailable();
      if (hosted.state === 'ended') return fail('SESSION_NOT_ACTIVE');
      const info = await queries.getSession({ sessionId: input.sessionId });
      const answer = await ctx.confirm(
        c8StopSession({
          hosted: true,
          project: await ctx.projectLabel(input.sessionId),
          ...(info.ok ? { startedAt: info.data.startedAt, title: info.data.title } : {}),
        }),
      );
      if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
      note.confirmation = 'native_dialog';
      if (answer === 'cancelled') return ok(cancelled);
      // Stamped when the stop is requested: before the `session_end` it causes (P-7: the session ends `ended`).
      note.at = ctx.now();
      const r = await host.api.stop({ hostedSessionId: hosted.hostedSessionId });
      return r.ok ? ok({ outcome: 'stopped' }) : r;
    }

    const control = deps.control();
    if (control === undefined) return hostUnavailable();
    const session = await queries.getSession({ sessionId: input.sessionId });
    if (!session.ok) return session;
    if (ENDED.has(session.data.status)) return fail('SESSION_NOT_ACTIVE');
    const answer = await ctx.confirm(
      c8StopSession({
        hosted: false,
        project: await ctx.projectLabel(input.sessionId),
        startedAt: session.data.startedAt,
        title: session.data.title,
      }),
    );
    if (answer === 'busy') return fail('OPERATION_IN_PROGRESS');
    note.confirmation = 'native_dialog';
    if (answer === 'cancelled') return ok(cancelled);

    // ONE command for the whole session (L-20): the control server denies every call of it, from any agent_id, also
    // agents it never saw. One token of the control rate limit, however many agents the session has.
    note.delegated = true;
    const r = await control.stopSession({
      sessionId: input.sessionId,
      confirmation: 'native_dialog',
    });
    if (!r.ok) return { ok: false, error: r.error.problem };
    ctx.pusher.push('onControlState', {
      sessionId: input.sessionId,
      agentId: null,
      state: 'stopped',
      pausedUntil: null,
    });
    // The list only feeds the renderer's live state: the stop itself already covers every agent of the session.
    let agents: Awaited<ReturnType<typeof queries.listAgents>> | undefined;
    try {
      agents = await queries.listAgents({ sessionId: input.sessionId });
    } catch {
      agents = undefined;
    }
    if (agents?.ok !== true) ctx.count('stop_session_agents_unlisted');
    for (const agent of agents?.ok === true ? agents.data : []) {
      if (agent.agentId === null) continue;
      ctx.pusher.push('onControlState', {
        sessionId: input.sessionId,
        agentId: agent.agentId,
        state: 'stopped',
        pausedUntil: null,
      });
    }
    return ok({ outcome: 'stopped' });
  }

  /** R29: "Retomar" of an external session stopped as a whole. A hosted session has no such stop (its stop ends it). */
  async function resumeSession(
    input: HandlerInput<'resumeSession'>,
    note: AuditNote,
  ): Out<'resumeSession'> {
    if (ctx.hostedSession(input.sessionId) !== undefined) return ok({ outcome: 'not_stopped' });
    const control = deps.control();
    if (control === undefined) return hostUnavailable();
    note.delegated = true;
    const r = await control.resumeSession({ sessionId: input.sessionId, source: 'user' });
    if (!r.ok) return { ok: false, error: r.error.problem };
    if (r.value.outcome === 'resumed') {
      ctx.pusher.push('onControlState', {
        sessionId: input.sessionId,
        agentId: null,
        state: 'running',
        pausedUntil: null,
      });
    }
    return ok({ outcome: r.value.outcome });
  }

  return {
    sendMessage: (input) =>
      audited(
        ctx.audit,
        { action: 'message', sessionId: input.sessionId, agentId: input.agentId },
        (note) => sendMessage(input, note),
      ),
    pauseAgent: (input) =>
      audited(
        ctx.audit,
        { action: 'pause', sessionId: input.sessionId, agentId: input.agentId },
        (note) => pauseAgent(input, note),
      ),
    resumeAgent: (input) =>
      audited(
        ctx.audit,
        { action: 'resume', sessionId: input.sessionId, agentId: input.agentId },
        (note) => resumeAgent(input, note),
      ),
    stopAgent: (input) =>
      audited(
        ctx.audit,
        { action: 'stop_agent', sessionId: input.sessionId, agentId: input.agentId },
        (note) => stopAgent(input, note),
      ),
    stopSession: (input) =>
      audited(
        ctx.audit,
        { action: 'stop_session', sessionId: input.sessionId, agentId: null },
        (note) => stopSession(input, note),
      ),
    resumeSession: (input) =>
      audited(ctx.audit, { action: 'resume', sessionId: input.sessionId, agentId: null }, (note) =>
        resumeSession(input, note),
      ),
  };
}
