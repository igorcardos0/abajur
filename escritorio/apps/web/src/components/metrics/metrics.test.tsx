import {
  IPC_METHOD_NAMES,
  problem,
  type EscritorioApi,
  type InvokeMethodName,
  type IpcOutput,
  type Result,
  type SubscribeMethodName,
} from '@escritorio/contracts';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/feedback/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createTestApi, expectedOf, loadFixtureEvents, must } from '@/lib/fixtures/testing';
import type { FixtureApi } from '@/lib/fixtures/types';
import { EscritorioProvider } from '@/lib/ipc';
import { registerNativeConfirmHandler } from '@/lib/ipc/native-confirm';
import { seriousViolations } from '@/test/axe';

import { formatCompact, formatDuration, formatInteger, formatPercent, niceMax } from './format';
import { MetricsView } from './metrics-view';
import {
  agentRows,
  categoryRows,
  groupByLead,
  sortDescending,
  taskBars,
  totalTokens,
  type MetricsV0,
} from './model';

// The fixture adapter parses megabytes on first use; a loaded machine needs more than the 1 s default.
configure({ asyncUtilTimeout: 10_000 });

type Overrides = Partial<Record<InvokeMethodName, (input?: unknown) => Promise<Result<unknown>>>>;

const fixtures: FixtureApi[] = [];
let unregister: (() => void) | null = null;
beforeEach(() => {
  unregister = registerNativeConfirmHandler(() => Promise.resolve(true));
});
afterEach(() => {
  unregister?.();
  vi.useRealTimers();
  for (const f of fixtures.splice(0)) f.fixture.dispose();
});

function Providers({ api, children }: { api: EscritorioApi; children: ReactNode }) {
  return (
    <EscritorioProvider api={api}>
      <ToastProvider>
        <TooltipProvider>{children}</TooltipProvider>
      </ToastProvider>
    </EscritorioProvider>
  );
}

function fixtureApi(options: Parameters<typeof createTestApi>[0] = {}): FixtureApi {
  const { api } = createTestApi(options);
  fixtures.push(api);
  return api;
}

/** The fixture API with a few methods replaced (states the fixtures do not produce). */
function stub(base: EscritorioApi, overrides: Overrides): EscritorioApi {
  return new Proxy(base, {
    get(target, prop, receiver) {
      const override = overrides[prop as InvokeMethodName];
      return override ?? (Reflect.get(target, prop, receiver) as unknown);
    },
  });
}

const EMPTY_METRICS: MetricsV0 = {
  version: 0,
  scope: 'session',
  id: 'x',
  from: null,
  to: null,
  durationMs: null,
  tokens: null,
  toolCalls: 0,
  errors: 0,
  agents: [],
};
const LANDING = expectedOf('landing-pequena').sessions[0] ?? '';

function tile(label: string): HTMLElement {
  return screen.getByRole('group', { name: label });
}

