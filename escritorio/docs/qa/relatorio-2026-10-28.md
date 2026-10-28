# Relatorio de qualidade do Abajur, gate O3-QA-01 (2026-10-28)

Veredito: **REPROVADO** (5 achados ALTA abertos) e desempenho **pendente da janela de testes**.
Relatorio completo do lead: `docs/techlead/relatorios/O3-QA-01-lead-qa.md`. Detalhe: `docs/qa/auditoria-o3/` (cobertura, fragilidade, contratos, matriz RF/RNF, checkboxes, achados), `docs/techlead/relatorios/O3-QA-01.{1,2,3}-*.md`, `docs/qa/relatorio-carga-2026-10-28.md`.

| Frente | Estado | Numero-chave |
|---|---|---|
| Unitarios e integracao | 9 pacotes rodados 2x | 5.000+ testes; 3 pacotes com falha intermitente (office-engine, core, desktop) |
| Cobertura (linhas/ramos) | medida sem instalar nada | core 99,2/91,2; desktop 88,3/80,0; contracts 95,9/83,0 |
| Mutacao de constantes de regra | 20 mutacoes | 9 sobreviveram: 8 regras sem teste que fixe o valor |
| E2E F1-F7 no app real | 141 testes, 19 arquivos | verdes 2x por fatia no build 06:41; suite completa 2x nao obtida; build trocado 5x |
| axe + teclado | 20 estados + 13 testes de teclado | 1 serious (QA-213) |
| Visual | nenhuma baseline aceita | cena nao congelavel (QA-220) |
| RNF-03 integridade | ATENDIDO | 0 perdidos, 0 duplicados em 5 condicoes |
| RNF-01/02/04/05/06/07 | NAO_VERIFICADO_AGUARDA_JANELA | comandos prontos em `tests/perf` |

Bloqueios (ALTA): QA-101, QA-102, QA-103 (backend); QA-213, QA-221 (frontend). Lista completa por area dona no relatorio do lead.

## Correcoes do ciclo 2: infra (veredito e do lead-qa)

| ID | Severidade | Correcao (lead-infra, O3-CORR-2) | Teste que reproduz |
|---|---|---|---|
| QA-302 | media | `scripts/build-stamp.mjs`: `pnpm build` grava `.build-stamp.json`; `pnpm verify:build` compara o hash do conteudo das fontes (inclui edicao sem commit) e o SHA-256 das saidas-chave, sem rebuildar. Estados OK, STALE, DIFFERENT_BUILD, MISSING_OUTPUT, NO_STAMP. `check --json` entrega HEAD, hash e mtime para o relatorio de medicao. Runbook 13.1 | `scripts/build-stamp.test.mjs` (7 testes). Hoje, sem carimbo, a checagem ja acusa STALE (fonte de 15:45 mais nova que a saida de 15:35) |
| QA-306 | media | `scripts/electron-lock.mjs` (`pnpm electron:lock run -- <comando>`): trava por usuario em `%LOCALAPPDATA%\Temp\escritorio-electron.lock`, pid morto e tomado, espera com limite (saida 75); `status` mostra o dono e os `electron.exe` vivos. Runbook 13.2 | `scripts/electron-lock.test.mjs` (5 testes) |

## Correcoes do ciclo 2: frontend (veredito e do lead-qa)

Relatorio: `docs/techlead/relatorios/O3-CORR-2-lead-frontend.md`. Os `test.fail` dos specs do QA para QA-213, 216, 201 e 202 passaram a dar "Expected to fail, but passed" no app real (build de 13:29); tirar o `test.fail` e com o lead-qa.

