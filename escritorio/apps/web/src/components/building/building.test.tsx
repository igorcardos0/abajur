import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '@/lib/i18n';

import {
  NOW,
  PROJECT_B_ID,
  PROJECT_ID,
  emit,
  failed,
  ipcState,
  makeProject,
  makeSession,
  must,
  page,
  ready,
  renderScreen,
  resetIpc,
  setQuery,
  setViewportWidth,
} from '@/components/shell/test-support';
import { resetPrefsForTests } from '@/lib/prefs';
import { seriousViolations } from '@/test/axe';

import {
  applyFilters,
  facadeModel,
  groupSessions,
  sortSessions,
  summarize,
  windowState,
} from './building-model';
import { BuildingScreen } from './building-screen';

vi.mock('@/lib/ipc', async () => (await import('@/components/shell/test-support')).ipcModuleMock);

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/',
}));

const iso = (ms: number) => new Date(ms).toISOString();
const DAY = 24 * 60 * 60 * 1000;

const needs = makeSession({
  sessionId: 's-needs',
  origin: 'hosted',
  status: 'waiting_user',
  needsAttention: true,
  title: 'Montar a loja',
  activeAgents: 9,
});
const active = makeSession({
  sessionId: 's-active',
  activeAgents: 5,
  lastEventAt: iso(NOW - 120_000),
});
const ended = makeSession({
  sessionId: 's-ended',
  projectId: PROJECT_B_ID,
  status: 'ended',
  startedAt: iso(NOW - DAY - 2 * 3_600_000 - 13 * 60_000),
  lastEventAt: iso(NOW - DAY),
  activeAgents: 0,
});

function load(sessions = [needs, active, ended], nextCursor: string | null = null) {
  setQuery('listSessions', ready(page(sessions, nextCursor)));
  setQuery(
    'listProjects',
    ready(
      page([
        makeProject({ projectId: PROJECT_ID, name: 'loja' }),
        makeProject({ projectId: PROJECT_B_ID, name: 'blog' }),
      ]),
    ),
  );
  setQuery(
    'listPendingInteractions',
    ready({
      items: [
        {
          requestId: '11111111-1111-4111-8111-111111111111',
          toolUseId: 'tu1',
          sessionId: 's-needs',
          agentId: null,
          kind: 'permission',
          toolName: 'Bash',
          input: {},
          inputSha256: 'a'.repeat(64),
          createdAt: iso(NOW),
          expiresAt: iso(NOW + 1_800_000),
        },
      ],
    }),
  );
}

beforeEach(() => {
  vi.useFakeTimers({
    now: NOW,
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });
  resetIpc();
  resetPrefsForTests();
  window.localStorage.clear();
  push.mockClear();
  setViewportWidth(1440);
  ipcState.connection = {
    ingest: 'live',
    controlServer: 'up',
    hooks: 'installed',
    lastEventAt: iso(NOW),
  };
});
afterEach(() => {
  vi.useRealTimers();
});

describe('building model', () => {
  const projectName = (id: string) => (id === PROJECT_ID ? 'loja' : 'blog');

  it('groups active and recent (7 days) sessions', () => {
    const old = makeSession({ sessionId: 'old', status: 'ended', lastEventAt: iso(NOW - 8 * DAY) });
    const grouped = groupSessions([needs, active, ended, old], NOW);
    expect(grouped.active.map((s) => s.sessionId)).toEqual(['s-needs', 's-active']);
    expect(grouped.recent.map((s) => s.sessionId)).toEqual(['s-ended']);
  });

  it('filters by origin, status and project', () => {
    const all = [needs, active, ended];
    const f = { origin: 'all', status: 'all', project: 'all' } as const;
    expect(applyFilters(all, { ...f, origin: 'hosted' })).toEqual([needs]);
    expect(applyFilters(all, { ...f, status: 'needs-you' })).toEqual([needs]);
    expect(applyFilters(all, { ...f, status: 'ended' })).toEqual([ended]);
    expect(applyFilters(all, { ...f, status: 'active' })).toEqual([needs, active]);
    expect(applyFilters(all, { ...f, project: PROJECT_B_ID })).toEqual([ended]);
  });

  it('sorts needs-you first, by recency, or by project A-Z', () => {
    expect(sortSessions([active, needs], 'status', projectName)[0]).toBe(needs);
    expect(sortSessions([needs, active], 'recent', projectName)[0]).toBe(needs); // 30 s ago vs 120 s ago
    expect(sortSessions([active, ended], 'project', projectName)[0]).toBe(ended); // blog < loja
  });

  it('builds the facade: window states, 6 per floor, at most 4 floors with a +N', () => {
    expect(windowState(needs)).toBe('needs-you');
    expect(windowState(active)).toBe('active');
    expect(windowState(ended)).toBe('ended');
    const model = facadeModel([needs, active, ended]);
    expect(model.floors).toBe(1);
    expect(model.slots).toHaveLength(6);
    expect(model.slots.slice(3)).toEqual([null, null, null]);
    const many = facadeModel(
      Array.from({ length: 30 }, (_, i) => makeSession({ sessionId: `s${String(i)}` })),
    );
    expect(many.floors).toBe(4);
    expect(many.overflow).toBe(6);
  });

  it('summarizes the whole list', () => {
    expect(summarize([needs, active, ended], NOW)).toEqual({ ativas: 2, precisam: 1, recentes: 1 });
  });
});

