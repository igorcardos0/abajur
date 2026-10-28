import { describe, expect, it } from 'vitest';

import {
  handleSecondInstance,
  secondInstanceAction,
  type SecondInstanceWindow,
} from './second-instance.ts';

function fakeWindow(state: {
  visible: boolean;
  minimized: boolean;
  destroyed?: boolean;
}): SecondInstanceWindow & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    isDestroyed: () => state.destroyed ?? false,
    isVisible: () => state.visible,
    isMinimized: () => state.minimized,
    restore: () => {
      calls.push('restore');
    },
    focus: () => {
      calls.push('focus');
    },
  };
}

describe('secondInstanceAction', () => {
  it('ignores a hidden window (the test window is never brought to the front)', () => {
    expect(secondInstanceAction({ visible: false, minimized: false })).toBe('ignore');
  });

  it('focuses a visible window', () => {
    expect(secondInstanceAction({ visible: true, minimized: false })).toBe('focus');
  });

  it('restores a minimized window (Electron reports it as not visible on Windows)', () => {
    expect(secondInstanceAction({ visible: false, minimized: true })).toBe('restore_and_focus');
    expect(secondInstanceAction({ visible: true, minimized: true })).toBe('restore_and_focus');
  });
});

describe('handleSecondInstance', () => {
  it('does nothing at all to a hidden window: no restore, no focus', () => {
    const window = fakeWindow({ visible: false, minimized: false });
    expect(handleSecondInstance(window)).toBe('ignore');
    expect(window.calls).toEqual([]);
  });

  it('focuses a visible window without restoring it', () => {
    const window = fakeWindow({ visible: true, minimized: false });
    expect(handleSecondInstance(window)).toBe('focus');
    expect(window.calls).toEqual(['focus']);
  });

  it('restores and then focuses a minimized window', () => {
    const window = fakeWindow({ visible: false, minimized: true });
    expect(handleSecondInstance(window)).toBe('restore_and_focus');
    expect(window.calls).toEqual(['restore', 'focus']);
  });

  it('tolerates a missing or destroyed window', () => {
    expect(handleSecondInstance(undefined)).toBe('no_window');
    const destroyed = fakeWindow({ visible: true, minimized: false, destroyed: true });
    expect(handleSecondInstance(destroyed)).toBe('no_window');
    expect(destroyed.calls).toEqual([]);
  });
});
