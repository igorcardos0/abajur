'use client';

// The session the panel or the console belongs to (origin, status, project), found through what the shell already reads
// (`useOverview`: sessions and projects, shared with the other screens) and the lookup of screen A (`useSessionSummary`).
import { useMemo } from 'react';

import { useSessionSummary } from '@/components/office/use-session-summary';
import { useOverview, type SessionItem } from '@/components/shell/use-overview';

export type SessionInfo =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly refetch: () => void }
  | { readonly status: 'not-found' }
  | {
      readonly status: 'found';
      readonly session: SessionItem;
      readonly projectName: string;
      readonly projectDir: string | null;
    };

export function useSessionInfo(sessionId: string): SessionInfo {
  const overview = useOverview();
  const lookup = useSessionSummary(sessionId, overview);
  const projects = overview.projects;
  return useMemo<SessionInfo>(() => {
    if (lookup.status !== 'found') return lookup;
    const project =
      projects.status === 'ready'
        ? projects.data.items.find((p) => p.projectId === lookup.session.projectId)
        : undefined;
    return {
      status: 'found',
      session: lookup.session,
      projectName: project?.name ?? '',
      projectDir: project?.dir ?? null,
    };
  }, [lookup, projects]);
}
