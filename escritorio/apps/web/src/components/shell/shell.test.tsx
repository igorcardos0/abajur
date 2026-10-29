import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { IngestErrorCode } from '@escritorio/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetPrefsForTests } from '@/lib/prefs';
import { seriousViolations } from '@/test/axe';

import { AppShell, windowTitle } from './app-shell';
import { GlobalBanners, computeBanners, type BannerInput } from './global-banners';
import { activeNavItem, NavRail } from './nav-rail';
import { PageMetaProvider, usePageMeta } from './page-meta';
import {
  NOW,
  PROJECT_ID,
  failed,
  ipcState,
  makeProject,
  makeSession,
  page,
  ready,
  resetIpc,
  setQuery,
  renderScreen as render,
  setViewportWidth,
} from './test-support';

vi.mock('@/lib/ipc', async () => (await import('./test-support')).ipcModuleMock);

const push = vi.fn();
let pathname = '/';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => {
  resetIpc();
  resetPrefsForTests();
  window.localStorage.clear();
  push.mockClear();
  pathname = '/';
  setViewportWidth(1440);
});
afterEach(() => {
  vi.useRealTimers();
});

const connection = (
  patch: Partial<ReturnType<typeof base>> & {
    pendingEvents?: number;
    electronSupport?: 'supported' | 'eol';
    lastErrorCode?: IngestErrorCode | null;
  } = {},
) => ({ ...base(), ...patch });
function base() {
  return {
    ingest: 'live' as 'live' | 'catching_up' | 'stopped',
    controlServer: 'up' as 'up' | 'down',
    hooks: 'installed' as 'installed' | 'not_installed' | 'outdated' | 'broken',
    lastEventAt: new Date(NOW - 60_000).toISOString() as string | null,
  };
}

const banners = (patch: Partial<BannerInput> = {}) =>
  computeBanners({
    connection: connection(),
    hooksState: 'installed',
    link: 'connected',
    ...patch,
  });

