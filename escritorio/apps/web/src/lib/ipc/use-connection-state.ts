'use client';

import type { IpcOutput } from '@escritorio/contracts';
import { useState, useSyncExternalStore } from 'react';

import { useEscritorio } from './context';
import { getLinkMonitor, nextConnectionSeq, type Stamped } from './link-monitor';
import { useIpcSubscription } from './use-ipc-subscription';

const SERVER_CONNECTION = (): Stamped | null => null;

/**
 * Live connection state: the heartbeat of the link monitor (`getConnectionState` right away, then every 5 s and after the
 * link comes back) and the `onConnectionState` pushes; the newest one wins. `null` while the first read is pending (and
 * for good when there is no preload).
 */
export function useConnectionState(): IpcOutput<'getConnectionState'> | null {
  const monitor = getLinkMonitor(useEscritorio());
  const beat = useSyncExternalStore(
    monitor.subscribe,
    () => monitor.snapshot().connection,
    SERVER_CONNECTION,
  );
  const [pushed, setPushed] = useState<Stamped | null>(null);
  useIpcSubscription('onConnectionState', (state) => {
    setPushed({ state, seq: nextConnectionSeq() });
  });
  if (pushed !== null && (beat === null || pushed.seq > beat.seq)) return pushed.state;
  return beat?.state ?? null;
}
