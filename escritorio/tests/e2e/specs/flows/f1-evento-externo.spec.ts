// F1 (PLANO §13, fluxo 1; estratégia §4.1, variante B): um evento externo vira personagem, balão, lista acessível e painel.
//
// Os eventos vêm de tests/fixtures/events/landing-pequena.jsonl por linhas de spool no formato do hook nativo
// (tests/fixtures/qa/to-spool.ts), gravadas na pasta de dados temporária do app e lidas pelo INGESTOR REAL (banco,
// push para a janela). Os marcos são índices do arquivo; as esperas são por estado observável (lista acessível RF-22,
// cartão do prédio, painel), nunca por tempo. A cena é um canvas `aria-hidden`: o que ela mostra é lido na lista.
import {
  agentList,
  agentPanel,
  agentRow,
  callIpcOk,
  openSessionFromBuilding,
  rowCells,
  sessionCardLink,
  waitForRuntime,
} from '../../helpers/app.ts';
import { feedFixture } from '../../helpers/feed.ts';
import { loadFixture } from '../../../fixtures/qa/to-spool.ts';
import { expect, test } from '../../helpers/fixtures.ts';

const PROJECT = 'cafe-aurora';

/** Marcos da fixture `landing-pequena` (estratégia §4.1, conferidos contra o arquivo no teste de pré-condição). */
const AT = {
  session: 1,
  visitor: 4,
  leadDesignReading: 68,
  marcaEditing: 118,
  marcaEnded: 241,
  uiError: 498,
  uiNext: 501,
  secretRead: 675,
  secretCurl: 729,
  end: 1181,
} as const;

