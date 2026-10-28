'use client';

import { useEffect, useState } from 'react';

/** Loading placeholders show only after this long, so a fast answer never flashes a skeleton (README section 4). */
export const LOADING_DELAY_MS = 300;

/** True once `active` has been true for `delayMs`; false again as soon as `active` ends. */
export function useDelayedFlag(active: boolean, delayMs: number = LOADING_DELAY_MS): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      setElapsed(true);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      setElapsed(false);
    };
  }, [active, delayMs]);
  return active && elapsed;
}
