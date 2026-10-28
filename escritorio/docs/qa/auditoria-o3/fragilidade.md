# Auditoria O3 · Fragilidade dos testes (O3-QA-01.1)

Autor: qa-unit-integracao · Data: 2026-10-28 · Máquina: Windows 11, i5-13420H (12 threads), 15,7 GiB, Node 24.22.0, Vitest 5.0.5. O usuário estava usando o PC; todo processo meu rodou em `BelowNormal` e com `--maxWorkers=2`.

Resumo: **0** mocks de banco, **0** `waitForTimeout`, **0** `.only`/`.todo`, **93** asserções fracas em 10.706 `expect` (0,9 %). Os problemas reais são de **tempo**: 2 timeouts reais do office-engine diagnosticados com medição (§2), 5 testes do core que dependem de orçamento de CPU e variaram entre as duas execuções (§3), esperas reais de até 10 s nos testes de tela do web (§4) e 1 teste do desktop que depende do shell que o iniciou (§5).

## 1. Varredura estática (todo o repositório, sem `node_modules`/`dist`/`out`/`.next`/`docs`/`target`)

Comando e saída completos: `docs/qa/evidencias/2026-10-28/o3-qa-01.1/fragilidade-varredura-estatica.txt` (`bash scratchpad/scan.sh`, ripgrep 15.2.0). 291 arquivos de teste/spec/bench.

| Padrão | Ocorrências | Leitura |
|---|---|---|
| `vi.mock`/`doMock` de `better-sqlite3`, `@escritorio/db`, `drizzle-orm` (G-QA-03 exige 0) | **0** em 0 arquivos | OK. O banco é sempre o SQLite real em arquivo temporário (`mkdtemp`/`tmpdir`: 83 usos em 33 arquivos) |
| `jest.mock` | 0 | OK |
| `vi.mock` no total | 49 em 24 arquivos | todos mockam `next/navigation`, `electron`, o adaptador `@/lib/ipc`, o motor Pixi e `engine-loader` (web e `window.test.ts`); nenhum mocka I/O de produto do main |
| `waitForTimeout` | **0** | OK |
| `.skip`/`skipIf` | 6 em 5 arquivos | todos condicionais e explicados: `fuzz.test.ts:115` (`CORE_COVERAGE_RUN`), `perf.test.ts:49,142` (par que se inverte: com a fixture gerada roda o teste, sem ela roda o aviso), `host.real.test.ts:63` (SDK real, `ABAJUR_SDK_REAL=1`), `options.test.ts:285` (só win32), `electron-db.test.ts:31` (sem Electron instalado). Hoje pulam 2 (host.real e `latency.test.ts` por `ESCRITORIO_CTL_BENCH`) no desktop e 1 no web |
| `.only`, `.todo` | 0, 0 | OK |
| `fixme` | 10 em 7 arquivos, **todos em `tests/e2e/specs/`** (F2..F7 e visual) | dono é o sub E2E (O3-QA-01.2); não é teste de pacote |
| `toBeDefined` / `toBeTruthy` / `not.toThrow()` | 48 / 10 / 36 | 93 no total de 10.706 `expect` (0,9 %); o pior arquivo é `brand-assets/src/pixel/data.test.ts` (15 de 63). Nenhum teste inteiro se sustenta só neles (conferi os 5 piores) |
| Snapshot | 2 (`compositor.test.ts:56-57`), `toMatchSnapshot` de **hashes** de imagem (arquivo `__snapshots__/compositor.test.ts.snap` pequeno, revisável); `toHaveScreenshot` só no e2e | OK |
| `setTimeout(` / `sleep(` em teste | 33 em 15 arquivos / 1 | ver §4 e §6 |
| `Date.now()` / `new Date()` | 31 / 17 | metade com relógio injetado; o resto no e2e do desktop e nos testes de watchdog (§6) |
| `Math.random` | 4 | só em testes que **provam** que o código não o usa |
| `performance.now()` | 69 em 18 | medições e orçamentos (§3, §6) |
| `useFakeTimers` | 25 em 13 | bom uso |
| Timeouts explícitos por teste | 197 em 45 arquivos (+ 8 `vi.setConfig({testTimeout})` no db, `testTimeout: 60_000` no hooks) | o `db` e o `hooks` têm margem grande; ver §2 para quem não tem |
| Rede real | 8 `fetch(` (3 arquivos, todos `tests/e2e/specs/security` contra `app://` ou o alvo do teste de CSP); hosts reais (`anthropic.com`, `github.com`) só como **dado** de allowlist em `external-allowlist.test.ts` e `verify-supply-chain.test.mjs` | nenhuma conexão externa de verdade; `csp.spec.ts:146` faz `fetch('https://example.com/')` para provar que a CSP/`webRequest` bloqueia |
| Dependência de ordem | 10 usos de `describe.concurrent`/`sequential` em 4 arquivos; nenhum `beforeAll` encadeando estado entre testes que eu tenha visto; as 2 execuções passaram no mesmo conjunto (exceto o core e o office-engine, §2-3) | sem achado |