test.describe('F1: evento externo -> personagem, balão, lista e painel', () => {
  test('F1 - pré-condição: os marcos da estratégia batem com o arquivo da fixture', () => {
    const fixture = loadFixture('landing-pequena');
    const at = (index: number) => fixture.events[index];
    expect(fixture.events).toHaveLength(1182);
    expect(fixture.sessionId).toBe('171300dd-374b-44b2-841c-2b1951f20769');
    expect(at(0)?.kind).toBe('session_start');
    expect(at(AT.session)?.kind).toBe('prompt');
    expect(at(AT.visitor)?.kind).toBe('agent_start');
    expect(at(AT.visitor)?.agent_type).toBe('general-purpose');
    expect(at(AT.leadDesignReading)?.target).toContain('docs\\techlead\\PLANO.md');
    expect(at(AT.marcaEditing)?.target).toContain('tokens.json');
    expect(at(AT.marcaEnded)?.kind).toBe('agent_end');
    expect(at(AT.uiError)?.kind).toBe('tool_error');
    expect(at(AT.end)?.kind).toBe('session_end');
  });

  test('F1 - prédio vazio, depois o cartão da sessão aparece uma vez e abre o escritório', async ({
    desktop,
  }) => {
    const { page } = desktop;
    await waitForRuntime(page);

    // 1. Prédio vazio (S-02: neste sandbox os hooks não estão instalados).
    expect(page.url()).toBe('app://escritorio/');
    await expect(page.getByRole('heading', { level: 1, name: 'Prédio' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Instale os hooks para começar' }),
    ).toBeVisible();
    // A microcopy usa o plural ICU do pt-BR, em que 0 é "one": "0 sessão ativa" (ver QA-2xx no relatório).
    await expect(
      page.getByRole('img', { name: 'Fachada do prédio: 0 sessão ativa, nenhuma precisa de você' }),
    ).toBeVisible();

    // 2. session_start e prompt chegam pelo spool: um cartão "Externa · Ativa", nada de empty state.
    const feed = await feedFixture(desktop, 'landing-pequena', { upTo: AT.session, rebase: 'now' });
    await expect(sessionCardLink(page, PROJECT)).toBeVisible();
    await expect(sessionCardLink(page, PROJECT)).toHaveAccessibleName(/Externa, Ativa/);
    await expect(page.getByText('1 ativa · ninguém precisa de você · 0 recente')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Instale os hooks para começar' })).toBeHidden();
    await expect(page.getByText('Nova sessão em cafe-aurora.')).toHaveCount(1);
    await expect(
      page.getByRole('img', { name: 'Fachada do prédio: 1 sessão ativa, nenhuma precisa de você' }),
    ).toBeVisible();

    // 3. Abre o cartão: rota, título, abas (sem Console numa sessão externa), cena e lista.
    await openSessionFromBuilding(page, PROJECT);
    const url = new URL(page.url());
    expect(url.pathname).toBe('/sessao/');
    expect(url.searchParams.get('id')).toBe(feed.fixture.sessionId);
    await expect(page).toHaveTitle(/^cafe-aurora/);
    await expect(page.getByRole('tab', { name: 'Escritório' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByRole('tab', { name: 'Métricas' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Console' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Rever' })).toBeVisible();
    await expect(
      page.getByRole('group', {
        name: 'Escritório da sessão cafe-aurora. Use Tab para percorrer os agentes, setas para ir ao mais próximo e Enter para abrir o painel.',
      }),
    ).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Painel da sessão' })).toBeVisible();
    await expect(agentRow(page, 'TechLead')).toBeVisible();
    await expect(agentList(page).getByRole('row')).toHaveCount(2); // cabeçalho + TechLead
  });

  test('F1 - leads chegam e trabalham: lista, ação, painel, relatório, erro e fim da sessão', async ({
    desktop,
  }) => {
    const { page } = desktop;
    await waitForRuntime(page);
    const feed = await feedFixture(desktop, 'landing-pequena', { upTo: AT.session, rebase: 'now' });
    await openSessionFromBuilding(page, PROJECT);

    // 4. Delegou a um visitante (Agent -> general-purpose).
    await feed.playTo(AT.visitor);
    const visitor = agentList(page).getByRole('row', { name: /general-purpose/ });
    await expect(visitor).toBeVisible();
    await expect(agentRow(page, 'TechLead')).toContainText('Delegando a um visitante');

    // 5. O lead de design lê o PLANO: estado e ação do dicionário da lista (<= 60 caracteres).
    await feed.playTo(AT.leadDesignReading);
    const leadDesign = agentRow(page, 'Lead de Design');
    await expect(leadDesign).toBeVisible();
    await expect
      .poll(async () => (await rowCells(leadDesign)).slice(1, 4))
      .toEqual(['Design', 'trabalhando', 'Lendo docs/techlead/PLANO.md']);
    await expect(agentRow(page, 'TechLead')).toContainText('Delegando ao lead-design');

    // 6. Um sub edita o tokens.json; o visitante saiu (entregou o relatório) e vira "Saíram".
    await feed.playTo(AT.marcaEditing);
    const marca = agentRow(page, 'Marca e Artes');
    await expect(marca).toContainText('Editando packages/design-tokens/src/tokens.json');
    await expect(marca).toContainText('trabalhando');
    await expect(page.getByRole('button', { name: 'Saíram (1)' })).toBeVisible();
    await expect(agentList(page).getByRole('row', { name: /general-purpose/ })).toHaveCount(0);

    // 7. Seleciona o sub: o painel abre, o foco vai ao título (nunca a um botão de ação).
    await marca.click();
    const panel = agentPanel(page, 'Marca e Artes');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { level: 2, name: 'Marca e Artes' })).toBeFocused();
    await expect(panel.getByText('design-marca-artes · subagente do Lead de Design')).toBeVisible();
    await expect(panel).toContainText(/Design\s*trabalhando · há /);
    await expect(
      page.getByRole('status').filter({ hasText: 'Selecionado: Marca e Artes' }),
    ).toContainText('Editando packages/design-tokens/src/tokens.json');

    // 8. A tarefa vem do `Agent` do lead, dentro de moldura "conteúdo de fora do app".
    await expect(
      panel.getByRole('figure', { name: 'Briefing do Lead de Design, conteúdo de fora do app' }),
    ).toContainText(
      'Leia e execute o briefing em docs/techlead/tarefas/O1-DS-01.2-design-marca-artes.md',
    );
    await expect(panel.getByText('O1-DS-01.2 Marca e tokens')).toBeVisible();

    // 9. Seções: 9 ferramentas na linha do tempo, 1 arquivo editado e 5 lidos.
    await expect(
      panel.getByRole('heading', { level: 3, name: 'Linha do tempo (9)' }),
    ).toBeVisible();
    await expect(
      panel.getByRole('heading', { level: 3, name: 'Arquivos (1 editados · 5 lidos)' }),
    ).toBeVisible();

    // 10. O sub termina: o painel avisa, os controles somem e o relatório aparece.
    await feed.playTo(AT.marcaEnded);
    await expect(panel.getByText(/Este agente terminou às \d{2}:\d{2}\./)).toBeVisible();
    await expect(
      panel.getByRole('button', { name: /^(Mandar mensagem|Pausar|Parar)/ }),
    ).toHaveCount(0);
    await panel.getByRole('button', { name: 'Relatório' }).click();
    await expect(panel.getByText(/^STATUS: CONCLUIDO/)).toBeVisible();

    // 11. Erro de ferramenta do "UI" (Read de Header.tsx) e a retomada na ferramenta seguinte.
    await feed.playTo(AT.uiError);
    const ui = agentRow(page, 'UI');
    await expect(ui).toContainText('erro');
    await expect(ui).toContainText('Erro no Read');
    await feed.playTo(AT.uiNext);
    await expect(ui).toContainText('trabalhando');

    // 13. Fim da sessão: selo no HUD, e o cartão passa a "Encerrada" em "Recentes".
    await feed.playTo(AT.end);
    await expect(page.getByText(/Sessão encerrada às \d{2}:\d{2}/)).toBeVisible();
    await page.getByRole('link', { name: 'Prédio' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Prédio' })).toBeVisible();
    await expect(page.getByText('Nenhuma sessão ativa · 1 recente')).toBeVisible();
    await expect(sessionCardLink(page, PROJECT)).toHaveAccessibleName(/Encerrada/);
    expect((await callIpcOk<{ items: unknown[] }>(page, 'listSessions', {})).items).toHaveLength(1);
  });
});
