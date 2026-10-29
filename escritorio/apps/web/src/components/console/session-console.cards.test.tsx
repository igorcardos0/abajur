import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { problem } from '@escritorio/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderTree } from '@/components/confirm/test-support';
import { t } from '@/lib/i18n';
import { seriousViolations } from '@/test/axe';

import { SessionConsole } from './session-console';
import {
  answerUntilPermissions,
  card,
  cleanConsoleTest,
  hostedWorld,
  prepareConsoleTest,
  unlocked,
} from './test-support';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

beforeEach(prepareConsoleTest);
afterEach(cleanConsoleTest);

const BASH = 'O Bash quer rodar um comando';

/** A hosted world already at the first permission card (the question and the plan answered through the API). */
async function atBash(options: Parameters<typeof hostedWorld>[0] = {}) {
  const world = await hostedWorld(options);
  await answerUntilPermissions(world.api, world.sessionId);
  const view = renderTree(world.api, <SessionConsole sessionId={world.sessionId} />);
  const bash = await card(BASH);
  return { ...world, view, bash };
}

describe('PermissionCard: the guard (SR-077, REC-13)', { timeout: 40_000 }, () => {
  it('locks the two approvals for 700 ms, says why, and keeps "Negar" available', async () => {
    const { bash } = await atBash();
    const once = within(bash).getByRole('button', { name: t('console.permission.approve-once') });
    const session = within(bash).getByRole('button', {
      name: t('console.permission.approve-session'),
    });
    expect(once).toHaveAttribute('aria-disabled', 'true');
    expect(session).toHaveAttribute('aria-disabled', 'true');
    expect(
      within(bash).getByRole('button', { name: t('console.permission.deny') }),
    ).not.toHaveAttribute('aria-disabled');
    expect(within(bash).getByText(t('console.permission.guard'))).toBeInTheDocument();
    expect(once).toHaveAttribute('aria-describedby');
    await unlocked(once);
    expect(within(bash).queryByText(t('console.permission.guard'))).not.toBeInTheDocument();
  });

  it('a window without focus keeps the approvals locked and says to come back', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const { bash } = await atBash();
    expect(await within(bash).findByText(t('console.permission.unfocused'))).toBeInTheDocument();
    // How long it stays locked is pinned on a controlled clock in approve-guard.test.tsx (QA-111); here, the wiring.
    expect(
      within(bash).getByRole('button', { name: t('console.permission.approve-once') }),
    ).toHaveAttribute('aria-disabled', 'true');
    // Back in the window: the count starts again.
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await unlocked(
      within(bash).getByRole('button', { name: t('console.permission.approve-once') }),
    );
  });

  it('scrolling the card out of view restarts the count', async () => {
    const observers: { callback: IntersectionObserverCallback }[] = [];
    class FakeObserver {
      constructor(callback: IntersectionObserverCallback) {
        observers.push({ callback });
      }
      observe() {
        // Nothing is on screen until the test says so.
      }
      disconnect() {
        // Nothing to release.
      }
      unobserve() {
        // Nothing to release.
      }
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    try {
      const { bash } = await atBash();
      const once = within(bash).getByRole('button', { name: t('console.permission.approve-once') });
      const ratio = (value: number) => {
        act(() => {
          for (const { callback } of observers) {
            callback(
              [{ intersectionRatio: value } as IntersectionObserverEntry],
              {} as IntersectionObserver,
            );
          }
        });
      };
      // The timing (out of view before 700 ms restarts the count) is pinned on a controlled clock in approve-guard.test.tsx
      // (QA-111); here, the wiring of the card to the observer, with no real waiting to race against.
      ratio(0.9);
      await unlocked(once);
      ratio(0.2);
      await waitFor(() => {
        expect(once).toHaveAttribute('aria-disabled', 'true');
      });
      ratio(0.9);
      await unlocked(once);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('no keyboard shortcut approves; Enter only activates the button that has the focus', async () => {
    const { api, bash } = await atBash();
    const answer = vi.spyOn(api, 'answerPermission');
    const once = within(bash).getByRole('button', { name: t('console.permission.approve-once') });
    await unlocked(once);
    // The card title takes the focus when it is opened from the pending list, never an approve button.
    await userEvent.click(screen.getByRole('button', { name: /Bash · UI/ }));
    const title = within(bash).getByRole('heading', { name: BASH });
    await waitFor(() => {
      expect(title).toHaveFocus();
    });
    for (const keys of [
      '{Enter}',
      '{Control>}{Enter}{/Control}',
      ' ',
      'y',
      'a',
      '{Shift>}{Enter}{/Shift}',
    ]) {
      await userEvent.keyboard(keys);
    }
    fireEvent.keyDown(bash, { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'a', altKey: true });
    expect(answer).not.toHaveBeenCalled();
    expect(bash).toHaveAttribute('data-state', 'pending');
  });

  it('sends the hash of what was shown and the tool use id of the request', async () => {
    const { api, bash, sessionId } = await atBash();
    const answer = vi.spyOn(api, 'answerPermission');
    const pending = await api.listPendingInteractions({ sessionId });
    const item = pending.ok ? pending.data.items[0] : undefined;
    const once = within(bash).getByRole('button', { name: t('console.permission.approve-once') });
    await unlocked(once);
    await userEvent.click(once);
    await waitFor(() => {
      expect(answer).toHaveBeenCalledTimes(1);
    });
    expect(answer).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId,
        requestId: item?.requestId,
        toolUseId: item?.toolUseId,
        inputSha256: item?.inputSha256,
        decision: 'allow_once',
      }),
    );
  });
});

