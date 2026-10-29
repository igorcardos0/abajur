/**
 * Views of the `office-state` (O1-BE-02a.1): status, balloon phase, place and movement of each agent at a given
 * instant. Everything that depends on time is decided here, from the time stamps stored by the reducer and the
 * `nowMs` given by the caller (live clock or replay clock), never `Date.now()`.
 */
import { AGENT_CATALOG } from '@escritorio/contracts';
import {
  AGENT_STATUSES,
  type AgentStatus,
  type BalloonInput,
  type BalloonPhase,
} from '../ports.ts';
import { balloonFor } from '../balloon/index.ts';
import { getOwn } from './records.ts';
import { carriesReport, exitGroup, ownDeparture, type Departure } from './timeline.ts';
import type {
  AgentBadge,
  AgentPhrase,
  AgentState,
  AgentView,
  Movement,
  OfficeState,
  OfficeTiming,
  Place,
  SessionState,
  SessionViewTotals,
  SessionView,
  SessionViewStatus,
  OfficeTokens,
} from './types.ts';

const NO_MOVEMENT: Movement = { kind: 'none' };
const DOOR: Place = { kind: 'door' };
const OUTSIDE: Place = { kind: 'outside' };
const HIDDEN: Place = { kind: 'hidden' };

const CATALOG_INDEX: ReadonlyMap<string, number> = new Map(
  AGENT_CATALOG.map((e, i) => [e.name, i]),
);

/** Fixed status of each phase (README "Fase → status"). `tool` of AskUserQuestion is `needs-you`. */
const PHASE_STATUS: Readonly<Record<BalloonPhase, AgentStatus>> = {
  tool: 'working',
  'tool-error': 'error',
  thinking: 'thinking',
  'waiting-permission': 'needs-you',
  'needs-you': 'needs-you',
  paused: 'paused',
  stopped: 'stopped',
  idle: 'idle',
  sleeping: 'idle',
  carrying: 'delivered',
  delivered: 'delivered',
  'celebrating-wave': 'delivered',
  'celebrating-project': 'delivered',
  compacting: 'thinking',
  'reading-prompt': 'working',
  'reading-message': 'working',
  ended: 'idle',
};

interface Context {
  readonly session: SessionState;
  readonly now: number;
  readonly timing: OfficeTiming;
  /** C18 by inactivity: start of the walk-out of each agent, when the session is idle at `now`. */
  readonly idleExit: ReadonlyMap<string, number>;
}

interface Activity {
  readonly phase: BalloonPhase;
  readonly sinceMs: number;
  readonly tool?: string | null;
  readonly target?: string | null;
  readonly status?: AgentStatus;
  readonly movement?: Movement;
  readonly place?: Place;
}

function idleBase(session: SessionState, timing: OfficeTiming): number {
  return (session.lastObservedMs ?? session.lastEventMs) + timing.sessionIdleMs;
}

function isInactive(session: SessionState, now: number, timing: OfficeTiming): boolean {
  return session.endMs === null && now >= idleBase(session, timing);
}

function agentsOf(session: SessionState): AgentState[] {
  const out: AgentState[] = [];
  for (const key of session.agentOrder) {
    const agent = getOwn(session.agents, key);
    if (agent !== undefined) out.push(agent);
  }
  return out;
}

/** Walk-out schedule of an idle session (same order as C18), for agents still present at that instant. */
function idleExitSchedule(
  session: SessionState,
  now: number,
  timing: OfficeTiming,
): ReadonlyMap<string, number> {
  const schedule = new Map<string, number>();
  if (!isInactive(session, now, timing)) return schedule;
  const base = idleBase(session, timing);
  agentsOf(session)
    .map((agent, index) => ({ agent, index }))
    .filter(({ agent }) => {
      if (agent.internal) return false;
      const own = ownDeparture(agent, timing);
      return own === null || own.leaveStartMs > base;
    })
    .sort((x, y) => exitGroup(x.agent) - exitGroup(y.agent) || x.index - y.index)
    .forEach(({ agent }, order) => schedule.set(agent.key, base + order * timing.exitStaggerMs));
  return schedule;
}

