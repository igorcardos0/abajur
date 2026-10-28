'use client';

import type { IpcOutput } from '@escritorio/contracts';
import { useState } from 'react';

import { useIpcQuery } from './use-ipc-query';
import { useIpcSubscription } from './use-ipc-subscription';

/** Live connection state (`getConnectionState` + `onConnectionState`); `null` while the first read is pending. */
export function useConnectionState(): IpcOutput<'getConnectionState'> | null {
  const query = useIpcQuery('getConnectionState', {});
  const [pushed, setPushed] = useState<IpcOutput<'getConnectionState'> | null>(null);
  useIpcSubscription('onConnectionState', setPushed);
  if (pushed !== null) return pushed;
  return query.status === 'ready' ? query.data : null;
}
