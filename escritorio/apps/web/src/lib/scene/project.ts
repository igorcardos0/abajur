// Projection of the `office-state` of @escritorio/core into the view-model the screens read (`AgentView`). The reducer
// decides status, balloon phase and presence; here the balloon dictionary (`balloonFor`, also from core) turns the phase into
// the 60-character action line and the 28-character scene balloon. Pure functions: the same state and instant give the
// same agents. Nothing here comes from agent content: every text is the dictionary's.
import { AGENT_CATALOG, type AgentEntry } from '@escritorio/contracts';
import { balloonFor, type AgentView as CoreAgentView, type SessionView } from '@escritorio/core';

import type { AgentView } from './types';

const CATALOG: ReadonlyMap<string, AgentEntry> = new Map(
  AGENT_CATALOG.map((entry) => [entry.name, entry]),
);

type NeedsYou = AgentView['needsYou'];

function needsYouOf(core: CoreAgentView): NeedsYou {
  if (!core.needsYou) return null;
  const { phase, tool } = core.balloon;
  if (tool === 'ExitPlanMode') return { kind: 'plan', requestId: null };
  if (phase === 'tool' && tool === 'AskUserQuestion') return { kind: 'question', requestId: null };
  return { kind: 'permission', requestId: null };
}

export function toAgentView(core: CoreAgentView): AgentView {
  const identity = core.identity;
  const catalog = identity.kind === 'team' ? (CATALOG.get(identity.name) ?? null) : null;
  return {
    agentId: core.agentId,
    key: core.key,
    agentType: core.agentType,
    catalog,
    isVisitor: identity.kind === 'visitor',
    label: core.badge.label,
    area: catalog?.area ?? null,
    role: catalog?.role ?? null,
    parentKey: core.parent.key,
    status: core.status,
    statusSinceMs: core.phaseSinceMs,
    present: core.present,
    actionText: balloonFor(core.balloon, 60).text,
    balloonText: balloonFor(core.balloon, 28).text,
    needsYou: needsYouOf(core),
    instance: core.badge.instance,
  };
}

/** Agents in hierarchy order (TechLead, areas in catalog order, visitors last), including those that left. */
export function toAgentViews(session: SessionView): AgentView[] {
  return session.agents.map(toAgentView);
}

function sameAgent(a: AgentView, b: AgentView): boolean {
  return (
    a.key === b.key &&
    a.agentType === b.agentType &&
    a.label === b.label &&
    a.parentKey === b.parentKey &&
    a.status === b.status &&
    a.statusSinceMs === b.statusSinceMs &&
    a.present === b.present &&
    a.actionText === b.actionText &&
    a.balloonText === b.balloonText &&
    a.instance === b.instance &&
    a.needsYou?.kind === b.needsYou?.kind &&
    a.needsYou?.requestId === b.needsYou?.requestId
  );
}

/**
 * Keeps the identity of every agent that did not change, and of the whole array when nothing did, so a screen that
 * memoizes on `agents` or on one `AgentView` re-renders only for real changes (a 4-30 Hz tick moves the clock, not the list).
 */
export function stabilizeAgents(
  previous: readonly AgentView[],
  next: readonly AgentView[],
): readonly AgentView[] {
  const byKey = new Map(previous.map((agent) => [agent.key, agent]));
  let identical = previous.length === next.length;
  const merged = next.map((agent, index) => {
    const before = byKey.get(agent.key);
    const reused = before !== undefined && sameAgent(before, agent) ? before : agent;
    if (previous[index] !== reused) identical = false;
    return reused;
  });
  return identical ? previous : merged;
}
