# Auditoria O3 · Achados do qa-unit-integracao (O3-QA-01.1)

Autor: qa-unit-integracao · Data: 2026-10-28. Formato de `docs/qa/estrategia.md` §2.5; severidade pelo critério da §2.4 (dúvida = a maior). Numeração a partir de **QA-101**; o lead-qa consolida e renumera. Nenhum arquivo de produto foi alterado; nenhum valor do corpus de segredos aparece aqui. Todos os achados abaixo estão **abertos, ciclo 1/3**.

Contexto que vale para todos (atualizado ao fim da rodada: `apps/desktop/dist` foi refeito por outro lead às 12:08, SHA-256 `427aa387f9ad00876c331bbf01518a0d34080484c9810b82c1c39202af565c54`; QA-101 e QA-102 foram reconferidos no `dist` novo): rodei contra o **código-fonte do disco de hoje** (editado por outros leads durante a rodada) e, onde falo do app, contra o build `apps/desktop/dist` de 2026-10-28 06:41 (SHA-256 de `main/index.mjs` `12248182daf0df985b7d6ad8e95f3026675af1df14eee5c0ce3de888135254c2`). O que o build antigo não tem (P-6, P-7, P-8) **não** está nesta lista.

## Resumo por área dona

| Área dona | ALTA | MEDIA | BAIXA | IDs |
|---|---|---|---|---|
| backend | 3 | 9 | 1 | ALTA 101, 102, 103 · MEDIA 104 (cópia ao lead-seguranca), 105, 106, 109, 112, 115, 118 (com frontend), 121, 122 · BAIXA 116 |
| frontend | 0 | 5 | 1 | MEDIA 107, 108, 110, 111, 118 (parte web) · BAIXA 113 |
| qa | 0 | 0 | 3 | BAIXA 114, 117, 119 |
| infra | 0 | 0 | 1 | BAIXA 120 (informativo); co-dona de 109 e 122 |
| seguranca (cópia, para decidir o SEC-NNN) | — | — | — | 102 (SR-040), 104 (SR-071), 115 (RNF-08) |

Total: **22 achados** (3 ALTA, 13 MEDIA, 6 BAIXA). Nenhuma CRITICA. As três ALTA bloqueiam o gate pelo PROTOCOLO §8 até a correção do dono.

Os achados estão em ordem de número, não de severidade; a severidade está em cada item.

---|---|---|---|---|
| backend | 4 | 8 | 2 | 101, 102, 103, 104 · 105, 106, 109, 112, 115, 118, 121, 122 · 116, 117 |
| frontend | 0 | 3 | 1 | 107, 108, 110, 111 (111 BAIXA para o 700 ms UI: ver texto) · 113 BAIXA |
| seguranca (copiado) | 1 | 0 | 0 | 104 (confirmar ou refutar a ReDoS) |
| qa | 0 | 0 | 2 | 114, 119 |
| infra | 0 | 1 | 0 | 120 |

(ALTA: 101, 102, 103, 104.)

---

## Achados

### QA-101 — O status `unconfirmed` (entregue sem `tool_use_id` no spool em 60 s) não tem produtor no main nem no build

- **Severidade:** ALTA
- **Área responsável:** backend
- **Tipo:** divergência de contrato
- **Requisito:** RF-15, SR-034, `docs/contratos/ipc.md` ("Status da mensagem", ~linha 130), `docs/contratos/eventos.md:144` (`outcome: unconfirmed`), estratégia §4.2 passo 5
- **Local:** `apps/desktop/src/main/control/domain/control-state.ts:30-35` (o tipo `MessageStatus` do controle só admite `queued | delivered | failed`; o comentário diz que `unconfirmed` é "set by other layers (SDK path, ingestor, IPC)"), `control-state.ts:379-386` (grava `toolUseId` na entrega e nunca mais o lê), `apps/desktop/src/main/ipc/register.ts:339-381` (só repassa)
- **Reprodução:** 1. `rg -n "'unconfirmed'" apps/desktop/src --glob '!*.test.ts'` → só `SessionTrust` (`notifier.ts:55,168,482`, `runtime.ts:278`), que é outra coisa (confiança da sessão). 2. `rg -c unconfirmed apps/desktop/dist/main/index.mjs apps/desktop/dist/main/control-server.mjs` → 3 e 0, todas as 3 ocorrências do `SessionTrust`; `chunks/src.mjs` só tem o enum do contrato. 3. Nenhum teste de `apps/desktop` fabrica a transição `delivered → unconfirmed` depois de 60 s; só o adaptador de fixtures do web a simula (`apps/web/src/lib/fixtures/handlers-control.ts:167`).
- **Esperado × obtido:** esperado: mensagem entregue cujo `tool_use_id` não aparece no spool em 60 s vira `unconfirmed` e o painel oferece "Mandar de novo". Obtido: no app real a mensagem fica `delivered` para sempre (o estado "Entrega não confirmada" só existe nas fixtures).
- **Evidência:** `docs/qa/evidencias/2026-10-28/o3-qa-01.1/achados-evidencias.md` (saídas dos dois `rg`), `cobertura.md` §3 (regra dos 60 s: "sem constante nem código para mutar")
- **Correção sugerida:** backend: no ingestor/runtime, ao receber `tool_start`/`PreToolUse` com o `tool_use_id` guardado, confirmar; um temporizador de 60 s (relógio injetado) marca `unconfirmed` e emite `onMessageStatus`; teste de integração com relógio de teste (GT-05). Ou, se a decisão for adiar, o techlead registra a mudança do contrato.
- **Status:** aberto · **Ciclo:** 1/3

