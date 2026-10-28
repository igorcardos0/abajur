// F2b (QA-101 ponta a ponta; contrato ipc.md, relatório O3-CORR-2-lead-backend.md): a confirmação de entrega do canal de
// controle no app REAL. O ciclo 2 ligou `attachDeliveryConfirmer` em `apps/desktop/src/main/ipc/runtime.ts`; os unitários
// testam o confirmador isolado, este spec prova a ligação: servidor de controle real (pipe + chave no sandbox), o
// `escritorio-hook-ctl.exe` de produção como cliente e, quando é preciso a prova do Claude Code, o `escritorio-hook.exe
// observe` de produção gravando a linha do PreToolUse no spool (como o hook assíncrono faz numa sessão de verdade).
//
// Só observa: nenhuma variável, relógio ou módulo do app é trocado. Montagem igual à do teste 1 de
// f2-mensagem-agente-externo.spec.ts (fixture `produto-medio`, sessão `bc02836f-...`, Lead de Backend `aef0bb7bda2e07cc6`).
import { spawn } from 'node:child_process';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import {
  agentPanel,
  agentRow,
  callIpcOk,
  openSessionFromBuilding,
  waitForRuntime,
} from '../../helpers/app.ts';
import { recordedPayload, runCtl } from '../../helpers/ctl.ts';
import { stubDialogs } from '../../helpers/dialogs.ts';
import { createFeeder, type Feeder } from '../../helpers/feed.ts';
import { expect, test, type LaunchFunction } from '../../helpers/fixtures.ts';
import { installHooksBinCopy, OBSERVE_EXE } from '../../helpers/hooks-bin.ts';
import type { Sandbox } from '../../helpers/sandbox.ts';

const PROJECT = 'bistro-pedidos';
/** Índice do `Read` seguinte à escrita (o próximo `tool_start` do alvo) e do último evento antes dele. */
const AT = { beforeNextTool: 1706, nextTool: 1709 } as const;
const UNCONFIRMED = 'Entrega não confirmada · o agente pode não ter recebido';

interface Opened {
  readonly page: Page;
  readonly sandbox: Sandbox;
  readonly panel: Locator;
  readonly feeder: Feeder;
}

/** App com hooks instalados (cópia dos binários no sandbox), a sessão aberta e o painel do Lead de Backend. */
async function openLeadBackend(launch: LaunchFunction): Promise<Opened> {
  let feeder: Feeder | undefined;
  const desktop = await launch({
    beforeLaunch: async (sandbox) => {
      await installHooksBinCopy(sandbox);
      feeder = createFeeder(sandbox, 'produto-medio', { rebase: 'now' });
      await feeder.playTo(AT.beforeNextTool);
    },
  });
  const { page, sandbox } = desktop;
  await waitForRuntime(page, { control: true });
  const dialogs = await stubDialogs(desktop.app, { messageBox: 'confirm' });
  const installed = await callIpcOk<{ outcome: string }>(page, 'installHooks', {});
  expect(installed.outcome).toBe('installed');
  expect(await dialogs.calls()).toHaveLength(1);
  await openSessionFromBuilding(page, PROJECT);
  await agentRow(page, 'Lead de Backend').click();
  const panel = agentPanel(page, 'Lead de Backend');
  await expect(panel).toBeVisible();
  if (feeder === undefined) throw new Error('feeder was not created');
  return { page, sandbox, panel, feeder };
}

/** Manda uma mensagem pelo painel e espera "Na fila". */
async function sendMessage(panel: Locator, page: Page, text: string): Promise<void> {
  const open = panel.getByRole('button', { name: 'Mandar mensagem' });
  if ((await open.count()) > 0) await open.click();
  const field = panel.getByRole('textbox', { name: 'Mensagem para Lead de Backend' });
  await field.fill(text);
  await page.keyboard.press('Control+Enter');
  await expect(message(panel, text)).toContainText('Na fila');
}

/** A linha da mensagem na seção "Mensagens" do painel. */
function message(panel: Locator, text: string): Locator {
  return panel
    .getByRole('region', { name: 'Mensagens' })
    .getByRole('listitem')
    .filter({ hasText: text });
}

/** O PreToolUse gravado da fixture, com campos trocados (`undefined` remove o campo). */
function payload(sandbox: Sandbox, changes: Readonly<Record<string, string | undefined>>): string {
  const base = JSON.parse(recordedPayload(sandbox, 'produto-medio', AT.nextTool)) as Record<
    string,
    unknown
  >;
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) Reflect.deleteProperty(base, key);
    else base[key] = value;
  }
  return JSON.stringify(base);
}

/**
 * O hook assíncrono `observe` de produção com o mesmo PreToolUse: grava a linha no spool do sandbox (com a hora de agora),
 * que é a prova independente de que a chamada de ferramenta existiu.
 */
function runObserve(sandbox: Sandbox, stdin: string): Promise<number | null> {
  const exe = path.join(sandbox.hooksBinDir, OBSERVE_EXE);
  const child = spawn(exe, ['observe', '--escritorio-hook=v1'], {
    cwd: sandbox.root,
    windowsHide: true,
    env: {
      SystemRoot: process.env.SystemRoot ?? String.raw`C:\Windows`,
      LOCALAPPDATA: sandbox.localAppData,
      APPDATA: sandbox.appData,
      USERPROFILE: sandbox.home,
      CLAUDE_CONFIG_DIR: sandbox.claudeConfigDir,
    },
  });
  child.stdin.on('error', () => undefined);
  child.stdin.end(stdin);
  return new Promise((resolve) => {
    child.once('close', (code) => {
      resolve(code);
    });
  });
}

