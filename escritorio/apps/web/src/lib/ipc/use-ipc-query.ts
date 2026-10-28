'use client';

import {
  problem,
  type EscritorioApi,
  type InvokeMethodName,
  type IpcInput,
  type IpcOutput,
  type Problem,
  type Result,
  type SubscribeMethodName,
  type Unsubscribe,
} from '@escritorio/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useEscritorio } from './context';
import { getLinkMonitor } from './link-monitor';
import { NO_INPUT_METHODS } from './no-input';

/** State of a read. `refreshing` = a refetch is running while the previous `data` stays on screen. */
export type QueryState<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly problem: Problem }
  | { readonly status: 'ready'; readonly data: T; readonly refreshing: boolean };

export type QueryResult<T> = QueryState<T> & { readonly refetch: () => void };

export interface QueryOptions {
  /** Refetch when `onSessionsChanged` names one of these sessions (or any session when `'all'`). */
  readonly refetchOnSessionsChanged?: readonly string[] | 'all';
  /** Extra refetch triggers. */
  readonly refetchOn?: readonly SubscribeMethodName[];
}

/** Bursts of triggers (an event batch, a sessions-changed push) become one refetch. */
const COALESCE_MS = 100;

function stableKey(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableKey(v)}`).join(',')}}`;
}

const inflight = new WeakMap<EscritorioApi, Map<string, Promise<Result<unknown>>>>();

/** Calls one invoke method. Concurrent identical reads share one call; a refetch (`fresh`) never reuses a running one. */
function call(
  api: EscritorioApi,
  method: InvokeMethodName,
  input: unknown,
  key: string,
  fresh: boolean,
): Promise<Result<unknown>> {
  let shared = inflight.get(api);
  if (shared === undefined) {
    shared = new Map();
    inflight.set(api, shared);
  }
  const existing = fresh ? undefined : shared.get(key);
  if (existing !== undefined) return existing;
  const invoke = api[method] as (input?: unknown) => Promise<Result<unknown>>;
  const promise = (NO_INPUT_METHODS.has(method) ? invoke() : invoke(input))
    .catch((): Result<unknown> => ({ ok: false, error: problem('INTERNAL_ERROR') }))
    .finally(() => {
      if (shared.get(key) === promise) shared.delete(key);
    });
  shared.set(key, promise);
  return promise;
}

interface Settled {
  readonly key: string;
  /** Id of the fetch that produced `result` (`key#nonce`). */
  readonly id: string;
  readonly result: Result<unknown>;
}

/**
 * Reads one invoke-method. `input = null` means "do not fetch yet" (status stays `loading`).
 * Unwraps `Result`: an `ok: false` becomes `status: 'error'` with the `Problem`.
 *
 * - No waterfall: the read starts in the first effect of the component, and several components asking for the same
 *   thing at once share one call.
 * - No stale answers: every fetch has an id; an answer that is not the latest fetch of the current input is dropped.
 * - On a refetch the previous `data` stays (`refreshing: true`); on a new input the status goes back to `loading`.
 * - When the link to the app comes back after a failure (`useIpcLink`), every mounted read refetches.
 */
export function useIpcQuery<K extends InvokeMethodName>(
  method: K,
  input: IpcInput<K> | null,
  options: QueryOptions = {},
): QueryResult<IpcOutput<K>> {
  const api = useEscritorio();
  const key = input === null ? null : `${method}:${stableKey(input)}`;
  const [nonce, setNonce] = useState(0);
  const [settled, setSettled] = useState<Settled | null>(null);
  const fetchId = key === null ? null : `${key}#${String(nonce)}`;
  const latest = useRef<string | null>(null);
  const inputRef = useRef(input);
  useEffect(() => {
    inputRef.current = input;
  });

  useEffect(() => {
    latest.current = fetchId;
    if (key === null || fetchId === null) return;
    const id = fetchId;
    let alive = true;
    void call(api, method, inputRef.current, key, nonce > 0).then((result) => {
      if (alive && latest.current === id) setSettled({ key, id, result });
    });
    return () => {
      alive = false;
    };
    // `fetchId` already carries the key and the nonce.
  }, [api, method, key, fetchId, nonce]);

  const refetch = useCallback(() => {
    setNonce((n) => n + 1);
  }, []);

  // The link came back (useIpcLink: reconnecting/unavailable -> connected): what is on screen may be stale.
  const enabled = key !== null;
  useEffect(() => {
    if (!enabled) return;
    return getLinkMonitor(api).onRecovered(refetch);
  }, [api, enabled, refetch]);

  const sessions = options.refetchOnSessionsChanged;
  const sessionsKey =
    sessions === undefined ? '' : sessions === 'all' ? '*' : [...sessions].sort().join(',');
  const channelsKey = (options.refetchOn ?? []).join(',');
  useEffect(() => {
    if (!enabled || (sessionsKey === '' && channelsKey === '')) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const trigger = (): void => {
      timer ??= setTimeout(() => {
        timer = null;
        refetch();
      }, COALESCE_MS);
    };
    const offs: Unsubscribe[] = [];
    if (sessionsKey !== '') {
      const wanted = new Set(sessionsKey.split(','));
      offs.push(
        api.onSessionsChanged((payload) => {
          if (wanted.has('*') || payload.sessionIds.some((id) => wanted.has(id))) trigger();
        }),
      );
    }
    for (const channel of channelsKey === ''
      ? []
      : (channelsKey.split(',') as SubscribeMethodName[])) {
      offs.push((api[channel] as (l: () => void) => Unsubscribe)(trigger));
    }
    return () => {
      if (timer !== null) clearTimeout(timer);
      for (const off of offs) off();
    };
  }, [api, enabled, sessionsKey, channelsKey, refetch]);

  if (key === null || fetchId === null || settled?.key !== key)
    return { status: 'loading', refetch };
  if (!settled.result.ok) return { status: 'error', problem: settled.result.error, refetch };
  return {
    status: 'ready',
    data: settled.result.data as IpcOutput<K>,
    refreshing: settled.id !== fetchId,
    refetch,
  };
}
