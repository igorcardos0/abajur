# Relatório de carga e desempenho: Escritório (2026-10-28)

Gerado por `pnpm --filter @escritorio/perf report` em 2026-10-28T13:29:45.141Z, a partir dos JSON de `tests/perf/results/` (git-ignorados; cópia resumida em `docs/qa/evidencias/2026-10-28/perf/`). Tarefa O3-QA-01.3, subagente qa-performance-carga.

## 1. Estado desta entrega

**Parcial: 5 de 6 medições aguardam a janela de testes** (máquina livre, janela visível, GPU). O usuário estava usando o PC na rodada de retomada; por isso nenhuma medição cujo número dependa de máquina quieta foi feita (fps, latência, CPU/RAM, tempo de spawn dos hooks, vazão do banco). Essas linhas estão em `NAO_VERIFICADO_AGUARDA_JANELA`, com o comando exato na tabela e na seção 8. Nenhum número de fumo foi gravado como resultado.

Resumo dos vereditos: 5 x NAO_VERIFICADO_AGUARDA_JANELA, 1 x informativo, 1 x ATENDIDO.

## 2. Ambiente e build medido

- Máquina (do processo de teste): 13th Gen Intel(R) Core(TM) i5-13420H, 12 threads, 15.7 GiB, win32 10.0.26300 (x64), Node 24.22.0.
- GPU, adaptador ativo, `hardwareAccelerated`, resolução e taxa de atualização do monitor, bateria e versões do Electron/Chromium: gravados no JSON de cada medição de fps (`environment`) e repetidos na linha RNF-04; o medidor recusa o rótulo "prova do M6" sem GPU de hardware.
- Build **não** foi refeito nesta rodada (regra da retomada). Os arquivos abaixo são os que cada medição usa; o hash vai no JSON de cada resultado.

| Artefato | Arquivo | Bytes | mtime (UTC) | SHA-256 |
| --- | --- | --- | --- | --- |
| Main do app | `apps/desktop/dist/main/index.mjs` | 331588 | 2026-10-28T09:41:52.822Z | `12248182daf0df985b7d6ad8e95f3026675af1df14eee5c0ce3de888135254c2` |
| Renderer exportado | `apps/web/out/index.html` | 17374 | 2026-10-28T09:41:51.853Z | `cec74ffff5cbf6fb85814a877fe863e5170bd2070aa0f38617c0f9b6cd6275eb` |
| Hook de observação | `packages/hooks/native/target/release/escritorio-hook.exe` | 1913344 | 2026-10-28T12:45:54.160Z | `56f3832aac0194a863cb7093b9a329360f37850504276677599625067c5e183c` |
| Hook de controle | `packages/hooks/native/target/release/escritorio-hook-ctl.exe` | 282112 | 2026-10-28T10:16:16.299Z | `7d0c26f70d67ab0672605990c9b2a8798bae0e56db76e406a6e75d1cfad6df05` |

O app roda **não empacotado** (Electron do repositório executando `apps/desktop`). Para RNF-06 isso torna o veredito INDICATIVO; o oficial é o O4-QA-02. Para RNF-04, RNF-02 e RNF-03 o código medido é o mesmo do empacotado.

## 3. RNF, método, comando exato, limite e veredito

