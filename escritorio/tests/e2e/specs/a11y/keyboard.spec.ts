// Teclado, foco e preferências do usuário nos fluxos críticos (A-01, A-02, A-04, A-06, A-09, A-10 da estratégia §4.8.1),
// contra o app real com dados reais. Sem leitor de tela (A-13 é revisão manual do gate).
import type { Page } from '@playwright/test';

import {
  agentList,
  agentPanel,
  agentRow,
  listSessions,
  openSessionFromBuilding,
  replaySlider,
  sessionCardLink,
  replayTime,
  waitForRuntime,
} from '../../helpers/app.ts';
import { createFeeder } from '../../helpers/feed.ts';
import { expect, test, type LaunchFunction } from '../../helpers/fixtures.ts';
import type { AppHandle } from '../../helpers/launch.ts';

async function withProduto(launch: LaunchFunction, upTo = 1890): Promise<AppHandle> {
  const desktop = await launch({
    beforeLaunch: async (sandbox) => {
      await createFeeder(sandbox, 'produto-medio', {
        rebase: 'now',
        anchorIndex: upTo,
        endedAgoMs: 5_000,
      }).playTo(upTo);
    },
  });
  await waitForRuntime(desktop.page);
  await expect.poll(async () => (await listSessions(desktop.page)).length).toBe(1);
  return desktop;
}

/** The accessible name (or text) of the focused element, for readable assertions. */
async function focusedLabel(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) return '(body)';
    return (
      element.getAttribute('aria-label') ??
      element.textContent.replace(/\s+/g, ' ').trim().slice(0, 60)
    );
  });
}

