'use client';

import { useEffect, useState, type RefObject } from 'react';

// ApproveGuard (docs/design/ux/console-sessao.md section 9.2, SR-077, REC-13): the buttons that approve only unlock after the
// card has been on screen for `permission-card.approve-delay` (700 ms) with the app window in focus. "On screen" is half of
// the card OR half of its action row (the buttons that answer, where the click lands). The action row is what makes a tall
// card work: a card taller than twice the visible part of the console (four questions, a long diff) can never have half of
// itself on screen, and it used to stay locked forever (bug of the installed app, 2026-10-28). Scrolling both out of view,
// or losing the window focus, restarts the count; `resetKey` restarts it too (the request changed). The main process checks
// again (`CARD_TOO_RECENT`, `WINDOW_NOT_FOCUSED`); this only makes the wait visible.
/** `permission-card.approve-delay`. */
export const APPROVE_DELAY_MS = 700;
/** Share of the card, or of its action row, that has to be on screen. */
export const VISIBLE_RATIO = 0.5;

export type GuardState = 'locked' | 'unfocused' | 'ready';

/** What the guard watches. */
export interface GuardTargets {
  /** The whole card. */
  readonly card: RefObject<HTMLElement | null>;
  /** The row of the buttons that answer the card. */
  readonly actions: RefObject<HTMLElement | null>;
}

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

/**
 * True while half of the card or half of its action row is on screen. Each element has its own observer, so every reading
 * belongs to its element; an element that has not reported yet counts neither way. With no reading at all (no
 * `IntersectionObserver`, as in jsdom, or a window that is never painted) the card counts as visible, as it always did.
 */
function useOnScreen({ card, actions }: GuardTargets, enabled: boolean): boolean {
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === 'undefined') return;
    const nodes = [card.current, actions.current].filter(
      (node): node is HTMLElement => node !== null,
    );
    const readings = new Map<HTMLElement, boolean>();
    const observers = nodes.map((node) => {
      const observer = new IntersectionObserver(
        (entries) => {
          const last = entries[entries.length - 1];
          if (last === undefined) return;
          readings.set(node, last.intersectionRatio >= VISIBLE_RATIO);
          setOnScreen([...readings.values()].some(Boolean));
        },
        { threshold: [0, VISIBLE_RATIO, 1] },
      );
      observer.observe(node);
      return observer;
    });
    return () => {
      for (const observer of observers) observer.disconnect();
    };
  }, [card, actions, enabled]);
  return onScreen;
}

export function useApproveGuard(
  targets: GuardTargets,
  active: boolean,
  resetKey: number,
): GuardState {
  const focused = useWindowFocused();
  const visible = useOnScreen(targets, active);
  const [unlocked, setUnlocked] = useState<{ readonly key: number } | null>(null);

  // One count per uninterrupted stretch of "active, focused and on screen". Whatever ends the stretch (hidden, blurred,
  // answered, a new `resetKey`) runs the cleanup, which drops the unlock right there: a card hidden and shown again in the
  // same tick counts its 700 ms again (a deferred clear could be cancelled by the next stretch and leave the old unlock).
  useEffect(() => {
    if (!active || !focused || !visible) return;
    const timer = window.setTimeout(() => {
      setUnlocked({ key: resetKey });
    }, APPROVE_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      setUnlocked(null);
    };
  }, [active, focused, visible, resetKey]);

  if (!focused) return 'unfocused';
  return unlocked?.key === resetKey && visible ? 'ready' : 'locked';
}