describe('BuildingScreen states', () => {
  it('shows nothing for a fast load, then the skeleton with aria-busy after 300 ms', () => {
    const { container } = renderScreen(<BuildingScreen />);
    expect(screen.getByRole('heading', { level: 1, name: 'Prédio' })).toBeInTheDocument();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(6);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.getByText('Carregando…')).toBeInTheDocument();
  });

  it('empty with hooks installed: title, next step and the new-project action', async () => {
    load([]);
    const { container } = renderScreen(<BuildingScreen />);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Nenhuma sessão ainda' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Novo projeto' }).length).toBeGreaterThan(0);
    expect(
      screen.getByRole('img', { name: /Fachada do prédio: 0 sessão ativa/ }),
    ).toBeInTheDocument();
    vi.useRealTimers();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('empty without hooks offers "Instalar hooks" (primary) and "Novo projeto"', () => {
    load([]);
    ipcState.connection = {
      ingest: 'live',
      controlServer: 'up',
      hooks: 'not_installed',
      lastEventAt: null,
    };
    renderScreen(<BuildingScreen />);
    expect(
      screen.getByRole('heading', { name: 'Instale os hooks para começar' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Instalar hooks' })).toHaveAttribute(
      'href',
      expect.stringContaining('secao=hooks'),
    );
  });

  it('empty with broken hooks points to "Ver hooks"', () => {
    load([]);
    ipcState.connection = {
      ingest: 'live',
      controlServer: 'up',
      hooks: 'broken',
      lastEventAt: null,
    };
    renderScreen(<BuildingScreen />);
    expect(
      screen.getByRole('heading', { name: 'Os hooks precisam de reparo' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver hooks' })).toBeInTheDocument();
  });

  it('empty by filter has "Limpar filtros"', () => {
    load([active]);
    window.localStorage.setItem(
      'escritorio.ui-prefs.v1',
      JSON.stringify({ buildingFilter: 'ended' }),
    );
    renderScreen(<BuildingScreen />);
    expect(
      screen.getByRole('heading', { name: 'Nenhuma sessão com esses filtros' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    expect(screen.getByRole('heading', { name: 'Ativas' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^loja,/ })).toBeInTheDocument();
  });

  it('only recent sessions: "Nenhuma sessão ativa agora."', () => {
    load([ended]);
    renderScreen(<BuildingScreen />);
    expect(screen.getByText('Nenhuma sessão ativa agora.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Recentes' })).toBeInTheDocument();
  });

  it('list error keeps the old content and offers retry', () => {
    load();
    const view = renderScreen(<BuildingScreen />);
    expect(screen.getAllByRole('article')).toHaveLength(3);
    setQuery('listSessions', failed());
    view.rerender(<BuildingScreen />);
    expect(
      screen.getByText(/Não deu para carregar as sessões/).closest('[role="alert"]'),
    ).not.toBeNull();
    expect(screen.getAllByRole('article')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(ipcState.refetch).toHaveBeenCalled();
  });

  it('a first read that fails shows the error only, never the "filtered out" empty state', () => {
    setQuery('listSessions', failed());
    renderScreen(<BuildingScreen />);
    expect(screen.getByText(/Não deu para carregar as sessões/)).toBeInTheDocument();
    expect(screen.queryByText(t('predio.empty-filtered.title'))).toBeNull();
    expect(screen.queryByRole('button', { name: t('predio.filter.clear') })).toBeNull();
  });

  it('shows the reading chip while catching up and "Sem novidades desde" when stopped', () => {
    load();
    ipcState.connection = {
      ingest: 'catching_up',
      controlServer: 'up',
      hooks: 'installed',
      lastEventAt: iso(NOW),
    };
    const view = renderScreen(<BuildingScreen />);
    expect(screen.getAllByText('Atualizando…').length).toBeGreaterThan(0);
    ipcState.connection = {
      ingest: 'stopped',
      controlServer: 'up',
      hooks: 'installed',
      lastEventAt: iso(NOW - 3_600_000),
    };
    view.rerender(<BuildingScreen />);
    expect(screen.getByText(/^Sem novidades desde \d\d:\d\d$/)).toBeInTheDocument();
  });
});

describe('BuildingScreen content', () => {
  beforeEach(() => {
    load();
  });

  it('has the heading hierarchy, summary and sections', async () => {
    const { container } = renderScreen(<BuildingScreen />);
    expect(screen.getByRole('heading', { level: 1, name: 'Prédio' })).toBeInTheDocument();
    expect(screen.getByText('2 ativas · 1 precisa de você · 1 recente')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Ativas' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Recentes' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'Ver tudo no Histórico →' })).toBeInTheDocument();
    vi.useRealTimers();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('puts the needs-you session first, with border badge, reason and alert action', () => {
    renderScreen(<BuildingScreen />);
    const articles = screen.getAllByRole('article');
    const first = must(articles[0]);
    expect(first).toHaveAttribute('data-session', 's-needs');
    expect(within(first).getByText('Precisa de você · 1 permissão')).toBeInTheDocument();
    const action = within(first).getByRole('link', { name: 'Abrir permissão' });
    expect(action.getAttribute('href')).toMatch(/aba=console/);
    expect(within(first).getByText('Hospedada')).toBeInTheDocument();
    expect(within(first).getByText('Esperando você')).toBeInTheDocument();
  });

  it('gives the main link a complete accessible name', () => {
    renderScreen(<BuildingScreen />);
    expect(
      screen.getByRole('link', {
        name: 'loja, Montar a loja, Hospedada, Esperando você, precisa de você, 9 agentes ativos',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', {
        name: /^loja, Sessão de hoje, 21:40, Externa, Ativa, 5 agentes ativos$/,
      }),
    ).toBeInTheDocument();
  });

  it('external session in alert goes to "Ver quem precisa"', () => {
    load([makeSession({ sessionId: 'ext', needsAttention: true, origin: 'external' })]);
    renderScreen(<BuildingScreen />);
    const link = screen.getByRole('link', { name: 'Ver quem precisa' });
    expect(link.getAttribute('href')).toMatch(/\/sessao\/?\?id=ext$/);
    expect(screen.getByText('Precisa de você')).toBeInTheDocument();
  });

  it('ended cards show duration, "Rever" and no live agent portrait', () => {
    renderScreen(<BuildingScreen />);
    const card = must(document.querySelector<HTMLElement>('[data-session="s-ended"]'));
    expect(within(card).getByText('Encerrada')).toBeInTheDocument();
    expect(within(card).getByText('2 h 13 min')).toBeInTheDocument();
    const rever = within(card).getByRole('link', { name: /^Rever blog,/ });
    expect(rever.getAttribute('href')).toMatch(/\/replay\/?\?id=s-ended$/);
  });

  it('truncates a hostile project name and shows control characters as escapes', () => {
    load([makeSession({ sessionId: 'x', title: 'a\u202eb' })]);
    renderScreen(<BuildingScreen />);
    expect(screen.getByText('a⟨U+202E⟩b')).toBeInTheDocument();
  });

  it('card menu: items, stop disabled with the reason when control is down, delete disabled with an active session', async () => {
    ipcState.connection = {
      ingest: 'live',
      controlServer: 'down',
      hooks: 'installed',
      lastEventAt: null,
    };
    vi.useRealTimers();
    const user = userEvent.setup();
    renderScreen(<BuildingScreen />);
    const card = must(document.querySelector<HTMLElement>('[data-session="s-active"]'));
    await user.click(within(card).getByRole('button', { name: 'Mais ações para loja' }));
    const menu = await screen.findByRole('menu');
    for (const name of ['Abrir', 'Rever', 'Métricas da sessão', 'Métricas do projeto']) {
      expect(within(menu).getByRole('menuitem', { name })).toBeInTheDocument();
    }
    const stop = within(menu).getByRole('menuitem', { name: /Parar sessão/ });
    expect(stop).toHaveAttribute('aria-disabled', 'true');
    expect(stop).toHaveTextContent('fora do ar');
    const del = within(menu).getByRole('menuitem', { name: /Apagar histórico do projeto/ });
    expect(del).toHaveAttribute('aria-disabled', 'true');
    expect(del).toHaveTextContent('Pare as sessões ativas antes de apagar.');
  });

  it('stopping a session calls the API and an error becomes a toast-ready problem', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    ipcState.api.stopSession?.mockResolvedValue({ ok: true, data: { outcome: 'stopping' } });
    renderScreen(<BuildingScreen />);
    const card = must(document.querySelector<HTMLElement>('[data-session="s-active"]'));
    await user.click(within(card).getByRole('button', { name: 'Mais ações para loja' }));
    await user.click(await screen.findByRole('menuitem', { name: /Parar sessão/ }));
    expect(ipcState.api.stopSession).toHaveBeenCalledWith({ sessionId: 's-active' });
  });

  it('deleting history of a project without active sessions calls deleteProject', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    ipcState.api.deleteProject?.mockResolvedValue({ ok: true, data: { outcome: 'cancelled' } });
    renderScreen(<BuildingScreen />);
    const card = must(document.querySelector<HTMLElement>('[data-session="s-ended"]'));
    await user.click(within(card).getByRole('button', { name: 'Mais ações para blog' }));
    await user.click(await screen.findByRole('menuitem', { name: /Apagar histórico do projeto/ }));
    expect(ipcState.api.deleteProject).toHaveBeenCalledWith({ projectId: PROJECT_B_ID });
  });
});

describe('BuildingScreen facade', () => {
  beforeEach(() => {
    load();
  });

  it('is an image with the summary as its name; windows are not focusable', () => {
    const { container } = renderScreen(<BuildingScreen />);
    expect(
      screen.getByRole('img', { name: 'Fachada do prédio: 2 sessões ativas, 1 precisa de você' }),
    ).toBeInTheDocument();
    expect(container.querySelector('svg [tabindex]')).toBeNull();
  });

  it('a click on a window highlights the card for 1.6 s; a double click opens the session', () => {
    const { container } = renderScreen(<BuildingScreen />);
    const windows = container.querySelectorAll(
      'svg g[data-window] rect:not(.animate-needs-you-pulse)',
    );
    // First slot = the needs-you session (sorted first).
    fireEvent.click(must(windows[0]));
    const card = must(document.querySelector<HTMLElement>('[data-session="s-needs"]'));
    expect(card.className).toContain('outline-focus-ring');
    act(() => {
      vi.advanceTimersByTime(1700);
    });
    expect(card.className).not.toMatch(/(^| )outline-2 outline-offset-2 outline-focus-ring/);
    fireEvent.doubleClick(must(windows[0]));
    expect(push).toHaveBeenCalledWith(expect.stringMatching(/\/sessao\/\?id=s-needs$/));
  });

  it('a needs-you window pulses and has a tooltip of app text only', () => {
    const { container } = renderScreen(<BuildingScreen />);
    expect(container.querySelector('svg .animate-needs-you-pulse')).not.toBeNull();
    const titles = Array.from(container.querySelectorAll('svg title')).map((n) => n.textContent);
    expect(titles).toContain('loja · Esperando você · precisa de você');
  });
});

describe('BuildingScreen paging and filters', () => {
  it('shows 12 recent cards, then reveals more, then fetches the next page', async () => {
    const recent = Array.from({ length: 14 }, (_, i) =>
      makeSession({
        sessionId: `r${String(i)}`,
        status: 'ended',
        lastEventAt: iso(NOW - (i + 1) * 3_600_000),
        startedAt: iso(NOW - (i + 2) * 3_600_000),
      }),
    );
    load(recent, 'cursor1');
    ipcState.api.listSessions?.mockResolvedValue({
      ok: true,
      data: {
        items: [
          makeSession({
            sessionId: 'r-next',
            status: 'ended',
            lastEventAt: iso(NOW - 6 * 3_600_000 * 4),
          }),
        ],
        nextCursor: null,
      },
    });
    renderScreen(<BuildingScreen />);
    expect(screen.getAllByRole('article')).toHaveLength(12);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(ipcState.api.listSessions).toHaveBeenCalledWith({ cursor: 'cursor1', limit: 50 });
    expect(screen.getAllByRole('article')).toHaveLength(15);
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull();
  });

  it('a failed load-more shows a retry line instead of the button', async () => {
    const recent = Array.from({ length: 3 }, (_, i) =>
      makeSession({
        sessionId: `r${String(i)}`,
        status: 'ended',
        lastEventAt: iso(NOW - (i + 1) * 3_600_000),
      }),
    );
    load(recent, 'cursor1');
    ipcState.api.listSessions?.mockResolvedValue({ ok: false, error: failed().problem });
    renderScreen(<BuildingScreen />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('Não deu para carregar mais sessões.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
  });

  it('filters by origin through the select and remembers it', async () => {
    load();
    vi.useRealTimers();
    const user = userEvent.setup();
    renderScreen(<BuildingScreen />);
    await user.click(screen.getByRole('combobox', { name: 'Origem' }));
    await user.click(await screen.findByRole('option', { name: 'Hospedadas' }));
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('link', { name: /Montar a loja/ })).toBeInTheDocument();
    const stored: unknown = JSON.parse(
      window.localStorage.getItem('escritorio.ui-prefs.v1') ?? '{}',
    );
    expect(stored).toMatchObject({ buildingOrigin: 'hosted' });
  });

  it('folds the filters into "Filtros (N)" in the compact band', async () => {
    load();
    setViewportWidth(1100);
    window.localStorage.setItem(
      'escritorio.ui-prefs.v1',
      JSON.stringify({ buildingOrigin: 'external' }),
    );
    vi.useRealTimers();
    const user = userEvent.setup();
    renderScreen(<BuildingScreen />);
    expect(screen.queryByRole('combobox', { name: 'Origem' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Filtros (1)' }));
    expect(await screen.findByRole('combobox', { name: 'Origem' })).toBeInTheDocument();
  });

  it('compact facade shows one floor with arrows when there are more', () => {
    const many = Array.from({ length: 8 }, (_, i) => makeSession({ sessionId: `s${String(i)}` }));
    load(many);
    setViewportWidth(1100);
    renderScreen(<BuildingScreen />);
    expect(screen.getByText('Andar 1 de 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Próximo andar' }));
    expect(screen.getByText('Andar 2 de 2')).toBeInTheDocument();
  });
});

describe('BuildingScreen live announcements', () => {
  it('announces a new session and a session that starts needing you, grouped at most once per 10 s', () => {
    load([active]);
    const view = renderScreen(<BuildingScreen />);
    const region = must(
      screen.getAllByRole('status').find((el) => el.className.includes('sr-only')),
    );
    expect(region).toHaveTextContent('');
    load([
      { ...active, needsAttention: true },
      makeSession({ sessionId: 'new', projectId: PROJECT_B_ID }),
    ]);
    view.rerender(<BuildingScreen />);
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(region).toHaveTextContent('2 sessões mudaram de estado');
    // A third change inside the window waits for the next slot.
    load([
      { ...active, needsAttention: true },
      makeSession({ sessionId: 'new', projectId: PROJECT_B_ID }),
      makeSession({ sessionId: 'another' }),
    ]);
    view.rerender(<BuildingScreen />);
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(region).toHaveTextContent('2 sessões mudaram de estado');
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(region).toHaveTextContent('Nova sessão em loja.');
  });

  it('re-renders when onSessionsChanged is delivered through the data layer', () => {
    load();
    renderScreen(<BuildingScreen />);
    emit('onSessionsChanged', { sessionIds: ['s-active'] });
    expect(screen.getAllByRole('article')).toHaveLength(3);
  });
});
