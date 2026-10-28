// Renders docs/qa/relatorio-carga-<date>.md from the rows of report-data.ts. The text is PT-BR (the repository's
// documents are); identifiers, commands and verdict words stay as they are. Everything that is a number comes from a
// result file; everything that has no result file says NAO_VERIFICADO_AGUARDA_JANELA and shows the command to get it.
import type { BuildFacts, FileFact, MachineFacts } from './results.ts';
import type { ReportRow } from './report-data.ts';
import { RNF_LIMITS, type Verdict } from './rnf.ts';
import { pendingItems, windowMinutes } from './window-plan.ts';

export interface ReportContext {
  /** `2026-10-28`. */
  readonly date: string;
  readonly generatedAt: string;
  readonly build: BuildFacts;
  readonly machine: MachineFacts;
  /** Only results stamped from here on count (`2026-10-28T12-50`). */
  readonly since: string;
}

const cell = (value: string): string => value.replaceAll('|', '\\|').replaceAll('\n', ' ');

function fileLine(label: string, fact: FileFact): string {
  return fact.exists
    ? `| ${label} | \`${fact.path}\` | ${String(fact.bytes)} | ${fact.mtime ?? '?'} | \`${fact.sha256 ?? '?'}\` |`
    : `| ${label} | \`${fact.path}\` | ausente | - | - |`;
}

function verdictLabel(verdict: Verdict | null): string {
  return verdict ?? 'informativo';
}

function summaryLine(rows: readonly ReportRow[]): string {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.item.id.startsWith('self-test')) continue;
    const key = verdictLabel(row.verdict);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([key, count]) => `${String(count)} x ${key}`).join(', ');
}