function departureOf(ctx: Context, agent: AgentState): Departure | null {
  const own = ownDeparture(agent, ctx.timing);
  const idle = ctx.idleExit.get(agent.key);
  if (idle === undefined) return own;
  if (own !== null && own.leaveStartMs <= idle) return own;
  return { leaveStartMs: idle, goneAtMs: idle + ctx.timing.leaveMs, walks: true };
}

function within(now: number, since: number, duration: number): boolean {
  return now >= since && now < since + duration;
}

/** `since` when `now` falls in `[since, since + duration)`, else null. */
function activeSince(now: number, since: number | null, duration: number): number | null {
  return since !== null && within(now, since, duration) ? since : null;
}

function moving(
  kind: Exclude<Movement['kind'], 'none'>,
  sinceMs: number,
  durationMs: number,
  to: Place,
): Movement {
  return { kind, sinceMs, untilMs: sinceMs + durationMs, to };
}

function deliverPlace(session: SessionState, agent: AgentState): Place {
  const key = agent.parent.key ?? '';
  const parent = getOwn(session.agents, key);
  let seat: string | null = null;
  if (parent !== undefined) {
    if (parent.home.kind === 'techlead-room') seat = 'techlead';
    else if (
      parent.home.kind === 'desk' &&
      parent.identity.kind === 'team' &&
      parent.identity.role === 'lead'
    ) {
      seat = parent.home.seat;
    }
  }
  return { kind: 'deliver', agentKey: key, seat };
}

/** After `agent_end` (C15/C16): carrying → delivered (walking back) → idle. Visitors walk out (departure). */
function afterEnd(ctx: Context, agent: AgentState): Activity {
  const { now, timing } = ctx;
  const end = agent.endMs ?? agent.lastEventMs;
  if (carriesReport(agent)) {
    const handover = end + timing.carryMs;
    if (now < handover) {
      const to = deliverPlace(ctx.session, agent);
      return {
        phase: 'carrying',
        sinceMs: end,
        place: to,
        movement: moving('carrying', end, timing.carryMs, to),
      };
    }
    if (agent.leavesAfterEnd) return { phase: 'delivered', sinceMs: handover };
    if (now < handover + timing.deliveredMs) {
      const movement = within(now, handover, timing.returnMs)
        ? moving('returning', handover, timing.returnMs, agent.home)
        : NO_MOVEMENT;
      return { phase: 'delivered', sinceMs: handover, movement };
    }
    return { phase: 'idle', sinceMs: handover + timing.deliveredMs };
  }
  if (agent.report !== null && within(now, end, timing.deliveredMs))
    return { phase: 'delivered', sinceMs: end };
  return { phase: 'idle', sinceMs: agent.report === null ? end : end + timing.deliveredMs };
}

function asleep(ctx: Context, agent: AgentState, activity: Activity): Activity {
  const sleepAt = agent.lastEventMs + ctx.timing.sleepAfterMs;
  if (ctx.now < sleepAt) return activity;
  return { phase: 'sleeping', sinceMs: sleepAt };
}

/**
 * R29: some agent launched by `key` (directly) is still running and was active in the last `sleepAfterMs` (a child
 * that went quiet without an `agent_end` does not keep its caller awake forever).
 */
function hasBusyChild(ctx: Context, key: string): boolean {
  for (const other of Object.values(ctx.session.agents)) {
    if (other.key === key || other.parent.key !== key || other.lifecycle !== 'running') continue;
    if (ctx.now - other.lastEventMs < ctx.timing.sleepAfterMs) return true;
  }
  return false;
}

