'use client';

import type { EscritorioApi, SubscribeMethodName, Unsubscribe } from '@escritorio/contracts';
import { useEffect, useRef } from 'react';

import { useEscritorio } from './context';

/** Subscribes to a push channel while mounted. The listener may change identity between renders. */
export function useIpcSubscription<K extends SubscribeMethodName>(
  method: K,
  listener: Parameters<EscritorioApi[K]>[0],
): void {
  const api = useEscritorio();
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(() => {
    const subscribe = api[method] as (callback: (payload: unknown) => void) => Unsubscribe;
    return subscribe((payload) => {
      (latest.current as (payload: unknown) => void)(payload);
    });
  }, [api, method]);
}
