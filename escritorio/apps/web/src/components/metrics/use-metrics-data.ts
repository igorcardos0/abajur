'use client';

import { useEffect } from 'react';

/** The active session's figures are partial and refresh every 30 s (docs/design/ux/metricas.md §7 "Sessão ativa"). */
export const LIVE_REFRESH_MS = 30_000;
/** Re-read period while the aggregate is stale (QA-204): the main usually catches up within seconds. */
export const STALE_REFRESH_MS = 2_000;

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