## 2. Os 2 timeouts do office-engine: diagnóstico medido

Sintoma (relato do lead-qa em `turbo run test`; reproduzi o primeiro na minha **execução 1**): `src/index.test.ts` ("exposes the public entry points of API.md") estourou **5.000 ms**; `src/render/lights.test.ts` ("baked images equal lightAt pixel by pixel") chegou a **2.110 ms** (run 1) e **1.793 ms** (run 2) de 5.000. Na minha execução 2, `index.test.ts` passou em 1.826 ms.

Não há `vitest.config.ts` em `packages/office-engine`: vale o `testTimeout` padrão de **5.000 ms**, ambiente `node`.

### 2.1 `index.test.ts`: o `import()` dinâmico do motor inteiro está dentro do teste

- O teste faz `await import('./index.ts')` (linha 5). O módulo carrega `office.ts` → `pixi.js` 8.22 (centenas de módulos), todos transformados pelo Vite na hora. Esse tempo conta como tempo **do teste**.
- **Medição** (`office-engine-timeouts.txt`, cache de módulos desligado = partida fria, 1 worker):
  - tempo do `import()` dentro do teste, 6 amostras: 1.951, 1.779, 1.720, 1.724, 1.879, 1.768 ms (média ≈ 1.800 ms, 36 % do timeout);
  - o teste real, isolado: 2.173, 3.150, 1.677 ms; sob carga sintética (10 processos de CPU em `BelowNormal`): 1.472-1.890 ms; na suíte inteira com `maxWorkers=2`: 1.684-1.993 ms isolado, 1.567-2.587 ms sob carga (**52 % do timeout** no pior caso medido);
  - minha execução 1 (usuário usando o PC + outras frentes compilando/rodando testes): **5.018 ms**, 2,8× acima do tempo isolado.
- **Causa:** custo fixo alto (≈ 1,8 s de transformação do grafo do Pixi, não é cálculo) dentro de um teste com orçamento de 5 s; qualquer lentidão ≥ 2,8× (a máquina ocupada) estoura. Não é bug do produto nem do Pixi.
- **Correção provada** (probe em `scratchpad/oe-probe/index.static.test.ts`, mesmo `expect`, importação estática no topo do arquivo): o tempo do **teste** cai para **1-2 ms** (o custo passa para a fase de import do arquivo, que o `testTimeout` não limita). Medi 6×: 1, 2, 1, 2, 2, 1 ms. Alternativa mínima: `it('…', { timeout: 30_000 }, …)`; a estática é melhor porque também protege o `hookTimeout`.
- **Dono / ação:** frontend (`packages/office-engine`). Trocar para `import * as mod from './index.ts'` no topo do teste e, se quiser rede de segurança, criar `vitest.config.ts` com `testTimeout: 15_000` justificado no comentário (import frio do Pixi ≈ 2 s).

### 2.2 `lights.test.ts`: 88.816 chamadas de `expect().toEqual()` para ~31 ms de cálculo

