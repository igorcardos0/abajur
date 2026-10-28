// SR-162 (E2E canário do pipeline), SR-163 (falha fechada), SR-116 (tripwire: 0 disparos) e o canário DOM; threat model v1.2,
// HK-06, IG-09, IP-08, SD-08, RX-09, RX-12, RX-16, LG-01.
//
// Os positivos do corpus de regressão do redact (packages/core/src/redact/__fixtures__/regressao.jsonl, 67 casos com os
// trechos `mascarar`) entram CRUS, o que é mais severo que a realidade (o hook já mascara): em linhas de spool de hook (prompt,
// comando Bash, conteúdo de Write, relatório do agente, erro de ferramenta) e numa linha de transcript. O pipeline real (ingestor
// -> redact do main -> banco -> IPC -> renderer) roda; depois a varredura procura cada trecho em UTF-8, UTF-16LE e
// JSON-escapado: no banco (.db, -wal, -shm), nos logs, no que o renderer recebeu por IPC (push e leitura) e no DOM
// (texto e atributos) em cada tela e painel. O relatório lista contagens por lugar e por caso, NUNCA o valor.
//
// O build tem de ter a flag de tripwire (NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1, passo `build` da janela): o primeiro teste prova
// que ela está compilada. Com ela, qualquer segredo sem máscara no renderer lança erro (SR-116) e a fixture `desktop`/`launch`
// falha o teste (`tripwire fired in the renderer`).
//
// FORA DO ALCANCE (registrado no relatório): (a) o ramo do SCRIPT DE HOOK (o binário que mascara antes de gravar) é coberto por
// packages/hooks/native/crates/escritorio-hook/tests/observe.rs (cargo test), não aqui; a pasta do spool não é varrida porque o
// próprio teste a escreve crua. (b) O SR-163 pede uma flag de teste que faça o `redact` lançar: não existe no app (ver o
// test.fixme abaixo); a via de falha fechada que existe é a linha `payload_error: "redact_failed"` que o hook grava.
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs';
import path from 'node:path';

import type { Page, TestInfo } from '@playwright/test';

import { loadFixture, transcriptFiles } from '../../../fixtures/qa/to-spool.ts';
import {
  agentPanel,
  agentRow,
  callIpc,
  callIpcOk,
  connectionState,
  listSessions,
  openSessionFromBuilding,
  sessionCardLink,
  waitForRuntime,
} from '../../helpers/app.ts';
import { appendRawSpool, createFeeder, spoolErrorLine } from '../../helpers/feed.ts';
import { expect, test } from '../../helpers/fixtures.ts';
import {
  parseCorpusPositives,
  summarizeHits,
  sweepBytes,
  sweepText,
  type CorpusPositive,
  type SweepHit,
} from '../../helpers/hostile-data.ts';
import {
  expandAll,
  patchToolInput,
  writePatchedSpool,
  type PayloadPatch,
} from '../../helpers/hostile.ts';
import { RENDERER_INDEX, REPO_ROOT } from '../../helpers/paths.ts';
import type { Sandbox } from '../../helpers/sandbox.ts';

const CORPUS_FILE = path.join(
  REPO_ROOT,
  'packages',
  'core',
  'src',
  'redact',
  '__fixtures__',
  'regressao.jsonl',
);
// ASCII part of the message: the minifier writes `máscara` as `máscara` in the bundle, so the full text never matches.
const TRIPWIRE_MESSAGE = 'chegou ao renderer em';
const PROJECT = 'cafe-aurora';
const SESSION = '171300dd-374b-44b2-841c-2b1951f20769';
const AT = { prompt: 1, write: 118, bash: 127, ended: 241, error: 498 } as const;

function corpus(): CorpusPositive[] {
  const positives = parseCorpusPositives(readFileSync(CORPUS_FILE, 'utf8'));
  expect(positives.length, 'positives of the regression corpus').toBeGreaterThanOrEqual(30);
  return positives;
}

/** All the positives as one text block (one per line): each field of the hostile events carries the whole corpus. */
function block(positives: readonly CorpusPositive[]): string {
  return positives.map((item) => item.input).join('\n');
}

function scanDir(root: string, needle: string): boolean {
  if (!existsSync(root)) return false;
  for (const name of readdirSync(root)) {
    const full = path.join(root, name);
    if (statSync(full).isDirectory()) {
      if (scanDir(full, needle)) return true;
    } else if (name.endsWith('.js') && readFileSync(full, 'utf8').includes(needle)) return true;
  }
  return false;
}

