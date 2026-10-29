// NotificationBridge (O2-FE-02, docs/design/ux/notificacoes.md): toast only with focus, routing to the Console or the
// Escritório by the origin of the session (`getSession`) and the `subkind` of the notification, and the vanished session.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { problem } from '@escritorio/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { emit, ipcState, resetIpc } from '@/components/shell/test-support';
import { rememberHostedFolder } from '@/lib/hosted-folders';
import { seriousViolations } from '@/test/axe';

import { isConsoleOpen, NotificationBridge } from './notification-bridge';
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
        expect(push).toHaveBeenCalledWith('/sessao/?id=sess-a&aba=console&foco=pedido');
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
      expect(push).toHaveBeenCalledWith('/sessao/?id=sess-a&aba=console&foco=pedido');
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
      expect(push).toHaveBeenCalledWith('/sessao/?id=sess-a&aba=console&foco=pedido');
    });
  });

  it('onOpenSession of a session nobody notified about: Console only when it is hosted and waiting', async () => {
    mount();
    answerSession('hosted', true);
    emit('onOpenSession', { sessionId: 'sess-a' });
    await waitFor(() => {
      expect(push).toHaveBeenLastCalledWith('/sessao/?id=sess-a&aba=console&foco=pedido');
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

  describe('one toast per session (USO-02)', () => {
    const pending = (n: number) =>
      ipcState.api.listPendingInteractions?.mockResolvedValue({
        ok: true,
        data: { items: Array.from({ length: n }, (_, i) => ({ requestId: `r${String(i)}` })) },
      });
    const resolved = { requestId: 'r0', sessionId: 'sess-a', outcome: 'answered' } as const;

    it('groups the requests of a session in one toast: the newest replaces the previous', () => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      mount();
      emit('onNotification', { ...notification, subkind: 'permission' });
      emit('onNotification', {
        ...notification,
        notificationId: 'b',
        subkind: 'permission',
        body: 'O TechLead precisa de você: aprovar o plano.',
      });
      emit('onNotification', { ...notification, notificationId: 'c', subkind: 'plan' });
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent('precisa de você');
    });

    it('keeps a toast per session', () => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      mount();
      emit('onNotification', { ...notification, subkind: 'permission' });
      emit('onNotification', {
        ...notification,
        notificationId: 'b',
        sessionId: 'sess-b',
        subkind: 'permission',
      });
      expect(screen.getAllByRole('alert')).toHaveLength(2);
    });

    it.each(['answered', 'denied', 'expired', 'aborted', 'session_closed'] as const)(
      'the toast leaves when the last request ends as %s',
      async (outcome) => {
        vi.spyOn(document, 'hasFocus').mockReturnValue(true);
        pending(0);
        mount();
        emit('onNotification', { ...notification, subkind: 'permission' });
        expect(screen.getByRole('alert')).toBeInTheDocument();
        emit('onInteractionResolved', { ...resolved, outcome });
        await waitFor(() => {
          expect(screen.queryByRole('alert')).toBeNull();
        });
        expect(ipcState.api.listPendingInteractions).toHaveBeenCalledWith({
          sessionId: 'sess-a',
        });
      },
    );

    it('stays while the session still has a request waiting', async () => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      pending(1);
      mount();
      emit('onNotification', { ...notification, subkind: 'permission' });
      emit('onInteractionResolved', resolved);
      await waitFor(() => {
        expect(ipcState.api.listPendingInteractions).toHaveBeenCalled();
      });
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    it('stays when it cannot tell what is pending', async () => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      ipcState.api.listPendingInteractions?.mockResolvedValue({
        ok: false,
        error: problem('HOST_UNAVAILABLE'),
      });
      mount();
      emit('onNotification', { ...notification, subkind: 'question' });
      emit('onInteractionResolved', resolved);
      await waitFor(() => {
        expect(ipcState.api.listPendingInteractions).toHaveBeenCalled();
      });
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    it('only the toast of the same session leaves, and an error notice stays', async () => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      pending(0);
      mount();
      emit('onNotification', { ...notification, subkind: 'permission' });
      emit('onNotification', {
        ...notification,
        notificationId: 'b',
        sessionId: 'sess-b',
        subkind: 'permission',
        body: 'Outra sessão',
      });
      emit('onNotification', {
        ...notification,
        notificationId: 'c',
        kind: 'error',
        subkind: 'blocked',
        body: 'Bloqueado',
      });
      emit('onInteractionResolved', resolved);
      await waitFor(() => {
        expect(screen.queryByText(/uma permissão/)).toBeNull();
      });
      expect(screen.getByText('Outra sessão')).toBeInTheDocument();
      expect(screen.getByText('Bloqueado')).toBeInTheDocument();
    });

    it('a notice that was still waiting for its title does not show after the request ended', async () => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      pending(0);
      ipcState.api.getHostedSessionInfo?.mockResolvedValue({
        ok: true,
        data: { hostedSessionId: 'host-late' },
      });
      mount();
      emit('onNotification', { ...notification, title: '(sem projeto)', subkind: 'permission' });
      emit('onInteractionResolved', resolved);
      await waitFor(() => {
        expect(ipcState.api.listPendingInteractions).toHaveBeenCalled();
      });
      rememberHostedFolder('host-late', 'C:\\Users\\ana\\loja-da-ana');
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  describe('the project name of the notice (USO-02)', () => {
    it('replaces "(sem projeto)" by the folder name that Novo projeto remembered', async () => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      ipcState.api.getHostedSessionInfo?.mockResolvedValue({
        ok: true,
        data: { hostedSessionId: 'host-1' },
      });
      rememberHostedFolder('host-1', 'C:\\Users\\ana\\loja-da-ana');
      mount();
      emit('onNotification', { ...notification, title: '(sem projeto)', subkind: 'question' });
      expect(await screen.findByText('loja-da-ana')).toBeInTheDocument();
      expect(screen.queryByText('(sem projeto)')).toBeNull();
    });

    it('waits for the folder when the notice beats the answer of the create call', async () => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      ipcState.api.getHostedSessionInfo?.mockResolvedValue({
        ok: true,
        data: { hostedSessionId: 'host-2' },
      });
      mount();
      emit('onNotification', { ...notification, title: '(sem projeto)', subkind: 'question' });
      await waitFor(() => {
        expect(ipcState.api.getHostedSessionInfo).toHaveBeenCalled();
      });
      rememberHostedFolder('host-2', '/home/ana/loja-2/');
      expect(await screen.findByText('loja-2')).toBeInTheDocument();
    });

    it('keeps the title it came with when the folder is not known', async () => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      ipcState.api.getHostedSessionInfo?.mockResolvedValue({
        ok: true,
        data: { hostedSessionId: 'host-unknown' },
      });
      mount();
      emit('onNotification', { ...notification, title: '(sem projeto)', subkind: 'question' });
      expect(await screen.findByText('(sem projeto)', {}, { timeout: 3000 })).toBeInTheDocument();
    });

    it('does not look anything up for a notice that already has a project name', () => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      mount();
      emit('onNotification', { ...notification, subkind: 'question' });
      expect(screen.getByText('loja')).toBeInTheDocument();
      expect(ipcState.api.getHostedSessionInfo).not.toHaveBeenCalled();
    });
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

describe('USO-14: no notice for the console that is on screen', () => {
  it('isConsoleOpen is true only on the Console tab of that session', () => {
    const at = (search: string) => ({ pathname: '/sessao/', search });
    expect(isConsoleOpen('s1', at('?id=s1&aba=console'))).toBe(true);
    expect(isConsoleOpen('s1', at('?id=s1'))).toBe(false);
    expect(isConsoleOpen('s1', at('?id=s2&aba=console'))).toBe(false);
    expect(isConsoleOpen('s1', { pathname: '/predio/', search: '?id=s1&aba=console' })).toBe(false);
    expect(isConsoleOpen('s1', null)).toBe(false);
  });
});
