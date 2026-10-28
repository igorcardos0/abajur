// F1, acréscimos da variante B (estratégia §4.1): o pipeline REAL (spool -> ingestor -> banco -> janela) nas bordas.
//
//   B1  spool gravado com o app FECHADO e depois aberto: faixa de leitura, cartão uma vez, nada perdido nem duplicado.
//   B2  linhas reapresentadas (duplicata) e reinício no meio: a contagem do banco não muda (idempotência por event_id).
//   B5  linha só com metadados (payload null + payload_error): vira evento `payload_omitted`; sem session_id, quarentena.
//
// A contagem do banco é lida pelo preload (`listSessions` -> eventCount): o que a janela mostra é o que o banco tem.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import {
  agentList,
  callIpcOk,
  ingestTrail,
  listSessions,
  sessionCardLink,
  waitForRuntime,
} from '../../helpers/app.ts';
import { appendRawSpool, createFeeder, spoolErrorLine } from '../../helpers/feed.ts';
import { expect, test } from '../../helpers/fixtures.ts';

const PROJECT = 'cafe-aurora';
const SESSION = '171300dd-374b-44b2-841c-2b1951f20769';
/**
 * Events in the database after the whole fixture: 786 hook events + 342 `usage` events. The fixture has 396 transcript
 * lines but only 342 distinct `requestId`s (38 requests are written in several lines, 54 repeated lines): the real
 * reader keeps one usage per request, as Claude Code bills it. The tokens are the same (see F6): 1182 - 54 = 1128.
 */
const ALL_EVENTS = 1128;

interface TimelineItem {
  readonly kind: string;
  readonly event_id?: string;
  readonly source?: string;
  readonly payload?: Record<string, unknown>;
}

/** Every file below `dir` whose name matches. */
function findFiles(dir: string, name: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const full = path.join(current, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry === name) found.push(full);
    }
  };
  walk(dir);
  return found;
}