/** The current action of a present agent, by precedence (README "Fase do balão"). */
function activityOf(ctx: Context, agent: AgentState): Activity {
  const { now, timing } = ctx;
  if (agent.stoppedMs !== null) return { phase: 'stopped', sinceMs: agent.stoppedMs };
  if (agent.pausedMs !== null) return { phase: 'paused', sinceMs: agent.pausedMs };
  if (agent.lifecycle === 'ended') return afterEnd(ctx, agent);
  if (agent.permission !== null) {
    const p = agent.permission;
    return { phase: 'waiting-permission', sinceMs: p.ms, tool: p.tool, target: p.target };
  }
  const question = agent.pendingTools.findLast((p) => p.kind === 'question');
  if (question !== undefined) {
    return {
      phase: 'tool',
      sinceMs: question.startMs,
      tool: question.tool,
      target: question.target,
      status: 'needs-you',
    };
  }
  if (agent.needsYouMs !== null) return { phase: 'needs-you', sinceMs: agent.needsYouMs };
  const readingMessage = activeSince(now, agent.readingMessageMs, timing.readingMessageMs);
  if (readingMessage !== null) return { phase: 'reading-message', sinceMs: readingMessage };
  const readingPrompt = activeSince(now, agent.readingPromptMs, timing.readingPromptMs);
  if (readingPrompt !== null) return { phase: 'reading-prompt', sinceMs: readingPrompt };
  const error = agent.lastError;
  if (error !== null && within(now, error.ms, timing.toolErrorMs)) {
    return { phase: 'tool-error', sinceMs: error.ms, tool: error.tool, target: error.target };
  }
  const open = agent.pendingTools.at(-1);
  if (open !== undefined)
    return { phase: 'tool', sinceMs: open.startMs, tool: open.tool, target: open.target };
  if (agent.compactingMs !== null)
    return asleep(ctx, agent, { phase: 'compacting', sinceMs: agent.compactingMs });
  const last = agent.lastToolEnd;
  if (last !== null && within(now, last.ms, timing.toolLingerMs)) {
    return { phase: 'tool', sinceMs: last.ms, tool: last.tool, target: last.target };
  }
  if (agent.idleMs !== null) {
    // R29: an agent whose turn ended while a subagent it launched is still running (the TechLead after starting the
    // leads in the background) is waiting for the team, not idle: it shows `thinking` until the last child ends.
    if (hasBusyChild(ctx, agent.key)) {
      return { phase: 'thinking', sinceMs: agent.idleMs };
    }
    return asleep(ctx, agent, { phase: 'idle', sinceMs: agent.idleMs });
  }
  const since = Math.max(
    agent.startMs ?? agent.firstEventMs,
    last === null ? Number.NEGATIVE_INFINITY : last.ms + timing.toolLingerMs,
    error === null ? Number.NEGATIVE_INFINITY : error.ms + timing.toolErrorMs,
    agent.readingPromptMs === null
      ? Number.NEGATIVE_INFINITY
      : agent.readingPromptMs + timing.readingPromptMs,
    agent.readingMessageMs === null
      ? Number.NEGATIVE_INFINITY
      : agent.readingMessageMs + timing.readingMessageMs,
  );
  return asleep(ctx, agent, { phase: 'thinking', sinceMs: Math.min(since, now) });
}

function arrivalMovement(ctx: Context, agent: AgentState): Movement {
  const { now, timing } = ctx;
  const relocated = activeSince(now, agent.relocatedMs, timing.relocateMs);
  if (relocated !== null) return moving('relocating', relocated, timing.relocateMs, agent.home);
  const arrived = activeSince(now, agent.arrivedMs, timing.arriveMs);
  if (arrived !== null) return moving('arriving', arrived, timing.arriveMs, agent.home);
  return NO_MOVEMENT;
}

function badgeOf(agent: AgentState): AgentBadge {
  const suffix = agent.instance > 1 ? `·${String(agent.instance)}` : '';
  return {
    name: agent.identity.name,
    label: agent.identity.label,
    instance: agent.instance,
    suffix,
  };
}

function parentName(session: SessionState, key: string | null): string | null {
  if (key === null) return null;
  return getOwn(session.agents, key)?.identity.name ?? null;
}