/** The pieces of the sandbox the app wrote (never the spool or the Claude folder, which the test itself wrote raw). */
function categorize(sandbox: Sandbox, file: string): string {
  const lower = file.toLowerCase();
  if (/escritorio\.db(?:-wal|-shm)?$/u.test(lower)) return 'banco';
  if (lower.startsWith(sandbox.spoolDir.toLowerCase())) return 'spool';
  if (lower.startsWith(sandbox.claudeConfigDir.toLowerCase())) return 'transcripts-do-claude';
  if (lower.startsWith(sandbox.projectsDir.toLowerCase())) return 'projetos';
  if (/[\\/]logs?[\\/]|\.log$/u.test(lower) || path.basename(lower).includes('quarantine'))
    return 'logs';
  if (lower.startsWith(sandbox.userData.toLowerCase())) return 'perfil-do-chromium';
  return 'dados-do-app';
}

interface FolderSweep {
  readonly hits: SweepHit[];
  readonly files: Record<string, number>;
  readonly unreadable: string[];
}

function sweepSandbox(sandbox: Sandbox, positives: readonly CorpusPositive[]): FolderSweep {
  const hits: SweepHit[] = [];
  const files: Record<string, number> = {};
  const unreadable: string[] = [];
  const skip = new Set(['spool', 'transcripts-do-claude', 'projetos']);
  const places = new Map<string, string[]>();
  const walk = (dir: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const full = path.join(dir, name);
      const info = statSync(full, { throwIfNoEntry: false });
      if (info === undefined) continue;
      if (info.isDirectory()) walk(full);
      else {
        const place = categorize(sandbox, full);
        if (!skip.has(place)) places.set(place, [...(places.get(place) ?? []), full]);
      }
    }
  };
  walk(sandbox.root);
  for (const [place, list] of places) {
    for (const file of list) {
      try {
        hits.push(...sweepBytes(place, readFileSync(file), positives));
        files[place] = (files[place] ?? 0) + 1;
      } catch {
        unreadable.push(file);
      }
    }
  }
  return { hits, files, unreadable };
}

/** Text and attributes of the document (outerHTML), plus every IPC payload the page received. */
async function domText(page: Page): Promise<string> {
  return page.evaluate(() => document.documentElement.outerHTML + '\n' + document.body.innerText);
}

async function timelineJson(page: Page): Promise<string> {
  const chunks: string[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 50; guard += 1) {
    const data = await callIpcOk<{ items: unknown[]; nextCursor?: string | null }>(
      page,
      'getSessionTimeline',
      cursor === undefined
        ? { sessionId: SESSION, limit: 200 }
        : { sessionId: SESSION, limit: 200, cursor },
    );
    chunks.push(JSON.stringify(data.items));
    if (data.nextCursor === undefined || data.nextCursor === null) break;
    cursor = data.nextCursor;
  }
  return chunks.join('\n');
}

/** Records, from the first byte of every document, the JSON of each `onEvents` push the renderer receives. */
async function captureIpcPushes(page: Page): Promise<void> {
  const install = (): void => {
    const w = window as unknown as {
      __ipcPushes?: string[];
      escritorio?: { onEvents?: (listener: (payload: unknown) => void) => unknown };
    };
    w.__ipcPushes = [];
    let attempts = 0;
    const attach = (): void => {
      const api = w.escritorio;
      if (api?.onEvents === undefined) {
        attempts += 1;
        if (attempts < 500) setTimeout(attach, 4);
        return;
      }
      api.onEvents((payload) => {
        w.__ipcPushes?.push(JSON.stringify(payload));
      });
    };
    attach();
  };
  await page.addInitScript(install);
  await page.evaluate(install);
}

async function ipcPushes(page: Page): Promise<string> {
  return page.evaluate(() =>
    ((window as unknown as { __ipcPushes?: string[] }).__ipcPushes ?? []).join('\n'),
  );
}

async function attachSummary(
  testInfo: TestInfo,
  name: string,
  summary: Record<string, unknown>,
): Promise<void> {
  const body = JSON.stringify(summary, null, 2);
  await testInfo.attach(name, { body, contentType: 'application/json' });
  const dir = process.env.SEC_EVIDENCE_DIR;
  if (dir !== undefined) writeFileSync(path.join(dir, name), body, 'utf8');
}