| ID | Severidade | Correcao (lead-frontend, O3-CORR-2) | Teste que reproduz |
|---|---|---|---|
| QA-221 | ALTA | Causa: a politica `default` do Trusted Types devolvia a URL do chunk reescrita como absoluta (`app://escritorio/_next/...`). O runtime do Turbopack registra o chunk por `currentScript.getAttribute('src')` sem `/_next/`: a chave nao batia, o carregador esperava para sempre e o clique nao navegava (sem erro). Agora a URL aceita volta exatamente como veio, e o relativo e resolvido contra `document.baseURI` | E2E novo `tests/e2e/specs/flows/nav-links.spec.ts` (clica os 5 links do trilho, voltar/avancar, cartao da sessao e "Voce esta em"; checa URL, `<h1>`, ausencia de reload e de `src` absoluto): 2 falhas no build antigo, 2/2 verdes 2x no build novo. Unitario: `default-policy.test.tsx` (chave do Turbopack) |
| QA-213 | ALTA | Links em bloco de texto sublinhados sempre (Gargalos, Sessoes, Tarefas, Predio) | `metrics.test.tsx` (todo link fora da navegacao tem `underline`); axe de `a11y/screens.spec.ts` nos 3 estados: passou |
| QA-201 | media | `stillLoading` so enquanto `progress.total === null` | `replay.test.tsx` (aviso some com total conhecido); F5 QA-201: passou |
| QA-202 | media | `?t=` alem do carregado espera o resto da execucao em vez de limitar a primeira pagina | `replay.test.tsx` (2 casos); F5 QA-202: passou |
| QA-204 | media | Leitura `stale` relida a cada 2 s e texto "Calculando..." no lugar de "nao informou"; sessao nao ao vivo relida no `onSessionsChanged` (os tokens dos transcripts chegam depois do 1o agregado) | `metrics.test.tsx` (2 casos). F6 QA-204 no app real: 1 de 2 verde antes da 2a parte da correcao; a 2a parte nao foi medida no app (ver ressalva do `dist`) |
| QA-216 | media | Fechar o painel devolve o foco a linha do agente na lista, ou a cena | `office.test.tsx`; teclado QA-216: passou |
| QA-219 | media | `<main>` virou o bloco de contencao (`relative`): os `input` absolutos dos cartoes de radio e os `sr-only` escapavam do rolador e criavam rolagem do documento. Alvos de 24 px: radio com area de 24 x 24 px (circulo de 16 px) e botoes de ordenacao das tabelas com `min-h-6` | `shell.test.tsx`, `ui.test.tsx`, `metrics.test.tsx`. No app real a rolagem horizontal sumiu; a parte dos alvos nao foi medida no app (ver ressalva do `dist`) |
| QA-220 | media | Modo deterministico da cena no web: `escritorioShell.deterministic = { seed, minuteOfDay }` ou `NEXT_PUBLIC_ESCRITORIO_DETERMINISTIC=1`; ticker manual, relogio fixo, `window.__escritorioTest.{advance, settled}` | `engine-loader.test.ts` (+12 casos). Falta o main/preload expor o flag (pedido P-312 ao backend) |
| QA-107 | media | `import` estatico do motor no teste | `office-engine` 256/256 |
| QA-108 | media | uma asercao por imagem (ate 5 divergencias na mensagem) | idem |
| QA-110 | media | medicao do custo saiu do teste para `pnpm --filter @escritorio/office-engine bench` (`test/perf/sim-cost.ts`); o teste ficou funcional | idem |
| QA-111 | media | sem espera real: relogio do adaptador adiantado (10 s), timers falsos (trava de 700 ms, janela de 100 ms), espera por estado (store) | `approve-guard.test.tsx` novo (699 ms travado, 700 ms livre), `session-console*.test.tsx`, `ipc.test.tsx`, `store.test.ts`; web 1027/1027 |

Ressalva do `dist`: o build de 13:38 do `apps/desktop` (arvore em andamento do backend) nao abre: `[main] Failed to start. Error: unsafe webPreferences: enableWebSQL, preload` (guarda do SEC-055). Os E2E de 13:38 em diante falham no `launch` por isso, nao pelo web.

## Correcoes do ciclo 2: backend (veredito e do lead-qa)

Relatorio: `docs/techlead/relatorios/O3-CORR-2-lead-backend.md`. O `dist` de 13:38 foi corrigido: `apps/desktop/dist` refeito as ~15:2x (main `53d1d8ea...`) com hooks de producao preparados; smoke 53/53.