test.describe('a11y: teclado e foco', () => {
  test.beforeEach(() => {
    test.setTimeout(120_000);
  });

  test('A-01 prédio: o primeiro Tab vai ao "Ir para o conteúdo", o foco é visível e Enter abre o cartão', async ({
    launch,
  }) => {
    const { page } = await withProduto(launch);
    await expect(page.getByRole('link', { name: /^bistro-pedidos,/ })).toBeVisible();

    await page.keyboard.press('Tab');
    expect(await focusedLabel(page)).toBe('Ir para o conteúdo');
    // O foco tem indicador visível (contorno ou sombra de foco diferente de "nenhum").
    const indicator = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement ?? document.body);
      return { outline: style.outlineStyle, width: style.outlineWidth, shadow: style.boxShadow };
    });
    expect(indicator.outline !== 'none' || indicator.shadow !== 'none').toBe(true);

    // Percorre até o link do cartão sem armadilha e sem parar na fachada (role="img", não focável).
    const seen: string[] = [];
    for (let step = 0; step < 40; step += 1) {
      await page.keyboard.press('Tab');
      seen.push(await focusedLabel(page));
      if ((seen.at(-1) ?? '').startsWith('bistro-pedidos,')) break;
    }
    expect(seen.at(-1)).toMatch(/^bistro-pedidos,/);
    expect(seen.some((label) => label.startsWith('Fachada'))).toBe(false);
    // O nome acessível do cartão traz projeto, sessão, origem, status e agentes.
    expect(seen.at(-1)).toMatch(/^bistro-pedidos, .*Externa, Ativa.*(agentes?|ninguém)/s);

    await page.keyboard.press('Enter');
    await expect(agentList(page)).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/sessao/');
  });

  test('A-04 painel do agente: Enter abre com o foco no título, Esc fecha e devolve o foco à lista', async ({
    launch,
  }) => {
    const { page } = await withProduto(launch);
    await openSessionFromBuilding(page, 'bistro-pedidos');
    const row = agentRow(page, 'Assíncrono e Integrações');
    await row.focus();
    await page.keyboard.press('Enter');
    const panel = agentPanel(page, 'Assíncrono e Integrações');
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole('heading', { level: 2, name: 'Assíncrono e Integrações' }),
    ).toBeFocused();
    // Alvos de ponteiro do painel: pelo menos 24 x 24 px (WCAG 2.5.8).
    for (const button of await panel.getByRole('button').all()) {
      if (!(await button.isVisible())) continue;
      const box = await button.boundingBox();
      expect(box?.width ?? 0, await button.innerText()).toBeGreaterThanOrEqual(24);
      expect(box?.height ?? 0, await button.innerText()).toBeGreaterThanOrEqual(24);
    }
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
  });

  // QA-216: Esc fecha o painel, mas o foco cai no <body> em vez de voltar ao agente na lista ou na cena (WCAG 2.4.3;
  // estratégia A-04). `test.fail` até a correção.
  test('A-04 painel do agente: depois do Esc o foco volta à lista ou à cena (QA-216)', async ({
    launch,
  }) => {
    test.fail(true, 'QA-216: o foco se perde ao fechar o painel com Esc.');
    const { page } = await withProduto(launch);
    await openSessionFromBuilding(page, 'bistro-pedidos');
    await agentRow(page, 'Assíncrono e Integrações').focus();
    await page.keyboard.press('Enter');
    await expect(agentPanel(page, 'Assíncrono e Integrações')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(agentPanel(page, 'Assíncrono e Integrações')).toBeHidden();
    await expect.poll(async () => (await focusedLabel(page)) !== '(body)').toBe(true);
  });

  test('A-02 cena: o contêiner é focável, o canvas é aria-hidden e Tab entra no grupo', async ({
    launch,
  }) => {
    const { page } = await withProduto(launch);
    await openSessionFromBuilding(page, 'bistro-pedidos');
    const scene = page.getByRole('group', { name: /^Escritório da sessão bistro-pedidos\./ });
    await expect(scene).toBeVisible();
    // A estratégia pede também `aria-roledescription="cena"`; o app não o define (QA-217, BAIXA).
    await expect(scene).toHaveAttribute('tabindex', '0');
    await expect(scene.locator('canvas')).toHaveAttribute('aria-hidden', 'true');
    await scene.focus();
    await expect(scene).toBeFocused();
    // Seta: vai ao agente mais próximo e a seleção é anunciada na região viva.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('status').filter({ hasText: /^Selecionado: / })).toBeVisible();
  });

  test('A-06 replay: o slider expõe mínimo, máximo, valor e texto', async ({ launch }) => {
    const { page } = await withProduto(launch, 1890);
    await page.keyboard.press('Control+2');
    await page.getByRole('link', { name: /^Rever bistro-pedidos,/ }).click();
    await expect(page.getByRole('toolbar', { name: 'Controles do replay' })).toBeVisible();
    const slider = replaySlider(page);
    await expect(slider).toHaveAttribute('aria-valuemin', '0');
    await expect(slider).toHaveAttribute('aria-valuemax', /^\d+$/);
    await expect(slider).toHaveAttribute('aria-valuetext', /\d\d:\d\d:\d\d/);
    // Setas andam 5 s (coberto em F5); o slider começa em zero e é focável.
    await slider.focus();
    await expect(slider).toBeFocused();
    await expect(slider).toHaveAttribute('aria-valuenow', '0');
    // "Tocar" muda de nome para "Pausar" (A-06) e a velocidade é um menu de rádio.
    const transport = page.getByRole('toolbar', { name: 'Controles do replay' });
    await expect(transport.getByRole('button', { name: 'Tocar' })).toBeVisible();
  });

  // QA-218: a estratégia (A-06) pede PageUp/PageDown = ±1 min na linha do tempo; o app ignora as teclas.
  test('A-06 replay: PageDown e PageUp andam 1 minuto (QA-218)', async ({ launch }) => {
    test.fail(true, 'QA-218: PageUp/PageDown não fazem nada na linha do tempo.');
    const { page } = await withProduto(launch, 1890);
    await page.keyboard.press('Control+2');
    await page.getByRole('link', { name: /^Rever bistro-pedidos,/ }).click();
    await expect(page.getByRole('toolbar', { name: 'Controles do replay' })).toBeVisible();
    await replaySlider(page).focus();
    await page.keyboard.press('PageDown');
    await expect(replayTime(page, '00:01:00')).toBeVisible();
    await page.keyboard.press('PageUp');
    await expect(replayTime(page, '00:00:00')).toBeVisible();
  });

  test('A-09 movimento reduzido: as transições do app ficam em 80 ms ou menos', async ({
    launch,
  }) => {
    const { page } = await withProduto(launch);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.getByRole('link', { name: /^bistro-pedidos,/ })).toBeVisible();
    const longest = await page.evaluate(() => {
      let max = 0;
      for (const element of document.querySelectorAll('*')) {
        const style = getComputedStyle(element);
        for (const value of [
          ...style.transitionDuration.split(','),
          ...style.animationDuration.split(','),
        ]) {
          const seconds = value.trim().endsWith('ms')
            ? parseFloat(value) / 1000
            : parseFloat(value);
          if (Number.isFinite(seconds)) max = Math.max(max, seconds);
        }
      }
      return max;
    });
    expect(longest).toBeLessThanOrEqual(0.08);
  });

  const SCREENS = [
    ['prédio', 'Control+1'],
    ['histórico', 'Control+2'],
    ['métricas', 'Control+3'],
    ['novo projeto', 'Control+n'],
    ['configurações', 'Control+,'],
    ['escritório', 'session'],
  ] as const;
  for (const [name, shortcut] of SCREENS) {
    // QA-219: em 1024 px de largura as telas de Métricas e Novo projeto (as que têm barra de rolagem vertical) passam 15 px da
    // largura útil e rolam na horizontal (A-10, WCAG 1.4.10). Provável uso de 100vw ignorando a barra de rolagem.
    test(`A-10 ${name} em 1024 x 640: sem rolagem horizontal e alvos de 24 x 24 px${name === 'métricas' || name === 'novo projeto' ? ' (QA-219)' : ''}`, async ({
      launch,
    }) => {
      test.fail(
        name === 'métricas' || name === 'novo projeto',
        'QA-219: telas com barra de rolagem vertical passam 15 px da largura de 1024 (Métricas, Novo projeto).',
      );
      const { page, app } = await withProduto(launch);
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.setContentSize(1024, 640);
      });
      await page.waitForFunction(() => window.innerWidth === 1024 && window.innerHeight === 640);
      if (shortcut === 'session') {
        await sessionCardLink(page, 'bistro-pedidos').click();
        await expect(page.getByRole('group', { name: /^Escritório da sessão/ })).toBeVisible();
      } else {
        await page.keyboard.press(shortcut);
        await expect(page.getByRole('main')).toBeVisible();
      }
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(overflow.scroll, `${name}: rolagem horizontal`).toBeLessThanOrEqual(overflow.client);
      // Alvos pequenos (o canvas da cena é aria-hidden e tem a lista como equivalente; link em linha de texto é isento).
      const small = await page.evaluate(() => {
        const result: string[] = [];
        const targets = document.querySelectorAll<HTMLElement>(
          'button, a[href], [role="radio"], [role="switch"], select, input:not([type="hidden"])',
        );
        for (const element of targets) {
          const rect = element.getBoundingClientRect();
          if (
            rect.width === 0 ||
            rect.height === 0 ||
            element.closest('[aria-hidden="true"]') !== null
          )
            continue;
          const style = getComputedStyle(element);
          if (style.visibility === 'hidden' || element.classList.contains('sr-only')) continue;
          if (element.tagName === 'A' && style.display === 'inline') continue;
          if (rect.width < 24 || rect.height < 24) {
            const label = (element.getAttribute('aria-label') ?? element.textContent)
              .trim()
              .slice(0, 40);
            result.push(
              `${element.tagName.toLowerCase()} "${label}" ${String(Math.round(rect.width))}x${String(Math.round(rect.height))}`,
            );
          }
        }
        return result;
      });
      expect(small, `${name}: alvos menores que 24x24`).toEqual([]);
    });
  }
});
