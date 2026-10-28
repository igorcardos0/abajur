# Relatório O2-BE-03c — Runtime do main: ingestor, IPC, transcripts, notificações e chave da API

STATUS: APROVADO_COM_RESSALVAS
Tarefa: O2-BE-03c | Lead: lead-backend #6 | Data: 2026-10-28

Ressalvas: dependências de outras áreas para o app **empacotado** (preload sem `alwaysBundle`, entrada do worker, Drizzle e
migrations no bundle) e decisões de segurança pendentes. O código da tarefa está completo e verificado com o exe real do
hook, o worker real e o IPC real.

## Delegações
| Sub | Frente | Modelo | Rodada | Resultado |
|---|---|---|---|---|
| backend-api | .1 contratos v1.2, handlers IPC (36 `invoke` + 10 assinaturas), preload | opus | 1 | CONCLUIDO_COM_RESSALVAS |
| backend-dados-cache | .2 ingestor (worker_thread, tail com checkpoint, lotes, redact, idle jobs), `DataQueries`, transcripts, documentos | opus | 1 | CONCLUIDO_COM_RESSALVAS |
| backend-async-integracoes | .3 chave da API, hooks no main, notificações, composição (`ipc/runtime*.ts`, `index.ts`), E2E e medições | opus | 2 | CONCLUIDO_COM_RESSALVAS |

Briefings: `docs/techlead/tarefas/O2-BE-03c._comum.md`, `O2-BE-03c.{1,2,3}-*.md`. Relatórios dos subs:
`docs/techlead/relatorios/O2-BE-03c.{1,2,3}-*.md`. Portas de integração escritas pelo lead antes do disparo:
`apps/desktop/src/main/{ingest,transcripts,secrets,hooks-config,notifications}/ports.ts`.

Preparação feita pelo lead (não é implementação): `@escritorio/db`, `@escritorio/hooks` (`workspace:*`) e `better-sqlite3`
(`catalog:`) no `apps/desktop/package.json`, com a trava do pnpm. O `catalogMode: prefer` tinha movido os dois pacotes
internos para o catálogo; revertido para `workspace:*` (REC-19) e o `pnpm-workspace.yaml` voltou ao original.

## Revisão
- Checklist universal (PROTOCOLO §7): 9/9.
  - Escopo: só os caminhos do briefing. `index.ts` recebeu o registro do runtime e o modo `--escritorio-uninstall-hooks`,
    preservando o `refusedSwitches` de outro lead. `docs/techlead/pedidos/O1-FE-01b.md` foi alterado por outra frente.
- Checklist da área, adaptado (sem HTTP/OpenAPI/Redis): validação zod em toda fronteira (IPC nos dois sentidos,
  MessagePort do worker, linha de spool, transcript, arquivos), sender checado (SR-074), confirmação nativa com Cancelar
  padrão, limites de taxa, erros RFC 9457 sem stack, logs só com códigos, `stop()`/`close()` fora do caminho de fechar a
  janela, sem estado que quebre com reinício (checkpoint persistido, idempotência por `event_id`/`dedupKey`).

## Correções feitas pelo lead
1. `ipc/handlers-hosted.ts` (+ testes e `ipc.md`): trava do cartão de 750 → **700 ms** (SR-077, pedido O2-BE-03a §3,
   instrução do techlead).
2. `packages/contracts/src/ipc.ts` (+ testes, `ipc.md`): pedidos O2-BE-03a §2 trazidos pelo techlead —
   `SESSION_LIMIT_REACHED` (429) e `MessageStatus` com `sent` e `cancelled` (acréscimo; `failed`+`cancelled` segue válido).
3. **SR-065 no worker (achado da E2E da .3, falha real):** o registro de segredos conhecidos do `redact` é por thread; a
   chave da API registrada no main nunca chegava ao `worker_thread`, e uma chave sem padrão reconhecível iria em claro ao
   banco e ao `onEvents`. Correção: `IngestService.setKnownSecrets?` (porta), mensagens `init.secrets` e `secrets` no
   protocolo do worker (`ingest/protocol.ts`, validadas), `ingest/known-secrets.ts` (aplica o conjunto por diferença),
   reenvio em todo reinício do worker, e o runtime (`ipc/runtime.ts`) repassando cada registro/remoção da chave antes do
   `ingest.start()`. Teste novo `ingest/known-secrets.test.ts` (ao vivo + depois de matar o worker: canário fora do push,
   do `.db` e do `-wal`) e o `it.fails` da E2E virou `it` e passa.
4. `preload/api.ts` (+ teste): corrida de partida — o IPC é registrado depois que o runtime sobe; uma chamada da página
   antes disso era respondida com `INTERNAL_ERROR`. Agora "No handler registered" é repetido com backoff (≤ ~10 s) e
   depois vira `HOST_UNAVAILABLE`; outras rejeições seguem `INTERNAL_ERROR` sem repetir.
5. Portas: `DataQueries.getAgentTaskId?` (pedido da .2) e o `Pick` de `SessionDocumentsOptions`; removido o duck-typing de
   `transcripts/documents.ts`; fake do `ipc/test-support.ts` ajustado.
