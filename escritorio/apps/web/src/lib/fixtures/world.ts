// The demo world of the fixture adapter: projects and sessions built from the fixture manifest (lists never parse JSONL),
// the events of a session parsed on demand, the live session that reveals its events with the (accelerated) clock, and the
// events the adapter itself appends (user actions, the hosted-session script).
import {
  MAX_ACTIVE_AGENT_TYPES,
  type HostedPermissionMode,
  type IpcOutput,
  type NormalizedEvent,
} from '@escritorio/contracts';

export type SessionStatus = IpcOutput<'listSessions'>['items'][number]['status'];

import type { Bus } from './bus';
import type { FixtureClock } from './clock';
import { parseJsonl } from './jsonl';
import type { FixtureEntry, FixtureManifest, FixtureSource } from './source';
import { FIXTURE_PROJECT_NAMES, type FixtureApiOptions, type FixtureScenario } from './types';

export interface ProjectRecord {
  readonly id: string;
  readonly name: string;
  /** Display path of the project folder. */
  readonly dir: string;
  readonly hosted: boolean;
}

interface Playback {
  readonly wallStart: number;
  readonly simStart: number;
  readonly speed: number;
  /** Set when the session was stopped: the sim clock freezes here. */
  frozenAt: number | null;
}

export interface HostedInfo {
  readonly access: 'claude-login' | 'api-key';
  permissionMode: HostedPermissionMode;
  readonly loadProjectSettings: boolean;
}

export interface SessionRecord {
  readonly id: string;
  readonly projectId: string;
  readonly origin: 'external' | 'hosted';
  readonly kind: 'fixture' | 'hosted' | 'empty';
  readonly entry: FixtureEntry | null;
  readonly live: boolean;
  /** Presented as "needs you" no matter what the events say (the `waitingFixture`). */
  readonly waiting: boolean;
  readonly hosted: HostedInfo | null;
  title: string | null;
  startedAt: string;
  status: SessionStatus;
  /** Events visible now: what `getSessionTimeline` pages through. */
  timeline: NormalizedEvent[];
  /** Every parsed event of the fixture (the live session reveals them progressively). */
  all: NormalizedEvent[] | null;
  allMs: Float64Array | null;
  revealed: number;
  playback: Playback | null;
  loading: Promise<void> | null;
  /** agent_id -> agent_type of the events seen. */
  readonly agentTypes: Map<string, string>;
  /** agent_id -> agent_type of the agents that have an `agent_start`, in start order (L-01). */
  readonly startedAgents: Map<string, string>;
  readonly endedAgents: Set<string>;
  /** Open asks, by tool_use_id (questions) or by agent key (permission requests), for `needsAttention`. */
  readonly openAsks: Set<string>;
  lastAppendMs: number;
}

export interface WorldDeps {
  readonly options: FixtureApiOptions;
  readonly scenario: FixtureScenario;
  readonly source: FixtureSource;
  readonly clock: FixtureClock;
  readonly bus: Bus;
  /** Called with the events of a session as they become visible (notifications). */
  readonly onVisible: (session: SessionRecord, events: readonly NormalizedEvent[]) => void;
  /** Pending hosted interactions of a session (for `needsAttention`). */
  readonly pendingCount: (sessionId: string) => number;
  readonly newId: () => string;
  readonly projectIdFor: (name: string) => string;
  readonly liveSpeed: number | 'instant';
}

const TICK_MS = 250;
const EMIT_BATCH = 1000;

function upperBound(values: Float64Array, target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((values[mid] ?? 0) <= target) low = mid + 1;
    else high = mid;
  }
  return low;
}

