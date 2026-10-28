'use client';

import type { NormalizedEvent } from '@escritorio/contracts';
import { useEffect } from 'react';

import { useIpcPages } from '@/lib/ipc';

/** The active session's figures are partial and refresh every 30 s (docs/design/ux/metricas.md §7 "Sessão ativa"). */
export const LIVE_REFRESH_MS = 30_000;

/** Calls `refetch` every `ms` while `enabled`. */
export function useRefreshEvery(
  refetch: () => void,
  enabled: boolean,
  ms: number = LIVE_REFRESH_MS,
): void {
  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(refetch, ms);
    return () => {
      clearInterval(id);
    };
  }, [refetch, enabled, ms]);
}

/**
 * The events the session-scope charts are built from (L-13: until the contract has categories and tasks per metric, the
 * screen aggregates `agent_start`/`agent_end`, `tool_start`, `question` and `tool_error` of the timeline itself).
 */
export function useChartEvents(sessionId: string | null): {
  readonly status: 'loading' | 'ready' | 'error';
  readonly events: readonly NormalizedEvent[];
  readonly complete: boolean;
  readonly refetch: () => void;
} {
  const pages = useIpcPages(
    'getSessionTimeline',
    sessionId === null
      ? null
      : { sessionId, kinds: ['agent_start', 'agent_end', 'tool_start', 'question', 'tool_error'] },
  );
  return {
    status: pages.status,
    events: pages.items,
    complete: pages.complete,
    refetch: pages.refetch,
  };
}