describe('PermissionCard: what the main process refuses', { timeout: 40_000 }, () => {
  async function refuse(code: Parameters<typeof problem>[0]) {
    const world = await atBash();
    vi.spyOn(world.api, 'answerPermission').mockResolvedValueOnce({
      ok: false,
      error: problem(code),
    });
    const once = within(world.bash).getByRole('button', {
      name: t('console.permission.approve-once'),
    });
    await unlocked(once);
    await userEvent.click(once);
    return world;
  }

  it('CARD_TOO_RECENT: explains, keeps the card pending and restarts the guard', async () => {
    const { bash } = await refuse('CARD_TOO_RECENT');
    expect(await screen.findByText(t('errors.card-too-recent'))).toBeInTheDocument();
    expect(bash).toHaveAttribute('data-state', 'pending');
    await waitFor(() => {
      expect(
        within(bash).getByRole('button', { name: t('console.permission.approve-once') }),
      ).toHaveAttribute('aria-disabled', 'true');
    });
    await unlocked(
      within(bash).getByRole('button', { name: t('console.permission.approve-once') }),
    );
  });

  it('WINDOW_NOT_FOCUSED: tells the user to come back to the window, the request is not consumed and the button comes back', async () => {
    const { bash } = await refuse('WINDOW_NOT_FOCUSED');
    expect(await screen.findByText(t('errors.window-not-focused'))).toBeInTheDocument();
    expect(bash).toHaveAttribute('data-state', 'pending');
    await unlocked(
      within(bash).getByRole('button', { name: t('console.permission.approve-once') }),
    );
    expect(
      within(bash).getByRole('button', { name: t('console.permission.deny') }),
    ).not.toHaveAttribute('aria-disabled');
  });

  it('CONFLICT on "Aprovar para esta sessão" (the host has no rule after all): says so in words, never "Conflito com o estado atual", and keeps the other two answers', async () => {
    const world = await atBash();
    vi.spyOn(world.api, 'answerPermission').mockResolvedValueOnce({
      ok: false,
      error: problem('CONFLICT'),
    });
    const forSession = within(world.bash).getByRole('button', {
      name: t('console.permission.approve-session'),
    });
    await unlocked(forSession);
    await userEvent.click(forSession);
    expect(await screen.findByText(t('console.permission.no-rule.title'))).toBeInTheDocument();
    expect(screen.getByText(t('console.permission.no-rule'))).toBeInTheDocument();
    expect(screen.queryByText(problem('CONFLICT').title)).toBeNull();
    expect(screen.queryByText(/Conflito/)).toBeNull();
    expect(world.bash).toHaveAttribute('data-state', 'pending');
    expect(screen.queryByRole('dialog')).toBeNull();
    // The card stops offering the session: "Aprovar só desta vez" and "Negar" are there for the user to decide, and the
    // focus goes back to the title (never to the other approval).
    await waitFor(() => {
      expect(
        within(world.bash).queryByRole('button', { name: t('console.permission.approve-session') }),
      ).toBeNull();
    });
    expect(within(world.bash).queryByText(/sem perguntar de novo/)).toBeNull();
    expect(within(world.bash).getByRole('heading', { name: BASH })).toHaveFocus();
    const once = within(world.bash).getByRole('button', {
      name: t('console.permission.approve-once'),
    });
    await unlocked(once);
    expect(
      within(world.bash).getByRole('button', { name: t('console.permission.deny') }),
    ).not.toHaveAttribute('aria-disabled');
  });

  it('CONFLICT on another answer is the generic "algo mudou" and keeps the card too', async () => {
    const { bash } = await refuse('CONFLICT');
    expect(await screen.findByText(t('errors.conflict'))).toBeInTheDocument();
    expect(screen.queryByText(t('console.permission.no-rule'))).toBeNull();
    expect(bash).toHaveAttribute('data-state', 'pending');
  });

  it('RATE_LIMITED: shows the refusal as a toast and keeps the card', async () => {
    const { bash } = await refuse('RATE_LIMITED');
    expect(await screen.findByText(t('errors.rate-limited'))).toBeInTheDocument();
    expect(bash).toHaveAttribute('data-state', 'pending');
  });

  it('INPUT_HASH_MISMATCH: reloads the request, says it changed and locks the approvals again', async () => {
    const { bash } = await refuse('INPUT_HASH_MISMATCH');
    expect(await within(bash).findByText(t('console.permission.changed'))).toBeInTheDocument();
    expect(bash).toHaveAttribute('data-state', 'pending');
    expect(
      within(bash).getByRole('button', { name: t('console.permission.approve-once') }),
    ).toHaveAttribute('aria-disabled', 'true');
  });

  it('REQUEST_ALREADY_ANSWERED: the card shows the real state', async () => {
    const { bash } = await refuse('REQUEST_ALREADY_ANSWERED');
    await waitFor(() => {
      expect(bash).toHaveTextContent(t('console.permission.already-answered'));
    });
    expect(bash).toHaveAttribute('data-state', 'resolved');
  });

  it('REQUEST_EXPIRED: the card says it expired and has no actions', async () => {
    const { bash } = await refuse('REQUEST_EXPIRED');
    await waitFor(() => {
      expect(bash).toHaveTextContent(t('console.permission.closed.expired'));
    });
    expect(
      within(bash).queryByRole('button', { name: t('console.permission.approve-once') }),
    ).toBeNull();
  });
});

