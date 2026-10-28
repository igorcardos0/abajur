'use client';

// Data the shell needs about sessions: who needs the user, and why. One read of the session list (the first page),
// the projects, and the pending interactions of hosted sessions (docs/design/ux/predio.md section 4).
import { useMemo } from 'react';

import { useIpcQuery } from '@/lib/ipc';
import type { QueryResult } from '@/lib/ipc';
import type { IpcOutput } from '@escritorio/contracts';

export type SessionPage = IpcOutput<'listSessions'>;
export type SessionItem = SessionPage['items'][number];
export type ProjectItem = IpcOutput<'listProjects'>['items'][number];
export type PendingItem = IpcOutput<'listPendingInteractions'>['items'][number];

export const SESSION_PAGE_SIZE = 50;

export type NeedsReason =
  | { readonly kind: 'permission'; readonly n: number }
  | { readonly kind: 'question'; readonly n: number }
  | { readonly kind: 'plan' }
  | { readonly kind: 'attention' };

/** Why a session needs the user: hosted sessions say it (permission, question, plan); external ones just "attention". */
export function reasonFor(session: SessionItem, pending: readonly PendingItem[]): NeedsReason {
  const mine = pending.filter((p) => p.sessionId === session.sessionId);
  if (mine.length === 0) return { kind: 'attention' };
  // ExitPlanMode arrives as a permission request of that tool (lacuna L-11).
  if (mine.some((p) => p.toolName === 'ExitPlanMode')) return { kind: 'plan' };
  const questions = mine.filter((p) => p.kind === 'question').length;
  if (questions > 0) return { kind: 'question', n: questions };
  return { kind: 'permission', n: mine.length };
}

export interface Overview {
  readonly sessions: QueryResult<SessionPage>;
  readonly projects: QueryResult<IpcOutput<'listProjects'>>;
  readonly pending: readonly PendingItem[];
  readonly projectName: (projectId: string) => string;
}

export function useOverview(): Overview {
  const sessions = useIpcQuery(
    'listSessions',
    { limit: SESSION_PAGE_SIZE },
    { refetchOnSessionsChanged: 'all' },
  );
  const projects = useIpcQuery('listProjects', { limit: 200 }, { refetchOnSessionsChanged: 'all' });
  const pendingQuery = useIpcQuery(
    'listPendingInteractions',
    {},
    { refetchOn: ['onInteractionRequest', 'onInteractionResolved'] },
  );
  const pending = useMemo(
    () => (pendingQuery.status === 'ready' ? pendingQuery.data.items : []),
    [pendingQuery],
  );
  const names = useMemo(() => {
    const map = new Map<string, string>();
    if (projects.status === 'ready')
      for (const p of projects.data.items) map.set(p.projectId, p.name);
    return map;
  }, [projects]);
  return {
    sessions,
    projects,
    pending,
    projectName: (projectId) => names.get(projectId) ?? '',
  };
}