function lastSegment(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function titleCase(slug: string): string {
  return slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function agentKeyOf(event: NormalizedEvent): string {
  return event.agent_id ?? 'main';
}

export type World = ReturnType<typeof createWorld>;

export function createWorld(deps: WorldDeps) {
  const { clock, bus, source } = deps;
  const projects = new Map<string, ProjectRecord>();
  const sessions = new Map<string, SessionRecord>();
  let timer: unknown = null;
  let disposed = false;
  let initialized: Promise<void> | null = null;

  function observe(session: SessionRecord, event: NormalizedEvent): void {
    if (event.agent_id !== undefined && event.agent_type !== undefined && event.agent_type !== '') {
      session.agentTypes.set(event.agent_id, event.agent_type);
    }
    const key = agentKeyOf(event);
    switch (event.kind) {
      case 'agent_start':
        if (event.agent_id !== undefined && !session.startedAgents.has(event.agent_id))
          session.startedAgents.set(event.agent_id, event.agent_type ?? '');
        break;
      case 'question':
        session.openAsks.add(event.tool_use_id ?? `q:${key}`);
        break;
      case 'permission_request':
        session.openAsks.add(`p:${key}`);
        break;
      case 'tool_end':
      case 'tool_error':
        session.openAsks.delete(event.tool_use_id ?? `q:${key}`);
        session.openAsks.delete(`p:${key}`);
        break;
      case 'agent_end':
        if (event.agent_id !== undefined) session.endedAgents.add(event.agent_id);
        session.openAsks.delete(`p:${key}`);
        break;
      default:
        break;
    }
  }

  function newRecord(
    base: Pick<
      SessionRecord,
      'id' | 'projectId' | 'origin' | 'kind' | 'title' | 'startedAt' | 'status'
    > &
      Partial<Pick<SessionRecord, 'entry' | 'live' | 'waiting' | 'hosted'>>,
  ): SessionRecord {
    return {
      entry: null,
      live: false,
      waiting: false,
      hosted: null,
      timeline: [],
      all: null,
      allMs: null,
      revealed: 0,
      playback: null,
      loading: null,
      agentTypes: new Map(),
      startedAgents: new Map(),
      endedAgents: new Set(),
      openAsks: new Set(),
      lastAppendMs: 0,
      ...base,
    };
  }

  function buildFromManifest(manifest: FixtureManifest): void {
    if (deps.scenario.list === 'empty') return;
    const liveName =
      deps.options.liveFixture === undefined ? 'produto-medio' : deps.options.liveFixture;
    const waitingName =
      deps.options.waitingFixture === undefined
        ? 'com-erro-e-correcao'
        : deps.options.waitingFixture;
    for (const entry of manifest.fixtures) {
      const dir = entry.projectDir ?? `C:\\projetos\\${entry.name}`;
      const project: ProjectRecord = {
        id: deps.projectIdFor(entry.name),
        name: FIXTURE_PROJECT_NAMES[entry.name] ?? titleCase(lastSegment(dir)),
        dir,
        hosted: false,
      };
      projects.set(project.id, project);
      const live = entry.name === liveName;
      const waiting = entry.name === waitingName;
      sessions.set(
        entry.sessionId,
        newRecord({
          id: entry.sessionId,
          projectId: project.id,
          origin: 'external',
          kind: 'fixture',
          title: project.name,
          startedAt: entry.firstTs,
          status: live ? 'active' : waiting ? 'waiting_user' : 'ended',
          entry,
          live,
          waiting,
        }),
      );
    }
    if (deps.scenario.emptySession === true) {
      const project: ProjectRecord = {
        id: deps.projectIdFor('sessao-vazia'),
        name: 'Sessão vazia',
        dir: 'C:\\projetos\\sessao-vazia',
        hosted: false,
      };
      projects.set(project.id, project);
      const startedAt = new Date(clock.now()).toISOString();
      sessions.set(
        'empty-0000-session',
        newRecord({
          id: 'empty-0000-session',
          projectId: project.id,
          origin: 'external',
          kind: 'empty',
          title: null,
          startedAt,
          status: 'idle',
        }),
      );
    }
  }

  // ------------------------------------------------------------------------------------------ loading

  async function parseAll(entry: FixtureEntry): Promise<NormalizedEvent[]> {
    const events: NormalizedEvent[] = [];
    for await (const batch of parseJsonl(source.open(entry.file))) {
      for (const event of batch) events.push(event);
    }
    return events;
  }

  function startPlayback(
    session: SessionRecord,
    all: NormalizedEvent[],
    allMs: Float64Array,
  ): void {
    const speed = deps.liveSpeed;
    const last = allMs[allMs.length - 1] ?? 0;
    if (speed === 'instant' || all.length === 0) {
      session.revealed = all.length;
      session.timeline = all.slice();
      session.status = 'ended';
      for (const event of all) observe(session, event);
      return;
    }
    const startEvents = Math.min(deps.options.liveStartEvents ?? 150, all.length - 1);
    const simStart = startEvents > 0 ? (allMs[startEvents - 1] ?? last) : (allMs[0] ?? 0);
    session.playback = { wallStart: clock.now(), simStart, speed, frozenAt: null };
    session.revealed = startEvents;
    session.timeline = all.slice(0, startEvents);
    for (const event of session.timeline) observe(session, event);
  }

  function ensureLoaded(session: SessionRecord): Promise<void> {
    if (session.entry === null) return Promise.resolve();
    const entry = session.entry;
    session.loading ??= parseAll(entry).then((all) => {
      const allMs = Float64Array.from(all, (e) => Date.parse(e.ts));
      session.all = all;
      session.allMs = allMs;
      if (session.live) {
        startPlayback(session, all, allMs);
      } else {
        session.revealed = all.length;
        session.timeline = all.slice();
        for (const event of all) observe(session, event);
      }
      session.lastAppendMs = allMs[session.revealed - 1] ?? Date.parse(entry.firstTs);
    });
    return session.loading;
  }

  // ------------------------------------------------------------------------------------------ live playback

  /** Position of the live session on the event clock (epoch ms of the event time). */
  function simNow(session: SessionRecord): number {
    const p = session.playback;
    if (p === null) {
      const lastMs = session.allMs?.[session.allMs.length - 1];
      return session.lastAppendMs > 0
        ? session.lastAppendMs
        : (lastMs ?? Date.parse(session.startedAt));
    }
    if (p.frozenAt !== null) return p.frozenAt;
    const lastMs = session.allMs?.[session.allMs.length - 1] ?? p.simStart;
    return Math.min(lastMs, p.simStart + (clock.now() - p.wallStart) * p.speed);
  }

  function emitEvents(events: readonly NormalizedEvent[]): void {
    for (let i = 0; i < events.length; i += EMIT_BATCH) {
      bus.emit('onEvents', { events: events.slice(i, i + EMIT_BATCH) });
    }
  }

  /** Reveals the events of the live session up to the clock. Returns what became visible. */
  function reveal(session: SessionRecord): NormalizedEvent[] {
    const { all, allMs, playback } = session;
    if (all === null || allMs === null || playback === null || session.revealed >= all.length)
      return [];
    if (session.status === 'stopped') return [];
    const target = upperBound(allMs, simNow(session));
    if (target <= session.revealed) return [];
    const fresh = all.slice(session.revealed, target);
    session.revealed = target;
    for (const event of fresh) {
      session.timeline.push(event);
      observe(session, event);
    }
    session.lastAppendMs = Math.max(session.lastAppendMs, allMs[target - 1] ?? 0);
    if (session.revealed >= all.length && session.status === 'active') session.status = 'ended';
    deps.onVisible(session, fresh);
    emitEvents(fresh);
    bus.emit('onSessionsChanged', { sessionIds: [session.id] });
    return fresh;
  }

  function liveSessions(): SessionRecord[] {
    return [...sessions.values()].filter(
      (s) =>
        s.playback !== null && s.all !== null && s.revealed < s.all.length && s.status === 'active',
    );
  }

  function listeners(): number {
    return bus.count('onEvents') + bus.count('onSessionsChanged') + bus.count('onNotification');
  }

  function schedule(): void {
    if (disposed || timer !== null) return;
    if (listeners() === 0 || liveSessions().length === 0) return;
    timer = clock.setTimeout(() => {
      timer = null;
      for (const session of liveSessions()) reveal(session);
      schedule();
    }, TICK_MS);
  }
  bus.onCountChange(schedule);

  // ------------------------------------------------------------------------------------------ queries

  function profileAt(entry: FixtureEntry, offsetMs: number): number {
    let active = 0;
    for (const [at, count] of entry.activity) {
      if (at > offsetMs) break;
      active = count;
    }
    return active;
  }

  function lastEventAt(session: SessionRecord): string {
    const last = session.timeline[session.timeline.length - 1];
    if (last !== undefined) return last.ts;
    if (session.entry !== null && session.timeline.length === 0 && !session.live)
      return session.entry.lastTs;
    return session.startedAt;
  }

  function activeAgents(session: SessionRecord): number {
    if (session.status === 'ended' || session.status === 'stopped') return 0;
    if (session.entry === null) return session.kind === 'hosted' ? 1 : 0;
    if (session.live)
      return profileAt(session.entry, simNow(session) - Date.parse(session.entry.firstTs));
    return session.waiting ? 1 : 0;
  }

  /** v1.2 (L-17): events stored for the session (the manifest count until the JSONL is read). */
  function eventCount(session: SessionRecord): number {
    if (session.entry !== null && session.all === null) return session.entry.events;
    return session.timeline.length;
  }

  /**
   * v1.2 (L-01): `agent_type` of the agents active now, without duplicates, at most 33, as the main computes it (an
   * `agent_start` without `agent_end`, only in a session that is neither stopped nor ended; the main thread and the internal
   * agents, whose type is empty, are not there). An unread fixture has none yet.
   */
  function activeAgentTypes(session: SessionRecord): string[] {
    if (session.status === 'ended' || session.status === 'stopped') return [];
    const types: string[] = [];
    for (const [agentId, type] of session.startedAgents) {
      if (types.length >= MAX_ACTIVE_AGENT_TYPES) break;
      if (type === '' || session.endedAgents.has(agentId) || types.includes(type)) continue;
      types.push(type);
    }
    return types;
  }

  function summary(session: SessionRecord) {
    return {
      sessionId: session.id,
      projectId: session.projectId,
      origin: session.origin,
      status: session.status,
      title: session.title,
      startedAt: session.startedAt,
      lastEventAt: lastEventAt(session),
      activeAgents: activeAgents(session),
      needsAttention:
        session.waiting || session.openAsks.size > 0 || deps.pendingCount(session.id) > 0,
      activeAgentTypes: activeAgentTypes(session),
      eventCount: eventCount(session),
    };
  }

  function sessionsOfProject(projectId: string): SessionRecord[] {
    return [...sessions.values()].filter((s) => s.projectId === projectId);
  }

  function projectSummary(project: ProjectRecord) {
    const own = sessionsOfProject(project.id);
    const last = own.map(lastEventAt).sort().at(-1) ?? null;
    return {
      projectId: project.id,
      name: project.name,
      dir: project.dir,
      lastActivityAt: last,
      sessionCount: own.length,
      activeSessionCount: own.filter(
        (s) => s.status === 'active' || s.status === 'waiting_user' || s.status === 'idle',
      ).length,
    };
  }

  /** Appends an event produced by the adapter itself (user action, hosted script) and tells the subscribers. */
  function append(session: SessionRecord, events: readonly NormalizedEvent[]): void {
    for (const event of events) {
      session.timeline.push(event);
      observe(session, event);
      session.lastAppendMs = Math.max(session.lastAppendMs, Date.parse(event.ts));
    }
    deps.onVisible(session, events);
    emitEvents(events);
    bus.emit('onSessionsChanged', { sessionIds: [session.id] });
  }

  /** `ts` for an event the adapter creates now: the live clock for hosted sessions, the event clock for fixtures. */
  function nowIso(session: SessionRecord): string {
    if (session.kind === 'hosted') return new Date(clock.now()).toISOString();
    if (session.playback !== null) return new Date(simNow(session)).toISOString();
    return new Date(
      Math.max(session.lastAppendMs + 1000, Date.parse(session.startedAt)),
    ).toISOString();
  }

  return {
    projects,
    sessions,
    init(): Promise<void> {
      initialized ??= source.manifest().then(async (manifest) => {
        buildFromManifest(manifest);
        const warm = [...sessions.values()].filter((s) => s.live);
        await Promise.all(warm.map(ensureLoaded));
      });
      return initialized;
    },
    ensureLoaded,
    reveal,
    simNow,
    summary,
    projectSummary,
    sessionsOfProject,
    nowIso,
    append,
    observe,
    newRecord,
    addProject(project: ProjectRecord): void {
      projects.set(project.id, project);
    },
    addSession(session: SessionRecord): void {
      sessions.set(session.id, session);
      bus.emit('onSessionsChanged', { sessionIds: [session.id] });
      schedule();
    },
    removeProject(projectId: string): void {
      const ids = sessionsOfProject(projectId).map((s) => s.id);
      for (const id of ids) sessions.delete(id);
      projects.delete(projectId);
      bus.emit('onSessionsChanged', { sessionIds: ids });
    },
    stopPlayback(session: SessionRecord): void {
      if (session.playback !== null && session.playback.frozenAt === null) {
        session.playback.frozenAt = simNow(session);
      }
    },
    dispose(): void {
      disposed = true;
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
    },
    schedule,
  };
}
