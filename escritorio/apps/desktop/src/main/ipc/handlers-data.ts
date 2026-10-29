// Read handlers: projects, sessions, timeline, replay, metrics, board/report, connection, message status, pending
// interactions and control state. They read `deps.ingest.queries`, `deps.documents`, the control snapshot and the
// main's own registries; the dispatcher validates every output with the contract.
import { MAX_PAGE_LIMIT } from '@escritorio/contracts';

import type { IpcContext } from './context.ts';
import { fail, ok } from './errors.ts';
import { compact, hostUnavailable, type Handlers } from './handler-types.ts';
import { toMetricsV0, toMetricsV1, toSessionSummary, toTargetState } from './mappers.ts';

type DataHandlers = Pick<
  Handlers,
  | 'listProjects'
  | 'listSessions'
  | 'getSession'
  | 'getSessionTimeline'
  | 'getReplaySnapshots'
  | 'getMetrics'
  | 'getMetricsV1'
  | 'getSessionBoard'
  | 'getAgentReport'
  | 'getMessageStatus'
  | 'getControlState'
  | 'listPendingInteractions'
  | 'getConnectionState'
>;

export function createDataHandlers(ctx: IpcContext): DataHandlers {
  const { queries } = ctx.deps.ingest;
  const documents = ctx.deps.documents;

  return {
    listProjects: (input) => queries.listProjects(compact(input)),

    async listSessions(input) {
      const r = await queries.listSessions(compact(input));
      if (!r.ok) return r;
      return ok({ items: r.data.items.map(toSessionSummary), nextCursor: r.data.nextCursor });
    },

    async getSession(input) {
      const r = await queries.getSession({ sessionId: input.sessionId });
      return r.ok ? ok(toSessionSummary(r.data)) : r;
    },

    getSessionTimeline: (input) => queries.getSessionTimeline(compact(input)),

    getReplaySnapshots: (input) => queries.getReplaySnapshots(compact(input)),

    async getMetrics(input) {
      const r = await queries.getMetrics(input);
      return r.ok ? ok(toMetricsV0(toMetricsV1(r.data))) : r;
    },

    async getMetricsV1(input) {
      const r = await queries.getMetrics(input);
      return r.ok ? ok(toMetricsV1(r.data)) : r;
    },

    async getSessionBoard(input) {
      const r = await documents.getSessionBoard({ sessionId: input.sessionId });
      if (!r.ok) return r;
      const d = r.data;
      if (d.outcome === 'unavailable') return ok({ outcome: 'unavailable', reason: d.reason });
      return ok({
        outcome: 'available',
        relativePath: d.relativePath,
        markdown: d.markdown,
        truncated: d.truncated,
        updatedAt: d.updatedAt,
        wave: d.wave === null ? null : { current: d.wave.current, total: d.wave.total },
      });
    },

    async getAgentReport(input) {
      const r = await documents.getAgentReport({
        sessionId: input.sessionId,
        agentId: input.agentId,
      });
      if (!r.ok) return r;
      const d = r.data;
      if (d.outcome === 'unavailable') return ok({ outcome: 'unavailable', reason: d.reason });
      return ok({
        outcome: 'available',
        source: d.source,
        relativePath: d.relativePath,
        markdown: d.markdown,
        truncated: d.truncated,
        updatedAt: d.updatedAt,
      });
    },

    getMessageStatus(input) {
      const known = ctx.findStatus(input.messageId);
      if (known !== undefined) return Promise.resolve(ok(known));
      const view = ctx.deps
        .control()
        ?.getState()
        .messages.find((m) => m.id === input.messageId);
      if (view === undefined) return Promise.resolve(fail('NOT_FOUND', 'Mensagem não encontrada.'));
      return Promise.resolve(
        ok({
          messageId: view.id,
          status: view.status,
          ...(view.failure === null ? {} : { reason: view.failure }),
          updatedAt: view.deliveredAt ?? view.createdAt,
        }),
      );
    },

    getControlState(input) {
      const control = ctx.deps.control();
      if (control === undefined) return Promise.resolve(hostUnavailable());
      const state = control.getState();
      const nowMs = ctx.now();
      // A session stop (L-20, O2-BE-03d) denies every target of the session, so every listed target shows it.
      const sessionStop = state.stoppedSessions.find((s) => s.sessionId === input.sessionId);
      const sessionStopped = sessionStop !== undefined;
      const targets = state.targets
        .filter((t) => t.target.sessionId === input.sessionId)
        .map((t) => toTargetState(t, nowMs))
        .map((t) => (sessionStopped ? { ...t, state: 'stopped' as const, pausedUntil: null } : t));
      return Promise.resolve(
        ok({
          maxPauseMs: state.maxPauseMs,
          targets,
          // R29: when the whole session was stopped, for the "Parada pelo Abajur às HH:MM · Retomar" of the UI.
          sessionStoppedAt: sessionStop?.stoppedAt ?? null,
        }),
      );
    },

    listPendingInteractions(input) {
      return Promise.resolve(ok({ items: ctx.interactions.list(input.sessionId, MAX_PAGE_LIMIT) }));
    },

    getConnectionState() {
      return Promise.resolve(ok(ctx.connectionState()));
    },
  };
}
