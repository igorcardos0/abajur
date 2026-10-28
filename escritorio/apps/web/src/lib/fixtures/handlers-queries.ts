// Read methods of the fixture adapter: projects, sessions, timeline, replay snapshots, metrics, board, report, connection,
// message status and pending interactions.
import { DEFAULT_PAGE_LIMIT, MAX_STRING_LENGTH, type NormalizedEvent } from '@escritorio/contracts';

import { connectionState } from './connection';
import { agentScope, projectScope, sessionScope } from './metrics';
import { fail, ok } from './problems';
import { decodeCursor, isProblem, paginate } from './paging';
import type { HandlerGroup, Runtime } from './runtime';
import { snapshotsOf } from './snapshots';
import type { SessionRecord } from './world';

type QueryMethods =
  | 'listProjects'
  | 'listSessions'
  | 'getSessionTimeline'
  | 'getReplaySnapshots'
  | 'getMetrics'
  | 'getSessionBoard'
  | 'getAgentReport'
  | 'getConnectionState'
  | 'getMessageStatus'
  | 'listPendingInteractions';

const BOARD_PATH = /(?:^|[\\/])docs[\\/]techlead[\\/]status\.md$/;
/** Same rule as the main (apps/desktop/src/main/transcripts/documents.ts `parseWave`): among the first 10 non-empty lines. */
const WAVE_LINE = /^(?:[#>*_\-\s]|\*\*)*Onda\s+(\d{1,3})\s+de\s+(\d{1,3})\b/;
const WAVE_SCAN_LINES = 10;

/** v1.2 (L-02): the wave of a strict "Onda N de M" header of the board; `null` without one. */
export function parseWave(markdown: string): { current: number; total: number } | null {
  let seen = 0;
  for (const raw of markdown.split(/\r?\n/)) {
    if (raw.trim() === '') continue;
    seen += 1;
    if (seen > WAVE_SCAN_LINES) break;
    const match = WAVE_LINE.exec(raw);
    if (match === null) continue;
    const current = Number(match[1]);
    const total = Number(match[2]);
    if (current >= 1 && total >= 1 && current <= total) return { current, total };
    return null;
  }
  return null;
}

function stringField(payload: NormalizedEvent['payload'], ...path: string[]): string | null {
  let current: unknown = payload;
  for (const key of path) {
    if (typeof current !== 'object' || current === null || Array.isArray(current)) return null;
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === 'string' ? current : null;
}

function document(markdown: string, ts: string, relativePath: string | null) {
  const truncated = markdown.length > MAX_STRING_LENGTH;
  return {
    outcome: 'available' as const,
    relativePath,
    markdown: truncated ? markdown.slice(0, MAX_STRING_LENGTH) : markdown,
    truncated,
    updatedAt: ts,
  };
}

function matchesAgent(event: NormalizedEvent, agentId: string | null): boolean {
  return agentId === null ? event.agent_id === undefined : event.agent_id === agentId;
}

export function createQueryHandlers(rt: Runtime): HandlerGroup<QueryMethods> {
  const { world } = rt;

  /** Loads the events of a session and moves the live clock; `undefined` = no such session. */
  async function open(sessionId: string): Promise<SessionRecord | undefined> {
    const session = world.sessions.get(sessionId);
    if (session === undefined) return undefined;
    await world.ensureLoaded(session);
    world.reveal(session);
    return session;
  }

  return {
    listProjects(input) {
      const items = [...world.projects.values()]
        .map(world.projectSummary)
        .sort(
          (a, b) =>
            (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '') ||
            a.name.localeCompare(b.name),
        );
      const page = paginate(items, input);
      return Promise.resolve(isProblem(page) ? { ok: false, error: page } : ok(page));
    },

    listSessions(input) {
      const items = [...world.sessions.values()]
        .filter((s) => input.projectId === undefined || s.projectId === input.projectId)
        .filter((s) => input.status === undefined || s.status === input.status)
        .map(world.summary)
        .sort(
          (a, b) =>
            b.lastEventAt.localeCompare(a.lastEventAt) || a.sessionId.localeCompare(b.sessionId),
        );
      const page = paginate(items, input);
      return Promise.resolve(isProblem(page) ? { ok: false, error: page } : ok(page));
    },

    async getSessionTimeline(input) {
      const session = await open(input.sessionId);
      if (session === undefined) return fail('SESSION_NOT_FOUND');
      const kinds = input.kinds === undefined ? null : new Set<string>(input.kinds);
      const from = input.from === undefined ? null : Date.parse(input.from);
      const to = input.to === undefined ? null : Date.parse(input.to);
      const filtered =
        kinds === null && from === null && to === null && input.agentId === undefined
          ? session.timeline
          : session.timeline.filter(
              (event) =>
                (kinds === null || kinds.has(event.kind)) &&
                (input.agentId === undefined || matchesAgent(event, input.agentId)) &&
                (from === null || Date.parse(event.ts) >= from) &&
                (to === null || Date.parse(event.ts) <= to),
            );
      const page = paginate(filtered, input);
      return isProblem(page) ? { ok: false, error: page } : ok(page);
    },

    async getReplaySnapshots(input) {
      const session = await open(input.sessionId);
      if (session === undefined) return fail('SESSION_NOT_FOUND');
      const from = input.from === undefined ? null : Date.parse(input.from);
      const to = input.to === undefined ? null : Date.parse(input.to);
      // Reduce only as far as this page needs (plus one snapshot, to know whether there is a next page).
      const needed =
        ((decodeCursor(input.cursor) ?? 0) + (input.limit ?? DEFAULT_PAGE_LIMIT) + 1) *
        rt.options.snapshotEvery;
      const all = snapshotsOf(session, rt.options.snapshotEvery, needed);
      const items = all.filter(
        (s) =>
          (from === null || Date.parse(s.ts) >= from) && (to === null || Date.parse(s.ts) <= to),
      );
      const page = paginate(items, input);
      return isProblem(page) ? { ok: false, error: page } : ok(page);
    },

    async getMetrics(input) {
      try {
        if (input.scope === 'project') {
          const project = world.projects.get(input.projectId);
          if (project === undefined) return fail('NOT_FOUND');
          const own = world.sessionsOfProject(project.id);
          await Promise.all(own.map(world.ensureLoaded));
          for (const s of own) world.reveal(s);
          return ok(projectScope(project.id, own));
        }
        const session = await open(input.sessionId);
        if (session === undefined) return fail('NOT_FOUND');
        if (input.scope === 'session') return ok(sessionScope(session));
        const metrics = agentScope(session, input.agentId);
        return metrics === undefined ? fail('NOT_FOUND') : ok(metrics);
      } catch (error) {
        console.error('fixture adapter: metrics failed', error);
        return fail('INTERNAL_ERROR', 'Não deu para calcular as métricas.');
      }
    },

    async getSessionBoard(input) {
      const session = await open(input.sessionId);
      if (session === undefined) return fail('SESSION_NOT_FOUND');
      // Only a `Write` carries the whole file; an `Edit` has just the changed text.
      const written = session.timeline.findLast(
        (e) =>
          e.kind === 'tool_end' &&
          e.tool === 'Write' &&
          BOARD_PATH.test(e.target ?? '') &&
          stringField(e.payload, 'tool_input', 'content') !== null,
      );
      const content =
        written === undefined ? null : stringField(written.payload, 'tool_input', 'content');
      if (written === undefined || content === null) {
        const reason = session.kind === 'fixture' ? 'no_file' : 'session_dir_unknown';
        return ok({ outcome: 'unavailable', reason } as const);
      }
      return ok({
        ...document(content, written.ts, 'docs/techlead/status.md'),
        wave: parseWave(content),
      });
    },

    async getAgentReport(input) {
      const session = await open(input.sessionId);
      if (session === undefined) return fail('SESSION_NOT_FOUND');
      if (input.agentId !== null && !session.agentTypes.has(input.agentId))
        return fail('AGENT_NOT_FOUND');
      const end = session.timeline.findLast(
        (e) =>
          matchesAgent(e, input.agentId) &&
          (input.agentId === null ? e.kind === 'stop' : e.kind === 'agent_end') &&
          (stringField(e.payload, 'last_assistant_message') ?? '') !== '',
      );
      const message = end === undefined ? null : stringField(end.payload, 'last_assistant_message');
      if (end === undefined || message === null)
        return ok({ outcome: 'unavailable', reason: 'no_file' } as const);
      return ok({ ...document(message, end.ts, null), source: 'last_assistant_message' as const });
    },

    getConnectionState() {
      return Promise.resolve(ok(connectionState(rt)));
    },

    getMessageStatus(input) {
      const message = rt.store.messages.get(input.messageId);
      return Promise.resolve(message === undefined ? fail('NOT_FOUND') : ok(message));
    },

    listPendingInteractions(input) {
      return Promise.resolve(ok({ items: rt.registry.list(input.sessionId) }));
    },
  };
}
