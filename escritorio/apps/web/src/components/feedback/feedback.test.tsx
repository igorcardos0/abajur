import { act, fireEvent, render, screen } from '@testing-library/react';
import { Inbox } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Button } from '@/components/ui/button';
import { emit, must, resetIpc } from '@/components/shell/test-support';
import { seriousViolations } from '@/test/axe';

import { Banner } from './banner';
import { EmptyState } from './empty-state';
import { InlineError } from './inline-error';
import { NotificationBridge } from './notification-bridge';
import { ToastProvider, useToast, type ToastInput } from './toast';

vi.mock('@/lib/ipc', async () => (await import('@/components/shell/test-support')).ipcModuleMock);

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

describe('EmptyState', () => {
  it('renders icon, title, sentence and up to two actions', async () => {
    const { container } = render(
      <EmptyState
        icon={Inbox}
        title="Nenhuma sessão ainda"
        description="Rode /techlead no Claude."
        action={<Button>Novo projeto</Button>}
        secondaryAction={<Button variant="secondary">Instalar hooks</Button>}
      />,
    );
    expect(
      screen.getByRole('heading', { level: 2, name: 'Nenhuma sessão ainda' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Novo projeto' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Instalar hooks' })).toBeInTheDocument();
    expect(await seriousViolations(container)).toEqual([]);
  });
});

describe('InlineError', () => {
  it('shows the message and retries', async () => {
    const onRetry = vi.fn();
    const { container } = render(
      <InlineError message="Não deu para carregar." onRetry={onRetry} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Não deu para carregar.');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(await seriousViolations(container)).toEqual([]);
  });
  it('can be a polite status', () => {
    render(<InlineError message="x" role="status" />);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
});

describe('Banner', () => {
  it('dismisses info and warning but never danger', () => {
    const onDismiss = vi.fn();
    const { rerender } = render(
      <Banner tone="warning" onDismiss={onDismiss}>
        Aviso
      </Banner>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dispensar' }));
    expect(onDismiss).toHaveBeenCalledOnce();
    rerender(
      <Banner tone="danger" onDismiss={onDismiss}>
        Perigo
      </Banner>,
    );
    expect(screen.queryByRole('button', { name: 'Dispensar' })).toBeNull();
  });
  it('runs the action', () => {
    const onClick = vi.fn();
    render(
      <Banner tone="info" action={{ label: 'Atualizar hooks', onClick }}>
        Texto
      </Banner>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar hooks' }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});

function Shower({ toast }: { toast: ToastInput }) {
  const { show } = useToast();
  return (
    <button
      type="button"
      onClick={() => {
        show(toast);
      }}
    >
      mostrar {toast.title}
    </button>
  );
}

describe('Toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('puts info in the polite region and disappears after the hold time', () => {
    render(
      <ToastProvider>
        <Shower toast={{ kind: 'info', title: 'Salvo' }} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('mostrar Salvo'));
    expect(screen.getByRole('status')).toHaveTextContent('Salvo');
    act(() => {
      vi.advanceTimersByTime(6100);
    });
    expect(screen.queryByText('Salvo', { selector: 'p' })).toBeNull();
  });

  it('keeps needs-you and error until dismissed, in the assertive region', () => {
    render(
      <ToastProvider>
        <Shower toast={{ kind: 'needs-you', title: 'loja' }} />
        <Shower toast={{ kind: 'error', title: 'Falhou' }} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('mostrar loja'));
    fireEvent.click(screen.getByText('mostrar Falhou'));
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    const assertive = screen.getAllByRole('alert');
    expect(assertive).toHaveLength(2);
    expect(assertive[0]).toHaveTextContent('loja');
    expect(assertive[1]).toHaveTextContent('Falhou');
    fireEvent.click(must(screen.getAllByRole('button', { name: 'Dispensar' })[0]));
    expect(screen.queryByText('loja', { selector: 'p' })).toBeNull();
  });

  it('stacks at most 3, dropping the oldest transient one first', () => {
    render(
      <ToastProvider>
        <Shower toast={{ kind: 'error', title: 'fixo' }} />
        {['a', 'b', 'c'].map((id) => (
          <Shower key={id} toast={{ kind: 'info', title: id }} />
        ))}
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('mostrar fixo'));
    for (const id of ['a', 'b', 'c']) fireEvent.click(screen.getByText(`mostrar ${id}`));
    expect(screen.getByText('fixo', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('a', { selector: 'p' })).toBeNull();
    expect(screen.getByText('b', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('c', { selector: 'p' })).toBeInTheDocument();
  });

  it('holds the timer while hovered and runs the action', () => {
    const onClick = vi.fn();
    render(
      <ToastProvider>
        <Shower
          toast={{ kind: 'success', title: 'Pronto', action: { label: 'Desfazer', onClick } }}
        />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('mostrar Pronto'));
    const card = must(screen.getByText('Pronto', { selector: 'p' }).closest('[data-kind]'));
    fireEvent.mouseEnter(card);
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.getByText('Pronto', { selector: 'p' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }));
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.queryByText('Pronto', { selector: 'p' })).toBeNull();
  });

  it('replaces a toast with the same id', () => {
    render(
      <ToastProvider>
        <Shower toast={{ kind: 'info', title: 'um', id: 'x' }} />
        <Shower toast={{ kind: 'info', title: 'dois', id: 'x' }} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('mostrar um'));
    fireEvent.click(screen.getByText('mostrar dois'));
    expect(screen.queryByText('um', { selector: 'p' })).toBeNull();
    expect(screen.getByText('dois', { selector: 'p' })).toBeInTheDocument();
  });
});

describe('NotificationBridge', () => {
  beforeEach(() => {
    resetIpc();
    push.mockClear();
  });

  const notification = {
    notificationId: '0192f0c0-0000-7000-8000-0000000000aa',
    kind: 'needs_you',
    sessionId: 'sess-a',
    title: 'loja',
    body: 'O Lead de Design (Design) precisa de você: uma permissão.',
    createdAt: new Date().toISOString(),
  };

  it('shows a toast with focus and opens the session from its action', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const { container } = render(
      <ToastProvider>
        <NotificationBridge />
      </ToastProvider>,
    );
    emit('onNotification', notification);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'O Lead de Design (Design) precisa de você',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    expect(push).toHaveBeenCalledWith('/sessao/?id=sess-a');
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('does nothing without focus (the Windows notification is O2)', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    render(
      <ToastProvider>
        <NotificationBridge />
      </ToastProvider>,
    );
    emit('onNotification', notification);
    expect(screen.queryByRole('button', { name: 'Abrir' })).toBeNull();
  });

  it('opens a session when the main asks (onOpenSession)', () => {
    render(
      <ToastProvider>
        <NotificationBridge />
      </ToastProvider>,
    );
    emit('onOpenSession', { sessionId: 'sess-z' });
    expect(push).toHaveBeenCalledWith('/sessao/?id=sess-z');
  });
});
