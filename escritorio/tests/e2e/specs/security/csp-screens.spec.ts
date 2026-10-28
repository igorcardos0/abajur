// SR-119 (E2E): o export do renderer e o office-engine funcionam sob a CSP de PRODUÇÃO em todas as telas e nas 3 fixtures, com
// 0 eventos `securitypolicyviolation` e 0 erros de CSP no console (EL-10, EL-11). A CSP é a do header do protocolo `app://`
// (sem `unsafe-eval`, sem `unsafe-inline`); o csp.spec.ts prova a política, este prova que o app INTEIRO vive dentro dela,
// com a cena do PixiJS (`pixi.js/unsafe-eval`) desenhando as sessões das três fixtures.
//
// O que o SR-119 pede e NÃO está aqui: "o build falha se o HTML exportado tiver `on*=` ou `javascript:`". Isso é do build
// (scripts/verify-security.mjs e seu teste), não de E2E.
import path from 'node:path';

import {
  connectionState,
  listSessions,
  openSessionFromBuilding,
  waitForRuntime,
} from '../../helpers/app.ts';
import { expectNoCspViolations, readCspReports } from '../../helpers/csp.ts';
import { createFeeder } from '../../helpers/feed.ts';
import { expect, test } from '../../helpers/fixtures.ts';
import type { EventFixtureName } from '../../../fixtures/qa/to-spool.ts';

const FIXTURES: readonly EventFixtureName[] = [
  'landing-pequena',
  'produto-medio',
  'com-erro-e-correcao',
];

test.describe('SR-119: a CSP de produção em todas as telas', () => {
  test('3 fixtures x (prédio, sessão, métricas, histórico, replay, configurações, novo projeto, 404): 0 violações', async ({
    launch,
  }, testInfo) => {
    test.setTimeout(240_000);
    const projects: string[] = [];
    const desktop = await launch({
      beforeLaunch: async (sandbox) => {
        for (const name of FIXTURES) {
          const feeder = createFeeder(sandbox, name, { rebase: 'now' });
          projects.push(path.win32.basename(feeder.fixture.projectDir));
          await feeder.writeTranscripts();
          await feeder.playAll();
        }
      },
    });
    const { page, consoleLines } = desktop;
    await waitForRuntime(page);
    await expect.poll(async () => (await listSessions(page)).length, { timeout: 90_000 }).toBe(3);
    await expect
      .poll(async () => (await connectionState(page)).pendingEvents ?? 0, { timeout: 90_000 })
      .toBe(0);
    expect(new Set(projects).size, 'três projetos diferentes').toBe(3);

    const visited: string[] = [];
    const check = async (screen: string): Promise<void> => {
      await expectNoCspViolations(page, consoleLines);
      visited.push(screen);
    };
    const toBuilding = async (): Promise<void> => {
      await page.getByRole('link', { name: 'Prédio' }).first().click();
      await expect(page.getByRole('heading', { level: 1, name: 'Prédio' })).toBeVisible();
    };

    await expect(page.getByRole('heading', { level: 1, name: 'Prédio' })).toBeVisible();
    await check('predio');

    for (const project of projects) {
      await openSessionFromBuilding(page, project);
      await expect(page.getByRole('toolbar', { name: 'Painel da sessão' })).toBeVisible();
      await check(`sessao:${project}`);
      await page.getByRole('tab', { name: 'Métricas' }).click();
      await expect(page.getByRole('tab', { name: 'Métricas' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await check(`sessao-metricas:${project}`);
      await toBuilding();
    }

    await page.keyboard.press('Control+2');
    await expect(page.getByRole('heading', { level: 1, name: 'Histórico' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Execuções' })).toBeVisible();
    await check('historico');

    for (const project of projects) {
      await page.keyboard.press('Control+2');
      await page.getByRole('link', { name: new RegExp(`^Rever ${project},`) }).click();
      await expect(page.getByRole('toolbar', { name: 'Controles do replay' })).toBeVisible();
      await check(`replay:${project}`);
    }

    await page.keyboard.press('Control+3');
    await expect(page.getByRole('heading', { level: 1, name: 'Métricas' })).toBeVisible();
    await check('metricas');

    await page.keyboard.press('Control+,');
    await expect(page.getByRole('heading', { level: 1, name: 'Configurações' })).toBeVisible();
    await check('configuracoes');
    for (const section of ['Acesso', 'Sons', 'Aparência']) {
      await page
        .getByRole('navigation', { name: 'Seções das configurações' })
        .getByRole('link', { name: section })
        .click();
      await expect(page.getByRole('main').getByRole('heading', { level: 2 }).first()).toBeVisible();
      await check(`configuracoes:${section}`);
    }

    await page.keyboard.press('Control+n');
    await expect(page.getByRole('heading', { level: 1, name: 'Novo projeto' })).toBeVisible();
    await check('novo-projeto');

    await page.goto('app://escritorio/nao-existe/');
    await expect(page.getByRole('heading', { level: 1, name: 'Não encontrado' })).toBeVisible();
    await check('404');

    // Trusted Types é imposto (SR-120): sem violação imposta acima; os avisos em modo relatório entram no anexo.
    const reports = await readCspReports(page);
    await testInfo.attach('csp-telas.json', {
      body: JSON.stringify({ telas: visited, relatoriosTrustedTypes: reports }, null, 2),
      contentType: 'application/json',
    });
    expect(visited.length).toBeGreaterThanOrEqual(15);
  });
});
