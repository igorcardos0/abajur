// QA-REV-USO.2 — USO-02 (avisos "precisa de você"), reverificado no app real com o SDK de roteiro.
// Correção: f11088e (web: o aviso some com a pendência, agrupa por sessão e entra no layout, `ToastDock`) e f112703
// (o título "(sem projeto)" vira o nome da pasta no app). Cada teste guarda o screenshot do estado final em
// docs/qa/evidencias/rev-uso-2026-10-29/hospedada/USO-02-<n>.png.
//
// Ambiente (QA-REV-USO._comum.md): o Abajur de produção do usuário segura o pipe de controle, então todo app de teste
// mostra a faixa global "O controle das sessões externas está fora do ar…". Os critérios de layout (n.º 4) são provados
// COM a faixa na tela.
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '../../helpers/fixtures.ts';
import {
  bash,
  card,
  hostedScript,
  launchHosted,
  setMainWindowFocused,
  waitForPending,
} from '../../helpers/hosted-script.ts';
import {
  boxOf,
  evidence,
  hitTestOk,
  hostedSessionWith,
  intersects,
  maxNoticeCount,
  noticeToasts,
  recordWindowsNotifications,
  setWindowSize,
  startHosted,
  toastBoxes,
  watchNoticeCount,
  windowsNotifications,
} from '../../helpers/uso-hosted.ts';

const BASH_TITLE = 'O Bash quer rodar um comando';

