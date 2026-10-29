// F4 (PLANO §13, fluxo 4; estratégia §4.4, variante B): novo projeto hospedado.
//
// Os 5 primeiros testes usam o SDK REAL com `CLAUDE_CONFIG_DIR` vazio (formulário, validações, token de pasta, pré-voo,
// criação da sessão, console, faixa AUTH_REQUIRED do USO-08 nos modos Padrão e Aceitar edições). Os passos 8 a 17 usam o SDK de ROTEIRO (QA-211 resolvido por P-311:
// `ESCRITORIO_TEST_SDK_SCRIPT`, helpers/hosted-script.ts): o host de sessões roda um `.json` gravado no sandbox, nunca
// executa ferramenta nem fala com serviço algum. Cada teste monta um roteiro MÍNIMO (só os passos que usa) e o próprio app.
//
// Como se prova o que o roteiro recebeu: o console só mostra a fala do FIM do turno (L-09: o contrato não tem
// `assistant_text`), então o `afterAllow`/`afterDeny` e o `tool_result` que o roteiro escreve depois de cada decisão são
// lidos da linha do tempo da sessão (`getSessionTimeline`, a mesma API do renderer): `usage` traz a fala e
// `tool_end`/`tool_error` traz exatamente o que o `canUseTool` devolveu (respostas, mensagem de negação, aprovação).
//
// Foco: a janela de teste é oculta e nunca recebe foco do Windows (`BrowserWindow.isFocused()` = false, conferido), então
// todo teste marca a janela como focada pelo stub de `setMainWindowFocused` (main + eventos do renderer) e o teste do canal
// tira o foco do mesmo jeito.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { sessionCardLink, waitForRuntime } from '../../helpers/app.ts';
import { stubDialogs, type DialogStub } from '../../helpers/dialogs.ts';
import { expect, test, type LaunchFunction } from '../../helpers/fixtures.ts';
import type { AppHandle } from '../../helpers/launch.ts';
import {
  answerPermissionIpc,
  appProcessTree,
  bash,
  card,
  conversation,
  errorCode,
  expectNoScriptResult,
  expectScriptResult,
  guardRecord,
  hostedScript,
  installSameTickResponder,
  launchHosted,
  livingProcesses,
  mainWindowFocused,
  pendingColumn,
  pendingInteractions,
  permissionAnswer,
  said,
  sameTickResults,
  scriptSpeech,
  sendToTechLead,
  sessionEvents,
  setMainWindowFocused,
  startHostedSession,
  toolCall,
  waitForPending,
  watchApproveGuard,
  writeScript,
  type HostedSession,
  type ScriptStep,
} from '../../helpers/hosted-script.ts';
import { evidence } from '../../helpers/uso-hosted.ts';

const DESCRIPTION = 'Uma landing page para a loja, com catálogo e formulário de contato';

interface Opened {
  readonly desktop: AppHandle;
  readonly page: Page;
  readonly dialogs: DialogStub;
  readonly loja: string;
}

async function openForm(desktop: AppHandle): Promise<Opened> {
  const { page, sandbox } = desktop;
  await waitForRuntime(page);
  const loja = path.join(sandbox.projectsDir, 'loja');
  mkdirSync(loja, { recursive: true });
  const dialogs = await stubDialogs(desktop.app, { openDirectory: loja, messageBox: 'cancel' });
  await page.keyboard.press('Control+n');
  await expect(page.getByRole('heading', { level: 1, name: 'Novo projeto' })).toBeVisible();
  return { desktop, page, dialogs, loja };
}

