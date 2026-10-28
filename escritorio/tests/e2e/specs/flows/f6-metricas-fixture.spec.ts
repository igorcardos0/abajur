// F6 (PLANO §13, fluxo 6; estratégia §4.6, variante B): as métricas de uma fixture batem com o esperado.
//
// O oráculo é o `<fixture>.expected.json`, calculado pelo modelo do GERADOR, independente do código de produto. A fixture
// entra pelo pipeline completo (spool dos hooks + transcripts sob o `CLAUDE_CONFIG_DIR` temporário, de onde o leitor real
// deriva os eventos `usage`), o banco calcula e o app mostra. Dois níveis de conferência:
//   1. IPC (`getMetricsV1`): número inteiro por agente (duração, chamadas, erros, tokens) contra o oráculo;
//   2. tela de Métricas: cartões, tabelas equivalentes dos gráficos, ondas, categorias e gargalos.
// Tudo é lido por papel/nome acessível; os gráficos são SVG `aria-hidden`, então a conferência é pela tabela.
import type { Page } from '@playwright/test';

import {
  callIpcOk,
  escapeRegExp,
  listSessions,
  waitForRuntime,
  type SessionSummaryLite,
} from '../../helpers/app.ts';
import { createFeeder } from '../../helpers/feed.ts';
import { loadFixture, type EventFixtureName } from '../../../fixtures/qa/to-spool.ts';
import { expect, test, type LaunchFunction } from '../../helpers/fixtures.ts';

interface AgentMetrics {
  readonly agentKey: string;
  readonly open: boolean;
  readonly durationMs: number | null;
  /** Open agent: `asOf − start` (equal to the partial `durationMs`); closed: `null`. */
  readonly elapsedMs?: number | null;
  readonly toolCalls: number;
  readonly toolErrors: number;
  readonly tokens: {
    readonly input: number;
    readonly output: number;
    readonly cacheCreation: number;
    readonly cacheRead: number;
  } | null;
}

interface SessionMetrics {
  readonly freshness: { readonly stale: boolean; readonly throughSeq: number };
  readonly totals: {
    readonly agents: number;
    readonly teamAgents: number;
    readonly visitors: number;
    readonly toolCalls: number;
    readonly toolErrors: number;
    readonly tokens: {
      readonly input: number;
      readonly output: number;
      readonly cacheCreation: number;
      readonly cacheRead: number;
    } | null;
  };
  readonly waves: readonly { readonly id: string; readonly durationMs: number }[];
  readonly corrections: readonly {
    readonly agentType: string;
    readonly files: readonly string[];
  }[];
  readonly reverifications: readonly { readonly agentType: string; readonly command: string }[];
}

/** Events the database keeps: all hook lines plus one `usage` per distinct transcript request (the reader deduplicates). */
function expectedEventCount(name: EventFixtureName): number {
  const fixture = loadFixture(name);
  const requests = new Set<string>();
  let hooks = 0;
  for (const event of fixture.events) {
    if (event.source === 'hook') hooks += 1;
    if (event.source === 'transcript') {
      const payload = event.payload as { requestId?: string; message?: { id?: string } };
      requests.add(payload.requestId ?? payload.message?.id ?? event.event_id);
    }
  }
  return hooks + requests.size;
}

/** The `tokens` object inside `expected.totals` (typed as numbers only by the shared declaration). */
function tokensOf(totals: unknown): {
  input: number;
  output: number;
  cache_creation: number;
  cache_read: number;
} {
  return (
    totals as {
      tokens: { input: number; output: number; cache_creation: number; cache_read: number };
    }
  ).tokens;
}

/** `1.234.567` as the screen writes it. */
function integer(value: number): string {
  return value.toLocaleString('pt-BR');
}

/** Duration as the screen writes it: hours and minutes, minutes, or seconds, truncated (never rounded up). */
function duration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (hours > 0) return `${String(hours)} h ${String(minutes).padStart(2, '0')} min`;
  if (minutes > 0) return `${String(minutes)} min`;
  return `${String(totalSeconds)} s`;
}

/** Display name of each agent type on the screen (catalog of the app). */
const LABELS: Readonly<Record<string, string>> = {
  main: 'TechLead',
  'general-purpose': 'Visitante',
  'lead-design': 'Lead de Design',
  'design-marca-artes': 'Marca e Artes',
  'design-ux-ui': 'UX e UI',
  'lead-frontend': 'Lead de Frontend',
  'frontend-ui': 'UI',
  'frontend-performance-seo': 'Performance e SEO',
  'frontend-cro-analytics': 'CRO e Analytics',
  'lead-qa': 'Lead de QA',
  'qa-e2e-visual-a11y': 'E2E, Visual e A11y',
};

