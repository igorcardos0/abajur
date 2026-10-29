// Mapping from the reducer view (`SessionView` of @escritorio/core) to the `SceneState` of the isometric engine
// (packages/office-engine/API.md §2.4). Pure. The reducer decides who is present, the activity, the status, the balloon and
// the deliveries; the engine decides where everybody sits and how they walk.
//
// R29 (office-engine API 1.2.0): the whole team is always at the desks. Every catalog entry owns a desk with the stable id
// `desk:<name>`, whatever execution sits there; who is not awake sleeps at the desk (`asleep`), and a catalog agent without
// an execution in the session is a synthetic sleeper. Visitors and second instances keep the core key and keep coming in and
// walking out through the door. `SceneIds` translates between the scene ids and the agent keys of the rest of the screen.
import { AGENT_CATALOG, type AgentEntry } from '@escritorio/contracts';
import {
  balloonFor,
  type AgentView as CoreAgentView,
  type BalloonOutput,
  type SessionView,
} from '@escritorio/core';
import type {
  SceneAgent,
  SceneBalloon,
  SceneCue,
  SceneState,
  SceneActivity,
} from '@escritorio/office-engine';

import type { AgentUiStatus, AgentView, SceneIds, SceneRoster, SceneRosterEntry } from './types';

export interface SceneExtras {
  /** Up to 3 plain-text lines for the wall board (RF-11). */
  readonly board?: readonly string[] | null;
  readonly cues?: readonly SceneCue[];
}

/** The scene of one instant plus the id translation and the roster of who is awake. */
export interface SceneBuild {
  readonly state: SceneState;
  readonly ids: SceneIds;
  readonly roster: SceneRoster;
}

const CATALOG: ReadonlyMap<string, AgentEntry> = new Map(
  AGENT_CATALOG.map((entry) => [entry.name, entry]),
);

/** Prefix of the stable id of a desk owner. */
export const DESK_PREFIX = 'desk:';

export function deskId(name: string): string {
  return `${DESK_PREFIX}${name}`;
}

/** The catalog entry behind a `desk:<name>` id, or null for any other id. */
export function deskEntry(sceneId: string): AgentEntry | null {
  if (!sceneId.startsWith(DESK_PREFIX)) return null;
  return CATALOG.get(sceneId.slice(DESK_PREFIX.length)) ?? null;
}

/** Statuses of an awake agent. `idle`, `delivered` and `stopped` sleep. */
const AWAKE_STATUSES: ReadonlySet<AgentUiStatus> = new Set<AgentUiStatus>([
  'working',
  'thinking',
  'needs-you',
  'paused',
  'error',
]);

/** Awake = an active status, or walking with the report to the caller (`carrying`: it still has something to do). */
export function isAwake(agent: Pick<CoreAgentView, 'status' | 'phase'>): boolean {
  return AWAKE_STATUSES.has(agent.status) || agent.phase === 'carrying';
}

/** Animations the engine drives by itself (movement) are not activities: the agent stays put while the engine walks. */
function activityOf(animation: BalloonOutput['animation']): SceneActivity {
  switch (animation) {
    case 'walk':
    case 'carry':
    case 'handover':
      return 'idle';
    default:
      return animation;
  }
}

function balloonOf(core: CoreAgentView, out: BalloonOutput): SceneBalloon | null {
  if (out.balloon === 'none') return null;
  if (out.balloon === 'status') {
    return {
      kind: 'status',
      status: core.status,
      key: `status:${out.rule}`,
      ...(out.text === null ? {} : { text: out.text }),
    };
  }
  if (out.text === null) return null;
  return { kind: out.balloon, text: out.text, key: `${out.balloon}:${out.rule}:${out.text}` };
}

/** Scene id of a parent (or of the receiver of a delivery): its scene id, else the desk of its catalog name, else null. */
function linkOf(
  toScene: ReadonlyMap<string, string>,
  key: string | null,
  name: string | null,
): string | null {
  if (key !== null) {
    const id = toScene.get(key);
    if (id !== undefined) return id;
  }
  if (name !== null && CATALOG.has(name)) return deskId(name);
  return null;
}

function sceneAgent(
  core: CoreAgentView,
  id: string,
  owner: boolean,
  toScene: ReadonlyMap<string, string>,
): SceneAgent {
  const out = balloonFor(core.balloon, 28);
  const identity = core.identity;
  const team = identity.kind === 'team';
  const asleep = !isAwake(core);
  const parentId = linkOf(toScene, core.parent.key, core.parent.name);
  const agent: SceneAgent = {
    id,
    name: identity.name ?? 'main',
    role: team ? identity.role : 'visitor',
    area: team ? identity.area : null,
    parentId,
    // A desk owner never walks out (the desk stays taken, asleep). The others walk out from `leaving`; the engine walks to the
    // door and emits `left`.
    presence: !owner && core.movement.kind === 'leaving' ? 'gone' : 'present',
    activity: asleep ? 'sleep' : activityOf(out.animation),
    status: core.status,
    balloon: asleep ? null : balloonOf(core, out),
    delivery:
      core.report !== null && core.lifecycle === 'ended' && core.parent.key !== null
        ? { id: core.report.eventId, toId: parentId ?? core.parent.key }
        : null,
    asleep,
  };
  return !owner && core.badge.instance > 1 ? { ...agent, instance: core.badge.instance } : agent;
}

