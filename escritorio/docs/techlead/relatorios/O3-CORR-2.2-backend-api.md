# Relatório O3-CORR-2.2 — backend-api

Para: lead-backend | Onda O3, ciclo 2 de correções | Modelo: opus | Data: 2026-10-28

## STATUS
CONCLUIDO. Os quatro entregáveis estão prontos: QA-102, QA-212, `lastErrorCode` e QA-210. Todos os critérios de aceite verificáveis
por mim estão verdes. O e2e do Playwright (QA-210 em `tests/**`) e a abertura real do Electron não foram rodados, porque a rodada
proíbe abrir janela e mexer em `tests/**`.

## 1. Contrato: `lastErrorCode` (feito primeiro; já avisado ao lead-backend por mensagem)
- **Campo final:** `ConnectionState.lastErrorCode`, opcional: `IngestErrorCodeSchema.nullable().optional()`. Está em `getConnectionState`
  e em `onConnectionState`.
- **Enum** `INGEST_ERROR_CODES`, exportado de `@escritorio/contracts`, com o tipo `IngestErrorCode`:
  `disk_low`, `disk_critical`, `disk_full`, `io_error`, `db_integrity_failed`, `db_backup_failed`, `db_open_failed`, `worker_crashed`.
  Levantei todos os produtores de `lastErrorCode`: `engine.ts` (`writeFailureCode` → `disk_full`/`io_error`; `diskCritical` →
  `disk_low`/`disk_critical`; abertura → `db_integrity_failed`/`db_backup_failed`/`db_open_failed`) e `service.ts` (`worker_crashed`).
  Os demais códigos do ingestor (`*_failed` de `count`/`warn`) não vão para `lastErrorCode`.
- `disk_low` e `disk_critical` chegam com `ingest` ainda em `live`/`catching_up`: são avisos. Os outros códigos costumam vir com `stopped`.
  Campo ausente quer dizer produtor 1.2: o estado é desconhecido, não saudável.
- **Mapeamento no main** (`register.ts`): usa `toIngestErrorCode()`. Um código fora da lista vira `null` e incrementa o contador
  `ingest_error_code_unknown`. Há teste em `push.test.ts`.
- **Versão:** `IPC_CONTRACT_VERSION` foi de `'1.2'` para `'1.3'`. A mudança é compatível: um campo opcional e um código de erro novo,
  sem mexer em nenhuma entrada. Subi a versão, em vez de encaixar na 1.2 como foi feito com o `HOOKS_BINARIES_MISSING`, porque a 1.2
  já passou pelo gate O3-QA-01 com renderer, adaptador de fixtures e e2e. Um consumidor pode precisar saber se o produtor manda o
  campo. Nada compara a versão em tempo de execução. `pnpm --filter @escritorio/web exec tsc --noEmit` passa limpo (exit 0).

## 2. QA-102: trilha RF-21/SR-040 das 16 ações
- **`ipc/audit-trail.ts`**:
  - `createAuditTrail({ submit, local, newId, now, warn }).record(entry)` nunca lança exceção.
  - **Com sessão:** monta um `user_action` validado por `UserActionEventSchema`, com `source: "app"` e
    `redact_version = USER_ACTION_REDACT_VERSION`, e entrega com `ingest.submit([e], 'app')`.
  - **Sem sessão:** grava uma linha em `<dataDir>/audit/app-actions.jsonl` com `createAppActionLog`. O schema estrito é
    `AppActionLineSchema`: o arquivo só cresce, tem teto de 1 MiB e roda para `app-actions.1.jsonl`. Falha de disco vira
    `warn('audit_local_write_failed')` e a ação não é desfeita.
  - **Guarda do payload:** cada string tem de ser um token `^[A-Za-z0-9_.:-]{0,128}$`, sem espaço nem barra. Assim não entra texto
    livre nem caminho. Se violar, a linha fica e o payload vira `{ payload_invalid: true }`.
  - **Helper `audited(trail, base, run)`:** registra exatamente uma linha por chamada. Desfechos: `applied`, `cancelled`,
    `rejected` (4xx) e `failed` (5xx ou exceção), com `payload.error`. A confirmação é anotada pelo handler. Quando o handler marca
    `note.delegated` (a chamada chegou ao control-api, que grava a própria linha), nada é registrado, para não duplicar.
