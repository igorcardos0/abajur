// QA-REV-USO.2 — USO-05 (permissões que deixam usar) e USO-06 (pré-voo), no app real com o SDK de roteiro.
// Correções: f112703 (regra de pasta `Edit(<pasta>/**)`, C1 com o que a regra cobre, pré-voo com `otherSettings`),
// 4aa9f85 (Bash/PowerShell: só comando exato de um leitor da allowlist) e e09c29a (git fora; allowlist de opções por
// programa; `.gitattributes` sem regra). O SDK de roteiro aplica a regra da sessão como o CLI 2.1.310 (scripted-sdk.ts:
// `editRuleCovers`, `commandRuleCovers`, `readRuleCovers`), então "não pede de novo" é o que o roteiro faria com o CLI real.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../../helpers/fixtures.ts';
import {
  bash,
  card,
  expectScriptResult,
  hostedScript,
  launchHosted,
  said,
  sessionEvents,
  toolCall,
  waitForPending,
} from '../../helpers/hosted-script.ts';
import { evidence, hostedSessionWith, startHosted } from '../../helpers/uso-hosted.ts';

const WRITE_TITLE = 'O Write quer criar ou substituir um arquivo';
const BASH_TITLE = 'O Bash quer rodar um comando';
const RULE_RESULT = 'Permitido pela regra da sessão (roteiro).';
const APPROVED = 'Aprovado; o roteiro de teste não executa comandos.';

/** The buttons of a permission card, waiting for the 700 ms lock to end (the card is scrolled into view first). */
async function ready(cardLocator: Locator): Promise<{
  once: Locator;
  session: Locator;
  deny: Locator;
}> {
  const once = cardLocator.getByRole('button', { name: 'Aprovar só desta vez' });
  await once.scrollIntoViewIfNeeded();
  await expect(once).not.toHaveAttribute('aria-disabled', 'true');
  return {
    once,
    session: cardLocator.getByRole('button', { name: 'Aprovar para esta sessão' }),
    deny: cardLocator.getByRole('button', { name: 'Negar', exact: true }),
  };
}

/** A card with only the two answers ("Aprovar só desta vez" and "Negar"), approved once. */
async function twoButtonsApproveOnce(
  page: Page,
  cardLocator: Locator,
  sessionId: string,
  toolUseId: string,
): Promise<void> {
  const { once, session, deny } = await ready(cardLocator);
  await expect(session).toHaveCount(0);
  await expect(deny).toBeVisible();
  await expect(cardLocator.getByText(/permite .* sem perguntar de novo/)).toHaveCount(0);
  await once.click();
  await expect(cardLocator).toContainText(/Aprovado uma vez às \d\d:\d\d/);
  await expectScriptResult(page, sessionId, toolUseId, { error: false, content: APPROVED });
}

