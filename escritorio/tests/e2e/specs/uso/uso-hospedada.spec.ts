// QA-REV-USO.2 — correções das sessões hospedadas, do console e dos cartões (bugs de uso de 2026-10-28), no app real com
// o SDK de roteiro (helpers/hosted-script.ts). Commits: f11088e, f112703, 4aa9f85, e09c29a. Um teste por item; cada um
// guarda o screenshot do estado final provado em docs/qa/evidencias/rev-uso-2026-10-29/hospedada/<item>-<n>.png.
//
// Ambiente (QA-REV-USO._comum.md): o Abajur de produção do usuário segura o pipe de controle por usuário, então todo app
// de teste tem `controlServer: 'down'` e a faixa "O controle das sessões externas está fora do ar…". Nada aqui usa o
// canal de controle dos hooks: pausar, retomar e parar uma sessão HOSPEDADA vão ao host da sessão (USO-09).
import type { ElectronApplication, Locator, Page } from '@playwright/test';

import {
  agentList,
  agentPanel,
  agentRow,
  callIpcOk,
  escapeRegExp,
  listSessions,
  sessionCardLink,
} from '../../helpers/app.ts';
import { expect, test } from '../../helpers/fixtures.ts';
import {
  answerPermissionIpc,
  bash,
  card,
  DESCRIPTION,
  errorCode,
  expectNoScriptResult,
  expectScriptResult,
  pendingColumn,
  pendingInteractions,
  permissionAnswer,
  said,
  sessionEvents,
  waitForPending,
  type ScriptQuestion,
} from '../../helpers/hosted-script.ts';
import { stubDialogs } from '../../helpers/dialogs.ts';
import { evidence, hostedSessionWith, noticeToasts } from '../../helpers/uso-hosted.ts';

const BASH_TITLE = 'O Bash quer rodar um comando';
const APPROVED = 'Aprovado; o roteiro de teste não executa comandos.';

interface HostedInfo {
  readonly hostedSessionId: string;
  readonly permissionMode: string;
  readonly state: 'running' | 'stopping' | 'ended';
}

function hostedInfo(page: Page, sessionId: string): Promise<HostedInfo> {
  return callIpcOk<HostedInfo>(page, 'getHostedSessionInfo', { sessionId });
}

/** Asks the main window to close (the path of the X: `BrowserWindow.close()`); never waits for the outcome. */
async function requestWindowClose(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.close();
  });
}

/** Resolves when the Electron process has exited. */
function exited(app: ElectronApplication): Promise<void> {
  const child = app.process();
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', () => {
      resolve();
    });
  });
}

/** The approve button of a card, scrolled into view and unlocked within 1 s of being on screen (the 700 ms lock). */
async function unlockedWithin1s(button: Locator): Promise<void> {
  await button.scrollIntoViewIfNeeded();
  await expect(button).not.toHaveAttribute('aria-disabled', 'true', { timeout: 1_000 });
}

const QUESTION: ScriptQuestion = {
  question: 'Quem é o público principal da loja?',
  header: 'Público',
  options: [
    { label: 'Clientes finais', description: 'Uso próprio.' },
    { label: 'Lojistas', description: 'Revenda.' },
  ],
};