- **`ipc/privileged-actions.ts`**:
  - `PRIVILEGED_ACTIONS` liga 14 métodos às 16 ações.
  - `NON_PRIVILEGED_METHODS` traz cada um dos outros métodos com o motivo. Entre eles estão `openExternal` (confirmação nativa, mas
    sem valor em `USER_ACTIONS`) e `interruptSession` (ver Pendências).
- **Onde está ligado:**
  - `handlers-control.ts`: caminho hospedado completo; no externo, só o que não chega ao controle (controle fora, precondição
    recusada, diálogo cancelado).
  - `handlers-hosted.ts`: `create_session`, `set_permission_mode`, decisões de cartão e `answer_question`.
  - `handlers-settings.ts`: hooks, chave e `delete_project`. O `deleteProject` fica aqui, não em `handlers-data.ts` como o briefing
    supunha.
  - A dependência é `IpcDeps.audit` → `IpcContext.audit`. Ela é criada no passo 7 de `runtime.ts`, e o `dispose` faz `flush`. Não
    toquei no passo 5.
- **SD-10:** `content_sha256`, `tool`, `tool_use_id` e `agent_id` vêm do pedido que o main guardou (`interactions.peek`, novo),
  nunca do renderer. Há teste com hash divergente.
- **Hospedado `stop_session`:** a linha usa o horário do pedido de parada (`note.at`). Motivo: `ingest-batch.ts` deriva `stopped` de
  `stop_session applied` por `ts`. Com o horário do fim da chamada, a sessão terminava `stopped` em vez de `ended` e derrubava
  `hosted-session-end.e2e.test.ts` (P-7). Achei isso rodando o teste.
- **Docs:** em `ipc.md` ("Trilha", com tabela, desfechos e SD-10). Em `eventos.md`: changelog 1.3.1 e a seção nova "Trilha fora de
  `events`".

## 3. QA-212: handlers antes da janela
- **`ipc/ipc-gate.ts`:** `createIpcGate` registra todos os canais `invoke` no `ipcMain` de imediato. O `registerIpc` do runtime
  recebe `gate.ipcMain` e "arma" cada canal.
  - Chamada que chega antes espera o despachante (prazo de 30 s, no máximo 256 esperando) e depois passa pelas mesmas checagens com o
    evento original: remetente, entrada e limites.
  - Fora disso (prazo vencido, `fail()`, desligamento), a resposta é `HOST_UNAVAILABLE` com o detail "O app ainda está iniciando...".
    Nunca "No handler".
  - Não há estado de módulo: o portão é um objeto e é descartado no `will-quit`.
- **`runtime-electron.ts`:** `prepareRuntime()` devolve `{ start, abort }` e grava os logs `[boot] ipc_registered +Nms`,
  `[boot] runtime_ready +Nms` e `runtime_failed` (ms desde o início do processo).
- **`index.ts`:** chama `prepareRuntime()` antes de `start(target)`, que cria a janela e faz o `loadURL`. Depois vem
  `prepared.start({ target, window })`; sem janela, `prepared.abort()`. Escolhi esperar, e não responder estado provisório: um
  `ingest: 'starting'` exigiria valor novo no enum, e um `hooks` provisório repetiria a faixa falsa.
- **Doc:** `ipc.md`, seção "Partida".