### QA-102 — A trilha de ações (RF-21, SR-040) só registra 5 das 16 ações do contrato; aprovações e respostas não deixam rastro e não há o teste que a threat model exige

- **Severidade:** ALTA
- **Área responsável:** backend
- **Tipo:** divergência de contrato / lacuna de cobertura (regra de segurança sem teste)
- **Requisito:** RF-21, SR-040, threat model IP-07 e SD-10 (`docs/seguranca/threat-model.md:407, 454`: "teste percorre a lista de handlers e falha se algum não registrar"), `docs/contratos/eventos.md` (16 ações)
- **Local:** produtor único: `apps/desktop/src/main/control/api/control-api.ts:366-397` (`action: 'message' | 'pause' | 'resume' | 'stop_agent' | 'stop_session'`); ausentes: `approve_once`, `approve_session`, `deny`, `answer_question`, `create_session`, `set_permission_mode`, `install_hooks`, `uninstall_hooks`, `set_api_key`, `remove_api_key`, `delete_project` (handlers em `apps/desktop/src/main/ipc/handlers-hosted.ts`, `handlers-settings.ts`)
- **Reprodução:** 1. `node --input-type=module -e "import {USER_ACTIONS} from './packages/contracts/src/events.ts'; console.log(USER_ACTIONS.length)"` (na raiz) → 16. 2. `rg -n "approve_once|approve_session|answer_question|install_hooks|set_api_key|delete_project|create_session|set_permission_mode" apps/desktop/src --glob '!*.test.ts' --glob '!**/*.md'` → só tipos/protocolo do host (`session-host/protocol.ts`, `manager.ts`), nenhum `kind: 'user_action'`. 3. `rg -c "approve_once" apps/desktop/dist/main/index.mjs` → 0. 4. `rg -n "audit|user_action" apps/desktop/src/main/ipc/handlers*.ts` → vazio.
- **Esperado × obtido:** esperado (RF-21: "mensagens, pausas, paradas, **aprovações**"; SD-10: cada decisão do cartão gera uma linha com `requestId`, ferramenta, hash e decisão): todo handler privilegiado grava `user_action`. Obtido: só o controle grava; o usuário não consegue reconstruir o que aprovou, o que respondeu, nem quando instalou hooks, trocou a chave ou apagou um projeto. A seção "Suas ações" do painel (`trail-section.tsx`, 20,7 % de cobertura) mostra aprovações apenas nas fixtures.
- **Evidência:** `docs/qa/evidencias/2026-10-28/o3-qa-01.1/achados-evidencias.md`; `matriz-rf-rnf.md` RF-21
- **Correção sugerida:** backend: produzir `user_action` (sem texto livre, `USER_ACTION_REDACT_VERSION`) em cada handler da tabela de `nativeConfirmation` e em `answer*`; teste de integração que itera `IPC_CONTRACT` filtrando os métodos privilegiados e falha se algum não gravar (SR-040). Seguranca recebe cópia (SR-040 é dela como requisito).
- **Status:** aberto · **Ciclo:** 1/3

### QA-103 — Ramos de verificação pós-escrita e de restauração do instalador de `settings.json` sem nenhum teste

- **Severidade:** ALTA (critério G-QA-02: "lacuna em regra de integridade ou segurança (… instalador …)")
- **Área responsável:** backend
- **Tipo:** lacuna de cobertura
- **Requisito:** RF-01, SR-019, SEC-015, estratégia §1.2 (instalador ≥ 90 % com ramos: "corromper o `settings.json` do usuário é a falha mais cara do produto")
- **Local:** `packages/hooks/src/installer.ts` 89,6 % linhas / 79,9 % ramos; `packages/hooks/src/backup.ts` 87,3 % / 65,4 %; `packages/hooks/src/mask.ts` 89,5 % / 80,8 %. Linhas sem execução (statement coverage, V8): `installer.ts:234, 239-243, 250, 255, 270-277` (motivos da verificação: "the file disappeared after the write", "the written file is empty", "protected keys changed", "the rest of the file is not equal to the previous one", "the file no longer exists", "the current content cannot be parsed", "the current file is empty"), `:177-183, 306, 331-338, 360-381, 411-418, 536, 633`; `backup.ts:48-51` (`BACKUP_FAILED`), `:75-96, 120` (limpeza de backup órfão), `:164-174` (`RESTORE_FAILED`: arquivo restaurado que não confere); `mask.ts:19-21, 42, 53`.
- **Reprodução:** `node "<scratchpad>/cov/cov-run.mjs" packages/hooks` (config fora do repositório, provider por caminho absoluto; ver `cobertura.md` §1) e `node uncovered.mjs packages_hooks src/installer.ts src/backup.ts src/mask.ts` sobre `coverage-final.json`.
- **Esperado × obtido:** esperado ≥ 90 % de linhas **e** ramos no instalador, com cada motivo de recusa da verificação pós-escrita exercitado (se um deles deixar de existir, `settings.json` do usuário pode ficar adulterado sem aviso). Obtido: os testes de `installer.test.ts:117-262` cobrem 5 desses cenários; os 7 motivos acima e o caminho `RESTORE_FAILED` nunca são executados.
- **Evidência:** `docs/qa/evidencias/2026-10-28/o3-qa-01.1/cobertura-hooks-linhas-nao-cobertas.txt`
- **Correção sugerida:** backend: um teste por motivo (injetar `fs` que remove/esvazia/adultera o arquivo entre a escrita e a releitura, como `installer.test.ts:162-231` já faz para outros), `restoreBackup` com backup divergente, `mask.ts` com array e chave mascarada.
- **Status:** aberto · **Ciclo:** 1/3

