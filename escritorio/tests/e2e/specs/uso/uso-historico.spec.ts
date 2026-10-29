// QA-REV-USO.2 — USO-13 e C-17 (o console de uma hospedada depois de reabrir o app) e C-11 (largura mínima), no app real
// com o SDK de roteiro. Correções: f112703 (web: `history-model.ts` remonta os cartões resolvidos a partir da linha do
// tempo; host: `session_start.payload.host_session` para o modo da sessão encerrada; shell: `min-width: min(64rem, 100vw)`).
// Screenshots em docs/qa/evidencias/rev-uso-2026-10-29/hospedada/.
import { randomUUID } from 'node:crypto';

import { sessionCardLink, waitForRuntime } from '../../helpers/app.ts';
import { expect, test } from '../../helpers/fixtures.ts';
import {
  bash,
  card,
  conversation,
  expectScriptResult,
  hostedScript,
  launchHosted,
  said,
  sendToTechLead,
  setMainWindowFocused,
  type ScriptStep,
} from '../../helpers/hosted-script.ts';
import {
  evidence,
  hostedSessionWith,
  setWindowSize,
  startHosted,
} from '../../helpers/uso-hosted.ts';

const BASH_TITLE = 'O Bash quer rodar um comando';

test.describe('USO-13 e C-17: histórico do console ao reabrir', () => {
  test('USO-13 + C-17: pergunta respondida, permissão aprovada e negada, plano aprovado e mensagem continuam no console depois de reabrir; o cabeçalho mostra o modo', async ({
    launch,
  }, testInfo) => {
    test.setTimeout(200_000);
    const sessionId = randomUUID();
    const steps: ScriptStep[] = [
      {
        type: 'question',
        toolUseId: 'uso13_pergunta',
        questions: [
          {
            question: 'Quem é o público principal da loja?',
            header: 'Público',
            options: [
              { label: 'Clientes finais', description: 'Uso próprio.' },
              { label: 'Lojistas', description: 'Revenda.' },
            ],
          },
        ],
      },
      bash('uso13_aprova', 'wc -l notas.md'),
      bash('uso13_nega', 'rm -rf dist'),
      { type: 'plan', toolUseId: 'uso13_plano', plan: '## Plano\n\n1. Estrutura.\n2. Contato.' },
      { type: 'result', text: 'Primeiro turno feito.' },
      { type: 'wait_input' },
      { type: 'text', text: 'Recebi a sua mensagem.' },
    ];
    const script = hostedScript(steps, { sessionId });
    const { desktop } = await launchHosted(launch, { script, interactionTimeoutMs: 1_800_000 });
    const s = await startHosted(desktop);
    const { page } = s;

    const question = card(page, 'Pergunta do TechLead');
    await expect(question).toBeVisible({ timeout: 60_000 });
    await question.getByRole('radio', { name: /^Clientes finais/ }).check();
    const submit = question.getByRole('button', { name: 'Enviar respostas' });
    await expect(submit).not.toHaveAttribute('aria-disabled', 'true');
    await submit.click();
    await expect(question).toContainText(/Respondido às/);

    const bashes = card(page, BASH_TITLE);
    const first = bashes.nth(0);
    await expect(first).toBeVisible({ timeout: 30_000 });
    const once = first.getByRole('button', { name: 'Aprovar só desta vez' });
    await expect(once).not.toHaveAttribute('aria-disabled', 'true');
    await once.click();
    await expect(first).toContainText(/Aprovado uma vez às/);

    const second = bashes.nth(1);
    await expect(second).toBeVisible({ timeout: 30_000 });
    await expect(second.getByRole('button', { name: 'Aprovar só desta vez' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await second.getByRole('button', { name: 'Negar', exact: true }).click();
    await expect(second).toContainText(/Negado às/);

    const planCard = card(page, 'O TechLead propôs um plano');
    await expect(planCard).toBeVisible({ timeout: 30_000 });
    const approve = planCard.getByRole('button', { name: 'Aprovar o plano' });
    await approve.scrollIntoViewIfNeeded();
    await expect(approve).not.toHaveAttribute('aria-disabled', 'true');
    await approve.click();
    await expect(planCard).toContainText(/Plano aprovado às/);
    await expect(said(page, 'Primeiro turno feito.')).toBeVisible({ timeout: 30_000 });

    await sendToTechLead(page, 'Inclua a página de contato.');
    await expectScriptResult(page, sessionId, 'uso13_plano', {
      error: false,
      content: 'O usuário aprovou o plano.',
    });
    await expect(said(page, 'Fim do roteiro.')).toBeVisible({ timeout: 30_000 });
    await evidence(page, 'USO-13-1');

    // Fechar (app.quit, não segurado) e reabrir no mesmo sandbox.
    await desktop.closeKeepingData();
    const again = await launchHosted(launch, { script, sandbox: desktop.sandbox });
    const reopened = again.desktop.page;
    await waitForRuntime(reopened);
    await setMainWindowFocused(again.desktop.app, reopened, true);
    await reopened.keyboard.press('Control+1');
    await sessionCardLink(reopened, 'loja').click();
    await reopened.getByRole('tab', { name: 'Console' }).click();
    await expect(conversation(reopened)).toBeVisible();

    const log = conversation(reopened);
    await expect(log.getByText(/^Respondido às \d\d:\d\d/)).toBeVisible({ timeout: 30_000 });
    await expect(log.getByText(/^Aprovado uma vez às \d\d:\d\d/)).toBeVisible();
    await expect(log.getByText(/^Negado às \d\d:\d\d/)).toBeVisible();
    await expect(log.getByText(/^Plano aprovado às \d\d:\d\d/)).toBeVisible();
    await expect(log.getByText(/^Você mandou uma mensagem às \d\d:\d\d\.$/)).toBeVisible();
    // C-17: o cabeçalho lê o modo da sessão encerrada.
    await expect(reopened.getByText(/^Modo: Padrão/)).toBeVisible();
    await expect(
      reopened.getByText('Não deu para ler o modo de permissão desta sessão.'),
    ).toHaveCount(0);
    await expect(
      reopened.getByText(
        'A sessão terminou. Para continuar o projeto, comece um Novo projeto na mesma pasta.',
      ),
    ).toBeVisible();
    testInfo.annotations.push({
      type: 'console reaberto',
      description: (await log.innerText()).replace(/\s+/g, ' ').slice(0, 800),
    });
    await evidence(reopened, 'USO-13-2');
  });
});

test.describe('C-11: largura mínima', () => {
  test('C-11: a 1024x640 o console não tem rolagem horizontal, e o "…" do topo e "Parar sessão" ficam visíveis', async ({
    launch,
  }, testInfo) => {
    test.setTimeout(120_000);
    const s = await hostedSessionWith(launch, [bash('c11_pendente', 'wc -l notas.md')]);
    const { page, desktop } = s;
    await expect(card(page, BASH_TITLE)).toBeVisible({ timeout: 60_000 });
    const inner = await setWindowSize(desktop.app, page, { width: 1024, height: 640 });
    testInfo.annotations.push({
      type: 'conteúdo',
      description: `${String(inner.width)}x${String(inner.height)}`,
    });
    const overflow = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    testInfo.annotations.push({
      type: 'scrollWidth/clientWidth',
      description: JSON.stringify(overflow),
    });
    expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
    await expect(page.getByRole('button', { name: 'Mais ações da sessão' })).toBeInViewport({
      ratio: 1,
    });
    await expect(page.getByRole('button', { name: 'Parar sessão' })).toBeInViewport({ ratio: 1 });
    await evidence(page, 'C-11-1');
  });
});