## 4. QA-210: "Reparar hooks" sobre executável adulterado
- **`hooks-config.ts`:** antes do `install` do pacote, `tamperCheck` olha o `binDir` (com `ignore` do `escritorio-hook.json`).
  - Se houver `hash_mismatch` ou `size_mismatch` e a cópia do app (`sourceDir`) conferir com o próprio manifesto, `repairBinaries`
    copia os dois `.exe` e o `manifest.json`, cada um para um temporário e depois `rename`. Em seguida verifica de novo, e só então
    roda a instalação normal, com a verificação pós-escrita do pacote mantida. Termina `installed`.
  - Sem cópia utilizável, devolve `HOOKS_BINARIES_TAMPERED` (412). Isso já acontece no `preview`, antes do diálogo, e de novo no
    `install`. O motivo vai em `errors[0].code`: `EXECUTABLE_TAMPERED`, `SOURCE_TAMPERED` ou `REPAIR_VERIFICATION_FAILED`.
  - Falha ao copiar vira `INTERNAL_ERROR`/`REPAIR_WRITE_FAILED`, sem tocar no settings.
  - A confirmação nativa não mudou.
- **`problems.ts`:** `binariesTamperedProblem`/`binariesTamperedDetail`, com texto PT-BR sem caminho: "Um programa dos hooks foi
  alterado... Reinstale o Abajur...". Em desenvolvimento o texto inclui os comandos de build. O `MANIFEST_VERIFICATION_FAILED` do
  pacote passou a mapear para `HOOKS_BINARIES_TAMPERED`: nunca mais `CONFLICT`.
- **`paths.ts`:** `HooksLocation.sourceDir`.
  - Com `ESCRITORIO_HOOKS_BIN_DIR` (dev/E2E), aponta para a pasta staged (se tiver `manifest.json`) ou para `target/release`.
  - Nos demais casos (empacotado, staged, monorepo) é o próprio `binDir`: no app empacotado a cópia do app é a pasta instalada, então
    o caminho é `HOOKS_BINARIES_TAMPERED`, com a orientação de reinstalar.
  - O valor é passado por `runtime-electron.ts` → `runtime.ts` → `createHooksConfig`.
- **Contrato e docs:** código novo `HOOKS_BINARIES_TAMPERED` no `PROBLEM_CATALOG` (412, "Os programas dos hooks foram alterados"), com
  teste em `ipc-v1-3.test.ts`; `ipc.md` atualizado nas seções Configurações e Erros e na tabela de métodos.

## Arquivos
**Novos:**
- `packages/contracts/src/ipc-v1-3.test.ts`
- `apps/desktop/src/main/ipc/{audit-trail.ts, audit-trail.test.ts, privileged-actions.ts, privileged-actions.test.ts, ipc-gate.ts, ipc-gate.test.ts}`

**Alterados:**
- `packages/contracts/src/{ipc.ts, ipc-v1-2.test.ts}`
- `apps/desktop/src/main/ipc/{register.ts, context.ts, types.ts, interactions.ts, handlers-control.ts, handlers-hosted.ts, handlers-settings.ts, runtime.ts, runtime-electron.ts, test-support.ts, handlers.test.ts, push.test.ts}`
- `apps/desktop/src/main/index.ts`
- `apps/desktop/src/main/hooks-config/{hooks-config.ts, problems.ts, paths.ts, hooks-config.test.ts}`
- `docs/contratos/{ipc.md, eventos.md}`

**Não toquei:** `ipc/e2e/runtime.e2e.test.ts`, `control/**`, `ingest/**`, `session-host/**`, `tests/**`, `apps/web/**`, `packages/{db,core}/**`.

## Verificação (comandos e resultados reais)
- `pnpm --filter @escritorio/contracts typecheck`: exit 0.
- `pnpm --filter @escritorio/contracts lint`: limpo.
- `pnpm --filter @escritorio/contracts exec vitest run --maxWorkers=2`: 11 arquivos, 563 testes, todos passando.
- `pnpm --filter @escritorio/desktop typecheck` (`tsc --noEmit` dos dois projetos): exit 0.
- `pnpm --filter @escritorio/desktop lint`: 8 erros, todos em `src/session-host/worker/{entry.test.ts, scripted-sdk.ts, scripted-sdk.test.ts}`.
  São arquivos novos ou alterados por outra frente, fora do meu escopo. `npx eslint --max-warnings 0 src/main/ipc src/main/hooks-config src/main/index.ts`
  passa limpo.
