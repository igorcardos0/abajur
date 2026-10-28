// F5 (PLANO §13, fluxo 5; estratégia §4.5, variante B): replay com seek sobre o banco REAL.
//
// A sessão é a `produto-medio` (bistro-pedidos, 1 h 26 min 19 s, 27 agentes) gravada no spool com o app fechado; o
// replay lê `getSessionTimeline` do banco. Os marcos abaixo vêm do arquivo da fixture e são conferidos no teste de
// pré-condição. Nada espera por tempo: o "decorrido" é lido do rótulo do replay (`00:34:18 / 01:26:19`), nunca do relógio.
//
// Fora do alcance desta variante (registrado no relatório): a conferência diferencial "seek x tocar a 16x" do passo 6
// exige parar o replay num evento exato (não há relógio manual no app: pedido GT-07); os marcadores "Ação sua" só
// existem depois de ações reais (F3); o RNF-05 é do bench de `tests/perf/replay`.
import type { Page } from '@playwright/test';

import {
  agentPanel,
  agentRow,
  agentRows,
  listSessions,
  openReplayFromHistory,
  replaySlider,
  replayTime,
  waitForRuntime,
} from '../../helpers/app.ts';
import { createFeeder } from '../../helpers/feed.ts';
import { loadFixture } from '../../../fixtures/qa/to-spool.ts';
import { expect, test, type LaunchFunction } from '../../helpers/fixtures.ts';
import type { AppHandle } from '../../helpers/launch.ts';

const PROJECT = 'bistro-pedidos';
const SESSION = 'bc02836f-bc15-4a94-844c-19abeea3f77c';
const TOTAL = '01:26:19';
/** Hook events of the fixture (the 1.485 transcript lines and the 4 app events do not go through the spool). */
const HOOK_EVENTS = 2956;

/** Marcos (índices do arquivo): estratégia §4.5. */
const AT = { question: 66, permission: 1890, error: 3320, end: 4444 } as const;

const PERMISSION_MARKER = /Pedido de permissão \(Bash\)/;

/** Opens the replay of the fixture session (original dates: the clock label is not what is asserted). */
async function openReplay(launch: LaunchFunction): Promise<AppHandle> {
  const desktop = await launch({
    beforeLaunch: async (sandbox) => {
      await createFeeder(sandbox, 'produto-medio').playAll();
    },
  });
  const { page } = desktop;
  await waitForRuntime(page);
  await expect
    .poll(async () => (await listSessions(page)).map((s) => [s.sessionId, s.eventCount]))
    .toEqual([[SESSION, HOOK_EVENTS]]);
  await openReplayFromHistory(page, PROJECT, TOTAL);
  return desktop;
}

/** Opens the "Marcadores" popover, picks an entry by its label and closes it. */
async function jumpToMarker(page: Page, label: RegExp): Promise<void> {
  await page.getByRole('button', { name: 'Marcadores' }).click();
  await page.getByRole('dialog').getByRole('button', { name: label }).click();
  await page.keyboard.press('Escape');
}

/** The rows without the "No estado há" column, which depends on the real clock. */
async function logicalRows(page: Page): Promise<string[]> {
  return (await agentRows(page)).map((row) => row.replace(/\d+ h \d\d min$/, '').trim());
}

