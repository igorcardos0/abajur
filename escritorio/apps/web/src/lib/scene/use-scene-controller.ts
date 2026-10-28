'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { useEscritorio } from '@/lib/ipc';

import { createSceneStore } from './store';
import type { SceneController, SceneControllerOptions } from './types';

/**
 * Drives one session: loads its events (fixture adapter now, IPC in O2), keeps the scene state at the clock position,
 * and exposes the view-model. `mode: 'live'` follows `onEvents`; `mode: 'replay'` owns a controllable clock.
 */
export function useSceneController({ sessionId, mode }: SceneControllerOptions): SceneController {
  const api = useEscritorio();
  const store = useMemo(() => createSceneStore({ api, sessionId, mode }), [api, sessionId, mode]);
  useEffect(() => {
    store.start();
    return () => {
      store.stop();
    };
  }, [store]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
