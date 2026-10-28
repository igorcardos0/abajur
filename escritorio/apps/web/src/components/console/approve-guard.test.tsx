// The 700 ms guard of the approve buttons (SR-077, REC-13) on a controlled clock (QA-111): no real waiting, so the count
// cannot be thrown off by a busy machine. The literal 700 is pinned on purpose (QA-112: a rule with a number has a test that
// fails when the number changes). The second block measures like a browser (src/test/viewport.ts): a card taller than
// twice the viewport, the bug of the installed app (2026-10-28, four questions: "Enviar respostas" never unlocked).
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ViewportModel } from '@/test/viewport';

import {
  APPROVE_DELAY_MS,
  VISIBLE_RATIO,
  useApproveGuard,
  type GuardTargets,
} from './approve-guard';

type Callback = IntersectionObserverCallback;
let observers: Callback[] = [];

/** Reports only when the test says so, the same ratio to every observer (card and button row alike). */
class FakeObserver {
  private readonly callback: Callback;
  constructor(callback: Callback) {
    this.callback = callback;
    observers.push(callback);
  }
  observe() {
    // Visibility only changes when the test says so.
  }
  disconnect() {
    observers = observers.filter((c) => c !== this.callback);
  }
  unobserve() {
    // Nothing to release.
  }
}

