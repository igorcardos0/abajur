'use client';

// Finds one session summary by id with `getSession` (contract v1.2). The answer is kept live by `onSessionsChanged`.
// While `getSession` is still loading, a row of the list the shell already read (`overview`) fills the gap so the screen
// does not flash. `SESSION_NOT_FOUND` is `not-found` (SESSION_NOT_FOUND of the UX spec); any other failure is `error`
// unless the list already had the session.
import { useMemo } from 'react';

import type { Overview, SessionItem } from '@/components/shell/use-overview';
import { useIpcQuery } from '@/lib/ipc';

export type SessionLookup =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly refetch: () => void }
  | { readonly status: 'not-found' }
  | { readonly status: 'found'; readonly session: SessionItem };

export function useSessionSummary(sessionId: string, overview: Overview): SessionLookup {
  const query = useIpcQuery('getSession', { sessionId }, { refetchOnSessionsChanged: [sessionId] });
  const listed =
    overview.sessions.status === 'ready'
      ? overview.sessions.data.items.find((s) => s.sessionId === sessionId)
      : undefined;
  const { refetch } = query;

  return useMemo<SessionLookup>(() => {
    if (query.status === 'ready') return { status: 'found', session: query.data };
    if (query.status === 'error' && query.problem.code === 'SESSION_NOT_FOUND') {
      return { status: 'not-found' };
    }
    if (listed) return { status: 'found', session: listed };
    if (query.status === 'error') return { status: 'error', refetch };
    return { status: 'loading' };
  }, [query, listed, refetch]);
}