/** O cliente de controle entregou a mensagem (bloco com o texto) no stdout. */
function expectDelivered(stdout: string, text: string): void {
  const output = JSON.parse(stdout) as {
    hookSpecificOutput: { hookEventName: string; additionalContext: string };
  };
  expect(output.hookSpecificOutput.hookEventName).toBe('PreToolUse');
  expect(output.hookSpecificOutput.additionalContext).toContain(text);
}

test.describe('F2b: mensagem entregue sem confirmação (QA-101)', () => {
  test('F2b - PreToolUse sem tool_use_id: "Entregue" e logo "não confirmada" (lista e Suas ações), sem esperar 60 s', async ({
    launch,
  }) => {
    test.setTimeout(120_000);
    const { page, sandbox, panel } = await openLeadBackend(launch);
    const TEXT = 'Confira o contrato do endpoint de pedidos antes de seguir.';
    await sendMessage(panel, page, TEXT);
    await panel.getByRole('button', { name: 'Suas ações (1)' }).click();
    await expect(panel.getByText('Mensagem · na fila')).toBeVisible();

    // O hook de controle recebe a mensagem mesmo sem `tool_use_id` (o servidor entrega; só não há como confirmar).
    const started = Date.now();
    const delivered = await runCtl(sandbox, payload(sandbox, { tool_use_id: undefined }));
    expect(delivered.code).toBe(0);
    expect(delivered.stderr).toBe('');
    expectDelivered(delivered.stdout, TEXT);

    // Sem o id, o confirmador marca "não confirmada" na hora (timer de 0 ms depois do `delivered`).
    const row = message(panel, TEXT);
    await expect(row).toContainText(UNCONFIRMED, { timeout: 20_000 });
    const elapsed = Date.now() - started;
    test.info().annotations.push({ type: 'ms até "não confirmada"', description: String(elapsed) });
    expect(elapsed, 'virou "não confirmada" bem antes dos 60 s do prazo').toBeLessThan(30_000);
    await expect(row.getByRole('button', { name: 'Mandar de novo' })).toBeVisible();
    await expect(panel.getByText('Mensagem · não confirmada')).toBeVisible();
    // "Suas ações" guarda uma linha por passo do canal: na fila -> entregue -> não confirmada.
    await expect(panel.getByText('Mensagem · entregue')).toHaveCount(1);
    await expect(panel.getByText('Mensagem · não confirmada')).toHaveCount(1);
  });

  test('F2b - com tool_use_id: id que o spool nunca mostra vira "não confirmada" perto dos 60 s; id visto pelo hook observe segue "Entregue"', async ({
    launch,
  }) => {
    test.slow();
    const { page, sandbox, panel, feeder } = await openLeadBackend(launch);
    const LOST = 'Mensagem A: use o esquema de pedidos versão 2.';
    const SEEN = 'Mensagem B: rode as migrations antes dos testes.';
    // Um id no formato do contrato que nenhuma linha do spool tem.
    const FAKE_ID = 'toolu_01QA101IdQueOSpoolNuncaMostra';

    // B primeiro: entregue no PreToolUse real do alvo, e o hook `observe` grava a mesma chamada no spool.
    await sendMessage(panel, page, SEEN);
    const real = payload(sandbox, {});
    const second = await runCtl(sandbox, real);
    expect(second.code).toBe(0);
    expectDelivered(second.stdout, SEEN);
    expect(await runObserve(sandbox, real)).toBe(0);
    await expect(message(panel, SEEN)).toContainText(/Entregue às \d\d:\d\d/);

    // A depois (o prazo de A acaba DEPOIS do de B): entregue presa a um id que o spool não tem.
    await sendMessage(panel, page, LOST);
    const lostStarted = Date.now();
    const first = await runCtl(sandbox, payload(sandbox, { tool_use_id: FAKE_ID }));
    expect(first.code).toBe(0);
    expectDelivered(first.stdout, LOST);
    await expect(message(panel, LOST)).toContainText(/Entregue às \d\d:\d\d/);
    // O spool segue avançando com os ids da própria sessão (nenhum é o de A).
    await feeder.playTo(AT.nextTool + 2);

    // A vira "não confirmada" quando o prazo de 60 s acaba (espera pelo ESTADO, até 90 s).
    await expect(message(panel, LOST)).toContainText(UNCONFIRMED, { timeout: 90_000 });
    const lostAfter = Date.now() - lostStarted;
    test
      .info()
      .annotations.push({ type: 'ms até A "não confirmada"', description: String(lostAfter) });
    expect(lostAfter, 'não antes do prazo de 60 s').toBeGreaterThanOrEqual(59_000);
    await expect(
      message(panel, LOST).getByRole('button', { name: 'Mandar de novo' }),
    ).toBeVisible();

    // B, cuja chamada o spool mostra, continua "Entregue" já passado o prazo dela (entregue antes de A).
    await expect(message(panel, SEEN)).toContainText(/Entregue às \d\d:\d\d/);
    await expect(message(panel, SEEN)).not.toContainText(UNCONFIRMED);
    await panel.getByRole('button', { name: /^Suas ações/ }).click();
    // Uma linha por passo do canal: as duas foram entregues; só A ficou "não confirmada".
    await expect(panel.getByText('Mensagem · entregue')).toHaveCount(2);
    await expect(panel.getByText('Mensagem · não confirmada')).toHaveCount(1);
  });
});