function ratio(value: number): void {
  act(() => {
    for (const callback of observers) {
      callback(
        [{ intersectionRatio: value } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    }
  });
}

function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function targetsOf(card: HTMLElement, actions: HTMLElement): GuardTargets {
  return { card: { current: card }, actions: { current: actions } };
}

function mount(active = true, resetKey = 0, targets = targetsOf(div(), div())) {
  return renderHook(
    ({ on, key }: { on: boolean; key: number }) => useApproveGuard(targets, on, key),
    {
      initialProps: { on: active, key: resetKey },
    },
  );
}

function div(): HTMLElement {
  return document.createElement('div');
}

beforeEach(() => {
  observers = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useApproveGuard', () => {
  it('waits exactly 700 ms: locked at 699, ready at 700', () => {
    expect(APPROVE_DELAY_MS).toBe(700);
    expect(VISIBLE_RATIO).toBe(0.5);
    const { result } = mount();
    expect(result.current).toBe('locked');
    advance(699);
    expect(result.current).toBe('locked');
    advance(1);
    expect(result.current).toBe('ready');
  });

  it('scrolling the card out of view before 700 ms restarts the count', () => {
    const { result } = mount();
    advance(400);
    ratio(0.2);
    advance(600);
    expect(result.current).toBe('locked');
    ratio(0.9);
    advance(699);
    expect(result.current).toBe('locked');
    advance(1);
    expect(result.current).toBe('ready');
  });

  it('a window without focus stays "unfocused" however long it waits; back in focus the count starts again', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const { result } = mount();
    advance(10_000);
    expect(result.current).toBe('unfocused');
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(result.current).toBe('locked');
    advance(699);
    expect(result.current).toBe('locked');
    advance(1);
    expect(result.current).toBe('ready');
  });

  it('a new request (resetKey) locks again for 700 ms', () => {
    const { result, rerender } = mount(true, 1);
    advance(700);
    expect(result.current).toBe('ready');
    rerender({ on: true, key: 2 });
    expect(result.current).toBe('locked');
    advance(700);
    expect(result.current).toBe('ready');
  });
});

describe('useApproveGuard: what counts as on screen (measured like a browser)', () => {
  const VIEWPORT = 800;
  let viewport: ViewportModel;

  beforeEach(() => {
    viewport = new ViewportModel(VIEWPORT);
    vi.stubGlobal('IntersectionObserver', viewport.observerClass());
  });

  /** A card of `height` px at the top of the page with its 48 px button row at the bottom. */
  function tallCard(height: number) {
    const card = div();
    const actions = div();
    viewport.place(card, 0, height);
    viewport.place(actions, height - 56, 48);
    return { card, actions, targets: targetsOf(card, actions) };
  }

  it('a card three times the viewport unlocks 700 ms after its button row comes on screen, and not before', () => {
    const { card, actions, targets } = tallCard(VIEWPORT * 3);
    const { result } = mount(true, 0, targets);
    // Never more than a third of the card fits: by the old rule ("half of the card") it was locked forever.
    expect(viewport.ratio(card)).toBeLessThan(VISIBLE_RATIO);
    advance(10_000);
    expect(result.current).toBe('locked');

    act(() => {
      viewport.scrollTo(VIEWPORT * 2);
    });
    expect(viewport.ratio(card)).toBeLessThan(VISIBLE_RATIO);
    expect(viewport.ratio(actions)).toBe(1);
    expect(result.current).toBe('locked');
    advance(699);
    expect(result.current).toBe('locked');
    advance(1);
    expect(result.current).toBe('ready');
  });

  it('scrolling the button row away again locks the card and the count starts over', () => {
    const { targets } = tallCard(VIEWPORT * 3);
    const { result } = mount(true, 0, targets);
    act(() => {
      viewport.scrollTo(VIEWPORT * 2);
    });
    advance(700);
    expect(result.current).toBe('ready');
    act(() => {
      viewport.scrollTo(0);
    });
    expect(result.current).toBe('locked');
    act(() => {
      viewport.scrollTo(VIEWPORT * 2);
    });
    advance(699);
    expect(result.current).toBe('locked');
    advance(1);
    expect(result.current).toBe('ready');
  });

  it('half of the button row is enough; less than half is not', () => {
    const { targets } = tallCard(VIEWPORT * 3);
    const { result } = mount(true, 0, targets);
    // The row spans 2344..2392 in the page: with the viewport ending at 2370 a little more than half of it shows.
    act(() => {
      viewport.scrollTo(2370 - VIEWPORT);
    });
    advance(700);
    expect(result.current).toBe('ready');
    // Ending at 2360, only 16 of its 48 px show.
    act(() => {
      viewport.scrollTo(2360 - VIEWPORT);
    });
    expect(result.current).toBe('locked');
    advance(10_000);
    expect(result.current).toBe('locked');
  });

  it('a short card still unlocks with half of itself on screen, even with the buttons just below the fold', () => {
    const card = div();
    const actions = div();
    viewport.place(card, 300, 600); // 500 of its 600 px on screen
    viewport.place(actions, 844, 48); // below the fold
    const { result } = mount(true, 0, targetsOf(card, actions));
    advance(700);
    expect(result.current).toBe('ready');
  });

  it('a card entirely off screen never unlocks', () => {
    const card = div();
    const actions = div();
    viewport.place(card, 5_000, 2_400);
    viewport.place(actions, 7_344, 48);
    const { result } = mount(true, 0, targetsOf(card, actions));
    advance(60_000);
    expect(result.current).toBe('locked');
  });

  it('the window focus still rules a tall card: unfocused stays locked with the buttons on screen', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const { targets } = tallCard(VIEWPORT * 3);
    const { result } = mount(true, 0, targets);
    act(() => {
      viewport.scrollTo(VIEWPORT * 2);
    });
    advance(10_000);
    expect(result.current).toBe('unfocused');
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    advance(699);
    expect(result.current).toBe('locked');
    advance(1);
    expect(result.current).toBe('ready');
  });

  it('an inactive guard watches nothing; it disconnects when the card is answered', () => {
    const { targets } = tallCard(VIEWPORT * 3);
    const { rerender } = mount(false, 0, targets);
    expect(viewport.connected).toBe(0);
    rerender({ on: true, key: 0 });
    expect(viewport.connected).toBe(2);
    rerender({ on: false, key: 0 });
    expect(viewport.connected).toBe(0);
  });
});