### QA-104 — A análise estática de ReDoS do `redact` acusa regexes polinomiais só dentro da suíte e de forma intermitente (2 de 4 execuções da suíte; 0 de 18 isoladas)

- **Severidade:** MEDIA (flakiness com possível falso positivo de segurança). Eu a tratei como ALTA até medir isoladamente; a reexecução isolada (18/18 seguras) tira a dúvida a favor da MEDIA. **O lead-seguranca decide** se vira SEC-NNN
- **Área responsável:** backend (core/redact), com cópia ao lead-seguranca
- **Tipo:** defeito / flakiness
- **Requisito:** SR-071, SR-062, RNF-09 (robustez do mascaramento)
- **Local:** `packages/core/src/redact/redos.test.ts:123-146` ("all 69 regexes are safe (3 seeds)", 207 verificações com `recheck` 4.5.0, backend `pure`, sementes 20261028, 1, 42)
- **Reprodução:** `pnpm --filter @escritorio/core exec vitest run --maxWorkers=2` (≈ 10 min). Minhas 2 execuções: **run 1: 204/207 seguras**, `rule:assignment_keyword@1`, `rule:assignment_single_quoted@42`, `rule:assignment_keyword@42` = "vulnerable, polynomial"; **run 2: 207/207 seguras**. Evidência do lead-seguranca no mesmo teste (`docs/seguranca/evidencias/2026-10-28/gate-o3-se-02/seguranca-codigo/raw/head113/core-vitest.txt`, linhas 40 e 57): uma execução com 207/207 e outra com 206/207 (`assignment_double_quoted@20261028`, polynomial). Resultado: 2 de 4 execuções independentes encontraram uma string de ataque polinomial na família `assignment_*`.
- **Esperado × obtido:** esperado: veredito determinístico (a mesma semente dá o mesmo resultado) e 207/207 seguras. Obtido: o veredito muda entre execuções e entre sementes, e a regra citada varia (`assignment_keyword`, `assignment_single_quoted`, `assignment_double_quoted`): ou há uma regex realmente polinomial de difícil testemunha, ou o analisador sofre com carga. Em ambos os casos o gate SR-071 não é confiável.
- **Reexecução isolada (hoje):** `scratchpad/recheck-assignment.mjs` chama o mesmo `check(pattern, flags, { timeout: 180000, randomSeed })` do teste só para `assignment_keyword`, `assignment_single_quoted` e `assignment_double_quoted`, 3 sementes × 2 repetições, um processo, sem outra carga minha: **18/18 seguras** (9-13 s cada). Sem a string de ataque não há como provar a regex polinomial; a hipótese mais provável é que o `recheck` valida o ataque rodando a regex e mede o tempo, e a carga transforma uma execução lenta em "vulnerable" (falso positivo dependente de carga). Ainda assim a regra que aparece muda (3 regras diferentes em 2 execuções), o que o dono deve explicar.
- **Evidência:** `docs/qa/evidencias/2026-10-28/o3-qa-01.1/core-run1-redos.txt` e `core-run2-redos.txt` (trechos), `redos-assignment-recheck.txt` (18 linhas de resultado + resumo)
- **Correção sugerida:** seguranca/backend: guardar a string de ataque que o `recheck` devolve (`d.attack`) no `process.stdout` do teste para poder reproduzi-la; se ela for real, limitar a repetição/ancorar a regra (o `budgetMs` já falha fechado, SR-061: o efeito prático seria degradação, não vazamento); se for falso positivo de carga, exigir "vulnerable em ≥ 2 sementes na mesma execução" ou rodar a análise estática em job separado, sem concorrência.
- **Status:** aberto · **Ciclo:** 1/3

---

## (continuação, ainda em ordem de número)

### QA-105 — Testes de orçamento de tempo do core falham sob carga (`redos` engine completo ≤ 200 ms, `cardinality` n log n)