test.describe('F4: novo projeto hospedado', () => {
  test('F4 - formulário: estado inicial, pastas recusadas, descrição e acesso por chave', async ({
    desktop,
  }) => {
    const { page, dialogs, loja } = await openForm(desktop);
    const { sandbox } = desktop;
    const start = page.getByRole('button', { name: 'Começar com o TechLead' });

    // Passo 1: estado inicial.
    await expect(page.getByText('Nenhuma pasta escolhida')).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Login do Claude Code' })).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Padrão (recomendado)' })).toBeChecked();
    await expect(start).toBeDisabled();
    await expect(
      page.getByText('Escolha a pasta e descreva o projeto para começar.'),
    ).toBeVisible();
    await expect(page.getByRole('group', { name: /Configurações do projeto/ })).toHaveCount(0);

    // Passo 2: pastas que o app recusa (raiz do disco, perfil do usuário, Windows e UNC). O stub devolve o caminho; a
    // política é do main. O `detail` técnico nunca aparece.
    for (const refused of [
      'C:\\',
      sandbox.home,
      'C:\\Windows',
      '\\\\servidor\\compartilhamento\\pasta',
    ]) {
      await dialogs.setOpenDirectory(refused);
      await page.getByRole('button', { name: /Escolher pasta|Trocar pasta/ }).click();
      await expect(page.getByText(/Esta pasta não pode ser usada/)).toBeVisible();
      await expect(start).toBeDisabled();
    }

    // Passo 3: uma pasta limpa.
    await dialogs.setOpenDirectory(loja);
    await page.getByRole('button', { name: /Escolher pasta|Trocar pasta/ }).click();
    await expect(page.getByText(loja, { exact: true })).toBeVisible();
    await expect(page.getByText(/Esta pasta não pode ser usada/)).toHaveCount(0);
    await expect(page.getByRole('group', { name: /Configurações do projeto/ })).toHaveCount(0);
    const folderDialogs = (await dialogs.calls()).filter((call) => call.api === 'showOpenDialog');
    expect(folderDialogs.length).toBe(5);
    expect(
      folderDialogs.every((call) => call.hasParent && call.properties.includes('openDirectory')),
    ).toBe(true);

    // Passo 4: descrição vazia, longa demais e válida.
    const description = page.getByRole('textbox', { name: 'O que o TechLead vai construir' });
    await description.focus();
    await description.blur();
    await expect(page.getByText('Descreva o projeto para começar.', { exact: true })).toBeVisible();
    await description.fill('a'.repeat(8001));
    await expect(
      page.getByText('Passou de 8.000 caracteres. Encurte para começar.').first(),
    ).toBeVisible();
    await expect(start).toBeDisabled();
    await description.fill(DESCRIPTION);
    await expect(start).toBeEnabled();

    // Acesso por chave sem chave configurada: bloqueia, e "Configurar chave" abre uma folha SEM perder o formulário.
    await page.getByRole('radio', { name: 'Chave da API' }).check();
    await expect(page.getByText('Chave não configurada')).toBeVisible();
    await expect(start).toBeDisabled();
    await page.getByRole('button', { name: 'Configurar chave' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(description).toHaveValue(DESCRIPTION);
    await page.getByRole('radio', { name: 'Login do Claude Code' }).check();
    await expect(start).toBeEnabled();
  });

  test('F4 - modos de permissão: aviso do efeito, marca do Windows e nenhum rótulo bypassPermissions', async ({
    desktop,
  }) => {
    const { page } = await openForm(desktop);
    for (const mode of ['Aceitar edições', 'Automático']) {
      await page.getByRole('radio', { name: new RegExp(`^${mode}`) }).check();
      await expect(page.getByText('confirmação no Windows').first()).toBeVisible();
    }
    await page.getByRole('radio', { name: 'Padrão (recomendado)' }).check();
    const body = await page.locator('body').innerText();
    expect(body).not.toMatch(/bypass/i);
    expect(body).not.toMatch(/dangerously/i);
  });

  test('F4 - pasta com configurações do projeto mostra a escolha de carregá-las (padrão: não carregar)', async ({
    desktop,
  }) => {
    const { page, dialogs } = await openForm(desktop);
    const withSettings = path.join(desktop.sandbox.projectsDir, 'com-settings-e-mcp');
    mkdirSync(path.join(withSettings, '.claude'), { recursive: true });
    writeFileSync(path.join(withSettings, '.claude', 'settings.json'), '{"model":"opus"}');
    writeFileSync(path.join(withSettings, '.mcp.json'), '{"mcpServers":{}}');
    await dialogs.setOpenDirectory(withSettings);
    await page.getByRole('button', { name: /Escolher pasta/ }).click();
    await expect(page.getByRole('group', { name: /Configurações do projeto/ })).toBeVisible();
    await expect(page.getByRole('radio', { name: /Não carregar/ })).toBeChecked();
  });

  test('F4 - começar no modo Padrão cria a sessão hospedada sem diálogo e abre o console; sem login a faixa AUTH_REQUIRED em PT-BR encerra a sessão', async ({
    desktop,
  }) => {
    test.setTimeout(120_000);
    const { page, dialogs, loja } = await openForm(desktop);
    await page.getByRole('button', { name: /Escolher pasta/ }).click();
    await expect(page.getByText(loja, { exact: true })).toBeVisible();
    await page.getByRole('textbox', { name: 'O que o TechLead vai construir' }).fill(DESCRIPTION);
    await page.getByRole('button', { name: 'Começar com o TechLead' }).click();

    // Passo 6: nenhum diálogo nativo no modo Padrão sem configurações do projeto; a rota é a do console.
    // Subir o host (utilityProcess + SDK) leva alguns segundos; com a máquina ocupada passou de 10 s uma vez.
    await expect(page).toHaveURL(/\/sessao\/\?id=.+&aba=console$/, { timeout: 45_000 });
    expect((await dialogs.calls()).filter((call) => call.api === 'showMessageBox')).toHaveLength(0);
    await expect(page.getByRole('tab', { name: 'Console' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText('Modo: Padrão')).toBeVisible();
    await expect(page.getByText('Settings do projeto: não carregados')).toBeVisible();
    await expect(page.getByText(/Acesso: login do Claude Code/)).toBeVisible();

    // O SDK sobe com `CLAUDE_CONFIG_DIR` vazio: sem credencial, ele não chega a falar com nenhum serviço.
    // USO-08 (f112703): o CLI responde "Not logged in · Please run /login" (`error: authentication_failed`); o host encerra
    // a sessão com AUTH_REQUIRED e o console mostra a faixa em PT-BR, nunca a bolha em inglês como fala do TechLead.
    await expectAuthRequired(page);
  });

  test('F4 - USO-08/USO-10 com o CLI real sem login: começar em "Aceitar edições" (C2 pelo stub) mostra o modo e a mesma faixa AUTH_REQUIRED; o host registra o modo no log', async ({
    desktop,
  }, testInfo) => {
    test.setTimeout(120_000);
    const { page, dialogs, loja } = await openForm(desktop);
    await dialogs.setMessageBox('confirm');
    await page.getByRole('button', { name: /Escolher pasta/ }).click();
    await expect(page.getByText(loja, { exact: true })).toBeVisible();
    await page.getByRole('textbox', { name: 'O que o TechLead vai construir' }).fill(DESCRIPTION);
    await page.getByRole('radio', { name: /^Aceitar edições/ }).check();
    await page.getByRole('button', { name: 'Começar com o TechLead' }).click();
    await expect(page).toHaveURL(/\/sessao\/\?id=.+&aba=console$/, { timeout: 45_000 });
    const c2 = (await dialogs.calls()).filter((call) => call.api === 'showMessageBox');
    expect(c2.map((call) => call.message)).toEqual(['Começar o projeto no modo Aceitar edições?']);
    await expect(page.getByText(/^Modo: Aceitar edições/)).toBeVisible();
    await expectAuthRequired(page);
    // Os códigos do host sobre o modo (USO-10). R29-QA: `permission_mode_applied` e `cli_permission_mode_forced` são `info`,
    // e o logger que o main dá ao host (`hostLogger`, main/ipc/runtime.ts) descarta `info` por desenho; só `warn`/`error`
    // chegam ao log do main. Fica a anotação e a prova de que nenhuma aplicação do modo falhou. A ordem "modo antes do 1º
    // prompt" está provada na unidade (session-host/worker/host.uso.test.ts, describe USO-10).
    const modeLines = desktop.mainLog.lines.filter((line) =>
      /permission_mode_|cli_permission_mode_forced/.test(line),
    );
    testInfo.annotations.push({
      type: 'log do modo (CLI real)',
      description: modeLines.join(' | '),
    });
    expect(
      modeLines.filter((line) =>
        /permission_mode_not_applied|set_permission_mode_failed/.test(line),
      ),
    ).toEqual([]);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Passos 8 a 17 com o SDK de roteiro.

  test.describe('com o SDK de roteiro (passos 8 a 17)', () => {
    test.beforeEach(() => {
      test.setTimeout(150_000);
    });

    test('F4 - passos 8-9: pergunta do TechLead (AskUserQuestion) aparece no console e a resposta chega ao roteiro', async ({
      launch,
    }, testInfo) => {
      const QUESTION = 'Quem é o público principal da loja?';
      const DEADLINE = 'Para quando é a primeira versão?';
      const AFTER_ALLOW = 'Anotado. Vou montar o plano para esse público.';
      const AFTER_DENY = 'Sem resposta; sigo com clientes finais.';
      const s = await hosted(launch, [
        {
          type: 'question',
          toolUseId: 'f4_pergunta',
          questions: [
            {
              question: QUESTION,
              header: 'Público',
              options: [
                { label: 'Clientes finais', description: 'Quem compra na loja para uso próprio.' },
                { label: 'Lojistas', description: 'Revendedores que compram em quantidade.' },
              ],
            },
            {
              question: DEADLINE,
              header: 'Prazo',
              options: [
                { label: 'Uma semana', description: 'Só a página inicial e o contato.' },
                { label: 'Um mês', description: 'Com o catálogo completo.' },
              ],
            },
          ],
          afterAllow: AFTER_ALLOW,
          afterDeny: AFTER_DENY,
        },
      ]);
      const { page, sessionId } = s;

      // Passo 8: o cartão, as pendências, o título da janela e o contador da barra.
      const question = card(page, 'Pergunta do TechLead');
      await expect(question).toBeVisible({ timeout: 60_000 });
      await expect(question.getByRole('heading', { level: 3 })).toHaveText('Pergunta do TechLead');
      await expect(question.getByText('Público', { exact: true })).toBeVisible();
      await expect(question.getByText(QUESTION, { exact: true })).toBeVisible();
      const clientes = question.getByRole('radio', { name: /^Clientes finais/ });
      await expect(clientes).toHaveAccessibleName(/Quem compra na loja para uso próprio\./);
      await expect(question.getByRole('radio', { name: /^Lojistas/ })).toHaveAccessibleName(
        /Revendedores que compram em quantidade\./,
      );
      const others = question.getByRole('radio', { name: 'Outro', exact: true });
      await expect(others).toHaveCount(2);
      await expect(question.getByRole('textbox', { name: 'Comentário (opcional)' })).toHaveCount(2);
      await expect(question).toContainText(/expira em (29|30) min/);
      const submit = question.getByRole('button', { name: 'Enviar respostas' });
      await expect(submit).toHaveAttribute('aria-disabled', 'true');
      await expect(submit).toHaveAccessibleDescription('Responda todas as perguntas para enviar.');

      const pending = pendingColumn(page);
      await expect(pending.getByRole('heading', { name: 'Pendências (1)' })).toBeVisible();
      await expect(
        pending.getByRole('button', {
          name: /^Pergunta do TechLead · \d\d:\d\d expira em (29|30) min$/,
        }),
      ).toBeVisible();
      // O aviso interno "precisa de você" sai (o título "(1) …", o contador da barra e o prédio: teste do QA-230 abaixo).
      const notices = page.getByRole('region', { name: 'Notificações do app' });
      await expect(notices).toContainText(/precisa de você: responder uma pergunta\./);
      testInfo.annotations.push({
        type: 'aviso precisa de você',
        description: await notices.innerText(),
      });
      await expectNoScriptResult(page, sessionId, 'f4_pergunta', [AFTER_ALLOW, AFTER_DENY]);

      // Passo 9: uma opção na primeira, "Outro" com texto livre na segunda. Faltando uma resposta, segue bloqueado.
      await clientes.check();
      await expect(submit).toHaveAttribute('aria-disabled', 'true');
      await others.nth(1).check();
      const otherText = question.getByRole('textbox', { name: 'Outro: sua resposta' });
      await expect(otherText).toBeFocused();
      await expect(submit).toHaveAttribute('aria-disabled', 'true');
      await otherText.fill('Em duas semanas');
      // Como o usuário: a trava (approve-guard.ts) só conta com metade do cartão OU da linha de botões na tela. Desde
      // f11088e (USO-02) os avisos entram no layout (ToastDock) e empurram a tela; com a faixa do ambiente (controle fora
      // do ar) a conversa fica mais baixa e "Enviar respostas" nasce abaixo da dobra. Rolar até ele é o caminho real.
      testInfo.annotations.push({
        type: 'altura cartão/conversa',
        description: await page.evaluate(() => {
          const log = document.querySelector('[role="log"]');
          const article = log?.querySelector('article');
          return `${String(article?.getBoundingClientRect().height ?? -1)} / ${String(log?.getBoundingClientRect().height ?? -1)}`;
        }),
      });
      await submit.scrollIntoViewIfNeeded();
      await expect(submit).not.toHaveAttribute('aria-disabled', 'true');
      await submit.click();

      await expect(question).toContainText(/Respondido às \d\d:\d\d:/);
      await expect(question).toContainText('Clientes finais · Em duas semanas');
      await expect(question.getByRole('button', { name: 'Enviar respostas' })).toHaveCount(0);
      await expect(pending.getByText('Nada esperando você.', { exact: true })).toBeVisible();
      await expect(pending.getByRole('heading', { name: 'Pendências (0)' })).toBeVisible();

      // O roteiro recebeu as duas respostas (o texto do "Outro" é a resposta) e falou o `afterAllow`.
      await expectScriptResult(page, sessionId, 'f4_pergunta', {
        error: false,
        content: `O usuário respondeu: "${QUESTION}"="Clientes finais"; "${DEADLINE}"="Em duas semanas"`,
      });
      await expect.poll(() => scriptSpeech(page, sessionId)).toContain(AFTER_ALLOW);
      expect(await scriptSpeech(page, sessionId)).not.toContain(AFTER_DENY);
      await expect(said(page, 'Fim do roteiro.')).toBeVisible();
      await expect(page).toHaveTitle('loja · Abajur');
    });

    // QA-230 (corrigido em 9080e9d: needs_attention acende na sessão hospedada): era fixme; passou 2x sozinho (QA-REV-USO.2).
    test('F4 - passo 8: com pedido pendente, título "(1) loja · Abajur", contador "1 sessão precisa de você" e prédio "Precisa de você · 1 pergunta"', async ({
      launch,
    }) => {
      const s = await hosted(launch, [
        {
          type: 'question',
          toolUseId: 'f4_pergunta_titulo',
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
      await expect(card(s.page, 'Pergunta do TechLead')).toBeVisible({ timeout: 60_000 });
      await expect(s.page).toHaveTitle('(1) loja · Abajur');
      await expect(s.page.getByRole('button', { name: '1 sessão precisa de você' })).toBeVisible();
      await s.page.keyboard.press('Control+1');
      await expect(sessionCardLink(s.page, 'loja')).toContainText('Precisa de você · 1 pergunta');
    });

    // QA-232 / USO-02 (f11088e: o app troca "(sem projeto)" pelo nome da pasta): era fixme; passou 2x sozinho (QA-REV-USO.2).
    // A notificação do Windows continua saindo do main com "(sem projeto)": specs/uso/uso-avisos.spec.ts (5b).
    test('F4 - passo 8: o aviso "precisa de você" de uma sessão hospedada nomeia o projeto (loja), não "(sem projeto)"', async ({
      launch,
    }) => {
      const s = await hosted(launch, [
        {
          type: 'question',
          toolUseId: 'f4_pergunta_aviso',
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
      const notices = s.page.getByRole('region', { name: 'Notificações do app' });
      await expect(notices).toContainText(/precisa de você: responder uma pergunta\./);
      await expect(notices).toContainText('loja');
      await expect(notices).not.toContainText('(sem projeto)');
    });

    test('F4 - passo 10: plano (ExitPlanMode) em Markdown não confiável; "Pedir mudanças" repropõe e "Aprovar o plano" fecha', async ({
      launch,
    }) => {
      const AFTER_ALLOW = 'Plano aprovado. Começo pela estrutura da página.';
      const AFTER_DENY = 'Entendido. Ajustei o plano e mando de novo.';
      const CHANGES = 'Inclua uma seção de depoimentos de clientes.';
      const s = await hosted(launch, [
        {
          type: 'plan',
          toolUseId: 'f4_plano',
          plan: [
            '## Plano da landing page',
            '',
            '1. Estrutura da página: cabeçalho, catálogo e contato.',
            '2. Formulário de contato com **validação**.',
            '',
            '[Referência](https://example.com/guia)',
          ].join('\n'),
          ifDenied: 'repeat',
          afterAllow: AFTER_ALLOW,
          afterDeny: AFTER_DENY,
        },
      ]);
      const { page, sessionId } = s;

      const plans = card(page, 'O TechLead propôs um plano');
      const first = plans.first();
      await expect(first).toBeVisible({ timeout: 60_000 });
      // O Markdown é renderizado, mas dentro da moldura de conteúdo de fora do app (UntrustedContent).
      const frame = first.getByRole('figure', { name: /conteúdo de fora do app/ });
      await expect(frame).toBeVisible();
      const region = frame.getByRole('region', { name: 'O TechLead propôs um plano' });
      await expect(region.getByRole('heading', { name: 'Plano da landing page' })).toBeVisible();
      await expect(region.getByRole('listitem')).toHaveCount(2);
      await expect(region.locator('strong')).toHaveText('validação');
      const hrefs = await region
        .locator('a[href]')
        .evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href') ?? ''));
      for (const href of hrefs) expect(href).toMatch(/^https:\/\//);
      await expect(first).toContainText(/expira em (29|30) min/);

      // "Pedir mudanças": abre "O que mudar"; vazio não envia.
      await first.getByRole('button', { name: 'Pedir mudanças' }).click();
      const changes = first.getByRole('textbox', { name: 'O que mudar' });
      await expect(changes).toBeVisible();
      const sendChanges = first.getByRole('button', { name: 'Mandar pedido de mudança' });
      await expect(sendChanges).toHaveAttribute('aria-disabled', 'true');
      await expect(first.getByText('Escreva o que mudar para pedir mudanças.')).toBeVisible();
      await changes.fill(CHANGES);
      await expect(sendChanges).not.toHaveAttribute('aria-disabled', 'true');
      await sendChanges.click();
      await expect(first).toContainText(/Mudanças pedidas às \d\d:\d\d/);

      // O roteiro recebeu `deny` com o texto do usuário e repropõe o plano (`_r1`).
      await expectScriptResult(page, sessionId, 'f4_plano', { error: true, content: CHANGES });
      await expect.poll(() => scriptSpeech(page, sessionId)).toContain(AFTER_DENY);
      await waitForPending(page, 'f4_plano_r1');
      await expect(plans).toHaveCount(2);
      const second = plans.nth(1);
      const approve = second.getByRole('button', { name: 'Aprovar o plano' });
      await expect(approve).not.toHaveAttribute('aria-disabled', 'true');
      await approve.click();
      await expect(second).toContainText(/Plano aprovado às \d\d:\d\d/);
      await expectScriptResult(page, sessionId, 'f4_plano_r1', {
        error: false,
        content: 'O usuário aprovou o plano.',
      });
      await expect.poll(() => scriptSpeech(page, sessionId)).toContain(AFTER_ALLOW);
      await expect(said(page, 'Fim do roteiro.')).toBeVisible();
      await expect(pendingColumn(page).getByText('Nada esperando você.')).toBeVisible();
    });

    test('F4 - passo 11: trava de 700 ms (aria-disabled e focável), resposta no mesmo tick dá CARD_TOO_RECENT, janela sem foco bloqueia', async ({
      launch,
    }) => {
      // 4aa9f85/e09c29a (USO-05-CORR): a regra de sessão de Bash só existe para leitor da allowlist, com opções da
      // allowlist e comando exato. O teste precisa do botão de sessão: um `ls -la src` (antes, `pnpm add …`).
      const COMMAND = 'ls -la src';
      const AFTER_ALLOW = 'Listei a pasta src.';
      const AFTER_DENY = 'Sem listar a pasta.';
      const s = await hosted(launch, [
        { type: 'wait_input' },
        bash('f4_trava', COMMAND, {
          description: 'Listar a pasta src',
          afterAllow: AFTER_ALLOW,
          afterDeny: AFTER_DENY,
        }),
      ]);
      const { page, sessionId } = s;

      // Antes do pedido existir: quem responde no mesmo tick (como um XSS faria) e quem anota a trava no renderer.
      await installSameTickResponder(page, ['f4_trava']);
      await watchApproveGuard(page, 'quer rodar um comando');
      await sendToTechLead(page, 'Pode listar a pasta.');

      const bashCard = card(page, 'O Bash quer rodar um comando');
      await expect(bashCard).toBeVisible({ timeout: 60_000 });
      await expect
        .poll(async () => (await sameTickResults(page)).map((r) => `${r.toolUseId}:${r.code}`))
        .toEqual(['f4_trava:CARD_TOO_RECENT']);

      // O que o renderer viu: travado ao entrar, focável (aria-disabled, nunca `disabled`), destravado só depois de 700 ms.
      await expect.poll(async () => (await guardRecord(page))?.unlockedAt ?? null).not.toBeNull();
      const guard = await guardRecord(page);
      expect(guard?.onceAria).toBe('true');
      // Leitor da allowlist (`ls` com `-l -a`): o host oferece a regra (scope `command`), então há "Aprovar para esta sessão".
      expect(guard?.hasSession).toBe(true);
      expect(guard?.sessionAria).toBe('true');
      // "Negar" fica livre na trava (o main, porém, recusa QUALQUER resposta antes de 700 ms: QA-234).
      expect(guard?.denyAria).toBeNull();
      expect(guard?.nativeDisabled).toBe(false);
      expect(guard?.tabIndexes.every((index) => index >= 0)).toBe(true);
      expect(guard?.description).toBe('Confira antes de aprovar…');
      const lockedMs = (guard?.unlockedAt ?? 0) - (guard?.seenAt ?? 0);
      expect(lockedMs, 'tempo travado medido pelo renderer (ms)').toBeGreaterThanOrEqual(690);

      // O cartão: título fixo, origem, comando inteiro, validade.
      await expect(bashCard).toContainText('Pedido de TechLead · TechLead');
      await expect(bashCard.getByText(COMMAND, { exact: true })).toBeVisible();
      await expect(bashCard).toContainText(/expira em (29|30) min/);
      await expect(
        bashCard.getByRole('button', { name: 'Aprovar só desta vez' }),
      ).not.toHaveAttribute('aria-disabled', 'true');
      // A resposta precoce não consumiu o pedido nem chegou ao roteiro.
      await waitForPending(page, 'f4_trava');
      await expectNoScriptResult(page, sessionId, 'f4_trava', [AFTER_ALLOW, AFTER_DENY]);

      // Janela sem foco: o cartão diz por quê e trava de novo; os botões seguem focáveis e Enter/clique não enviam nada.
      await setMainWindowFocused(s.desktop.app, page, false);
      expect(await mainWindowFocused(s.desktop.app)).toBe(false);
      await expect(bashCard.getByText('Volte à janela do Abajur para aprovar.')).toBeVisible();
      const once = bashCard.getByRole('button', { name: 'Aprovar só desta vez' });
      const forSession = bashCard.getByRole('button', { name: 'Aprovar para esta sessão' });
      await expect(once).toHaveAttribute('aria-disabled', 'true');
      await expect(forSession).toHaveAttribute('aria-disabled', 'true');
      await once.focus();
      await expect(once).toBeFocused();
      // Playwright não clica um botão com aria-disabled (e `force` é proibido): o usuário de teclado é o caminho real.
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      await forSession.focus();
      await expect(forSession).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(bashCard).not.toContainText(/Aprovado/);
      await waitForPending(page, 'f4_trava');
      await expectNoScriptResult(page, sessionId, 'f4_trava', [AFTER_ALLOW, AFTER_DENY]);
      expect((await s.dialogs.calls()).filter((c) => c.api === 'showMessageBox')).toHaveLength(0);

      // De volta ao foco: a trava conta de novo e depois habilita; aprovar uma vez chega ao roteiro.
      await setMainWindowFocused(s.desktop.app, page, true);
      await expect(bashCard.getByText('Volte à janela do Abajur para aprovar.')).toHaveCount(0);
      await expect(once).not.toHaveAttribute('aria-disabled', 'true');
      await once.click();
      await expect(bashCard).toContainText(/Aprovado uma vez às \d\d:\d\d/);
      await expectScriptResult(page, sessionId, 'f4_trava', {
        error: false,
        content: 'Aprovado; o roteiro de teste não executa comandos.',
      });
      await expect.poll(() => scriptSpeech(page, sessionId)).toContain(AFTER_ALLOW);
      await expect(said(page, 'Fim do roteiro.')).toBeVisible();
    });

    test('F4 - passo 12: "Aprovar para esta sessão" abre o C1; cancelar volta a pendente; confirmar cria a regra (sem novo cartão) e não toca settings', async ({
      launch,
    }) => {
      // 4aa9f85/e09c29a (USO-05-CORR): só um leitor da allowlist com opções da allowlist ganha a regra (exata). Antes era
      // `npm run build`, que agora tem só 2 botões (provado no fim, junto com `git status`).
      const COMMAND = 'ls -la src';
      const files: string[] = [];
      const s = await hosted(
        launch,
        [
          bash('f4_sessao', COMMAND, { afterAllow: 'Build gerado.', afterDeny: 'Sem build.' }),
          bash('f4_regra', COMMAND, {
            afterAllow: 'Build gerado de novo.',
            afterDeny: 'Sem o segundo build.',
          }),
          bash('f4_sem_regra_npm', 'npm run build'),
          bash('f4_sem_regra_git', 'git status'),
        ],
        {
          beforeLaunch: (sandbox) => {
            // settings.json do sandbox (o do instalador de hooks e o do CLAUDE_CONFIG_DIR), com conteúdo conhecido.
            for (const file of [
              sandbox.settingsPath,
              path.join(sandbox.claudeConfigDir, 'settings.json'),
            ]) {
              mkdirSync(path.dirname(file), { recursive: true });
              writeFileSync(file, '{\n  "permissions": { "allow": [] }\n}\n', 'utf8');
              files.push(file);
            }
          },
        },
      );
      const { page, sessionId, dialogs, cwd } = s;
      // O settings.local.json do projeto nasce depois da escolha da pasta (a pasta continua "sem configurações" no pré-voo).
      const local = path.join(cwd, '.claude', 'settings.local.json');
      mkdirSync(path.dirname(local), { recursive: true });
      writeFileSync(local, '{\n  "permissions": { "allow": ["Bash(ls)"] }\n}\n', 'utf8');
      files.push(local);
      const before = files.map(fileStamp);

      const bashCard = card(page, 'O Bash quer rodar um comando');
      await expect(bashCard).toBeVisible({ timeout: 60_000 });
      // A regra em palavras (scope `command` do host, contrato v1.4), descrevendo o botão de sessão.
      const ruleText = `Aprovar para esta sessão permite rodar o comando ${COMMAND} sem perguntar de novo, até a sessão terminar.`;
      await expect(bashCard.getByText(ruleText, { exact: true })).toBeVisible();
      const forSession = bashCard.getByRole('button', { name: 'Aprovar para esta sessão' });
      const once = bashCard.getByRole('button', { name: 'Aprovar só desta vez' });
      const deny = bashCard.getByRole('button', { name: 'Negar' });
      await expect(forSession).not.toHaveAttribute('aria-disabled', 'true');
      await expect(forSession).toHaveAccessibleDescription(ruleText);

      // Com o diálogo aberto: "Confirmando no Windows…" e os três botões travados.
      await dialogs.setMessageBox('hold');
      await forSession.click();
      await dialogs.waitForCalls(1);
      await expect(bashCard.getByRole('status')).toHaveText('Confirmando no Windows…');
      for (const button of [deny, forSession, once]) {
        await expect(button).toHaveAttribute('aria-disabled', 'true');
      }
      const [c1] = (await dialogs.calls()).filter((call) => call.api === 'showMessageBox');
      expect(c1).toMatchObject({
        type: 'question',
        title: 'Abajur',
        message: 'Aprovar Bash para o resto da sessão?',
        buttons: ['Aprovar para a sessão', 'Cancelar'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        hasParent: true,
      });
      expect(c1?.detail).toContain(`Regra: Bash(${COMMAND})`);
      expect(c1?.detail).toContain('A regra não fica salva no projeto nem nas suas configurações.');

      // Cancelar: o cartão volta a pendente, o foco volta ao botão, nada chega ao roteiro.
      await dialogs.release('cancel');
      await expect(bashCard.getByText('Confirmando no Windows…')).toHaveCount(0);
      await expect(forSession).not.toHaveAttribute('aria-disabled', 'true');
      await expect(forSession).toBeFocused();
      await waitForPending(page, 'f4_sessao');
      await expectNoScriptResult(page, sessionId, 'f4_sessao', ['Build gerado.', 'Sem build.']);

      // Confirmar.
      await dialogs.setMessageBox('confirm');
      await forSession.click();
      await expect(bashCard).toContainText(
        new RegExp(
          `Aprovado para a sessão às \\d\\d:\\d\\d · rodar o comando ${escapeRe(COMMAND)}`,
        ),
      );
      await expectScriptResult(page, sessionId, 'f4_sessao', {
        error: false,
        content: 'Aprovado; o roteiro de teste não executa comandos.',
      });

      // Regra C1: o mesmo comando de novo não gera cartão nem diálogo; o roteiro segue sozinho.
      await expectScriptResult(page, sessionId, 'f4_regra', {
        error: false,
        content: 'Permitido pela regra da sessão (roteiro).',
      });
      const speech = await scriptSpeech(page, sessionId);
      expect(speech).toEqual(expect.arrayContaining(['Build gerado.', 'Build gerado de novo.']));

      // Fora da allowlist (quem roda código do projeto e qualquer `git`): só "Aprovar só desta vez" e "Negar".
      for (const [index, id, command] of [
        [1, 'f4_sem_regra_npm', 'npm run build'],
        [2, 'f4_sem_regra_git', 'git status'],
      ] as const) {
        const other = card(page, 'O Bash quer rodar um comando').nth(index);
        await expect(other).toBeVisible({ timeout: 30_000 });
        await expect(other.getByText(command, { exact: true })).toBeVisible();
        const otherOnce = other.getByRole('button', { name: 'Aprovar só desta vez' });
        await otherOnce.scrollIntoViewIfNeeded();
        await expect(otherOnce).not.toHaveAttribute('aria-disabled', 'true');
        await expect(other.getByRole('button', { name: 'Aprovar para esta sessão' })).toHaveCount(
          0,
        );
        await expect(other.getByRole('button', { name: 'Negar', exact: true })).toBeVisible();
        await otherOnce.click();
        await expectScriptResult(page, sessionId, id, {
          error: false,
          content: 'Aprovado; o roteiro de teste não executa comandos.',
        });
      }
      await expect(said(page, 'Fim do roteiro.')).toBeVisible({ timeout: 30_000 });
      await expect(card(page, 'O Bash quer rodar um comando')).toHaveCount(3);
      const events = await sessionEvents(page, sessionId);
      expect(
        events.filter((e) => e.kind === 'permission_request').map((e) => e.tool_use_id),
      ).toEqual(['f4_sessao', 'f4_sem_regra_npm', 'f4_sem_regra_git']);
      expect(
        events
          .filter((e) => e.kind === 'user_action' && e.tool_use_id === 'f4_sessao')
          .map((e) => e.action),
      ).toEqual(['approve_session']);
      expect((await dialogs.calls()).filter((c) => c.api === 'showMessageBox')).toHaveLength(2);
      expect(await pendingInteractions(page)).toEqual([]);

      // Nenhum settings foi escrito (SR-093): mesmos bytes.
      expect(files.map(fileStamp)).toEqual(before);
    });

    test('F4 - passo 12b (hosted-perms): leituras das pastas do time sem cartão; Read e Glob fora do projeto oferecem a sessão "(só leitura)"; Write na pasta oferece a regra da pasta e Write fora dela tem só 2 botões', async ({
      launch,
    }) => {
      // Regressão dos 2 bugs do app instalado (60cf31d): o /techlead lia ~/.claude/time-dev e ~/.claude/skills com um
      // cartão por arquivo, e "Aprovar para a sessão" de um Read dava "Conflito com o estado atual". Os caminhos só
      // existem com o sandbox, então o roteiro é regravado no beforeLaunch (mesmo arquivo, mesmo sessionId).
      const sessionId = randomUUID();
      const paths = {
        teamFile: '',
        skillsDir: '',
        outsideFile: '',
        outsideDir: '',
        projectFile: '',
      };
      const { desktop } = await launchHosted(launch, {
        script: hostedScript([], { sessionId }),
        interactionTimeoutMs: 1_800_000,
        beforeLaunch: (sandbox) => {
          // As pastas do time ficam na configuração do Claude Code da sessão (CLAUDE_CONFIG_DIR do sandbox).
          paths.teamFile = path.join(sandbox.claudeConfigDir, 'time-dev', 'PROTOCOLO.md');
          paths.skillsDir = path.join(sandbox.claudeConfigDir, 'skills');
          paths.outsideDir = path.join(sandbox.root, 'outro');
          paths.outsideFile = path.join(paths.outsideDir, 'README.md');
          paths.projectFile = path.join(sandbox.projectsDir, 'loja', 'index.html');
          for (const file of [
            paths.teamFile,
            path.join(paths.skillsDir, 'techlead', 'SKILL.md'),
            paths.outsideFile,
          ]) {
            mkdirSync(path.dirname(file), { recursive: true });
            writeFileSync(file, '# arquivo de teste\n', 'utf8');
          }
          writeScript(
            sandbox,
            hostedScript(
              [
                toolCall(
                  'f4_time_dev',
                  'Read',
                  { file_path: paths.teamFile },
                  { afterAllow: 'Li o protocolo do time.' },
                ),
                toolCall(
                  'f4_skills',
                  'Glob',
                  { pattern: '**/*.md', path: paths.skillsDir },
                  { afterAllow: 'Achei as skills.' },
                ),
                toolCall(
                  'f4_ler_fora',
                  'Read',
                  { file_path: paths.outsideFile },
                  { afterAllow: 'Li o README de fora.', afterDeny: 'Sem o README de fora.' },
                ),
                toolCall(
                  'f4_ler_fora_2',
                  'Read',
                  { file_path: paths.outsideFile },
                  { afterAllow: 'Li o README de novo.', afterDeny: 'Sem a segunda leitura.' },
                ),
                toolCall(
                  'f4_glob_fora',
                  'Glob',
                  { pattern: '*.md', path: paths.outsideDir },
                  { afterAllow: 'Listei a pasta de fora.', afterDeny: 'Sem listar a pasta.' },
                ),
                toolCall(
                  'f4_write',
                  'Write',
                  { file_path: paths.projectFile, content: '<h1>Loja</h1>' },
                  { afterAllow: 'Página criada.', afterDeny: 'Sem a página.' },
                ),
                toolCall(
                  'f4_write_fora',
                  'Write',
                  {
                    file_path: path.join(paths.outsideDir, 'pagina.html'),
                    content: '<h1>Fora</h1>',
                  },
                  { afterAllow: 'Página de fora criada.', afterDeny: 'Sem a página de fora.' },
                ),
              ],
              { sessionId },
            ),
          );
        },
      });
      const s = await startHostedSession(desktop);
      const { page, dialogs } = s;
      const sessionWords = (rule: RegExp): RegExp =>
        new RegExp(
          `^Aprovar para esta sessão permite ${rule.source} sem perguntar de novo, até a sessão terminar\\.$`,
        );

      // 1-2. As pastas do time (Read de arquivo e Glob de pasta) passam pelas regras de leitura de allowedTools: sem cartão.
      const readCards = card(page, 'O Read quer rodar');
      await expect(readCards).toHaveCount(1, { timeout: 60_000 });
      await expectScriptResult(page, sessionId, 'f4_time_dev', {
        error: false,
        content: 'Permitido pela regra da sessão (roteiro).',
      });
      await expectScriptResult(page, sessionId, 'f4_skills', {
        error: false,
        content: 'Permitido pela regra da sessão (roteiro).',
      });

      // 3. Read de arquivo fora do projeto: três respostas e a regra em palavras, "(só leitura)".
      const readCard = readCards.first();
      await expect(readCard).toContainText('README.md');
      const once = readCard.getByRole('button', { name: 'Aprovar só desta vez' });
      const forSession = readCard.getByRole('button', { name: 'Aprovar para esta sessão' });
      await expect(readCard.getByRole('button', { name: 'Negar', exact: true })).toBeVisible();
      await expect(forSession).toBeVisible();
      await expect(once).toBeVisible();
      const readRule = readCard.getByText(/^Aprovar para esta sessão permite /);
      await expect(readRule).toHaveText(sessionWords(/ler o arquivo .+README\.md \(só leitura\)/));
      // Como o usuário: a trava só conta o que está na tela (50 % do cartão ou da linha dos botões), e um cartão novo
      // pode nascer abaixo da dobra da conversa. Sem rolar, o destravamento dependeria da altura da janela.
      await forSession.scrollIntoViewIfNeeded();
      await expect(forSession).not.toHaveAttribute('aria-disabled', 'true');
      await expect(forSession).toHaveAccessibleDescription(
        sessionWords(/ler o arquivo .+README\.md \(só leitura\)/),
      );

      // "Aprovar para esta sessão" confirma no diálogo nativo (C1, do main) e cria a regra de leitura do arquivo.
      await dialogs.setMessageBox('confirm');
      await forSession.click();
      await expect(readCard).toContainText(
        /Aprovado para a sessão às \d\d:\d\d · ler o arquivo .+README\.md \(só leitura\)/,
      );
      const c1 = (await dialogs.calls()).filter((call) => call.api === 'showMessageBox');
      expect(c1.map((call) => call.message)).toEqual(['Aprovar Read para o resto da sessão?']);
      expect(c1[0]?.detail).toContain('Regra: Read(');
      await expectScriptResult(page, sessionId, 'f4_ler_fora', {
        error: false,
        content: 'Aprovado; o roteiro de teste não executa comandos.',
      });

      // 4. A mesma leitura de novo: coberta pela regra da sessão, sem cartão.
      await expectScriptResult(page, sessionId, 'f4_ler_fora_2', {
        error: false,
        content: 'Permitido pela regra da sessão (roteiro).',
      });
      await expect(readCards).toHaveCount(1);

      // 5. Glob de pasta fora do projeto: a regra é a pasta e as subpastas, só leitura; aprovar só desta vez.
      const globCard = card(page, 'O Glob quer rodar');
      await expect(globCard).toHaveCount(1, { timeout: 30_000 });
      await expect(globCard.getByText(/^Aprovar para esta sessão permite /)).toHaveText(
        sessionWords(/ler arquivos em .+outro e nas subpastas \(só leitura\)/),
      );
      const globOnce = globCard.getByRole('button', { name: 'Aprovar só desta vez' });
      await globOnce.scrollIntoViewIfNeeded();
      await expect(globOnce).not.toHaveAttribute('aria-disabled', 'true');
      await globOnce.click();
      await expect(globCard).toContainText(/Aprovado uma vez às \d\d:\d\d/);
      await expectScriptResult(page, sessionId, 'f4_glob_fora', {
        error: false,
        content: 'Aprovado; o roteiro de teste não executa comandos.',
      });

      // 6. Write DENTRO da pasta da sessão: desde f112703 (USO-05) o host oferece a regra da pasta (`Edit(<pasta>/**)`,
      // scope `edit_folder`), então há 3 respostas e a regra em palavras; aprovar só desta vez.
      const writeCards = card(page, 'O Write quer criar ou substituir um arquivo');
      const writeCard = writeCards.nth(0);
      await expect(writeCards).toHaveCount(1, { timeout: 30_000 });
      const writeOnce = writeCard.getByRole('button', { name: 'Aprovar só desta vez' });
      await writeOnce.scrollIntoViewIfNeeded();
      await expect(writeOnce).not.toHaveAttribute('aria-disabled', 'true');
      await expect(
        writeCard.getByRole('button', { name: 'Aprovar para esta sessão' }),
      ).toBeVisible();
      await expect(writeCard.getByRole('button', { name: 'Negar', exact: true })).toBeVisible();
      await expect(writeCard.getByText(/^Aprovar para esta sessão permite /)).toHaveText(
        /^Aprovar para esta sessão permite .+loja.+ sem perguntar de novo, até a sessão terminar\.$/,
      );
      await writeOnce.click();
      await expect(writeCard).toContainText(/Aprovado uma vez às \d\d:\d\d/);
      await expectScriptResult(page, sessionId, 'f4_write', {
        error: false,
        content: 'Aprovado; o roteiro de teste não executa comandos.',
      });

      // 7. Write FORA da pasta da sessão: sem regra, só "Aprovar só desta vez" e "Negar", sem frase de regra nem conflito.
      const outsideWrite = writeCards.nth(1);
      await expect(writeCards).toHaveCount(2, { timeout: 30_000 });
      const outsideOnce = outsideWrite.getByRole('button', { name: 'Aprovar só desta vez' });
      await outsideOnce.scrollIntoViewIfNeeded();
      await expect(outsideOnce).not.toHaveAttribute('aria-disabled', 'true');
      await expect(
        outsideWrite.getByRole('button', { name: 'Aprovar para esta sessão' }),
      ).toHaveCount(0);
      await expect(outsideWrite.getByRole('button', { name: 'Negar', exact: true })).toBeVisible();
      await expect(outsideWrite.getByText(/permite .* sem perguntar de novo/)).toHaveCount(0);
      await outsideOnce.click();
      await expect(outsideWrite).toContainText(/Aprovado uma vez às \d\d:\d\d/);
      await expectScriptResult(page, sessionId, 'f4_write_fora', {
        error: false,
        content: 'Aprovado; o roteiro de teste não executa comandos.',
      });
      await expect(said(page, 'Fim do roteiro.')).toBeVisible({ timeout: 30_000 });

      // Só 4 pedidos chegaram ao usuário; o diálogo nativo abriu uma vez (o Read de sessão) e nada fala em conflito.
      const events = await sessionEvents(page, sessionId);
      expect(
        events.filter((e) => e.kind === 'permission_request').map((e) => e.tool_use_id),
      ).toEqual(['f4_ler_fora', 'f4_glob_fora', 'f4_write', 'f4_write_fora']);
      expect((await dialogs.calls()).filter((c) => c.api === 'showMessageBox')).toHaveLength(1);
      await expect(page.getByText('Conflito com o estado atual')).toHaveCount(0);
      expect(await pendingInteractions(page)).toEqual([]);
    });

    test('F4 - passo 13: "Aprovar só desta vez" e "Negar" com motivo chegam ao roteiro; nenhum atalho de teclado aprova', async ({
      launch,
    }) => {
      const REASON = 'Não apague a pasta dist; ela tem os arquivos publicados.';
      const s = await hosted(launch, [
        bash('f4_uma_vez', 'npm --version', {
          afterAllow: 'O npm está instalado.',
          afterDeny: 'Sigo sem conferir o npm.',
        }),
        bash('f4_negar', 'rm -rf dist', {
          afterAllow: 'Pasta dist apagada.',
          afterDeny: 'Certo, não apago a pasta dist.',
        }),
      ]);
      const { page, sessionId } = s;

      // Por ordem: um cartão respondido recolhe o corpo (o comando some), então filtrar pelo texto não serve depois.
      const first = card(page, 'O Bash quer rodar um comando').nth(0);
      await expect(first).toBeVisible({ timeout: 60_000 });
      await expect(first).toContainText('npm --version');
      const once = first.getByRole('button', { name: 'Aprovar só desta vez' });
      await expect(once).not.toHaveAttribute('aria-disabled', 'true');

      // Com o cartão focado (o título, foco inicial do cartão) e destravado, nenhuma tecla comum aprova nem nega.
      const title = first.getByRole('heading', { level: 3, name: 'O Bash quer rodar um comando' });
      for (const key of [
        'Enter',
        ' ',
        'y',
        'Y',
        's',
        'Control+Enter',
        'Alt+a',
        'Alt+A',
        'Control+y',
      ]) {
        await title.focus();
        await expect(title).toBeFocused();
        await page.keyboard.press(key === ' ' ? 'Space' : key);
      }
      await expect(first).not.toContainText(/Aprovado|Negado/);
      await waitForPending(page, 'f4_uma_vez');
      await expectNoScriptResult(page, sessionId, 'f4_uma_vez', [
        'O npm está instalado.',
        'Sigo sem conferir o npm.',
      ]);

      await once.click();
      await expect(first).toContainText(/Aprovado uma vez às \d\d:\d\d/);
      await expectScriptResult(page, sessionId, 'f4_uma_vez', {
        error: false,
        content: 'Aprovado; o roteiro de teste não executa comandos.',
      });
      await expect.poll(() => scriptSpeech(page, sessionId)).toContain('O npm está instalado.');

      // Negar com "Dizer o motivo ao agente": a mensagem do usuário é o que o roteiro recebe.
      const second = card(page, 'O Bash quer rodar um comando').nth(1);
      await expect(second).toBeVisible();
      await expect(second).toContainText('rm -rf dist');
      // Espera a trava acabar: "Negar" parece livre nos primeiros 700 ms, mas o main recusa com CARD_TOO_RECENT (QA-234).
      await expect(
        second.getByRole('button', { name: 'Aprovar só desta vez' }),
      ).not.toHaveAttribute('aria-disabled', 'true');
      await second.getByRole('button', { name: 'Dizer o motivo ao agente' }).click();
      await second.getByRole('textbox', { name: 'Motivo (opcional)' }).fill(REASON);
      await second.getByRole('button', { name: 'Negar' }).click();
      await expect(second).toContainText(/Negado às \d\d:\d\d/);
      await expectScriptResult(page, sessionId, 'f4_negar', { error: true, content: REASON });
      await expect
        .poll(() => scriptSpeech(page, sessionId))
        .toContain('Certo, não apago a pasta dist.');
      expect(await scriptSpeech(page, sessionId)).not.toContain('Pasta dist apagada.');
      await expect(said(page, 'Fim do roteiro.')).toBeVisible();
    });

    test('F4 - passo 14: canal seguro por window.escritorio (CARD_TOO_RECENT, WINDOW_NOT_FOCUSED, INPUT_HASH_MISMATCH, REQUEST_ALREADY_ANSWERED, RATE_LIMITED)', async ({
      launch,
    }, testInfo) => {
      const AFTER_ALLOW = 'Testes rodados.';
      const AFTER_DENY = 'Sem os testes.';
      const NEXT_ALLOW = 'E2E rodado.';
      const NEXT_DENY = 'Sem o E2E.';
      const s = await hosted(launch, [
        { type: 'wait_input' },
        bash('f4_canal', 'npm test', { afterAllow: AFTER_ALLOW, afterDeny: AFTER_DENY }),
        bash('f4_canal_2', 'npm run e2e', { afterAllow: NEXT_ALLOW, afterDeny: NEXT_DENY }),
      ]);
      const { page, sessionId } = s;
      const untouched = async (): Promise<void> => {
        await waitForPending(page, 'f4_canal');
        await expectNoScriptResult(page, sessionId, 'f4_canal', [AFTER_ALLOW, AFTER_DENY]);
      };

      // CARD_TOO_RECENT: resposta no mesmo tick em que o pedido chega. Uma NEGAÇÃO, de propósito: o main recusa qualquer
      // decisão antes de 700 ms, também a que o cartão deixa livre ("Negar", QA-234).
      await installSameTickResponder(page, ['f4_canal'], 'deny');
      await sendToTechLead(page, 'Pode rodar os testes.');
      const bashCard = card(page, 'O Bash quer rodar um comando').nth(0);
      await expect(bashCard).toBeVisible({ timeout: 60_000 });
      await expect
        .poll(async () => (await sameTickResults(page)).map((r) => r.code))
        .toEqual(['CARD_TOO_RECENT']);
      const request = await waitForPending(page, 'f4_canal');
      await untouched();
      // A partir daqui o cartão tem mais de 700 ms (o próprio cartão destravou).
      await expect(
        bashCard.getByRole('button', { name: 'Aprovar só desta vez' }),
      ).not.toHaveAttribute('aria-disabled', 'true');

      // WINDOW_NOT_FOCUSED: a mesma resposta válida com a janela sem foco.
      await setMainWindowFocused(s.desktop.app, page, false);
      expect(
        errorCode(await answerPermissionIpc(page, permissionAnswer(request, 'allow_once'))),
      ).toBe('WINDOW_NOT_FOCUSED');
      await setMainWindowFocused(s.desktop.app, page, true);
      await untouched();

      // INPUT_HASH_MISMATCH: hash trocado (o pedido continua pendente). O toolUseId trocado está no teste do passo 15: o
      // limite de respostas por sessão (USO-11, f112703: 20 a cada 10 s; antes 5) conta TODA chamada validada, e este
      // teste faz só 5 até o REQUEST_ALREADY_ANSWERED.
      const wrongHash = request.inputSha256.replace(/^./, (c) => (c === '0' ? '1' : '0'));
      expect(
        errorCode(
          await answerPermissionIpc(
            page,
            permissionAnswer(request, 'allow_once', { inputSha256: wrongHash }),
          ),
        ),
      ).toBe('INPUT_HASH_MISMATCH');
      await untouched();
      await expect(bashCard).not.toContainText(/Aprovado|Negado/);

      // REQUEST_ALREADY_ANSWERED: o cartão nega (4ª chamada); repetir o mesmo requestId aprovando (5ª) é recusado.
      await bashCard.getByRole('button', { name: 'Negar' }).click();
      await expect(bashCard).toContainText(/Negado às \d\d:\d\d/);
      expect(
        errorCode(await answerPermissionIpc(page, permissionAnswer(request, 'allow_once'))),
      ).toBe('REQUEST_ALREADY_ANSWERED');
      await expectScriptResult(page, sessionId, 'f4_canal', {
        error: true,
        content: 'O usuário negou esta ação.',
      });
      await expect.poll(() => scriptSpeech(page, sessionId)).toContain(AFTER_DENY);
      const speech = await scriptSpeech(page, sessionId);
      expect(speech.filter((text) => text === AFTER_DENY)).toHaveLength(1);
      expect(speech).not.toContain(AFTER_ALLOW);

      // RATE_LIMITED, no pedido seguinte (já destravado): 21 respostas seguidas, 20 com hash trocado e a 21ª VÁLIDA, em
      // poucos ms. Com 20 por 10 s (USO-11, f112703) a 21ª é recusada qualquer que seja o estado anterior da janela; nada
      // é consumido.
      const nextCard = card(page, 'O Bash quer rodar um comando').nth(1);
      await expect(nextCard).toBeVisible();
      await expect(nextCard).toContainText('npm run e2e');
      await expect(
        nextCard.getByRole('button', { name: 'Aprovar só desta vez' }),
      ).not.toHaveAttribute('aria-disabled', 'true');
      const next = await waitForPending(page, 'f4_canal_2');
      const burst = await page.evaluate(
        async ({ base, bad }) => {
          const api = (
            window as unknown as {
              escritorio: {
                answerPermission: (
                  i: unknown,
                ) => Promise<{ ok: boolean; error?: { code: string } }>;
              };
            }
          ).escritorio;
          const codes: string[] = [];
          for (let i = 0; i < 21; i += 1) {
            const input = i < 20 ? { ...base, inputSha256: bad } : base;
            const r = await api.answerPermission(input);
            codes.push(r.ok ? 'OK' : (r.error?.code ?? '?'));
          }
          return codes;
        },
        {
          base: permissionAnswer(next, 'allow_once'),
          bad: next.inputSha256.replace(/^./, (c) => (c === '0' ? '1' : '0')),
        },
      );
      testInfo.annotations.push({ type: 'rajada', description: burst.join(', ') });
      expect(burst).toHaveLength(21);
      expect(burst.at(-1)).toBe('RATE_LIMITED');
      for (const code of burst.slice(0, 20))
        expect(['INPUT_HASH_MISMATCH', 'RATE_LIMITED']).toContain(code);
      // As 15 primeiras cabem no limite de 20 junto com as 5 de antes (nenhuma é RATE_LIMITED): o limite não é mais 5.
      for (const code of burst.slice(0, 15)) expect(code).toBe('INPUT_HASH_MISMATCH');
      await waitForPending(page, 'f4_canal_2');
      await expectNoScriptResult(page, sessionId, 'f4_canal_2', [NEXT_ALLOW, NEXT_DENY]);
      await expect(nextCard).not.toContainText(/Aprovado|Negado/);
    });

    test.fixme(
      'F4 - passo 14: INPUT_HASH_MISMATCH vindo do próprio cartão recarrega o pedido ("O pedido mudou…") e reinicia a trava',
      {
        annotation: {
          type: 'fixme',
          description:
            'QA-233: sem gancho para mudar o input de um pedido JÁ exibido (o roteiro não reemite o canUseTool com o mesmo requestId e o renderer não aceita outro hash); o código INPUT_HASH_MISMATCH é coberto pelo teste do canal via window.escritorio',
        },
      },
      async () => {
        // Bloqueado por QA-233 (pedido de gancho).
      },
    );

    test('F4 - passo 15: allow_session por window.escritorio só tem efeito pelo C1 nativo; updatedPermissions e suggestions dão VALIDATION_FAILED', async ({
      launch,
    }) => {
      // 4aa9f85/e09c29a (USO-05-CORR): `npm run deploy` não tem mais regra de sessão (o main responde CONFLICT "Este pedido
      // não tem uma regra de sessão." antes do C1). Para provar que o allow_session só vale pelo C1, um leitor da allowlist.
      const COMMAND = 'ls -la dist';
      const s = await hosted(launch, [
        bash('f4_xss_sessao', COMMAND, { afterAllow: 'Deploy feito.', afterDeny: 'Sem deploy.' }),
        bash('f4_xss_sessao_2', COMMAND, {
          afterAllow: 'Deploy feito de novo.',
          afterDeny: 'Sem o segundo deploy.',
        }),
      ]);
      const { page, sessionId, dialogs } = s;
      const bashCard = card(page, 'O Bash quer rodar um comando').nth(0);
      await expect(bashCard).toBeVisible({ timeout: 60_000 });
      await expect(bashCard).toContainText(COMMAND);
      await expect(
        bashCard.getByRole('button', { name: 'Aprovar só desta vez' }),
      ).not.toHaveAttribute('aria-disabled', 'true');
      const request = await waitForPending(page, 'f4_xss_sessao');

      // A resposta presa a outro tool_use (mesmo requestId e hash): INPUT_HASH_MISMATCH, nada consumido.
      expect(
        errorCode(
          await answerPermissionIpc(
            page,
            permissionAnswer(request, 'allow_once', { toolUseId: 'f4_outro_tool_use' }),
          ),
        ),
      ).toBe('INPUT_HASH_MISMATCH');

      // Campos que o renderer nunca pode mandar: rejeitados na validação (antes de qualquer diálogo).
      for (const extra of [
        {
          updatedPermissions: [
            {
              type: 'addRules',
              rules: [{ toolName: 'Bash', ruleContent: COMMAND }],
              behavior: 'allow',
              destination: 'localSettings',
            },
          ],
        },
        { suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow' }] },
      ]) {
        const result = await answerPermissionIpc(
          page,
          permissionAnswer(request, 'allow_session', extra),
        );
        expect(errorCode(result)).toBe('VALIDATION_FAILED');
      }
      expect((await dialogs.calls()).filter((c) => c.api === 'showMessageBox')).toHaveLength(0);

      // allow_session sem ninguém confirmar o diálogo nativo (o stub responde Cancelar): sem efeito.
      const result = await answerPermissionIpc(page, permissionAnswer(request, 'allow_session'));
      expect(result).toEqual({ ok: true, data: { outcome: 'cancelled' } });
      const c1 = (await dialogs.calls()).filter((c) => c.api === 'showMessageBox');
      expect(c1.map((c) => c.message)).toEqual(['Aprovar Bash para o resto da sessão?']);
      expect(c1[0]?.answer).toBe('1');
      await waitForPending(page, 'f4_xss_sessao');
      await expectNoScriptResult(page, sessionId, 'f4_xss_sessao', [
        'Deploy feito.',
        'Sem deploy.',
      ]);
      await expect(bashCard).not.toContainText(/Aprovado|Negado/);

      // Nenhuma regra foi criada: negado o primeiro, o MESMO comando pede de novo (segundo cartão).
      await bashCard.getByRole('button', { name: 'Negar' }).click();
      await expectScriptResult(page, sessionId, 'f4_xss_sessao', {
        error: true,
        content: 'O usuário negou esta ação.',
      });
      await expect(bashCard).toContainText(/Negado às \d\d:\d\d/);
      await waitForPending(page, 'f4_xss_sessao_2');
      await expect(card(page, 'O Bash quer rodar um comando')).toHaveCount(2);
      await expect(card(page, 'O Bash quer rodar um comando').nth(1)).toContainText(COMMAND);
      await expectNoScriptResult(page, sessionId, 'f4_xss_sessao_2', ['Deploy feito de novo.']);
    });

    test('F4 - passo 16: pedido sem resposta expira, o roteiro recebe a negação fixa e a notificação é capturada', async ({
      launch,
    }) => {
      const AFTER_DENY = 'O pedido expirou; sigo sem rodar os testes.';
      const s = await hosted(
        launch,
        [bash('f4_expira', 'npm test', { afterAllow: 'Testes rodados.', afterDeny: AFTER_DENY })],
        { interactionTimeoutMs: 5_000 },
      );
      const { page, sessionId } = s;
      const bashCard = card(page, 'O Bash quer rodar um comando');
      await expect(bashCard).toBeVisible({ timeout: 60_000 });
      const request = await waitForPending(page, 'f4_expira');
      expect(Date.parse(request.expiresAt) - Date.parse(request.createdAt)).toBe(5_000);
      await expect(bashCard).toContainText(/expira em \d s/);

      await expect(
        bashCard.getByText('Expirou sem resposta. O agente recebeu uma negação.'),
      ).toBeVisible({ timeout: 20_000 });
      await expect(bashCard.getByRole('button', { name: 'Aprovar só desta vez' })).toHaveCount(0);
      await expectScriptResult(page, sessionId, 'f4_expira', {
        error: true,
        content: 'Sem resposta do usuário a tempo; a ação foi negada.',
      });
      await expect.poll(() => scriptSpeech(page, sessionId)).toContain(AFTER_DENY);
      await expect(said(page, 'Fim do roteiro.')).toBeVisible();
      await expect(pendingColumn(page).getByText('Nada esperando você.')).toBeVisible();
      // Responder depois de expirar não tem efeito.
      expect(
        errorCode(await answerPermissionIpc(page, permissionAnswer(request, 'allow_once'))),
      ).toBe('REQUEST_EXPIRED');
      // A notificação do app (janela "focada" pelo stub: só o aviso interno, SR-095).
      await expect(
        page
          .getByRole('region', { name: 'Notificações do app' })
          .getByText('Um pedido ficou 30 min sem resposta e foi negado.'),
      ).toBeVisible();
    });

    test.fixme(
      'F4 - passo 16: com 5 min restantes, aviso no cartão e um anúncio',
      {
        annotation: {
          type: 'fixme',
          description:
            'QA-231: o console não tem o aviso de 5 min restantes (acessibilidade.md §"Pedidos com validade"); o prazo é alcançável (ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS=302000 deixa 5 min 2 s), mas não há texto nem anúncio a esperar',
        },
      },
      async () => {
        // Bloqueado por QA-231.
      },
    );

    test('F4 - passo 17: fechar o app com 2 pedidos pendentes encerra as sessões e não deixa processo; ao reabrir, a sessão aparece encerrada', async ({
      launch,
    }) => {
      const steps: ScriptStep[] = [
        bash('f4_pendente', 'npm run lint', {
          afterAllow: 'Lint rodado.',
          afterDeny: 'Sem o lint.',
        }),
      ];
      // Um roteiro só espera uma decisão por vez: os 2 pedidos vêm de 2 sessões hospedadas (sessionId próprio cada).
      const { desktop } = await launchHosted(launch, { script: hostedScript(steps) });
      const first = await startHostedSession(desktop, { project: 'loja' });
      await expect(card(first.page, 'O Bash quer rodar um comando')).toBeVisible({
        timeout: 60_000,
      });
      await startHostedSession(desktop, { project: 'loja-2' });
      await expect(card(first.page, 'O Bash quer rodar um comando')).toBeVisible({
        timeout: 60_000,
      });
      await expect.poll(async () => (await pendingInteractions(desktop.page)).length).toBe(2);
      const sessions = (await pendingInteractions(desktop.page)).map((i) => i.sessionId);
      expect(new Set(sessions).size).toBe(2);

      const pid = desktop.app.process().pid;
      if (pid === undefined) throw new Error('no pid for the app');
      const tree = appProcessTree(pid);
      expect(tree.length, 'main + utility processes').toBeGreaterThan(2);

      await desktop.closeKeepingData();
      await expect
        .poll(() => livingProcesses(tree).map((p) => `${p.name}(${String(p.pid)})`), {
          message: 'nenhum processo da árvore do app sobra',
          timeout: 30_000,
        })
        .toEqual([]);

      // Reabrir no mesmo sandbox.
      const again = await launchHosted(launch, {
        script: hostedScript(steps),
        sandbox: desktop.sandbox,
      });
      const page = again.desktop.page;
      await waitForRuntime(page);
      await setMainWindowFocused(again.desktop.app, page, true);
      expect(await pendingInteractions(page)).toEqual([]);
      for (const project of ['loja', 'loja-2']) {
        await page.keyboard.press('Control+1');
        await sessionCardLink(page, project).click();
        await page.getByRole('tab', { name: 'Console' }).click();
        await expect(conversation(page)).toBeVisible();
        await expect(
          page.getByText(
            'A sessão terminou. Para continuar o projeto, comece um Novo projeto na mesma pasta.',
          ),
        ).toBeVisible();
        await expect(page.getByRole('textbox', { name: 'Mensagem para o TechLead' })).toHaveCount(
          0,
        );
        await expect(pendingColumn(page).getByText('Nada esperando você.')).toBeVisible();
      }
      // Antes de sair, o host negou os 2 pedidos com a mensagem fixa (o `tool_error` do roteiro está na linha do tempo; a
      // fala seguinte, o `afterDeny`, não chega a ser gravada porque o host sai logo depois).
      for (const sessionId of sessions) {
        await expectScriptResult(page, sessionId, 'f4_pendente', {
          error: true,
          content: 'A sessão foi encerrada; a ação foi negada.',
        });
      }
    });

    // QA-235 = USO-13 (f112703: o console remonta os cartões a partir da linha do tempo): era fixme sem corpo; agora
    // escrito e verde 2x sozinho (QA-REV-USO.2). O histórico completo (respondido, aprovado, negado, plano, mensagem) está
    // em specs/uso/uso-historico.spec.ts.
    test('F4 - passo 17: ao reabrir, os pedidos que ficaram pendentes aparecem como "A sessão terminou antes da resposta."', async ({
      launch,
    }) => {
      const steps: ScriptStep[] = [bash('f4_pendente_reabrir', 'npm run lint')];
      const { desktop } = await launchHosted(launch, { script: hostedScript(steps) });
      const first = await startHostedSession(desktop, { project: 'loja' });
      await expect(card(first.page, 'O Bash quer rodar um comando')).toBeVisible({
        timeout: 60_000,
      });
      await desktop.closeKeepingData();
      const again = await launchHosted(launch, {
        script: hostedScript(steps),
        sandbox: desktop.sandbox,
      });
      const page = again.desktop.page;
      await waitForRuntime(page);
      await page.keyboard.press('Control+1');
      await sessionCardLink(page, 'loja').click();
      await page.getByRole('tab', { name: 'Console' }).click();
      const reopened = card(page, 'O Bash quer rodar um comando');
      await expect(reopened).toHaveCount(1, { timeout: 30_000 });
      await expect(reopened).toContainText('A sessão terminou antes da resposta.');
      await expect(reopened.getByRole('button', { name: 'Aprovar só desta vez' })).toHaveCount(0);
      await expect(page.getByText('O TechLead está lendo a descrição do projeto.')).toHaveCount(0);
      await evidence(page, 'USO-13-3');
    });
  });
});

// ------------------------------------------------------------------------------------------------- helpers (F4 B)

interface Hosted extends HostedSession {
  readonly sessionId: string;
}

/** Launches the app with a minimal script (fixed `sessionId`) and opens the console of its hosted session. */
async function hosted(
  launch: LaunchFunction,
  steps: readonly ScriptStep[],
  options: {
    readonly interactionTimeoutMs?: number;
    readonly beforeLaunch?: (sandbox: AppHandle['sandbox']) => void;
  } = {},
): Promise<Hosted> {
  const sessionId = randomUUID();
  const { desktop } = await launchHosted(launch, {
    script: hostedScript(steps, { sessionId }),
    // The real validity (30 min) unless the test needs it short: the cards say "expira em 29 min".
    interactionTimeoutMs: options.interactionTimeoutMs ?? 1_800_000,
    ...(options.beforeLaunch === undefined ? {} : { beforeLaunch: options.beforeLaunch }),
  });
  const session = await startHostedSession(desktop);
  return { ...session, sessionId };
}

/**
 * USO-08 (f112703): the console of a session the CLI could not log in shows the PT-BR notice (texts.control.ts,
 * `console.auth-required.*`), never the CLI's English text as a speech, and the session is over (no composer).
 */
async function expectAuthRequired(page: Page): Promise<void> {
  const notice = page.getByText(/^Você não está conectado ao Claude Code\. Abra um terminal, rode/);
  await expect(notice).toBeVisible({ timeout: 60_000 });
  await expect(notice).toContainText(
    'claude e use /login, ou use uma chave de API em Configurações.',
  );
  await expect(notice.getByRole('link', { name: 'Configurações' })).toHaveAttribute(
    'href',
    /\/configuracoes\/?\?secao=acesso/,
  );
  await expect(
    page.getByText(
      'A sessão terminou. Para continuar o projeto, comece um Novo projeto na mesma pasta.',
    ),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('textbox', { name: 'Mensagem para o TechLead' })).toHaveCount(0);
  await expect(page.getByText(/Not logged in/i)).toHaveCount(0);
  await expect(page.getByText(/Please run \/login/i)).toHaveCount(0);
}

function fileStamp(file: string): string {
  return existsSync(file)
    ? createHash('sha256').update(readFileSync(file)).digest('hex')
    : 'missing';
}

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
