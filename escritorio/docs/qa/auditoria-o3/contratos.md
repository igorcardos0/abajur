# Auditoria O3 · Contratos IPC e de eventos (O3-QA-01.1)

Autor: qa-unit-integracao · Data: 2026-10-28 · Commit base: `338eb0c` + árvore suja de outros leads (ver relatório) · Build de `apps/desktop/dist`: 2026-10-28 06:41 (não refeito; ver relatório).

Escopo: G-QA-04 (contrato IPC), contrato de eventos (`docs/contratos/eventos.md`) e pushes. Tudo abaixo vem de leitura do código, de execução dos testes por mim nesta máquina (2 execuções por pacote) e de scripts de varredura em `docs/qa/evidencias/2026-10-28/o3-qa-01.1/`. Onde não consegui provar, está escrito.

## 1. Quantos métodos são (37, 46 ou 36?)

Importei `packages/contracts/src/ipc.ts` (`node` com type stripping) e contei:

| O que | Valor medido |
|---|---|
| `IPC_METHOD_NAMES.length` (= chaves de `window.escritorio` por SR-073) | **46** |
| métodos `invoke` (requisição/resposta) | **36** |
| assinaturas `on*` (push, retornam `unsubscribe`) | **10** |
| `docs/contratos/ipc.md` v1.2 cita todos os 46 | sim (varredura: 0 ausentes) |
| `docs/qa/estrategia.md` §1.2 e G-QA-04 dizem "37" | **desatualizado** |

Explicação da diferença: o "37" é o contrato v1.0/1.1 (29 invoke + 8 push). A v1.2 (2026-10-28, `ipc.md` Changelog) acrescentou 7 métodos (`getSession`, `getMetricsV1`, `getControlState`, `inspectProjectFolder`, `getHostedSessionInfo`, `interruptSession`, `openExternal`) e 2 assinaturas (`onControlNotice`, `onControlState`): 37 + 9 = 46. Não há divergência de código, só de documentação da estratégia de QA (achado BAIXA, QA-114 em `achados.md`).

## 2. Todas as camadas usam o mesmo schema?

Sim, por construção (cada camada importa `IPC_CONTRACT` de `@escritorio/contracts`; nenhuma redeclara schema):

| Camada | Onde usa o contrato | Como valida |
|---|---|---|
| Preload | `apps/desktop/src/preload/api.ts:72-137` (`createEscritorioApi`) monta `window.escritorio` a partir de `IPC_METHOD_NAMES` | **saída** com `resultSchema(spec.output)` (resposta fora do contrato vira `INTERNAL_ERROR`, `api.ts:72-95`); **push** com `spec.payload.safeParse` antes de chamar o listener (`api.ts:97-123`). **Entrada não é validada no preload**: é do main (SR-075). |
| Main | `apps/desktop/src/main/ipc/register.ts:201-240` registra 1 handler por `invoke` | **entrada** `spec.input.safeParse` (erro vira `VALIDATION_FAILED` sem valores nem caminhos), **saída** revalidada (`INTERNAL_ERROR` + contador), `senderFrame` (SR-074), limites de taxa (`limits.ts`, SR-039) |
| Push do main | `apps/desktop/src/main/ipc/push.ts:1-79` | `IPC_CONTRACT[name].payload.safeParse` antes de `webContents.send`; payload inválido é descartado e contado; `onEvents` em pedaços de 1.000 com descarte evento a evento |
| Adaptador do web | `apps/web/src/lib/ipc/api.ts` (escolhe preload ou fixtures; `createLazyApi` itera `IPC_METHOD_NAMES`) | repassa ao preload real |
| Adaptador de fixtures | `apps/web/src/lib/fixtures/create-api.ts:249-262, 305-310` | **entrada** `spec.input.safeParse(raw ?? {})`; **saída** `validate-output.ts` (`validateResult`, devolve `INTERNAL_ERROR` se o adaptador quebrar o contrato) |
| Fixtures de eventos | `tests/fixtures/events/*.jsonl` | `packages/contracts/src/fixtures.test.ts` valida cada linha com `NormalizedEventSchema` e confere agregados/SHA-256 |

## 3. Prova de teste por método (46 linhas)