- **Severidade:** MEDIA · **Área:** backend · **Tipo:** flakiness · **Requisito:** SR-062, SEC-006, G-QA-02
- **Local:** `packages/core/src/redact/redos.test.ts:204-221` ("the full engine handles every adversarial input within the worst-case budget (≤ 200 ms)", CPU da thread), `redos.test.ts` regra `slack_token` (≤ 50 ms), `packages/core/src/office-state/cardinality.test.ts:91` ("grows at most n log n: 4× the agents costs < 8× the time"), `:114` (≤ 200 ms)
- **Reprodução:** `pnpm --filter @escritorio/core exec vitest run --maxWorkers=2`, 2 vezes: run 1: engine completo 422 ms ("x-amz-security-token="); run 2: engine completo 735 ms ("-Token=") **e** `rule slack_token` e `cardinality … n log n` (passaram no run 1). Referência do lead-seguranca: 140 ms e 173 ms (máquina livre), 516 ms (árvore suja).
- **Reexecução isolada** (`core-timing-isolado.txt`, `redos.test.ts -t adversarial` + `cardinality.test.ts`, 1 worker, 2 vezes seguidas, mesma máquina em uso): engine completo **203 ms (falhou por 3 ms)** e **125 ms (passou)**; regra mais cara 23,5 ms de 50; cardinalidade 1.000 → 4.000 agentes 3,9 → 14,2 ms e 3,9 → 15,5 ms (passou nas duas). Ou seja, o mesmo teste, o mesmo código e a mesma carga deram 125 e 203 ms em sequência: o limite de 200 ms fica dentro do ruído.
- **Esperado × obtido:** esperado: resultado igual nas duas execuções. Obtido: 2 falhas no run 1 e 3 no run 2, de naturezas diferentes. É "orçamento de tempo apertado" (folga em máquina livre de 15-30 %; ruído medido de 125-203 ms), não regressão de produto.
- **Evidência:** `docs/qa/evidencias/2026-10-28/o3-qa-01.1/suites-2x-tabela.md`, `core-timing-isolado.txt`, `fragilidade.md` §3
- **Correção sugerida:** backend: tirar os orçamentos de tempo de `pnpm test` (o `vitest.config.ts` do core já faz isso para `--coverage` com `CORE_COVERAGE_RUN`; estender o mesmo mecanismo a um `pnpm test:budget`/`bench` que rode na janela e registre o número), ou trocar o limite absoluto por razão relativa a uma varredura de calibração feita no mesmo processo.
- **Status:** aberto · **Ciclo:** 1/3

### QA-106 — `ctl-key.test.ts` falha quando o `vitest` é iniciado de um shell PowerShell 7 (PSModulePath herdado) e esconde a causa

- **Severidade:** MEDIA · **Área:** backend · **Tipo:** defeito do teste (hermeticidade) · **Requisito:** SEC-008, O2-BE-03d, G-QA-01
- **Local:** `apps/desktop/src/main/control/key/ctl-key.test.ts:80-99` (`ownerOf` roda `powershell.exe` 5.1 com `{ ...process.env }` e converte qualquer erro em `Error('Get-Acl failed')`), teste de `:476` ("a real key in %TEMP%: owner = user, protected DACL with only the user, label Medium NW+NR")
- **Reprodução:** a partir do PowerShell 7: `pnpm --filter @escritorio/desktop exec vitest run src/main/control/key/ctl-key.test.ts --maxWorkers=1` → 1 falha em 37 (3 de 3: 2 execuções completas e 1 isolada). Do Git Bash (`node apps/desktop/node_modules/vitest/vitest.mjs run src/main/control/key/ctl-key.test.ts`) → 37/37, e a execução com cobertura iniciada do Git Bash também passou. Reproduzi a causa: `PSModulePath='C:\Users\igord\Documents\PowerShell\Modules;C:\Program Files\PowerShell\Modules;…' node apps/desktop/node_modules/vitest/vitest.mjs run … -t "a real key in"` falha igual.
- **Esperado × obtido:** esperado: o teste não depende do shell que o iniciou e mostra a causa. Obtido: `Get-Acl` do Windows PowerShell 5.1 falha com o `PSModulePath` do PowerShell 7 (quem roda `pnpm test` pelo PowerShell 7 — o shell padrão deste projeto — fica com `pnpm verify` vermelho). A parte do produto (`expectUserOnlyAcl`, na linha 479, antes do `ownerOf`) passa.
- **Evidência:** `docs/qa/evidencias/2026-10-28/o3-qa-01.1/achados-evidencias.md`
- **Correção sugerida:** backend: no `ownerOf`, `env: { ...process.env, PSModulePath: <caminho do 5.1> }` (ou remover a variável) e propagar `stderr` na mensagem do erro. Verificar se o produto (`key-security.ts`) também deve limpar `PSModulePath` ao chamar o PowerShell quando o app é iniciado por um shell PowerShell 7 em desenvolvimento.
- **Status:** aberto · **Ciclo:** 1/3

### QA-107 — `office-engine/src/index.test.ts` estoura o timeout de 5 s sob carga: o `import()` dinâmico do motor inteiro (Pixi) está dentro do teste