describe('computeBanners', () => {
  it('has nothing to say when everything is fine', () => {
    expect(banners()).toEqual([]);
  });

  it('orders the strips by priority G1..G7 with tone and assertiveness', () => {
    const specs = banners({
      connection: connection({
        ingest: 'stopped',
        hooks: 'broken',
        controlServer: 'down',
        electronSupport: 'eol',
      }),
      hooksState: null,
    });
    expect(specs.map((s) => s.id)).toEqual(['G1', 'G2', 'G3', 'G7']);
    expect(specs.map((s) => s.tone)).toEqual(['danger', 'danger', 'warning', 'warning']);
    expect(specs.filter((s) => s.assertive).map((s) => s.id)).toEqual(['G1', 'G2']);
  });

  // lastErrorCode (contract v1.3): the banners say what happened, never the code.
  it('a stopped ingestion with a code says why in G1 (and a new code brings a dismissed strip back)', () => {
    const [spec] = banners({
      connection: connection({ ingest: 'stopped', lastErrorCode: 'db_integrity_failed' }),
      hooksState: null,
    });
    expect(spec).toMatchObject({ id: 'G1', tone: 'danger', assertive: true });
    expect(spec?.text).toContain('não volta sozinha');
    expect(spec?.text).not.toMatch(/db_integrity_failed|_/);
    const [other] = banners({
      connection: connection({ ingest: 'stopped', lastErrorCode: 'worker_crashed' }),
      hooksState: null,
    });
    expect(other?.signature).not.toBe(spec?.signature);
  });

  it('a stopped ingestion without a code (or a v1.2 producer) keeps the generic G1 text', () => {
    for (const lastErrorCode of [null, undefined]) {
      const [spec] = banners({
        connection: connection({
          ingest: 'stopped',
          ...(lastErrorCode === undefined ? {} : { lastErrorCode }),
        }),
        hooksState: null,
      });
      expect(spec?.text).toMatch(/^A leitura de eventos parou/);
    }
  });

  it.each([
    ['disk_low', 'warning', false, 'menos de 2 GB'],
    ['db_backup_failed', 'warning', false, 'nada foi atualizado'],
    ['disk_critical', 'danger', true, 'sem o conteúdo'],
    ['disk_full', 'danger', true, 'sem espaço'],
  ] as const)(
    'with the ingestion running, %s is its own strip G9 (%s)',
    (code, tone, assertive, words) => {
      const specs = banners({
        connection: connection({ ingest: 'live', lastErrorCode: code, controlServer: 'down' }),
        hooksState: null,
      });
      expect(specs.map((s) => s.id)).toEqual(['G9', 'G3']);
      expect(specs[0]).toMatchObject({ tone, assertive });
      expect(specs[0]?.text).toContain(words);
    },
  );

  it('no G9 for a healthy state, and never twice when G1 already says it', () => {
    expect(banners({ connection: connection({ lastErrorCode: null }) })).toEqual([]);
    const specs = banners({
      connection: connection({ ingest: 'stopped', lastErrorCode: 'disk_full' }),
      hooksState: null,
    });
    expect(specs.map((s) => s.id)).toEqual(['G1']);
  });

  it.each([
    ['not_installed', 'G4', 'warning'],
    ['outdated', 'G5', 'info'],
  ] as const)('maps hooks %s to %s', (hooks, id, tone) => {
    const [spec] = banners({ connection: connection({ hooks }), hooksState: null });
    expect(spec).toMatchObject({ id, tone });
    expect(spec?.action?.to).toBe('/configuracoes/?secao=hooks');
  });

  it('shows the reading strip as busy info', () => {
    const [spec] = banners({ connection: connection({ ingest: 'catching_up' }), hooksState: null });
    expect(spec).toMatchObject({ id: 'G6', tone: 'info', busy: true });
    expect(spec?.text).toBe('Lendo os eventos guardados enquanto o Abajur estava fechado…');
  });

  it('G6 carries the number of unread events when the main sends it (plural included)', () => {
    const many = banners({
      connection: connection({ ingest: 'catching_up', pendingEvents: 1204 }),
      hooksState: null,
    });
    expect(many[0]?.text).toContain('Faltam 1.204 eventos.');
    const one = banners({
      connection: connection({ ingest: 'catching_up', pendingEvents: 1 }),
      hooksState: null,
    });
    expect(one[0]?.text).toContain('Falta 1 evento.');
    // 0 / absent: the plain text.
    const none = banners({
      connection: connection({ ingest: 'catching_up', pendingEvents: 0 }),
      hooksState: null,
    });
    expect(none[0]?.text).not.toContain('Falt');
  });

  it('G7 (Electron without support) is a polite warning', () => {
    const [spec] = banners({
      connection: connection({ electronSupport: 'eol' }),
      hooksState: null,
    });
    expect(spec).toMatchObject({ id: 'G7', tone: 'warning', assertive: false });
    expect(spec?.text).toContain('não recebe mais correções de segurança');
    expect(banners({ connection: connection({ electronSupport: 'supported' }) })).toEqual([]);
  });

  it('G8: with no contact only the assertive danger strip shows (the rest would describe stale data)', () => {
    const specs = banners({
      link: 'unavailable',
      connection: connection({ ingest: 'stopped', hooks: 'broken' }),
    });
    expect(specs).toHaveLength(1);
    expect(specs[0]).toMatchObject({ id: 'G8', tone: 'danger', assertive: true });
    expect(specs[0]?.text).toContain('A janela perdeu contato com o Abajur');
  });

  it('reconnecting: a polite, busy info strip replaces the others', () => {
    const specs = banners({ link: 'reconnecting', connection: connection({ ingest: 'stopped' }) });
    expect(specs).toHaveLength(1);
    expect(specs[0]).toMatchObject({ id: 'G8r', tone: 'info', busy: true, assertive: false });
    expect(specs[0]?.text).toContain('Reconectando ao Abajur');
  });
});

