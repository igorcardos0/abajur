'use client';

import type { NormalizedEvent } from '@escritorio/contracts';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { isActive } from '@/components/building/building-model';
import type { Overview, SessionItem } from '@/components/shell/use-overview';
import { useIpcPages, useIpcSubscription } from '@/lib/ipc';

import { buildConversation, CHAT_EVENT_KINDS, type ChatMessage } from './chat-model';

// Data of the "Conversa do time": which session it follows, and its events (the stored ones plus the live feed).
//  - On a session screen (`/sessao/?id=`, `/replay/?id=`) it follows that session.
//  - Anywhere else it follows the session with the most recent activity, preferring one that is still running.
// The stored part is one paged read filtered to the kinds the chat uses; the live part keeps only the events that can
// become a message (spawns, starts, ends, prompts, turn ends, questions), so it stays small in a long session.

/** Live events kept per session at most (oldest dropped). */
const MAX_ARRIVED = 4_000;
const KIND_SET: ReadonlySet<string> = new Set(CHAT_EVENT_KINDS);

function isChatEvent(event: NormalizedEvent): boolean {
  if (!KIND_SET.has(event.kind)) return false;
  return event.kind !== 'tool_start' || event.tool === 'Agent' || event.tool === 'Task';
}

/** The session the chat shows outside a session screen: the most recent active one, else the most recent of all. */
export function latestSession(items: readonly SessionItem[]): SessionItem | null {
  let best: SessionItem | null = null;
  for (const item of items) {
    if (best === null) {
      best = item;
      continue;
    }
    const active = isActive(item);
    const bestActive = isActive(best);
    if (active !== bestActive) {
      if (active) best = item;
      continue;
    }
    if (Date.parse(item.lastEventAt) > Date.parse(best.lastEventAt)) best = item;
  }
  return best;
}

export interface TeamChatData {
  readonly sessionId: string | null;
  readonly session: SessionItem | null;
  readonly projectName: string | null;
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly messages: readonly ChatMessage[];
  /** Every stored page was read (the live part only adds after this). */
  readonly complete: boolean;
  readonly retry: () => void;
}

export function useTeamChat(overview: Overview): TeamChatData {
  const pathname = usePathname();
  const params = useSearchParams();
  const onSession = pathname.startsWith('/sessao') || pathname.startsWith('/replay');
  const routeId = onSession ? params.get('id') : null;

  const items = overview.sessions.status === 'ready' ? overview.sessions.data.items : null;
  const fallback = useMemo(() => (items === null ? null : latestSession(items)), [items]);
  const sessionId = routeId ?? fallback?.sessionId ?? null;
  const session =
    items?.find((item) => item.sessionId === sessionId) ??
    (fallback?.sessionId === sessionId ? fallback : null);

  const stored = useIpcPages(
    'getSessionTimeline',
    sessionId === null ? null : { sessionId, kinds: [...CHAT_EVENT_KINDS] },
  );

  const [arrived, setArrived] = useState<{
    readonly sessionId: string | null;
    readonly events: readonly NormalizedEvent[];
  }>({ sessionId: null, events: [] });
  const current = useRef(sessionId);
  useEffect(() => {
    current.current = sessionId;
  });
  useIpcSubscription('onEvents', ({ events }) => {
    const id = current.current;
    if (id === null) return;
    const mine = events.filter((event) => event.session_id === id && isChatEvent(event));
    if (mine.length === 0) return;
    setArrived((previous) => {
      const base = previous.sessionId === id ? previous.events : [];
      const next = [...base, ...mine];
      return {
        sessionId: id,
        events: next.length > MAX_ARRIVED ? next.slice(next.length - MAX_ARRIVED) : next,
      };
    });
  });

  const live = arrived.sessionId === sessionId ? arrived.events : null;
  const messages = useMemo(
    () => buildConversation(live === null ? stored.items : [...stored.items, ...live]),
    [stored.items, live],
  );

  const status: TeamChatData['status'] =
    sessionId === null
      ? overview.sessions.status === 'loading'
        ? 'loading'
        : 'idle'
      : stored.status === 'error'
        ? 'error'
        : stored.status === 'loading' && messages.length === 0
          ? 'loading'
          : 'ready';

  return {
    sessionId,
    session,
    projectName: session === null ? null : overview.projectName(session.projectId) || null,
    status,
    messages,
    complete: stored.complete,
    retry: stored.refetch,
  };
}