export function renderReport(rows: readonly ReportRow[], ctx: ReportContext): string {
  const done = rows.filter((row) => row.sources.length > 0);
  const requirements = rows.filter(
    (row) => row.verdict !== null && !row.item.id.startsWith('self-test'),
  );
  const waiting = requirements.filter((row) => row.verdict === 'NAO_VERIFICADO_AGUARDA_JANELA');
  const lines: string[] = [];
  const push = (...parts: string[]): void => {
    lines.push(...parts);
  };

  push(
    `# Relatório de carga e desempenho: Escritório (${ctx.date})`,
    '',
    `Gerado por \`pnpm --filter @escritorio/perf report\` em ${ctx.generatedAt}, a partir dos JSON de \`tests/perf/results/\` (git-ignorados; cópia resumida em \`docs/qa/evidencias/${ctx.date}/perf/\`). Tarefa O3-QA-01.3, subagente qa-performance-carga.`,
    '',
    '## 1. Estado desta entrega',
    '',
    waiting.length > 0
      ? `**Parcial: ${String(waiting.length)} de ${String(requirements.length)} medições aguardam a janela de testes** (máquina livre, janela visível, GPU). O usuário estava usando o PC na rodada de retomada; por isso nenhuma medição cujo número dependa de máquina quieta foi feita (fps, latência, CPU/RAM, tempo de spawn dos hooks, vazão do banco). Essas linhas estão em \`NAO_VERIFICADO_AGUARDA_JANELA\`, com o comando exato na tabela e na seção 8. Nenhum número de fumo foi gravado como resultado.`
      : 'Todas as medições do plano têm resultado nesta data.',
    '',
    `Resumo dos vereditos: ${summaryLine(rows) || 'sem resultados'}.`,
    '',
    '## 2. Ambiente e build medido',
    '',
    `- Máquina (do processo de teste): ${ctx.machine.cpu}, ${String(ctx.machine.logicalCores)} threads, ${String(ctx.machine.memoryGiB)} GiB, ${ctx.machine.os} (${ctx.machine.arch}), Node ${ctx.machine.node}.`,
    '- GPU, adaptador ativo, `hardwareAccelerated`, resolução e taxa de atualização do monitor, bateria e versões do Electron/Chromium: gravados no JSON de cada medição de fps (`environment`) e repetidos na linha RNF-04; o medidor recusa o rótulo "prova do M6" sem GPU de hardware.',
    '- Build **não** foi refeito nesta rodada (regra da retomada). Os arquivos abaixo são os que cada medição usa; o hash vai no JSON de cada resultado.',
    '',
    '| Artefato | Arquivo | Bytes | mtime (UTC) | SHA-256 |',
    '| --- | --- | --- | --- | --- |',
    fileLine('Main do app', ctx.build.desktopMain),
    fileLine('Renderer exportado', ctx.build.webIndex),
    fileLine('Hook de observação', ctx.build.hookObserve),
    fileLine('Hook de controle', ctx.build.hookControl),
    '',
    'O app roda **não empacotado** (Electron do repositório executando `apps/desktop`). Para RNF-06 isso torna o veredito INDICATIVO; o oficial é o O4-QA-02. Para RNF-04, RNF-02 e RNF-03 o código medido é o mesmo do empacotado.',
    '',
    '## 3. RNF, método, comando exato, limite e veredito',
    '',
    '| RNF | Método | Comando exato (raiz do repositório) | Limite | Resultado | Veredito |',
    '| --- | --- | --- | --- | --- | --- |',
  );
  for (const row of rows) {
    push(
      `| ${row.item.rnf} | ${cell(row.item.method)} | \`${row.item.command}\` | ${cell(row.item.limit)} | ${cell(row.result)} | **${verdictLabel(row.verdict)}** |`,
    );
  }
  push(
    '',
    'Legenda: ATENDIDO, ATENDIDO_INDICATIVO (limite cumprido em condições não oficiais), NAO_ATENDIDO, NAO_VERIFICADO (não foi possível medir; o motivo está no resultado), NAO_VERIFICADO_AGUARDA_JANELA (ainda não medido: depende de máquina livre).',
    '',
    '## 4. Resultados por requisito',
    '',
  );
  for (const row of rows) {
    push(`### ${row.item.rnf}: ${row.item.title} (${verdictLabel(row.verdict)})`, '');
    if (row.sources.length === 0) {
      push(
        `Não medido ainda. ${row.item.note}.`,
        '',
        `Comando: \`${row.item.command}\` (cerca de ${String(row.item.minutes)} min).`,
        '',
      );
      continue;
    }
    push(row.result, '');
    for (const detail of row.details) push(`- ${detail}`);
    push(`- Arquivos: ${row.sources.map((name) => `\`${name}\``).join(', ')}`, '');
  }

  push(
    '## 5. Modelo de carga: número do PLANO para parâmetro do cenário',
    '',
    'O Escritório é um app desktop, não um serviço HTTP: não escuta porta, então não há k6 nem req/s. A "chegada" é o fluxo de eventos dos hooks, que um agente escreve no spool **independentemente da velocidade do app** (é o equivalente do modelo de chegada constante: o gerador escreve na taxa pedida mesmo que o app atrase, e o atraso aparece como latência ou perda). Toda carga entra pelo caminho real: spool, ingestor, SQLite, IPC, reducer, cena.',
    '',
    '| Número do PLANO | Parâmetro do cenário |',
    '| --- | --- |',
    '| 33 agentes animados (RNF-04, M6) | `--agents 33`: TechLead + 8 leads + 24 subs do `AGENT_CATALOG`, todos com ferramenta aberta (nenhum dorme), 4 eventos/s de troca de ferramenta (`--churn`) |',
    '| 1080p (RNF-04) | área de conteúdo 1920x1080, `--force-device-scale-factor=1`, janela visível |',
    `| >= 55 fps p50, >= 45 fps p5, <= 16 ms p95 | limites do \`evaluateRnf04\`; orçamento = max(16 ms, 1,05 x período do monitor); o 16 ms literal vai junto |`,
    `| p95 <= ${String(RNF_LIMITS.rnf02.p95Ms)} ms, p99 <= ${String(RNF_LIMITS.rnf02.p99Ms)} ms (RNF-02) | 220 sondas por condição (mínimo ${String(RNF_LIMITS.rnf02.minSamples)}), 500 ms + até 250 ms de jitter entre sondas; 1 sessão e 1 + 5 sessões ao fundo (2 eventos/s cada) |`,
    '| 0 perdidos e 0 duplicados, pico de 200 ev/s (RNF-03) | `--rate 200`; 15 % de linhas repetidas de propósito + as 5 primeiras repetidas no fim; app aberto, fechado e aberto depois, reiniciado (fecha normal e `taskkill /F`), 5 sessões |',
    '| 20 mil eventos abrem em <= 2 s, seek <= 200 ms (RNF-05) | `produto-medio --scale 5` (20.934 eventos), 1.000 seeks, pior repetição de 5 |',
    '| ingestão >= 500 ev/s, métricas de 1 milhão <= 300 ms (RNF-07) | 5 sessões intercaladas, lotes de 100/500/1000 e com leitor concorrente; `bench-1m.db` |',
    '| <= 400 MB, <= 3 % CPU ocioso, partida <= 3 s (RNF-06) | 60 s de `getAppMetrics()` por segundo, no prédio e numa sessão de 33 agentes sem eventos; 3 partidas em pasta de dados existente |',
    '',
    '## 6. O que mudou em `tests/perf`',
    '',
    '- `measure:fps --app` agora roda **dentro de um sandbox** (perfil do Electron, LOCALAPPDATA, APPDATA, USERPROFILE e CLAUDE_CONFIG_DIR temporários; trava que recusa o app se uma variável sair do sandbox; o `~/.claude` real nunca é lido nem escrito, e o resultado registra tamanho e mtime do `settings.json` real antes e depois) e escreve no spool uma sessão com os 33 agentes do time. Opções: `--agents`, `--churn`, `--arrival seated|live`, `--settle`, `--repeat`, `--scene-check`, `--allow-busy`. Recusa medir com outra carga pesada na máquina (preflight de processos).',
    '- `--scene-check`: janela oculta, **não mede nada**; prova que a cena chega a `ready` com `agentCount === 33` e guarda uma captura.',
    '- Cenários novos: `measure:latency` (RNF-02), `verify:integrity` (RNF-03), `measure:resources` (RNF-06), `measure:hooks` (RNF-01, envolve o bench do pacote de hooks sem compilar Rust), `bench:db` (RNF-05/07, envolve os benches do pacote db), `report` e `window` (executa o plano da janela em ordem).',
    '- Todo resultado leva: comando exato, máquina, hash e mtime do build, preflight, prova de que o `settings.json` real não mudou, veredito. Resultado de **fumo** (`--smoke`) vai para `results/smoke/` e é sempre `NAO_VERIFICADO`.',
    '- Testes unitários: gerador dos 33 agentes (passa pelo normalizador e pelo reducer reais), sandbox e trava, limites e vereditos (RNF-01..07), latência (offset de relógio, observador do DOM), integridade, recursos, resultados e relatório.',
    '',
    '## 7. Riscos e limitações',
    '',
    '- **GPU integrada e 144 Hz.** O medidor usa o adaptador que o Chromium escolhe (Intel UHD nesta máquina, não a NVIDIA). O orçamento de 16 ms é lido como max(16 ms, 1,05 x período do monitor); o literal vai no JSON.',
    '- **Build não empacotado** (RNF-06 INDICATIVO). Build do app de 2026-10-28 06:41 UTC-3, anterior às correções P-6, P-7, P-8 e CORR-04; o que o build antigo não tem não é achado do produto.',
    '- **Cena assentada.** Com `--arrival seated` os agentes já estão nas mesas quando o app abre (digitando, lendo, comandos, balões trocando a 4 eventos/s); a caminhada de chegada só aparece com `--arrival live`. O medidor registra qual foi usada.',
    '- **Métrica de RAM.** `getAppMetrics().workingSetSize` somado conta páginas compartilhadas uma vez por processo e superestima; os bytes privados subestimam. O RNF-06 não define a métrica: o veredito usa o working set somado (conservador) e o JSON traz os dois (QA-303).',
    '- **CPU.** "3 % de CPU" é lido como parcela da máquina inteira (todos os threads lógicos, como o Gerenciador de Tarefas); a parcela de um núcleo vai junto (QA-303).',
    '- **Tempo de relógio entre processos (RNF-02).** O erro do offset estimado é de no máximo meia ida-e-volta (poucos ms); o tempo de pintura é o primeiro quadro depois do DOM e soma até um quadro. Ambos estão no JSON.',
    '- **Seek de replay pela UI** (RNF-05) não é medido no app: a tela não tem seletor nem gancho de tempo estáveis (QA-307). O bench mede a camada do banco (`loadReplay`, `getSnapshotAtOrBefore`, `readEventsAfter`), sem reducer nem render.',
    '- **Observe com app fechado** (RNF-01): o bench mantém o servidor de teste no ar; o hook de observação só escreve no spool, então a célula "app fechado" é o mesmo caminho de código, argumentado, não medido (QA-305).',
    '- **Outro Electron na máquina.** O pipe de controle é por usuário; dois apps ao mesmo tempo disputam o pipe e distorcem a medição. O preflight recusa medir com outro Electron, compilador ou test runner ativos.',
    '',
    '## 8. Pendente para a janela de testes',
    '',
    `Tempo estimado da janela: cerca de ${String(windowMinutes())} minutos, **uma medição de cada vez**, com o usuário longe do PC (nada em primeiro plano, outros leads parados: nenhum Electron, cargo ou Vitest). Pode-se rodar tudo com um comando (\`pnpm --filter @escritorio/perf window\`, que confere a máquina antes de cada item e gera este relatório no fim) ou item a item, na ordem:`,
    '',
    '| # | Comando exato (raiz do repositório) | Min | O que precisa |',
    '| --- | --- | --- | --- |',
  );
  pendingItems().forEach((item, index) => {
    push(
      `| ${String(index + 1)} | \`${item.command}\` | ${String(item.minutes)} | ${item.needs.join(', ')} |`,
    );
  });
  push(
    '',
    'Depois: `pnpm --filter @escritorio/perf report` regenera este documento; conferir a captura da cena (`results/fps-app-33agents-*.png`) e copiar o resumo para `docs/qa/evidencias/' +
      ctx.date +
      '/perf/`.',
    '',
    `Rodadas já feitas sem relação com velocidade: ${
      done
        .filter((row) => row.item.runnableNow)
        .map((row) => row.item.rnf)
        .join(', ') || 'nenhuma'
    }.`,
    '',
  );
  return `${lines.join('\n')}\n`;
}
