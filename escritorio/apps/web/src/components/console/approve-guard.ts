'use client';

import { useEffect, useState, type RefObject } from 'react';

// ApproveGuard (docs/design/ux/console-sessao.md section 9.2, SR-077, REC-13): the buttons that approve only unlock after the
// card has been at least half visible for `permission-card.approve-delay` (700 ms) with the app window in focus. Scrolling the
// card out of view, or losing the window focus, restarts the count; `resetKey` restarts it too (the request changed). The main
// process checks again (`CARD_TOO_RECENT`, `WINDOW_NOT_FOCUSED`); this only makes the wait visible.
/** `permission-card.approve-delay`. */
export const APPROVE_DELAY_MS = 700;
const VISIBLE_RATIO = 0.5;

export type GuardState = 'locked' | 'unfocused' | 'ready';

function windowHasFocus(): boolean {
  return typeof document === 'undefined' ? true : document.hasFocus();
}

/** Whether the app window is focused (`focus` / `blur` of the window). */
export function useWindowFocused(): boolean {
  const [focused, setFocused] = useState(windowHasFocus);
  useEffect(() => {
    const on = (): void => {
      setFocused(true);
    };
    const off = (): void => {
      setFocused(false);
    };
    window.addEventListener('focus', on);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('focus', on);
      window.removeEventListener('blur', off);
    };
  }, []);
  return focused;
}

/** True while at least half of the element is on screen. Without `IntersectionObserver` (tests) it counts as visible. */
function useHalfVisible(ref: RefObject<HTMLElement | null>, enabled: boolean): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const node = ref.current;
    if (!enabled || node === null || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1];
        if (last) setVisible(last.intersectionRatio >= VISIBLE_RATIO);
      },
      { threshold: [0, VISIBLE_RATIO, 1] },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [ref, enabled]);
  return visible;
}

export function useApproveGuard(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  resetKey: number,
): GuardState {
  const focused = useWindowFocused();
  const visible = useHalfVisible(ref, active);
  const [unlocked, setUnlocked] = useState<{ readonly key: number } | null>(null);

  useEffect(() => {
    if (!active || !focused || !visible) {
      const clear = window.setTimeout(() => {
        setUnlocked(null);
      }, 0);
      return () => {
        window.clearTimeout(clear);
      };
    }
    const timer = window.setTimeout(() => {
      setUnlocked({ key: resetKey });
    }, APPROVE_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [active, focused, visible, resetKey]);

  if (!focused) return 'unfocused';
  return unlocked?.key === resetKey && visible ? 'ready' : 'locked';
}
