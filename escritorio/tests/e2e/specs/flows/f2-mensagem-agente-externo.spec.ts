// F2 (PLANO §13, fluxo 2; estratégia §4.2, variante B): mensagem a um agente externo.
//
// Servidor de controle REAL (named pipe + chave, criados pelo app dentro do sandbox) e o `escritorio-hook-ctl.exe` de
// produção, lançado como processo filho com o `escritorio-hook.json` que o próprio instalador do app escreve ao lado dele
// (pasta de binários COPIADA para o sandbox; nada é instalado em `~/.claude`). Nenhuma sessão do Claude Code é usada: o
// stdin do hook é o `PreToolUse` gravado na fixture `produto-medio` (índice 1709, `Read` do lead-backend).
//
// O PreToolUse da fixture pertence à sessão `bc02836f-...`; a mensagem é ligada ao agente `aef0bb7bda2e07cc6`.
import {
  agentPanel,
  agentRow,
  callIpcOk,
  openSessionFromBuilding,
  waitForRuntime,
} from '../../helpers/app.ts';
import { stubDialogs } from '../../helpers/dialogs.ts';
import { createFeeder, type Feeder } from '../../helpers/feed.ts';
import { recordedPayload, runCtl } from '../../helpers/ctl.ts';
import { installHooksBinCopy } from '../../helpers/hooks-bin.ts';
import { expect, test, type LaunchFunction } from '../../helpers/fixtures.ts';
import type { Sandbox } from '../../helpers/sandbox.ts';

const PROJECT = 'bistro-pedidos';
const SESSION = 'bc02836f-bc15-4a94-844c-19abeea3f77c';
const LEAD_BACKEND = 'aef0bb7bda2e07cc6';
const TEXT = 'Use o componente Card do shadcn nas telas de pedido.';
/** Índice do `Read` seguinte à escrita (o próximo `tool_start` do alvo) e do último evento antes dele. */
const AT = { beforeNextTool: 1706, nextTool: 1709 } as const;

/** The recorded PreToolUse payload of the fixture event `index`, moved into the sandbox. */
function preToolUse(
  sandbox: Sandbox,
  index: number,
  overrides: Record<string, unknown> = {},
): string {
  return recordedPayload(sandbox, 'produto-medio', index, overrides);
}

/** Code points a delivered block must never carry: C0/C1 controls (except tab and line breaks), bidi and zero-width. */
function forbiddenCharacters(text: string): string[] {
  const bad: string[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const control =
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      (code >= 0x7f && code <= 0x9f);
    const invisible =
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069);
    if (control || invisible) bad.push(`U+${code.toString(16).toUpperCase().padStart(4, '0')}`);
  }
  return bad;
}