/** Feeds a fixture (hooks + transcripts) into a fresh app and waits until the database has every event. */
async function ingest(
  launch: LaunchFunction,
  name: EventFixtureName,
): Promise<{ page: Page; session: SessionSummaryLite }> {
  const desktop = await launch({
    beforeLaunch: async (sandbox) => {
      const feeder = createFeeder(sandbox, name, { rebase: 'now' });
      await feeder.writeTranscripts();
      await feeder.playAll();
    },
  });
  const { page } = desktop;
  await waitForRuntime(page);
  const fixture = loadFixture(name);
  await expect
    .poll(async () => (await listSessions(page)).map((s) => [s.sessionId, s.eventCount]))
    .toEqual([[fixture.sessionId, expectedEventCount(name)]]);
  const session = (await listSessions(page))[0];
  if (session === undefined) throw new Error('the session was not ingested');
  // The metrics are computed lazily and carry their own freshness (contract: `freshness.stale`). The first read can
  // answer from events that had arrived by then (`throughSeq` behind); wait for the version that covers every event.
  await expect
    .poll(async () => (await sessionMetrics(page, session)).freshness)
    .toMatchObject({ stale: false, throughSeq: expectedEventCount(name) });
  return { page, session };
}

/** Compares the metrics of EVERY agent of the oracle with the database's, as whole numbers. */
async function expectAgentsMatchOracle(
  page: Page,
  name: EventFixtureName,
  session: SessionSummaryLite,
  options: { tokensMissingFor?: readonly string[] } = {},
): Promise<void> {
  const fixture = loadFixture(name);
  const entries = Object.entries(fixture.expected.agents);
  expect(entries.length).toBe(fixture.expected.totals.agents);
  for (const [key, expected] of entries) {
    const actual = await callIpcOk<AgentMetrics>(page, 'getMetricsV1', {
      scope: 'agent',
      sessionId: session.sessionId,
      agentId: expected.agent_id ?? 'main',
    });
    const who = `${key} (${expected.agent_type ?? 'main'})`;
    expect(actual.durationMs, `duração de ${who}`).toBe(expected.duration_ms);
    expect(actual.toolCalls, `chamadas de ${who}`).toBe(expected.tool_calls);
    expect(actual.toolErrors, `erros de ${who}`).toBe(expected.tool_errors);
    if (options.tokensMissingFor?.includes(key) === true) continue;
    expect(actual.tokens !== null, `tokens de ${who} existem`).toBe(true);
    expect(actual.tokens, `tokens de ${who}`).toMatchObject({
      input: expected.tokens.input,
      output: expected.tokens.output,
      cacheCreation: expected.tokens.cache_creation,
      cacheRead: expected.tokens.cache_read,
    });
  }
}

async function sessionMetrics(page: Page, session: SessionSummaryLite): Promise<SessionMetrics> {
  return callIpcOk<SessionMetrics>(page, 'getMetricsV1', {
    scope: 'session',
    sessionId: session.sessionId,
  });
}

