// Test harness of the agent panel (never imported by production code): the REAL scene controller over the fixture adapter,
// selecting one agent once the scene has loaded, plus a finder for an agent that is still running at a given event.
import type { NormalizedEvent } from '@escritorio/contracts';
import { useEffect, useRef, type ReactNode } from 'react';

import { useSceneController } from '@/lib/scene';

import { AgentPanel } from './agent-panel';

export interface PanelHarnessProps {
  readonly sessionId: string;
  /** Technical name of the agent to select (`frontend-ui`), or `null` for the main thread. */
  readonly agentType: string | null;
  readonly mode?: 'live' | 'replay';
  readonly layout?: 'side' | 'drawer';
  readonly onClose?: () => void;
}

export function PanelHarness({
  sessionId,
  agentType,
  mode = 'live',
  layout = 'side',
  onClose = () => undefined,
}: PanelHarnessProps): ReactNode {
  const controller = useSceneController({ sessionId, mode });
  const { agents, status, selectedKey, select, clock, progress } = controller;
  const complete =
    progress !== undefined && progress.total !== null && progress.loaded >= progress.total;
  const seeked = useRef(false);
  useEffect(() => {
    // The replay clock starts at zero, before anybody arrived: go to the end of the run.
    if (mode !== 'replay' || seeked.current || status !== 'ready' || !complete) return;
    seeked.current = true;
    clock.seek(clock.durationMs);
  }, [mode, status, clock, complete]);
  useEffect(() => {
    if (status !== 'ready' || selectedKey !== null) return;
    const target = agents.find((agent) =>
      agentType === null ? agent.agentId === null : agent.agentType === agentType,
    );
    if (target) select(target.key);
  }, [status, agents, selectedKey, select, agentType]);
  return (
    <AgentPanel
      sessionId={sessionId}
      controller={controller}
      mode={mode}
      layout={layout}
      onClose={onClose}
    />
  );
}

/**
 * The last team sub-agent that has started and not ended among the first `count` events: a real agent that is still
 * working when the live fixture shows `count` events.
 */
export function runningAgentAt(
  events: readonly NormalizedEvent[],
  count: number,
): { readonly agentId: string; readonly agentType: string } {
  const running = new Map<string, string>();
  for (const event of events.slice(0, count)) {
    if (event.agent_id === undefined) continue;
    if (event.kind === 'agent_start') running.set(event.agent_id, event.agent_type ?? '');
    if (event.kind === 'agent_end') running.delete(event.agent_id);
  }
  const subs = [...running.entries()].filter(
    ([, type]) => type.length > 0 && !type.startsWith('lead-'),
  );
  const last = subs[subs.length - 1];
  if (last === undefined) throw new Error('no running sub-agent at this point of the fixture');
  return { agentId: last[0], agentType: last[1] };
}
