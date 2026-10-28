// NotificationBridge (O2-FE-02, docs/design/ux/notificacoes.md): toast only with focus, routing to the Console or the
// Escritório by the origin of the session (`getSession`) and the `subkind` of the notification, and the vanished session.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { problem } from '@escritorio/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { emit, ipcState, resetIpc } from '@/components/shell/test-support';
import { seriousViolations } from '@/test/axe';

import { NotificationBridge } from './notification-bridge';
import { ToastProvider } from './toast';

vi.mock('@/lib/ipc', async () => (await import('@/components/shell/test-support')).ipcModuleMock);

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

beforeEach(() => {
  resetIpc();
  push.mockClear();
  vi.restoreAllMocks();
});

const notification = {
  notificationId: '0192f0c0-0000-7000-8000-0000000000aa',
  kind: 'needs_you',
  sessionId: 'sess-a',
  title: 'loja',
  body: 'O Lead de Design (Design) precisa de você: uma permissão.',
  createdAt: new Date().toISOString(),
};

/** What `getSession` answers for `sess-a`. */
function answerSession(origin: 'hosted' | 'external', needsAttention = false) {
  ipcState.api.getSession?.mockResolvedValue({
    ok: true,
    data: { sessionId: 'sess-a', origin, needsAttention },
  });
}

function mount() {
  return render(
    <ToastProvider>
      <NotificationBridge />
    </ToastProvider>,
  );
}

describe('NotificationBridge', () => {
  it('shows a toast with focus and opens the session from its action', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    answerSession('external');
    const { container } = mount();
    emit('onNotification', notification);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'O Lead de Design (Design) precisa de você',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/sessao/?id=sess-a');
    });
    expect(ipcState.api.getSession).toHaveBeenCalledWith({ sessionId: 'sess-a' });
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('does nothing without focus: the Windows notification is the main process job', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    mount();
    emit('onNotification', notification);
    expect(screen.queryByRole('button', { name: 'Abrir' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does nothing when the window is hidden even if it kept the focus flag', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    mount();
    emit('onNotification', notification);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(['permission', 'question', 'plan'] as const)(
    'opens the Console of a hosted session for a %s notification',
    async (subkind) => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      answerSession('hosted');
      mount();
      emit('onNotification', { ...notification, subkind });
      fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
      await waitFor(() => {
        expect(push).toHaveBeenCalledWith('/sessao/?id=sess-a&aba=console');
      });
    },
  );

  it.each(['blocked', 'repeated', 'session', 'expired'] as const)(
    'opens the Escritório of a hosted session for a %s notification',
    async (subkind) => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      answerSession('hosted');
      mount();
      emit('onNotification', { ...notification, kind: 'error', subkind });
      fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
      await waitFor(() => {
        expect(push).toHaveBeenCalledWith('/sessao/?id=sess-a');
      });
    },
  );

  it('opens the Escritório of an external session even for a permission', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    answerSession('external');
    mount();
    emit('onNotification', { ...notification, subkind: 'permission' });
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/sessao/?id=sess-a');
    });
  });

  it('an older main with no subkind still sends a hosted "precisa de você" to the Console', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    answerSession('hosted');
    mount();
    emit('onNotification', notification);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/sessao/?id=sess-a&aba=console');
    });
  });

  it('a clicked Windows notification (onOpenSession) uses what the last notification of that session was about', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    answerSession('hosted');
    mount();
    // No focus: no toast, but the bridge remembers what it was about.
    emit('onNotification', { ...notification, subkind: 'question' });
    emit('onOpenSession', { sessionId: 'sess-a' });
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/sessao/?id=sess-a&aba=console');
    });
  });

  it('onOpenSession of a session nobody notified about: Console only when it is hosted and waiting', async () => {
    mount();
    answerSession('hosted', true);
    emit('onOpenSession', { sessionId: 'sess-a' });
    await waitFor(() => {
      expect(push).toHaveBeenLastCalledWith('/sessao/?id=sess-a&aba=console');
    });
    answerSession('hosted', false);
    emit('onOpenSession', { sessionId: 'sess-a' });
    await waitFor(() => {
      expect(push).toHaveBeenLastCalledWith('/sessao/?id=sess-a');
    });
  });

  it('a session that does not exist any more opens the Prédio with the "session-gone" toast', async () => {
    ipcState.api.getSession?.mockResolvedValue({
      ok: false,
      error: problem('SESSION_NOT_FOUND'),
    });
    mount();
    emit('onOpenSession', { sessionId: 'sess-z' });
    expect(await screen.findByText('Esta sessão não existe mais.')).toBeInTheDocument();
    expect(push).toHaveBeenCalledWith('/');
    expect(push).not.toHaveBeenCalledWith(expect.stringContaining('sess-z'));
  });

  it('any other failure of getSession lets the session screen show its own error', async () => {
    ipcState.api.getSession?.mockResolvedValue({ ok: false, error: problem('HOST_UNAVAILABLE') });
    mount();
    emit('onOpenSession', { sessionId: 'sess-z' });
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/sessao/?id=sess-z');
    });
    expect(screen.queryByText('Esta sessão não existe mais.')).toBeNull();
  });

  it('plays no sound of its own: systemSound is the main process business', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const audio = vi.fn();
    vi.stubGlobal('Audio', audio);
    vi.stubGlobal('AudioContext', audio);
    mount();
    emit('onNotification', { ...notification, systemSound: false });
    emit('onNotification', { ...notification, notificationId: 'b', systemSound: true });
    expect(audio).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
