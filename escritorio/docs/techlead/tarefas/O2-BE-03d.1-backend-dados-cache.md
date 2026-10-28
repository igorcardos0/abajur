# Tarefa O2-BE-03d.1 — Controle: teto da fila, parada da sessão em lote e `truncated` restritivo
Para: backend-dados-cache | De: lead-backend #7 | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: opus

## Contexto
Leia primeiro `docs/techlead/tarefas/O2-BE-03d._comum.md`. O núcleo do controle é
`apps/desktop/src/main/control/domain/control-state.ts` (puro: caixa de mensagens, pausa e parada por alvo exato
`{sessionId, agentId}`, `decide(request)`), persistido por `control/store/state-file.ts` (`persisted-state.ts`),
servido por `control/service/control-service.ts` no `utilityProcess` (`host/control-host.ts`) e exposto ao main por
`control/api/control-api.ts` (zod, rate limit SR-039, `MessagePort` via `host/port-protocol.ts`). O IPC chama a API em
`apps/desktop/src/main/ipc/handlers-control.ts`.

## Objetivo
Fechar três lacunas do domínio do controle (pedido O2-BE-03c §2.2–2.4), cada uma com teste que a reproduz.

## Entregáveis
1. **`queue_full` (pedido O2-BE-03b §2.3).** Teto de mensagens **na fila** (status `queued`, ainda não entregues):
   100 por alvo e 1 000 no total. Acima disso `enqueueMessage` é recusado sem enfileirar, com erro novo
   `queue_full` na `ControlApiErrorCode` mapeado ao problema `QUEUE_FULL` do contrato (`problem('QUEUE_FULL')` de
   `@escritorio/contracts`, 429). O teto vale também ao carregar um `state.json` editado à mão (não descarta: só recusa
   novas). Constantes em `control/shared/ports.ts` (`MAX_QUEUED_PER_TARGET`, `MAX_QUEUED_TOTAL`). O `user_action` da
   recusa sai como as outras recusas (sem texto).
2. **Parada da sessão em lote (L-20).** Hoje `stopSession` externa (`ipc/handlers-control.ts`) chama `control.stop`
   uma vez por agente; com `CONTROL_RATE` (30/min) uma sessão com > 29 agentes fica parcial e devolve `stopping`.
   Faça uma operação única: `ControlApi.stopSession({ sessionId, confirmation? })` → comando `stopSession` no
   `port-protocol.ts` → serviço → domínio `stopSession(sessionId)`, que grava uma **parada de sessão** persistida
   (REC-11: resolve só depois do disco). A parada de sessão nega (`deny`) **toda** chamada da sessão, de qualquer
   `agent_id`, inclusive agentes que aparecerem depois; cancela as mensagens na fila da sessão (`cancelled`). Conta
   **uma** vez no `CONTROL_RATE`. `sessionEnded` limpa a parada de sessão como já limpa as dos alvos. O
   `handlers-control.ts` passa a chamar `stopSession` uma vez, empurra `onControlState` `stopped` para o principal e
   para cada agente conhecido (`queries.listAgents`), e só devolve `stopping` se a própria chamada falhar de forma
   parcial (não deve mais acontecer por rate limit). Versione o `persisted-state.ts` de forma compatível: um arquivo
   da versão atual carrega sem perda.
3. **`truncated: true` → estado mais restritivo da sessão (contrato v0.3 §5, SEC-007).** Uma requisição com
   `truncated: true` não identifica com segurança o agente nem a chamada. Para ela o domínio aplica, nesta ordem:
   parada da sessão **ou** parada de qualquer alvo da sessão → `deny`; senão, pausa ativa de qualquer alvo da sessão
   → segurar como pausa (liberada como as outras, até `max_wait − margem`); senão `none`. **Nunca** entrega mensagem
   a uma requisição truncada (nem consome da fila). Registre no log só o status (ex.: `truncated-deny`,
   `truncated-held`, `truncated-none`), sem campos da requisição além dos já permitidos.