| ID | Severidade | Correcao (lead-backend, O3-CORR-2) | Teste que reproduz |
|---|---|---|---|
| QA-101 | ALTA | `ControlApi.markUnconfirmed` + `control/api/delivery-confirm.ts` ligado no runtime (passo 5): entrega cujo `tool_use_id` nao aparece no spool da MESMA sessao em 60 s vira `unconfirmed` (`message_status` e `user_action`); sem `tool_use_id`, `unconfirmed` na hora; `app` nunca confirma | `delivery-confirm.test.ts` (59 999 ms `delivered`, 60 000 ms `unconfirmed`, id de outra sessao, ordem invertida, limites) |
| QA-102 | ALTA | `ipc/audit-trail.ts`: as 16 acoes (com sessao -> `user_action` ao ingestor; sem sessao -> `<dataDir>/audit/app-actions.jsonl` so de acrescimo); SD-10 com o hash do pedido guardado no main | `privileged-actions.test.ts` (varre `IPC_CONTRACT`, falha se um handler privilegiado nao gravar; mensagem+pausa+parada = 3 linhas sem texto) |
| QA-103 | ALTA | Testes de cada motivo da verificacao pos-escrita, rollback, `RESTORE_FAILED`, orfao, `mask` | `packages/hooks/src/{installer.verify,installer.rollback,backup.errors,mask}.test.ts`; installer 99,5/98,5 %, backup 100/96,2 %, mask 100/100 % |
| QA-104 | media | recheck sem os limites de RELOGIO (`incubationTimeout`, `attackTimeout`, `seedingTimeout` = null): o veredito vem so dos limites de passos, igual sob carga; string de ataque impressa se houver | `redos.test.ts`: 243/243 seguras (3 sementes) |
| QA-105 | media | orcamentos de CPU exatos em `pnpm --filter @escritorio/core test:budget` (janela); o `pnpm test` reprova so a 10x (sentinela) e imprime a medicao | `src/test-utils/budget.ts`, `redos.test.ts`, `cardinality.test.ts` |
| QA-106 | media | `windowsPowerShellEnv` tira o `PSModulePath` do PowerShell 7 ao chamar o 5.1 (produto `key-security.ts` e teste); erro com o stderr | `control/key/ps-env.test.ts` (Get-Acl com o PSModulePath do PS7); `ctl-key` 37/37 com o PSModulePath do PS7 |
| QA-109 | media | `pnpm --filter @escritorio/hooks test:native` rodado no HEAD `108e0f8` + arvore: 126 testes Rust verdes (hook, ctl, redact, hook-common) | saida no relatorio do lead |
| QA-112 | media | literais fixados | `packages/contracts/src/limits-literal.test.ts`, `apps/desktop/src/main/control/shared/ports.literal.test.ts` |
| QA-115 | media | `webPreferences` inteira em `toStrictEqual` (dev e empacotado) e `hardenSession` | `window.test.ts` (24+), `security.test.ts` (19), `webcontents-guard.test.ts` (SEC-055) |
| QA-118 | media | PARCIAL: os testes novos usam relogio injetado; os testes antigos listados em `fragilidade.md` §6 nao foram reescritos (risco, nao falha medida) | - |
| QA-121 | media | ramos de erro | `control-api.branches.test.ts` (100/97,8 %), `api-key-store.errors.test.ts` (99,4/93,0 %) |
| QA-122 | media | `globalSetup` fixa uma copia dos exes do hook por execucao (`ESCRITORIO_TEST_PINNED_HOOK_DIR`) | `src/testing/pin-hook.test.ts`; `worker.test.ts` 8/8, `hooks-config.test.ts` usa a copia |
| QA-210 | media | "Reparar hooks" restaura os exes da copia do app que confere; origem adulterada = `HOOKS_BINARIES_TAMPERED` (412, contrato 1.3), nunca `CONFLICT` | `hooks-config.test.ts` (6 novos); tirar o `test.fail` do F7 QA-210 |
| QA-211 | media | `ESCRITORIO_TEST_SDK_SCRIPT` e `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS` (so sem empacotar e com a janela oculta); `worker/scripted-sdk.ts`; roteiro `worker/scripts/f4-roteiro.json`; doc `session-host/README.md` | `scripted-host.test.ts`, `scripted-sdk.test.ts`, `env.test.ts`, `session-host-bridge.test.ts`; o E2E dos passos 8-17 e da QA |
| QA-212 | media | `ipc/ipc-gate.ts`: todos os canais registrados antes do `loadURL`; chamada antecipada espera o runtime (30 s) ou recebe `HOST_UNAVAILABLE`; logs `[boot] ipc_registered/runtime_ready` | `ipc-gate.test.ts` |
| QA-214 | media | causa provavel: o supervisor da ingestao matava um worker saudavel quando a thread principal parava (`worker_hang` falso, 3 em 1 min = `stopped`). O tick perdoa a propria parada (`supervisor_stalled`); log `[ingest] worker_ready +Nms` | `ingest/supervisor-stall.test.ts` |
| QA-220 (P-312) | media | `ESCRITORIO_TEST_DETERMINISTIC=1` ou `<seed>:<minuto>` -> `--escritorio-deterministic=` -> `escritorioShell.deterministic` (so janela oculta, sem empacotar) | `shell-info.test.ts`, `window.test.ts` |

