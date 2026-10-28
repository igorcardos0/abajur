'use client';

import { useEffect, useState } from 'react';

/**
 * `Date.now()` refreshed every `everyMs` while `active` (nothing ticks otherwise), for countdowns: the pause counter, the
 * rate limit, the "expires in" of the approval cards. The value is also refreshed the moment `active` turns on, so a
 * countdown never starts from a stale clock.
 */
export function useTick(active: boolean, everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const first = window.setTimeout(() => {
      setNow(Date.now());
    }, 0);
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, everyMs);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [active, everyMs]);
  return now;
}
