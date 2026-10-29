// F3 (PLANO §13, fluxo 3; estratégia §4.3, variante B): pausar, retomar e parar um agente externo.
//
// Servidor de controle REAL e `escritorio-hook-ctl.exe` de produção como processo filho (helpers/ctl.ts), com o
// `escritorio-hook.json` escrito pelo instalador do próprio app dentro do sandbox. Diálogos do Windows (C7/C8) pelo stub
// (helpers/dialogs.ts), que registra o texto de cada um. Nada espera por tempo: a retenção do hook é provada pela ordem
// (o cliente de OUTRO agente termina enquanto os do alvo seguem vivos) e a liberação pelo código de saída.
//
// Fora do alcance (registrado no relatório): a expiração da pausa (570 s) e a janela de 59 s exigem relógio de teste e
// `maxPauseMs` curto (GT-05, GT-12), que o app não oferece; fechar o app com 10 pausas e `taskkill` (B4) e as 31 ações
// por minuto (B6) ficam para o pacote de carga/robustez; "recarregar com pausa ativa" depende de L-06.
import type { Page } from '@playwright/test';

import {
  agentPanel,
  agentRow,
  callIpcOk,
  openSessionFromBuilding,
  waitForRuntime,
} from '../../helpers/app.ts';
import { recordedPayload, startCtl, runCtl } from '../../helpers/ctl.ts';
import { stubDialogs, type DialogStub } from '../../helpers/dialogs.ts';
import { createFeeder, type Feeder } from '../../helpers/feed.ts';
import { installHooksBinCopy } from '../../helpers/hooks-bin.ts';
import { expect, test, type LaunchFunction } from '../../helpers/fixtures.ts';
import type { AppHandle } from '../../helpers/launch.ts';

/** `PreToolUse` do UI logo depois da pausa gravada na fixture (índice 1936) e de outro agente (índice 1927). */
const UI_NEXT_TOOL = 1936;
const OTHER_AGENT_TOOL = 1927;
const AT_PAUSE = 1924;

interface Opened {
  readonly desktop: AppHandle;
  readonly page: Page;
  readonly dialogs: DialogStub;
  readonly feeder: Feeder;
}

/** Opens an external session in the middle, with the production hooks installed in the sandbox and dialogs stubbed. */
async function openSession(
  launch: LaunchFunction,
  fixture: 'produto-medio' | 'com-erro-e-correcao',
  upTo: number,
  project: string,
  options: { messageBox?: 'confirm' | 'cancel' | 'hold' } = {},
): Promise<Opened> {
  let feeder: Feeder | undefined;
  const desktop = await launch({
    beforeLaunch: async (sandbox) => {
      await installHooksBinCopy(sandbox);
      feeder = createFeeder(sandbox, fixture, {
        rebase: 'now',
        anchorIndex: upTo,
        endedAgoMs: 5_000,
      });
      await feeder.playTo(upTo);
    },
  });
  const { page } = desktop;
  await waitForRuntime(page, { control: true });
  // O instalador confirma no Windows: o stub responde "Instalar" e depois fica no padrão da cena (cancelar).
  const dialogs = await stubDialogs(desktop.app, { messageBox: 'confirm' });
  const installed = await callIpcOk<{ outcome: string }>(page, 'installHooks', {});
  expect(installed.outcome).toBe('installed');
  await dialogs.setMessageBox(options.messageBox ?? 'cancel');
  await openSessionFromBuilding(page, project);
  if (feeder === undefined) throw new Error('feeder was not created');
  return { desktop, page, dialogs, feeder };
}

/** `9 min 25 s` as the panel writes a pause limit. */
function minutesSeconds(ms: number): string {
  const total = Math.round(ms / 1000);
  return `${String(Math.floor(total / 60))} min ${String(total % 60)} s`;
}