- O teste compara cada pixel de 28 imagens (7 faixas de luz × 4 luzes de amostra) com `expect(got).toEqual([...])` **dentro do laço**. Contei com `lights-cost.mjs`: **88.816 pixels** (66.752 acesos e 22.064 apagados), ou seja, 88.816 asserções, cada uma alocando um array.
- **Cálculo puro** (assar as 28 imagens + recomputar `lightAt`): 21,9 ms + 9,4 ms = **31 ms**. O resto do tempo é `expect`.
- **Medição** (probes idênticos, 1 worker, cache frio): formato **original** 906, 492, 480 ms isolado e 795, 715, 845 ms sob carga; formato **proposto** (laço com números, no máximo 5 divergências guardadas, **um** `expect` por imagem) **71, 34, 58 ms** isolado e 74, 50, 58 ms sob carga: **≈ 10-15× mais rápido**, com a mesma cobertura de pixels e a mesma mensagem útil se divergir (pixel e valores). O teste real dentro da suíte (com outros 20 arquivos disputando 2 workers) levou 531-898 ms isolado e 728-923 ms sob carga na minha medição e **2.110 / 1.793 ms** nas minhas execuções 1 e 2 (máquina ocupada).
- **Causa:** custo de ~10-24 µs por `expect` x 88.816 = 0,5-2 s que escala com a CPU disputada. É defeito do **teste** (asserções por pixel), não do produto.
- **Correção:** `packages/office-engine/src/render/lights.test.ts:22-47`, substituir o `expect` por pixel por acumulação de divergências e um `expect(mismatches, '<owner> in <band>').toEqual([])` por imagem (probe completo em `docs/qa/evidencias/2026-10-28/o3-qa-01.1/office-engine-probe-lights.fixed.test.ts`). Dono: frontend.

### 2.3 Resumo do orçamento

| Teste | Isolado (cache frio) | Sob carga | Minha execução 1 | Minha execução 2 | Limite | Maior fração medida |
|---|---|---|---|---|---|---|
| `index.test.ts` exposes the public entry points | 1,7-2,0 s (3,2 s no teste real isolado, 1ª amostra) | 1,6-2,6 s | **5.018 ms (falhou)** | 1.826 ms | 5.000 ms | **100,4 %** (run 1) |
| `lights.test.ts` baked images equal lightAt | 0,5-0,9 s | 0,7-0,9 s | 2.110 ms | 1.793 ms | 5.000 ms | 42 % |

## 3. Testes do core que dependem de orçamento de CPU (as duas execuções deram resultados diferentes)

Core: run 1 = 792/794 (falhas `redos` estática e `redos` engine completo); run 2 = 791/794 (falhas `cardinality` n log n, `redos` regra `slack_token` e `redos` engine completo; **a análise estática passou**). Duração do arquivo `redos.test.ts`: 604 s e 635 s (≈ 10 min só nele).

| Teste | Limite | Run 1 | Run 2 | Referências |
|---|---|---|---|---|
| `redos.test.ts:204-221` engine completo | ≤ 200 ms de CPU da thread | **422 ms** ("x-amz-security-token=") | **735 ms** ("-Token=") | lead-seguranca: 140 ms e 173 ms (máquina livre), 516 ms (árvore suja) |
| `redos.test.ts` regra `slack_token` | ≤ 50 ms | passou | **51 ms** | 46 ms (evidência de seguranca, 2026-10-28) |
| `cardinality.test.ts:91` "4× the agents costs < 8× the time" | razão < 8 (orçamento 49,66) | passou | **50,52 > 49,66** | — |
| `redos.test.ts:123-146` análise estática (recheck) | 0 regexes não seguras | 204/207 seguras (3 polinomiais) | 207/207 | QA-104 |