function balloonOf(
  ctx: Context,
  agent: AgentState,
  activity: Activity,
  parent: string | null,
): BalloonInput {
  const balloon: { -readonly [K in keyof BalloonInput]: BalloonInput[K] } = {
    phase: activity.phase,
    projectDir: ctx.session.projectDir,
  };
  if (
    activity.phase === 'tool' ||
    activity.phase === 'tool-error' ||
    activity.phase === 'waiting-permission'
  ) {
    if (activity.tool !== undefined && activity.tool !== null) balloon.tool = activity.tool;
    if (activity.target !== undefined && activity.target !== null) balloon.target = activity.target;
  }
  if ((activity.phase === 'carrying' || activity.phase === 'delivered') && parent !== null) {
    balloon.parent = parent;
  }
  return balloon;
}

/** Both budgets of the balloon dictionary for one input (src/balloon). */
function phraseOf(balloon: BalloonInput): AgentPhrase {
  return { scene: balloonFor(balloon, 28), panel: balloonFor(balloon, 60) };
}

function viewOf(ctx: Context, agent: AgentState): AgentView {
  const { now, session } = ctx;
  const departure = departureOf(ctx, agent);
  let activity: Activity;
  let present = true;
  if (departure !== null && now >= departure.goneAtMs) {
    present = false;
    activity = {
      phase: 'ended',
      sinceMs: departure.goneAtMs,
      place: OUTSIDE,
      movement: NO_MOVEMENT,
    };
  } else if (departure !== null && now >= departure.leaveStartMs) {
    activity = {
      phase: 'ended',
      sinceMs: departure.leaveStartMs,
      place: DOOR,
      movement: moving(
        'leaving',
        departure.leaveStartMs,
        departure.goneAtMs - departure.leaveStartMs,
        DOOR,
      ),
    };
  } else if (agent.internal && agent.lifecycle === 'ended') {
    // Internal agents never walk or deliver: once ended they are just over (timeline only).
    activity = { phase: 'ended', sinceMs: agent.endMs ?? agent.lastEventMs };
  } else {
    activity = activityOf(ctx, agent);
  }
  const stoppedStatus =
    agent.stoppedMs !== null && activity.phase === 'ended' ? 'stopped' : undefined;
  const status = activity.status ?? stoppedStatus ?? PHASE_STATUS[activity.phase];
  const parent = { ...agent.parent, name: parentName(session, agent.parent.key) };
  const place = agent.internal ? HIDDEN : (activity.place ?? agent.home);
  const movement = agent.internal
    ? NO_MOVEMENT
    : (activity.movement ?? arrivalMovement(ctx, agent));
  const balloon = balloonOf(ctx, agent, activity, parent.name);
  return {
    sessionId: session.id,
    key: agent.key,
    agentId: agent.agentId,
    agentType: agent.agentType,
    identity: agent.identity,
    internal: agent.internal,
    badge: badgeOf(agent),
    inScene: present && !agent.internal,
    present,
    status,
    phase: activity.phase,
    phaseSinceMs: activity.sinceMs,
    balloon,
    phrase: phraseOf(balloon),
    needsYou: status === 'needs-you',
    place,
    movement,
    parent,
    lifecycle: agent.lifecycle,
    startMs: agent.startMs,
    endMs: agent.endMs,
    durationMs: agent.startMs !== null && agent.endMs !== null ? agent.endMs - agent.startMs : null,
    lastEventMs: agent.lastEventMs,
    report: agent.report,
    pendingToolUseIds: agent.pendingTools.flatMap((p) =>
      p.toolUseId === null ? [] : [p.toolUseId],
    ),
    deniedToolUseIds: agent.deniedToolUseIds,
    messagesQueued: agent.messagesQueued,
    messagesDelivered: agent.messagesDelivered,
    counters: agent.counters,
  };
}

function contextOf(state: OfficeState, session: SessionState, nowMs: number): Context {
  const timing = state.options.timing;
  return { session, now: nowMs, timing, idleExit: idleExitSchedule(session, nowMs, timing) };
}