test.describe('USO-05: permissões das sessões hospedadas', () => {
  test.beforeEach(() => {
    test.setTimeout(180_000);
  });

  test('USO-05 a: Write dentro da pasta oferece a regra da pasta (C1 diz o que cobre) e o 2º Write não pede; .git, .claude e .gitattributes continuam com 2 botões', async ({
    launch,
  }) => {
    const s = await hostedSessionWith(launch, (sandbox) => {
      const cwd = path.join(sandbox.projectsDir, 'loja');
      const write = (id: string, file: string, after: string) =>
        toolCall(
          id,
          'Write',
          { file_path: path.join(cwd, file), content: 'x' },
          { afterAllow: after },
        );
      return [
        write('uso05_git', path.join('.git', 'config'), 'Config do git.'),
        write('uso05_claude', path.join('.claude', 'settings.json'), 'Settings do projeto.'),
        write('uso05_attr', '.gitattributes', 'Atributos do git.'),
        write('uso05_index', 'index.html', 'Página criada.'),
        write('uso05_css', path.join('css', 'site.css'), 'Estilo criado.'),
        write('uso05_git_2', path.join('.git', 'config'), 'Config do git de novo.'),
      ];
    });
    const { page, sessionId, dialogs, cwd } = s;
    const writes = card(page, WRITE_TITLE);

    // 1-3. Os arquivos que o CLI protege (e o .gitattributes, que o host protege): sem regra de sessão.
    for (const [index, id] of ['uso05_git', 'uso05_claude', 'uso05_attr'].entries()) {
      await expect(writes.nth(index)).toBeVisible({ timeout: 60_000 });
      await twoButtonsApproveOnce(page, writes.nth(index), sessionId, id);
    }

    // 4. Dentro da pasta: 3 respostas, a regra em palavras e o C1 com o alcance da regra.
    const index = writes.nth(3);
    await expect(index).toBeVisible({ timeout: 30_000 });
    await expect(index).toContainText('index.html');
    const { session } = await ready(index);
    await expect(session).toBeVisible();
    await dialogs.setMessageBox('confirm');
    await session.click();
    await expect(index).toContainText(/Aprovado para a sessão às \d\d:\d\d/);
    const c1 = (await dialogs.calls()).filter((call) => call.api === 'showMessageBox');
    expect(c1.map((call) => call.message)).toEqual(['Aprovar Write para o resto da sessão?']);
    expect(c1[0]?.detail).toContain('Regra: Edit(');
    expect(c1[0]?.detail).toContain('Vale para criar e editar arquivos em');
    expect(c1[0]?.detail).toContain('loja');
    expect(c1[0]?.detail).toContain(
      'e nas subpastas. Arquivos sensíveis (.git, .claude, .vscode e outros) continuam pedindo.',
    );
    await expectScriptResult(page, sessionId, 'uso05_index', { error: false, content: APPROVED });

    // 5. O 2º Write na pasta (numa subpasta) passa pela regra: sem cartão.
    await expectScriptResult(page, sessionId, 'uso05_css', { error: false, content: RULE_RESULT });

    // 6. Mesmo com a regra, .git/config pede de novo, com 2 botões.
    await expect(writes).toHaveCount(5, { timeout: 30_000 });
    await twoButtonsApproveOnce(page, writes.nth(4), sessionId, 'uso05_git_2');
    await expect(said(page, 'Fim do roteiro.')).toBeVisible({ timeout: 30_000 });
    const asked = (await sessionEvents(page, sessionId))
      .filter((e) => e.kind === 'permission_request')
      .map((e) => e.tool_use_id);
    expect(asked).toEqual([
      'uso05_git',
      'uso05_claude',
      'uso05_attr',
      'uso05_index',
      'uso05_git_2',
    ]);
    expect(cwd).toContain('loja');
    await evidence(page, 'USO-05-1');
  });

  test('USO-05 b: "ls -la src" ganha a regra do comando exato; o mesmo comando não pede, "ls -la -R src" pede; git, npm, rm e comando composto têm 2 botões', async ({
    launch,
  }) => {
    const s = await hostedSessionWith(launch, [
      bash('uso05_ls', 'ls -la src', { afterAllow: 'Listei src.' }),
      bash('uso05_ls_2', 'ls -la src', { afterAllow: 'Listei src de novo.' }),
      bash('uso05_ls_r', 'ls -la -R src', { afterAllow: 'Listei tudo.' }),
      bash('uso05_git', 'git status'),
      bash('uso05_npm', 'npm run build'),
      bash('uso05_rm', 'rm -rf dist'),
      bash('uso05_composto', 'ls -la; whoami'),
    ]);
    const { page, sessionId, dialogs } = s;
    const cards = card(page, BASH_TITLE);

    const first = cards.nth(0);
    await expect(first).toBeVisible({ timeout: 60_000 });
    const ruleText =
      'Aprovar para esta sessão permite rodar o comando ls -la src sem perguntar de novo, até a sessão terminar.';
    await expect(first.getByText(ruleText, { exact: true })).toBeVisible();
    const { session } = await ready(first);
    await dialogs.setMessageBox('confirm');
    await session.click();
    await expect(first).toContainText(
      /Aprovado para a sessão às \d\d:\d\d · rodar o comando ls -la src/,
    );
    const [c1] = (await dialogs.calls()).filter((call) => call.api === 'showMessageBox');
    expect(c1?.message).toBe('Aprovar Bash para o resto da sessão?');
    expect(c1?.detail).toContain('Regra: Bash(ls -la src)');
    // Regra exata: o C1 não fala em "qualquer argumento" (USO-05-CORR: sem regra de prefixo).
    expect(c1?.detail).not.toMatch(/qualquer argumento|começa com/);
    await expectScriptResult(page, sessionId, 'uso05_ls', { error: false, content: APPROVED });
    await expectScriptResult(page, sessionId, 'uso05_ls_2', { error: false, content: RULE_RESULT });

    // "ls -la -R src" é outro comando: pede (o ls com opções da allowlist ainda oferece a sessão, para ele mesmo).
    const recursive = cards.nth(1);
    await expect(recursive).toBeVisible({ timeout: 30_000 });
    await expect(recursive).toContainText('ls -la -R src');
    const r = await ready(recursive);
    await r.once.click();
    await expect(recursive).toContainText(/Aprovado uma vez às/);
    await expectScriptResult(page, sessionId, 'uso05_ls_r', { error: false, content: APPROVED });

    // Fora da allowlist (git inteiro, quem roda código do projeto, perigoso, composto): só 2 botões.
    for (const [offset, id, command] of [
      [2, 'uso05_git', 'git status'],
      [3, 'uso05_npm', 'npm run build'],
      [4, 'uso05_rm', 'rm -rf dist'],
      [5, 'uso05_composto', 'ls -la; whoami'],
    ] as const) {
      const current = cards.nth(offset);
      await expect(current).toBeVisible({ timeout: 30_000 });
      await expect(current.getByText(command, { exact: true })).toBeVisible();
      await twoButtonsApproveOnce(page, current, sessionId, id);
    }
    await expect(said(page, 'Fim do roteiro.')).toBeVisible({ timeout: 30_000 });
    // Um só diálogo nativo: o C1 do ls.
    expect((await dialogs.calls()).filter((c) => c.api === 'showMessageBox')).toHaveLength(1);
    await evidence(page, 'USO-05-2');
  });

  test('USO-05 c: leituras das pastas do time (time-dev e skills) sem cartão; agents fica de fora por desenho e pede', async ({
    launch,
  }) => {
    const s = await hostedSessionWith(launch, (sandbox) => {
      const config = sandbox.claudeConfigDir;
      for (const file of [
        path.join(config, 'time-dev', 'PROTOCOLO.md'),
        path.join(config, 'time-dev', 'PADROES-TECNICOS.md'),
        path.join(config, 'skills', 'techlead', 'SKILL.md'),
        path.join(config, 'agents', 'lead-qa.md'),
      ]) {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, '# arquivo de teste\n', 'utf8');
      }
      return [
        toolCall('uso05_time', 'Read', {
          file_path: path.join(config, 'time-dev', 'PROTOCOLO.md'),
        }),
        toolCall('uso05_time_glob', 'Glob', {
          pattern: '**/*.md',
          path: path.join(config, 'time-dev'),
        }),
        toolCall('uso05_skill', 'Read', {
          file_path: path.join(config, 'skills', 'techlead', 'SKILL.md'),
        }),
        toolCall('uso05_skills_glob', 'Glob', {
          pattern: '**/SKILL.md',
          path: path.join(config, 'skills'),
        }),
        toolCall('uso05_agents', 'Read', { file_path: path.join(config, 'agents', 'lead-qa.md') }),
      ];
    });
    const { page, sessionId } = s;
    for (const id of ['uso05_time', 'uso05_time_glob', 'uso05_skill', 'uso05_skills_glob']) {
      await expectScriptResult(page, sessionId, id, { error: false, content: RULE_RESULT });
    }
    // agents: read-rules.ts (TEAM_READ_FOLDERS = time-dev, skills) — "never agents: the CLI loads the agent definitions
    // itself". Um Read lá pede, como qualquer leitura fora do projeto.
    const agentsCard = card(page, 'O Read quer rodar');
    await expect(agentsCard).toHaveCount(1, { timeout: 30_000 });
    await expect(agentsCard).toContainText('lead-qa.md');
    await waitForPending(page, 'uso05_agents');
    const asked = (await sessionEvents(page, sessionId))
      .filter((e) => e.kind === 'permission_request')
      .map((e) => e.tool_use_id);
    expect(asked).toEqual(['uso05_agents']);
    await evidence(page, 'USO-05-3');
  });
});

