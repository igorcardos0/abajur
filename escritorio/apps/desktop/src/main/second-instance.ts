// What the main does when a second instance of the app is started (`second-instance` event). Pure decision plus a
// small handler over a window-like object, so it is testable without Electron.
//
// The first instance keeps running and must show its window to the user, with one exception (request O2-IN-04 §3):
// the hidden test window (`ESCRITORIO_TEST_HIDE_WINDOW`, created with `show: false`) must never be brought to the
// front, or a stray second process during an automated run would pop a window up on a machine in use.

export type SecondInstanceAction = 'ignore' | 'focus' | 'restore_and_focus';

export interface SecondInstanceWindowState {
  /** `BrowserWindow.isVisible()`. Electron reports `false` for a minimized window on Windows. */
  readonly visible: boolean;
  /** `BrowserWindow.isMinimized()`. */
  readonly minimized: boolean;
}

/**
 * - hidden (not visible and not minimized): `ignore`. This is the test window, or a window the app never showed;
 * - minimized: `restore_and_focus` (a minimized window counts as not visible for `isVisible()`, but the user has it
 *   in the taskbar and expects the second launch to bring it back);
 * - otherwise: `focus`.
 */
export function secondInstanceAction(state: SecondInstanceWindowState): SecondInstanceAction {
  if (state.minimized) return 'restore_and_focus';
  return state.visible ? 'focus' : 'ignore';
}

/** The slice of `BrowserWindow` the handler uses. */
export interface SecondInstanceWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  isMinimized(): boolean;
  restore(): void;
  focus(): void;
}

/** Handler of `app.on('second-instance')`. Returns what it did (for tests and logs). */
export function handleSecondInstance(
  window: SecondInstanceWindow | undefined,
): SecondInstanceAction | 'no_window' {
  if (window === undefined || window.isDestroyed()) return 'no_window';
  const action = secondInstanceAction({
    visible: window.isVisible(),
    minimized: window.isMinimized(),
  });
  if (action === 'ignore') return action;
  if (action === 'restore_and_focus') window.restore();
  window.focus();
  return action;
}