describe(
  'Console: the end of a request that this window did not decide',
  { timeout: 40_000 },
  () => {
    it('stopping the session closes the pending cards with "A sessão terminou antes da resposta."', async () => {
      const { api, sessionId } = await hostedWorld();
      renderTree(api, <SessionConsole sessionId={sessionId} />);
      const questions = await card(t('console.question.title'));
      await userEvent.click(screen.getByRole('button', { name: t('console.stop') }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(t('confirm.c8.detail.hosted'))).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.c8.action') }));
      await waitFor(() => {
        expect(questions).toHaveTextContent(t('console.permission.session-closed'));
      });
      expect(
        await screen.findByText(t('console.ended'), {}, { timeout: 5_000 }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: t('console.composer.label') })).toBeNull();
    });

    it('a request that expires or is aborted by the agent shows its own sentence', async () => {
      const listeners: ((payload: unknown) => void)[] = [];
      const { api, sessionId } = await hostedWorld();
      const original = api.onInteractionResolved.bind(api);
      vi.spyOn(api, 'onInteractionResolved').mockImplementation((listener) => {
        listeners.push(listener as (payload: unknown) => void);
        return original(listener);
      });
      renderTree(api, <SessionConsole sessionId={sessionId} />);
      const questions = await card(t('console.question.title'));
      const pending = await api.listPendingInteractions({ sessionId });
      const item = pending.ok ? pending.data.items[0] : undefined;
      act(() => {
        for (const listener of listeners)
          listener({ requestId: item?.requestId, sessionId, outcome: 'aborted' });
      });
      await waitFor(() => {
        expect(questions).toHaveTextContent(t('console.permission.closed.aborted'));
      });
    });
  },
);