test.describe('F6: métricas de uma fixture', () => {
  test.beforeEach(() => {
    test.setTimeout(150_000);
  });

  test('F6 - landing-pequena: banco e tela batem com o .expected.json', async ({ launch }) => {
    const { page, session } = await ingest(launch, 'landing-pequena');
    const { expected } = loadFixture('landing-pequena');

    // 1. IPC: cada agente, as ondas e os totais.
    await expectAgentsMatchOracle(page, 'landing-pequena', session);
    const metrics = await sessionMetrics(page, session);
    expect(metrics.totals).toMatchObject({
      agents: expected.totals.agents,
      teamAgents: expected.totals.team_agents,
      visitors: expected.totals.visitors,
      toolCalls: expected.totals.tool_calls,
      toolErrors: expected.totals.tool_errors,
    });
    const oracleTokens = tokensOf(expected.totals);
    expect(oracleTokens).toEqual({
      input: 1160,
      output: 212895,
      cache_creation: 548939,
      cache_read: 16352443,
    });
    expect(metrics.totals.tokens).toMatchObject({
      input: oracleTokens.input,
      output: oracleTokens.output,
      cacheCreation: oracleTokens.cache_creation,
      cacheRead: oracleTokens.cache_read,
    });
    expect(metrics.waves.map((wave) => [wave.id, wave.durationMs])).toEqual(
      expected.waves.map((wave) => [wave.id, wave.duration_ms]),
    );
    expect(metrics.corrections).toEqual([]);

    // 2. Tela: Ctrl+3, projeto cafe-aurora, uma sessão.
    await page.keyboard.press('Control+3');
    await expect(page.getByRole('heading', { level: 1, name: 'Métricas' })).toBeVisible();
    await expect(
      page.getByRole('combobox', { name: 'Projeto' }).locator('option:checked'),
    ).toHaveText('cafe-aurora');
    await page.getByRole('combobox', { name: 'Sessões' }).selectOption({ index: 1 });
    await page.getByRole('radio', { name: 'Tabela' }).check();

    const summary = page.getByRole('region', { name: 'Métricas' });
    await expect(summary.getByRole('group', { name: 'Duração' })).toContainText('1 h 11 min');
    await expect(summary.getByRole('group', { name: 'Sessões' })).toContainText('1');
    await expect(summary.getByRole('group', { name: 'Ações' })).toContainText(
      String(expected.totals.tool_calls),
    );
    await expect(summary.getByRole('group', { name: 'Erros' })).toHaveText(
      /^Erros\s*1\s*0,3 % das ações$/,
    );
    const tokens = summary.getByRole('group', { name: 'Tokens' });
    await expect(tokens).toContainText('17,1 mi');
    await expect(tokens).toContainText('1.160 entrada');
    await expect(tokens).toContainText('213 mil saída');
    await expect(tokens).toContainText('16,9 mi cache');

    // Duração por agente: ordem decrescente e o valor de cada um.
    const durations = page.getByRole('table', { name: 'Duração por agente em tabela' });
    const agents = Object.values(expected.agents).sort(
      (a, b) => (b.duration_ms ?? 0) - (a.duration_ms ?? 0),
    );
    // The row header is the catalog name followed by the agent type (the TechLead has no type).
    const expectedDurationRows = agents.map((agent) => [
      `${LABELS[agent.agent_type ?? 'main'] ?? '?'}${agent.agent_type ?? ''}`,
      duration(agent.duration_ms ?? 0),
    ]);
    await expect
      .poll(async () => {
        const rows = await durations.getByRole('row').all();
        const cells: string[][] = [];
        for (const row of rows.slice(1)) {
          const header = (
            (await row.getByRole('rowheader').innerText()).split('\n')[0] ?? ''
          ).trim();
          const cell = await row.getByRole('cell').last().innerText();
          cells.push([header, cell.trim()]);
        }
        return cells;
      })
      .toEqual(expectedDurationRows);

    // Tokens por agente: total e partes, com o separador de milhar da tela.
    const tokenTable = page.getByRole('table', { name: 'Tokens por agente em tabela' });
    for (const agent of agents) {
      const label = LABELS[agent.agent_type ?? 'main'] ?? '?';
      const { input, output, cache_creation: created, cache_read: read } = agent.tokens;
      const row = tokenTable
        .getByRole('row', { name: new RegExp(`^${escapeRegExp(label)}(\\b|[a-z-])`) })
        .first();
      // The cell holds the total and the parts as inline elements (no space between them in the text content).
      const pattern = [
        integer(input + output + created + read),
        `${integer(input)} entrada`,
        `${integer(output)} saída`,
        `${integer(created + read)} cache`,
      ]
        .map((part) => escapeRegExp(part))
        .join('\\s*(?:·\\s*)?');
      await expect(row.getByRole('cell')).toHaveText(new RegExp(pattern));
    }

    // Ondas: três, na ordem, com a duração da onda (arredondada para baixo) na linha do tempo das tarefas.
    const tasks = page.getByRole('table', { name: 'Linha do tempo das tarefas em tabela' });
    for (const [index, wave] of expected.waves.entries()) {
      await expect(
        tasks.getByRole('row', { name: new RegExp(`Onda ${String(index + 1)}\\b`) }).first(),
      ).toBeVisible();
      expect(wave.duration_ms).toBeGreaterThan(0);
    }
    await expect(tasks.getByRole('row', { name: /O1-DS-01 Onda 1 .* 20 min/ })).toBeVisible();
    await expect(tasks.getByRole('row', { name: /O2-FE-01 Onda 2 .* 22 min/ })).toBeVisible();
    await expect(tasks.getByRole('row', { name: /O3-QA-01 Onda 3 .* 13 min/ })).toBeVisible();

    // Categorias: a soma das ações é 380 e a dos erros é 1 (na leitura).
    const categories = page.getByRole('table', { name: 'Ações e erros por categoria em tabela' });
    const body = (await categories.getByRole('row').allInnerTexts())
      .slice(1)
      .map((row) => row.split(/\s+/).slice(-2));
    expect(body.reduce((sum, [actions]) => sum + Number(actions), 0)).toBe(
      expected.totals.tool_calls,
    );
    expect(body.reduce((sum, [, errors]) => sum + Number(errors), 0)).toBe(
      expected.totals.tool_errors,
    );
    await expect(categories.getByRole('row', { name: /^Leitura \d+ 1$/ })).toBeVisible();

    // Gargalos: o erro do UI e a espera pelo usuário (526.088 ms = 8 min).
    const bottlenecks = page.getByRole('region', { name: 'Gargalos' });
    await expect(bottlenecks.getByRole('list', { name: 'Mais erros' })).toContainText(
      'UI · 1 erro',
    );
    await expect(bottlenecks.getByRole('list', { name: 'Onde travou' })).toContainText(
      'Esperando você por 8 min',
    );
    await expect(bottlenecks.getByText('Nada a destacar aqui.')).toBeVisible();
  });

  test('F6 - com-erro-e-correcao: correções, reverificações, erros e ondas', async ({ launch }) => {
    const { page, session } = await ingest(launch, 'com-erro-e-correcao');
    const { expected } = loadFixture('com-erro-e-correcao');

    await expectAgentsMatchOracle(page, 'com-erro-e-correcao', session);
    const metrics = await sessionMetrics(page, session);
    expect(metrics.totals).toMatchObject({
      agents: expected.totals.agents,
      toolCalls: expected.totals.tool_calls,
      toolErrors: expected.totals.tool_errors,
    });
    expect(metrics.waves.map((wave) => [wave.id, wave.durationMs])).toEqual(
      expected.waves.map((wave) => [wave.id, wave.duration_ms]),
    );
    // Correções: os dois leads do arquivo; as 3 reverificações de QA não contam como correção.
    const corrections = expected.corrections as { agent_type: string; files: string[] }[];
    expect(metrics.corrections.map((c) => [c.agentType, c.files.length])).toEqual(
      corrections.map((c) => [c.agent_type, c.files.length]),
    );
    const reverifications = expected.reverifications as { agent_type: string; command: string }[];
    expect(metrics.reverifications.map((r) => [r.agentType, r.command])).toEqual(
      reverifications.map((r) => [r.agent_type, r.command]),
    );
    expect(metrics.reverifications).toHaveLength(3);

    // Tela: "Mais correções" lista os dois leads e "Mais erros" os agentes com erro.
    await page.keyboard.press('Control+3');
    await expect(page.getByRole('heading', { level: 1, name: 'Métricas' })).toBeVisible();
    await page.getByRole('combobox', { name: 'Sessões' }).selectOption({ index: 1 });
    const bottlenecks = page.getByRole('region', { name: 'Gargalos' });
    const corrected = bottlenecks.getByRole('list', { name: 'Mais correções' });
    await expect(corrected).toContainText('Lead de Frontend');
    await expect(corrected).toContainText('Lead de Backend');
    await expect(
      page.getByRole('region', { name: 'Métricas' }).getByRole('group', { name: 'Erros' }),
    ).toContainText(String(expected.totals.tool_errors));
  });

  test('F6 - produto-medio: totais, ondas e a espera de permissão', async ({ launch }) => {
    const { page, session } = await ingest(launch, 'produto-medio');
    const { expected } = loadFixture('produto-medio');
    const metrics = await sessionMetrics(page, session);
    expect(metrics.totals).toMatchObject({
      agents: expected.totals.agents,
      teamAgents: expected.totals.team_agents,
      visitors: expected.totals.visitors,
      toolCalls: expected.totals.tool_calls,
      toolErrors: expected.totals.tool_errors,
    });
    expect(metrics.waves.map((wave) => [wave.id, wave.durationMs])).toEqual(
      expected.waves.map((wave) => [wave.id, wave.duration_ms]),
    );
    await expectAgentsMatchOracle(page, 'produto-medio', session);

    // Espera de permissão: o pedido do Bash (12:04:18.926Z) foi respondido em 12:05:15.523Z = 56.597 ms. Quem esperou foi
    // o `backend-async-integracoes`. A pausa de 1 min 39 s do "UI" é uma AÇÃO sua (evento do app): só existe depois de F3.
    const waiter = Object.values(expected.agents).find(
      (agent) => agent.agent_type === 'backend-async-integracoes',
    );
    const waiting = await callIpcOk<AgentMetrics & { userWaitMs: number; userWaits: number }>(
      page,
      'getMetricsV1',
      {
        scope: 'agent',
        sessionId: session.sessionId,
        agentId: waiter?.agent_id ?? '',
      },
    );
    expect(waiting.userWaits).toBe(1);
    expect(waiting.userWaitMs).toBe(
      Date.parse('2026-10-20T12:05:15.523Z') - Date.parse('2026-10-20T12:04:18.926Z'),
    );
  });

  // Visão de projeto ("Sessões: Todas"): o cartão de tokens soma o que o banco tem para o projeto.
  test('F6 - o cartão de tokens do projeto mostra os tokens que o banco tem', async ({
    launch,
  }) => {
    const { page, session } = await ingest(launch, 'landing-pequena');
    const project = await callIpcOk<{ totals: { tokens: { input: number } | null } }>(
      page,
      'getMetricsV1',
      {
        scope: 'project',
        projectId: session.projectId,
      },
    );
    expect(project.totals.tokens?.input).toBe(1160);
    await page.keyboard.press('Control+3');
    await expect(page.getByRole('heading', { level: 1, name: 'Métricas' })).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Métricas' }).getByRole('group', { name: 'Tokens' }),
    ).toContainText('1.160 entrada');
  });

  // QA-204: a tela aberta ANTES de os tokens serem derivados (a primeira leitura vem defasada, `stale: true`) deveria se
  // corrigir sozinha quando as métricas ficam frescas. Hoje fica em "indisponível / O Claude Code não informou tokens deste
  // agente." por mais de 30 s (reproduzido 3 de 3); abrir outra tela e voltar corrige. `test.fail` até a correção.
  test('F6 - a tela de métricas aberta cedo se atualiza quando os tokens chegam (QA-204)', async ({
    launch,
  }) => {
    test.fail(true, 'QA-204: a tela de métricas não relê quando a leitura defasada vira fresca.');
    const desktop = await launch({
      beforeLaunch: async (sandbox) => {
        const feeder = createFeeder(sandbox, 'landing-pequena', { rebase: 'now' });
        await feeder.writeTranscripts();
        await feeder.playAll();
      },
    });
    const { page } = desktop;
    await waitForRuntime(page);
    await page.keyboard.press('Control+3');
    await expect(page.getByRole('heading', { level: 1, name: 'Métricas' })).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Métricas' }).getByRole('group', { name: 'Tokens' }),
    ).toContainText('1.160 entrada', { timeout: 30_000 });
  });

  // Agente ainda aberto (P-8, metrics_version 2, docs/dados/metricas.md §5): a duração é PARCIAL, `as_of − início`, marcada
  // por `open: true`, e igual a `elapsedMs`; nunca um fim estimado. (No build de 06:41 era `null`; o contrato mudou.)
  test('F6 - agente aberto tem duração parcial marcada, igual ao decorrido', async ({ launch }) => {
    const desktop = await launch({
      beforeLaunch: async (sandbox) => {
        await createFeeder(sandbox, 'landing-pequena', { rebase: 'now' }).playTo(118);
      },
    });
    const { page } = desktop;
    await waitForRuntime(page);
    const hooksUpTo118 = loadFixture('landing-pequena')
      .events.slice(0, 119)
      .filter((e) => e.source === 'hook').length;
    await expect
      .poll(async () => (await listSessions(page))[0]?.eventCount ?? 0)
      .toBe(hooksUpTo118);
    const session = (await listSessions(page))[0];
    if (session === undefined) throw new Error('the session was not ingested');
    // design-marca-artes (a8f39402e30950b90) está escrevendo o tokens.json: aberto.
    await expect
      .poll(async () =>
        callIpcOk<AgentMetrics>(desktop.page, 'getMetricsV1', {
          scope: 'agent',
          sessionId: session.sessionId,
          agentId: 'a8f39402e30950b90',
        }).then((agent) => agent.open),
      )
      .toBe(true);
    const open = await callIpcOk<AgentMetrics>(page, 'getMetricsV1', {
      scope: 'agent',
      sessionId: session.sessionId,
      agentId: 'a8f39402e30950b90',
    });
    expect(open.open).toBe(true);
    expect(Number.isInteger(open.durationMs)).toBe(true);
    expect(open.durationMs).toBeGreaterThan(0);
    expect(open.durationMs).toBe(open.elapsedMs);
  });
});