- **Severidade:** MEDIA · **Área:** frontend · **Tipo:** flakiness (defeito do teste/infra) · **Requisito:** G-QA-01, G-QA-18
- **Local:** `packages/office-engine/src/index.test.ts:4-12` (`await import('./index.ts')` dentro do `it`, sem `testTimeout` no pacote: não existe `vitest.config.ts`)
- **Reprodução:** `pnpm --filter @escritorio/office-engine exec vitest run --maxWorkers=2`: run 1 → falha "Test timed out in 5000ms" (5.018 ms); run 2 → passa em 1.826 ms. Medição isolada e sob carga e a correção testada: `fragilidade.md` §2.
- **Causa (medida):** o `import()` dinâmico do motor inteiro (Pixi 8.22) dentro do teste custa ≈ 1,8 s (6 amostras: 1.951, 1.779, 1.720, 1.724, 1.879, 1.768 ms) e entra no `testTimeout` de 5 s; isolado o teste leva 1,7-3,2 s, sob carga sintética 1,6-2,6 s; na minha execução 1 (máquina ocupada) 5.018 ms.
- **Correção provada:** `import * as mod from './index.ts'` estático no topo do arquivo: o tempo do teste cai para 1-2 ms (6 amostras), porque a carga passa para a fase de import do arquivo, que o `testTimeout` não limita (probe `office-engine-probe-index.static.test.ts`). Rede de segurança opcional: `vitest.config.ts` com `testTimeout: 15_000` comentado.
- **Esperado × obtido:** esperado: teste de 2 `expect` que não consome 36-100 % do orçamento. Obtido: ver Causa.
- **Evidência:** `docs/qa/evidencias/2026-10-28/o3-qa-01.1/office-engine-timeouts.txt`
- **Status:** aberto · **Ciclo:** 1/3

### QA-108 — `lights.test.ts` "baked images equal lightAt pixel by pixel" gasta ~2 s fazendo 88.816 `expect().toEqual()` para ~31 ms de cálculo

- **Severidade:** MEDIA · **Área:** frontend · **Tipo:** flakiness / desempenho do teste · **Requisito:** G-QA-18
- **Local:** `packages/office-engine/src/render/lights.test.ts:15-48` (um `expect` por pixel: 7 faixas × 4 luzes = 28 imagens, 88.816 pixels)
- **Medição:** minhas execuções 1 e 2: 2.110 e 1.793 ms de 5.000. Probes idênticos, 1 worker: formato original 906/492/480 ms isolado e 795/715/845 ms sob carga; formato proposto **71/34/58 ms** isolado e 74/50/58 ms sob carga (10-15× mais rápido). Cálculo puro (assar as 28 imagens + recomputar `lightAt`): 31 ms. Causa: 88.816 `expect().toEqual()` (um por pixel).
- **Correção sugerida e provada:** acumular divergências (até 5) em laço de números e afirmar uma vez por imagem; probe completo em `office-engine-probe-lights.fixed.test.ts`. Mesma cobertura de pixels, mesma mensagem útil se divergir.
- **Status:** aberto · **Ciclo:** 1/3

### QA-109 — Os testes do crate Rust (hooks, controle, redact) não são reexecutáveis agora e o `cargo test` não faz parte do `pnpm test`; os binários de teste em disco são mais velhos que o código

- **Severidade:** MEDIA · **Área:** backend (com infra) · **Tipo:** lacuna de verificação · **Requisito:** RNF-09, RNF-11, RF-02, RF-04, ADR-009
- **Local:** `packages/hooks/native/crates/*/tests` (observe.rs 19, ctl.rs 19, escritorio-redact 4 arquivos, hook-common) e `target/debug/deps/*.exe`
- **Reprodução:** `ls -l --time-style=long-iso packages/hooks/native/target/debug/deps/*.exe` → binários de teste de 2026-10-27 20:38 a 2026-10-28 00:38; `ls -l packages/hooks/native/crates/escritorio-hook/src` → fontes de 03:59-04:01; `escritorio-redact/src` → 07:24 (CORR-04 em curso). Rodar os `.exe` provaria código velho; compilar mexe no `target` do outro lead.
- **Esperado × obtido:** esperado: o Rust (que é o hook de produção e o redact) com resultado verde registrado a cada gate, junto com os testes TS. Obtido: nada do Rust foi verificado nesta rodada (`NAO_VERIFICADO`, comando na matriz §3). Parte do RNF-11 e todo o "hook ≤ 50 ms" dependem disso.
- **Correção sugerida:** backend/infra: depois de fechar a CORR-04, rodar `pnpm --filter @escritorio/hooks test:native` e registrar o commit; considerar `cargo llvm-cov` (não verificado, não instalar sem pedido) ou manter a compensação de caixa-preta já descrita na estratégia §1.2.
- **Status:** aberto · **Ciclo:** 1/3

### QA-110 — `sim.test.ts` afirma que cada quadro custa < 2 ms em teste unitário (relógio real)

- **Severidade:** MEDIA · **Área:** frontend · **Tipo:** flakiness · **Requisito:** D-01 da estratégia (nenhum teste decide por tempo real), RNF-04
- **Local:** `packages/office-engine/src/sim/sim.test.ts:129-183` (média de `step + frame` com 33 agentes < 2 ms; 1.200 + 300 + 300 quadros)
- **Evidência:** passou nas 2 execuções (343 ms no run 2), mas é teste de orçamento de CPU ao lado de outros 250 testes. Registrado pelo mesmo motivo de QA-105; o número oficial é o do RNF-04 (`perf:fps`), que é medição, não teste unitário.
- **Correção sugerida:** frontend: mover o benchmark para `perf`/`bench`, ou afirmar uma razão contra uma calibração no mesmo processo.
- **Status:** aberto · **Ciclo:** 1/3

### QA-111 — Testes de tela do web esperam tempo real (10 s, 900 ms, 400 + 600 ms) em vez de relógio controlado

