import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NOW,
  PROJECT_B_ID,
  PROJECT_ID,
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

import { HistoryScreen } from './history-screen';
import { filterHistory, historyFilterCount } from './history-model';

vi.mock('@/lib/ipc', async () => (await import('@/components/shell/test-support')).ipcModuleMock);
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/historico/',
}));

const iso = (ms: number) => new Date(ms).toISOString();
const DAY = 86_400_000;

const live = makeSession({
  sessionId: 'live',
  status: 'active',
  startedAt: iso(NOW - 32 * 60_000),
  lastEventAt: iso(NOW - 1000),
});
const yesterday = makeSession({
  sessionId: 'yesterday',
  projectId: PROJECT_B_ID,
  status: 'ended',
  origin: 'hosted',
  title: 'Blog novo',
  startedAt: iso(NOW - DAY - 2 * 3_600_000 - 13 * 60_000),
  lastEventAt: iso(NOW - DAY),
});
const old = makeSession({
  sessionId: 'old',
  status: 'stopped',
  startedAt: iso(NOW - 40 * DAY - 41 * 60_000),
  lastEventAt: iso(NOW - 40 * DAY),
});

function load(sessions = [live, yesterday, old], next: string | null = null) {
  setQuery('listSessions', ready(page(sessions, next)));
  setQuery(
    'listProjects',
    ready(
      page([makeProject({ name: 'loja' }), makeProject({ projectId: PROJECT_B_ID, name: 'blog' })]),
    ),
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
  setViewportWidth(1440);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('history model', () => {
  it('filters by project, origin and period', () => {
    const all = [live, yesterday, old];
    const base = { project: 'all', origin: 'all', period: 'all' } as const;
    expect(filterHistory(all, base, NOW)).toHaveLength(3);
    expect(filterHistory(all, { ...base, period: 30 }, NOW).map((s) => s.sessionId)).toEqual([
      'live',
      'yesterday',
    ]);
    expect(filterHistory(all, { ...base, period: 7 }, NOW)).toHaveLength(2);
    expect(filterHistory(all, { ...base, origin: 'hosted' }, NOW)).toEqual([yesterday]);
    expect(filterHistory(all, { ...base, project: PROJECT_B_ID }, NOW)).toEqual([yesterday]);
  });
  it('counts the filters that narrow the list', () => {
    expect(historyFilterCount({ project: 'all', origin: 'all', period: 30 })).toBe(0);
    expect(historyFilterCount({ project: 'x', origin: 'hosted', period: 7 })).toBe(3);
    expect(historyFilterCount({ project: 'all', origin: 'all', period: 'all' })).toBe(0);
  });
});

describe('HistoryScreen', () => {
  it('lists executions in a table with caption, headers, "ao vivo", duration and "indisponível" events', async () => {
    load();
    const { container } = renderScreen(<HistoryScreen />);
    expect(screen.getByRole('heading', { level: 1, name: 'Histórico' })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Execuções' });
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(headers.slice(0, 5)).toEqual(['Projeto', 'Sessão', 'Origem', 'Duração', 'Eventos']);
    expect(within(table).getByRole('columnheader', { name: 'Sessão' })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2); // the 40-day-old one is outside the default 30 days
    expect(rows[0]).toHaveTextContent('hoje, 21:18 · ao vivo');
    expect(rows[0]).toHaveTextContent('31 min');
    expect(rows[0]).toHaveTextContent('Externa');
    expect(rows[1]).toHaveTextContent('2 h 13 min');
    expect(rows[1]).toHaveTextContent('Hospedada');
    expect(rows[1]).toHaveTextContent('Blog novo');
    expect(rows[1]).toHaveTextContent('indisponível');
    vi.useRealTimers();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('C-12: a hosted session still open lasts until now (it may be waiting for the user), not until its last event', () => {
    const waiting = makeSession({
      sessionId: 'waiting',
      status: 'waiting_user',
      origin: 'hosted',
      startedAt: iso(NOW - 5 * 60_000),
      lastEventAt: iso(NOW - 4 * 60_000 - 50_000),
    });
    load([waiting, live]);
    renderScreen(<HistoryScreen />);
    const rows = within(screen.getByRole('table', { name: 'Execuções' })).getAllByRole('row').slice(1);
    const row = rows.find((r) => r.textContent.includes('Hospedada'));
    expect(row).toBeDefined();
    expect(row).toHaveTextContent('5 min');
    expect(row).not.toHaveTextContent('menos de 1 min');
    // An external session keeps counting up to its last event.
    expect(rows.find((r) => r.textContent.includes('Externa'))).toHaveTextContent('31 min');
  });

  it('shows eventCount in the Eventos column (pt-BR thousands) and "indisponível" without it', () => {
    setQuery(
      'listSessions',
      ready(
        page([
          { ...live, eventCount: 20412 },
          { ...yesterday, eventCount: 0 },
          {
            ...makeSession({
              sessionId: 'no-count',
              startedAt: live.startedAt,
              lastEventAt: live.lastEventAt,
            }),
          },
        ]),
      ),
    );
    setQuery('listProjects', ready(page([makeProject({ name: 'loja' })])));
    renderScreen(<HistoryScreen />);
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    const cell = (row: HTMLElement) => within(row).getAllByRole('cell')[4];
    expect(cell(must(rows[0]))).toHaveTextContent('20.412');
    // 0 is a real number, not "indisponível".
    expect(rows.some((row) => cell(row)?.textContent === '0')).toBe(true);
    expect(rows.some((row) => cell(row)?.textContent === 'indisponível')).toBe(true);
  });

  it('"Rever" has a full accessible name and links to the replay', () => {
    load();
    renderScreen(<HistoryScreen />);
    const link = screen.getByRole('link', { name: 'Rever blog, Blog novo' });
    expect(link.getAttribute('href')).toMatch(/\/replay\/?\?id=yesterday$/);
  });

  it('"Tudo" shows older runs; the period is remembered', async () => {
    load();
    vi.useRealTimers();
    const user = userEvent.setup();
    renderScreen(<HistoryScreen />);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Período' }), 'Tudo');
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(4);
    expect(window.localStorage.getItem('escritorio.ui-prefs.v1')).toContain(
      '"historyPeriod":"all"',
    );
  });

  it('shows the skeleton rows after 300 ms of loading', () => {
    const { container } = renderScreen(<HistoryScreen />);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(8);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('empty state', () => {
    load([]);
    renderScreen(<HistoryScreen />);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Nenhuma execução ainda' }),
    ).toBeInTheDocument();
  });

  it('empty by filter offers to clear', () => {
    load([old]);
    renderScreen(<HistoryScreen />);
    expect(screen.getByText('Nenhuma execução com esses filtros.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('error keeps the rows and retries', () => {
    load();
    const view = renderScreen(<HistoryScreen />);
    setQuery('listSessions', failed());
    view.rerender(<HistoryScreen />);
    expect(
      screen.getByText('Não deu para carregar o histórico. Tente de novo.'),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('row').length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(ipcState.refetch).toHaveBeenCalled();
  });

  it('error without data shows only the error and the empty state is not claimed', () => {
    setQuery('listSessions', failed());
    setQuery('listProjects', ready(page([])));
    renderScreen(<HistoryScreen />);
    expect(
      screen.getByText('Não deu para carregar o histórico. Tente de novo.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Nenhuma execução ainda' })).toBeNull();
  });

  it('loads more with the cursor, and a failure leaves a retry', async () => {
    load([live], 'c1');
    ipcState.api.listSessions?.mockResolvedValueOnce({ ok: false, error: failed().problem });
    renderScreen(<HistoryScreen />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('Não deu para carregar mais execuções.')).toBeInTheDocument();
    ipcState.api.listSessions?.mockResolvedValueOnce({
      ok: true,
      data: { items: [yesterday], nextCursor: null },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull();
    expect(ipcState.api.listSessions).toHaveBeenCalledWith({ cursor: 'c1', limit: 50 });
  });

  it('compact band: no origin column (chip in the session cell) and "Filtros" popover', () => {
    load();
    setViewportWidth(1100);
    renderScreen(<HistoryScreen />);
    expect(screen.queryByRole('columnheader', { name: 'Origem' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Filtros' })).toBeInTheDocument();
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(within(must(rows[0])).getByText('Externa')).toBeInTheDocument();
  });

  it('ids used by the fixtures are stable', () => {
    expect(PROJECT_ID).not.toBe(PROJECT_B_ID);
  });
});