| RNF | Método | Comando exato (raiz do repositório) | Limite | Resultado | Veredito |
| --- | --- | --- | --- | --- | --- |
| RNF-04 | light test page must pass and heavy one must fail, on the same machine and Chromium | `pnpm --filter @escritorio/perf measure:fps --self-test` | exit 0: light passes, heavy fails | not measured yet | **NAO_VERIFICADO_AGUARDA_JANELA** |
| RNF-04 | Chromium trace (DrawFrame) cross-checked with a requestAnimationFrame sampler, 2 s warm-up discarded, 10 s window, sandboxed app on a 33-agent team scene with 4 events/s of churn; 3 separate launches | `pnpm --filter @escritorio/perf measure:fps --app --agents 33 --repeat 3` | fps p50 >= 55, fps p5 >= 45, frame interval p95 <= max(16 ms, 1.05 x refresh period); strict 16 ms reported too | not measured yet | **NAO_VERIFICADO_AGUARDA_JANELA** |
| RNF-04 | same as above with the TechLead and the 8 leads only | `pnpm --filter @escritorio/perf measure:fps --app --agents 9 --repeat 3` | same limits (informative: 9 agents is not the requirement) | not measured yet | **informativo** |
| RNF-01 | packages/hooks/bench/hooks-bench.mjs x 3 executions, 300 spawns per condition, floor measured in the same execution; no Rust is built | `pnpm --filter @escritorio/perf measure:hooks` | control: p95 <= 20 ms app open, <= 10 ms app closed (literal) and p95 minus floor <= 10 ms (L-QA-02); observe p95 <= 50 ms | not measured yet | **NAO_VERIFICADO_AGUARDA_JANELA** |
| RNF-02 | append of a probe line to the spool until its text is in the accessible list (RF-22); 220 probes per condition with jitter; 1 session, then 1 + 5 background sessions; clock offset estimated by round trips | `pnpm --filter @escritorio/perf measure:latency` | p95 <= 1000 ms, p99 <= 2000 ms, >= 200 events, 0 lost | not measured yet | **NAO_VERIFICADO_AGUARDA_JANELA** |
| RNF-06 | getAppMetrics() every second for 60 s in the building and in a 33-agent session; cold start = _electron.launch until the h1, 3 launches on an existing data folder; unpackaged build | `pnpm --filter @escritorio/perf measure:resources` | RAM <= 400 MB, CPU <= 3 %, cold start <= 3000 ms | not measured yet | **NAO_VERIFICADO_AGUARDA_JANELA** |
| RNF-05 / RNF-07 | packages/db benches (replay of ~21 thousand events, ingestion of 5 interleaved sessions, metrics over 1 million events), judged again here against the PLANO limits | `pnpm --filter @escritorio/perf bench:db` | open <= 2000 ms and seek <= 200 ms; ingestion >= 500 ev/s; project metrics <= 300 ms over 1000000 events | not measured yet | **NAO_VERIFICADO_AGUARDA_JANELA** |
| RNF-03 | fixtures written to the spool of a sandboxed app (replays on purpose, 200 events/s peak) with the app open, closed then opened, restarted (closed and killed) and 5 sessions; database read read-only afterwards and compared with the ids written and the .expected.json | `pnpm --filter @escritorio/perf verify:integrity` | 0 lost, 0 duplicated, 0 invented, kinds equal to the .expected.json, integrity_check ok | app-open: 2956 expected, 2956 in the database, 0 missing, 0 duplicated, 0 invented, 0 kind differences \| closed-then-open: 2956 expected, 2956 in the database, 0 missing, 0 duplicated, 0 invented, 0 kind differences \| restart-graceful: 2956 expected, 2956 in the database, 0 missing, 0 duplicated, 0 invented, 0 kind differences \| restart-killed: 2956 expected, 2956 in the database, 0 missing, 0 duplicated, 0 invented, 0 kind differences \| five-sessions: 6468 expected, 6468 in the database, 0 missing, 0 duplicated, 0 invented, 0 kind differences | **ATENDIDO** |
| RNF-04 | same as the first, to show the meter did not drift during the window | `pnpm --filter @escritorio/perf measure:fps --self-test` | exit 0: light passes, heavy fails | not measured yet | **NAO_VERIFICADO_AGUARDA_JANELA** |

Legenda: ATENDIDO, ATENDIDO_INDICATIVO (limite cumprido em condições não oficiais), NAO_ATENDIDO, NAO_VERIFICADO (não foi possível medir; o motivo está no resultado), NAO_VERIFICADO_AGUARDA_JANELA (ainda não medido: depende de máquina livre).

## 4. Resultados por requisito

### RNF-04: Self-test of the frame meter (before) (NAO_VERIFICADO_AGUARDA_JANELA)

Não medido ainda. measures frame rate: waits for the window.

Comando: `pnpm --filter @escritorio/perf measure:fps --self-test` (cerca de 1 min).

### RNF-04: Frame rate, 33 agents, 1080p, 3 runs (NAO_VERIFICADO_AGUARDA_JANELA)

Não medido ainda. measures frame rate: waits for the window.

Comando: `pnpm --filter @escritorio/perf measure:fps --app --agents 33 --repeat 3` (cerca de 3 min).

### RNF-04: Frame rate, 9 agents (curve point), 3 runs (informativo)

Não medido ainda. measures frame rate: waits for the window.

Comando: `pnpm --filter @escritorio/perf measure:fps --app --agents 9 --repeat 3` (cerca de 3 min).

### RNF-01: Hook overhead (NAO_VERIFICADO_AGUARDA_JANELA)

Não medido ainda. process-creation timing depends on a quiet machine.

Comando: `pnpm --filter @escritorio/perf measure:hooks` (cerca de 4 min).

### RNF-02: Event to screen (NAO_VERIFICADO_AGUARDA_JANELA)

Não medido ainda. latency depends on a quiet machine.

Comando: `pnpm --filter @escritorio/perf measure:latency` (cerca de 8 min).

### RNF-06: Resources at rest and cold start (NAO_VERIFICADO_AGUARDA_JANELA)

Não medido ainda. CPU and start time depend on a quiet machine; the verdict is INDICATIVO (unpackaged build), the official one is O4-QA-02.

Comando: `pnpm --filter @escritorio/perf measure:resources` (cerca de 6 min).

### RNF-05 / RNF-07: Replay and database benches (NAO_VERIFICADO_AGUARDA_JANELA)