describe('session scope with the real fixtures', () => {
  it('shows the figures of the expected.json, the four charts with their tables, and the bottlenecks', async () => {
    const expected = expectedOf('landing-pequena');
    const { container } = render(
      <Providers api={fixtureApi()}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    await waitFor(() => {
      expect(
        within(tile('Ações')).getByText(formatInteger(expected.totals.tool_calls)),
      ).toBeInTheDocument();
    });
    expect(
      within(tile('Erros')).getByText(formatInteger(expected.totals.tool_errors)),
    ).toBeInTheDocument();
    expect(
      within(tile('Erros')).getByText(
        `${formatPercent(expected.totals.tool_errors / expected.totals.tool_calls)} % das ações`,
      ),
    ).toBeInTheDocument();
    expect(
      within(tile('Duração')).getByText(
        formatDuration(Date.parse(expected.last_ts) - Date.parse(expected.first_ts)),
      ),
    ).toBeInTheDocument();
    expect(within(tile('Sessões')).getByText('1')).toBeInTheDocument();
    const tokens = expected.totals.tokens;
    expect(
      within(tile('Tokens')).getByText(`${formatCompact(tokens?.input ?? 0)} entrada`),
    ).toBeInTheDocument();
    expect(
      within(tile('Tokens')).getByText(`${formatCompact(tokens?.output ?? 0)} saída`),
    ).toBeInTheDocument();

    for (const title of [
      'Duração por agente',
      'Tokens por agente',
      'Linha do tempo das tarefas',
      'Ações e erros por categoria',
    ]) {
      expect(screen.getByRole('figure', { name: title })).toBeInTheDocument();
    }
    // every chart is decorative (aria-hidden) and has its table, hidden from sight but there for readers
    expect(
      container.querySelectorAll('figure svg[aria-hidden="true"]').length,
    ).toBeGreaterThanOrEqual(4);
    expect(screen.getAllByRole('table').length).toBeGreaterThanOrEqual(4);
    expect(screen.getByRole('heading', { name: 'Gargalos' })).toBeInTheDocument();
    expect(
      screen.getAllByText(
        'Os gargalos aparecem quando as métricas detalhadas estiverem disponíveis.',
      ).length,
    ).toBeGreaterThanOrEqual(2);
    const replayLinks = screen.getAllByRole('link', { name: 'Ver no replay' });
    expect(replayLinks.length).toBeGreaterThan(0);
    const href = replayLinks[0]?.getAttribute('href') ?? '';
    expect(href).toContain('/replay');
    expect(href).toContain(`id=${LANDING}`);
  });

  it('the legend names the areas with their shape, and the categories chart gets its events from the timeline', async () => {
    render(
      <Providers api={fixtureApi()}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    const duration = await screen.findByRole('figure', { name: 'Duração por agente' });
    const legend = within(duration).getByRole('list', { name: 'Áreas' });
    expect(within(legend).getByText('TechLead')).toBeInTheDocument();
    expect(legend.querySelectorAll('svg path').length).toBe(
      within(legend).getAllByRole('listitem').length,
    );
    const categories = await screen.findByRole('figure', { name: 'Ações e erros por categoria' });
    await waitFor(() => {
      expect(within(categories).getAllByRole('row').length).toBeGreaterThan(3);
    });
    const events = await loadFixtureEvents('landing-pequena');
    const calls = events.filter((e) => e.kind === 'tool_start' || e.kind === 'question').length;
    const rows = within(categories).getAllByRole('row').slice(1);
    const total = rows.reduce(
      (sum, row) =>
        sum + Number(within(row).getAllByRole('cell')[0]?.textContent.replace(/\./g, '') ?? 0),
      0,
    );
    expect(total).toBe(calls);
  });

  it('switches to the tables and sorts a column; the choice is a radio group with arrow keys', async () => {
    const user = userEvent.setup();
    render(
      <Providers api={fixtureApi()}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    const group = await screen.findByRole('radiogroup', { name: 'Métricas' });
    expect(within(group).getByRole('radio', { name: 'Gráfico' })).toBeChecked();
    await user.click(within(group).getByRole('radio', { name: 'Tabela' }));
    expect(within(group).getByRole('radio', { name: 'Tabela' })).toBeChecked();
    const durationTable = within(
      await screen.findByRole('region', { name: 'Duração por agente em tabela' }),
    ).getByRole('table');
    const header = within(durationTable).getByRole('columnheader', { name: /Duração/ });
    expect(header).toHaveAttribute('aria-sort', 'descending');
    await user.click(within(header).getByRole('button'));
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    const durations = within(durationTable)
      .getAllByRole('row')
      .slice(1)
      .map((r) => within(r).getAllByRole('cell').at(-1)?.textContent ?? '');
    expect(durations.length).toBeGreaterThan(5);
    // keyboard: arrows move the choice
    within(group).getByRole('radio', { name: 'Tabela' }).focus();
    await user.keyboard('{ArrowLeft}');
    expect(within(group).getByRole('radio', { name: 'Gráfico' })).toBeChecked();
  });

  it('has no serious accessibility violation, in chart and in table mode', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Providers api={fixtureApi()}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    await screen.findByRole('figure', { name: 'Duração por agente' });
    await waitFor(() => {
      expect(
        within(screen.getByRole('figure', { name: 'Ações e erros por categoria' })).getAllByRole(
          'row',
        ).length,
      ).toBeGreaterThan(3);
    });
    expect(await seriousViolations(container)).toEqual([]);
    await user.click(screen.getByRole('radio', { name: 'Tabela' }));
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('an active session says the figures are partial and refreshes them every 30 s', async () => {
    const api = fixtureApi({ speed: 30 });
    const live = expectedOf('produto-medio').sessions[0] ?? '';
    const getMetrics = vi.spyOn(api, 'getMetrics');
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    render(
      <Providers api={api}>
        <MetricsView scope="session" sessionId={live} />
      </Providers>,
    );
    expect(await screen.findByText('Parcial · atualiza a cada 30 s')).toBeInTheDocument();
    const calls = getMetrics.mock.calls.length;
    await act(async () => {
      vi.advanceTimersByTime(30_100);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(getMetrics.mock.calls.length).toBeGreaterThan(calls);
    });
  });
});

describe('what is not there is "indisponível", never 0', () => {
  it('a tile and a bar without a value say so, with the reason', async () => {
    const metrics: MetricsV0 = {
      ...EMPTY_METRICS,
      scope: 'session',
      from: '2026-10-28T10:00:00.000Z',
      to: '2026-10-28T10:30:00.000Z',
      durationMs: 1_800_000,
      toolCalls: 12,
      errors: 0,
      agents: [
        {
          agentId: null,
          agentType: 'techlead',
          durationMs: 1_800_000,
          tokens: null,
          toolCalls: 12,
          errors: 0,
        },
        {
          agentId: 'a1',
          agentType: 'frontend-ui',
          durationMs: null,
          tokens: null,
          toolCalls: 0,
          errors: 0,
        },
      ],
    };
    const api = stub(fixtureApi(), {
      getMetrics: () => Promise.resolve({ ok: true, data: metrics }),
    });
    const { container } = render(
      <Providers api={api}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    await waitFor(() => {
      expect(within(tile('Duração')).getByText('30 min')).toBeInTheDocument();
    });
    const tokens = tile('Tokens');
    expect(within(tokens).getByText('indisponível')).toBeInTheDocument();
    expect(tokens).not.toHaveTextContent(/\b0\b/);
    // the reason is available to assistive technology and on hover
    expect(
      within(tokens).getByText('O Claude Code não informou tokens deste agente.'),
    ).toBeInTheDocument();
    expect(within(tokens).getByText('indisponível')).toHaveAttribute(
      'title',
      'O Claude Code não informou tokens deste agente.',
    );
    // hatched bars with the word, not a bar of length zero
    expect(container.querySelectorAll('figure svg pattern').length).toBeGreaterThan(0);
    expect(
      within(screen.getByRole('figure', { name: 'Tokens por agente' })).getAllByText('indisponível')
        .length,
    ).toBeGreaterThan(0);
    const durationTable = within(
      screen.getByRole('figure', { name: 'Duração por agente' }),
    ).getByRole('table');
    expect(within(durationTable).getByText('indisponível')).toBeInTheDocument();
  });

  it('everything unavailable gets the local notice, and a session without tools says so in the charts', async () => {
    const api = stub(fixtureApi(), {
      getMetrics: () => Promise.resolve({ ok: true, data: EMPTY_METRICS }),
    });
    render(
      <Providers api={api}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    expect(
      await screen.findByText(/As métricas desta sessão estão indisponíveis/),
    ).toBeInTheDocument();
    expect(within(tile('Duração')).getByText('indisponível')).toBeInTheDocument();
    expect(within(tile('Tokens')).getByText('indisponível')).toBeInTheDocument();
    expect(screen.getAllByText('Nenhuma ferramenta usada nesta sessão.').length).toBeGreaterThan(0);
  });
});

describe('states', () => {
  it('shows the skeleton only after 300 ms, then the error with a way to try again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let calls = 0;
    const gate: { release: () => void } = { release: () => undefined };
    const api = stub(fixtureApi(), {
      getMetrics: () => {
        calls += 1;
        if (calls === 1) {
          return new Promise<Result<unknown>>((resolve) => {
            gate.release = () => {
              resolve({ ok: false, error: problem('INTERNAL_ERROR') });
            };
          });
        }
        return Promise.resolve({ ok: true, data: EMPTY_METRICS });
      },
    });
    const { container } = render(
      <Providers api={api}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(0);
    await act(async () => {
      vi.advanceTimersByTime(350);
      await Promise.resolve();
    });
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThanOrEqual(5);
    vi.useRealTimers();
    await act(async () => {
      gate.release();
      await Promise.resolve();
    });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Não deu para calcular as métricas');
    fireEvent.click(within(alert).getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
    expect(calls).toBe(2);
  });

  it('NOT_FOUND is its own message', async () => {
    const api = stub(fixtureApi(), {
      getMetrics: () => Promise.resolve({ ok: false, error: problem('NOT_FOUND') }),
    });
    render(
      <Providers api={api}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    expect(await screen.findByText('Este projeto ou sessão não existe mais.')).toBeInTheDocument();
  });
});

describe('project scope', () => {
  it('opens on the most recent project, adds its sessions up, and tells the route when the project changes', async () => {
    const onProjectChange = vi.fn();
    const user = userEvent.setup();
    render(
      <Providers api={fixtureApi()}>
        <MetricsView scope="project" projectId={null} onProjectChange={onProjectChange} />
      </Providers>,
    );
    const projectSelect = await screen.findByRole('combobox', { name: 'Projeto' });
    expect(projectSelect).toHaveTextContent('Clínica Patas');
    const expected = expectedOf('com-erro-e-correcao');
    await waitFor(() => {
      expect(
        within(tile('Ações')).getByText(formatInteger(expected.totals.tool_calls)),
      ).toBeInTheDocument();
    });
    expect(within(tile('Sessões')).getByText('1')).toBeInTheDocument();
    // the project-level charts that need per-task data say they are not there yet
    expect(
      screen.getAllByText(
        'Os gargalos aparecem quando as métricas detalhadas estiverem disponíveis.',
      ).length,
    ).toBeGreaterThanOrEqual(3);

    await user.click(projectSelect);
    await user.click(await screen.findByRole('option', { name: 'Café Aurora' }));
    expect(onProjectChange).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f-]{36}$/));
    await waitFor(() => {
      expect(
        within(tile('Ações')).getByText(
          formatInteger(expectedOf('landing-pequena').totals.tool_calls),
        ),
      ).toBeInTheDocument();
    });
  });

  it('honors the project of the URL and has a session filter', async () => {
    const api = fixtureApi();
    const projects = await api.listProjects({});
    const aurora = projects.ok
      ? projects.data.items.find((p) => p.name === 'Café Aurora')
      : undefined;
    const user = userEvent.setup();
    render(
      <Providers api={api}>
        <MetricsView scope="project" projectId={aurora?.projectId ?? null} />
      </Providers>,
    );
    expect(await screen.findByRole('combobox', { name: 'Projeto' })).toHaveTextContent(
      'Café Aurora',
    );
    const sessions = screen.getByRole('combobox', { name: 'Sessões' });
    expect(sessions).toHaveTextContent('Todas');
    await user.click(sessions);
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      'Todas',
      expect.stringMatching(/out/) as unknown as string,
    ]);
    await user.click(must(options[1]));
    // one session: the task chart now has data
    expect(
      await screen.findByRole('figure', { name: 'Linha do tempo das tarefas' }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        within(screen.getByRole('figure', { name: 'Linha do tempo das tarefas' })).getAllByRole(
          'row',
        ).length,
      ).toBeGreaterThan(5);
    });
  });

  it('no project at all and a project without sessions have their own messages', async () => {
    const empty = render(
      <Providers api={fixtureApi({ scenario: { list: 'empty' } })}>
        <MetricsView scope="project" projectId={null} />
      </Providers>,
    );
    expect(await screen.findByText('Nenhuma métrica ainda')).toBeInTheDocument();
    expect(screen.getByText('As métricas aparecem depois da primeira sessão.')).toBeInTheDocument();
    empty.unmount();

    const api = stub(fixtureApi(), {
      listSessions: () => Promise.resolve({ ok: true, data: { items: [], nextCursor: null } }),
    });
    render(
      <Providers api={api}>
        <MetricsView scope="project" projectId={null} />
      </Providers>,
    );
    expect(await screen.findByText('Este projeto ainda não tem sessões.')).toBeInTheDocument();
  });

  it('deleting the history of a project: disabled while a session is active, confirmed by the native dialog otherwise', async () => {
    const api = fixtureApi({ speed: 30 });
    const projects = await api.listProjects({});
    const items = projects.ok ? projects.data.items : [];
    const live = items.find((p) => p.name === 'Bistrô Ponto');
    const aurora = items.find((p) => p.name === 'Café Aurora');
    const user = userEvent.setup();

    const first = render(
      <Providers api={api}>
        <MetricsView scope="project" projectId={live?.projectId ?? null} />
      </Providers>,
    );
    const blocked = await screen.findByRole('button', { name: 'Apagar histórico do projeto' });
    expect(blocked).toHaveAttribute('aria-disabled', 'true');
    expect(blocked).toHaveAccessibleDescription('Pare as sessões ativas antes de apagar.');
    first.unmount();

    render(
      <Providers api={api}>
        <MetricsView scope="project" projectId={aurora?.projectId ?? null} />
      </Providers>,
    );
    const button = await screen.findByRole('button', { name: 'Apagar histórico do projeto' });
    expect(button).toHaveAttribute('aria-disabled', 'false');
    await user.click(button);
    expect(
      await screen.findByText('Histórico de "Café Aurora" apagado deste computador.'),
    ).toBeInTheDocument();
    const left = await api.listProjects({});
    expect(left.ok && left.data.items.map((p) => p.name)).not.toContain('Café Aurora');
  });

  it('has no serious accessibility violation', async () => {
    const { container } = render(
      <Providers api={fixtureApi()}>
        <MetricsView scope="project" projectId={null} />
      </Providers>,
    );
    await waitFor(() => {
      expect(
        within(tile('Ações')).getByText(
          formatInteger(expectedOf('com-erro-e-correcao').totals.tool_calls),
        ),
      ).toBeInTheDocument();
    });
    expect(await seriousViolations(container)).toEqual([]);
  });
});

describe('formatting and derivations', () => {
  it('abbreviates the big numbers and writes durations in pt-BR', () => {
    expect(
      [0, 12_480, 99_999, 100_000, 410_000, 999_499, 1_200_000, 84_573_616].map(formatCompact),
    ).toEqual(['0', '12.480', '99.999', '100 mil', '410 mil', '999 mil', '1,2 mi', '84,6 mi']);
    expect(formatInteger(1_234_567)).toBe('1.234.567');
    expect([0, 45_000, 58 * 60_000, 130 * 60_000, 3_600_000].map(formatDuration)).toEqual([
      '0 s',
      '45 s',
      '58 min',
      '2 h 10 min',
      '1 h',
    ]);
    expect(formatPercent(0.0081)).toBe('0,8');
    expect([0, 0.3, 1, 1.3, 2.2, 4, 7, 12, 83_000].map(niceMax)).toEqual([
      1, 0.5, 1, 2, 2.5, 5, 10, 20, 100_000,
    ]);
  });

  it('groups the tokens of a lead with its subagents and keeps unavailable rows last', () => {
    const t = (n: number) => ({ input: n, output: n, cacheCreation: 0, cacheRead: 0 });
    const metrics: MetricsV0 = {
      ...EMPTY_METRICS,
      agents: [
        {
          agentId: null,
          agentType: 'techlead',
          durationMs: 100,
          tokens: t(1),
          toolCalls: 1,
          errors: 0,
        },
        {
          agentId: 'l',
          agentType: 'lead-frontend',
          durationMs: 50,
          tokens: t(2),
          toolCalls: 1,
          errors: 0,
        },
        {
          agentId: 's1',
          agentType: 'frontend-ui',
          durationMs: 20,
          tokens: t(3),
          toolCalls: 1,
          errors: 1,
        },
        {
          agentId: 's2',
          agentType: 'frontend-cro-analytics',
          durationMs: null,
          tokens: null,
          toolCalls: 0,
          errors: 0,
        },
        {
          agentId: 'v',
          agentType: 'general-purpose',
          durationMs: 5,
          tokens: null,
          toolCalls: 0,
          errors: 0,
        },
      ],
    };
    const rows = agentRows(metrics);
    expect(rows.map((r) => r.label)).toEqual([
      'TechLead',
      'Lead de Frontend',
      'UI',
      'CRO e Analytics',
      'Visitante',
    ]);
    const grouped = groupByLead(rows);
    const frontend = grouped.find((r) => r.label === 'Lead de Frontend');
    expect(frontend).toMatchObject({ durationMs: 70, toolCalls: 2, errors: 1 });
    expect(frontend?.tokens && totalTokens(frontend.tokens)).toBe(2 * 2 + 3 * 2);
    expect(grouped.find((r) => r.name === 'general-purpose')?.tokens).toBeNull();
    const sorted = sortDescending(rows, (r) => (r.tokens === null ? null : totalTokens(r.tokens)));
    expect(sorted.map((r) => r.name)).toEqual([
      'frontend-ui',
      'lead-frontend',
      'techlead',
      'frontend-cro-analytics',
      'general-purpose',
    ]);
  });

  it('builds the categories and the task bars from the events of a fixture', async () => {
    const events = await loadFixtureEvents('com-erro-e-correcao');
    const categories = categoryRows(events);
    const calls = events.filter((e) => e.kind === 'tool_start' || e.kind === 'question').length;
    expect(categories.reduce((s, c) => s + c.actions, 0)).toBe(calls);
    expect(categories.reduce((s, c) => s + c.errors, 0)).toBe(
      events.filter((e) => e.kind === 'tool_error').length,
    );
    expect(categories.every((c) => c.label.length > 0)).toBe(true);
    const expected = expectedOf('com-erro-e-correcao');
    const bars = taskBars(events, expected.first_ts, expected.last_ts);
    expect(bars[0]).toMatchObject({ key: 'main', startMs: 0, area: 'techlead' });
    expect(bars.length).toBe(Object.keys(expected.agents).length);
    expect(bars.every((b) => b.endMs === null || b.endMs >= b.startMs)).toBe(true);
    expect(taskBars(events, null, null)).toEqual([]);
  });

  it('exports every hook-free method of the contract the screen needs (guard against renamed methods)', () => {
    const used: (InvokeMethodName | SubscribeMethodName)[] = [
      'getMetrics',
      'listProjects',
      'listSessions',
      'getSessionTimeline',
      'deleteProject',
    ];
    for (const name of used) expect(IPC_METHOD_NAMES).toContain(name);
    const output: IpcOutput<'getMetrics'> = EMPTY_METRICS;
    expect(output.version).toBe(0);
  });
});