describe('ModeIndicator: the permission mode of the session (SR-114)', { timeout: 40_000 }, () => {
  it('always says the mode, the settings and the access; the menu has the 5 modes and never the mode that skips permissions', async () => {
    const { api, sessionId } = await hostedWorld();
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    const status = await screen.findByText(
      t('console.mode.label', { modo: 'Padrão', efeito: t('console.mode.default.effect') }),
    );
    expect(status.closest('[role="status"]')).toHaveTextContent(t('console.project-settings.off'));
    expect(status.closest('[role="status"]')).toHaveTextContent(t('console.access.login'));
    await userEvent.click(
      screen.getByRole('button', { name: new RegExp(t('console.mode.change')) }),
    );
    const items = await screen.findAllByRole('menuitem');
    expect(items).toHaveLength(5);
    expect(items.map((i) => i.textContent).join(' ')).not.toMatch(/bypass/i);
  });

  it('raising the mode asks the Windows dialog (C3); cancelling keeps the mode, confirming marks it permissive', async () => {
    const { api, sessionId } = await hostedWorld();
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    await screen.findByText(/^Modo: Padrão/);
    await userEvent.click(
      screen.getByRole('button', { name: new RegExp(t('console.mode.change')) }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: /Automático/ }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(t('confirm.c3.message', { modo: 'Automático' })),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.cancel') }));
    expect(
      await screen.findByText(t('console.mode.cancelled', { modo: 'Padrão' })),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Modo: Padrão/)).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: new RegExp(t('console.mode.change')) }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: /Automático/ }));
    const again = await screen.findByRole('dialog');
    await userEvent.click(
      within(again).getByRole('button', { name: t('confirm.c3.action', { modo: 'Automático' }) }),
    );
    const indicator = await screen.findByText(/^Modo: Automático/);
    expect(indicator.closest('[data-style]')).toHaveAttribute('data-style', 'permissive');
    expect(
      await screen.findByText(t('console.mode.applied', { modo: 'Automático' })),
    ).toBeInTheDocument();
  });

  it('lowering the mode applies at once, with no dialog', async () => {
    const { api, sessionId } = await hostedWorld();
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    await screen.findByText(/^Modo: Padrão/);
    await userEvent.click(
      screen.getByRole('button', { name: new RegExp(t('console.mode.change')) }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: /Planejar/ }));
    expect(await screen.findByText(/^Modo: Planejar/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Console: errors and axe', { timeout: 40_000 }, () => {
  it('HOST_UNAVAILABLE on the pending list shows the host-down error with "Tentar de novo"', async () => {
    const { api, sessionId } = await hostedWorld({
      scenario: { failMethod: { listPendingInteractions: { code: 'HOST_UNAVAILABLE', times: 2 } } },
    });
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    expect(await screen.findByText(new RegExp(t('console.host-down.title')))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await card(t('console.question.title'))).toBeInTheDocument();
  });

  it('has no serious or critical axe violations with the permission card open', async () => {
    const { view } = await atBash();
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});