Não medido ainda. throughput numbers depend on a quiet machine (the bench takes about 35 minutes).

Comando: `pnpm --filter @escritorio/perf bench:db` (cerca de 35 min).

### RNF-03: Integrity: nothing lost, nothing duplicated (ATENDIDO)

app-open: 2956 expected, 2956 in the database, 0 missing, 0 duplicated, 0 invented, 0 kind differences | closed-then-open: 2956 expected, 2956 in the database, 0 missing, 0 duplicated, 0 invented, 0 kind differences | restart-graceful: 2956 expected, 2956 in the database, 0 missing, 0 duplicated, 0 invented, 0 kind differences | restart-killed: 2956 expected, 2956 in the database, 0 missing, 0 duplicated, 0 invented, 0 kind differences | five-sessions: 6468 expected, 6468 in the database, 0 missing, 0 duplicated, 0 invented, 0 kind differences

- Arquivos: `rnf-03-integrity-2026-10-28T13-26-55-915Z.json`

### RNF-04: Self-test of the frame meter (after) (NAO_VERIFICADO_AGUARDA_JANELA)

Não medido ainda. measures frame rate: waits for the window.

Comando: `pnpm --filter @escritorio/perf measure:fps --self-test` (cerca de 1 min).

## 5. Modelo de carga: número do PLANO para parâmetro do cenário

O Escritório é um app desktop, não um serviço HTTP: não escuta porta, então não há k6 nem req/s. A "chegada" é o fluxo de eventos dos hooks, que um agente escreve no spool **independentemente da velocidade do app** (é o equivalente do modelo de chegada constante: o gerador escreve na taxa pedida mesmo que o app atrase, e o atraso aparece como latência ou perda). Toda carga entra pelo caminho real: spool, ingestor, SQLite, IPC, reducer, cena.

| Número do PLANO | Parâmetro do cenário |
| --- | --- |
| 33 agentes animados (RNF-04, M6) | `--agents 33`: TechLead + 8 leads + 24 subs do `AGENT_CATALOG`, todos com ferramenta aberta (nenhum dorme), 4 eventos/s de troca de ferramenta (`--churn`) |
| 1080p (RNF-04) | área de conteúdo 1920x1080, `--force-device-scale-factor=1`, janela visível |
| >= 55 fps p50, >= 45 fps p5, <= 16 ms p95 | limites do `evaluateRnf04`; orçamento = max(16 ms, 1,05 x período do monitor); o 16 ms literal vai junto |
| p95 <= 1000 ms, p99 <= 2000 ms (RNF-02) | 220 sondas por condição (mínimo 200), 500 ms + até 250 ms de jitter entre sondas; 1 sessão e 1 + 5 sessões ao fundo (2 eventos/s cada) |
| 0 perdidos e 0 duplicados, pico de 200 ev/s (RNF-03) | `--rate 200`; 15 % de linhas repetidas de propósito + as 5 primeiras repetidas no fim; app aberto, fechado e aberto depois, reiniciado (fecha normal e `taskkill /F`), 5 sessões |
| 20 mil eventos abrem em <= 2 s, seek <= 200 ms (RNF-05) | `produto-medio --scale 5` (20.934 eventos), 1.000 seeks, pior repetição de 5 |
| ingestão >= 500 ev/s, métricas de 1 milhão <= 300 ms (RNF-07) | 5 sessões intercaladas, lotes de 100/500/1000 e com leitor concorrente; `bench-1m.db` |
| <= 400 MB, <= 3 % CPU ocioso, partida <= 3 s (RNF-06) | 60 s de `getAppMetrics()` por segundo, no prédio e numa sessão de 33 agentes sem eventos; 3 partidas em pasta de dados existente |

## 6. O que mudou em `tests/perf`

- `measure:fps --app` agora roda **dentro de um sandbox** (perfil do Electron, LOCALAPPDATA, APPDATA, USERPROFILE e CLAUDE_CONFIG_DIR temporários; trava que recusa o app se uma variável sair do sandbox; o `~/.claude` real nunca é lido nem escrito, e o resultado registra tamanho e mtime do `settings.json` real antes e depois) e escreve no spool uma sessão com os 33 agentes do time. Opções: `--agents`, `--churn`, `--arrival seated|live`, `--settle`, `--repeat`, `--scene-check`, `--allow-busy`. Recusa medir com outra carga pesada na máquina (preflight de processos).
- `--scene-check`: janela oculta, **não mede nada**; prova que a cena chega a `ready` com `agentCount === 33` e guarda uma captura.
- Cenários novos: `measure:latency` (RNF-02), `verify:integrity` (RNF-03), `measure:resources` (RNF-06), `measure:hooks` (RNF-01, envolve o bench do pacote de hooks sem compilar Rust), `bench:db` (RNF-05/07, envolve os benches do pacote db), `report` e `window` (executa o plano da janela em ordem).
- Todo resultado leva: comando exato, máquina, hash e mtime do build, preflight, prova de que o `settings.json` real não mudou, veredito. Resultado de **fumo** (`--smoke`) vai para `results/smoke/` e é sempre `NAO_VERIFICADO`.
- Testes unitários: gerador dos 33 agentes (passa pelo normalizador e pelo reducer reais), sandbox e trava, limites e vereditos (RNF-01..07), latência (offset de relógio, observador do DOM), integridade, recursos, resultados e relatório.

