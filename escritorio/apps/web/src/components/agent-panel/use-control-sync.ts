'use client';

import { useEffect, useRef } from 'react';

import { useEscritorio, useIpcSubscription } from '@/lib/ipc';

import { applyRemoteControl, readControl, updateControl } from './control-store';

// Where the pause and the stop of one agent come from (contract v1.2, L-06). The main is the source of truth:
//   - when the panel opens, `getControlState({ sessionId })` says who is paused (until when) or stopped, even after the
//     window was reloaded or the pause was made somewhere else;
//   - `onControlState` follows every change after that: pausing, resuming, stopping and the automatic release;
//   - `onControlNotice` `pause_auto_released` is the main saying that the pause ended by itself.
// A failed read is not an error of the screen: the panel keeps what it knows and the next push corrects it.
export interface ControlSyncInput {
  readonly sessionId: string;
  /** `null` = the main thread. */
  readonly agentId: string | null;
  /** `sessionId|agentKey` of the control store. */
  readonly storeKey: string;
  /** `false` in the replay: it shows what happened, not what the agent is doing now. */
  readonly enabled: boolean;
  /** The pause freed itself (`pause_auto_released`): the panel announces it. */
  readonly onAutoReleased: () => void;
  /** The agent was stopped from somewhere else (a push said `stopped` and this window did not know). */
  readonly onStoppedElsewhere: () => void;
}

export function useControlSync({
  sessionId,
  agentId,
  storeKey,
  enabled,
  onAutoReleased,
  onStoppedElsewhere,
}: ControlSyncInput): void {
  const api = useEscritorio();
  const latest = useRef({ onAutoReleased, onStoppedElsewhere });
  useEffect(() => {
    latest.current = { onAutoReleased, onStoppedElsewhere };
  });

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const askedAtMs = Date.now();
    void api.getControlState({ sessionId }).then((result) => {
      if (!alive || !result.ok) return;
      const target = result.data.targets.find((item) => item.agentId === agentId);
      applyRemoteControl(
        storeKey,
        target ?? { state: 'running', pausedUntil: null },
        { nowMs: Date.now(), askedAtMs, maxPauseMs: result.data.maxPauseMs },
      );
    });
    return () => {
      alive = false;
    };
  }, [api, enabled, sessionId, agentId, storeKey]);

  useIpcSubscription('onControlState', (payload) => {
    if (!enabled || payload.sessionId !== sessionId || payload.agentId !== agentId) return;
    const knew = readControl(storeKey).stopped;
    applyRemoteControl(storeKey, payload, { nowMs: Date.now() });
    if (payload.state === 'stopped' && !knew) latest.current.onStoppedElsewhere();
  });

  useIpcSubscription('onControlNotice', (notice) => {
    if (!enabled || notice.kind !== 'pause_auto_released') return;
    if (notice.target.sessionId !== sessionId || notice.target.agentId !== agentId) return;
    updateControl(storeKey, (current) => ({ ...current, pause: null }));
    latest.current.onAutoReleased();
  });
}