Colunas: "Contrato" = primeira referência do método nos testes de `packages/contracts` (as amostras válidas ficam em `SAMPLES`/`SUBSCRIPTION_SAMPLES` de `ipc.test.ts`; o teste `has samples for every method`, `ipc.test.ts:332`, falha se um método novo ficar sem amostra). "Main" = primeiro teste em `apps/desktop/src/main/{ipc,control}`; "Fixtures web" = primeiro teste do adaptador de fixtures. Geradas por `ipc-matrix.mjs` (contagem de referências por camada; saída crua em `docs/qa/evidencias/2026-10-28/o3-qa-01.1/ipc-matriz-referencias.json`).

| Método | Def. (`ipc.ts`) | Contrato (`ipc.test.ts` / `ipc-v1-2.test.ts`) | Main (1ª referência) | Fixtures web (1ª ref.) | Preload / e2e |
|---|---|---|---|---|---|
| `listProjects` (invoke) | :688 | contracts/ipc.test.ts:68 | main/ipc/handlers.test.ts:58 | web/lib/fixtures/queries.test.ts:68 | api.test.ts (2x); - |
| `listSessions` (invoke) | :694 | contracts/ipc-v1-2.test.ts:54 | main/ipc/e2e/runtime.e2e.test.ts:4 | web/lib/fixtures/hosted.test.ts:215 | genérico (`api.test.ts:44-187`); e2e/flows/f1-evento-externo.spec.ts:167 |
| `getSessionTimeline` (invoke) | :704 | contracts/ipc.test.ts:103 | main/ipc/e2e/hosted-session-end.e2e.test.ts:134 | web/lib/fixtures/control.test.ts:47 | genérico (`api.test.ts:44-187`); e2e/flows/f1b-pipeline-real.spec.ts:127 |
| `getReplaySnapshots` (invoke) | :718 | contracts/ipc.test.ts:114 | main/ipc/handlers.test.ts:92 | web/lib/fixtures/queries.test.ts:193 | genérico (`api.test.ts:44-187`); - |
| `getSession` (invoke) | :730 | contracts/ipc-v1-2.test.ts:56 | main/ipc/e2e/hosted-session-end.e2e.test.ts:123 | web/lib/fixtures/v12-complete.test.ts:267 | genérico (`api.test.ts:44-187`); - |
| `getMetrics` (invoke) | :737 | contracts/ipc-v1-2.test.ts:105 | main/ipc/handlers.test.ts:99 | web/lib/fixtures/queries.test.ts:177 | genérico (`api.test.ts:44-187`); - |
| `getMetricsV1` (invoke) | :744 | contracts/ipc-v1-2.test.ts:388 | main/ipc/handlers.test.ts:112 | web/lib/fixtures/v12-complete.test.ts:119 | genérico (`api.test.ts:44-187`); - |
| `getSessionBoard` (invoke) | :751 | contracts/ipc-v1-2.test.ts:65 | main/ipc/handlers.test.ts:120 | web/lib/fixtures/queries.test.ts:300 | genérico (`api.test.ts:44-187`); - |
| `getAgentReport` (invoke) | :765 | contracts/ipc-v1-2.test.ts:178 | main/ipc/handlers.test.ts:128 | web/lib/fixtures/queries.test.ts:317 | genérico (`api.test.ts:44-187`); - |
| `sendMessage` (invoke) | :778 | contracts/ipc.test.ts:176 | main/ipc/handlers.test.ts:136 | web/lib/fixtures/control.test.ts:87 | genérico (`api.test.ts:44-187`); - |
| `getMessageStatus` (invoke) | :792 | contracts/ipc.test.ts:180 | main/ipc/handlers.test.ts:160 | web/lib/fixtures/control.test.ts:92 | genérico (`api.test.ts:44-187`); - |
| `pauseAgent` (invoke) | :798 | contracts/ipc.test.ts:184 | main/ipc/handlers.test.ts:191 | web/lib/fixtures/control.test.ts:179 | genérico (`api.test.ts:44-187`); - |
| `resumeAgent` (invoke) | :808 | contracts/ipc.test.ts:188 | main/ipc/handlers.test.ts:200 | web/lib/fixtures/control.test.ts:198 | genérico (`api.test.ts:44-187`); - |
| `stopAgent` (invoke) | :814 | contracts/ipc.test.ts:189 | main/ipc/handlers.test.ts:210 | web/lib/fixtures/control.test.ts:211 | genérico (`api.test.ts:44-187`); - |
| `stopSession` (invoke) | :824 | contracts/ipc.test.ts:190 | main/ipc/e2e/hosted-session-end.e2e.test.ts:6 | web/lib/fixtures/control.test.ts:242 | genérico (`api.test.ts:44-187`); - |
| `getControlState` (invoke) | :836 | contracts/ipc-v1-2.test.ts:298 | main/ipc/handlers.test.ts:261 | web/lib/fixtures/v12.test.ts:165 | genérico (`api.test.ts:44-187`); - |
| `pickProjectFolder` (invoke) | :847 | contracts/ipc.test.ts:227 | main/ipc/e2e/hosted-session-end.e2e.test.ts:6 | web/lib/fixtures/hosted.test.ts:57 | genérico (`api.test.ts:44-187`); - |
| `inspectProjectFolder` (invoke) | :866 | contracts/ipc-v1-2.test.ts:493 | main/ipc/handlers.test.ts:337 | web/lib/fixtures/v12.test.ts:78 | genérico (`api.test.ts:44-187`); - |
| `createHostedSession` (invoke) | :872 | contracts/ipc.test.ts:236 | main/ipc/e2e/hosted-session-end.e2e.test.ts:6 | web/lib/fixtures/hosted.test.ts:55 | genérico (`api.test.ts:44-187`); - |
| `setSessionPermissionMode` (invoke) | :896 | contracts/ipc.test.ts:246 | main/ipc/handlers.test.ts:422 | web/lib/fixtures/hosted.test.ts:459 | genérico (`api.test.ts:44-187`); - |
| `getHostedSessionInfo` (invoke) | :907 | contracts/ipc-v1-2.test.ts:439 | main/ipc/e2e/hosted-session-end.e2e.test.ts:159 | web/lib/fixtures/v12.test.ts:112 | genérico (`api.test.ts:44-187`); - |
| `interruptSession` (invoke) | :914 | contracts/ipc-v1-2.test.ts:455 | main/ipc/handlers.test.ts:472 | web/lib/fixtures/v12-complete.test.ts:418 | genérico (`api.test.ts:44-187`); - |
| `listPendingInteractions` (invoke) | :920 | contracts/ipc.test.ts:250 | main/ipc/handlers.test.ts:484 | web/lib/fixtures/hosted.test.ts:11 | genérico (`api.test.ts:44-187`); - |
| `answerQuestion` (invoke) | :926 | contracts/ipc-v1-2.test.ts:122 | main/ipc/handlers.test.ts:493 | web/lib/fixtures/hosted.test.ts:267 | genérico (`api.test.ts:44-187`); - |
| `answerPermission` (invoke) | :949 | contracts/ipc-v1-2.test.ts:122 | main/ipc/handlers.test.ts:525 | web/lib/fixtures/hosted.test.ts:97 | genérico (`api.test.ts:44-187`); - |
| `getHooksStatus` (invoke) | :969 | contracts/ipc.test.ts:272 | main/ipc/handlers.test.ts:547 | web/lib/fixtures/settings.test.ts:64 | genérico (`api.test.ts:44-187`); - |
| `installHooks` (invoke) | :975 | contracts/ipc-v1-2.test.ts:94 | main/ipc/handlers.test.ts:561 | web/lib/fixtures/settings.test.ts:73 | genérico (`api.test.ts:44-187`); - |
| `uninstallHooks` (invoke) | :991 | contracts/ipc-v1-2.test.ts:94 | main/ipc/handlers.test.ts:589 | web/lib/fixtures/settings.test.ts:88 | genérico (`api.test.ts:44-187`); - |
| `getApiKeyStatus` (invoke) | :1004 | contracts/ipc.test.ts:275 | main/ipc/api-key-canary.test.ts:66 | web/lib/fixtures/base.test.ts:160 | api.test.ts (7x); - |
| `setApiKey` (invoke) | :1011 | contracts/ipc.test.ts:276 | main/ipc/api-key-canary.test.ts:1 | web/lib/fixtures/settings.test.ts:123 | genérico (`api.test.ts:44-187`); - |
| `removeApiKey` (invoke) | :1020 | contracts/ipc.test.ts:280 | main/ipc/api-key-canary.test.ts:92 | web/lib/fixtures/settings.test.ts:157 | genérico (`api.test.ts:44-187`); - |
| `getSoundSettings` (invoke) | :1034 | contracts/ipc-v1-2.test.ts:79 | main/ipc/handlers.test.ts:640 | web/lib/fixtures/settings.test.ts:172 | genérico (`api.test.ts:44-187`); - |
| `setSoundSettings` (invoke) | :1040 | contracts/ipc-v1-2.test.ts:78 | main/ipc/handlers.test.ts:645 | web/lib/fixtures/settings.test.ts:174 | genérico (`api.test.ts:44-187`); - |
| `deleteProject` (invoke) | :1046 | contracts/ipc.test.ts:286 | main/ipc/handlers.test.ts:660 | web/lib/fixtures/settings.test.ts:207 | genérico (`api.test.ts:44-187`); - |
| `getConnectionState` (invoke) | :1056 | contracts/ipc-v1-2.test.ts:61 | main/ipc/handlers.test.ts:558 | web/lib/fixtures/settings.test.ts:65 | api.test.ts (4x); - |
| `openExternal` (invoke) | :1063 | contracts/ipc-v1-2.test.ts:521 | main/ipc/external-allowlist.test.ts:1 | web/lib/fixtures/v12.test.ts:142 | genérico (`api.test.ts:44-187`); - |
| `onEvents` (push) | :1075 | contracts/ipc.test.ts:292 | main/ipc/e2e/runtime.e2e.test.ts:4 | web/lib/fixtures/live.test.ts:35 | genérico (`api.test.ts:44-187`); - |
| `onConnectionState` (push) | :1076 | contracts/ipc-v1-2.test.ts:62 | main/ipc/push.test.ts:90 | web/lib/fixtures/settings.test.ts:71 | genérico (`api.test.ts:44-187`); - |
| `onSessionsChanged` (push) | :1077 | contracts/ipc.test.ts:294 | main/ipc/e2e/hosted-session-end.e2e.test.ts:7 | web/lib/fixtures/hosted.test.ts:541 | api.test.ts (5x); - |
| `onMessageStatus` (push) | :1078 | contracts/ipc.test.ts:295 | main/ipc/push.test.ts:161 | web/lib/fixtures/control.test.ts:93 | genérico (`api.test.ts:44-187`); - |
| `onInteractionRequest` (push) | :1079 | contracts/ipc.test.ts:296 | main/ipc/interactions.test.ts:240 | web/lib/fixtures/hosted.test.ts:232 | genérico (`api.test.ts:44-187`); - |
| `onInteractionResolved` (push) | :1080 | contracts/ipc.test.ts:297 | main/ipc/interactions.test.ts:108 | web/lib/fixtures/hosted.test.ts:230 | genérico (`api.test.ts:44-187`); - |
| `onNotification` (push) | :1081 | contracts/ipc-v1-2.test.ts:91 | main/ipc/push.test.ts:186 | web/lib/fixtures/hosted.test.ts:539 | genérico (`api.test.ts:44-187`); - |
| `onOpenSession` (push) | :1083 | contracts/ipc.test.ts:306 | main/ipc/push.test.ts:40 | web/lib/fixtures/settings.test.ts:252 | api.test.ts (7x); - |
| `onControlNotice` (push) | :1085 | contracts/ipc-v1-2.test.ts:257 | main/ipc/push.test.ts:109 | web/lib/fixtures/v12-complete.test.ts:464 | genérico (`api.test.ts:44-187`); - |
| `onControlState` (push) | :1087 | contracts/ipc-v1-2.test.ts:313 | main/ipc/handlers-control-stop.test.ts:44 | web/lib/fixtures/v12-complete.test.ts:459 | genérico (`api.test.ts:44-187`); - |


