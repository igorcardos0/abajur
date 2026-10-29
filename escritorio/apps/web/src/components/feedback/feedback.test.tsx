import { act, fireEvent, render, screen } from '@testing-library/react';
import { Inbox } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Button } from '@/components/ui/button';
import { must } from '@/components/shell/test-support';
import { seriousViolations } from '@/test/axe';

import { Banner } from './banner';
import { EmptyState } from './empty-state';
import { InlineError } from './inline-error';
import { ToastDock, ToastProvider, useToast, type ToastInput } from './toast';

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

  it('with a dock the region sits in the layout, before the screen, and nothing floats over it (USO-02)', async () => {
    vi.useRealTimers(); // axe needs real timers
    const { container } = render(
      <ToastProvider>
        <ToastDock />
        <main>
          <button type="button">Começar com o TechLead</button>
          <Shower toast={{ kind: 'needs-you', title: 'loja', id: 'a' }} />
        </main>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('mostrar loja'));
    const regions = screen.getAllByRole('region', { name: 'Notificações do app' });
    expect(regions).toHaveLength(1);
    const [region] = regions;
    expect(region).toHaveAttribute('data-docked', 'true');
    expect(region?.className).not.toMatch(/\bfixed\b/);
    // The region comes before the screen in the DOM: it takes room instead of covering the button.
    const button = screen.getByRole('button', { name: 'Começar com o TechLead' });
    expect(region?.compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(region).toContainElement(screen.getByRole('alert'));
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('without a dock the region floats at the bottom right, and a dock mounted later takes it over', () => {
    const { rerender } = render(
      <ToastProvider>
        <Shower toast={{ kind: 'info', title: 'Salvo' }} />
      </ToastProvider>,
    );
    expect(screen.getByRole('region', { name: 'Notificações do app' }).className).toMatch(/fixed/);
    rerender(
      <ToastProvider>
        <ToastDock />
        <Shower toast={{ kind: 'info', title: 'Salvo' }} />
      </ToastProvider>,
    );
    expect(screen.getAllByRole('region', { name: 'Notificações do app' })).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Notificações do app' })).toHaveAttribute(
      'data-docked',
      'true',
    );
  });

  it('dismissById removes only the toast with that id', () => {
    function Remover() {
      const { dismissById } = useToast();
      return (
        <button
          type="button"
          onClick={() => {
            dismissById('a');
          }}
        >
          tirar a
        </button>
      );
    }
    render(
      <ToastProvider>
        <Shower toast={{ kind: 'needs-you', title: 'Aviso A', id: 'a' }} />
        <Shower toast={{ kind: 'needs-you', title: 'Aviso B', id: 'b' }} />
        <Remover />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('mostrar Aviso A'));
    fireEvent.click(screen.getByText('mostrar Aviso B'));
    fireEvent.click(screen.getByText('tirar a'));
    expect(screen.queryByText('Aviso A', { selector: 'p' })).toBeNull();
    expect(screen.getByText('Aviso B', { selector: 'p' })).toBeInTheDocument();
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
