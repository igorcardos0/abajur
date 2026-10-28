// F4 (PLANO §13, fluxo 4; estratégia §4.4, variante B): novo projeto hospedado, até o limite que o app permite testar.
//
// LIMITE REAL (achado QA-211): o host da sessão é um `utilityProcess` que carrega o SDK real do Claude Code, e o app não
// tem gancho de teste (variável de ambiente, transporte injetável ou SDK falso) para trocá-lo por um roteiro. Sem isso não
// há como fazer o TechLead perguntar (`AskUserQuestion`), propor o plano (`ExitPlanMode`) nem pedir permissão (`Bash`):
// os passos 8 a 13 e 14 a 17 da estratégia (cartões de pergunta e de permissão, trava de 700 ms, regra de sessão, canal
// seguro, expiração) ficam `test.fixme` com este achado. O que o app deixa testar está coberto abaixo: formulário,
// validações, token de pasta, pré-voo, criação da sessão hospedada, console, "Not logged in" com `CLAUDE_CONFIG_DIR` vazio
// (o SDK sobe sem credencial, não fala com nenhum serviço) e Interromper/Parar sessão com o diálogo C8.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { waitForRuntime } from '../../helpers/app.ts';
import { stubDialogs, type DialogStub } from '../../helpers/dialogs.ts';
import { expect, test } from '../../helpers/fixtures.ts';
import type { AppHandle } from '../../helpers/launch.ts';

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

  test('F4 - começar no modo Padrão cria a sessão hospedada sem diálogo e abre o console; sem login o SDK diz "Not logged in"', async ({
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
    await expect(page.getByText(/Not logged in/i).first()).toBeVisible({ timeout: 60_000 });
  });

  // QA-211: sem gancho para um SDK de roteiro no host de sessões, os cartões não são alcançáveis.
  for (const [step, title] of [
    ['8-9', 'pergunta do TechLead (AskUserQuestion) respondida no app'],
    ['10', 'plano proposto (ExitPlanMode): aprovar e pedir mudanças'],
    ['11-13', 'cartão de permissão: trava de 700 ms, aprovar uma vez, para a sessão (C1) e negar'],
    [
      '14-17',
      'canal seguro das respostas, expiração em 30 min e fechar o app com pedidos pendentes',
    ],
  ] as const) {
    test.fixme(
      `F4 - passos ${step}: ${title}`,
      {
        annotation: {
          type: 'fixme',
          description:
            'QA-211: o host de sessões (utilityProcess + SDK real) não tem gancho de teste; pedido GT-14 em docs/techlead/pedidos/O3-QA-01.md',
        },
      },
      async () => {
        // Bloqueado por QA-211: o passo precisa de um SDK de roteiro no host de sessões (não existe).
      },
    );
  }
});