- **Severidade:** MEDIA · **Área:** frontend · **Tipo:** flakiness · **Requisito:** D-01 da estratégia, GT-05
- **Local:** `apps/web/src/components/console/session-console.test.tsx:118` (`setTimeout(resolve, 10_000)`, "o contrato permite 5 respostas a cada 10 s": o teste dorme 10 s reais e é o mais lento do pacote, 15,1 s e 15,5 s), `session-console.cards.test.tsx:62` (900 ms), `:105-107` (400 ms, `ratio(0.2)`, 600 ms: "sair da tela reinicia a contagem de 700 ms"), `lib/ipc/ipc.test.tsx:319` (160 ms), `lib/scene/store.test.ts:395` (50 ms)
- **Esperado × obtido:** esperado: `vi.useFakeTimers()` ou relógio injetado. Obtido: o teste de `cards.test.tsx:105-107` depende de `setTimeout(400)` voltar **antes** de 700 ms de relógio real; sob carga a espera de 400 ms pode passar de 700 ms e o cartão destrava (falso vermelho). As esperas longas são só lentidão (passam), mas inflam o pacote web (285-318 s por execução).
- **Evidência:** `docs/qa/evidencias/2026-10-28/o3-qa-01.1/fragilidade-varredura-estatica.txt`; web passou 2× (899 + 1 pulado)
- **Correção sugerida:** frontend: usar o `ManualClock` do adaptador de fixtures para a janela de 10 s e `vi.useFakeTimers` no guard de 700 ms.
- **Status:** aberto · **Ciclo:** 1/3

### QA-112 — Oito regras com número podem mudar de valor sem que nenhum teste falhe

- **Severidade:** MEDIA (lacuna em regra que não é de integridade; ALTA para a pausa máxima se o backend considerar o teto de pausa uma regra de segurança, SR-037)
- **Área responsável:** backend (contratos e controle) · **Tipo:** lacuna de cobertura · **Requisito:** G-QA-02, SR-036, SR-037, SR-075
- **Local:** `packages/contracts/src/ipc.ts:25` (64 KB), `:28` (página 200), `:682` (5 respostas/10 s: só o contrato é pinado); `apps/desktop/src/main/control/shared/ports.ts:12` (9.000), `:18-22` (570 s / 5 s / `MAX_PAUSE_MS` 565 s), `:24` (64 retidas); `apps/desktop/src/session-host/worker/interactions.ts:47` (30 min); `apps/web/src/components/console/approve-guard.ts:10` (700 ms na interface)
- **Reprodução:** tabela de `cobertura.md` §3.1 (mutações M04, M06, M07, M07b, M08, M09, M10, M13, M14): `node scratchpad/mut/run-mutations.mjs scratchpad/mut/spec2.json out.json` (uma constante alterada em memória por vez; o repositório não é escrito). Em todas, o pacote dono e os consumidores passam inteiros (contracts 552, desktop 1.678-1.693 + 2 pulados, web 190-423 no recorte pertinente).
- **Esperado × obtido:** esperado (G-QA-02): cada regra com número tem teste que falha se o valor mudar. Obtido: os testes de limite de `contracts` usam a própria constante (`MAX_STRING_LENGTH + 1`, `MAX_PAGE_LIMIT + 1`, `ipc.test.ts:417-449`), então qualquer valor passa; nenhum teste escreve 65.537, 201, 9.001, 65 ou 31 min. `maxPauseMs 565_000` aparece em `handlers.test.ts:294` apenas como dado de fixture. O guard de 700 ms da interface só é testado como "trava e destrava depois".
- **Evidência:** `docs/qa/evidencias/2026-10-28/o3-qa-01.1/mutacoes-*.json`, `mutacoes-run*.log`
- **Correção sugerida:** backend e frontend: um teste por regra com o **literal** (`expect(IPC_CONTRACT.listProjects.input.safeParse({ limit: 201 }).success).toBe(false)`, `expect(MAX_PAUSE_MS).toBe(565_000)`, `expect(DEFAULT_INTERACTION_TIMEOUT_MS).toBe(1_800_000)`, 65 chamadas retidas; no web, afirmar com relógio falso que aos 699 ms o botão continua travado e aos 700 ms destrava).
- **Status:** aberto · **Ciclo:** 1/3

### QA-113 — O valor de 700 ms da trava do cartão de permissão está escrito em 3 lugares sem amarração

- **Severidade:** BAIXA · **Área responsável:** frontend (com design e backend) · **Tipo:** documentação/consistência · **Requisito:** SR-077, REC-13
- **Local:** `packages/design-tokens/tokens.json:3659` (`permission-card.approve-delay`, testado em `tokens.test.ts:125`), `apps/web/src/components/console/approve-guard.ts:10` (`APPROVE_DELAY_MS = 700`, o comentário cita o token mas não o importa), `apps/desktop/src/main/ipc/handlers-hosted.ts:42` (`CARD_MIN_AGE_MS = 700`, SR-077 no main)
- **Esperado × obtido:** esperado: uma fonte (o token gerado em `generated/ts/tokens.ts:1447`) ou um teste que compare os três. Obtido: três literais independentes; mudar um deles não derruba nada exceto o do main (M05 morta, M06 sobreviveu).
- **Correção sugerida:** importar o token gerado no web e um teste de paridade `APPROVE_DELAY_MS === token === CARD_MIN_AGE_MS`.
- **Status:** aberto · **Ciclo:** 1/3

