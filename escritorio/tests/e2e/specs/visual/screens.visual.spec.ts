// Regressão visual das telas do app real (O3-QA-01.2), com dados reais das fixtures.
//
// O QUE É ESTÁVEL: as telas em DOM (prédio, histórico, métricas, configurações, novo projeto, painel do agente, replay
// parado, 404). Os dados vêm das fixtures com as datas originais (19 a 21/10/2026) e o tamanho de conteúdo é fixo
// (1280 x 800). O que depende do relógio de parede ("há 43 min", "No estado há", a hora do selo do HUD) e o caminho da
// pasta temporária entram em `mask`, nunca em tolerância.
//
// O QUE NÃO É (QA-220): o canvas da cena. O app cria o escritório em tempo real (`createOffice` sem `deterministic`, sem
// `manualTicker`, luz pelo relógio, ticker por rAF) e não oferece variável de ambiente nem parâmetro para congelá-lo; os
// quatro baselines da cena ficam em `scene.visual.spec.ts` como `test.fixme` com este achado. Nas telas com cena, o
// canvas inteiro é mascarado e só a moldura em DOM é comparada.
//
// Baselines: specs/visual/screens.visual.spec.ts-snapshots/<nome>-win32.png. Gerar com `test:update-snapshots` e ABRIR cada
// imagem antes de aceitar. Duas execuções seguidas sem `--update-snapshots` precisam passar.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import {
  agentRow,
  callIpcOk,
  listSessions,
  openSessionFromBuilding,
  replayTime,
  waitForRuntime,
} from '../../helpers/app.ts';
import { stubDialogs } from '../../helpers/dialogs.ts';
import { createFeeder } from '../../helpers/feed.ts';
import { installHooksBinCopy } from '../../helpers/hooks-bin.ts';
import { expect, test, type LaunchFunction } from '../../helpers/fixtures.ts';
import type { AppHandle } from '../../helpers/launch.ts';
import { setContentSize } from '../../helpers/window.ts';

/** Fixed size, reduced motion and loaded fonts: the three things every capture needs. */
async function steady(desktop: AppHandle): Promise<void> {
  await setContentSize(desktop.app);
  await desktop.page.emulateMedia({ reducedMotion: 'reduce' });
  await desktop.page.evaluate(async () => {
    await document.fonts.ready;
  });
}

/** Everything that follows the wall clock inside the window. */
function clockMasks(page: Page): Locator[] {
  return [
    page.locator('time'),
    page.getByText(/\bhá \d+/),
    page.getByText(/\b\d+ (h|min) \d*\s*(min)?$/),
    page.locator('canvas'),
  ];
}

async function withFixtures(
  launch: LaunchFunction,
  fixtures: readonly {
    name: 'landing-pequena' | 'produto-medio' | 'com-erro-e-correcao';
    upTo?: number;
    transcripts?: boolean;
  }[],
  options: { hooksBin?: boolean } = {},
): Promise<AppHandle> {
  const desktop = await launch({
    beforeLaunch: async (sandbox) => {
      if (options.hooksBin === true) await installHooksBinCopy(sandbox);
      for (const fixture of fixtures) {
        const feeder = createFeeder(sandbox, fixture.name);
        if (fixture.transcripts === true) await feeder.writeTranscripts();
        await feeder.playTo(fixture.upTo ?? Number.MAX_SAFE_INTEGER);
      }
    },
  });
  await waitForRuntime(desktop.page);
  if (fixtures.length > 0) {
    await expect.poll(async () => (await listSessions(desktop.page)).length).toBe(fixtures.length);
  }
  await steady(desktop);
  return desktop;
}

/**
 * Baselines are only trusted after they were generated on a STABLE build and opened one by one (see the report). Until a
 * baseline exists the test is `fixme` (visible in the report as PENDENTE), unless the run is generating baselines
 * (`--update-snapshots`). Nothing here loosens a comparison.
 */
function pendingBaseline(name: string): void {
  const file = path.join(
    import.meta.dirname,
    'screens.visual.spec.ts-snapshots',
    `${name}-${process.platform}.png`,
  );
  const generating = test.info().config.updateSnapshots !== 'none';
  test.fixme(
    !existsSync(file) && !generating,
    `PENDENTE: baseline ${name} ainda não gerada num build estável e revisada`,
  );
}