test.describe('sessões hospedadas: correções dos bugs de uso', () => {
  test.beforeEach(() => {
    test.setTimeout(150_000);
  });

  // ------------------------------------------------------------------------------------------------ USO-03
  test.describe('USO-03: fechar no X com sessão em andamento', () => {
    test('USO-03 1: com sessão running o X abre o C13; Cancelar mantém o app e a sessão; Fechar fecha', async ({
      launch,
    }) => {
      const s = await hostedSessionWith(launch, [bash('uso03_pendente', 'wc -l notas.md')]);
      const { page, dialogs, desktop, sessionId } = s;
      await expect(card(page, BASH_TITLE)).toBeVisible({ timeout: 60_000 });
      expect((await hostedInfo(page, sessionId)).state).toBe('running');
      const boxes = async () => (await dialogs.calls()).filter((c) => c.api === 'showMessageBox');

      await dialogs.setMessageBox('cancel');
      await requestWindowClose(desktop.app);
      await expect.poll(async () => (await boxes()).length).toBe(1);
      const [c13] = await boxes();
      expect(c13).toMatchObject({
        type: 'warning',
        message: 'Há uma sessão em andamento. Fechar vai encerrá-la.',
        buttons: ['Fechar', 'Cancelar'],
        defaultId: 1,
        cancelId: 1,
        hasParent: true,
        answer: '1',
      });
      expect(c13?.detail).toContain('a sessão não pode ser retomada');
      // Cancelar: a janela, a sessão e o pedido continuam.
      await expect(card(page, BASH_TITLE)).toBeVisible();
      expect((await hostedInfo(page, sessionId)).state).toBe('running');
      await waitForPending(page, 'uso03_pendente');
      await evidence(page, 'USO-03-1');

      // Fechar: o app sai.
      await dialogs.setMessageBox('confirm');
      const gone = exited(desktop.app);
      await requestWindowClose(desktop.app);
      await gone;
      expect(await boxes().catch(() => 'app fechado')).toBe('app fechado');
    });

    test('USO-03 2: sem sessão o X fecha na hora (um diálogo segurado impediria o fechamento)', async ({
      desktop,
    }) => {
      const dialogs = await stubDialogs(desktop.app, { messageBox: 'hold' });
      expect(await dialogs.held()).toBe(0);
      const gone = exited(desktop.app);
      await requestWindowClose(desktop.app);
      await gone;
    });

    test('USO-03 3: app.quit() com sessão running não é segurado', async ({ launch }) => {
      const s = await hostedSessionWith(launch, [bash('uso03_quit', 'wc -l notas.md')]);
      await expect(card(s.page, BASH_TITLE)).toBeVisible({ timeout: 60_000 });
      await s.dialogs.setMessageBox('hold');
      const gone = exited(s.desktop.app);
      await s.desktop.app.evaluate(({ app }) => {
        app.quit();
      });
      await gone;
    });
  });

  // ------------------------------------------------------------------------------------------------ USO-04
  test('USO-04: na hospedada, o principal é o TechLead (cena, Prédio, Métricas) e o `prompt` vem logo depois do `session_start`', async ({
    launch,
  }, testInfo) => {
    const s = await hostedSessionWith(launch, [
      { type: 'text', text: 'Vou começar pela estrutura da página.' },
      bash('uso04_pendente', 'wc -l notas.md'),
    ]);
    const { page, sessionId } = s;
    await expect(card(page, BASH_TITLE)).toBeVisible({ timeout: 60_000 });

    // Linha do tempo: `session_start`, depois `prompt` com o /techlead e a descrição.
    const events = await sessionEvents(page, sessionId);
    const kinds = events.map((e) => e.kind);
    testInfo.annotations.push({ type: 'linha do tempo', description: kinds.join(', ') });
    const start = kinds.indexOf('session_start');
    expect(start).toBeGreaterThanOrEqual(0);
    expect(kinds[start + 1]).toBe('prompt');
    expect(events[start + 1]?.payload.prompt).toBe(`/techlead ${DESCRIPTION}`);

    // Aba Escritório: o principal na lista como TechLead, sem "Visitante" e sem a faixa "não usa o /techlead".
    await page.getByRole('tab', { name: 'Escritório' }).click();
    await expect(agentList(page)).toBeVisible();
    await expect(agentRow(page, 'TechLead')).toBeVisible();
    await expect(agentList(page)).not.toContainText('Visitante');
    await expect(page.getByText(/Esta sessão não usa o \/techlead/)).toHaveCount(0);
    await agentRow(page, 'TechLead').click();
    const panel = agentPanel(page, 'TechLead');
    await expect(panel).toBeVisible();
    await expect(panel).not.toContainText(/Visitante|agente principal sem \/techlead/);
    await evidence(page, 'USO-04-1');

    // Prédio: o cartão traz a descrição como título. O título é o 1º prompt tal como foi (com o "/techlead " na frente),
    // igual ao da sessão externa (uso01 C2); o prefixo à vista é o cosmético C-19 do QA-REV-USO-lead-qa.md (R29-QA).
    await page.keyboard.press('Control+1');
    const link = sessionCardLink(page, 'loja');
    await expect(link).toBeVisible();
    // `has` é relativo ao artigo: o link é procurado de novo DENTRO dele (o `sessionCardLink` começa na região e não casa
    // como descendente do artigo; R29-QA).
    const article = page
      .getByRole('region', { name: 'Ativas' })
      .getByRole('article')
      .filter({ has: page.getByRole('link', { name: /^loja,/ }) });
    await expect(article.getByText(`/techlead ${DESCRIPTION}`, { exact: true })).toBeVisible();
    await expect(article).not.toContainText(/Sessão de hoje/);
    await evidence(page, 'USO-04-2');

    // Métricas: o principal se chama TechLead (não "Agente principal").
    await page.keyboard.press('Control+3');
    await expect(page.getByRole('heading', { level: 1, name: 'Métricas' })).toBeVisible();
    await page.getByRole('combobox', { name: 'Projeto' }).selectOption({ label: 'loja' });
    await page.getByRole('radio', { name: 'Tabela' }).check();
    // R29-QA: a tabela é "Tokens por área em tabela" (não existe "Duração por agente em tabela"; a de duração, "Duração por
    // tipo de agente em tabela", fica vazia numa sessão viva sem ferramenta encerrada, o cosmético C-04 conhecido).
    const tokens = page.getByRole('table', { name: 'Tokens por área em tabela' });
    await expect(tokens).toBeVisible();
    await expect(tokens.getByRole('rowheader').first()).toHaveText('TechLead');
    await expect(page.getByRole('main')).not.toContainText('Agente principal');
    await evidence(page, 'USO-04-3');
  });

  // ------------------------------------------------------------------------------------------------ USO-07
  test('USO-07: "O TechLead está trabalhando…" durante o turno sem cartão, "1 agente ativo"; some com o cartão e no fim da sessão', async ({
    launch,
  }) => {
    const s = await hostedSessionWith(launch, [
      { type: 'text', text: 'Vou ler a descrição.' },
      { type: 'pause', ms: 10_000 },
      { type: 'pause', ms: 10_000 },
      bash('uso07_cartao', 'wc -l notas.md', { afterAllow: 'Contei.' }),
      { type: 'pause', ms: 10_000 },
      { type: 'pause', ms: 10_000 },
    ]);
    const { page, dialogs } = s;
    const working = page.getByTestId('techlead-working');
    const column = pendingColumn(page);

    await expect(working).toBeVisible({ timeout: 15_000 });
    await expect(working).toHaveText(/^O TechLead está trabalhando/);
    await expect(column.getByText('1 agente ativo', { exact: true })).toBeVisible();
    await evidence(page, 'USO-07-1');

    // Chega o cartão: a linha sai.
    const bashCard = card(page, BASH_TITLE);
    await expect(bashCard).toBeVisible({ timeout: 30_000 });
    await expect(working).toHaveCount(0);
    await evidence(page, 'USO-07-2');

    // Aprovado, o turno segue (pausa do roteiro): a linha volta. Parar a sessão: a linha sai de vez.
    const once = bashCard.getByRole('button', { name: 'Aprovar só desta vez' });
    await expect(once).not.toHaveAttribute('aria-disabled', 'true');
    await once.click();
    await expect(working).toBeVisible({ timeout: 15_000 });
    await dialogs.setMessageBox('confirm');
    await page.getByRole('button', { name: 'Parar sessão' }).click();
    await expect(
      page.getByText(
        'A sessão terminou. Para continuar o projeto, comece um Novo projeto na mesma pasta.',
      ),
    ).toBeVisible({ timeout: 30_000 });
    await expect(working).toHaveCount(0);
    await evidence(page, 'USO-07-3');
  });

  // ------------------------------------------------------------------------------------------------ USO-09 + C-14
  test('USO-09 + C-14: pausar o TechLead segura o próximo pedido; Retomar libera; Parar (C7) interrompe com "Parado pelo usuário no Abajur…"', async ({
    launch,
  }, testInfo) => {
    const s = await hostedSessionWith(launch, [
      bash('uso09_a', 'wc -l a.md', { afterAllow: 'Contei a.md.' }),
      bash('uso09_b', 'wc -l b.md', { afterAllow: 'Contei b.md.', afterDeny: 'Parei em b.md.' }),
    ]);
    const { page, sessionId, dialogs } = s;
    const cards = card(page, BASH_TITLE);
    await expect(cards.nth(0)).toBeVisible({ timeout: 60_000 });

    // Painel do principal (aba Escritório) -> Pausar.
    await page.getByRole('tab', { name: 'Escritório' }).click();
    await agentRow(page, 'TechLead').click();
    const panel = agentPanel(page, 'TechLead');
    await panel.getByRole('button', { name: 'Pausar TechLead' }).click();
    const timer = panel.getByRole('timer');
    await expect(timer).toContainText(/Pausado · libera sozinho em 9 min \d+ s/);
    await evidence(page, 'USO-09-1');

    // Com a pausa, aprova o cartão A pelo canal do console (a mesma chamada do botão, `answerPermission`, com o vínculo do
    // pedido), SEM sair do painel: o roteiro recebe e o PRÓXIMO passo (cartão B) fica segurado.
    // R29-QA: ir ao Console e voltar desmonta o painel e a contagem "libera sozinho em…" (role timer) não volta (cosmético
    // C-20 do QA-REV-USO-lead-qa.md, provado abaixo); o painel tem que ficar montado para a contagem servir de relógio.
    const pendingA = await waitForPending(page, 'uso09_a');
    expect(
      errorCode(await answerPermissionIpc(page, permissionAnswer(pendingA, 'allow_once'))),
    ).toBe('OK');
    await expectScriptResult(page, sessionId, 'uso09_a', { error: false, content: APPROVED });
    // Prova por estado: a contagem da pausa anda 2 s inteiros e o pedido B não aparece (sem a correção, ele aparecia na hora).
    const secondsLeft = async (): Promise<number> => {
      const match = /(\d+) min (\d+) s/.exec(await timer.innerText());
      return match === null ? Number.NaN : Number(match[1]) * 60 + Number(match[2]);
    };
    const t0 = await secondsLeft();
    expect(Number.isNaN(t0)).toBe(false);
    await expect.poll(secondsLeft, { timeout: 10_000 }).toBeLessThanOrEqual(t0 - 2);
    expect((await pendingInteractions(page)).map((i) => i.toolUseId)).toEqual([]);
    await expectNoScriptResult(page, sessionId, 'uso09_b', ['Contei b.md.', 'Parei em b.md.']);
    const asked = (await sessionEvents(page, sessionId)).filter(
      (e) => e.kind === 'permission_request',
    );
    expect(asked.map((e) => e.tool_use_id)).toEqual(['uso09_a']);
    await evidence(page, 'USO-09-2');

    // C-20 (só registro): Console e volta. O estado continua "pausado", mas a contagem some do painel.
    await page.getByRole('tab', { name: 'Console' }).click();
    await page.getByRole('tab', { name: 'Escritório' }).click();
    await agentRow(page, 'TechLead').click();
    await expect(panel).toContainText(/pausado · há/);
    await expect(panel.getByRole('button', { name: 'Retomar TechLead' })).toBeVisible();
    testInfo.annotations.push({
      type: 'C-20: contagem "libera sozinho em" depois de voltar ao painel (role timer)',
      description: String(await panel.getByRole('timer').count()),
    });
    await evidence(page, 'C-20-1');

    // Retomar: o pedido B vira cartão.
    await panel.getByRole('button', { name: 'Retomar TechLead' }).click();
    await waitForPending(page, 'uso09_b');
    await page.getByRole('tab', { name: 'Console' }).click();
    await expect(cards).toHaveCount(2);
    await evidence(page, 'USO-09-3');

    // Parar o TechLead (C7 pelo stub): o pedido B é negado com o texto fixo (C-14 na hospedada: "via Abajur").
    await page.getByRole('tab', { name: 'Escritório' }).click();
    await agentRow(page, 'TechLead').click();
    await dialogs.setMessageBox('confirm');
    await panel.getByRole('button', { name: 'Parar TechLead' }).click();
    const boxes = async () => (await dialogs.calls()).filter((c) => c.api === 'showMessageBox');
    await expect.poll(async () => (await boxes()).length).toBe(1);
    const [c7] = await boxes();
    expect(c7?.message).toBe('Parar o TechLead?');
    expect(c7?.detail).toContain('Ele é interrompido agora e não retoma sozinho.');
    await expectScriptResult(page, sessionId, 'uso09_b', {
      error: true,
      content:
        'Parado pelo usuário no Abajur. Não tente de novo: encerre o turno e espere ele retomar.',
    });
    expect(await pendingInteractions(page)).toEqual([]);
    await page.getByRole('tab', { name: 'Console' }).click();
    const b = cards.nth(1);
    testInfo.annotations.push({
      type: 'cartão B depois de parar',
      description: await b.innerText(),
    });
    await expect(b.getByRole('button', { name: 'Aprovar só desta vez' })).toHaveCount(0);
    await evidence(page, 'USO-09-4');
  });

  // ------------------------------------------------------------------------------------------------ USO-10
  test('USO-10: começar em "Aceitar edições" (C2 pelo stub): o cabeçalho e o init dizem acceptEdits; o host aplica o modo antes do 1º prompt', async ({
    launch,
  }, testInfo) => {
    const s = await hostedSessionWith(launch, [bash('uso10_pendente', 'wc -l notas.md')], {
      mode: 'Aceitar edições',
      messageBox: 'confirm',
    });
    const { page, dialogs, sessionId, desktop } = s;
    const [c2] = (await dialogs.calls()).filter((c) => c.api === 'showMessageBox');
    expect(c2?.message).toBe('Começar o projeto no modo Aceitar edições?');
    await expect(
      page.getByText('Modo: Aceitar edições · edita arquivos sem perguntar; comandos ainda pedem'),
    ).toBeVisible();
    await expect(card(page, BASH_TITLE)).toBeVisible({ timeout: 60_000 });
    expect((await hostedInfo(page, sessionId)).permissionMode).toBe('acceptEdits');
    const events = await sessionEvents(page, sessionId);
    const startEvent = events.find((e) => e.kind === 'session_start');
    const hostSession = startEvent?.payload.host_session as
      { permission_mode?: string } | undefined;
    testInfo.annotations.push({
      type: 'session_start.payload',
      description: JSON.stringify(startEvent?.payload ?? {}).slice(0, 600),
    });
    expect(hostSession?.permission_mode).toBe('acceptEdits');
    // O log do host NÃO serve de prova aqui (R29-QA): `permission_mode_applied` e `cli_permission_mode_forced` são `info`, e o
    // logger que o main dá ao host (`hostLogger`, main/ipc/runtime.ts) descarta `info`/`debug` por desenho; só `warn`/`error`
    // chegam ao log do main. A ordem "setPermissionMode antes do 1º prompt" fica provada na unidade
    // (session-host/worker/host.uso.test.ts, describe USO-10). Aqui fica só a anotação, e a garantia de que não houve falha.
    const modeLines = desktop.mainLog.lines.filter((line) =>
      /permission_mode_|cli_permission_mode_forced/.test(line),
    );
    testInfo.annotations.push({ type: 'log do modo', description: modeLines.join(' | ') });
    expect(
      modeLines.filter((line) =>
        /permission_mode_not_applied|set_permission_mode_failed/.test(line),
      ),
    ).toEqual([]);
    await evidence(page, 'USO-10-1');
  });

  // ------------------------------------------------------------------------------------------------ USO-11
  test('USO-11: 8 cartões aprovados pelo clique assim que destravam, sem "Muitas ações em pouco tempo"', async ({
    launch,
  }, testInfo) => {
    const ids = Array.from({ length: 8 }, (_, i) => `uso11_${String(i + 1)}`);
    const s = await hostedSessionWith(
      launch,
      ids.map((id, i) => bash(id, `wc -l arquivo-${String(i + 1)}.md`)),
    );
    const { page, sessionId } = s;
    const cards = card(page, BASH_TITLE);
    const started = Date.now();
    for (const [index, id] of ids.entries()) {
      const current = cards.nth(index);
      await expect(current).toBeVisible({ timeout: 60_000 });
      const once = current.getByRole('button', { name: 'Aprovar só desta vez' });
      await once.scrollIntoViewIfNeeded();
      await expect(once).not.toHaveAttribute('aria-disabled', 'true');
      await once.click();
      await expect(current).toContainText(/Aprovado uma vez às/);
      await expectScriptResult(page, sessionId, id, { error: false, content: APPROVED });
    }
    const elapsed = Date.now() - started;
    testInfo.annotations.push({ type: '8 aprovações em (ms)', description: String(elapsed) });
    await expect(page.getByText(/Muitas ações em pouco tempo/)).toHaveCount(0);
    await expect(said(page, 'Fim do roteiro.')).toBeVisible({ timeout: 30_000 });
    await evidence(page, 'USO-11-1');
  });

  // ------------------------------------------------------------------------------------------------ C-12
  test('C-12: no Histórico, a duração de uma hospedada viva cresce com o tempo (não para no último evento)', async ({
    launch,
  }) => {
    test.setTimeout(180_000);
    const s = await hostedSessionWith(launch, [bash('c12_pendente', 'wc -l notas.md')]);
    const { page, sessionId } = s;
    await expect(card(page, BASH_TITLE)).toBeVisible({ timeout: 60_000 });
    await page.keyboard.press('Control+2');
    await expect(page.getByRole('heading', { level: 1, name: 'Histórico' })).toBeVisible();
    const row = page.getByRole('row').filter({ hasText: 'loja' }).first();
    // A célula da duração (R29-QA: o `\b1 min\b` sobre o texto da linha inteira falhava, porque "Hospedada1 min" não tem
    // fronteira de palavra antes do "1").
    const duration = row.getByRole('cell', { name: /^(menos de 1 min|1 min)$/ });
    await expect(duration).toHaveText('menos de 1 min');
    // O relógio do app (useNow, 30 s) chega a "1 min" enquanto o último evento continua no primeiro minuto.
    await expect(duration).toHaveText('1 min', { timeout: 100_000 });
    const [summary] = (await listSessions(page)).filter((x) => x.sessionId === sessionId);
    const started = Date.parse(
      (await callIpcOk<{ startedAt: string }>(page, 'getHostedSessionInfo', { sessionId }))
        .startedAt,
    );
    expect(Date.parse(summary?.lastEventAt ?? '') - started).toBeLessThan(60_000);
    await evidence(page, 'C-12-1');
  });

  // ------------------------------------------------------------------------------------------------ C-13
  test('C-13: "Responder pergunta" no cartão do Prédio abre o console com o foco no título do pedido pendente', async ({
    launch,
  }) => {
    const s = await hostedSessionWith(launch, [
      { type: 'question', toolUseId: 'c13_pergunta', questions: [QUESTION] },
    ]);
    const { page } = s;
    await expect(card(page, 'Pergunta do TechLead')).toBeVisible({ timeout: 60_000 });
    await page.keyboard.press('Control+1');
    const answer = page.getByRole('link', { name: 'Responder pergunta' });
    await expect(answer).toBeVisible();
    await answer.click();
    await expect(page).toHaveURL(/aba=console/);
    const title = card(page, 'Pergunta do TechLead').getByRole('heading', { level: 3 });
    await expect(title).toBeFocused();
    await evidence(page, 'C-13-1');
  });

  // ------------------------------------------------------------------------------------------------ C-15
  test('C-15: com o cartão do "npm run build" pendente, o estado do TechLead na lista (achado original: "trabalhando · Rodando o build")', async ({
    launch,
  }, testInfo) => {
    const s = await hostedSessionWith(launch, [
      bash('c15_build', 'npm run build', { description: 'Rodar o build' }),
    ]);
    const { page } = s;
    await expect(card(page, BASH_TITLE)).toBeVisible({ timeout: 60_000 });
    await page.getByRole('tab', { name: 'Escritório' }).click();
    const row = agentRow(page, 'TechLead');
    await expect(row).toBeVisible();
    // Espera a lista assentar no estado do pedido (o permission_request do roteiro chega 2 ms antes do tool_start).
    await expect(row).not.toContainText(/trabalhando/i, { timeout: 15_000 });
    const cells = (await row.getByRole('gridcell').allInnerTexts()).map((c) => c.trim());
    testInfo.annotations.push({ type: 'linha do TechLead', description: cells.join(' | ') });
    await agentRow(page, 'TechLead').click();
    const panel = agentPanel(page, 'TechLead');
    await expect(panel).toBeVisible();
    await expect(panel).not.toContainText(/trabalhando · Rodando o build/);
    testInfo.annotations.push({
      type: 'painel do TechLead (início)',
      description: (await panel.innerText()).slice(0, 400),
    });
    await evidence(page, 'C-15-1');
  });

  // ------------------------------------------------------------------------------------------------ C-16
  test('C-16: "Interromper" com pergunta pendente: o texto do cartão (o achado pedia algo como "Você interrompeu…")', async ({
    launch,
  }, testInfo) => {
    const s = await hostedSessionWith(launch, [
      { type: 'question', toolUseId: 'c16_pergunta', questions: [QUESTION] },
    ]);
    const { page } = s;
    const question = card(page, 'Pergunta do TechLead');
    await expect(question).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Interromper' }).click();
    // Não corrigido (USO-07-08-lead-frontend.md: C-16 fora do lote): o cartão ainda diz que o AGENTE cancelou.
    await expect(question).toContainText('O agente cancelou este pedido.');
    testInfo.annotations.push({
      type: 'cartão interrompido',
      description: await question.innerText(),
    });
    await evidence(page, 'C-16-1');
  });

  // ------------------------------------------------------------------------------------------------ cartão travado
  test('cartão travado: pergunta longa (4 perguntas), plano longo e Bash destravam em até 1 s na tela; C1 cancelado volta a pendente; respondido sai do Prédio', async ({
    launch,
  }) => {
    test.setTimeout(180_000);
    const long = 'Uma descrição comprida para ocupar espaço no cartão. '.repeat(12).trim();
    const questions: ScriptQuestion[] = ['Público', 'Prazo', 'Pagamento', 'Hospedagem'].map(
      (header, i) => ({
        question: `Pergunta ${String(i + 1)}: como fica ${header.toLowerCase()}?`,
        header,
        options: ['A', 'B', 'C', 'D'].map((letter) => ({
          label: `${header} ${letter}`,
          description: `${letter}. ${long}`,
        })),
      }),
    );
    const plan = [
      '## Plano longo',
      '',
      ...Array.from(
        { length: 120 },
        (_, i) => `${String(i + 1)}. Passo ${String(i + 1)} do plano.`,
      ),
    ].join('\n');
    const s = await hostedSessionWith(launch, [
      { type: 'question', toolUseId: 'trava_perguntas', questions },
      { type: 'plan', toolUseId: 'trava_plano', plan },
      bash('trava_bash', 'ls -la src'),
    ]);
    const { page, dialogs, sessionId } = s;

    // 1. Quatro perguntas (cartão bem mais alto que a conversa): responde todas, rola até "Enviar respostas".
    const question = card(page, 'Pergunta do TechLead');
    await expect(question).toBeVisible({ timeout: 60_000 });
    for (const q of questions) {
      const radio = question.getByRole('radio', {
        name: new RegExp(`^${escapeRegExp(q.header)} A`),
      });
      await radio.scrollIntoViewIfNeeded();
      await radio.check();
    }
    await unlockedWithin1s(question.getByRole('button', { name: 'Enviar respostas' }));
    await question.getByRole('button', { name: 'Enviar respostas' }).click();
    await expect(question).toContainText(/Respondido às \d\d:\d\d/);

    // 2. Plano de 120 itens.
    const planCard = card(page, 'O TechLead propôs um plano');
    await expect(planCard).toBeVisible({ timeout: 30_000 });
    const approvePlan = planCard.getByRole('button', { name: 'Aprovar o plano' });
    await unlockedWithin1s(approvePlan);
    await approvePlan.click();
    await expect(planCard).toContainText(/Plano aprovado às \d\d:\d\d/);

    // 3. Bash: "Aprovar para esta sessão" -> cancelar o C1 -> o cartão volta a pendente e é respondido.
    const bashCard = card(page, BASH_TITLE);
    await expect(bashCard).toBeVisible({ timeout: 30_000 });
    const once = bashCard.getByRole('button', { name: 'Aprovar só desta vez' });
    await unlockedWithin1s(once);
    await dialogs.setMessageBox('cancel');
    await bashCard.getByRole('button', { name: 'Aprovar para esta sessão' }).click();
    await expect
      .poll(async () => (await dialogs.calls()).filter((c) => c.api === 'showMessageBox').length)
      .toBe(1);
    await waitForPending(page, 'trava_bash');
    await expect(once).not.toHaveAttribute('aria-disabled', 'true');
    await once.click();
    await expect(bashCard).toContainText(/Aprovado uma vez às/);
    await expectScriptResult(page, sessionId, 'trava_bash', { error: false, content: APPROVED });

    // 4. Nada pendente na tela, nem no Prédio.
    await expect(pendingColumn(page).getByText('Nada esperando você.')).toBeVisible();
    await expect(noticeToasts(page)).toHaveCount(0);
    await evidence(page, 'cartao-travado-1');
    await page.keyboard.press('Control+1');
    await expect(page.getByText(/ninguém precisa de você/)).toBeVisible();
    await evidence(page, 'cartao-travado-2');
  });
});