function sleeper(entry: AgentEntry): SceneAgent {
  return {
    id: deskId(entry.name),
    name: entry.name,
    role: entry.role,
    area: entry.area,
    presence: 'present',
    activity: 'sleep',
    status: 'idle',
    balloon: null,
    asleep: true,
  };
}

/**
 * The scene at the instant `view` was derived for: the desk owners of the whole catalog (in catalog order, each followed by
 * the second instances of its name), then the visitors. Agents that already left are omitted (the engine treats them as
 * gone). `ids` translates scene ids ↔ agent keys; `roster` says who is awake.
 */
export function toScene(view: SessionView, extras: SceneExtras = {}): SceneBuild {
  const owners = new Map<string, CoreAgentView>();
  const instances = new Map<string, CoreAgentView[]>();
  const visitors: CoreAgentView[] = [];
  for (const core of view.agents) {
    if (!core.inScene) continue;
    const identity = core.identity;
    if (identity.kind !== 'team' || !CATALOG.has(identity.name)) {
      visitors.push(core);
    } else if (core.badge.instance === 1) {
      // The core keeps at most one first instance per name; if not, the last one in the view owns the desk.
      owners.set(identity.name, core);
    } else {
      const list = instances.get(identity.name) ?? [];
      list.push(core);
      instances.set(identity.name, list);
    }
  }

  const toSceneIds = new Map<string, string>();
  const toAgent = new Map<string, string>();
  const link = (key: string, id: string): void => {
    toSceneIds.set(key, id);
    toAgent.set(id, key);
  };
  for (const [name, core] of owners) link(core.key, deskId(name));
  for (const list of instances.values()) for (const core of list) link(core.key, core.key);
  for (const core of visitors) link(core.key, core.key);

  const agents: SceneAgent[] = [];
  const labels = new Map<string, string>();
  for (const entry of AGENT_CATALOG) {
    const owner = owners.get(entry.name);
    agents.push(
      owner === undefined
        ? sleeper(entry)
        : sceneAgent(owner, deskId(entry.name), true, toSceneIds),
    );
    labels.set(deskId(entry.name), entry.label);
    for (const core of instances.get(entry.name) ?? []) {
      agents.push(sceneAgent(core, core.key, false, toSceneIds));
      labels.set(core.key, entry.label);
    }
  }
  for (const core of visitors) {
    agents.push(sceneAgent(core, core.key, false, toSceneIds));
    labels.set(core.key, core.badge.label);
  }

  const awake: SceneRosterEntry[] = [];
  let asleepCount = 0;
  for (const agent of agents) {
    if (agent.presence !== 'present') continue;
    if (agent.asleep === true) asleepCount += 1;
    else awake.push({ key: agent.id, label: labels.get(agent.id) ?? agent.name });
  }

  return {
    state: {
      agents,
      board:
        extras.board === undefined || extras.board === null
          ? null
          : { lines: extras.board.slice(0, 3) },
      ended: view.status === 'ended' || view.status === 'stopped',
      cues: extras.cues ?? [],
    },
    ids: { toScene: toSceneIds, toAgent },
    roster: { awake, asleepCount },
  };
}

/** The scene state alone (see `toScene`). */
export function toSceneState(view: SessionView, extras: SceneExtras = {}): SceneState {
  return toScene(view, extras).state;
}

/**
 * Last resort for a controller that does not carry `engineState` (a mock in a test, an older controller): builds a minimal
 * scene from the agent list of the view-model alone. No deliveries, no cues; activity follows the status, and `asleep` the
 * same status rule as `toScene` (no phase here, so a walk with the report is not seen).
 */
export function sceneFromAgents(agents: readonly AgentView[]): SceneState {
  const activityByStatus: Readonly<Record<AgentView['status'], SceneActivity>> = {
    working: 'type',
    thinking: 'think',
    idle: 'idle',
    error: 'error',
    paused: 'paused',
    stopped: 'idle',
    'needs-you': 'wave',
    delivered: 'idle',
  };
  return {
    agents: agents
      .filter((a) => a.present)
      .map((a) => ({
        id: a.key,
        name: a.agentType ?? a.catalog?.name ?? 'main',
        role: a.role ?? 'visitor',
        area: a.area,
        parentId: a.parentKey,
        presence: 'present' as const,
        activity: activityByStatus[a.status],
        status: a.status,
        balloon: a.balloonText === null ? null : { kind: 'speech' as const, text: a.balloonText },
        asleep: !AWAKE_STATUSES.has(a.status),
        ...(a.instance !== undefined && a.instance > 1 ? { instance: a.instance } : {}),
      })),
  };
}

/** Roster of a controller without `sceneRoster` (mocks): the present agents of the view-model, by the status rule. */
export function rosterFromAgents(agents: readonly AgentView[]): SceneRoster {
  const present = agents.filter((a) => a.present);
  const awake = present
    .filter((a) => AWAKE_STATUSES.has(a.status))
    .map((a) => ({ key: a.key, label: a.label }));
  return { awake, asleepCount: present.length - awake.length };
}
