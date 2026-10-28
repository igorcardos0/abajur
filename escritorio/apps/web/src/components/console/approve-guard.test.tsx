// The 700 ms guard of the approve buttons (SR-077, REC-13) on a controlled clock (QA-111): no real waiting, so the count
// cannot be thrown off by a busy machine. The literal 700 is pinned on purpose (QA-112: a rule with a number has a test that
// fails when the number changes).
import { act, renderHook } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { APPROVE_DELAY_MS, useApproveGuard } from './approve-guard';

type Callback = IntersectionObserverCallback;
let observers: Callback[] = [];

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

function mount(active = true, resetKey = 0) {
  return renderHook(
    ({ on, key }: { on: boolean; key: number }) => {
      const ref = useRef<HTMLElement | null>(document.createElement('div'));
      return useApproveGuard(ref, on, key);
    },
    { initialProps: { on: active, key: resetKey } },
  );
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
