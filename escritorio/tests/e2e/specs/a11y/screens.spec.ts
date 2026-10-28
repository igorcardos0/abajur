// axe (WCAG 2.2 A/AA) em todas as telas e estados do escopo, contra o app real com dados reais (O3-QA-01.2).
//
// Regra: nenhuma violação serious/critical. Moderate e minor entram no anexo `axe-lesser-violations.json` de cada teste e
// no relatório. Nenhum `exclude` ou `disableRules` é usado: o axe varre o documento inteiro (a cena é um canvas
// `aria-hidden`, o que ela mostra é lido na lista acessível, também varrida).
//
// Estados que dependem de tempo curto ou de um gancho que o app não tem não entram aqui (relatório, "Não cobertos"):
// faixa G6 (dura ~1 s), expiração de pedidos e cartões de pergunta/permissão (sem SDK de roteiro, QA-211).
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Page, TestInfo } from '@playwright/test';

import { expectNoSeriousViolations } from '../../helpers/a11y.ts';
import {
  agentPanel,
  agentRow,
  listSessions,
  openSessionFromBuilding,
  waitForRuntime,
} from '../../helpers/app.ts';
import { stubDialogs } from '../../helpers/dialogs.ts';
import { createFeeder } from '../../helpers/feed.ts';
import { installHooksBinCopy } from '../../helpers/hooks-bin.ts';
import { expect, test, type LaunchFunction } from '../../helpers/fixtures.ts';
import type { AppHandle } from '../../helpers/launch.ts';

/** Scans the whole document and keeps the lesser violations as an attachment (and in the evidence folder). */
async function scan(page: Page, testInfo: TestInfo, state: string): Promise<void> {
  const lesser = await expectNoSeriousViolations(page).catch((error: unknown) => {
    throw new Error(`[axe: ${state}] ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  });
  const body = JSON.stringify({ state, title: await page.title(), violations: lesser }, null, 2);
  await testInfo.attach(`axe-${state}.json`, { body, contentType: 'application/json' });
  const dir = process.env.A11Y_EVIDENCE_DIR;
  if (dir !== undefined) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${state}.json`), body);
  }
}