## 7. Riscos e limitações

- **GPU integrada e 144 Hz.** O medidor usa o adaptador que o Chromium escolhe (Intel UHD nesta máquina, não a NVIDIA). O orçamento de 16 ms é lido como max(16 ms, 1,05 x período do monitor); o literal vai no JSON.
- **Build não empacotado** (RNF-06 INDICATIVO). Build do app de 2026-10-28 06:41 UTC-3, anterior às correções P-6, P-7, P-8 e CORR-04; o que o build antigo não tem não é achado do produto.
- **Cena assentada.** Com `--arrival seated` os agentes já estão nas mesas quando o app abre (digitando, lendo, comandos, balões trocando a 4 eventos/s); a caminhada de chegada só aparece com `--arrival live`. O medidor registra qual foi usada.
- **Métrica de RAM.** `getAppMetrics().workingSetSize` somado conta páginas compartilhadas uma vez por processo e superestima; os bytes privados subestimam. O RNF-06 não define a métrica: o veredito usa o working set somado (conservador) e o JSON traz os dois (QA-303).
- **CPU.** "3 % de CPU" é lido como parcela da máquina inteira (todos os threads lógicos, como o Gerenciador de Tarefas); a parcela de um núcleo vai junto (QA-303).
- **Tempo de relógio entre processos (RNF-02).** O erro do offset estimado é de no máximo meia ida-e-volta (poucos ms); o tempo de pintura é o primeiro quadro depois do DOM e soma até um quadro. Ambos estão no JSON.
- **Seek de replay pela UI** (RNF-05) não é medido no app: a tela não tem seletor nem gancho de tempo estáveis (QA-307). O bench mede a camada do banco (`loadReplay`, `getSnapshotAtOrBefore`, `readEventsAfter`), sem reducer nem render.
- **Observe com app fechado** (RNF-01): o bench mantém o servidor de teste no ar; o hook de observação só escreve no spool, então a célula "app fechado" é o mesmo caminho de código, argumentado, não medido (QA-305).
- **Outro Electron na máquina.** O pipe de controle é por usuário; dois apps ao mesmo tempo disputam o pipe e distorcem a medição. O preflight recusa medir com outro Electron, compilador ou test runner ativos.

## 8. Pendente para a janela de testes

Tempo estimado da janela: cerca de 61 minutos, **uma medição de cada vez**, com o usuário longe do PC (nada em primeiro plano, outros leads parados: nenhum Electron, cargo ou Vitest). Pode-se rodar tudo com um comando (`pnpm --filter @escritorio/perf window`, que confere a máquina antes de cada item e gera este relatório no fim) ou item a item, na ordem:

| # | Comando exato (raiz do repositório) | Min | O que precisa |
| --- | --- | --- | --- |
| 1 | `pnpm --filter @escritorio/perf measure:fps --self-test` | 1 | quiet-machine, visible-window, gpu, one-electron-at-a-time |
| 2 | `pnpm --filter @escritorio/perf measure:fps --app --agents 33 --repeat 3` | 3 | quiet-machine, visible-window, gpu, one-electron-at-a-time |
| 3 | `pnpm --filter @escritorio/perf measure:fps --app --agents 9 --repeat 3` | 3 | quiet-machine, visible-window, gpu, one-electron-at-a-time |
| 4 | `pnpm --filter @escritorio/perf measure:hooks` | 4 | quiet-machine, native-binaries |
| 5 | `pnpm --filter @escritorio/perf measure:latency` | 8 | quiet-machine, visible-window, one-electron-at-a-time |
| 6 | `pnpm --filter @escritorio/perf measure:resources` | 6 | quiet-machine, visible-window, one-electron-at-a-time |
| 7 | `pnpm --filter @escritorio/perf bench:db` | 35 | quiet-machine |
| 8 | `pnpm --filter @escritorio/perf measure:fps --self-test` | 1 | quiet-machine, visible-window, gpu, one-electron-at-a-time |

Depois: `pnpm --filter @escritorio/perf report` regenera este documento; conferir a captura da cena (`results/fps-app-33agents-*.png`) e copiar o resumo para `docs/qa/evidencias/2026-10-28/perf/`.

Rodadas já feitas sem relação com velocidade: RNF-03.

