// O2-FE-02: the five looks of the connection indicator, the popover with the link state, the read-only controls of the
// shell and the lazy simulated dialog host.
import { t } from '@/lib/i18n';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetPrefsForTests } from '@/lib/prefs';
import { seriousViolations } from '@/test/axe';

import { AppShell } from './app-shell';
import { ConnectionIndicator, indicatorLook } from './connection-indicator';
import { NavRail } from './nav-rail';
import { usePageMeta } from './page-meta';
import {
  NOW,
  ipcState,
  makeProject,
  page,
  ready,
  resetIpc,
  setQuery,
  setViewportWidth,
  renderScreen as render,
} from './test-support';

vi.mock('@/lib/ipc', async () => (await import('./test-support')).ipcModuleMock);

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

const connected = (patch: Record<string, unknown> = {}) => ({
  ingest: 'live',
  controlServer: 'up',
  hooks: 'installed',
  lastEventAt: new Date(NOW - 60_000).toISOString(),
  ...patch,
});

beforeEach(() => {
  resetIpc();
  resetPrefsForTests();
  window.localStorage.clear();
  push.mockClear();
  setViewportWidth(1440);
});

describe('indicatorLook', () => {
  it('lets the link win over what the main reported last', () => {
    const stale = {
      ingest: 'live' as const,
      controlServer: 'up' as const,
      hooks: 'installed' as const,
      lastEventAt: null,
    };
    expect(indicatorLook('connected', stale)).toBe('live');
    expect(indicatorLook('connected', null)).toBe('catching_up');
    expect(indicatorLook('reconnecting', stale)).toBe('reconnecting');
    expect(indicatorLook('unavailable', stale)).toBe('unavailable');
  });
});

describe('ConnectionIndicator', () => {
  it.each([
    ['connected', { ingest: 'live' }, 'Ao vivo'],
    ['connected', { ingest: 'catching_up' }, 'Atualizando…'],
    ['connected', { ingest: 'stopped' }, 'Leitura parada'],
    ['reconnecting', { ingest: 'live' }, 'Reconectando…'],
    ['unavailable', { ingest: 'live' }, 'Sem contato com o Abajur'],
  ] as const)('link %s + %j reads "%s"', async (link, connection, label) => {
    ipcState.link = link;
    ipcState.connection = connected(connection);
    const { container } = render(<ConnectionIndicator />);
    const button = screen.getByRole('button', { name: `Conexão: ${label}` });
    expect(button).toHaveTextContent(label);
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('draws a different icon for live, stopped and unavailable (colour never alone)', () => {
    const drawing = (link: 'connected' | 'unavailable', ingest: string) => {
      ipcState.link = link;
      ipcState.connection = connected({ ingest });
      const { container, unmount } = render(<ConnectionIndicator />);
      const svg = container.querySelector('svg')?.innerHTML ?? '';
      unmount();
      return svg;
    };
    const drawings = [
      drawing('connected', 'live'),
      drawing('connected', 'stopped'),
      drawing('unavailable', 'live'),
      drawing('connected', 'catching_up'),
    ];
    expect(new Set(drawings).size).toBe(4);
  });

  it('shows the number of unread events in the detail while catching up', async () => {
    const user = userEvent.setup();
    ipcState.connection = connected({ ingest: 'catching_up', pendingEvents: 1204 });
    render(<ConnectionIndicator />);
    await user.click(screen.getByRole('button', { name: /Conexão/ }));
    expect(await screen.findByText(/1\.204 eventos ainda não lidos/)).toBeInTheDocument();
    expect(screen.getByText('Contato com o Abajur: funcionando')).toBeInTheDocument();
  });

  it('omits the number when the main does not send it', async () => {
    const user = userEvent.setup();
    ipcState.connection = connected({ ingest: 'catching_up' });
    render(<ConnectionIndicator />);
    await user.click(screen.getByRole('button', { name: /Conexão/ }));
    expect(await screen.findByText(/Leitura de eventos: atualizando/)).toBeInTheDocument();
    expect(screen.queryByText(/ainda não lidos/)).toBeNull();
  });

  it('says the state of the link in the popover and warns that the rest may be stale', async () => {
    const user = userEvent.setup();
    ipcState.link = 'reconnecting';
    ipcState.connection = connected({ ingest: 'catching_up', pendingEvents: 3 });
    render(<ConnectionIndicator />);
    await user.click(screen.getByRole('button', { name: 'Conexão: Reconectando…' }));
    expect(await screen.findByText('Contato com o Abajur: tentando de novo')).toBeInTheDocument();
    expect(screen.getByText('O que aparece abaixo pode estar desatualizado.')).toBeInTheDocument();
    // The unread number is part of the stale reading: not shown while the link is down.
    expect(screen.queryByText(/ainda não lidos/)).toBeNull();
  });

  it('works with no contact at all and no reading from the main', async () => {
    const user = userEvent.setup();
    ipcState.link = 'unavailable';
    ipcState.connection = null;
    render(<ConnectionIndicator />);
    await user.click(screen.getByRole('button', { name: 'Conexão: Sem contato com o Abajur' }));
    expect(await screen.findByText('Contato com o Abajur: sem contato')).toBeInTheDocument();
    expect(screen.queryByText('Carregando…')).toBeNull();
  });
});

describe('read-only shell', () => {
  it('keeps "Novo projeto" on the rail, off and with the reason, while the link is down', async () => {
    ipcState.link = 'unavailable';
    const { container } = render(<NavRail />);
    const button = screen.getByRole('button', { name: 'Novo projeto' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription(t('ipc.readonly.unavailable'));
    fireEvent.click(button);
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Novo projeto' })).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('is a plain link again once connected', () => {
    render(<NavRail />);
    expect(screen.getByRole('link', { name: 'Novo projeto' }).getAttribute('href')).toMatch(
      /\/novo-projeto/,
    );
  });

  function Screen() {
    usePageMeta({ crumbs: [], titleName: null });
    return <h1>Tela</h1>;
  }

  it('Ctrl+N opens Novo projeto only while connected', () => {
    ipcState.connection = connected();
    setQuery('getHooksStatus', ready({ state: 'installed', version: '1', issues: [] }));
    setQuery('listProjects', ready(page([makeProject()])));
    setQuery('listSessions', ready(page([])));
    const { rerender } = render(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(push).toHaveBeenCalledWith('/novo-projeto/');
    push.mockClear();

    ipcState.link = 'reconnecting';
    rerender(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(push).not.toHaveBeenCalled();
  });
});