describe('GlobalBanners', () => {
  it('renders nothing when all is well', () => {
    ipcState.connection = connection();
    setQuery('getHooksStatus', ready({ state: 'installed', version: '1', issues: [] }));
    render(<GlobalBanners />);
    expect(screen.queryByRole('region', { name: 'Avisos' })).toBeNull();
  });

  it('shows at most 2 strips and folds the rest into "+N avisos"', async () => {
    ipcState.connection = connection({ ingest: 'stopped', hooks: 'broken', controlServer: 'down' });
    setQuery('getHooksStatus', ready({ state: 'broken', version: null, issues: [] }));
    const { container } = render(<GlobalBanners />);
    const region = screen.getByRole('region', { name: 'Avisos' });
    expect(within(region).getByText(/A leitura de eventos parou/)).toBeInTheDocument();
    expect(within(region).getByText(/Os hooks do Abajur foram alterados/)).toBeInTheDocument();
    expect(
      within(region).queryByText(/O controle das sessões externas está fora do ar/),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+1 aviso' }));
    expect(
      within(region).getByText(/O controle das sessões externas está fora do ar/),
    ).toBeInTheDocument();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('announces danger strips assertively and the rest politely', () => {
    ipcState.connection = connection({ ingest: 'stopped', hooks: 'outdated' });
    setQuery('getHooksStatus', ready({ state: 'outdated', version: '1', issues: [] }));
    render(<GlobalBanners />);
    expect(screen.getByRole('alert')).toHaveTextContent('A leitura de eventos parou');
    expect(screen.getByRole('status')).toHaveTextContent('Há uma versão nova dos hooks');
  });

  it('has no dismiss on danger strips, dismisses info until the state changes', () => {
    ipcState.connection = connection({ hooks: 'outdated', ingest: 'stopped' });
    setQuery('getHooksStatus', ready({ state: 'outdated', version: '1', issues: [] }));
    const { rerender } = render(<GlobalBanners />);
    expect(screen.getAllByRole('button', { name: 'Dispensar' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Dispensar' }));
    expect(screen.queryByText('Há uma versão nova dos hooks.')).toBeNull();
    // Same state again: still dismissed.
    rerender(<GlobalBanners />);
    expect(screen.queryByText('Há uma versão nova dos hooks.')).toBeNull();
  });

  it('runs the action: "Instalar hooks" opens Configurações > Hooks', () => {
    ipcState.connection = connection({ hooks: 'not_installed' });
    setQuery('getHooksStatus', ready({ state: 'not_installed', version: null, issues: [] }));
    render(<GlobalBanners />);
    fireEvent.click(screen.getByRole('button', { name: 'Instalar hooks' }));
    expect(push).toHaveBeenCalledWith('/configuracoes/?secao=hooks');
  });

  it('shows G8 when the link has no contact, and a failing hooks read is not G8 any more', () => {
    ipcState.link = 'unavailable';
    ipcState.connection = null;
    setQuery('getHooksStatus', failed());
    render(<GlobalBanners />);
    expect(screen.getByRole('alert')).toHaveTextContent('A janela perdeu contato com o Abajur');
    expect(screen.queryByRole('button', { name: 'Dispensar' })).toBeNull();
  });

  it('a failing hooks read alone shows nothing', () => {
    ipcState.connection = null;
    setQuery('getHooksStatus', failed());
    render(<GlobalBanners />);
    expect(screen.queryByRole('region', { name: 'Avisos' })).toBeNull();
  });

  it('shows the polite "reconectando" strip, then announces the recovery', async () => {
    ipcState.link = 'reconnecting';
    setQuery('getHooksStatus', ready({ state: 'installed', version: '1', issues: [] }));
    const { container, rerender } = render(<GlobalBanners />);
    const region = screen.getByRole('region', { name: 'Avisos' });
    expect(screen.getByRole('status')).toHaveTextContent('Reconectando ao Abajur');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);

    ipcState.link = 'connected';
    rerender(<GlobalBanners />);
    expect(screen.queryByText(/Reconectando/)).toBeNull();
    expect(region).toHaveTextContent('A janela voltou a falar com o Abajur.');
  });

  it('shows G6 with the number, G7 and keeps G8 off while connected', async () => {
    ipcState.connection = connection({
      ingest: 'catching_up',
      pendingEvents: 40,
      electronSupport: 'eol',
    });
    setQuery('getHooksStatus', ready({ state: 'installed', version: '1', issues: [] }));
    const { container } = render(<GlobalBanners />);
    expect(screen.getByText(/Faltam 40 eventos\./)).toBeInTheDocument();
    expect(screen.getByText(/não recebe mais correções de segurança/)).toBeInTheDocument();
    expect(screen.queryByText(/perdeu contato/)).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);
  });
});

describe('NavRail', () => {
  it('maps routes to items', () => {
    expect(activeNavItem('/')).toBe('building');
    expect(activeNavItem('/sessao/')).toBe('building');
    expect(activeNavItem('/replay/')).toBe('history');
    expect(activeNavItem('/historico/')).toBe('history');
    expect(activeNavItem('/metricas/')).toBe('metrics');
    expect(activeNavItem('/configuracoes/')).toBe('settings');
    expect(activeNavItem('/novo-projeto/')).toBe('new');
  });

  it('is a "Principal" navigation with the fixed order and aria-current', async () => {
    pathname = '/historico/';
    const { container } = render(<NavRail />);
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    const names = within(nav)
      .getAllByRole('link')
      .map((a) => a.getAttribute('aria-label'));
    expect(names).toEqual(['Novo projeto', 'Prédio', 'Histórico', 'Métricas', 'Configurações']);
    expect(screen.getByRole('link', { name: 'Histórico' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Prédio' })).not.toHaveAttribute('aria-current');
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('is collapsed in standard, expanded in wide, and the toggle sticks as a preference', () => {
    setViewportWidth(1440);
    const { unmount } = render(<NavRail />);
    expect(screen.queryByText('Histórico')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar os nomes' }));
    expect(screen.getByText('Histórico')).toBeInTheDocument();
    unmount();
    // The choice survives a remount.
    render(<NavRail />);
    expect(screen.getByText('Histórico')).toBeInTheDocument();
  });

  it('follows the wide band until the user decides, and has no toggle in compact', () => {
    setViewportWidth(1800);
    const { unmount } = render(<NavRail />);
    expect(screen.getByText('Histórico')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Esconder os nomes' }));
    expect(screen.queryByText('Histórico')).toBeNull();
    unmount();
    setViewportWidth(1100);
    render(<NavRail />);
    expect(screen.queryByRole('button', { name: /nomes/ })).toBeNull();
  });
});

describe('windowTitle', () => {
  it('follows README section 3', () => {
    expect(windowTitle(null, 0, true)).toBe('Abajur');
    expect(windowTitle('loja', 0, false)).toBe('loja · Abajur');
    expect(windowTitle('loja', 2, false)).toBe('(2) loja · Abajur');
    expect(windowTitle(null, 2, true)).toBe('(2) Prédio · Abajur');
  });
});

function Screen({ title = 'Tela' }: { title?: string }) {
  usePageMeta({
    crumbs: [{ label: 'loja', href: '/x/' }, { label: 'hoje, 21:40' }],
    titleName: 'loja',
  });
  return <h1>{title}</h1>;
}

describe('AppShell', () => {
  beforeEach(() => {
    ipcState.connection = connection();
    setQuery('getHooksStatus', ready({ state: 'installed', version: '1', issues: [] }));
    setQuery('listProjects', ready(page([makeProject()])));
    setQuery(
      'listSessions',
      ready(
        page([
          makeSession({ sessionId: 's1', needsAttention: true, status: 'waiting_user' }),
          makeSession({ sessionId: 's2' }),
        ]),
      ),
    );
  });

  it('has the banner, navigation and main landmarks with the breadcrumb and no violations', async () => {
    const { container } = render(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Principal' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toContainElement(
      screen.getByRole('heading', { name: 'Tela' }),
    );
    const crumbs = screen.getByRole('navigation', { name: 'Você está em' });
    expect(within(crumbs).getByRole('link', { name: 'Prédio' })).toHaveAttribute('href', '/');
    expect(within(crumbs).getByRole('link', { name: 'loja' })).toBeInTheDocument();
    expect(within(crumbs).getByText('hoje, 21:40')).toHaveAttribute('aria-current', 'page');
    expect(await seriousViolations(container)).toEqual([]);
  });

  // QA-219: <main> is the scroller and must also be the containing block of its absolutely positioned descendants (the
  // hidden inputs of the radio cards, `sr-only` labels). Static, they escaped it, grew the document, the window got a
  // vertical scrollbar and, at the 1024 px minimum width, 15 px of horizontal scroll (measured in the real app).
  it('the content region contains its absolutely positioned descendants (no document scroll)', () => {
    render(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    const main = screen.getByRole('main');
    expect(main.className.split(/\s+/u)).toEqual(
      expect.arrayContaining(['relative', 'overflow-auto']),
    );
  });

  it('sets document.title with the pending count', () => {
    render(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    expect(document.title).toBe('(1) loja · Abajur');
  });

  it('shows the needs-you counter with an accessible name and a menu to the session', async () => {
    const user = userEvent.setup();
    render(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    const counter = screen.getByRole('button', { name: '1 sessão precisa de você' });
    await user.click(counter);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Precisam de você')).toBeInTheDocument();
    const link = within(menu).getByRole('menuitem');
    expect(link.getAttribute('href')).toMatch(/^\/sessao\/?\?id=s1$/);
    expect(link).toHaveTextContent('loja');
    expect(link).toHaveTextContent('precisa de você');
  });

  it('hides the counter when nobody needs the user', () => {
    setQuery('listSessions', ready(page([makeSession({ sessionId: 's2' })])));
    render(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    expect(screen.queryByRole('button', { name: /precisa/ })).toBeNull();
  });

  it('shows the connection state and opens its details', async () => {
    const user = userEvent.setup();
    ipcState.connection = connection({
      ingest: 'catching_up',
      controlServer: 'down',
      hooks: 'outdated',
    });
    render(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    const button = screen.getByRole('button', { name: 'Conexão: Atualizando…' });
    await user.click(button);
    const dialog = await screen.findByText('Leitura de eventos: atualizando');
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText('Controle das sessões externas: fora do ar')).toBeInTheDocument();
    expect(screen.getByText('Hooks: Desatualizado')).toBeInTheDocument();
  });

  it('opens the shortcuts dialog with Ctrl+/ and closes it with Esc, returning the focus', async () => {
    const user = userEvent.setup();
    render(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    await user.keyboard('{Control>}/{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Atalhos' });
    expect(within(dialog).getByText('Em qualquer tela')).toBeInTheDocument();
    expect(within(dialog).getByText('Na sessão')).toBeInTheDocument();
    expect(within(dialog).getByText('No replay')).toBeInTheDocument();
    expect(within(dialog).getByText('Control mais Shift mais L')).toBeInTheDocument();
    expect(await seriousViolations(dialog)).toEqual([]);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['1', '/'],
    ['2', '/historico/'],
    ['3', '/metricas/'],
    [',', '/configuracoes/'],
    ['n', '/novo-projeto/'],
  ])('Ctrl+%s goes to %s', async (key, href) => {
    const user = userEvent.setup();
    render(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    await user.keyboard(`{Control>}${key}{/Control}`);
    expect(push).toHaveBeenCalledWith(href);
  });

  it('F6 and Shift+F6 cycle the focus between the regions', async () => {
    const user = userEvent.setup();
    render(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    await user.keyboard('{F6}');
    expect(screen.getByRole('banner').contains(document.activeElement)).toBe(true);
    await user.keyboard('{F6}');
    expect(nav.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Shift>}{F6}{/Shift}');
    expect(screen.getByRole('banner').contains(document.activeElement)).toBe(true);
  });

  it('moves the focus to the new heading after a navigation', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    const { rerender } = render(
      <AppShell>
        <Screen />
      </AppShell>,
    );
    pathname = '/historico/';
    rerender(
      <AppShell>
        <Screen title="Histórico" />
      </AppShell>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(screen.getByRole('heading', { name: 'Histórico' })).toHaveFocus();
  });
});

describe('PageMetaProvider', () => {
  it('lets a screen register its breadcrumb', () => {
    render(
      <PageMetaProvider>
        <Screen />
      </PageMetaProvider>,
    );
    expect(screen.getByRole('heading', { name: 'Tela' })).toBeInTheDocument();
  });
});

describe('fixtures sanity', () => {
  it('uses a stable project id', () => {
    expect(makeProject().projectId).toBe(PROJECT_ID);
  });
});