Leitura da tabela: todo método tem teste no contrato, no main e no adaptador de fixtures (a coluna "Main" para `listSessions`, `getSession`, `stopSession`, `pickProjectFolder`, `createHostedSession` e `onEvents` aponta primeiro para os `e2e/*.e2e.test.ts` do runtime; os handlers também estão em `handlers.test.ts`, cujo teste `every invoke method has a test` (`:707-719`) **falha** se um `invoke` do `IPC_CONTRACT` ficar sem caso). Nos E2E de Playwright quase nada chama o `window.escritorio` por método: só `listSessions`, `getSessionTimeline` e o que o `helpers/app.ts` usa; isso é do sub E2E.

## 4. O que cada teste genérico prova (vale para os 46)

| Prova pedida (G-QA-04) | Onde está | Cobre todos? |
|---|---|---|
| Entrada válida e saída válida | `packages/contracts/src/ipc.test.ts:379-386` (`describe.each(invokes)`: `spec.input` e `spec.output` aceitam a amostra; `resultSchema(output)` aceita `{ ok: true, data }`); `:408-413` para as 10 assinaturas | sim; `has samples for every method` (`:332-335`) exige amostra de cada um |
| Campo extra rejeitado | `ipc.test.ts:390-393` (entrada **e** saída com `unexpected: 1`), `:411-412` (push) | sim (todos os schemas são `z.strictObject`) |
| `__proto__` rejeitado | `ipc.test.ts:395-400` (JSON com `"__proto__":{...}`, e confere que `Object.prototype` não foi poluído); `main/ipc/register.test.ts:213-218` (via handler real); `packages/contracts/src/events.test.ts:67, 151` (envelope e payload) | sim no contrato; no main por 1 método (o caminho é único: `register.ts:208-217`) |
| Entrada que não é objeto (`null`, string) | `ipc.test.ts:402-406`; `register.test.ts:204-211` (`getApiKeyStatus` com `{x:1}`, `null`, `'x'`) | sim no contrato |
| Limites numéricos | 8.000 caracteres e pontos de código (`ipc.test.ts:417-427`), 64 KB e 1.000 itens (`:429-444`), página 200 (`:446-453`), 1 a 4 respostas (`:455-463`); limites de taxa (`:367-376`, `register.test.ts:307-345`) | **só pela constante** (QA-112): 64 KB, 1.000 e 200 usam `MAX_*`; 8.000 é pinado por testes fora do contrato (`handlers.test.ts:880`, `agent-panel.test.tsx:224`) |
| `senderFrame` inválido → `SENDER_REJECTED` (SR-074) | `register.test.ts:68-175` (7 casos de remetente, janela destruída, ação com confirmação a partir de remetente ruim não abre diálogo) | sim (um código de registro para todos) |
| Erros RFC 9457 sem caminho nem stack | `ipc.test.ts:549-590` (catálogo completo, `errors[]`, rejeita campos de stack); `register.test.ts:231-300` (`INTERNAL_ERROR` sem pilha nem caminho; o detalhe inseguro de dependência vira `INTERNAL_ERROR` simples; log só `{ method, code, durationMs }`) | sim |
| `Object.keys(window.escritorio)` = `IPC_METHOD_NAMES`, congelado, nada genérico | `preload/api.test.ts:44` (módulo puro), `register.test.ts:38` | **no app real**: só `apps/desktop/scripts/smoke.ts` (verificação a). Não existe `specs/security/ipc-surface.spec.ts` (QA-117). Não executei o smoke (abre o Electron) |
| A mesma suíte de contrato passa contra o adaptador de fixtures e contra o preload real | `apps/web/src/lib/ipc/preload.integration.test.tsx:105` ("calls every invoke method with a valid input and gets a valid output (the test fails for a method without a case)") roda os 36 `invoke` por um **preload simulado** (`src/test/preload-sim.ts`) cujo "main" é o adaptador de fixtures | **parcial**: não há uma suíte única parametrizada rodando contra o `createEscritorioApi` ligado ao **main real** (`register.ts`); as duas metades existem separadas (preload ↔ fixtures no web; main com dependências falsas no desktop) |