6. Contratos do pedido O1-BE-02b §5 (instrução do techlead): `controle-pipe.md` v0.3 (§4 abertura única do processo,
   integridade ≥ Medium, AppContainer, PID reconferido, dono/DACL da `ctl.key`; §5 `truncated` só nível 1 + estado mais
   restritivo no servidor, limpeza de `Cf`, `response-duplicate-key`; §7 códigos novos; requisitos do servidor real) e
   `eventos.md` (`meta` só do nível 1 do prefixo; `tool_use_id` pode faltar num `too_big`). Nenhum schema mudou. O
   `install()` com `appExePath` obrigatório já estava atendido pela .3 (`process.execPath`, aviso `image_dev_electron`).
7. Formatação Prettier dos arquivos novos (o `lint` da raiz roda `prettier --check`).

## Evidências finais (rodadas pelo lead)
- `pnpm --filter @escritorio/desktop typecheck` → 0; `lint` → 0.
- `vitest run src/main/{ipc,ingest,transcripts,secrets,hooks-config,notifications} src/preload --maxWorkers=4` →
  21 arquivos, **246/246**.
- `pnpm --filter @escritorio/desktop test` → 1 180 passam; **20 falham, todos em `control/**`** (alheios: o exe de produção
  agora exige `escritorio-hook.json`, SEC-020; reproduz rodando só a pasta). Pedido 2.6.
- `pnpm --filter @escritorio/contracts test` → 547/547; `typecheck` e `lint` → 0. `pnpm --filter @escritorio/web typecheck` → 0.
- Medições (i5-13420H, máquina compartilhada com outras frentes):
  - **RNF-02** (append no spool → push `onEvents`, runtime montado): p95 111 ms, p99 121 ms (500 eventos); exe real p95 77 ms.
    Nos 10 runs da .3: p95 88–202 ms; com CPU disputada, p95 até 927 ms e p99 até 995 ms — dentro de 1 s / 2 s.
  - **RNF-03**: runtime morto à força no meio e reaberto, 5 sessões, com e sem `-r2`: 600 gravados = 600 no banco, 0 dup;
    no ingestor, `terminate()` do worker e SIGKILL do processo: 0 perda, 0 dup.
  - **RNF-11** (parte do main): 97 execuções do hook com o app fechado, todas código 0, p95 37 ms; na reabertura os 98
    eventos entraram em ~200 ms.
  - Nota: o briefing chama a latência ao vivo de "RNF-01"; no PLANO ela é o **RNF-02**. O RNF-01 (overhead do hook) é do
    bench de `packages/hooks`.
- Critérios de aceite: E2E sem Electron visível (exe real → spool → worker → banco → IPC real devolve sessão e linha do
  tempo, push chega, sender de outra origem/outro `webContents` rejeitado) ✔; RNF-02/03 medidos com kill ✔; todos os
  canais com handler e teste, conjunto checado por teste ✔; canário da chave ausente de logs, IPC, erros, pushes, spool,
  banco e `-wal` (inline e worker) ✔; lint/typecheck/test do desktop e dos contratos ✔ (exceto as 20 falhas alheias).
- Electron 45 real, janela oculta, pastas temporárias (.3): modo de desinstalação sai 0/1 corretamente; o app sobe com os 36
  handlers e ingere um evento real; `quit` em 124 ms.

## Contratos publicados/alterados
- `packages/contracts` v1.2 (`IPC_CONTRACT_VERSION = '1.2'`, compatível): métodos `getSession`, `getMetricsV1`,
  `getControlState`, `inspectProjectFolder`, `getHostedSessionInfo`, `interruptSession`, `openExternal`; assinaturas
  `onControlNotice`, `onControlState`; campos opcionais L-01/02/03/04/05/12/14/17; `QUEUE_FULL`, `SESSION_LIMIT_REACHED`;
  `MessageStatus` + `sent`/`cancelled`; `USER_ACTION_REDACT_VERSION`; `MetricsV1Schema` (camelCase). `getMetrics` (v0)
  obsoleto, derivado do v1.
- `docs/contratos/ipc.md` 1.2, `eventos.md` 1.2, `controle-pipe.md` 0.3, com changelog.

## Pendências, riscos e dependências de outras áreas
Consolidado em `docs/techlead/pedidos/O2-BE-03c.md`. Principais:
- **Infra (bloqueante para o app empacotado):** `alwaysBundle` no preload; entrada `ingest-worker`; `drizzle-orm` no
  bundle; migrations e exes dos hooks no pacote; `setAppUserModelId`; smoke com userData isolado (não rodado por isso).
- **Controle (pedido ao techlead, não mexi):** tipos do contrato, `queue_full`, parada em lote (`stopSession` externa com
  > 29 agentes fica `stopping`), `truncated` → estado mais restritivo, `NO_READ_UP` na `ctl.key`, integridade do
  utilityProcess, 20 testes quebrados pelo exe novo.
- **Segurança:** watchdog de lote em 8 s em vez de 2 s (SR-047); ACL de `spool`/`secrets` (SR-012); allowlist do SR-081;
  L-07; SR-103 para sessões externas.
- **Riscos:** eventos de `submit` ainda no buffer se perdem se o processo inteiro cair (reinício só do worker reenvia);
  divergência redact Rust 1.0.2 × TS 1.0.3 (o ingestor remascara); desvios aceitos da .1 (`openExternal` com confirmação
  e `cancelled`, `deleteProject` → `CONFLICT` com sessão ativa, v0 de projeto com `agents: []`).
- Sem commit (o techlead faz). Nada em `~/.claude`; todos os testes em pastas temporárias.
