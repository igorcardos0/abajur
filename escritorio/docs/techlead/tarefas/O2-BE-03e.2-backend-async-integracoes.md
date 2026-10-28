# Tarefa O2-BE-03e.2: P-7, `session_end` quando a sessão hospedada termina
Para: backend-async-integracoes | De: lead-backend | Onda: 2 | Tipo: IMPLEMENTACAO
Leia antes: `docs/techlead/tarefas/O2-BE-03e._comum.md`.

## Contexto
Ao parar uma sessão hospedada (`stopSession` → `host.api.stop` → worker `runStop`), o host passa a `getHostedSessionInfo.state = 'ended'`, mas a sessão no banco continua `status: 'active'`: nenhum `session_end` chega ao ingestor, então o prédio e o histórico a mostram ativa. O SDK não manda uma mensagem de fim de sessão, e o `normalizeSdkMessage` (`packages/contracts/src/normalize.ts`) não tem como gerar `session_end` (só `session_start`, via `system/init`). O banco só muda o status por evento: `statusOf` em `packages/db/src/ingest/ingest-batch.ts` (`session_end` → `ended`). O caminho `event` do host já alimenta o ingestor (`ipc/runtime.ts`, `bridge.subscribe` → `ingest.submit([m.event], 'sdk')`), e `ingest.onIngested` já dispara `onSessionsChanged` (`ipc/register.ts`, `sessionsChanged(batch.sessionIds)`). Ou seja: basta o worker **emitir um `session_end` normalizado e mascarado** pelo mesmo pipeline dos demais eventos.

## Objetivo
Toda sessão hospedada que termina (parada pelo usuário, parada forçada, fim inesperado do iterador do SDK, saída abrupta do processo do host) grava `session_end`, o banco passa a `ended` e o renderer recebe `onSessionsChanged`.

## Entregáveis
1. **Normalizador** em `packages/contracts/src/normalize.ts`: `normalizeSdkSessionEnd(input: { session_id: string; reason: 'stopped' | 'forced' | 'ended' | 'host_exited' }, meta: StreamMeta): NormalizeResult` (mesma validação de `normalizeSdkPermissionRequest`: `validMeta`, `session_id` com `SESSION_ID_PATTERN`; `kind: 'session_end'`, `source: 'sdk'`, `payload: { reason }`, sem `agent_id`: é a thread principal). Exporte pelo índice do pacote como os outros. Teste novo em `packages/contracts/src/normalize-session-end.test.ts` (válido; `session_id` inválido; passa em `NormalizedEventSchema`; veja o `dedupKey` de `session_end`: um segundo `session_end` não pode duplicar linha no banco nem ser engolido por engano; decida e documente se vale uma chave por sessão para o fim ser idempotente. Se mudar `dedupKey` em `events.ts`, lembre que ele é compartilhado: o escopo de `events.ts` é só essa mudança, com teste).
2. **Pipeline** (`apps/desktop/src/session-host/worker/event-pipeline.ts`): `processSessionEnd(info: { session_id: string; reason: ... }): number`, no mesmo molde de `processPermissionRequest` (normaliza → `link` → dedup → `redactNormalizedEvent` → `NormalizedEventSchema.safeParse` → `emit`; nunca lança). Atualize o cabeçalho do arquivo.
3. **Worker** (`session-host/worker/host.ts`): emitir o `session_end` **uma única vez por sessão** (flag), **antes** do `status` terminal (`stopped`/`ended`) e do `exited`, nos pontos: `runStop` com o iterador encerrado (reason `stopped`), `runStop` forçado (`forced`), `endUnexpectedly` (`ended`). Só quando o `sessionId` da sessão já é conhecido (`s.sessionId`); `handleStop` em `idle` (nunca iniciou) não emite. Garanta que o `send` do evento sai pelo canal antes de `finish()`/`deps.exit()` (confira em `entry.ts` se o `post` é síncrono; se o processo puder sair antes de a mensagem ser entregue, resolva e registre).
4. **Fallback no manager do main** (`session-host/manager.ts`, `handleExit`): quando o processo do host sai **sem** ter enviado `session_end` (crash, `kill`, `dispose` que mata o filho) e o `sessionId` da sessão é conhecido, o manager publica um evento `session_end` equivalente (reason `host_exited`), uma vez, antes do `status`/`fatal` terminais. Ele não tem normalizador nem `project_dir`: use o que existir no registro (`SessionRecord`; a pasta da sessão é conhecida no `start`, confira) e `normalizeSdkSessionEnd` + `redactNormalizedEvent` de `@escritorio/core/redact` + `NormalizedEventSchema.safeParse`. Se não der para montar com segurança, **não invente**: registre o limite no relatório. O manager marca no registro quando já viu uma mensagem `event` com `kind: 'session_end'` vinda do worker.
5. **Doc** `docs/contratos/eventos.md`: linha do `session_end` de origem `sdk` (quando é gerado, `payload.reason`) e nota no changelog do documento.
6. **Testes** (obrigatórios):
   - `event-pipeline.test.ts`: `processSessionEnd` emite um evento válido, mascarado, e não lança com entrada ruim.
   - `host.test.ts` (com SDK/host simulados, `test-fakes.ts`): parada normal, parada forçada e fim inesperado emitem exatamente 1 `session_end` antes do `status` terminal e do `exited`; `stop` duas vezes não duplica; `stop` em `idle` não emite.
   - `manager.test.ts`: saída abrupta sem `session_end` publica o fallback uma vez; com `session_end` já visto, não duplica.
   - **Ponta a ponta com o host simulado** (pedido do techlead): suba o manager/bridge com o worker simulado, o ingestor real sobre um banco SQLite temporário (veja `apps/desktop/src/main/ingest/test-support.ts`, `ipc/runtime.test.ts` e `ipc/e2e/` para a composição) e o `register`/`runtime` com um `pusher` observável: inicie uma sessão hospedada simulada → `system/init` → `stopSession` → espere o ingest e verifique (1) `getSession` devolve o status de sessão encerrada vindo do banco (`ended`), (2) `onSessionsChanged` foi enviado com o `sessionId`, (3) um segundo `stopSession` responde `SESSION_NOT_ACTIVE`. Se a composição completa for inviável, chegue o mais perto possível e diga o que ficou de fora. Coloque-o em `apps/desktop/src/main/ipc/e2e/` ou onde estiverem os e2e do runtime.