test.describe('visual: telas do app real', () => {
  test.beforeEach(() => {
    test.setTimeout(120_000);
  });

  test('prédio vazio (hooks não instalados)', async ({ desktop }) => {
    pendingBaseline('predio-vazio');
    await waitForRuntime(desktop.page);
    await steady(desktop);
    await expect(
      desktop.page.getByRole('heading', { name: 'Instale os hooks para começar' }),
    ).toBeVisible();
    // O aviso de "controle fora do ar" some quando o servidor de controle sobe: esperar o estado final.
    await expect(
      desktop.page.getByText(/controle das sessões externas está fora do ar/),
    ).toBeHidden({ timeout: 30_000 });
    await expect(desktop.page).toHaveScreenshot('predio-vazio.png');
  });

  test('histórico com as execuções das fixtures', async ({ launch }) => {
    pendingBaseline('historico');
    const { page } = await withFixtures(launch, [
      { name: 'landing-pequena' },
      { name: 'com-erro-e-correcao' },
    ]);
    await page.keyboard.press('Control+2');
    await expect(page.getByRole('table', { name: 'Execuções' })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Rever / })).toHaveCount(2);
    await expect(page).toHaveScreenshot('historico.png', { mask: clockMasks(page) });
  });

  test('métricas de uma sessão em tabelas', async ({ launch }) => {
    pendingBaseline('metricas-sessao');
    const desktop = await withFixtures(launch, [{ name: 'landing-pequena', transcripts: true }]);
    const { page } = desktop;
    await expect.poll(async () => (await listSessions(page))[0]?.eventCount).toBe(1128);
    // As métricas têm a própria versão de frescor: abrir a tela só depois de cobrirem todos os eventos (ver QA-204).
    const session = (await listSessions(page))[0];
    await expect
      .poll(async () =>
        callIpcOk<{ freshness: { stale: boolean; throughSeq: number } }>(page, 'getMetricsV1', {
          scope: 'session',
          sessionId: session?.sessionId ?? '',
        }).then((metrics) => metrics.freshness),
      )
      .toMatchObject({ stale: false, throughSeq: 1128 });
    await page.keyboard.press('Control+3');
    await page.getByRole('combobox', { name: 'Sessões' }).click();
    await page.getByRole('option').nth(1).click();
    await page.getByRole('radio', { name: 'Tabela' }).check();
    await expect(
      page.getByRole('region', { name: 'Métricas' }).getByRole('group', { name: 'Tokens' }),
    ).toContainText('1.160 entrada', { timeout: 30_000 });
    await expect(page.getByRole('figure', { name: 'Linha do tempo das tarefas' })).toBeVisible();
    await expect(page).toHaveScreenshot('metricas-sessao.png', { mask: clockMasks(page) });
  });

  test('configurações: hooks não instalados', async ({ desktop }) => {
    pendingBaseline('configuracoes-hooks');
    const { page } = desktop;
    await waitForRuntime(page);
    await steady(desktop);
    await page.keyboard.press('Control+,');
    await expect(page.getByRole('heading', { level: 1, name: 'Configurações' })).toBeVisible();
    await expect(page.getByText(/controle das sessões externas está fora do ar/)).toBeHidden({
      timeout: 30_000,
    });
    await expect(page).toHaveScreenshot('configuracoes-hooks.png');
  });

  test('configurações: hooks instalados e íntegros', async ({ launch }) => {
    pendingBaseline('configuracoes-hooks-instalado');
    const desktop = await withFixtures(launch, [], { hooksBin: true });
    const { page } = desktop;
    await stubDialogs(desktop.app, { messageBox: 'confirm' });
    await page.keyboard.press('Control+,');
    await page.getByRole('main').getByRole('button', { name: 'Instalar hooks' }).click();
    await expect(page.getByText('Instalado e íntegro')).toBeVisible();
    await expect(page.getByText(/controle das sessões externas está fora do ar/)).toBeHidden({
      timeout: 30_000,
    });
    // A hora de "verificado hoje, HH:MM" é do relógio de parede.
    await expect(page).toHaveScreenshot('configuracoes-hooks-instalado.png', {
      mask: [page.getByRole('status', { name: 'Status dos hooks' })],
    });
  });

  test('novo projeto com pasta escolhida', async ({ desktop }) => {
    pendingBaseline('novo-projeto');
    const { page, sandbox } = desktop;
    await waitForRuntime(page);
    await steady(desktop);
    const folder = path.join(sandbox.projectsDir, 'loja');
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'README.md'), '# loja\n');
    await stubDialogs(desktop.app, { openDirectory: folder });
    await page.keyboard.press('Control+n');
    await page.getByRole('button', { name: /Escolher pasta/ }).click();
    await expect(page.getByText(folder, { exact: true })).toBeVisible();
    await page
      .getByRole('textbox', { name: 'O que o TechLead vai construir' })
      .fill('Uma landing page para a loja, com catálogo e formulário de contato');
    await expect(page.getByText(/controle das sessões externas está fora do ar/)).toBeHidden({
      timeout: 30_000,
    });
    // O caminho da pasta temporária muda a cada execução.
    await expect(page).toHaveScreenshot('novo-projeto.png', {
      mask: [page.getByText(folder, { exact: true }), page.getByRole('status')],
    });
  });

  test('escritório com o painel de um agente aberto (a cena em canvas é mascarada)', async ({
    launch,
  }) => {
    pendingBaseline('escritorio-painel-do-agente');
    const desktop = await withFixtures(launch, [{ name: 'produto-medio', upTo: 1890 }]);
    const { page } = desktop;
    await page.keyboard.press('Control+1');
    // A sessão de 20/10 está fora da janela de "Recentes" do prédio: abre pela rota.
    const [session] = await listSessions(page);
    await page.goto(`app://escritorio/sessao/?id=${session?.sessionId ?? ''}&aba=escritorio`);
    await expect(page.getByRole('grid', { name: 'Agentes da sessão' })).toBeVisible();
    await agentRow(page, 'Assíncrono e Integrações').click();
    await expect(
      page.getByRole('complementary', { name: 'Assíncrono e Integrações' }),
    ).toBeVisible();
    await expect(page).toHaveScreenshot('escritorio-painel-do-agente.png', {
      mask: [
        ...clockMasks(page),
        page.getByRole('status'),
        page.getByRole('group', { name: /^Escritório da sessão/ }),
      ],
    });
  });

  test('replay parado no marcador "Pedido de permissão"', async ({ launch }) => {
    pendingBaseline('replay-marcador');
    const desktop = await withFixtures(launch, [{ name: 'produto-medio' }]);
    const { page } = desktop;
    await page.keyboard.press('Control+2');
    await page.getByRole('link', { name: /^Rever bistro-pedidos,/ }).click();
    await expect(replayTime(page, '00:00:00', '01:26:19')).toBeVisible();
    await page.getByRole('button', { name: 'Marcadores' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Pedido de permissão \(Bash\)/ })
      .click();
    await page.keyboard.press('Escape');
    await expect(replayTime(page, '00:34:18', '01:26:19')).toBeVisible();
    await expect(page).toHaveScreenshot('replay-marcador.png', {
      mask: [
        ...clockMasks(page),
        page.getByRole('status'),
        page.getByRole('group', { name: /^Escritório da sessão/ }),
      ],
    });
  });

  test('página 404', async ({ desktop }) => {
    pendingBaseline('pagina-404');
    await steady(desktop);
    await waitForRuntime(desktop.page, { control: true });
    await desktop.page.goto('app://escritorio/nao-existe/');
    await expect(
      desktop.page.getByRole('heading', { level: 1, name: 'Não encontrado' }),
    ).toBeVisible();
    await expect(
      desktop.page.getByText(/controle das sessões externas está fora do ar/),
    ).toBeHidden({ timeout: 30_000 });
    await expect(desktop.page).toHaveScreenshot('pagina-404.png');
  });

  test('prédio com duas sessões ativas (horas e durações mascaradas)', async ({ launch }) => {
    pendingBaseline('predio-com-sessoes');
    const desktop = await launch({
      beforeLaunch: async (sandbox) => {
        await createFeeder(sandbox, 'produto-medio', {
          rebase: 'now',
          anchorIndex: 1890,
          endedAgoMs: 5_000,
        }).playTo(1890);
        await createFeeder(sandbox, 'landing-pequena', {
          rebase: 'now',
          anchorIndex: 118,
          endedAgoMs: 5_000,
        }).playTo(118);
      },
    });
    const { page } = desktop;
    await waitForRuntime(page);
    await expect.poll(async () => (await listSessions(page)).length).toBe(2);
    await steady(desktop);
    await expect(page.getByRole('link', { name: /^bistro-pedidos,/ })).toBeVisible();
    await expect(page.getByText(/controle das sessões externas está fora do ar/)).toBeHidden({
      timeout: 30_000,
    });
    await openSessionFromBuilding(page, 'bistro-pedidos');
    await page.keyboard.press('Control+1');
    await expect(page.getByRole('link', { name: /^cafe-aurora,/ })).toBeVisible();
    await expect(page).toHaveScreenshot('predio-com-sessoes.png', { mask: clockMasks(page) });
  });
});
