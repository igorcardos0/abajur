'use client';

import { problem, type IpcInput, type IpcOutput, type Problem } from '@escritorio/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useEscritorio } from './context';
import { getLinkMonitor } from './link-monitor';

/** Methods that answer with a `{ items, nextCursor }` page. */
export type PagedMethod =
  'listProjects' | 'listSessions' | 'getSessionTimeline' | 'getReplaySnapshots';

type Item<K extends PagedMethod> = IpcOutput<K>['items'][number];

export interface PagesState<T> {
  /** `loading` until the first page; `ready` with `complete: false` while the other pages keep arriving. */
  readonly status: 'loading' | 'ready' | 'error';
  readonly items: readonly T[];
  /** Every page was read (or the cap was reached: then `truncated` is true). */
  readonly complete: boolean;
  readonly truncated: boolean;
  readonly problem: Problem | null;
  readonly refetch: () => void;
}

export interface PagesOptions {
  /** Stops after this many items (the rest is not read). Default 25,000. */
  readonly maxItems?: number;
}

const DEFAULT_MAX_ITEMS = 25_000;
const PAGE_SIZE = 200;

interface Snapshot<T> {
  readonly key: string;
  readonly status: 'ready' | 'error';
  readonly items: readonly T[];
  readonly complete: boolean;
  readonly truncated: boolean;
  readonly problem: Problem | null;
}

function stableKey(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/**
 * Reads every page of a paginated method and gives the items as they arrive (a long timeline shows up progressively,
 * never as a wall of one big answer). `input = null` waits. A new input restarts from the first page; a refetch restarts
 * too but keeps the old items on screen until the first new page is in. Pages are requested one after the other (the cursor
 * of the next comes with the previous), so there is no waterfall to avoid beyond that.
 */
export function useIpcPages<K extends PagedMethod>(
  method: K,
  input: Omit<IpcInput<K>, 'cursor' | 'limit'> | null,
  options: PagesOptions = {},
): PagesState<Item<K>> {
  const api = useEscritorio();
  const maxItems = options.maxItems ?? DEFAULT_MAX_ITEMS;
  const key = input === null ? null : `${method}:${stableKey(input)}`;
  const [nonce, setNonce] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot<Item<K>> | null>(null);
  const inputRef = useRef(input);
  useEffect(() => {
    inputRef.current = input;
  });

  useEffect(() => {
    if (key === null) return;
    const live = { alive: true };
    const read = api[method] as (
      page: unknown,
    ) => Promise<
      | { ok: true; data: { items: Item<K>[]; nextCursor: string | null } }
      | { ok: false; error: Problem }
    >;
    void (async () => {
      const collected: Item<K>[] = [];
      let cursor: string | undefined;
      do {
        const result = await read({
          ...inputRef.current,
          limit: PAGE_SIZE,
          ...(cursor === undefined ? {} : { cursor }),
        }).catch(() => ({ ok: false as const, error: problem('INTERNAL_ERROR') }));
        if (!live.alive) return;
        if (!result.ok) {
          setSnapshot({
            key,
            status: 'error',
            items: collected,
            complete: false,
            truncated: false,
            problem: result.error,
          });
          return;
        }
        collected.push(...result.data.items);
        cursor = result.data.nextCursor ?? undefined;
        const truncated = cursor !== undefined && collected.length >= maxItems;
        setSnapshot({
          key,
          status: 'ready',
          items: collected.slice(),
          complete: cursor === undefined || truncated,
          truncated,
          problem: null,
        });
        if (truncated) return;
      } while (cursor !== undefined);
    })();
    return () => {
      live.alive = false;
    };
  }, [api, method, key, nonce, maxItems]);

  const refetch = useCallback(() => {
    setNonce((n) => n + 1);
  }, []);

  // The link came back after a failure (useIpcLink): read the pages again.
  const enabled = key !== null;
  useEffect(() => {
    if (!enabled) return;
    return getLinkMonitor(api).onRecovered(refetch);
  }, [api, enabled, refetch]);

  if (key === null || snapshot?.key !== key) {
    return {
      status: 'loading',
      items: [],
      complete: false,
      truncated: false,
      problem: null,
      refetch,
    };
  }
  return { ...snapshot, refetch };
}