/** View of one agent at `nowMs`; null when the session or the agent does not exist. */
export function deriveAgentView(
  state: OfficeState,
  sessionId: string,
  agentKey: string,
  nowMs: number,
): AgentView | null {
  const session = getOwn(state.sessions, sessionId);
  if (session === undefined) return null;
  const agent = getOwn(session.agents, agentKey);
  if (agent === undefined) return null;
  return viewOf(contextOf(state, session, nowMs), agent);
}

/** Hierarchy order of the list: TechLead, each area in catalog order (lead, subs, instances), visitors last. */
function hierarchyRank(agent: AgentState): readonly [number, number, number] {
  if (agent.mainRole === 'techlead' && agent.instance === 1) return [0, 0, 0];
  if (agent.identity.kind === 'team') {
    return [1, CATALOG_INDEX.get(agent.identity.name) ?? 0, agent.instance];
  }
  return [2, 0, 0];
}

function addTokens(total: OfficeTokens | null, tokens: OfficeTokens | null): OfficeTokens | null {
  if (tokens === null) return total;
  if (total === null) return tokens;
  return {
    input: total.input + tokens.input,
    output: total.output + tokens.output,
    cacheCreation: total.cacheCreation + tokens.cacheCreation,
    cacheRead: total.cacheRead + tokens.cacheRead,
  };
}

/** View of a session at `nowMs` (HUD, list, scene); null when the session does not exist. */
export function deriveSessionView(
  state: OfficeState,
  sessionId: string,
  nowMs: number,
): SessionView | null {
  const session = getOwn(state.sessions, sessionId);
  if (session === undefined) return null;
  const ctx = contextOf(state, session, nowMs);
  const ordered = agentsOf(session)
    .map((agent, index) => ({ agent, index, rank: hierarchyRank(agent) }))
    .sort(
      (x, y) =>
        x.rank[0] - y.rank[0] ||
        x.rank[1] - y.rank[1] ||
        x.rank[2] - y.rank[2] ||
        x.index - y.index,
    );
  const agents: AgentView[] = [];
  const internalAgents: AgentView[] = [];
  const statusCounts = Object.fromEntries(AGENT_STATUSES.map((s) => [s, 0])) as Record<
    AgentStatus,
    number
  >;
  let teamAgents = 0;
  let visitors = 0;
  let toolCalls = 0;
  let toolErrors = 0;
  let messages = 0;
  let messagesQueued = 0;
  let tokens: OfficeTokens | null = null;
  for (const { agent } of ordered) {
    const view = viewOf(ctx, agent);
    toolCalls += agent.counters.toolCalls;
    toolErrors += agent.counters.toolErrors;
    messages += agent.counters.messages;
    messagesQueued += agent.messagesQueued;
    tokens = addTokens(tokens, agent.counters.tokens);
    if (agent.internal) {
      internalAgents.push(view);
      continue;
    }
    agents.push(view);
    if (agent.identity.kind === 'team') teamAgents += 1;
    else visitors += 1;
    if (view.inScene) statusCounts[view.status] += 1;
  }
  const inScene = agents.filter((v) => v.inScene);
  const needsYou = inScene.filter((v) => v.needsYou).map((v) => v.key);
  const totals: SessionViewTotals = {
    agents: agents.length,
    teamAgents,
    visitors,
    toolCalls,
    toolErrors,
    messages,
    tokens,
  };
  const status: SessionViewStatus =
    session.stopRequested && (session.status === 'active' || session.status === 'turn-ended')
      ? 'stopping'
      : session.status;
  return {
    sessionId: session.id,
    projectDir: session.projectDir,
    status,
    inactive: isInactive(session, nowMs, ctx.timing),
    startMs: session.startMs,
    endMs: session.endMs,
    lastEventMs: session.lastEventMs,
    agents,
    internalAgents,
    inScene: inScene.map((v) => v.key),
    activeAgents: inScene.filter((v) => v.lifecycle === 'running').length,
    needsYou: { count: needsYou.length, agentKeys: needsYou },
    statusCounts,
    visitorOverflow: inScene.filter((v) => v.place.kind === 'visitor-overflow').length,
    messagesQueued,
    totals,
  };
}
