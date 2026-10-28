'use client';

import { useEffect, useState } from 'react';

/** `Date.now()` that refreshes every `everyMs`, so relative times ("há 5 min") stay honest on a screen left open. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, everyMs);
    return () => {
      window.clearInterval(timer);
    };
  }, [everyMs]);
  return now;
}