test.describe('F1 (variante B): bordas do pipeline real', () => {
  test('F1-B1 - spool gravado com o app fechado: atualiza, chega ao presente e não perde nem duplica', async ({
    launch,
  }) => {
    let feeder: ReturnType<typeof createFeeder> | undefined;
    const desktop = await launch({
      beforeLaunch: async (sandbox) => {
        feeder = createFeeder(sandbox, 'landing-pequena', { rebase: 'now' });
        await feeder.writeTranscripts();
        await feeder.playAll();
      },
    });
    const { page } = desktop;
    expect(feeder?.position).toBe(1181);

    await waitForRuntime(page);
    // A faixa G6 dura cerca de um segundo: o gravador do launcher viu os estados do ingestor desde o primeiro byte.
    const trail = await ingestTrail(page);
    expect(trail.at(-1)).toBe('live');
    expect(trail).toContain('catching_up');
    expect(trail.indexOf('catching_up')).toBeLessThan(trail.lastIndexOf('live'));

    // O cartão aparece uma vez; o banco guarda os 1.128 eventos (1.182 menos as 54 linhas de transcript repetidas).
    await expect(sessionCardLink(page, PROJECT)).toBeVisible();
    await expect(page.getByRole('link', { name: new RegExp(`^${PROJECT},`) })).toHaveCount(1);
    await expect
      .poll(async () => (await listSessions(page)).map((s) => [s.sessionId, s.eventCount]))
      .toEqual([[SESSION, ALL_EVENTS]]);

    // A sessão já terminou (session_end do arquivo): "Recentes", sem agentes ativos, nada duplicado na lista.
    await expect(page.getByText('Nenhuma sessão ativa · 1 recente')).toBeVisible();
    await sessionCardLink(page, PROJECT).click();
    await expect(agentList(page)).toBeVisible();
    await expect(page.getByText(/Sessão encerrada às \d{2}:\d{2}/)).toBeVisible();
    const rows = await agentList(page).getByRole('row').allInnerTexts();
    const names = rows.slice(1).map((row) => row.split('\t')[0]?.trim());
    expect(new Set(names).size).toBe(names.length);
  });

  test('F1-B2 - duplicata e reinício no meio: a contagem do banco não muda', async ({ launch }) => {
    let feeder: ReturnType<typeof createFeeder> | undefined;
    const first = await launch({
      beforeLaunch: async (sandbox) => {
        feeder = createFeeder(sandbox, 'landing-pequena', { rebase: 'now' });
        await feeder.writeTranscripts();
        await feeder.playTo(241);
      },
    });
    await waitForRuntime(first.page);
    await expect(sessionCardLink(first.page, PROJECT)).toBeVisible();
    const halfway = await expect
      .poll(async () => (await listSessions(first.page))[0]?.eventCount ?? 0)
      .toBeGreaterThan(0)
      .then(async () => (await listSessions(first.page))[0]?.eventCount ?? 0);
    expect(halfway).toBeGreaterThan(0);
    expect(halfway).toBeLessThan(ALL_EVENTS);

    // Reapresenta as mesmas linhas com o app aberto: a contagem fica onde estava.
    const live = feeder;
    if (live === undefined) throw new Error('feeder was not created');
    expect(await live.replay(0, 241)).toBeGreaterThan(0);
    await expect(async () => {
      expect((await listSessions(first.page))[0]?.eventCount).toBe(halfway);
    }).toPass({ timeout: 5_000 });

    // Reinicia o app (mesmos dados), reapresenta as linhas de novo e acrescenta o resto.
    await first.closeKeepingData();
    await live.replay(100, 241);
    await live.playAll();
    const second = await launch({ sandbox: first.sandbox });
    await waitForRuntime(second.page);
    await expect
      .poll(async () => (await listSessions(second.page)).map((s) => [s.sessionId, s.eventCount]))
      .toEqual([[SESSION, ALL_EVENTS]]);
    await expect(second.page.getByRole('link', { name: new RegExp(`^${PROJECT},`) })).toHaveCount(
      1,
    );
    const items = await callIpcOk<{ items: TimelineItem[] }>(second.page, 'getSessionTimeline', {
      sessionId: SESSION,
      limit: 200,
    });
    const ids = items.items.map((event) => event.event_id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('F1-B5 - linha só com metadados vira evento sem conteúdo; sem session_id vai para a quarentena', async ({
    desktop,
  }) => {
    const { page, sandbox } = desktop;
    await waitForRuntime(page);
    const feeder = createFeeder(sandbox, 'landing-pequena', { rebase: 'now' });
    await feeder.playTo(68);
    await expect(sessionCardLink(page, PROJECT)).toBeVisible();
    await expect
      .poll(async () => (await listSessions(page))[0]?.eventCount ?? 0)
      .toBeGreaterThan(0);
    const before = (await listSessions(page))[0]?.eventCount ?? 0;

    // Com o `session_id` salvo pelo hook: o evento existe, sem payload (nada para mostrar nem para vazar).
    await appendRawSpool(feeder, [
      spoolErrorLine(feeder, {
        payloadError: 'too_big',
        stdinBytes: 2_097_152,
        meta: { session_id: SESSION, hook_event_name: 'PostToolUse', tool_name: 'Read' },
      }),
    ]);
    await expect.poll(async () => (await listSessions(page))[0]?.eventCount ?? 0).toBe(before + 1);
    const timeline = await callIpcOk<{ items: TimelineItem[] }>(page, 'getSessionTimeline', {
      sessionId: SESSION,
      limit: 200,
    });
    const omitted = timeline.items.find((event) => event.payload?.payload_omitted === true);
    expect(omitted?.kind).toBe('tool_end');
    expect(omitted?.payload).toEqual({
      payload_omitted: true,
      payload_error: 'too_big',
      stdin_bytes: 2_097_152,
    });

    // Sem `session_id`: não há a que sessão ligar. O app segue vivo e a contagem não muda.
    await appendRawSpool(feeder, [
      spoolErrorLine(feeder, { payloadError: 'invalid_json', stdinBytes: 12 }),
    ]);
    await expect
      .poll(() => {
        const logs = findFiles(sandbox.dataDir, 'quarantine.jsonl');
        return logs.map((file) => readFileSync(file, 'utf8')).join('');
      })
      .toContain('SPOOL_PAYLOAD_ERROR');
    expect((await listSessions(page))[0]?.eventCount).toBe(before + 1);
    await expect(page.getByRole('heading', { level: 1, name: 'Prédio' })).toBeVisible();
    const quarantine = findFiles(sandbox.dataDir, 'quarantine.jsonl')
      .map((file) => readFileSync(file, 'utf8'))
      .join('');
    // Só metadados (arquivo, offsets, código): nunca o conteúdo da linha.
    expect(quarantine).not.toContain('stdin_bytes');
  });
});
