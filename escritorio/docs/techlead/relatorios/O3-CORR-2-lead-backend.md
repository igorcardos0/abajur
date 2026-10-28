# O3-CORR-2 lead-backend: correções do ciclo 2 dos gates O3

STATUS: APROVADO_COM_RESSALVAS
Tarefa: O3-CORR-ciclo2 (lead-backend) + adendos do techlead (control_target_ended, SEC-052/054/055/060/053, P-1/P-2 do frontend, fallback do sshpass)

## Delegações
| Sub | Modelo | Frente | Resultado |
|---|---|---|---|
| backend-async-integracoes (O3-CORR-2.1) | opus | QA-101 (`unconfirmed`), QA-211 (SDK de roteiro), QA-121 (control-api) | CONCLUIDO_COM_RESSALVAS (ligação no runtime feita pelo lead) |
| backend-api (O3-CORR-2.2) | opus | QA-102 (trilha das 16 ações), QA-212 (handlers antes da janela), `lastErrorCode` (contrato 1.3), QA-210 | CONCLUIDO |
| backend-dados-cache (O3-CORR-2.3) | sonnet | QA-103 (instalador), QA-121 (chave da API), QA-115, QA-122, QA-214 | CONCLUIDO (2 desvios aceitos: json de teste mínimo no pino; política de 3 reinícios mantida) |

Briefings: `docs/techlead/tarefas/O3-CORR-2.{1,2,3}-*.md`. Relatórios dos subs: `docs/techlead/relatorios/O3-CORR-2.{1,2,3}-*.md`.

## Correções feitas pelo lead
- `apps/desktop/src/main/ipc/runtime.ts`: liga o `attachDeliveryConfirmer` (QA-101) e o novo `ended-targets.ts`.
- `apps/desktop/src/main/ipc/ended-targets.ts` (+teste): `targetEnded` antes do controle subir fica numa fila limitada e deduplicada, entregue quando o controle está `up`; `control_unavailable` de corrida volta à fila sem log; os outros erros continuam avisos (pedido do techlead).
- SEC-055: `webcontents-guard.ts` confere as 15 linhas do §4.12 (13 valores fixos + `preload` absoluto, dentro do ASAR no empacotado, + `devTools` desligado no empacotado), recusa chave fora da allowlist, valida `additionalArguments` (`--escritorio-*`) e `backgroundThrottling`; `window.ts` ganhou `enableWebSQL: false` e passa `isPackaged`. Snapshot `toStrictEqual` dev e empacotado e um teste que monta a janela real da fábrica com o `resolvePreloadPath` e passa pela guarda (P-2: o `dist` de 13:38 foi gerado no meio da edição; a árvore atual abre).
- SEC-054: `RedactedString`/`RedactedPayload` (core `ports.ts`); `redactText(): RedactedString`; `redactPayload()`; registro `WeakSet` de estados (`createSnapshot` marca; `isRedactedState`/`trustRedactedState` em `@escritorio/core/trusted`); `packages/db` (autorizado pelo techlead): `saveSnapshot` recusa em execução com `NOT_REDACTED`, `registerSession`/`setSessionLiveState` exigem `RedactedString`, `RedactFn` do reprocesso exige os tipos marcados; `push('onEvents')`/`pushUntrusted('onEvents')` não compilam e são recusados em execução, `pushEvents` descarta evento fora do registro. Testes `@ts-expect-error` + execução em core, db e desktop.
- SEC-052: catálogo 1.1.6 (detalhe em `packages/core/src/redact/README.md`): 7 regras alteradas, 7 novas (inclui o fallback linear do `sshpass` pedido pelo techlead). 22 casos em `regressao.jsonl`, conformidade regenerada (403), testes TS e Rust novos. Script de variantes da segurança: 0 vazamentos, 0 divergências TS×Rust; FP: 5 antigos + 2 novos por decisão do techlead (porta do `ssh -p` com `sshpass` no texto). `N-R007` passou a não ter `-p`.
- SEC-060: `jsonBoundsViolation` conta os filhos antes de empilhar, recusa array esparso, protótipo não simples, getter e Proxy que lança (`not_plain`), tudo em `try`.
- SEC-053 (parte backend): `inspect-brk-node`/`inspect-wait` já estavam na lista (edição em curso do lead-infra); teste novo `debug-switches.sec053.test.ts`.
- P-1 do frontend (QA-220/P-312): `ESCRITORIO_TEST_DETERMINISTIC` → `--escritorio-deterministic=<seed>:<minuto>` → `escritorioShell.deterministic` (só janela oculta, sem empacotar ou build de teste).
- QA-104: recheck sem limites de relógio (veredito determinístico) e string de ataque no log. QA-105: `test:budget` (exato) × sentinela 10x no `pnpm test`. QA-106: `windowsPowerShellEnv` no produto e no teste. QA-109: `test:native` rodado. QA-112: testes de literal. `hooks-config.test.ts` usa o exe fixado (QA-122).