test.describe('F3: pausar, retomar e parar', () => {
  test.beforeEach(() => {
    test.setTimeout(150_000);
  });

  test('F3 - pausar mostra o contador, segura o hook do agente e retomar libera', async ({
    launch,
  }) => {
    const { desktop, page, feeder } = await openSession(
      launch,
      'produto-medio',
      AT_PAUSE,
      'bistro-pedidos',
    );
    const { sandbox } = desktop;
    expect(feeder.position).toBe(AT_PAUSE);
    await agentRow(page, 'UI').click();
    const panel = agentPanel(page, 'UI');
    await expect(panel).toBeVisible();

    // Passo 1: tooltip do botão com o tempo de `maxPauseMs` (9 min 30 s = 570 s).
    const control = await callIpcOk<{ maxPauseMs: number }>(page, 'getControlState', {
      sessionId: feeder.fixture.sessionId,
    });
    // O valor vem do main (o teste o lê, não o fixa): este build devolve 565 s (9 min 25 s).
    expect(control.maxPauseMs).toBeGreaterThan(300_000);
    expect(control.maxPauseMs).toBeLessThanOrEqual(600_000);
    const limit = minutesSeconds(control.maxPauseMs);
    const pause = panel.getByRole('button', { name: 'Pausar UI' });
    await pause.hover();
    await expect(page.getByRole('tooltip')).toContainText(
      `Segura o próximo passo dele por até ${limit}. Depois disso ele segue sozinho.`,
    );

    // Passo 2: pausa aplicada, contador, botões e chip.
    await pause.click();
    const timer = panel.getByRole('timer');
    // O contador já anda: os segundos variam, os 9 min iniciais valem por alguns segundos (limite de 9 min 25 s).
    await expect(timer).toContainText(/Pausado · libera sozinho em 9 min \d+ s/);
    await expect(panel.getByRole('button', { name: 'Retomar UI' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Parar UI' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Mandar mensagem para UI' })).toBeVisible();
    await expect(agentRow(page, 'UI')).toContainText('pausado');
    await panel.getByRole('button', { name: /^Suas ações/ }).click();
    // A estratégia previa "Pausa · aplicada"; o app mostra a hora e o nome da ação (QA-206, BAIXA, microcopy).
    await expect(
      panel.getByRole('listitem').filter({ hasText: /\d\d:\d\d · Pausa$/ }),
    ).toBeVisible();

    // B1: dois hooks do alvo ficam RETIDOS; o de outro agente termina na hora com a saída vazia (a pausa é por agente).
    const held = [
      startCtl(sandbox, recordedPayload(sandbox, 'produto-medio', UI_NEXT_TOOL)),
      startCtl(sandbox, recordedPayload(sandbox, 'produto-medio', UI_NEXT_TOOL)),
    ];
    const other = await runCtl(
      sandbox,
      recordedPayload(sandbox, 'produto-medio', OTHER_AGENT_TOOL),
    );
    expect(other).toMatchObject({ code: 0, stdout: '', stderr: '' });
    expect(held.map((run) => run.exited())).toEqual([false, false]);

    // Passo 4 e B2: retomar. O toast, o contador some, os dois hooks terminam com código 0 e saída vazia.
    await panel.getByRole('button', { name: 'Retomar UI' }).click();
    await expect(page.getByText('Retomado.')).toBeVisible();
    await expect(timer).toBeHidden();
    await expect(agentRow(page, 'UI')).not.toContainText('pausado');
    const released = await Promise.all(held.map((run) => run.done));
    for (const result of released)
      expect(result).toMatchObject({ code: 0, stdout: '', stderr: '' });
    await expect(
      panel.getByRole('listitem').filter({ hasText: /\d\d:\d\d · Retomada$/ }),
    ).toBeVisible();
  });

  test('F3 - parar um agente: diálogo C7 (cancelar não muda), confirmar nega as ferramentas e sobrevive ao reinício', async ({
    launch,
  }) => {
    const opened = await openSession(launch, 'com-erro-e-correcao', 247, 'agenda-patas', {
      messageBox: 'hold',
    });
    const { desktop, page, dialogs, feeder } = opened;
    expect(feeder.position).toBe(247);
    await agentRow(page, 'Performance e SEO').click();
    const panel = agentPanel(page, 'Performance e SEO');
    await expect(panel).toBeVisible();

    // Passo 6: o diálogo do Windows (stub em espera). O botão muda e o resto da tela segue utilizável.
    const stopButton = panel.getByRole('button', { name: 'Parar Performance e SEO' });
    await stopButton.click();
    // O texto muda para "Confirmando no Windows…", mas o nome acessível continua "Parar …" (aria-label): um leitor de tela
    // não ouve a espera (QA-207, BAIXA, acessibilidade).
    await expect(stopButton).toBeDisabled();
    await expect(stopButton).toHaveText('Confirmando no Windows…');
    const [dialog] = await dialogs.waitForCalls(2).then((calls) => calls.slice(-1));
    expect(dialog).toMatchObject({
      api: 'showMessageBox',
      type: 'warning',
      buttons: ['Parar agente', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      checkboxLabel: null,
      hasParent: true,
    });
    expect(dialog?.message).toContain('Performance e SEO');
    expect(dialog?.detail).toContain(
      'Os próximos passos dele vão ser negados. Ele não retoma sozinho.',
    );
    expect(dialog?.detail).toContain('Sessão: agenda-patas');
    await expect(page.getByRole('link', { name: 'Prédio' }).first()).toBeVisible();

    // Passo 7: Cancelar não muda nada e o foco volta ao botão.
    await dialogs.release('cancel');
    await expect(stopButton).toBeEnabled();
    await expect(stopButton).toBeFocused();
    await expect(panel.getByText('Parando…')).toHaveCount(0);

    // Passo 8: confirmar. "Parando…" e depois "Parado. Ele não retoma sozinho."
    await dialogs.setMessageBox('confirm');
    await stopButton.click();
    await expect(panel.getByText('Parado. Ele não retoma sozinho.').first()).toBeVisible();
    await expect(
      panel.getByRole('button', { name: 'Mandar mensagem para Performance e SEO' }),
    ).toHaveCount(0);
    await panel.getByRole('button', { name: /^Suas ações/ }).click();
    // QA-102: a trilha das 16 ações também registra a tentativa cancelada (C7 → Cancelar) e a confirmada.
    const stopRows = panel.getByRole('listitem').filter({ hasText: /\d\d:\d\d · Parada/ });
    await expect(stopRows).toHaveCount(2);
    await expect(stopRows.filter({ hasText: 'Parada · cancelada' })).toHaveCount(1);
    await expect(stopRows.filter({ hasText: 'Parada · confirmada' })).toHaveCount(1);

    // B5: o hook de controle do alvo recebe a negação exata, antes e depois de reiniciar o app (SR-038).
    // C-14 PARCIAL (QA-REV-USO.2): o texto da sessão EXTERNA vem do cliente Rust (`escritorio-hook-ctl`, protocol.rs) e
    // R29: a negação do Parar é a mesma no hook (Rust) e na hospedada, e diz para o agente esperar a retomada.
    const deny =
      '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Parado pelo usuário no Abajur. Não tente de novo: encerre o turno e espere ele retomar."}}';
    const payload = (): string => recordedPayload(desktop.sandbox, 'com-erro-e-correcao', 257);
    const before = await runCtl(desktop.sandbox, payload());
    expect(before).toMatchObject({ code: 0, stderr: '' });
    expect(before.stdout.trim()).toBe(deny);

    await desktop.closeKeepingData();
    const second = await launch({ sandbox: desktop.sandbox });
    await waitForRuntime(second.page, { control: true });
    const after = await runCtl(desktop.sandbox, payload());
    expect(after.stdout.trim()).toBe(deny);

    // Passo 9: o `agent_end` chega; o painel avisa e os controles somem.
    await feeder.playTo(263);
    await openSessionFromBuilding(second.page, 'agenda-patas');
    await agentRow(second.page, 'Performance e SEO')
      .click()
      .catch(() => undefined);
    const ended = agentPanel(second.page, 'Performance e SEO');
    await expect(ended.getByText(/Este agente terminou às \d\d:\d\d\./)).toBeVisible();
    await expect(
      ended.getByRole('button', { name: /^(Mandar mensagem|Pausar|Parar)/ }),
    ).toHaveCount(0);
  });

  test('F3 - parar a sessão pelo menu: diálogo C8 de sessão externa, padrão Cancelar', async ({
    launch,
  }) => {
    const { page, dialogs } = await openSession(
      launch,
      'produto-medio',
      AT_PAUSE,
      'bistro-pedidos',
    );
    await page.getByRole('button', { name: 'Mais ações da sessão' }).click();
    await page.getByRole('menuitem', { name: 'Parar sessão' }).click();
    const [dialog] = await dialogs.waitForCalls(2).then((calls) => calls.slice(-1));
    expect(dialog).toMatchObject({
      api: 'showMessageBox',
      type: 'warning',
      buttons: ['Parar sessão', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    expect(dialog?.message).toContain('bistro-pedidos');
    expect(dialog?.detail).toContain(
      'Todos os agentes desta sessão vão ter os próximos passos negados.',
    );
    expect(dialog?.detail).toContain('A sessão continua aberta no Claude Code');
    // Cancelar (padrão do stub): nada muda.
    await expect(page.getByText(/Sessão parada/)).toHaveCount(0);
  });
});
