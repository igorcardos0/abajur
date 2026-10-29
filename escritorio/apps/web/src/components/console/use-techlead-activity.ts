'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { useEscritorio } from '@/lib/ipc';
import { createSceneStore, type SceneController } from '@/lib/scene';

// USO-07: is the TechLead working right now, and doing what? The answer comes from the same reducer as the office scene
// (`createSceneStore`, live mode), not from a second reading of the events: a turn is "active" from the prompt (or the
// answer to a card) until the `stop` of the main thread. In between the TechLead, or the agents it delegated to, may take
// minutes without a card, and without this line the console looks frozen.
//
// The store ticks 4 times a second; the console must not render that often. The snapshot given to React is therefore a small
// string (turn active + action line) and only a change of its value renders. The action line is the balloon dictionary's
// (`AgentView.actionText`): app text with a 60-character budget, never agent content.
export interface TechLeadActivity {
  /** The scene has read the session and the current turn of the TechLead has not ended. */
  readonly turnActive: boolean;
  /** "Lendo arquivos", "Delegando ao frontend-ui"... or `null` when there is nothing to say yet. */
  readonly action: string | null;
}

const IDLE: TechLeadActivity = { turnActive: false, action: null };
const IDLE_ENCODED = JSON.stringify(IDLE);

/** The part of the scene the console reads, kept pure for the tests. */
export function activityOf(scene: SceneController): TechLeadActivity {
  if (scene.status !== 'ready') return IDLE;
  const turnActive = scene.summary?.sessionStatus === 'active' && scene.sessionActive !== false;
  if (!turnActive) return IDLE;
  const main = scene.agents.find((agent) => agent.agentId === null);
  if (main?.status === 'working' || main?.status === 'thinking') {
    return { turnActive, action: main.actionText };
  }
  // The TechLead waits for the ones it delegated to: say what the most recent of them is doing.
  let latest: { readonly line: string; readonly since: number } | null = null;
  for (const agent of scene.agents) {
    if (agent.agentId === null || !agent.present || agent.actionText === null) continue;
    if (agent.status !== 'working' && agent.status !== 'thinking') continue;
    if (latest === null || agent.statusSinceMs > latest.since) {
      latest = { line: `${agent.label}: ${agent.actionText}`, since: agent.statusSinceMs };
    }
  }
  return { turnActive, action: latest === null ? null : latest.line };
}

export function useTechLeadActivity(sessionId: string): TechLeadActivity {
  const api = useEscritorio();
  const store = useMemo(() => createSceneStore({ api, sessionId, mode: 'live' }), [api, sessionId]);
  useEffect(() => {
    store.start();
    return () => {
      store.stop();
    };
  }, [store]);
  const encoded = useSyncExternalStore(
    store.subscribe,
    () => JSON.stringify(activityOf(store.getSnapshot())),
    () => IDLE_ENCODED,
  );
  return useMemo(() => JSON.parse(encoded) as TechLeadActivity, [encoded]);
}