test.describe('F5: replay com seek', () => {
  // 2.956 eventos entram pelo spool e o replay os lê em páginas: com a máquina compartilhada isso passou de 50 s uma vez.
  test.beforeEach(() => {
    test.setTimeout(150_000);
  });

  test('F5 - pré-condição: os marcos da estratégia batem com o arquivo da fixture', () => {
    const fixture = loadFixture('produto-medio');
    const at = (index: number) => fixture.events[index];
    expect(fixture.events).toHaveLength(4445);
    expect(fixture.sessionId).toBe(SESSION);
    expect(at(0)).toMatchObject({ kind: 'session_start', ts: '2026-10-20T11:30:00.000Z' });
    expect(at(AT.question)?.tool).toBe('AskUserQuestion');
    expect(at(AT.permission)).toMatchObject({
      kind: 'permission_request',
      ts: '2026-10-20T12:04:18.926Z',
    });
    expect(at(AT.error)).toMatchObject({ kind: 'tool_error', ts: '2026-10-20T12:27:58.737Z' });
    expect(at(AT.end)).toMatchObject({ kind: 'session_end', ts: '2026-10-20T12:56:19.064Z' });
    expect(fixture.events.filter((e) => e.source === 'hook')).toHaveLength(HOOK_EVENTS);
  });

  test('F5 - histórico lista a execução e "Rever" abre o replay pronto, sem controles de ação', async ({
    launch,
  }) => {
    const { page } = await openReplay(launch);

    // Passos 1 e 2 (percorridos por openReplay): a rota, o selo do HUD e os controles.
    const url = new URL(page.url());
    expect(url.pathname).toBe('/replay/');
    expect(url.searchParams.get('id')).toBe(SESSION);
    await expect(
      page.getByRole('status').filter({ hasText: /^Replay · \d\d:\d\d:\d\d$/ }),
    ).toBeVisible();
    // Sessão encerrada: não há "ao vivo" para ir (o link só existe numa sessão ativa).
    await expect(page.getByRole('link', { name: 'Ir para o ao vivo' })).toHaveCount(0);
    await expect(
      page.getByRole('toolbar', { name: 'Controles do replay' }).getByRole('button'),
    ).toHaveText([
      '', // Voltar ao início
      '', // Marcador anterior
      '', // Tocar
      '', // Próximo marcador
      '1×',
      'Marcadores',
    ]);
    await expect(replaySlider(page)).toHaveAttribute('aria-valuenow', '0');

    // Passo 3: o painel só mostra. Vai a um instante em que o agente existe e o abre pela lista.
    await jumpToMarker(page, PERMISSION_MARKER);
    await agentRow(page, 'Lead de Frontend').click();
    const panel = agentPanel(page, 'Lead de Frontend');
    await expect(panel).toBeVisible();
    await expect(
      panel.getByText('No replay, o painel só mostra. Para agir, vá ao ao vivo.'),
    ).toBeVisible();
    await expect(
      panel.getByRole('button', { name: /^(Mandar mensagem|Pausar|Parar)/ }),
    ).toHaveCount(0);
  });

  test('F5 - tocar, pausar e trocar a velocidade: o decorrido só anda enquanto toca', async ({
    launch,
  }) => {
    const { page } = await openReplay(launch);
    const transport = page.getByRole('toolbar', { name: 'Controles do replay' });

    // Passo 4: tocar a 1x. O botão passa a "Pausar"; espera o relógio do replay sair de zero (estado, não tempo).
    await transport.getByRole('button', { name: 'Tocar' }).click();
    await expect(transport.getByRole('button', { name: 'Pausar' })).toBeVisible();
    await expect(replayTime(page, '00:00:00', TOTAL)).toBeHidden();
    await transport.getByRole('button', { name: 'Pausar' }).click();
    await expect(transport.getByRole('button', { name: 'Tocar' })).toBeVisible();

    // Pausado, a posição fica onde estava.
    const frozen = await replaySlider(page).getAttribute('aria-valuenow');
    await replaySlider(page).focus();
    await expect(replaySlider(page)).toHaveAttribute('aria-valuenow', frozen ?? '');

    // Velocidades do menu de rádio: 0,5x, 1x, 2x, 4x, 8x, 16x.
    await transport.getByRole('button', { name: /^Velocidade: / }).click();
    await expect(page.getByRole('menuitemradio')).toHaveText([
      '0,5×',
      '1×',
      '2×',
      '4×',
      '8×',
      '16×',
    ]);
    await page.getByRole('menuitemradio', { name: '16×' }).click();
    await expect(transport.getByRole('button', { name: 'Velocidade: 16×' })).toBeVisible();

    // A 16x o replay cruza o primeiro minuto em poucos segundos reais; a asserção é "chegou", não "em N ms".
    await transport.getByRole('button', { name: 'Tocar' }).click();
    await expect(page.getByText(/^00:(0[1-9]|[1-5]\d):\d\d \/ /)).toBeVisible();
    await transport.getByRole('button', { name: 'Pausar' }).click();

    // Espaço na linha do tempo alterna tocar e pausar (A-06).
    await replaySlider(page).focus();
    await page.keyboard.press('Space');
    await expect(transport.getByRole('button', { name: 'Pausar' })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(transport.getByRole('button', { name: 'Tocar' })).toBeVisible();
  });

  test('F5 - marcador "Pedido de permissão": a cena para no instante e mostra quem precisa de você', async ({
    launch,
  }) => {
    const { page } = await openReplay(launch);

    // Passo 5.
    await jumpToMarker(page, PERMISSION_MARKER);
    await expect(replayTime(page, '00:34:18', TOTAL)).toBeVisible();
    await expect(replaySlider(page)).toHaveAttribute('aria-valuenow', '2059');
    await expect(replaySlider(page)).toHaveAttribute('aria-valuetext', /· 00:34:18 \/ 01:26:19$/);
    // O agente do evento fica selecionado; a lista no instante traz o TechLead e os 8 do trabalho em curso.
    await expect(
      page.getByRole('status').filter({ hasText: 'Selecionado: Assíncrono e Integrações' }),
    ).toContainText('precisa de você');
    const rows = await agentRows(page);
    for (const name of [
      'TechLead',
      'Lead de Backend',
      'Lead de Frontend',
      'API',
      'Dados e Cache',
      'Assíncrono e Integrações',
      'UI',
      'Performance e SEO',
      'CRO e Analytics',
    ]) {
      expect(
        rows.some((row) => row.startsWith(`${name} `)),
        `linha de ${name}`,
      ).toBe(true);
    }
    const waiting = agentRow(page, 'Assíncrono e Integrações');
    await expect(waiting).toContainText('precisa de você');
    await expect(waiting).toContainText('Esperando sua permissão');
    // A onda 1 (Dados e Design) já entregou e está ociosa.
    await expect(agentRow(page, 'Lead de Dados')).toContainText('ocioso');
    // A região viva anuncia o salto.
    await expect(page.getByRole('status').filter({ hasText: PERMISSION_MARKER })).toBeVisible();
  });

  test('F5 - teclado na linha do tempo: setas, [ e ], Home e End', async ({ launch }) => {
    const { page } = await openReplay(launch);
    const slider = replaySlider(page);
    await slider.focus();

    // Seta avança 5 s; com Shift, 30 s (A-06).
    await page.keyboard.press('ArrowRight');
    await expect(replayTime(page, '00:00:05', TOTAL)).toBeVisible();
    await page.keyboard.press('Shift+ArrowRight');
    await expect(replayTime(page, '00:00:35', TOTAL)).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(replayTime(page, '00:00:30', TOTAL)).toBeVisible();

    // ] leva ao próximo marcador e [ volta.
    await page.keyboard.press(']');
    await expect(replayTime(page, '00:00:30', TOTAL)).toBeHidden();
    const afterNext = Number(await slider.getAttribute('aria-valuenow'));
    expect(afterNext).toBeGreaterThan(30);
    await page.keyboard.press('[');
    await expect(slider).not.toHaveAttribute('aria-valuenow', String(afterNext));
    expect(Number(await slider.getAttribute('aria-valuenow'))).toBeLessThan(afterNext);

    // End: pausa no fim com "Fim da execução." e o botão que volta ao início.
    await page.keyboard.press('End');
    await expect(replayTime(page, TOTAL, TOTAL)).toBeVisible();
    await expect(page.getByText('Fim da execução.')).toBeVisible();
    await expect(slider).toHaveAttribute('aria-valuenow', '5179');
    // O fim mostra o time inteiro (TechLead + 24 = 25 do time) e os 2 visitantes em "Saíram".
    expect((await agentRows(page)).length - 1).toBe(25);
    await expect(page.getByRole('button', { name: 'Saíram (2)' })).toBeVisible();
    await page.getByRole('status').getByRole('button', { name: 'Voltar ao início' }).click();
    await expect(replayTime(page, '00:00:00', TOTAL)).toBeVisible();
    await expect(page.getByText('Fim da execução.')).toBeHidden();
    await expect(slider).toHaveAttribute('aria-valuenow', '0');
  });

  // QA-202: `?t=` é aplicado quando a PRIMEIRA página fica pronta e limitado à duração carregada até ali
  // (replay-screen.tsx, efeito "`?t=` opens the replay at that instant"): num replay longo o instante pedido (00:34:18)
  // cai em 00:15:01. O teste descreve o comportamento correto (`test.fail` até a correção).
  test('F5 - abrir com ?t= já no instante: o mesmo estado do marcador (QA-202)', async ({
    launch,
  }) => {
    test.fail(true, 'QA-202: ?t= é limitado à duração parcial carregada quando o replay abre.');
    const { page } = await openReplay(launch);
    await jumpToMarker(page, PERMISSION_MARKER);
    await expect(replayTime(page, '00:34:18', TOTAL)).toBeVisible();
    const viaMarker = await logicalRows(page);

    await page.goto(`app://escritorio/replay/?id=${SESSION}&t=2026-10-20T12:04:18.926Z`);
    await expect(replayTime(page, /\d\d:\d\d:\d\d/, TOTAL)).toBeVisible();
    await expect(replayTime(page, '00:34:18', TOTAL)).toBeVisible();
    await expect(replaySlider(page)).toHaveAttribute('aria-valuenow', '2059');
    // A coluna "No estado há" depende do relógio real: o resto da linha é o estado lógico do instante.
    expect(await logicalRows(page)).toEqual(viaMarker);
  });

  // QA-203: em 00:00:00 o replay mostra um "Visitante pensando" que só chega em 00:00:25 e esconde o TechLead; a cena
  // inicial deveria ter só o que existe no `session_start` (estratégia §4.5 passo 7).
  test('F5 - Home restaura a cena inicial, sem agentes que ainda não chegaram (QA-203)', async ({
    launch,
  }) => {
    test.fail(true, 'QA-203: o instante 00:00:00 já mostra o Visitante que chega em 00:00:25.');
    const { page } = await openReplay(launch);
    await jumpToMarker(page, PERMISSION_MARKER);
    await replaySlider(page).focus();
    await page.keyboard.press('Home');
    await expect(replayTime(page, '00:00:00', TOTAL)).toBeVisible();
    expect((await agentRows(page)).filter((row) => row.startsWith('Visitante '))).toEqual([]);
  });

  // QA-201: `progress` do controlador nunca é `undefined`, então o transporte exibe "Carregando o resto da execução…" para
  // sempre, mesmo com todos os eventos carregados. O teste descreve o comportamento correto e falha enquanto o defeito
  // existir (`test.fail`): quando o frontend corrigir, ele passa a acusar "esperado falhar, mas passou".
  test('F5 - ao terminar de carregar, o aviso "Carregando o resto da execução…" some (QA-201)', async ({
    launch,
  }) => {
    test.fail(
      true,
      'QA-201: o aviso de carregamento nunca some (progress sempre definido, lib/scene/store.ts:383).',
    );
    const { page } = await openReplay(launch);
    await expect(page.getByText('Carregando o resto da execução…')).toBeHidden();
  });
});
