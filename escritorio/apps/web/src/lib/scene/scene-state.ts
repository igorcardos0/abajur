// Mapping from the reducer view (`SessionView` of @escritorio/core) to the `SceneState` of the isometric engine
// (packages/office-engine/API.md §2.4). Pure. The reducer decides who is present, the activity, the status, the balloon and
// the deliveries; the engine decides where everybody sits and how they walk.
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

import type { AgentView } from './types';

export interface SceneExtras {
  /** Up to 3 plain-text lines for the wall board (RF-11). */
  readonly board?: readonly string[] | null;
  readonly cues?: readonly SceneCue[];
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

function sceneAgent(core: CoreAgentView): SceneAgent {
  const out = balloonFor(core.balloon, 28);
  const identity = core.identity;
  const team = identity.kind === 'team';
  const agent: SceneAgent = {
    id: core.key,
    name: identity.name ?? 'main',
    role: team ? identity.role : 'visitor',
    area: team ? identity.area : null,
    parentId: core.parent.key,
    // Walking out starts at `leaving`; the engine walks to the door and emits `left`.
    presence: core.movement.kind === 'leaving' ? 'gone' : 'present',
    activity: activityOf(out.animation),
    status: core.status,
    balloon: balloonOf(core, out),
    delivery:
      core.report !== null && core.lifecycle === 'ended' && core.parent.key !== null
        ? { id: core.report.eventId, toId: core.parent.key }
        : null,
  };
  return core.badge.instance > 1 ? { ...agent, instance: core.badge.instance } : agent;
}

/** The scene state at the instant `view` was derived for. Agents that already left are omitted (the engine treats them as gone). */
export function toSceneState(view: SessionView, extras: SceneExtras = {}): SceneState {
  return {
    agents: view.agents.filter((a) => a.inScene).map(sceneAgent),
    board:
      extras.board === undefined || extras.board === null
        ? null
        : { lines: extras.board.slice(0, 3) },
    ended: view.status === 'ended' || view.status === 'stopped',
    cues: extras.cues ?? [],
  };
}

/**
 * Last resort for a controller that does not carry `engineState` (a mock in a test, an older controller): builds a minimal
 * scene from the agent list of the view-model alone. No deliveries, no cues; activity follows the status.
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
        ...(a.instance !== undefined && a.instance > 1 ? { instance: a.instance } : {}),
      })),
  };
}