test.describe('USO-06: pré-voo das configurações do projeto', () => {
  test.beforeEach(() => {
    test.setTimeout(120_000);
  });

  test('USO-06: "model": "haiku" não é mais "Hooks (rodam comandos)"; um hook de verdade continua', async ({
    launch,
  }, testInfo) => {
    const { desktop } = await launchHosted(launch, {
      script: hostedScript([]),
      beforeLaunch: (sandbox) => {
        const model = path.join(sandbox.projectsDir, 'com-model', '.claude', 'settings.json');
        mkdirSync(path.dirname(model), { recursive: true });
        writeFileSync(model, '{"model":"haiku"}', 'utf8');
        const hooks = path.join(sandbox.projectsDir, 'com-hook', '.claude', 'settings.json');
        mkdirSync(path.dirname(hooks), { recursive: true });
        writeFileSync(
          hooks,
          JSON.stringify({
            hooks: {
              PreToolUse: [
                { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo pre-voo' }] },
              ],
            },
          }),
          'utf8',
        );
      },
    });
    const preflight = (page: Page): Locator =>
      page.getByRole('group', { name: /Configurações do projeto/ });

    // 1. model → haiku: o formulário mostra o grupo, sem "Hooks (n)"; o C4 diz "Outras configurações: model → haiku".
    let formText = '';
    const first = await startHosted(desktop, {
      project: 'com-model',
      messageBox: 'cancel',
      expectConsole: false,
      beforeStart: async (page) => {
        await expect(preflight(page)).toBeVisible();
        formText = await preflight(page).innerText();
        await page.getByRole('radio', { name: /Carregar as configurações do projeto/ }).check();
      },
    });
    testInfo.annotations.push({ type: 'formulário (model)', description: formText });
    expect(formText).not.toMatch(/Hooks \(\d+\)/);
    const messageBoxes = async () =>
      (await first.dialogs.calls()).filter((call) => call.api === 'showMessageBox');
    await expect.poll(async () => (await messageBoxes()).length).toBe(1);
    const [c4] = await messageBoxes();
    expect(c4?.message).toBe('Carregar as configurações do projeto "com-model"?');
    expect(c4?.detail).toContain('• Hooks (rodam comandos): nenhum');
    expect(c4?.detail).toContain('• Outras configurações: model → haiku');
    testInfo.annotations.push({ type: 'C4 (model)', description: c4?.detail ?? '' });
    // Cancelado: continua no formulário.
    await expect(first.page.getByRole('heading', { level: 1, name: 'Novo projeto' })).toBeVisible();
    await evidence(first.page, 'USO-06-1');

    // 2. Um hook de verdade (`command`) continua como "rodam comandos", no formulário e no C4.
    const hookDir = path.join(desktop.sandbox.projectsDir, 'com-hook');
    await first.dialogs.setOpenDirectory(hookDir);
    const page = first.page;
    await page.getByRole('button', { name: /Escolher pasta|Trocar pasta/ }).click();
    await expect(page.getByText(hookDir, { exact: true })).toBeVisible();
    await expect(preflight(page).getByText('Hooks (1)')).toBeVisible();
    await expect(preflight(page)).toContainText('echo pre-voo');
    await page.getByRole('radio', { name: /Carregar as configurações do projeto/ }).check();
    await page.getByRole('button', { name: 'Começar com o TechLead' }).click();
    await expect.poll(async () => (await messageBoxes()).length).toBe(2);
    const hookC4 = (await messageBoxes())[1];
    expect(hookC4?.detail).toContain('• Hooks (rodam comandos): PreToolUse → echo pre-voo');
    expect(hookC4?.detail).toContain('• Outras configurações: nenhum');
    testInfo.annotations.push({ type: 'C4 (hook)', description: hookC4?.detail ?? '' });
    await evidence(page, 'USO-06-2');
  });
});
