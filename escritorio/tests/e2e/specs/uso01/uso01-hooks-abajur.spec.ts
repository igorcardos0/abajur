// USO-01 e USO-12 de ponta a ponta (QA-REV-USO.1, Frente C): o app do sandbox lendo o `<home>\.abajur` que os hooks
// gravam desde a correção f112703.
//
//   C1  instalar pelo app: escritorio-hook.json aponta para <home>\.abajur, DACL protegida, status "instalado".
//   C2  o hook observe DO SANDBOX (produção, rodando dentro do pacote MSIX quando a suíte roda a partir do Claude Desktop)
//       com uma sessão nova: aparece no Prédio com o título do prompt, TechLead na mesa dele, sem "Visitante".
//   C3  migração da atualização: config antigo em <localappdata>\Escritorio -> reescrito para o .abajur, `rewritten` no
//       hooks.jsonl, chave migrada (os arquivos antigos ficam), status não "Adulterado", settings.json com o mesmo sha.
//   C4  USO-12: hooks instalados e escritorio-hook.json apagado -> o app regenera e o hook grava de novo.
//   C5  importação do LocalCache dos pacotes MSIX, só leitura: a sessão aparece uma vez, sem duplicar no reinício, e os
//       arquivos (inclusive o de 0 byte) ficam com nome, tamanho, mtime e sha iguais.
//   C6  falha visível: com o config apagado o hook registra `config-absent` e Configurações -> Hooks mostra o aviso com o
//       motivo; quando o hook volta a gravar, o aviso some.
//   C7  controle pela chave nova (<home>\.abajur\control\ctl.key): mensagem entregue e pausa segurando/liberando. Guarda:
//       com o pipe por usuário ocupado pelo Abajur de produção (`pipe-in-use`) o caso é pulado ANTES de ligar o cliente.
//
// Todo título começa com @uso01 (o outro sub do QA exclui este spec com --grep-invert @uso01).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { Page } from '@playwright/test';

import {
  agentList,
  agentPanel,
  agentRow,
  callIpcOk,
  connectionState,
  listSessions,
  openSessionFromBuilding,
  sessionCardLink,
  waitForRuntime,
} from '../../helpers/app.ts';
import { recordedPayload, runCtl, startCtl } from '../../helpers/ctl.ts';
import { stubDialogs } from '../../helpers/dialogs.ts';
import { createFeeder, type Feeder } from '../../helpers/feed.ts';
import { installHooksBinCopy } from '../../helpers/hooks-bin.ts';
import { expect, test } from '../../helpers/fixtures.ts';
import { REPO_ROOT } from '../../helpers/paths.ts';
import type { Sandbox } from '../../helpers/sandbox.ts';
import {
  abajurDir,
  aclOf,
  controlLog,
  diagCodes,
  hookConfigPath,
  hooksLog,
  icacls,
  newSession,
  prepareInstalledWithoutConfig,
  prepareOldVersion,
  productionAbajurPids,
  randomUUID,
  readHookConfig,
  runObserve,
  runSession,
  samePath,
  sha256,
  stampTree,
} from '../../helpers/uso01.ts';
import {
  loadFixture,
  rebaseShiftMs,
  spoolFileFor,
  spoolLinesBetween,
} from '../../../fixtures/qa/to-spool.ts';

const EVIDENCE = path.join(REPO_ROOT, 'docs', 'qa', 'evidencias', 'rev-uso-2026-10-29', 'uso01');
const MSIX_PACKAGE = 'Claude_pzs8sxrjxfjjc';

interface HooksStatus {
  readonly state: 'installed' | 'not_installed' | 'outdated' | 'broken';
  readonly issues: readonly string[];
  readonly failures?: readonly { readonly hook: string; readonly reason: string }[];
}

async function installThroughTheApp(
  page: Page,
  app: Parameters<typeof stubDialogs>[0],
): Promise<void> {
  const dialogs = await stubDialogs(app, { messageBox: 'confirm' });
  const installed = await callIpcOk<{ outcome: string }>(page, 'installHooks', {});
  expect(installed.outcome).toBe('installed');
  // A confirmação C5 passou pelo stub (nenhum diálogo real).
  expect((await dialogs.calls()).map((call) => call.api)).toEqual(['showMessageBox']);
}

/** `beforeLaunch` that only copies the production hook executables into the sandbox. */
async function copyHooks(sandbox: Sandbox): Promise<void> {
  await installHooksBinCopy(sandbox);
}