### QA-114 — A estratégia de QA e o G-QA-04 dizem "37 métodos"; o contrato v1.2 tem 46

- **Severidade:** BAIXA · **Área responsável:** qa · **Tipo:** documentação · **Requisito:** G-QA-04
- **Local:** `docs/qa/estrategia.md` §1.2 (linhas de `contracts` e de `apps/desktop/src/preload`), G-QA-04 (§2.3)
- **Reprodução:** na raiz, importar `IPC_METHOD_NAMES` de `packages/contracts/src/ipc.ts` e imprimir `.length` → 46 (36 `invoke` + 10 push). `docs/contratos/ipc.md` v1.2 já documenta os 46.
- **Correção sugerida:** o lead-qa atualizar a estratégia para 46 (36 + 10).
- **Status:** aberto · **Ciclo:** 1/3

### QA-115 — Nada em `apps/desktop` fixa em teste de unidade as `webPreferences` nem a `hardenSession`

- **Severidade:** MEDIA · **Área responsável:** backend · **Tipo:** lacuna de cobertura (regra de segurança) · **Requisito:** RNF-08, SR-079..087
- **Local:** `apps/desktop/src/main/window.ts` (webPreferences explícitas) e `apps/desktop/src/main/security.ts` (0 % das 32 linhas: permissões negadas, `webRequest` cancela rede externa). `window.test.ts` só testa a visibilidade (`:81-121`).
- **Reprodução:** `node scratchpad/cov/filecov.mjs apps_desktop 'main/security.ts|main/window.ts'`; `rg -n "contextIsolation|sandbox: *true" apps/desktop/src --glob '*.test.ts'` → vazio. Só o E2E (`tests/e2e/specs/security/navigation.spec.ts:118-131`, não executado por mim) e o `smoke` conferem.
- **Esperado × obtido:** esperado: um teste de unidade que falhe se alguém desligar `sandbox` ou `contextIsolation` ou deixar de negar permissões (feedback em segundos, sem Electron). Obtido: nenhum. Nota: apareceu no disco um `apps/desktop/src/main/security.test.ts` novo depois da minha medição (outro lead); **não o executei** e pode fechar parte disto.
- **Correção sugerida:** backend: teste de `createMainWindow` com `BrowserWindow` falso que afirma as preferências; reexecutar a cobertura depois do `security.test.ts`.
- **Status:** aberto · **Ciclo:** 1/3

### QA-116 — `SESSION_LIMIT_REACHED` está no contrato 1.2 mas o host ainda devolve `CONFLICT`

- **Severidade:** BAIXA (já registrado como transitório em `ipc.md`) · **Área responsável:** backend · **Tipo:** divergência de contrato · **Requisito:** pedido O2-BE-03a §2
- **Local:** `apps/desktop/src/session-host/errors.ts:120` (`TODO(contrato): dedicated code SESSION_LIMIT_REACHED`), `docs/contratos/ipc.md` (Changelog 1.2: "o host hoje devolve `CONFLICT`")
- **Reprodução:** `rg -n SESSION_LIMIT_REACHED apps/desktop/src` → só o `TODO`.
- **Correção sugerida:** adotar o código e acrescentar um teste que o espere; o `TODO` não tem dono nem prazo.
- **Status:** aberto · **Ciclo:** 1/3

### QA-117 — Testes de propriedade e de integração previstos na estratégia ainda não existem

- **Severidade:** BAIXA · **Área responsável:** qa (a escrever), com backend e frontend · **Tipo:** lacuna de cobertura · **Requisito:** estratégia §1.5, §3
- **Local (previstos, ausentes):** "normalizador nunca lança" com fast-check (`packages/contracts` não tem `fast-check`: pedido de dependência em `docs/techlead/pedidos/O3-QA-01.md`), `packages/office-engine/src/scene-list.property.test.ts` (RF-22), `packages/office-engine/src/sprites/distinct.test.ts` (RF-08 em pixel), `tests/e2e/specs/security/ipc-surface.spec.ts` (G-QA-04: `Object.keys(window.escritorio)`; hoje só no `smoke`), varredura de handlers da trilha (QA-102), `tests/integration` (L-QA-03 sem dono formal).
- **Correção sugerida:** o lead-qa decidir o dono de `tests/integration` (L-QA-03) e abrir as tarefas.
- **Status:** aberto · **Ciclo:** 1/3

### QA-118 — Vários testes do desktop e do web decidem por tempo real (janelas de ms, esperas de segundos)

- **Severidade:** MEDIA · **Área responsável:** backend (desktop) e frontend (web) · **Tipo:** flakiness (risco) · **Requisito:** D-01 da estratégia
- **Local:** lista completa em `fragilidade.md` §6 (watchdog `elapsed < LIMITE + 2.500`, `control.integration` 1.200-1.800 ms, `pipe-server.test` 250-1.500 ms, `manager.test:854` < 170 ms, RNF-02/RNF-05 como teste)
- **Evidência:** passaram nas minhas 2 execuções (desktop 1.602, web 899); nenhuma intermitência observada neles. É risco, não falha medida.
- **Correção sugerida:** relógio injetado (GT-05) nos casos que não precisam de processo real; mover os de RNF para o conjunto de janela (`bench`/`measure:*`).
- **Status:** aberto · **Ciclo:** 1/3