## Evidências finais
- contracts: tsc, lint limpos; 566 testes (+2 de literal, +3 SEC-060).
- core: tsc, lint limpos; 818 testes (sem o redos) + `redos.test.ts` 56/56 com recheck 243/243 seguras; regras novas rechecadas à parte (3 sementes cada, seguras). Orçamento do engine completo mediu 235 ms sob carga (sentinela; o número oficial é o `test:budget` na janela).
- db: tsc limpo; 451 testes.
- hooks: 315 testes TS; `test:native` 126 testes Rust verdes.
- desktop: tsc e lint limpos; suíte completa 2055 passaram, 2 pulados (antes das últimas correções do lead; os arquivos tocados depois foram rodados de novo: window, guard, push, ended-targets, key, preload, hooks-config).
- web: `tsc --noEmit` limpo.
- `redact-compare.mjs --build`: catálogo 1.1.6, `REDACT_VERSION 1.1.6+fb5772c5da1d`, TS = Rust 613/613 e 30/30; `rules.json` sha256 `cd0bb36169f1a90a5342970b71fed417d474424c29200c44eec69a84afb8a504`.
- Build único no fim (sem outro build/E2E rodando, conferido): `build:native` → `make-manifest 0.1.0` → `stage:hooks` → `pnpm --filter @escritorio/desktop build`. `dist/main/index.mjs` `53d1d8ea6bf714e07c85d5c3cadc18f0796f21d189b1a00f506e4aa8ab9c7814`; `escritorio-hook.exe` `2bd0c3cd...7102`; `escritorio-hook-ctl.exe` `4d114cf5...6e26`. Smoke 53/53 (duas vezes: depois do P-2 e no build final). O `docs/infra/evidencias/O2-IN-05-desktop-prod.png` regravado pelo smoke foi restaurado.

## Contratos publicados/alterados
- `packages/contracts/src/ipc.ts` 1.3: `ConnectionState.lastErrorCode` (`INGEST_ERROR_CODES`, opcional), `HOOKS_BINARIES_TAMPERED`; `docs/contratos/ipc.md`, `docs/contratos/eventos.md` (trilha fora de `events`).
- `@escritorio/core`: `RedactedString`, `RedactedPayload`, `redactPayload`, `isRedactedState`, `trustRedactedState`; `rules.json` 1.1.6.
- `packages/db`: `RepoError` `NOT_REDACTED`; tipos marcados em `registerSession`, `setSessionLiveState`, `RedactFn`.
- Preload: `escritorioShell.deterministic`.

## Pendências, riscos e dependências
- Risco aceito (BAIXA, pedido do techlead): QA-113, 116, 117, 119, 120, 205, 208, 209; SEC-060 está feito.
- QA-118 PARCIAL (MEDIA): os testes antigos de tempo real do desktop não foram reescritos.
- QA-214: causa provável, não provada no app real (logs novos dizem da próxima vez).
- lead-qa: tirar o `test.fail` do F7 QA-210; escrever o E2E F4 8-17 com `ESCRITORIO_TEST_SDK_SCRIPT`; usar `ESCRITORIO_TEST_DETERMINISTIC` nas baselines da cena.
- lead-frontend: ligar o `computeBanners` em `lastErrorCode`; ler `escritorioShell.deterministic` do tipo publicado.
- lead-infra: `docs/infra/env.md`/`.env.example` com `ESCRITORIO_TEST_SDK_SCRIPT`, `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS`, `ESCRITORIO_TEST_DETERMINISTIC`; o manifesto do pacote deve sair do mesmo build dos exes.
- lead-seguranca: reverificar SEC-052 (2 FP novos por decisão), SEC-054, SEC-055, SEC-060.