function hooksStatus(page: Page): Promise<HooksStatus> {
  return callIpcOk<HooksStatus>(page, 'getHooksStatus');
}

function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

/** ACEs of a `D:` SDDL: `{ flags, rights, trustee }`. */
function aces(dacl: string): { flags: string; rights: string; trustee: string }[] {
  return [...dacl.matchAll(/\(([^)]*)\)/g)].map((match) => {
    const parts = (match[1] ?? '').split(';');
    return { flags: parts[1] ?? '', rights: parts[2] ?? '', trustee: parts[5] ?? '' };
  });
}

async function saveEvidence(name: string, text: string): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  await writeFile(path.join(EVIDENCE, name), `${text}\n`);
}

test.describe('USO-01 / USO-12: o app lendo o .abajur dos hooks', () => {
  test.beforeEach(() => {
    test.setTimeout(150_000);
  });

  test('@uso01 C1 - instalar pelo app: config aponta para o .abajur, DACL protegida e status instalado', async ({
    launch,
  }) => {
    const desktop = await launch({ beforeLaunch: copyHooks });
    const { page, sandbox } = desktop;
    await waitForRuntime(page);
    await installThroughTheApp(page, desktop.app);

    const abajur = abajurDir(sandbox);
    const config = readHookConfig(sandbox);
    expect(samePath(config.spool_dir, path.join(abajur, 'spool')), String(config.spool_dir)).toBe(
      true,
    );
    expect(
      samePath(config.key_file, path.join(abajur, 'control', 'ctl.key')),
      String(config.key_file),
    ).toBe(true);
    // Nada do layout antigo no config.
    expect(JSON.stringify(config).toLowerCase()).not.toContain('\\escritorio\\spool');

    // DACL (USO-01-lead-backend.md, ponto 4): .abajur e spool protegidos, só usuário, SYSTEM e Administradores com
    // (OI)(CI)F; control e diag herdam; ctl.key só do usuário e com o rótulo Medium NW+NR.
    const root = await aclOf(abajur);
    const sid = root.userSid;
    const full = (dacl: string): string[] =>
      aces(dacl)
        .map((ace) => `${ace.flags}|${ace.rights}|${ace.trustee}`)
        .sort();
    const explicit = ['OICI|FA|BA', 'OICI|FA|SY', `OICI|FA|${sid}`].sort();
    const inherited = ['OICIID|FA|BA', 'OICIID|FA|SY', `OICIID|FA|${sid}`].sort();
    expect(root.protected).toBe(true);
    expect(full(root.dacl)).toEqual(explicit);
    const spool = await aclOf(path.join(abajur, 'spool'));
    expect(spool.protected).toBe(true);
    expect(full(spool.dacl)).toEqual(explicit);
    for (const name of ['control', 'diag']) {
      const child = await aclOf(path.join(abajur, name));
      expect(child.protected, name).toBe(false);
      expect(full(child.dacl), name).toEqual(inherited);
    }
    const keyFile = path.join(abajur, 'control', 'ctl.key');
    await expect.poll(() => existsSync(keyFile), { timeout: 30_000 }).toBe(true);
    const key = await aclOf(keyFile);
    expect(key.protected).toBe(true);
    expect(full(key.dacl)).toEqual([`|FA|${sid}`]);
    const keyIcacls = await icacls(keyFile);
    expect(keyIcacls).toContain('(NW,NR)');
    // A chave nunca no AppData do sandbox (o layout antigo).
    expect(existsSync(path.join(sandbox.dataDir, 'ctl.key'))).toBe(false);
    const listing = await Promise.all(
      ['', 'spool', 'control', 'diag', path.join('control', 'ctl.key')].map(async (relative) => {
        const target = path.join(abajur, relative);
        const acl = await aclOf(target);
        return `${relative === '' ? '.abajur' : `.abajur\\${relative}`}  protected=${String(acl.protected)}  ${acl.dacl.replaceAll(sid, '<SID do usuário>')}`;
      }),
    );
    await saveEvidence(
      'c1-dacl.txt',
      `${new Date().toISOString()}\n${listing.join('\n')}\nicacls ctl.key: ${keyIcacls.replaceAll(sandbox.root, '<sandbox>')}`,
    );

    expect((await hooksStatus(page)).state).toBe('installed');
    await page.keyboard.press('Control+,');
    await expect(page.getByRole('heading', { level: 1, name: 'Configurações' })).toBeVisible();
    await expect(page.getByText('Instalado e íntegro')).toBeVisible();
  });

  test('@uso01 C2 - o hook observe do sandbox com uma sessão nova: Prédio com o título do prompt e TechLead sem "Visitante"', async ({
    launch,
  }) => {
    const desktop = await launch({ beforeLaunch: copyHooks });
    const { page, sandbox } = desktop;
    await waitForRuntime(page);
    await installThroughTheApp(page, desktop.app);

    const session = newSession(sandbox, 'loja-da-ana', '/techlead loja da Ana com carrinho');
    const runs = await runSession(sandbox, session, [
      'SessionStart',
      'UserPromptSubmit',
      'PreToolUse',
      'PostToolUse',
    ]);
    expect(runs).toEqual(Array.from({ length: 4 }, () => ({ code: 0, stdout: 0 })));
    const spoolFile = path.join(
      abajurDir(sandbox),
      'spool',
      utcDay(),
      `${session.sessionId}.jsonl`,
    );
    expect(readFileSync(spoolFile, 'utf8').trim().split('\n')).toHaveLength(4);
    expect(diagCodes(sandbox, 'observe.jsonl')).toEqual([]);

    // O cartão aparece uma vez, com o título vindo do prompt.
    const card = sessionCardLink(page, session.project);
    await expect(card).toBeVisible();
    await expect(card).toHaveAccessibleName(/Externa/);
    await expect(page.getByRole('link', { name: /^loja-da-ana,/ })).toHaveCount(1);
    // O título da sessão é o primeiro prompt (o cartão o leva no nome acessível, depois do projeto).
    await expect(card).toHaveAccessibleName(
      /^loja-da-ana, \/techlead loja da Ana com carrinho, Externa, Ativa/,
    );
    await page.screenshot({ path: path.join(EVIDENCE, 'c2-predio-sessao.png') });

    await openSessionFromBuilding(page, session.project);
    await expect(agentRow(page, 'TechLead')).toBeVisible();
    await expect(agentList(page).getByText('Visitante')).toHaveCount(0);
    await expect(page.getByText('Esta sessão não usa o /techlead', { exact: false })).toHaveCount(
      0,
    );
    await agentRow(page, 'TechLead').click();
    const panel = agentPanel(page, 'TechLead');
    await expect(panel).toBeVisible();
    await expect(panel.getByText(/Visitante/)).toHaveCount(0);
    await page.screenshot({ path: path.join(EVIDENCE, 'c2-painel-techlead.png') });
    const items = await listSessions(page);
    expect(items.map((item) => item.sessionId)).toEqual([session.sessionId]);
  });

  test('@uso01 C3 - atualização de uma versão antiga: config reescrito, chave migrada e settings.json intacto', async ({
    launch,
  }) => {
    let old: Awaited<ReturnType<typeof prepareOldVersion>> | undefined;
    let oldConfigSha = '';
    const desktop = await launch({
      beforeLaunch: async (sandbox) => {
        await installHooksBinCopy(sandbox);
        old = await prepareOldVersion(sandbox);
        oldConfigSha = sha256(hookConfigPath(sandbox));
        expect(existsSync(abajurDir(sandbox))).toBe(false);
      },
    });
    const { page, sandbox } = desktop;
    if (old === undefined) throw new Error('old version was not prepared');
    const oldKeySha = sha256(old.oldKeyFile);
    await waitForRuntime(page);

    // O config foi reescrito antes do IPC responder.
    const abajur = abajurDir(sandbox);
    expect(sha256(hookConfigPath(sandbox))).not.toBe(oldConfigSha);
    const config = readHookConfig(sandbox);
    expect(samePath(config.spool_dir, path.join(abajur, 'spool'))).toBe(true);
    expect(samePath(config.key_file, path.join(abajur, 'control', 'ctl.key'))).toBe(true);
    expect(hooksLog(sandbox)).toEqual([
      expect.objectContaining({
        event: 'hooks_config_reconcile',
        outcome: 'rewritten',
        previous: 'stale_paths',
      }),
    ]);

    // A chave antiga veio para o .abajur (mesmos 32 bytes); os arquivos antigos ficam onde estavam.
    const newKey = path.join(abajur, 'control', 'ctl.key');
    await expect.poll(() => existsSync(newKey), { timeout: 30_000 }).toBe(true);
    expect(sha256(newKey)).toBe(oldKeySha);
    expect(existsSync(old.oldKeyFile)).toBe(true);
    expect(sha256(old.oldKeyFile)).toBe(oldKeySha);

    // Status e tela: instalado, nunca "Adulterado"; o settings.json é o mesmo byte a byte.
    const status = await hooksStatus(page);
    expect(status.state).toBe('installed');
    expect(status.issues).toEqual([]);
    await page.keyboard.press('Control+,');
    await expect(page.getByText('Instalado e íntegro')).toBeVisible();
    await expect(page.getByText('Adulterado ou quebrado')).toHaveCount(0);
    expect(sha256(sandbox.settingsPath)).toBe(old.settingsSha256);

    // E um hook depois da atualização grava no .abajur (não no spool antigo).
    const session = newSession(sandbox, 'pos-atualizacao', '/techlead depois da atualização');
    expect(await runSession(sandbox, session, ['SessionStart', 'UserPromptSubmit'])).toEqual([
      { code: 0, stdout: 0 },
      { code: 0, stdout: 0 },
    ]);
    expect(existsSync(path.join(abajur, 'spool', utcDay(), `${session.sessionId}.jsonl`))).toBe(
      true,
    );
    expect(existsSync(path.join(sandbox.spoolDir, utcDay(), `${session.sessionId}.jsonl`))).toBe(
      false,
    );
    await expect
      .poll(async () => (await listSessions(page)).map((item) => item.sessionId))
      .toContain(session.sessionId);
  });

  test('@uso01 C4 - USO-12: escritorio-hook.json apagado pela atualização, o app regenera e o hook grava de novo', async ({
    launch,
  }) => {
    let settingsSha = '';
    const desktop = await launch({
      beforeLaunch: async (sandbox) => {
        await installHooksBinCopy(sandbox);
        settingsSha = await prepareInstalledWithoutConfig(sandbox);
        expect(existsSync(hookConfigPath(sandbox))).toBe(false);
      },
    });
    const { page, sandbox } = desktop;
    await waitForRuntime(page);
    expect(existsSync(hookConfigPath(sandbox))).toBe(true);
    const abajur = abajurDir(sandbox);
    expect(samePath(readHookConfig(sandbox).spool_dir, path.join(abajur, 'spool'))).toBe(true);
    expect(hooksLog(sandbox)).toEqual([
      expect.objectContaining({
        event: 'hooks_config_reconcile',
        outcome: 'rewritten',
        previous: 'missing',
      }),
    ]);
    expect(sha256(sandbox.settingsPath)).toBe(settingsSha);
    expect((await hooksStatus(page)).state).toBe('installed');

    const session = newSession(sandbox, 'depois-do-reparo', '/techlead sem reparar nada');
    expect(
      await runSession(sandbox, session, ['SessionStart', 'UserPromptSubmit', 'PreToolUse']),
    ).toEqual(Array.from({ length: 3 }, () => ({ code: 0, stdout: 0 })));
    expect(diagCodes(sandbox, 'observe.jsonl')).toEqual([]);
    await expect(sessionCardLink(page, session.project)).toBeVisible();
    await expect
      .poll(
        async () =>
          (await listSessions(page)).find((item) => item.sessionId === session.sessionId)
            ?.eventCount,
      )
      .toBe(3);
  });

  test('@uso01 C5 - importação do LocalCache do pacote MSIX: só leitura, uma vez, sem duplicar no reinício', async ({
    launch,
  }) => {
    const fixture = loadFixture('landing-pequena');
    const upTo = 68;
    let msixSpool = '';
    let expectedLines = 0;
    let zeroByte = '';
    let before: ReturnType<typeof stampTree> = [];
    const first = await launch({
      beforeLaunch: (sandbox) => {
        const msixData = path.join(
          sandbox.localAppData,
          'Packages',
          MSIX_PACKAGE,
          'LocalCache',
          'Local',
          'Escritorio',
        );
        msixSpool = path.join(msixData, 'spool');
        const shift = rebaseShiftMs(fixture, Date.now(), 120_000, upTo);
        const file = spoolFileFor(msixData, fixture, shift);
        const lines = spoolLinesBetween(fixture, sandbox.claudeConfigDir, 0, upTo, shift);
        expectedLines = lines.length;
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
        zeroByte = path.join(path.dirname(file), `${randomUUID()}.jsonl`);
        writeFileSync(zeroByte, '');
        before = stampTree(msixSpool);
      },
    });
    expect(before).toHaveLength(2);
    expect(before.map((entry) => entry.size)).toContain(0);
    await waitForRuntime(first.page);
    await expect(sessionCardLink(first.page, 'cafe-aurora')).toBeVisible();
    await expect(first.page.getByRole('link', { name: /^cafe-aurora,/ })).toHaveCount(1);
    await expect
      .poll(async () =>
        (await listSessions(first.page)).map((item) => [item.sessionId, item.eventCount]),
      )
      .toEqual([[fixture.sessionId, expectedLines]]);
    expect(stampTree(msixSpool)).toEqual(before);
    await first.closeKeepingData();
    expect(stampTree(msixSpool)).toEqual(before);

    const second = await launch({ sandbox: first.sandbox });
    await waitForRuntime(second.page);
    await expect(sessionCardLink(second.page, 'cafe-aurora')).toBeVisible();
    await expect(second.page.getByRole('link', { name: /^cafe-aurora,/ })).toHaveCount(1);
    await expect
      .poll(async () =>
        (await listSessions(second.page)).map((item) => [item.sessionId, item.eventCount]),
      )
      .toEqual([[fixture.sessionId, expectedLines]]);
    // Nada apagado, renomeado ou tocado (nome, tamanho, mtime e sha), inclusive o arquivo de 0 byte.
    expect(stampTree(msixSpool)).toEqual(before);
    expect(existsSync(zeroByte)).toBe(true);
  });

  test('@uso01 C6 - falha visível: config apagado -> aviso com o motivo em Configurações > Hooks; o hook volta e o aviso some', async ({
    launch,
  }) => {
    const desktop = await launch({ beforeLaunch: copyHooks });
    const { page, sandbox } = desktop;
    await waitForRuntime(page);
    await installThroughTheApp(page, desktop.app);

    // O hook falha: o config sumiu depois de o app abrir (o que a atualização fazia antes do USO-12).
    const configBytes = readFileSync(hookConfigPath(sandbox));
    rmSync(hookConfigPath(sandbox));
    const session = newSession(sandbox, 'hooks-falhando', '/techlead hooks falhando');
    expect(
      await runObserve(sandbox, session.payloads.UserPromptSubmit, session.projectDir),
    ).toEqual({
      code: 0,
      stdout: 0,
    });
    expect(diagCodes(sandbox, 'observe.jsonl')).toEqual(['config-absent']);
    expect((await hooksStatus(page)).failures).toEqual([
      expect.objectContaining({ hook: 'observe', reason: 'config_missing' }),
    ]);

    await page.keyboard.press('Control+,');
    await expect(page.getByRole('heading', { level: 1, name: 'Configurações' })).toBeVisible();
    const strip = page
      .getByText('Os hooks não estão gravando os eventos das sessões.')
      .locator('xpath=ancestor::*[@data-tone="danger"][1]');
    await expect(strip).toBeVisible();
    await expect(strip).toContainText('A configuração dos hooks não está no lugar.');
    await expect(strip).toContainText(/1 falha/);
    await strip.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(EVIDENCE, 'c6-hooks-aviso.png') });

    // O config volta (os mesmos bytes, o manifesto confere) e o hook grava de novo: o diagnóstico ativo é arquivado.
    writeFileSync(hookConfigPath(sandbox), configBytes);
    expect(await runObserve(sandbox, session.payloads.PreToolUse, session.projectDir)).toEqual({
      code: 0,
      stdout: 0,
    });
    expect(diagCodes(sandbox, 'observe.jsonl')).toEqual([]);
    expect(diagCodes(sandbox, 'observe.resolved.jsonl')).toEqual(['config-absent']);
    await page.getByRole('button', { name: 'Verificar agora' }).click();
    await expect(page.getByText('Os hooks não estão gravando os eventos das sessões.')).toHaveCount(
      0,
    );
    await expect(page.getByText('Instalado e íntegro')).toBeVisible();
    expect((await hooksStatus(page)).failures ?? []).toEqual([]);
    await page.screenshot({ path: path.join(EVIDENCE, 'c6-hooks-ok.png') });
  });

  test('@uso01 C7 - controle pela chave do .abajur: mensagem entregue e pausa segurando e liberando', async ({
    launch,
  }) => {
    const AT_PAUSE = 1924;
    const UI_NEXT_TOOL = 1936;
    const OTHER_AGENT_TOOL = 1927;
    const TEXT = 'Confira o contraste do botão principal.';
    let feeder: Feeder | undefined;
    const desktop = await launch({
      beforeLaunch: async (sandbox: Sandbox) => {
        await installHooksBinCopy(sandbox);
        feeder = createFeeder(sandbox, 'produto-medio', {
          rebase: 'now',
          anchorIndex: AT_PAUSE,
          endedAgoMs: 5_000,
        });
        await feeder.playTo(AT_PAUSE);
      },
    });
    const { page, sandbox } = desktop;
    await waitForRuntime(page);

    // Guarda ANTES de ligar o cliente: o pipe é por usuário; com o Abajur de produção aberto o servidor do sandbox fica
    // `down` com `pipe-in-use` e o cliente iria ao pipe REAL do usuário.
    const control = await expect
      .poll(
        async () => {
          const state = await connectionState(page);
          if (state.controlServer === 'up') return 'up';
          return controlLog(sandbox).includes('pipe-in-use') ? 'pipe-in-use' : 'waiting';
        },
        { timeout: 45_000 },
      )
      .not.toBe('waiting')
      .then(async () =>
        (await connectionState(page)).controlServer === 'up' ? 'up' : 'pipe-in-use',
      );
    const production = await productionAbajurPids();
    const pipeLine = controlLog(sandbox)
      .split('\n')
      .find((line) => line.includes('pipe-in-use'));
    await saveEvidence(
      'c7-guarda.txt',
      `${new Date().toISOString()} controlServer=${control} producao=[${production.join(',')}] ` +
        `control.jsonl: ${pipeLine ?? '(sem pipe-in-use)'}`,
    );
    test.skip(control !== 'up', 'pipe do app de produção aberto');
    test.skip(
      production.length > 0,
      'pipe do app de produção aberto (processo do Abajur de produção encontrado)',
    );

    await installThroughTheApp(page, desktop.app);
    const abajur = abajurDir(sandbox);
    expect(
      samePath(readHookConfig(sandbox).key_file, path.join(abajur, 'control', 'ctl.key')),
    ).toBe(true);
    expect(existsSync(path.join(abajur, 'control', 'ctl.key'))).toBe(true);
    // Só existe a chave do .abajur: o cliente não tem outra para ler.
    expect(existsSync(path.join(sandbox.dataDir, 'ctl.key'))).toBe(false);
    if (feeder === undefined) throw new Error('feeder was not created');
    await openSessionFromBuilding(page, 'bistro-pedidos');
    await agentRow(page, 'UI').click();
    const panel = agentPanel(page, 'UI');
    await expect(panel).toBeVisible();

    // Mensagem: fica na fila e o próximo PreToolUse do UI a recebe uma vez.
    await panel.getByRole('button', { name: 'Mandar mensagem para UI' }).click();
    await panel.getByRole('textbox', { name: 'Mensagem para UI' }).fill(TEXT);
    await page.keyboard.press('Control+Enter');
    await expect(panel.getByText('Na fila')).toBeVisible();
    const delivered = await runCtl(
      sandbox,
      recordedPayload(sandbox, 'produto-medio', UI_NEXT_TOOL),
    );
    expect(delivered.code).toBe(0);
    const output = JSON.parse(delivered.stdout) as {
      hookSpecificOutput: { hookEventName: string; additionalContext: string };
    };
    expect(output.hookSpecificOutput.hookEventName).toBe('PreToolUse');
    expect(output.hookSpecificOutput.additionalContext).toContain(TEXT);

    // Pausa: o hook do UI fica retido até retomar.
    await panel.getByRole('button', { name: 'Pausar UI' }).click();
    await expect(panel.getByRole('timer')).toContainText(/Pausado/);
    const held = startCtl(sandbox, recordedPayload(sandbox, 'produto-medio', UI_NEXT_TOOL));
    // O hook de outro agente termina na hora (o servidor responde) enquanto o do UI continua retido (como no F3).
    const other = await runCtl(
      sandbox,
      recordedPayload(sandbox, 'produto-medio', OTHER_AGENT_TOOL),
    );
    expect(other).toMatchObject({ code: 0, stdout: '', stderr: '' });
    expect(held.exited()).toBe(false);
    await panel.getByRole('button', { name: 'Retomar UI' }).click();
    await expect(page.getByText('Retomado.')).toBeVisible();
    expect(await held.done).toMatchObject({ code: 0, stdout: '', stderr: '' });
    expect(diagCodes(sandbox, 'ctl.jsonl')).toEqual([]);
  });
});
