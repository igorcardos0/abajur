// USO-03: closing the window with a hosted session in progress asks first (native confirmation); a quit of the app or
// the end of the Windows session never waits for it; with no session the window closes at once.
import { describe, expect, it, vi } from 'vitest';

import { attachCloseGuard, type GuardedApp, type GuardedWindow } from './close-guard.ts';
import { c13CloseWithSessions } from './ipc/texts.ts';

type Listener = (...args: unknown[]) => void;

function fakes() {
  const windowListeners = new Map<string, Listener[]>();
  const appListeners = new Map<string, Listener[]>();
  let destroyed = false;
  const window = {
    on: (event: string, listener: Listener) => {
      windowListeners.set(event, [...(windowListeners.get(event) ?? []), listener]);
      return window;
    },
    close: vi.fn(() => {
      // Electron emits `close` again for the programmatic close.
      fire('close');
    }),
    isDestroyed: () => destroyed,
  };
  const app = {
    on: (event: string, listener: Listener) => {
      appListeners.set(event, [...(appListeners.get(event) ?? []), listener]);
      return app;
    },
  };
  const closed: boolean[] = [];
  /** Emits `close` like Electron; returns whether the close went on (not prevented). */
  function fire(event: string): boolean {
    if (event !== 'close') {
      for (const l of windowListeners.get(event) ?? []) l();
      return true;
    }
    let prevented = false;
    for (const l of windowListeners.get('close') ?? []) {
      l({
        preventDefault: () => {
          prevented = true;
        },
      });
    }
    closed.push(!prevented);
    return !prevented;
  }
  return {
    window: window as unknown as GuardedWindow,
    app: app as unknown as GuardedApp,
    close: window.close,
    fire,
    closed,
    quit: () => {
      for (const l of appListeners.get('before-quit') ?? []) l();
    },
    destroy: () => {
      destroyed = true;
    },
  };
}

describe('close guard (USO-03)', () => {
  it('without a hosted session the window closes at once, no dialog', () => {
    const f = fakes();
    const confirmClose = vi.fn(() => Promise.resolve(true));
    attachCloseGuard({ window: f.window, app: f.app, activeHostedSessions: () => 0, confirmClose });
    expect(f.fire('close')).toBe(true);
    expect(confirmClose).not.toHaveBeenCalled();
  });

  it('with a session: the close is held, the confirmation is asked; "Fechar" closes', async () => {
    const f = fakes();
    const confirmClose = vi.fn(() => Promise.resolve(true));
    attachCloseGuard({ window: f.window, app: f.app, activeHostedSessions: () => 1, confirmClose });
    expect(f.fire('close')).toBe(false);
    expect(confirmClose).toHaveBeenCalledWith(1);
    await vi.waitFor(() => {
      expect(f.close).toHaveBeenCalledTimes(1);
    });
    // The second close (after "Fechar") went through.
    expect(f.closed).toEqual([false, true]);
  });

  it('"Cancelar" keeps the window and the session; the next X asks again', async () => {
    const f = fakes();
    const confirmClose = vi.fn(() => Promise.resolve(false));
    attachCloseGuard({ window: f.window, app: f.app, activeHostedSessions: () => 2, confirmClose });
    expect(f.fire('close')).toBe(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(f.close).not.toHaveBeenCalled();
    expect(f.fire('close')).toBe(false);
    expect(confirmClose).toHaveBeenCalledTimes(2);
    expect(confirmClose).toHaveBeenLastCalledWith(2);
  });

  it('a second X while the dialog is open does not open another one', () => {
    const f = fakes();
    const confirmClose = vi.fn(() => new Promise<boolean>(() => undefined));
    attachCloseGuard({ window: f.window, app: f.app, activeHostedSessions: () => 1, confirmClose });
    f.fire('close');
    expect(f.fire('close')).toBe(false);
    expect(confirmClose).toHaveBeenCalledTimes(1);
  });

  it('a dialog that fails counts as "Cancelar" (nothing is closed)', async () => {
    const f = fakes();
    const warn = vi.fn();
    attachCloseGuard({
      window: f.window,
      app: f.app,
      activeHostedSessions: () => 1,
      confirmClose: () => Promise.reject(new Error('dialog failed')),
      warn,
    });
    f.fire('close');
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith('close_guard_dialog_failed');
    });
    expect(f.close).not.toHaveBeenCalled();
  });

  it('a quit of the app (installer, automated run) and the end of the Windows session are never held', () => {
    for (const how of ['quit', 'query-session-end', 'session-end'] as const) {
      const f = fakes();
      const confirmClose = vi.fn(() => Promise.resolve(false));
      attachCloseGuard({
        window: f.window,
        app: f.app,
        activeHostedSessions: () => 1,
        confirmClose,
      });
      if (how === 'quit') f.quit();
      else f.fire(how);
      expect(f.fire('close'), how).toBe(true);
      expect(confirmClose).not.toHaveBeenCalled();
    }
  });

  it('a count that throws lets the window close (the guard never traps the user)', () => {
    const f = fakes();
    attachCloseGuard({
      window: f.window,
      app: f.app,
      activeHostedSessions: () => {
        throw new Error('host gone');
      },
      confirmClose: () => Promise.resolve(false),
    });
    expect(f.fire('close')).toBe(true);
  });
});

describe('C13 text', () => {
  it('one session: the sentence of the task, Fechar as the action, a warning', () => {
    const t = c13CloseWithSessions({ count: 1 });
    expect(t.type).toBe('warning');
    expect(t.message).toBe('Há uma sessão em andamento. Fechar vai encerrá-la.');
    expect(t.action).toBe('Fechar');
    expect(t.detail).toContain('não pode ser retomada');
  });

  it('several sessions: plural', () => {
    expect(c13CloseWithSessions({ count: 3 }).message).toBe(
      'Há 3 sessões em andamento. Fechar vai encerrá-las.',
    );
  });
});