## 5. Contrato de eventos (`docs/contratos/eventos.md` v1.3)

| Item do contrato | Schema | Prova |
|---|---|---|
| Linha de spool escrita pelo hook | `SpoolLineSchema` (`events.ts:96`) | `events.test.ts:47-75` (aceita o envelope do hook; rejeita 5 formas de envelope e `__proto__` no nível do envelope) |
| Linha só com metadados (`payload_error`) | `SpoolErrorLineSchema` (`:134`), `AnySpoolLineSchema` (`:149`), `SPOOL_PAYLOAD_ERRORS` (`invalid_json`, `not_object`, `too_big`, `redact_failed`) | `normalize.test.ts` (linha de metadados vira evento ou `SPOOL_PAYLOAD_ERROR`), Rust `observe.rs:310` (`failure_inputs_give_metadata_only_lines`, não executado, QA-109) |
| Evento normalizado: 15 `kind`s (`session_start … usage`) e 16 ações do usuário | `NormalizedEventSchema` (`:206`), `EVENT_KINDS`, `USER_ACTIONS` | `events.test.ts:76-184` (todos os `kind`s observados; `user_action` só da fonte `app`; `action` recusada em kinds observados; limites exatos; payload tolerante a campos desconhecidos mas sem `__proto__`; `usage` estrito). Conferi o documento: os 15 `kind`s, as 16 ações, os 7 `outcome`s e os 4 erros de payload aparecem em `eventos.md` |
| Dedup (`dedupKey`) hook × SDK | `events.ts:233` | `events.test.ts:185-232` (4 casos) |
| Normalizadores a partir de payloads **reais** | `normalizeHookPayload`, `normalizeSdkMessage`, `normalizeTranscriptLine`, `normalizeSdkSessionEnd` | `normalize.test.ts:87+` (pasta do spike `tests/fixtures/spike/payloads/hooks`, 37 arquivos), `normalize-session-end.test.ts` |
| Fixtures `tests/fixtures/events/*.jsonl` (1.182, 4.445 e 1.623 eventos) | `NormalizedEventSchema` | `fixtures.test.ts` (18 testes: schema, 7 invariantes, agregados do `.expected.json`, regeneração byte a byte, nada do corpus) |
| Conversão fixture → linha de spool | `tests/fixtures/qa/to-spool.ts` (dado do lead-qa; verificado por `verify-to-spool.ts`, não executado nesta fatia) | `verify-to-spool.ts` |
| `user_action` real do app | `UserActionEventSchema` (`:191`) | **produtor existe só para 5 das 16 ações** (QA-102) |

