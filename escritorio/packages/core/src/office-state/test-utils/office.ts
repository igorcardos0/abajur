// Test helpers for reading states and views (excluded from coverage).
import type { RedactedEvent } from '../../ports.ts';
import { deriveAgentView, deriveSessionView } from '../derive.ts';
import { reduceAll } from '../reducer.ts';
import { getOwn } from '../records.ts';
import type {
  AgentState,
  AgentView,
  OfficeOptions,
  OfficeState,
  SessionState,
  SessionView,
} from '../types.ts';
import { ev, SID, T0 } from './events.ts';

export function sessionOf(state: OfficeState, sid: string = SID): SessionState {
  const session = getOwn(state.sessions, sid);
  if (session === undefined) throw new Error(`no session ${sid}`);
  return session;
}

export function agentOf(state: OfficeState, key: string, sid: string = SID): AgentState {
  const agent = getOwn(sessionOf(state, sid).agents, key);
  if (agent === undefined) throw new Error(`no agent ${key}`);
  return agent;
}

/** View at `T0 + t`. */
export function viewAt(state: OfficeState, key: string, t: number, sid: string = SID): AgentView {
  const view = deriveAgentView(state, sid, key, T0 + t);
  if (view === null) throw new Error(`no view ${key}`);
  return view;
}

export function sessionAt(state: OfficeState, t: number, sid: string = SID): SessionView {
  const view = deriveSessionView(state, sid, T0 + t);
  if (view === null) throw new Error(`no session view ${sid}`);
  return view;
}

/** `session_start` at 0 and a `/techlead` prompt at 1 s. */
export function techleadStart(): RedactedEvent[] {
  return [
    ev('session_start', 0, { payload: { source: 'startup' } }),
    ev('prompt', 1_000, { payload: { prompt: '/techlead Quero uma loja' } }),
  ];
}

/** Main delegates to `type` (Agent call `tool`) and the child starts (`agent_start`) 100 ms later. */
export function delegate(
  t: number,
  caller: string | undefined,
  callerType: string | undefined,
  child: string,
  type: string,
  tool = `toolu_${child}`,
): RedactedEvent[] {
  const who = caller === undefined ? {} : { agent_id: caller, agent_type: callerType };
  return [
    ev('tool_start', t, { ...who, tool: 'Agent', target: type, tool_use_id: tool }),
    ev('agent_start', t + 100, { agent_id: child, agent_type: type }),
  ];
}

export function reduce(events: readonly RedactedEvent[], options?: OfficeOptions): OfficeState {
  return reduceAll(events, options);
}
