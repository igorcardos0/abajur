/** Time-dependent pieces shared by the reducer (exit schedule at `session_end`) and the views. Pure. */
import type { AgentState, OfficeTiming } from './types.ts';

export interface Departure {
  /** When the agent starts walking to the door (or vanishes, when `walks` is false). */
  readonly leaveStartMs: number;
  /** When it is out of the office. */
  readonly goneAtMs: number;
  readonly walks: boolean;
}

/** True when the agent walks the report to its caller after `agent_end` (C15). */
export function carriesReport(agent: AgentState): boolean {
  return agent.report !== null && agent.parent.key !== null && agent.stoppedMs === null;
}

/**
 * Departure decided by the agent's own events: replaced by a later run of the same agent, the C18 schedule
 * of `session_end`, or the C17 walk-out of a visitor / 2nd instance after `agent_end`. The earliest one wins.
 * The 10-minute idle exit of the session is computed by the views (it depends on the whole session).
 */
export function ownDeparture(agent: AgentState, timing: OfficeTiming): Departure | null {
  const options: Departure[] = [];
  if (agent.departedMs !== null) {
    options.push({ leaveStartMs: agent.departedMs, goneAtMs: agent.departedMs, walks: false });
  }
  if (agent.exit !== null) {
    options.push({
      leaveStartMs: agent.exit.atMs,
      goneAtMs: agent.exit.atMs + timing.leaveMs,
      walks: true,
    });
  }
  if (agent.leavesAfterEnd && agent.endMs !== null) {
    const start = agent.endMs + (carriesReport(agent) ? timing.carryMs + timing.handoverMs : 0);
    options.push({ leaveStartMs: start, goneAtMs: start + timing.leaveMs, walks: true });
  }
  let best: Departure | null = null;
  for (const option of options) {
    if (best === null || option.leaveStartMs < best.leaveStartMs) best = option;
  }
  return best;
}

/** Exit group of C18: subagents and visitors first (0), then leads (1), the main thread last (2). */
export function exitGroup(agent: AgentState): number {
  if (agent.mainRole !== null) return 2;
  if (agent.identity.kind === 'team' && agent.identity.role === 'lead') return 1;
  return 0;
}