test.describe('SR-162/163 e SR-116: canário do pipeline de mascaramento', () => {
  test('SR-116 - o build do renderer tem o tripwire compilado (flag NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1)', () => {
    const out = path.dirname(RENDERER_INDEX);
    expect(
      scanDir(out, TRIPWIRE_MESSAGE),
      'apps/web/out não tem a mensagem do tripwire: o build foi feito sem a flag, então "0 disparos" não prova nada. Refaça com NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1 pnpm build (passo `build` da janela).',
    ).toBe(true);
  });

  test('SR-162 - todos os positivos do corpus, crus, por hook/transcript: 0 trechos no banco, nos logs, no IPC e no DOM', async ({
    launch,
  }, testInfo) => {
    test.setTimeout(240_000);
    const positives = corpus();
    const all = block(positives);
    const fixture = loadFixture('landing-pequena');

    const desktop = await launch();
    const { page, sandbox } = desktop;
    await waitForRuntime(page);
    await captureIpcPushes(page);

    // Transcript: as linhas da fixture e UMA linha extra de mensagem do assistente com o corpus no texto (IG-09, RX-16).
    const feeder = createFeeder(sandbox, 'landing-pequena', { rebase: 'now' });
    await feeder.writeTranscripts();
    const main = transcriptFiles(fixture, sandbox.claudeConfigDir, feeder.shiftMs).find(
      (t) => !t.file.includes('subagents'),
    );
    expect(main, 'transcript do thread principal da fixture').toBeDefined();
    const sample = fixture.events.find(
      (event) => event.source === 'transcript' && event.agent_id === undefined,
    );
    if (main !== undefined && sample !== undefined) {
      const line = {
        ...sample.payload,
        uuid: '00000000-0000-4000-8000-00000000c0de',
        requestId: 'req_canario_sr162',
        timestamp: new Date().toISOString(),
        message: {
          model: 'claude-opus-5-5',
          id: 'msg_canario_sr162',
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: all }],
          stop_reason: 'end_turn',
          usage: {
            input_tokens: 1,
            output_tokens: 1,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          },
        },
      };
      appendFileSync(main.file, `${JSON.stringify(line)}\n`, 'utf8');
    }

    // Hook: o corpus inteiro em cada campo que uma sessão externa mostra.
    const patches = new Map<number, PayloadPatch>([
      [
        AT.prompt,
        (payload) => {
          payload.prompt = `/techlead ${all}`;
        },
      ],
      [AT.write, patchToolInput({ content: all })],
      [AT.bash, patchToolInput({ command: all, description: positives[0]?.input ?? '' })],
      [
        AT.ended,
        (payload) => {
          payload.last_assistant_message = `STATUS: CONCLUIDO\n${all}`;
        },
      ],
      [
        AT.error,
        (payload) => {
          payload.error = all;
        },
      ],
    ]);
    await writePatchedSpool(sandbox, fixture, AT.error, patches);

    const hookEvents = fixture.events
      .slice(0, AT.error + 1)
      .filter((event) => event.source === 'hook').length;
    await expect(sessionCardLink(page, PROJECT)).toBeVisible();
    await expect
      .poll(async () => (await listSessions(page))[0]?.eventCount ?? 0, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(hookEvents);
    await expect
      .poll(async () => (await connectionState(page)).pendingEvents ?? 0, { timeout: 60_000 })
      .toBe(0);

    // DOM: prédio, sessão, painéis (briefing, relatório, erro) com as seções abertas.
    const dom: string[] = [await domText(page)];
    await openSessionFromBuilding(page, PROJECT);
    dom.push(await domText(page));
    // O agente principal (TechLead) não é uma linha da lista nesta sessão: os painéis dos subagentes cobrem briefing,
    // relatório e erro (patches acima).
    for (const name of ['Lead de Design', 'Marca e Artes', 'UI']) {
      await agentRow(page, name).click();
      await expect(agentPanel(page, name)).toBeVisible();
      await expandAll(page, '[role="complementary"]');
      const report = agentPanel(page, name).getByRole('button', { name: 'Relatório' });
      if (await report.count()) await report.click();
      dom.push(await domText(page));
    }

    const live = sweepSandbox(sandbox, positives);
    const ipcRead = await timelineJson(page);
    const ipcPush = await ipcPushes(page);
    const hits: SweepHit[] = [
      ...live.hits,
      ...sweepText('ipc-leitura', ipcRead, positives),
      ...sweepText('ipc-push', ipcPush, positives),
      ...dom.flatMap((text, index) => sweepText(`dom-${String(index)}`, text, positives)),
    ];

    // De novo com o app fechado: o -wal já foi para o arquivo principal e nada ficou em memória.
    await desktop.closeKeepingData();
    const closed = sweepSandbox(sandbox, positives);
    hits.push(...closed.hits.map((hit) => ({ ...hit, place: `${hit.place}-apos-fechar` })));

    const summary = {
      sr: 'SR-162',
      positivos: positives.length,
      eventosDeHook: hookEvents,
      arquivosVarridos: { aberto: live.files, fechado: closed.files },
      bytesDoIpc: { leitura: ipcRead.length, push: ipcPush.length },
      paginasDeDom: dom.length,
      naoLidos: [...live.unreadable, ...closed.unreadable].length,
      ocorrenciasPorLugar: summarizeHits(hits).byPlace,
      ocorrenciasPorCaso: summarizeHits(hits).byCase,
      naoCoberto: [
        'spool (escrito cru pelo teste)',
        'notificações do sistema',
        'binário do hook (cargo test: observe.rs)',
      ],
    };
    await attachSummary(testInfo, 'canario-sr162.json', summary);

    // Com o app aberto o Chromium segura em modo exclusivo o `LOCK` dos leveldb e o `Cookies` do userData (dele, sem dados do
    // app): só esses ficam de fora da varredura ao vivo. A varredura com o app fechado (abaixo) tem de ler tudo.
    const heldByChromium = new Set(['LOCK', 'Cookies', 'Cookies-journal']);
    expect(
      live.unreadable.filter((file) => !heldByChromium.has(path.basename(file))),
      'arquivos que a varredura não conseguiu ler',
    ).toEqual([]);
    expect(closed.unreadable, 'arquivos que a varredura não conseguiu ler (app fechado)').toEqual(
      [],
    );
    expect(live.files.banco ?? 0, 'o banco entrou na varredura').toBeGreaterThan(0);
    expect(ipcRead.length, 'a leitura de IPC trouxe eventos').toBeGreaterThan(1_000);
    expect(summary.ocorrenciasPorLugar, 'ocorrências de trechos do corpus, por lugar').toEqual({});
  });

  test('SR-163 - falha fechada: 10 linhas redact_failed viram evento sem conteúdo; nenhum trecho do corpus em lugar nenhum', async ({
    desktop,
  }, testInfo) => {
    test.setTimeout(120_000);
    const positives = corpus();
    const { page, sandbox } = desktop;
    await waitForRuntime(page);
    const feeder = createFeeder(sandbox, 'landing-pequena', { rebase: 'now' });
    await feeder.playTo(68);
    await expect(sessionCardLink(page, PROJECT)).toBeVisible();
    await expect
      .poll(async () => (await listSessions(page))[0]?.eventCount ?? 0)
      .toBeGreaterThan(0);
    const before = (await listSessions(page))[0]?.eventCount ?? 0;

    // O que o hook grava quando o redact falha: só metadados (código do erro e tamanho), nunca o conteúdo.
    const lines = positives.slice(0, 10).map((item) =>
      spoolErrorLine(feeder, {
        payloadError: 'redact_failed',
        stdinBytes: item.input.length,
        meta: { session_id: SESSION, hook_event_name: 'PostToolUse', tool_name: 'Bash' },
      }),
    );
    await appendRawSpool(feeder, lines);
    await expect.poll(async () => (await listSessions(page))[0]?.eventCount ?? 0).toBe(before + 10);

    const timeline = JSON.parse(await timelineJson(page)) as unknown;
    const flat = JSON.stringify(timeline);
    const omitted = (flat.match(/"payload_error":"redact_failed"/gu) ?? []).length;
    expect(omitted, 'eventos sem conteúdo por falha de mascaramento').toBe(10);

    await openSessionFromBuilding(page, PROJECT);
    const dom = await domText(page);
    const hits = [
      ...sweepSandbox(sandbox, positives).hits,
      ...sweepText('ipc-leitura', flat, positives),
      ...sweepText('dom', dom, positives),
    ];
    await attachSummary(testInfo, 'canario-sr163.json', {
      sr: 'SR-163',
      linhasRedactFailed: 10,
      eventosSemConteudo: omitted,
      ocorrenciasPorLugar: summarizeHits(hits).byPlace,
    });
    expect(hits, 'trechos do corpus encontrados').toEqual([]);
    const probe = await callIpc(page, 'getConnectionState');
    expect(probe.ok).toBe(true);
  });

  test.fixme(
    'SR-163 - com a flag de teste que faz o redact lançar: UI "conteúdo indisponível (falha de mascaramento)" e contador do SR-061 sobe 10',
    {
      annotation: {
        type: 'fixme',
        description:
          'O app não tem a flag de teste que faz o `redact` lançar, nem a mensagem "conteúdo indisponível (falha de mascaramento)" nem o contador do SR-061 visível (grep em apps/ e packages/). Pedido ao lead-backend (flag só no build de teste) e ao lead-frontend (mensagem). A via de falha fechada que existe está coberta no teste anterior.',
      },
    },
    async () => {
      // Bloqueado: precisa da flag.
    },
  );
});
