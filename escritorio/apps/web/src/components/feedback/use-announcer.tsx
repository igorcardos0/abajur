'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

// Rate-limited live-region announcer (docs/design/ux/acessibilidade.md section 6): at most one announcement per
// `intervalMs`; messages arriving inside the interval are grouped into one (`group`). The text is app microcopy
// built by the caller, never agent content.
export interface Announcer {
  /** Current announcement; render it in a live region keyed by `serial` so an identical text is read again. */
  readonly message: string;
  readonly serial: number;
  readonly announce: (message: string) => void;
}

export function useAnnouncer(
  intervalMs: number,
  group: (messages: readonly string[]) => string,
): Announcer {
  const [state, setState] = useState({ message: '', serial: 0 });
  const queue = useRef<string[]>([]);
  const lastAt = useRef(Number.NEGATIVE_INFINITY);
  const timer = useRef<number | null>(null);
  const groupRef = useRef(group);
  useEffect(() => {
    groupRef.current = group;
  }, [group]);

  const flush = useCallback(() => {
    timer.current = null;
    const messages = queue.current.splice(0);
    if (messages.length === 0) return;
    lastAt.current = Date.now();
    const message = messages.length === 1 ? (messages[0] ?? '') : groupRef.current(messages);
    setState((current) => ({ message, serial: current.serial + 1 }));
  }, []);

  const announce = useCallback(
    (message: string) => {
      queue.current.push(message);
      if (timer.current !== null) return;
      const wait = Math.max(0, lastAt.current + intervalMs - Date.now());
      timer.current = window.setTimeout(flush, wait);
    },
    [flush, intervalMs],
  );

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  return { message: state.message, serial: state.serial, announce };
}

/** The live region itself: polite, atomic, visually hidden. */
export function LiveRegion({ announcer }: { readonly announcer: Announcer }) {
  return (
    <div aria-live="polite" aria-atomic="true" role="status" className="sr-only">
      <span key={announcer.serial}>{announcer.message}</span>
    </div>
  );
}