- `pnpm --filter @escritorio/desktop exec vitest run src/main/ipc src/main/hooks-config --maxWorkers=2`: 19 arquivos, 353 testes, todos
  passando, inclusive os e2e do runtime e `hosted-session-end`.
  - Numa rodada intermediária o `runtime.e2e` falhou porque o `src/testing/pin-hook.ts` de outra frente tinha um erro de sintaxe.
    Na rodada final passou.
- `npx prettier --check` nos arquivos do escopo: ok.
- `pnpm --filter @escritorio/web exec tsc --noEmit`: exit 0. A mudança de contrato não quebra o adaptador de fixtures.
- **Prova de que a varredura derruba** (feita e revertida, com conferência por `grep`):
  - Troquei o `audited(...)` do `removeApiKey` por uma função que não grava. Resultado: `× removeApiKey` com
    "removeApiKey left no trail line", mais o teste de linhas locais, ou seja 2 falhas.
  - Apaguei `removeApiKey` de `PRIVILEGED_ACTIONS`. Resultado: 4 falhas (classificação, exceção nativa, cobertura das 16 ações e
    tabela de cenários).
- **Testes que falhariam no código de antes:**
  - QA-102: `privileged-actions.test.ts` (varredura, SD-10, SR-040 com o control-api real e transporte roteirizado, 3 linhas sem o texto).
  - QA-212: `ipc-gate.test.ts` ("a call before the runtime is ready receives the right answer afterwards").
  - `lastErrorCode`: `push.test.ts` e `ipc-v1-3.test.ts`.
  - QA-210: `hooks-config.test.ts`, 6 testes novos, mais 2 ajustados que esperavam `CONFLICT`.

## Desvios do briefing
1. Subi o contrato para 1.3 (justificativa na seção 1). Atualizei o teste antigo da versão em `ipc-v1-2.test.ts`.
2. `deleteProject` foi ligado em `handlers-settings.ts`, que é onde o handler está.
3. `interruptSession` ficou fora da trilha, como "não privilegiado" com motivo: `USER_ACTIONS` não tem valor para ele, e um valor novo
   esbarraria no `CHECK` do banco (`packages/db`, fora do escopo).
4. Recusas do despachante (remetente, validação, limite de taxa, uma por vez) não chegam ao handler e não geram linha. Está documentado.
5. Mensagem hospedada com status `sent` é gravada como `queued` (escolha conservadora: o modelo ainda não leu). O status exato fica em
   `payload.status`.
6. A chamada antecipada espera o runtime (até 30 s) em vez de devolver estado provisório (seção 3).
7. Na sessão hospedada, `stop_session` leva o horário do pedido (seção 2).

## Pendências
- **QA / `tests/**`:**
  - Tirar o `test.fail(true, 'QA-210...')` de `tests/e2e/specs/flows/f7-hooks-settings.spec.ts`. Com o reparo, o teste deve passar e o
    Playwright vai acusar "expected to fail".
  - Rodar o F7 e a abertura real do app para conferir os logs `[boot]` e a ausência de "No handler". Não rodei: não pode abrir janela
    nesta rodada.
- **Lead-frontend:** ligar o `computeBanners` em `lastErrorCode`. Se quiser, mostrar o problema `HOOKS_BINARIES_TAMPERED`
  (título/detail) na tela de hooks.
- **Contrato futuro:** se o produto quiser `interrupt` na trilha, é preciso um valor novo em `USER_ACTIONS` e no `CHECK` de
  `user_actions` (lead-dados).
- **Detalhe do E2E:** a origem do reparo em dev é a pasta staged sempre que ela tem `manifest.json`. O helper do e2e só aceita a pasta
  staged se ela for "utilizável" (build de produção com hashes que conferem). Se a staged existir e estiver adulterada, o app responde
  `SOURCE_TAMPERED`, enquanto o e2e teria copiado da monorepo.
- **Variáveis de ambiente novas:** nenhuma.
