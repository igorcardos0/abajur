import {
  IPC_METHOD_NAMES,
  MetricsV1Schema,
  problem,
  type EscritorioApi,
  type InvokeMethodName,
  type Result,
} from '@escritorio/contracts';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/feedback/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createTestApi, expectedOf, must } from '@/lib/fixtures/testing';
import type { FixtureApi } from '@/lib/fixtures/types';
import { EscritorioProvider } from '@/lib/ipc';
import { registerNativeConfirmHandler } from '@/lib/ipc/native-confirm';
import { seriousViolations } from '@/test/axe';

import { formatCompact, formatDuration, formatInteger, formatPercent, niceMax } from './format';
import { MetricsView } from './metrics-view';
import {
  agentRows,
  categoryOfTool,
  categoryRows,
  groupByLead,
  sessionBottlenecks,
  sortDescending,
  taskBars,
  totalTokens,
  type AgentMetricsV1,
  type SessionMetricsV1,
  type Tokens,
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

const LANDING = must(expectedOf('landing-pequena').sessions[0]);
const FROM = '2026-10-28T10:00:00.000Z';
const TO = '2026-10-28T10:30:00.000Z';

const tokens = (n: number): Tokens => ({
  input: n,
  output: n,
  cacheCreation: 0,
  cacheRead: 0,
  total: 2 * n,
});

function agentV1(over: Partial<AgentMetricsV1> & Pick<AgentMetricsV1, 'agentKey'>): AgentMetricsV1 {
  return {
    agentId: over.agentKey === 'main' ? null : over.agentKey,
    agentType: null,
    name: over.agentKey,
    role: 'sub',
    area: null,
    parent: over.agentKey === 'main' ? null : 'main',
    start: FROM,
    startInferred: false,
    end: TO,
    open: false,
    durationMs: 1_800_000,
    elapsedMs: null,
    toolCalls: 0,
    toolErrors: 0,
    errorRate: null,
    interrupts: 0,
    messages: 0,
    tokens: null,
    tokensSubtree: null,
    toolMs: null,
    userWaitMs: 0,
    userWaits: 0,
    openWaits: 0,
    pausedMs: 0,
    stoppedByUser: false,
    maxGapMs: null,
    maxGapStart: null,
    maxGapEnd: null,
    filesWritten: [],
    filesRead: 0,
    correctionFiles: 0,
    correctionEdits: 0,
    byTool: {},
    byCategory: {},
    byModel: {},
    ...over,
  };
}

function sessionV1(over: Partial<SessionMetricsV1> = {}): SessionMetricsV1 {
  return {
    version: 1,
    scope: 'session',
    sessionId: LANDING,
    projectDir: null,
    from: FROM,
    to: TO,
    durationMs: 1_800_000,
    active: false,
    asOf: TO,
    events: 40,
    eventsByKind: {},
    eventsBySource: {},
    agents: {},
    tasks: [],
    waves: [],
    corrections: [],
    reverifications: [],
    internalAgents: [],
    unfinishedToolCalls: 0,
    userActions: {},
    messagesDeliveredRatio: null,
    totals: {
      agents: 0,
      teamAgents: 0,
      visitors: 0,
      toolCalls: 0,
      toolErrors: 0,
      tokens: null,
      tokensCoverage: null,
      userWaitMs: 0,
    },
    byModel: {},
    bottlenecks: {
      slowestAgents: [],
      slowestTasks: [],
      mostCorrected: [],
      mostErrors: [],
      mostWaiting: [],
      largestGaps: [],
      slowestTools: [],
    },
    freshness: { metricsVersion: 1, computedMs: 0, throughSeq: 40, stale: false },
    ...over,
  };
}

const EMPTY_SESSION = sessionV1({ events: 0, durationMs: 0, to: FROM });

function tile(label: string): HTMLElement {
  return screen.getByRole('group', { name: label });
}

describe('session scope with the real fixtures', () => {
  it('shows the figures of the expected.json, the four charts with their tables, and the bottlenecks', async () => {
    const expected = expectedOf('landing-pequena');
    const api = fixtureApi();
    const v0 = vi.spyOn(api, 'getMetrics');
    const timeline = vi.spyOn(api, 'getSessionTimeline');
    const { container } = render(
      <Providers api={api}>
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
    const total = expected.totals.tokens;
    expect(
      within(tile('Tokens')).getByText(`${formatCompact(total?.input ?? 0)} entrada`),
    ).toBeInTheDocument();
    expect(
      within(tile('Tokens')).getByText(`${formatCompact(total?.output ?? 0)} saída`),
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
    // the bottlenecks come from the v1 metrics now: the lists have items, each with its replay link
    const bottlenecks = screen.getByRole('region', { name: 'Gargalos' });
    expect(within(bottlenecks).getByRole('list', { name: 'Mais lentos' })).toBeInTheDocument();
    expect(
      within(bottlenecks).queryByText(
        'Os gargalos aparecem quando as métricas detalhadas estiverem disponíveis.',
      ),
    ).toBeNull();
    const replayLinks = within(bottlenecks).getAllByRole('link', { name: 'Ver no replay' });
    expect(replayLinks.length).toBeGreaterThan(0);
    // QA-213 (WCAG 1.4.1, axe link-in-text-block): a link inside a block of text is underlined, not told apart by colour only
    for (const link of screen.getAllByRole('link')) {
      if (link.closest('nav') !== null) continue;
      expect(link.className.split(/\s+/u), link.textContent).toContain('underline');
    }
    const href = replayLinks[0]?.getAttribute('href') ?? '';
    expect(href).toContain('/replay');
    expect(href).toContain(`id=${LANDING}`);
    // the screen no longer reads the obsolete v0 metrics nor pages the timeline for the charts (L-13 is gone)
    expect(v0).not.toHaveBeenCalled();
    expect(timeline).not.toHaveBeenCalled();
  });

  it('the task timeline groups by wave and the categories add up to the actions', async () => {
    const expected = expectedOf('com-erro-e-correcao');
    render(
      <Providers api={fixtureApi()}>
        <MetricsView scope="session" sessionId={must(expected.sessions[0])} />
      </Providers>,
    );
    const tasks = await screen.findByRole('figure', { name: 'Linha do tempo das tarefas' });
    const table = within(tasks).getByRole('table');
    expect(within(table).getByRole('columnheader', { name: /Onda/ })).toBeInTheDocument();
    expected.waves.forEach((_wave, index) => {
      expect(within(table).getAllByText(`Onda ${String(index + 1)}`).length).toBeGreaterThan(0);
    });
    expect(tasks.querySelector('svg')?.textContent).toContain('Onda 1');
    const legend = within(screen.getByRole('figure', { name: 'Duração por agente' })).getByRole(
      'list',
      { name: 'Áreas' },
    );
    expect(within(legend).getByText('TechLead')).toBeInTheDocument();
    expect(legend.querySelectorAll('svg path').length).toBe(
      within(legend).getAllByRole('listitem').length,
    );

    const categories = screen.getByRole('figure', { name: 'Ações e erros por categoria' });
    const rows = within(categories).getAllByRole('row').slice(1);
    const sum = (column: number) =>
      rows.reduce(
        (s, row) =>
          s + Number(within(row).getAllByRole('cell')[column]?.textContent.replace(/\./g, '') ?? 0),
        0,
      );
    expect(sum(0)).toBe(expected.totals.tool_calls);
    expect(sum(1)).toBe(expected.totals.tool_errors);
    expect(
      within(categories)
        .getAllByRole('rowheader')
        .map((h) => h.textContent),
    ).toContain('Leitura');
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
    expect(await seriousViolations(container)).toEqual([]);
    await user.click(screen.getByRole('radio', { name: 'Tabela' }));
    expect(await seriousViolations(container)).toEqual([]);
    // QA-219 (WCAG 2.5.8): the sort buttons of the column headers are at least 24 px tall.
    const sortButtons = screen
      .getAllByRole('columnheader')
      .flatMap((header) => within(header).queryAllByRole('button'));
    expect(sortButtons.length).toBeGreaterThan(0);
    for (const button of sortButtons) expect(button.className.split(/\s+/u)).toContain('min-h-6');
  });

  it('an active session says the figures are partial and refreshes them every 30 s', async () => {
    const api = fixtureApi({ speed: 30 });
    const live = must(expectedOf('produto-medio').sessions[0]);
    const getMetricsV1 = vi.spyOn(api, 'getMetricsV1');
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    render(
      <Providers api={api}>
        <MetricsView scope="session" sessionId={live} />
      </Providers>,
    );
    expect(await screen.findByText('Parcial · atualiza a cada 30 s')).toBeInTheDocument();
    const calls = getMetricsV1.mock.calls.length;
    await act(async () => {
      vi.advanceTimersByTime(30_100);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(getMetricsV1.mock.calls.length).toBeGreaterThan(calls);
    });
  });
});

// QA-204: a screen opened before the main derived the tokens got a stale aggregate and stayed "not informed" for good.
describe('a stale aggregate is re-read until it is fresh', () => {
  it('says "calculando" instead of "not informed", re-reads every 2 s and shows the tokens once they arrive', async () => {
    const fresh = sessionV1({
      totals: {
        ...sessionV1().totals,
        tokens: { input: 1_160, output: 300, cacheCreation: 0, cacheRead: 0, total: 1_460 },
      },
    });
    const stale = sessionV1({
      freshness: { metricsVersion: 1, computedMs: 0, throughSeq: 3, stale: true },
    });
    let reads = 0;
    const api = stub(fixtureApi(), {
      getMetricsV1: () => {
        reads += 1;
        return Promise.resolve({ ok: true, data: reads < 3 ? stale : fresh });
      },
    });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    render(
      <Providers api={api}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    const reason = 'Calculando: os tokens aparecem assim que a leitura terminar.';
    expect(
      await within(await screen.findByRole('group', { name: 'Tokens' })).findByText(reason),
    ).toBeInTheDocument();
    expect(screen.queryByText('O Claude Code não informou tokens deste agente.')).toBeNull();
    for (let i = 0; i < 2; i += 1) {
      await act(async () => {
        vi.advanceTimersByTime(2_000);
        await Promise.resolve();
      });
    }
    await waitFor(() => {
      expect(within(tile('Tokens')).queryByText('indisponível')).toBeNull();
    });
    const settled = reads;
    // Fresh now: no more fast re-reads (an ended session is not refreshed at all).
    await act(async () => {
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    expect(reads).toBe(settled);
  });
});

describe('a session that is not live is re-read when the main says it changed (QA-204)', () => {
  it('fresh but without tokens at first; the tokens of the transcripts arrive with onSessionsChanged', async () => {
    const without = sessionV1();
    const withTokens = sessionV1({
      totals: {
        ...sessionV1().totals,
        tokens: { input: 1_160, output: 300, cacheCreation: 0, cacheRead: 0, total: 1_460 },
      },
    });
    let reads = 0;
    const listeners: ((payload: { sessionIds: string[] }) => void)[] = [];
    const base = stub(fixtureApi(), {
      getMetricsV1: () => {
        reads += 1;
        return Promise.resolve({ ok: true, data: reads === 1 ? without : withTokens });
      },
    });
    const api = new Proxy(base, {
      get(target, prop, receiver) {
        if (prop === 'onSessionsChanged') {
          return (listener: (payload: { sessionIds: string[] }) => void) => {
            listeners.push(listener);
            return () => undefined;
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    render(
      <Providers api={api}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    await waitFor(() => {
      expect(within(tile('Tokens')).getByText('indisponível')).toBeInTheDocument();
    });
    expect(listeners.length).toBeGreaterThan(0);
    act(() => {
      for (const listener of listeners) listener({ sessionIds: [LANDING] });
    });
    await waitFor(() => {
      expect(within(tile('Tokens')).queryByText('indisponível')).toBeNull();
    });
    expect(reads).toBeGreaterThanOrEqual(2);
  });
});

describe('what is not there is "indisponível", never 0', () => {
  it('a tile and a bar without a value say so, with the reason', async () => {
    const metrics = sessionV1({
      agents: {
        main: agentV1({ agentKey: 'main', role: 'techlead', toolCalls: 12 }),
        a1: agentV1({
          agentKey: 'a1',
          agentType: 'frontend-ui',
          durationMs: null,
          end: null,
          open: true,
        }),
      },
      totals: { ...sessionV1().totals, agents: 2, teamAgents: 2, toolCalls: 12 },
    });
    expect(MetricsV1Schema.safeParse(metrics).success).toBe(true);
    const api = stub(fixtureApi(), {
      getMetricsV1: () => Promise.resolve({ ok: true, data: metrics }),
    });
    const { container } = render(
      <Providers api={api}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    await waitFor(() => {
      expect(within(tile('Duração')).getByText('30 min')).toBeInTheDocument();
    });
    const tokensTile = tile('Tokens');
    expect(within(tokensTile).getByText('indisponível')).toBeInTheDocument();
    expect(tokensTile).not.toHaveTextContent(/\b0\b/);
    expect(
      within(tokensTile).getByText('O Claude Code não informou tokens deste agente.'),
    ).toBeInTheDocument();
    expect(within(tokensTile).getByText('indisponível')).toHaveAttribute(
      'title',
      'O Claude Code não informou tokens deste agente.',
    );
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

  it('an agent still working shows its PARTIAL duration marked "em andamento" (v1.1, P-8); a closed one does not', async () => {
    const metrics = sessionV1({
      active: true,
      agents: {
        main: agentV1({ agentKey: 'main', role: 'techlead', toolCalls: 12, durationMs: 1_800_000 }),
        a1: agentV1({
          agentKey: 'a1',
          agentType: 'frontend-ui',
          start: FROM,
          end: null,
          open: true,
          durationMs: 90_000,
          elapsedMs: 90_000,
        }),
        a2: agentV1({ agentKey: 'a2', agentType: 'frontend-cro-analytics', durationMs: 600_000 }),
      },
      totals: { ...sessionV1().totals, agents: 3, teamAgents: 2, toolCalls: 12 },
    });
    expect(MetricsV1Schema.safeParse(metrics).success).toBe(true);
    const api = stub(fixtureApi(), {
      getMetricsV1: () => Promise.resolve({ ok: true, data: metrics }),
    });
    render(
      <Providers api={api}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    const durationTable = within(
      await screen.findByRole('figure', { name: 'Duração por agente' }),
    ).getByRole('table');
    const rowOf = (name: string): HTMLElement => {
      const row = within(durationTable)
        .getAllByRole('row')
        .find((candidate) => candidate.textContent.includes(name));
      if (row === undefined) throw new Error(`no row for ${name}`);
      return row;
    };
    expect(rowOf('UI')).toHaveTextContent('1 min · em andamento');
    expect(rowOf('UI')).not.toHaveTextContent('indisponível');
    expect(rowOf('CRO e Analytics')).toHaveTextContent('10 min');
    expect(rowOf('CRO e Analytics')).not.toHaveTextContent('em andamento');
    // The session itself is still going: the duration tile says so.
    expect(within(tile('Duração')).getByText('em andamento')).toBeInTheDocument();
  });

  it('a finished session does not say "em andamento" in the duration tile', async () => {
    const api = stub(fixtureApi(), {
      getMetricsV1: () => Promise.resolve({ ok: true, data: sessionV1({ active: false }) }),
    });
    render(
      <Providers api={api}>
        <MetricsView scope="session" sessionId={LANDING} />
      </Providers>,
    );
    await waitFor(() => {
      expect(within(tile('Duração')).getByText('30 min')).toBeInTheDocument();
    });
    expect(within(tile('Duração')).queryByText('em andamento')).not.toBeInTheDocument();
  });

  it('everything unavailable gets the local notice, and a session without tools says so in the charts', async () => {
    const api = stub(fixtureApi(), {
      getMetricsV1: () => Promise.resolve({ ok: true, data: EMPTY_SESSION }),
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
      getMetricsV1: () => {
        calls += 1;
        if (calls === 1) {
          return new Promise<Result<unknown>>((resolve) => {
            gate.release = () => {
              resolve({ ok: false, error: problem('INTERNAL_ERROR') });
            };
          });
        }
        return Promise.resolve({ ok: true, data: EMPTY_SESSION });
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
      getMetricsV1: () => Promise.resolve({ ok: false, error: problem('NOT_FOUND') }),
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
  it('opens on the most recent project, shows the project aggregate, and tells the route when the project changes', async () => {
    const onProjectChange = vi.fn();
    const user = userEvent.setup();
    render(
      <Providers api={fixtureApi()}>
        <MetricsView scope="project" projectId={null} onProjectChange={onProjectChange} />
      </Providers>,
    );
    const projectSelect = await screen.findByRole('combobox', { name: 'Projeto' });
    expect(projectSelect).toHaveDisplayValue('Clínica Patas');
    const expected = expectedOf('com-erro-e-correcao');
    await waitFor(() => {
      expect(
        within(tile('Ações')).getByText(formatInteger(expected.totals.tool_calls)),
      ).toBeInTheDocument();
    });
    expect(within(tile('Sessões')).getByText('1')).toBeInTheDocument();
    expect(screen.getByRole('figure', { name: 'Duração por tipo de agente' })).toBeInTheDocument();
    const byArea = screen.getByRole('figure', { name: 'Tokens por área' });
    expect(within(byArea).getAllByText('Backend').length).toBeGreaterThan(0);
    // what needs one session says how to get it
    expect(
      screen.getAllByText('Escolha uma sessão em "Sessões" para ver este gráfico.'),
    ).toHaveLength(2);
    const sessions = screen.getByRole('region', { name: 'Sessões do projeto' });
    expect(within(sessions).getAllByRole('row')).toHaveLength(2);
    expect(within(sessions).getByRole('link', { name: 'Ver no replay' })).toHaveAttribute(
      'href',
      expect.stringContaining(must(expected.sessions[0])),
    );

    await user.selectOptions(projectSelect, 'Café Aurora');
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
    expect(await screen.findByRole('combobox', { name: 'Projeto' })).toHaveDisplayValue(
      'Café Aurora',
    );
    const sessions = screen.getByRole('combobox', { name: 'Sessões' });
    expect(sessions).toHaveDisplayValue('Todas');
    await waitFor(() => {
      expect(within(sessions).getAllByRole('option')).toHaveLength(2);
    });
    const options = within(sessions).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      'Todas',
      expect.stringMatching(/out/) as unknown as string,
    ]);
    await user.selectOptions(sessions, must(options[1]));
    // one session: the task chart now has data
    await waitFor(() => {
      expect(
        within(screen.getByRole('figure', { name: 'Linha do tempo das tarefas' })).getAllByRole(
          'row',
        ).length,
      ).toBeGreaterThan(3);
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

  it('carries `open` from the agent to its row, and to the lead that sums it', () => {
    const metrics = sessionV1({
      agents: {
        l: agentV1({ agentKey: 'l', agentType: 'lead-frontend', role: 'lead', durationMs: 50 }),
        s1: agentV1({
          agentKey: 's1',
          agentType: 'frontend-ui',
          end: null,
          open: true,
          durationMs: 20,
          elapsedMs: 20,
        }),
        s2: agentV1({ agentKey: 's2', agentType: 'frontend-performance-seo', durationMs: 5 }),
      },
    });
    const rows = agentRows(metrics);
    expect(rows.map((r) => [r.name, r.open])).toEqual([
      ['lead-frontend', false],
      ['frontend-ui', true],
      ['frontend-performance-seo', false],
    ]);
    const lead = groupByLead(rows).find((r) => r.label === 'Lead de Frontend');
    expect(lead).toMatchObject({ durationMs: 75, open: true });
    expect(
      groupByLead(rows.filter((r) => !r.open)).find((r) => r.name === 'lead-frontend')?.open,
    ).toBe(false);
  });

  it('groups the tokens of a lead with its subagents and keeps unavailable rows last', () => {
    const metrics = sessionV1({
      agents: {
        main: agentV1({
          agentKey: 'main',
          role: 'techlead',
          durationMs: 100,
          tokens: tokens(1),
          toolCalls: 1,
        }),
        l: agentV1({
          agentKey: 'l',
          agentType: 'lead-frontend',
          role: 'lead',
          durationMs: 50,
          tokens: tokens(2),
          toolCalls: 1,
        }),
        s1: agentV1({
          agentKey: 's1',
          agentType: 'frontend-ui',
          durationMs: 20,
          tokens: tokens(3),
          toolCalls: 1,
          toolErrors: 1,
        }),
        s2: agentV1({
          agentKey: 's2',
          agentType: 'frontend-cro-analytics',
          durationMs: null,
          tokens: null,
        }),
        v: agentV1({
          agentKey: 'v',
          agentType: 'general-purpose',
          role: 'visitor',
          durationMs: 5,
          tokens: null,
        }),
      },
    });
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
      null,
      'frontend-cro-analytics',
      'general-purpose',
    ]);
  });

  it('builds the categories from byCategory and the errors from byTool with the M-07 table', () => {
    expect(
      [
        'Read',
        'Edit',
        'Bash',
        'WebFetch',
        'Agent',
        'AskUserQuestion',
        'TodoWrite',
        'mcp__x__y',
        'Skill',
      ].map(categoryOfTool),
    ).toEqual([
      'leitura',
      'escrita',
      'comando',
      'web',
      'delegacao',
      'interacao',
      'planejamento',
      'mcp',
      'outras',
    ]);
    const metrics = sessionV1({
      agents: {
        main: agentV1({
          agentKey: 'main',
          byCategory: { leitura: 5, comando: 2 },
          byTool: {
            Read: { calls: 5, errors: 0, totalMs: null, maxMs: null },
            Bash: { calls: 2, errors: 1, totalMs: null, maxMs: null },
          },
        }),
        a: agentV1({
          agentKey: 'a',
          byCategory: { comando: 4 },
          byTool: { Bash: { calls: 4, errors: 2, totalMs: null, maxMs: null } },
        }),
      },
    });
    expect(categoryRows(metrics)).toEqual([
      { id: 'comando', actions: 6, errors: 3 },
      { id: 'leitura', actions: 5, errors: 0 },
    ]);
  });

  it('orders the task bars by wave then start, the main thread first, and names the stuck reasons', () => {
    const task = (key: string, wave: number | null, start: string) => ({
      taskKey: key,
      taskId: null,
      description: `Tarefa ${key}`,
      level: 'lead' as const,
      subagentType: null,
      caller: 'main',
      executor: null,
      executorType: 'lead-backend',
      start,
      end: null,
      status: 'open' as const,
      durationMs: null,
      executorDurationMs: null,
      waveNumber: wave,
      toolCalls: 0,
      toolErrors: 0,
      tokensSubtree: null,
      correctionFiles: 0,
      correctionEdits: 0,
    });
    const metrics = sessionV1({
      agents: { main: agentV1({ agentKey: 'main', role: 'techlead' }) },
      tasks: [
        task('c', null, '2026-10-28T10:01:00.000Z'),
        task('b', 2, '2026-10-28T10:05:00.000Z'),
        task('a', 1, '2026-10-28T10:10:00.000Z'),
      ],
      bottlenecks: {
        ...sessionV1().bottlenecks,
        mostWaiting: [
          {
            key: 'main',
            label: 'techlead',
            value: 60_000,
            detail: { userWaitMs: 10_000, pausedMs: 50_000 },
          },
        ],
        largestGaps: [
          { key: 'main', label: 'techlead', value: 90_000, detail: { from: FROM, to: TO } },
        ],
      },
    });
    const bars = taskBars(metrics);
    expect(bars.map((b) => b.key)).toEqual(['main', 'a', 'b', 'c']);
    expect(bars.map((b) => b.wave)).toEqual([null, 1, 2, null]);
    expect(bars[1]).toMatchObject({ task: 'Tarefa a', label: 'Lead de Backend', endMs: null });
    const b = sessionBottlenecks(metrics);
    expect(b.stuck.map((s) => [s.reason, s.valueMs, s.at])).toEqual([
      ['gap', 90_000, FROM],
      ['pause', 60_000, FROM],
    ]);
    expect(taskBars(EMPTY_SESSION)).toEqual([]);
  });

  it('uses only methods the contract has', () => {
    for (const name of ['getMetricsV1', 'listProjects', 'listSessions', 'deleteProject'] as const)
      expect(IPC_METHOD_NAMES).toContain(name);
  });
});
