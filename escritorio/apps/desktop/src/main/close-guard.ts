// Closing the main window with a hosted session in progress (USO-03, 2026-10-28). Closing the window ends the app, and
// the end of the app stops every hosted session (SR-095: pending cards are denied; the session cannot be resumed,
// QA-235). One click on the X used to lose the TechLead's session with no question. The UX defines no tray, so the
// close asks first, with a native confirmation (REC-13 rules: the action and "Cancelar", Cancelar the default, Enter and
// Esc cancel, no "do not ask again"): "Há uma sessão em andamento. Fechar vai encerrá-la." [Fechar] [Cancelar].
//
// Only the window close the user starts asks (the X, Alt+F4, the taskbar). A quit of the app itself (`before-quit`: the
// installer or the uninstaller closing it, an automated run) and the end of the Windows session (`query-session-end`
// / `session-end`) are never held. With no hosted session running, the window closes at once, as before.
// Electron is injected (window-like and app-like emitters), so the logic is unit-tested without Electron.

/** The slice of a `BrowserWindow` the guard uses. */
export interface GuardedWindow {
  on(event: 'close', listener: (event: { preventDefault(): void }) => void): unknown;
  on(event: 'query-session-end' | 'session-end', listener: () => void): unknown;
  close(): void;
  isDestroyed(): boolean;
}

/** The slice of `app` the guard uses. */
export interface GuardedApp {
  on(event: 'before-quit', listener: () => void): unknown;
}

export interface CloseGuardDeps {
  readonly window: GuardedWindow;
  readonly app: GuardedApp;
  /** How many hosted sessions are running or stopping now (0 when the host is not up). */
  readonly activeHostedSessions: () => number;
  /** The native confirmation; `true` = close anyway. A dialog that fails counts as "cancel". */
  readonly confirmClose: (count: number) => Promise<boolean>;
  /** Stable codes only. */
  readonly warn?: (code: string) => void;
}

export interface CloseGuard {
  /** Lets the next close go through without asking (tests, shutdown paths). */
  allow(): void;
  readonly asking: boolean;
}

export function attachCloseGuard(deps: CloseGuardDeps): CloseGuard {
  let allowed = false;
  let asking = false;
  const allow = (): void => {
    allowed = true;
  };
  deps.app.on('before-quit', allow);
  deps.window.on('query-session-end', allow);
  deps.window.on('session-end', allow);
  deps.window.on('close', (event) => {
    if (allowed) return;
    let count = 0;
    try {
      count = deps.activeHostedSessions();
    } catch {
      deps.warn?.('close_guard_count_failed');
      count = 0;
    }
    if (count <= 0) return;
    event.preventDefault();
    if (asking) return;
    asking = true;
    void deps
      .confirmClose(count)
      .catch(() => {
        deps.warn?.('close_guard_dialog_failed');
        return false;
      })
      .then((close) => {
        asking = false;
        if (!close || deps.window.isDestroyed()) return;
        allowed = true;
        deps.window.close();
      });
  });
  return {
    allow,
    get asking() {
      return asking;
    },
  };
}