- **Causa:** limites absolutos de milissegundos de CPU em teste unitário; a folga medida na máquina livre é de 15-30 % (140-173 de 200 ms) e a máquina real nunca está livre. O próprio arquivo já tem o aviso ("a time budget is meaningless under V8 coverage"). Não classifico como defeito de produto: o engine tem `budgetMs` e falha fechado (SR-061).
- **Classificação:** orçamento de tempo apertado (QA-105), com a exceção da análise estática (QA-104), cujo veredito muda sem mudar o ambiente de forma que explique.
- **Reexecução isolada** (`core-timing-isolado.txt`: `redos.test.ts -t adversarial` + `cardinality.test.ts`, 1 worker, duas vezes seguidas, mesma máquina em uso): engine completo **203 ms (falhou por 3 ms)** e depois **125 ms (passou)**; regra mais cara 23,5 ms de 50; cardinalidade 1.000 → 4.000 agentes 3,9 → 14,2 e 3,9 → 15,5 ms (passou). Mesmo código, mesma carga, 125 e 203 ms em sequência: o limite de 200 ms está dentro do ruído. A análise estática, rodada isolada só para as 3 regras `assignment_*` (3 sementes × 2 repetições, `redos-assignment-recheck.txt`): **18/18 seguras** (9-13 s cada).

## 4. Esperas reais nos testes de tela do web

| Arquivo:linha | Espera | Efeito |
|---|---|---|
| `components/console/session-console.test.tsx:118` | `setTimeout(resolve, 10_000)` (esperar a janela de 5 respostas / 10 s) | teste mais lento de todos os pacotes (15,1 s e 15,5 s); só lentidão |
| `components/console/session-console.cards.test.tsx:62` | 900 ms reais | lentidão; a favor da máquina lenta |
| `components/console/session-console.cards.test.tsx:105-107` | 400 ms, `ratio(0.2)`, 600 ms e `expect(aria-disabled)` | **risco de falso vermelho**: se o `setTimeout(400)` atrasar além de 700 ms de relógio real, o cartão destrava antes do `expect`. Assume a ordem das esperas |
| `lib/ipc/ipc.test.tsx:319`, `lib/scene/store.test.ts:395` | 160 ms, 50 ms | baixo |

O web inteiro leva 285-318 s por execução, boa parte por isso e por `store.test.ts` (reprodução 16× de 3 fixtures, 7-10 s). QA-111.

## 5. Testes que dependem do ambiente que os iniciou

- `apps/desktop/src/main/control/key/ctl-key.test.ts:476` falha quando o Vitest é iniciado do PowerShell 7 (variável `PSModulePath` herdada quebra o `Get-Acl` do Windows PowerShell 5.1) e **esconde a causa** (`Error('Get-Acl failed')`). 3 de 3 falhas pelo `pnpm` no PowerShell 7; 2 de 2 passes pelo Git Bash. Provei a causa reproduzindo com `PSModulePath` copiado do PowerShell 7. QA-106.
- Os testes de integração do desktop que usam o **exe real** (`runtime.e2e.test.ts`, `ingest/race.test.ts`, `pipe-server.exe.test.ts`, `ingest/worker.test.ts`) leem o `escritorio-hook.exe` de `packages/hooks/native/target/…`, que é o artefato **mutável** de outro lead. Entre as minhas 2 execuções-base (10:14-10:24, exe de 09:45 em `release/`) e as minhas reexecuções de mutação (≈ 11:50), o exe foi recompilado (11:48) e **7 testes passaram a falhar** (RNF-11 "97 execuções", RNF-02, canário da chave da API, "REAL hook … still writes into the protected spool"…: `expected 0 to be greater than or equal to 97`). Não é regressão que eu possa atribuir: é estado intermediário da CORR-04. Mas o acoplamento a um binário mutável sem cópia fixada é uma fragilidade (QA-122).
- Desktop: `apps/desktop/src/main/port-owner.test.ts` (arquivo novo de outro lead, apareceu durante a rodada) falhou nas minhas reexecuções completas ("finds the listener by PID and refuses a Node server that is not Next.js"). Não medi isoladamente; registrado como estado parcial do disco.

## 6. Testes de orçamento de tempo em teste de unidade/integração (lista completa do que encontrei)

Todos passaram nas minhas 2 execuções (exceto os citados em §3), mas decidem por relógio real:

| Arquivo:linha | Limite |
|---|---|
| `packages/office-engine/src/sim/sim.test.ts:181-183` | média por quadro < 2 ms (33 agentes) · QA-110 |
| `apps/desktop/src/main/ingest/watchdog.test.ts:177-186` | espera real de ≥ 5,5 s e `elapsed` entre `BATCH_JOB_LIMIT_MS − 100` e `+ 2.500` ms (12,4 s de teste) |
| `apps/desktop/src/main/control/integration/control.integration.test.ts:244-293` | janelas de 1.200-1.800 ms e 2.300-3.000 ms; `before-quit` < 1.000 ms |
| `apps/desktop/src/main/control/server/pipe-server.test.ts:251, 345-346, 409, 426` | ≥ 100 ms; 250-1.500 ms; ≤ 1.000 ms |
| `apps/desktop/src/session-host/manager.test.ts:854` | < 170 ms ("três paradas sequenciais levariam ≥ 180 ms") |
| `apps/desktop/src/main/ingest/worker.test.ts:246`, `ipc/e2e/runtime.e2e.test.ts:238` | RNF-02 p95 ≤ 1 s / p99 ≤ 2 s (13,0 s e 8,9 s de teste) |
| `apps/web/src/lib/scene/perf.test.ts:131` | abrir ≤ 2.000 ms, seek ≤ 200 ms (RNF-05) |
| `packages/core/src/redact/security-review.test.ts:506` | < 2.000 ms |
| `apps/desktop/src/main/control/host/token-check.test.ts:100` | < 15.000 ms |

QA-118 (desktop/web) e QA-105/110 (core/office-engine). Recomendação única: mover para um alvo `pnpm test:budget` (ou `bench`) rodado na janela, como o core já faz com `CORE_COVERAGE_RUN`.

## 7. Estabilidade: cada suíte duas vezes seguidas

Tabela completa em `docs/qa/evidencias/2026-10-28/o3-qa-01.1/suites-2x-tabela.md` (copiada no relatório). Resumo:

| Pacote | Run 1 | Run 2 | Igual? | Teste mais lento / % do timeout |
|---|---|---|---|---|
| contracts | 552/552 | 552/552 | sim | 1.118 ms / 22 % |
| design-tokens | 144/144 | 144/144 | sim | 2.042 ms (`freshness`) / 41 % (timeout 60 s no teste) |
| brand-assets | 102/102 | 102/102 | sim | **2.670 ms / 53 %** (`assets.test.ts`, sem timeout próprio) |
| db | 416/416 | 416/416 | sim | **2.628 ms / 53 %** (`mapping.test.ts`) e **2.511 ms / 50 %** (`refresh.test.ts`), sem timeout próprio |
| hooks | 270/270 | 270/270 | sim | 9.759 ms / 16 % (timeout 60 s) |
| office-engine | 250/251 (timeout) | 251/251 | **não** | **5.018 ms / 100 %** · QA-107 |
| web | 899 + 1 pulado | 899 + 1 pulado | sim | 15,5 s (timeout 90 s) |
| desktop | 1.602 + 1 falha + 2 pulados | idem | sim | 20,8 s (`worker.test.ts`, timeout 60 s) · a falha é QA-106 |
| core | 792/794 | 791/794 | **não** | `redos.test.ts` 508 s / 34 % do timeout de 1.500 s · QA-104/105 |
| `scripts` (`node --test`) | 177/177 (64 s) | 177/177 (61 s) | sim | — |

Testes com mais de 50 % do `testTimeout` **efetivo**: `index.test.ts` (office-engine, 100 % no run 1), `assets.test.ts` (53 %), `mapping.test.ts` (53 %), `refresh.test.ts` (50 %). Os demais "lentos" têm timeout explícito folgado (hooks 60 s; web 30-90 s; desktop 10-120 s).

## 8. Reexecuções focadas (isolado, hoje)

Ver `docs/qa/evidencias/2026-10-28/o3-qa-01.1/`: `office-engine-timeouts.txt` (§2), `redos-assignment-recheck.txt` (reexecução do `recheck` só nas 3 regras `assignment_*` com 3 sementes × 2 repetições; resultado resumido em `achados.md` QA-104) e `core-run{1,2}-redos.txt`.