## Critérios de aceite (verificáveis)
- [ ] Testes de domínio (unit + a propriedade em `control-state.property.test.ts` estendida): 101ª mensagem do alvo e
  1 001ª do total recusadas com `queue_full`; parada de sessão nega agente novo e cancela a fila; `truncated` segue a
  tabela acima em todas as combinações; a propriedade "nunca allow/updatedInput" continua com ≥ 10 000 casos.
- [ ] Teste da API (`control-api.test.ts`): `stopSession` consome 1 token; 40 agentes param com uma chamada.
- [ ] Teste do IPC numa **arquivo novo** `apps/desktop/src/main/ipc/handlers-control-stop.test.ts`: `stopSession`
  externa numa sessão com 40 agentes devolve `stopped` (não `stopping`), chama `control.stopSession` 1 vez e empurra
  41 `onControlState`. Ajuste os testes antigos de `stopSession` em `ipc/handlers.test.ts` que mudarem de
  comportamento (só esses).
- [ ] Integração com o exe real (`control/integration/control.integration.test.ts`, use `runHookCtl` do helper):
  (a) payload > 1 MiB com `tool_input` enorme antes de um `agent_id` forjado de subagente, com o principal parado →
  stdout = `deny` (prova o SEC-007 de ponta a ponta); (b) parada de sessão → chamada de um `agent_id` nunca visto
  recebe `deny`.
- [ ] Persistência: `state.json` da versão anterior carrega; parada de sessão sobrevive a reinício do serviço.
- [ ] `tsc`, `eslint`, `prettier --check` e `vitest run src/main/control src/main/ipc --maxWorkers=4` verdes.

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/control/{domain,service,store,shared,integration,testing}/**`,
  `control/api/control-api.ts`, `control/api/control-api.test.ts`, `control/api/rate-limit.ts`,
  `control/api/test-transports.ts`, `control/host/port-protocol.ts` (+ teste), `control/host/control-host.ts` (+ teste),
  `control/index.ts`, `apps/desktop/src/main/ipc/handlers-control.ts`, `ipc/handlers-control-stop.test.ts` (novo),
  `ipc/handlers.test.ts` (só testes de `stopSession`/`sendMessage` afetados), `ipc/test-support.ts` (fake da API de
  controle), `ipc/types.ts` (só se o tipo da dependência `control` exigir).
- Não pode alterar: `control/key/**`, `control/server/**`, `control/host/utility-entry.ts`,
  `control/api/electron-transport.ts`, `control/api/safe-storage-sealer.ts`, `ipc/handlers-settings.ts`,
  `ipc/folders.ts`, `ingest/**`, `secrets/**` (são das outras frentes) e tudo o que o anexo comum proíbe.

## Entradas
- `docs/contratos/controle-pipe.md` v0.3 §5 (`truncated`), §6 (prazos), §8.4 (pausar **todas** as conexões do alvo).
- `docs/contratos/ipc.md` (L-20 `stopSession` externa; `QUEUE_FULL`).
- `packages/contracts/src/ipc.ts` (`QUEUE_FULL`, `MessageFailureReasonSchema`, `ControlStatePayloadSchema`) — só leitura.
- `docs/techlead/relatorios/O2-BE-03b-lead-backend.md` (desenho do controle).

## Restrições
- O domínio continua puro (sem I/O, relógio e ids injetados). Sem estado em memória fora do `ControlState` que se perca
  no reinício. `respond` exatamente uma vez por chamada. Nenhuma resposta nova além de `none`/`message`/`deny`.
- Latência: o caminho de `decide` continua O(alvos da sessão) no pior caso; sem varrer o estado inteiro por chamada.

## Fora de escopo
- ACL/rótulo da `ctl.key`, integridade do `utilityProcess`, ACL das pastas, watchdog do ingestor, `openExternal`.