Divergência encontrada entre contrato de eventos e implementação: nenhuma nos enums e nos schemas (documento = código). A divergência de comportamento está em QA-101 (`outcome: unconfirmed` nunca é produzido) e QA-102.

## 6. Pushes

| Push | Validação no main (`push.ts`) | Validação no preload (`api.ts:97-123`) | Teste |
|---|---|---|---|
| `onEvents` | em pedaços de 1.000; evento inválido descartado um a um | `spec.payload.safeParse` | `push.test.ts:62`, `register.test.ts` (`pusher`), `preload/api.test.ts:137, 173`, `web/lib/fixtures/live.test.ts:35` |
| `onConnectionState`, `onSessionsChanged` (agrupado a cada 250 ms) | `pushUntrusted` | idem | `push.test.ts:87-107` |
| `onMessageStatus`, `onControlNotice`, `onControlState` | idem | idem | `push.test.ts:109-163`; `handlers-control-stop.test.ts:44` |
| `onInteractionRequest`, `onInteractionResolved`, `onNotification`, `onOpenSession` | idem | idem | `interactions.test.ts:108, 240`; `push.test.ts:170-190`; `preload/api.test.ts` |
| Callback recebe só o payload (um argumento, sem `event`) | — | `api.ts:105-117` | `preload/api.test.ts:137-155` |
| Listener que lança não derruba o canal; `unsubscribe` idempotente | — | `api.ts:112-123` | `preload/api.test.ts:156-172` |

## 7. Divergências e lacunas (resumo; detalhe em `achados.md`)

| ID | Gravidade | O que é |
|---|---|---|
| QA-101 | ALTA, backend | `outcome: unconfirmed` (contrato `ipc.md` e `eventos.md`) não tem produtor no main nem no build |
| QA-102 | ALTA, backend | 11 das 16 `user_action` do contrato nunca são registradas (SR-040, RF-21) |
| QA-112 | MEDIA, backend | limites de 64 KB e de página de 200 só são testados pela constante: o valor pode mudar |
| QA-114 | BAIXA, qa | a estratégia diz 37 métodos; são 46 |
| QA-116 | BAIXA, backend | `SESSION_LIMIT_REACHED` declarado, o host ainda devolve `CONFLICT` (já documentado como transitório) |
| QA-117 | BAIXA, qa | falta `ipc-surface.spec.ts` e uma suíte única contra o main real |

Nada deste documento foi obtido com o app aberto: o `Object.keys(window.escritorio)` do build real é verificado pelo `pnpm smoke`, que não executei.
