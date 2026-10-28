'use client';

// Finds one session summary by id. The contract lists sessions (no "get one"), so the first page comes from the data
// layer and, when the id is not there but more pages exist, the next pages are read until it shows up or the list ends.
// `not-found` therefore means "the whole list was read and the id is not in it" (SESSION_NOT_FOUND of the UX spec).
import { useEffect, useMemo, useState } from 'react';

import {
  SESSION_PAGE_SIZE,
  type Overview,
  type SessionItem,
} from '@/components/shell/use-overview';
import { useEscritorio } from '@/lib/ipc';

export type SessionLookup =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly refetch: () => void }
  | { readonly status: 'not-found' }
  | { readonly status: 'found'; readonly session: SessionItem };

const MAX_EXTRA_PAGES = 20;

export function useSessionSummary(sessionId: string, overview: Overview): SessionLookup {
  const api = useEscritorio();
  const query = overview.sessions;
  const [extra, setExtra] = useState<{
    items: SessionItem[];
    cursor: string | null;
    pages: number;
  } | null>(null);
  const [failed, setFailed] = useState(false);

  const first = query.status === 'ready' ? query.data : null;
  const inFirst = first?.items.find((s) => s.sessionId === sessionId);
  const inExtra = extra?.items.find((s) => s.sessionId === sessionId);
  const cursor = extra ? extra.cursor : (first?.nextCursor ?? null);
  const pages = extra?.pages ?? 0;
  const found = inFirst ?? inExtra;

  useEffect(() => {
    if (!first || found || cursor === null || pages >= MAX_EXTRA_PAGES || failed) return;
    let cancelled = false;
    void api.listSessions({ cursor, limit: SESSION_PAGE_SIZE }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setFailed(true);
        return;
      }
      setExtra((current) => ({
        items: [...(current?.items ?? []), ...result.data.items],
        cursor: result.data.nextCursor,
        pages: (current?.pages ?? 0) + 1,
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [api, first, found, cursor, pages, failed]);

  return useMemo<SessionLookup>(() => {
    if (found) return { status: 'found', session: found };
    if (failed || query.status === 'error') return { status: 'error', refetch: query.refetch };
    if (!first) return { status: 'loading' };
    if (cursor !== null && pages < MAX_EXTRA_PAGES) return { status: 'loading' };
    return { status: 'not-found' };
  }, [found, failed, query, first, cursor, pages]);
}