/** Two sessions in the building: produto-medio stopped at the permission request and landing-pequena in progress. */
async function buildingWithSessions(launch: LaunchFunction): Promise<AppHandle> {
  const desktop = await launch({
    beforeLaunch: async (sandbox) => {
      await installHooksBinCopy(sandbox);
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
  await waitForRuntime(desktop.page);
  await expect.poll(async () => (await listSessions(desktop.page)).length).toBe(2);
  return desktop;
}

test.describe('a11y: telas e estados (axe, WCAG 2.2 A/AA)', () => {
  test.beforeEach(() => {
    test.setTimeout(120_000);
  });

  test('prédio vazio, com a faixa "hooks não instalados"', async ({ desktop }, testInfo) => {
    await waitForRuntime(desktop.page);
    await expect(
      desktop.page.getByRole('heading', { name: 'Instale os hooks para começar' }),
    ).toBeVisible();
    await scan(desktop.page, testInfo, 'predio-vazio');
  });

  test('prédio com sessões (uma em andamento e uma esperando permissão)', async ({
    launch,
  }, testInfo) => {
    const { page } = await buildingWithSessions(launch);
    await expect(page.getByRole('link', { name: /^bistro-pedidos,/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /^cafe-aurora,/ })).toBeVisible();
    await scan(page, testInfo, 'predio-com-sessoes');
  });

  test('escritório: cena, lista acessível, painel do agente, formulário de mensagem e "Descartar rascunho?"', async ({
    launch,
  }, testInfo) => {
    const { page } = await buildingWithSessions(launch);
    await openSessionFromBuilding(page, 'bistro-pedidos');
    await scan(page, testInfo, 'escritorio-lista');

    await agentRow(page, 'Assíncrono e Integrações').click();
    const panel = agentPanel(page, 'Assíncrono e Integrações');
    await expect(panel).toBeVisible();
    await scan(page, testInfo, 'escritorio-painel-do-agente');

    await panel.getByRole('button', { name: /^Mandar mensagem/ }).click();
    const field = panel.getByRole('textbox', { name: /^Mensagem para/ });
    await field.fill('rascunho para a varredura de acessibilidade');
    await scan(page, testInfo, 'escritorio-formulario-de-mensagem');

    await page.keyboard.press('Escape');
    await expect(panel.getByText('Descartar o rascunho?')).toBeVisible();
    await scan(page, testInfo, 'escritorio-descartar-rascunho');
  });

  test('novo projeto: formulário, pasta com configurações (pré-voo) e erro de pasta', async ({
    desktop,
  }, testInfo) => {
    const { page, sandbox } = desktop;
    await waitForRuntime(page);
    const withSettings = path.join(sandbox.projectsDir, 'com-settings');
    mkdirSync(path.join(withSettings, '.claude'), { recursive: true });
    writeFileSync(path.join(withSettings, '.claude', 'settings.json'), '{"model":"opus"}');
    const dialogs = await stubDialogs(desktop.app, { openDirectory: 'C:\\' });
    await page.keyboard.press('Control+n');
    await expect(page.getByRole('heading', { level: 1, name: 'Novo projeto' })).toBeVisible();
    await scan(page, testInfo, 'novo-projeto');

    await page.getByRole('button', { name: /Escolher pasta/ }).click();
    await expect(page.getByText(/Esta pasta não pode ser usada/)).toBeVisible();
    await scan(page, testInfo, 'novo-projeto-pasta-recusada');

    await dialogs.setOpenDirectory(withSettings);
    await page.getByRole('button', { name: /Escolher pasta|Trocar pasta/ }).click();
    await expect(page.getByRole('group', { name: /Configurações do projeto/ })).toBeVisible();
    await scan(page, testInfo, 'novo-projeto-preflight');

    await page.getByRole('radio', { name: 'Chave da API' }).check();
    await page.getByRole('button', { name: 'Configurar chave' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await scan(page, testInfo, 'novo-projeto-folha-da-chave');
  });

  test('histórico', async ({ launch }, testInfo) => {
    const { page } = await buildingWithSessions(launch);
    await page.keyboard.press('Control+2');
    await expect(page.getByRole('heading', { level: 1, name: 'Histórico' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Execuções' })).toBeVisible();
    await scan(page, testInfo, 'historico');
  });

  /** Opens the metrics screen with two sessions behind it. */
  async function metrics(launch: LaunchFunction): Promise<Page> {
    const { page } = await buildingWithSessions(launch);
    await page.keyboard.press('Control+3');
    await expect(page.getByRole('heading', { level: 1, name: 'Métricas' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Métricas' })).toBeVisible();
    return page;
  }

  // QA-213: a seção "Gargalos" põe links ("Ver no replay") dentro de um bloco de texto sem outra marca além da cor
  // (WCAG 1.4.1, axe `link-in-text-block`, serious). `test.fail` nos estados que a mostram, até a correção.
  test('métricas do projeto, gráficos (QA-213)', async ({ launch }, testInfo) => {
    test.fail(true, 'QA-213: link-in-text-block em Gargalos.');
    await scan(await metrics(launch), testInfo, 'metricas-projeto-grafico');
  });

  test('métricas do projeto, tabelas (QA-213)', async ({ launch }, testInfo) => {
    test.fail(true, 'QA-213: link-in-text-block em Gargalos.');
    const page = await metrics(launch);
    await page.getByRole('radio', { name: 'Tabela' }).check();
    await scan(page, testInfo, 'metricas-projeto-tabela');
  });

  test('métricas de uma sessão, tabelas (QA-213)', async ({ launch }, testInfo) => {
    test.fail(true, 'QA-213: link-in-text-block em Gargalos.');
    const page = await metrics(launch);
    await page.getByRole('combobox', { name: 'Sessões' }).click();
    await page.getByRole('option').nth(1).click();
    await expect(page.getByRole('figure', { name: 'Linha do tempo das tarefas' })).toBeVisible();
    await page.getByRole('radio', { name: 'Tabela' }).check();
    await scan(page, testInfo, 'metricas-sessao-tabela');
  });

  test('replay e o popover de marcadores', async ({ launch }, testInfo) => {
    const { page } = await buildingWithSessions(launch);
    await page.keyboard.press('Control+2');
    await page.getByRole('link', { name: /^Rever cafe-aurora,/ }).click();
    await expect(page.getByRole('toolbar', { name: 'Controles do replay' })).toBeVisible();
    await scan(page, testInfo, 'replay');
    await page.getByRole('button', { name: 'Marcadores' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await scan(page, testInfo, 'replay-marcadores');
  });

  test('configurações: hooks (não instalado, instalado, adulterado), acesso, sons e aparência', async ({
    desktop,
  }, testInfo) => {
    const { page } = desktop;
    await waitForRuntime(page);
    await page.keyboard.press('Control+,');
    await expect(page.getByRole('heading', { level: 1, name: 'Configurações' })).toBeVisible();
    await scan(page, testInfo, 'configuracoes-hooks-nao-instalado');
    for (const [link, state] of [
      ['Acesso', 'configuracoes-acesso'],
      ['Sons', 'configuracoes-sons'],
      ['Aparência', 'configuracoes-aparencia'],
    ] as const) {
      await page
        .getByRole('navigation', { name: 'Seções das configurações' })
        .getByRole('link', { name: link })
        .click();
      // Cada seção mostra o próprio título de nível 2 (Acesso -> "Chave da API"); o da seção anterior sai.
      await expect(page.getByRole('main').getByRole('heading', { level: 2 }).first()).toBeVisible();
      await scan(page, testInfo, state);
    }
  });

  test('configurações: hooks instalados e hooks adulterados (faixa de perigo G2)', async ({
    launch,
  }, testInfo) => {
    const desktop = await launch({
      beforeLaunch: (sandbox) => installHooksBinCopy(sandbox).then(() => undefined),
    });
    const { page } = desktop;
    await waitForRuntime(page);
    await stubDialogs(desktop.app, { messageBox: 'confirm' });
    await page.keyboard.press('Control+,');
    await page.getByRole('main').getByRole('button', { name: 'Instalar hooks' }).click();
    await expect(page.getByText('Instalado e íntegro')).toBeVisible();
    await scan(page, testInfo, 'configuracoes-hooks-instalado');

    const { appendFileSync } = await import('node:fs');
    appendFileSync(path.join(desktop.sandbox.hooksBinDir, 'escritorio-hook.exe'), Buffer.from([0]));
    await page.getByRole('button', { name: 'Verificar agora' }).click();
    await expect(page.getByText('Adulterado ou quebrado')).toBeVisible();
    await scan(page, testInfo, 'configuracoes-hooks-adulterado-g2');
  });

  test('página 404 do app', async ({ desktop }, testInfo) => {
    await desktop.page.goto('app://escritorio/nao-existe/');
    await expect(
      desktop.page.getByRole('heading', { level: 1, name: 'Não encontrado' }),
    ).toBeVisible();
    await scan(desktop.page, testInfo, 'pagina-404');
  });
});