## Critérios de aceite
- [ ] Depois de parar uma sessão hospedada simulada, o banco tem a sessão `ended`, `onSessionsChanged` disparou, o segundo `stop` dá `SESSION_NOT_ACTIVE`.
- [ ] Um único `session_end` por sessão, antes do `status` terminal.
- [ ] `lint`, `typecheck`, `test` (`--maxWorkers=4`) de `@escritorio/desktop` e `@escritorio/contracts` passam nos arquivos do escopo.

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/session-host/**` (só a emissão do fim de sessão + testes), `packages/contracts/src/normalize.ts`, o export no índice de `packages/contracts/src/`, `packages/contracts/src/normalize-session-end.test.ts` (novo), `packages/contracts/src/events.ts` (somente o `dedupKey`, se necessário), `apps/desktop/src/main/ipc/e2e/**` e `apps/desktop/src/main/ingest/test-support.ts` só para o teste ponta a ponta, `docs/contratos/eventos.md`.
- Não pode alterar: `packages/contracts/src/{ipc.ts,metrics-v1*}`, `apps/desktop/src/main/hooks-config/**`, `apps/desktop/src/main/ipc/{handlers*,mappers*,runtime-electron.ts}` (se o runtime precisar de ajuste, avise o lead em vez de editar), `packages/db/**`, `packages/core/**`, `apps/web/**`, `docs/dados/**`, `docs/contratos/ipc.md`.

## Restrições
- O evento passa pelo mesmo `redact` e pelo `NormalizedEventSchema`; nada de conteúdo no `payload` além de `reason`. Logs só com códigos (SR-102).
- Não mude o protocolo `HostMessage` (`session-host/protocol.ts`): o evento viaja como `type: 'event'`.
- Não mexa no `statusOf` do banco.

## Fora de escopo
- Sessões externas (controladas por hooks): já têm `SessionEnd` do Claude Code.
- A tela do console (já relê o host depois de parar).