test.describe('F2: mensagem a um agente externo', () => {
  test.beforeEach(() => {
    test.setTimeout(120_000);
  });

  test('F2 - mensagem fica "Na fila" e chega no próximo passo de ferramenta do alvo', async ({
    launch,
  }) => {
    let feeder: Feeder | undefined;
    const desktop = await launch({
      beforeLaunch: async (sandbox) => {
        // Binários de produção (cópia no sandbox) e a primeira metade da sessão.
        await installHooksBinCopy(sandbox);
        feeder = createFeeder(sandbox, 'produto-medio', { rebase: 'now' });
        await feeder.playTo(AT.beforeNextTool);
      },
    });
    const { page, sandbox } = desktop;
    await waitForRuntime(page, { control: true });
    // O instalador do app grava o `escritorio-hook.json` ao lado do executável (a porta de produção do cliente).
    // A confirmação do Windows é substituída pelo stub (Playwright não clica em diálogo Win32): responde "Instalar".
    const dialogs = await stubDialogs(desktop.app, { messageBox: 'confirm' });
    const installed = await callIpcOk<{ outcome: string }>(page, 'installHooks', {});
    expect(installed.outcome).toBe('installed');
    expect(await dialogs.calls()).toHaveLength(1);

    await openSessionFromBuilding(page, PROJECT);
    await agentRow(page, 'Lead de Backend').click();
    const panel = agentPanel(page, 'Lead de Backend');
    await expect(panel).toBeVisible();

    // Passo 1: o campo abre vazio, com o foco, o contador e o aviso.
    await panel.getByRole('button', { name: 'Mandar mensagem' }).click();
    const field = panel.getByRole('textbox', { name: 'Mensagem para Lead de Backend' });
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('');
    await expect(panel.getByText('0 / 8.000')).toBeVisible();
    await expect(panel.getByText('Chega na próxima ação do agente.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Mandar', exact: true })).toHaveAttribute(
      'aria-disabled',
      'true',
    );

    // Passo 2: digita e envia com Ctrl+Enter.
    await field.fill(TEXT);
    await expect(panel.getByText('52 / 8.000')).toBeVisible();
    await page.keyboard.press('Control+Enter');
    await expect(panel.getByText('Na fila')).toBeVisible();
    await expect(panel.getByRole('region', { name: 'Mensagens' }).getByText(TEXT)).toBeVisible();
    await panel.getByRole('button', { name: 'Suas ações (1)' }).click();
    await expect(panel.getByText('Mensagem · na fila')).toBeVisible();

    // Passo 4 (B): o hook de controle do alvo recebe a mensagem UMA vez, no formato exato do contrato.
    const pre = preToolUse(sandbox, AT.nextTool);
    const first = await runCtl(sandbox, pre);
    expect(first.code).toBe(0);
    expect(first.stderr).toBe('');
    const output = JSON.parse(first.stdout) as {
      hookSpecificOutput: { hookEventName: string; additionalContext: string };
    };
    expect(Object.keys(output)).toEqual(['hookSpecificOutput']);
    expect(output.hookSpecificOutput.hookEventName).toBe('PreToolUse');
    const context = output.hookSpecificOutput.additionalContext;
    expect(context.length).toBeLessThanOrEqual(9000);
    // C-14 (f112703, `message-block.ts` MESSAGE_LABEL): o rótulo passou a ser "via Abajur"; o antigo não aparece mais.
    expect(context).toContain('[Mensagem do usuário via Abajur · id ');
    expect(context).not.toContain('Mensagem do usuário via Escritório');
    expect(context).toContain(TEXT);
    // Sem controles C0/C1, bidi nem largura zero (SR-036), exceto quebra de linha e tabulação.
    expect(forbiddenCharacters(context)).toEqual([]);
    // Entrega única; outro agente nunca recebe (SR-034).
    expect((await runCtl(sandbox, pre)).stdout).toBe('');
    const other = await runCtl(
      sandbox,
      preToolUse(sandbox, AT.nextTool, { agent_id: 'a0000000000000000' }),
    );
    expect(other.stdout).toBe('');

    // Passo 3: o evento seguinte do alvo chega ao spool e a mensagem vira "Entregue".
    const live = feeder;
    if (live === undefined) throw new Error('feeder was not created');
    await live.playTo(AT.nextTool + 2);
    // Aparece na seção "Mensagens" e na linha de "Suas ações".
    await expect(panel.getByText(/Entregue às \d\d:\d\d/)).toHaveCount(2);
    await expect(panel.getByText('Mensagem · entregue')).toBeVisible();
    expect(SESSION).toBe(live.fixture.sessionId);
    expect(LEAD_BACKEND).toBe(live.fixture.events[AT.nextTool]?.agent_id);
  });

  /** Abre a sessão no meio, seleciona o Lead de Backend e abre o campo de mensagem. */
  async function openComposer(launch: LaunchFunction) {
    const desktop = await launch({
      beforeLaunch: async (sandbox) => {
        await createFeeder(sandbox, 'produto-medio', { rebase: 'now' }).playTo(AT.beforeNextTool);
      },
    });
    const { page } = desktop;
    await waitForRuntime(page);
    await openSessionFromBuilding(page, PROJECT);
    await agentRow(page, 'Lead de Backend').click();
    const panel = agentPanel(page, 'Lead de Backend');
    await panel.getByRole('button', { name: 'Mandar mensagem' }).click();
    const field = panel.getByRole('textbox', { name: 'Mensagem para Lead de Backend' });
    await expect(field).toBeFocused();
    return { page, panel, field };
  }

  test('F2 - limite de 8.000 caracteres: 8.000 envia, 8.001 não', async ({ launch }) => {
    const { panel, field } = await openComposer(launch);
    const send = panel.getByRole('button', { name: 'Mandar', exact: true });

    await field.fill('a'.repeat(8000));
    await expect(panel.getByText('8.000 / 8.000').first()).toBeVisible();
    await expect(send).not.toHaveAttribute('aria-disabled', 'true');
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');

    await field.fill('a'.repeat(8001));
    await expect(send).toHaveAttribute('aria-disabled', 'true');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    // O aviso aparece também numa região viva só para leitor de tela: o visível é o primeiro.
    await expect(
      panel.getByText('Passou de 8.000 caracteres. Encurte para mandar.').first(),
    ).toBeVisible();
  });

  test('F2 - Esc com rascunho pergunta antes de descartar e o rascunho não vai para o storage do navegador', async ({
    launch,
  }) => {
    const { page, panel, field } = await openComposer(launch);
    const draft = 'rascunho-unico-f2-sr113';
    await field.fill(draft);
    await page.keyboard.press('Escape');
    await expect(panel.getByText('Descartar o rascunho?')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Descartar' })).toBeVisible();
    await panel.getByRole('button', { name: 'Continuar escrevendo' }).click();
    await expect(field).toHaveValue(draft);

    // SR-113: nem localStorage, nem sessionStorage, nem IndexedDB guardam o rascunho.
    const leaked = await page.evaluate(async (needle) => {
      const text = (store: Storage): string =>
        JSON.stringify(Object.fromEntries(Object.entries(store)));
      let found = text(localStorage).includes(needle) || text(sessionStorage).includes(needle);
      if (typeof indexedDB.databases === 'function') {
        for (const info of await indexedDB.databases()) {
          if (info.name?.includes(needle) === true) found = true;
        }
      }
      return found;
    }, draft);
    expect(leaked).toBe(false);

    await page.keyboard.press('Escape');
    await panel.getByRole('button', { name: 'Descartar' }).click();
    await expect(field).toBeHidden();
  });
});