### QA-119 — Testes que pulam sozinhos (`skipIf`) podem esconder a ausência do que testam

- **Severidade:** BAIXA · **Área responsável:** qa · **Tipo:** lacuna de visibilidade · **Requisito:** G-QA-18
- **Local:** `apps/web/src/lib/scene/perf.test.ts:49,142` (corretamente um par), `apps/desktop/src/main/electron-db.test.ts:31` (pula sem Electron), `session-host/worker/host.real.test.ts:63`, `control/integration/latency.test.ts` (`ESCRITORIO_CTL_BENCH`), `session-host/options.test.ts:285`
- **Esperado × obtido:** esperado: o gate lista os pulados. Obtido: 2 pulados no desktop e 1 no web sem aviso no resumo; o G-QA-18 não registra o número de pulados por pacote.
- **Correção sugerida:** o relatório do gate listar "pulados" por pacote (esta auditoria: desktop 2, web 1).
- **Status:** aberto · **Ciclo:** 1/3

### QA-120 — O cache em disco do Vitest 5 (`node_modules/.vitest-cache`) é compartilhado e a chave ignora plugins

- **Severidade:** BAIXA (informativo) · **Área responsável:** infra · **Tipo:** documentação / risco de ferramenta
- **Local:** `node_modules/.vitest-cache` (`fsModuleCache` ligado por padrão; opções `fsModuleCache` e `fsModuleCachePath` de `test` em `vitest@5.0.5`)
- **Reprodução:** com um plugin que troca `MAX_MESSAGE_CHARS = 8_000` por `9_000`, a execução seguinte com outra mutação reaproveitou o módulo já transformado (a mensagem `[mut] applied` não aparecia e o teste do 8.000 falhava). Encontrei 3 entradas com `MAX_MESSAGE_CHARS = 9e3` e apaguei exatamente essas (0 restantes); depois disso todas as minhas mutações rodaram com `fsModuleCache: false`.
- **Esperado × obtido:** esperado: configuração diferente gera chave diferente. Obtido: ver acima. Nada do repositório foi alterado; as entradas apagadas eram só as que eu havia gerado.
- **Correção sugerida:** infra: documentar no runbook que qualquer harness com plugin ou transformação deve usar `fsModuleCache: false` (feito em `mutacoes-mutate.config.mjs`).
- **Status:** aberto (informativo) · **Ciclo:** 1/3

### QA-121 — `control-api.ts` e `api-key-store.ts` abaixo da meta de segurança de 90 %

- **Severidade:** MEDIA · **Área responsável:** backend · **Tipo:** lacuna de cobertura · **Requisito:** estratégia §1.2 (segurança ≥ 90 %: resposta do controle; chave da API SR-099..101)
- **Local:** `apps/desktop/src/main/control/api/control-api.ts` 88,6 % linhas / 78,9 % ramos; `apps/desktop/src/main/secrets/api-key-store.ts` 88,4 % / 77,9 %
- **Reprodução:** `node scratchpad/cov/filecov.mjs apps_desktop 'control-api.ts|api-key-store.ts'` (cobertura da minha execução; as linhas exatas exigem o reporter `json`)
- **Correção sugerida:** backend adicionar os ramos de erro (falha de disco ao gravar a chave, `safeStorage` indisponível) e rodar a cobertura da própria tarefa.
- **Status:** aberto · **Ciclo:** 1/3

### QA-122 — Os testes de integração do desktop leem o `escritorio-hook.exe` mutável do `target/` do Rust: com a recompilação das 11:48, 7 testes passaram de verdes a vermelhos

- **Severidade:** MEDIA (estado parcial do disco; reverificar após a CORR-04) · **Área responsável:** backend (com infra) · **Tipo:** flakiness / acoplamento · **Requisito:** RNF-02, RNF-03, RNF-11, G-QA-18
- **Local:** `apps/desktop/src/main/ipc/e2e/runtime.e2e.test.ts` (constante `HOOK_EXE`), `ingest/race.test.ts`, teste do canário da chave e `control/**/*.exe.test.ts`; artefato `packages/hooks/native/target/release/escritorio-hook.exe` (09:45 nas minhas execuções-base, 11:48 depois)
- **Reprodução:** `node apps/desktop/node_modules/vitest/vitest.mjs run src/main/ipc/e2e/runtime.e2e.test.ts -t "RNF-11" --maxWorkers=1` → `AssertionError: expected 0 to be greater than or equal to 97` (as 97 execuções do hook não gravaram). Nas execuções-base (10:14-10:24) o mesmo teste passou.
- **Esperado × obtido:** esperado: o teste usa uma cópia fixada do binário (como `control/testing/hook-ctl.ts` faz com um `target` separado) e o resultado não muda porque outra frente está compilando. Obtido: o resultado depende do estado da compilação do outro lead.
- **Correção sugerida:** infra/backend: o teste copiar o exe para uma pasta temporária no início (com o `escritorio-hook.json` ao lado, SEC-020) ou compilar um alvo de teste dedicado; `test:native` sair do `target/release` compartilhado.
- **Status:** aberto · **Ciclo:** 1/3