test.describe('USO-02: avisos "precisa de você"', () => {
  test.beforeEach(() => {
    test.setTimeout(150_000);
  });

  test('USO-02 1: responder o cartão faz o aviso daquela sessão sumir', async ({ launch }) => {
    const s = await hostedSessionWith(launch, [
      bash('uso02_um', 'wc -l notas.md', { afterAllow: 'Contei as linhas.' }),
    ]);
    const bashCard = card(s.page, BASH_TITLE);
    await expect(bashCard).toBeVisible({ timeout: 60_000 });
    const notices = noticeToasts(s.page);
    await expect(notices).toHaveCount(1);
    await expect(notices).toContainText(/precisa de você: uma permissão\./);
    const once = bashCard.getByRole('button', { name: 'Aprovar só desta vez' });
    await expect(once).not.toHaveAttribute('aria-disabled', 'true');
    await once.click();
    await expect(bashCard).toContainText(/Aprovado uma vez às \d\d:\d\d/);
    // Sem tocar em "Dispensar": o aviso sai sozinho porque a sessão não tem mais pedido.
    await expect(notices).toHaveCount(0);
    await evidence(s.page, 'USO-02-1');
  });

  // R29-QA: o 2º pedido (logo depois de responder o 1º) fica SEM aviso nenhum. O main não manda o 2º "precisa de você"
  // da mesma sessão em menos de 60 s (antirrepetição `repeatMs` do notifier, chave tipo|subtipo|sessão|agente), e o app
  // já tirou o 1º aviso ao responder (f11088e). Achado USO-15 em docs/techlead/relatorios/QA-REV-USO-lead-qa.md.
  test.fixme(
    'USO-02 2: três pedidos seguidos da mesma sessão dão um aviso só',
    {
      annotation: {
        type: 'fixme',
        description:
          'USO-15 (QA-REV-USO-lead-qa.md): o 2º pedido em < 60 s fica sem aviso (antirrepetição do notifier do main)',
      },
    },
    async ({ launch }) => {
      const s = await hostedSessionWith(launch, [
        bash('uso02_a', 'wc -l a.md'),
        bash('uso02_b', 'wc -l b.md'),
        bash('uso02_c', 'wc -l c.md'),
      ]);
      await watchNoticeCount(s.page);
      const cards = card(s.page, BASH_TITLE);
      for (const index of [0, 1, 2]) {
        const current = cards.nth(index);
        await expect(current).toBeVisible({ timeout: 60_000 });
        await expect(noticeToasts(s.page)).toHaveCount(1);
        if (index === 2) break;
        const once = current.getByRole('button', { name: 'Aprovar só desta vez' });
        await once.scrollIntoViewIfNeeded();
        await expect(once).not.toHaveAttribute('aria-disabled', 'true');
        await once.click();
        await expect(current).toContainText(/Aprovado uma vez às/);
      }
      // Do primeiro pedido ao terceiro, nunca houve dois avisos "precisa de você" ao mesmo tempo.
      expect(await maxNoticeCount(s.page)).toBe(1);
      await evidence(s.page, 'USO-02-2');
    },
  );

  test('USO-02 3: o aviso de uma sessão não some ao responder a outra', async ({ launch }) => {
    // Um roteiro sem sessionId fixo: as duas sessões hospedadas rodam o mesmo roteiro, cada uma com o seu id.
    const { desktop } = await launchHosted(launch, {
      script: hostedScript([bash('uso02_par', 'wc -l notas.md')]),
      interactionTimeoutMs: 1_800_000,
    });
    const first = await startHosted(desktop, { project: 'loja' });
    await expect(card(first.page, BASH_TITLE)).toBeVisible({ timeout: 60_000 });
    await startHosted(desktop, { project: 'loja-2', dialogs: first.dialogs });
    const page = desktop.page;
    const secondCard = card(page, BASH_TITLE);
    await expect(secondCard).toBeVisible({ timeout: 60_000 });
    const notices = noticeToasts(page);
    await expect(notices).toHaveCount(2);
    const lojaNotice = notices.filter({ has: page.getByText('loja', { exact: true }) });
    const loja2Notice = notices.filter({ has: page.getByText('loja-2', { exact: true }) });
    await expect(lojaNotice).toHaveCount(1);
    await expect(loja2Notice).toHaveCount(1);

    // Responde o pedido da loja-2 (o console aberto): só o aviso dela sai.
    const once = secondCard.getByRole('button', { name: 'Aprovar só desta vez' });
    await expect(once).not.toHaveAttribute('aria-disabled', 'true');
    await once.click();
    await expect(secondCard).toContainText(/Aprovado uma vez às/);
    await expect(loja2Notice).toHaveCount(0);
    await expect(lojaNotice).toHaveCount(1);
    await expect(notices).toHaveCount(1);
    await evidence(page, 'USO-02-3');
  });

  for (const size of [
    { width: 1280, height: 800, n: 4 },
    { width: 1024, height: 640, n: 5 },
  ]) {
    test(`USO-02 4: a ${String(size.width)}x${String(size.height)}, nenhum aviso cobre "Mandar" nem "Começar com o TechLead", e os dois funcionam sem dispensar nada`, async ({
      launch,
    }, testInfo) => {
      const { desktop } = await launchHosted(launch, {
        script: hostedScript([bash('uso02_layout', 'wc -l notas.md')]),
        interactionTimeoutMs: 1_800_000,
      });
      const inner = await setWindowSize(desktop.app, desktop.page, size);
      testInfo.annotations.push({
        type: 'janela',
        description: `externa ${String(size.width)}x${String(size.height)}, conteúdo ${String(inner.width)}x${String(inner.height)}`,
      });
      const first = await startHosted(desktop, { project: 'loja' });
      const page = desktop.page;
      await expect(card(page, BASH_TITLE)).toBeVisible({ timeout: 60_000 });
      await expect(noticeToasts(page)).toHaveCount(1);
      // A faixa do ambiente (pipe do app de produção) está na tela junto: o critério vale com ela.
      testInfo.annotations.push({
        type: 'faixa de controle',
        description: String(
          await page.getByText(/O controle das sessões externas está fora do ar/).count(),
        ),
      });

      // "Mandar" do compositor: nenhuma caixa de aviso cruza a dele, o ponto central é dele e o clique passa.
      const composer = page.getByRole('textbox', { name: 'Mensagem para o TechLead' });
      await composer.fill('Pode seguir.');
      const send = page.getByRole('button', { name: 'Mandar' });
      await send.scrollIntoViewIfNeeded();
      const sendBox = await boxOf(send);
      for (const box of await toastBoxes(page)) expect(intersects(box, sendBox)).toBe(false);
      expect(await hitTestOk(send)).toBe(true);
      await send.click();
      await expect(composer).toHaveValue('');
      await evidence(page, `USO-02-${String(size.n)}a`);

      // "Começar com o TechLead": idem, com o aviso da primeira sessão ainda na tela.
      await page.keyboard.press('Control+n');
      await expect(page.getByRole('heading', { level: 1, name: 'Novo projeto' })).toBeVisible();
      await expect(noticeToasts(page)).toHaveCount(1);
      const loja2 = path.join(desktop.sandbox.projectsDir, 'loja-2');
      mkdirSync(loja2, { recursive: true });
      await first.dialogs.setOpenDirectory(loja2);
      await page.getByRole('button', { name: /Escolher pasta|Trocar pasta/ }).click();
      await page
        .getByRole('textbox', { name: 'O que o TechLead vai construir' })
        .fill('Outra loja, com carrinho');
      const start = page.getByRole('button', { name: 'Começar com o TechLead' });
      await start.scrollIntoViewIfNeeded();
      await expect(start).toBeEnabled();
      const startBox = await boxOf(start);
      for (const box of await toastBoxes(page)) expect(intersects(box, startBox)).toBe(false);
      expect(await hitTestOk(start)).toBe(true);
      await evidence(page, `USO-02-${String(size.n)}b`);
      await start.click();
      await expect(page).toHaveURL(/\/sessao\/\?id=.+&aba=console$/, { timeout: 45_000 });
      // A rolagem horizontal do documento não aparece por causa do aviso.
      const overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
    });
  }

  test('USO-02 5: o primeiro aviso, que chega antes de 1 s, mostra o nome da pasta e não "(sem projeto)"', async ({
    launch,
  }, testInfo) => {
    const s = await hostedSessionWith(launch, [
      {
        type: 'question',
        toolUseId: 'uso02_cedo',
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
    ]);
    const notices = noticeToasts(s.page);
    await expect(notices).toHaveCount(1, { timeout: 60_000 });
    await expect(notices).toContainText(/precisa de você: responder uma pergunta\./);
    await expect(notices.getByText('loja', { exact: true })).toBeVisible();
    await expect(notices).not.toContainText('(sem projeto)');
    testInfo.annotations.push({ type: 'aviso', description: await notices.innerText() });
    await evidence(s.page, 'USO-02-6');
  });

  test('USO-02 5b: a notificação do Windows do primeiro pedido (janela sem foco), capturada no main', async ({
    launch,
  }, testInfo) => {
    const { desktop } = await launchHosted(launch, {
      script: hostedScript([
        {
          type: 'question',
          toolUseId: 'uso02_windows',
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
      ]),
      interactionTimeoutMs: 1_800_000,
    });
    await recordWindowsNotifications(desktop.app);
    const s = await startHosted(desktop, {
      beforeStart: async (page) => {
        // Sem foco quando o pedido chega: o main manda a notificação do Windows (o app não mostra aviso interno).
        await setMainWindowFocused(desktop.app, page, false);
      },
    });
    await expect(card(s.page, 'Pergunta do TechLead')).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => (await windowsNotifications(desktop.app)).length).toBe(1);
    const [shown] = await windowsNotifications(desktop.app);
    testInfo.annotations.push({
      type: 'notificação do Windows',
      description: `${shown?.title ?? ''} / ${shown?.body ?? ''}`,
    });
    expect(shown?.body).toMatch(/precisa de você: responder uma pergunta\./);
    await evidence(s.page, 'USO-02-7');
  });

  // R29-QA, prova do USO-15 com a janela SEM foco (o caso do usuário que responde e volta a outro programa): o 2º pedido
  // da mesma sessão, menos de 60 s depois do 1º, não gera notificação do Windows nem aviso no app.
  test.fixme(
    'USO-15: janela sem foco, o 2º pedido da mesma sessão (1º já respondido, < 60 s) também avisa no Windows',
    {
      annotation: {
        type: 'fixme',
        description:
          'USO-15 (QA-REV-USO-lead-qa.md): falhou na rodada 3 do R29-QA com 1 notificação do Windows e 0 aviso no app',
      },
    },
    async ({ launch }, testInfo) => {
      const { desktop } = await launchHosted(launch, {
        // A pausa do roteiro (3 s, maior que o agrupamento de 2 s do notifier) dá tempo de tirar o foco da janela depois de
        // aprovar: a trava do cartão (approve-guard) e o main (WINDOW_NOT_FOCUSED) só aceitam a aprovação com foco.
        script: hostedScript([
          bash('uso15_a', 'wc -l a.md'),
          { type: 'pause', ms: 3_000 },
          bash('uso15_b', 'wc -l b.md'),
        ]),
        interactionTimeoutMs: 1_800_000,
      });
      await recordWindowsNotifications(desktop.app);
      const s = await startHosted(desktop, {
        beforeStart: async (page) => {
          await setMainWindowFocused(desktop.app, page, false);
        },
      });
      const cards = card(s.page, BASH_TITLE);
      await expect(cards.nth(0)).toBeVisible({ timeout: 60_000 });
      await expect.poll(async () => (await windowsNotifications(desktop.app)).length).toBe(1);
      // Volta ao app, aprova o 1º e sai de novo (o usuário que responde e volta ao que fazia).
      await setMainWindowFocused(desktop.app, s.page, true);
      const once = cards.nth(0).getByRole('button', { name: 'Aprovar só desta vez' });
      await expect(once).not.toHaveAttribute('aria-disabled', 'true');
      await once.click();
      await expect(cards.nth(0)).toContainText(/Aprovado uma vez às/);
      await setMainWindowFocused(desktop.app, s.page, false);
      await expect(cards.nth(1)).toBeVisible({ timeout: 30_000 });
      await waitForPending(s.page, 'uso15_b');
      try {
        await expect
          .poll(async () => (await windowsNotifications(desktop.app)).length, { timeout: 10_000 })
          .toBe(2);
      } finally {
        testInfo.annotations.push({
          type: 'notificações do Windows',
          description: JSON.stringify(await windowsNotifications(desktop.app)),
        });
        testInfo.annotations.push({
          type: 'avisos no app',
          description: String(await noticeToasts(s.page).count()),
        });
        await evidence(s.page, 'USO-15-1');
      }
    },
  );
});
