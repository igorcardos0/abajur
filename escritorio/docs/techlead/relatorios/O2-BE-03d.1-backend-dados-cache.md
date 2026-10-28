STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O2-BE-03d.1 | Agente: backend-dados-cache

A ressalva não é desta frente. Um teste que já falhava antes desta tarefa continua falhando: `openExternal` em `ipc/handlers.test.ts`. Ele é da frente de `handlers-settings`/`external-allowlist`. Além disso há duas pendências pequenas fora do meu escopo (ver "Pendências").

## O que foi feito

### 1. `queue_full` (teto da fila)
- Os tetos são `MAX_QUEUED_PER_TARGET = 100` e `MAX_QUEUED_TOTAL = 1_000`, em `control/shared/ports.ts`.
- `ControlState.enqueueMessage` agora tem o erro novo `queue_full`. A ordem das verificações é:
  1. validação do texto;
  2. `target_stopped`;
  3. `queue_full` (por alvo, depois o total);
  4. `block_too_large`.
- A recusa não cria id nem registro e não mexe na `revision`, então nada é salvo em disco.
- Um `state.json` editado à mão acima dos tetos carrega inteiro, sem descartar nada. Só as mensagens novas são recusadas.
- Um `requeue` desfaz uma entrega e pode deixar a fila uma acima do teto. Isso está documentado: não é mensagem nova.
- Para os testes, os tetos podem ser reduzidos por opção (`maxQueuedPerTarget`/`maxQueuedTotal`). Eles nunca podem subir acima das constantes: tentar dá `RangeError`.
- Caminho do erro até o IPC:
  - o host mapeia `queue_full` (`HOST_ERROR_CODES` e `DOMAIN_ERRORS`);
  - a API mapeia `ControlApiErrorCode` `queue_full` para `problem('QUEUE_FULL')` (429);
  - o detalhe é em PT-BR constante;
  - o `user_action` sai como `rejected`, sem texto, só com o hash.

### 2. Parada da sessão em lote (L-20)
- **Domínio:** `ControlState.stopSession(sessionId)`.
  - Grava uma parada de sessão: `#sessionStops`, persistida em `sessionStops`.
  - Limpa as pausas da sessão.
  - Cancela toda a fila da sessão (`cancelled`), na ordem de criação.
  - Com a sessão parada, todo `decide`, `enqueueMessage`, `pause` e `requeue` da sessão trata qualquer `agent_id` como parado, inclusive agentes nunca vistos.
  - `isStopped` passa a incluir a parada de sessão. Há também `isSessionStopped` novo.
  - `sessionEnded` limpa a parada de sessão. `targetEnded` de um alvo não limpa.
  - `stop(alvo)` dentro de uma sessão parada devolve `alreadyStopped: true`.
- **Snapshot:** ganhou `stoppedSessions`. O agente principal de uma sessão parada aparece em `targets` com `stoppedAt`, para que quem lê só `targets` veja a sessão parada.
  - `ControlStateView.stoppedSessions` foi adicionado.
  - O `ControlSnapshotSchema` do port também.
- **Serviço:** `ControlService.stopSession(sessionId)`.
  - Libera com `deny` todas as chamadas seguradas da sessão: qualquer agente e também as truncadas.
  - Remove os timers de pausa da sessão.
  - Resolve só depois do disco (REC-11).
- **Port:** comando `stopSession` `{ sessionId }`, com resultado `{ alreadyStopped, cancelledMessageIds }`.
- **API:** `ControlApi.stopSession({ sessionId, confirmation? })`.
  - Gasta 1 token do `CONTROL_RATE`.
  - Emite `message_status` `failed`/`cancelled` das mensagens canceladas.
  - Emite `user_action` `stop_session` (`applied`, `rejected` ou `failed`) com `confirmation` e sem `agent_id`.
  - Devolve `{ outcome: 'stopped', cancelledMessages }`.
- **IPC (`handlers-control.ts`):**
  - Faz uma única chamada `control.stopSession`. Se ela falhar, devolve o problema.
  - Se der certo, empurra `onControlState` `stopped` para o principal e para cada agente de `queries.listAgents`.
  - Uma falha do `listAgents` não torna a parada parcial (conta `stop_session_agents_unlisted`). `stopping` não é mais devolvido.
  - O contador `stop_session_partial` saiu.
- **Persistência:** `persisted-state.ts` passou para `schema_version: 2`, que acrescenta `sessionStops`.
  - Um arquivo v1 carrega e é migrado para v2 com `sessionStops: []`, sem perda.
  - O store sempre grava v2.
  - Parada de sessão duplicada é recusada (vai para a quarentena).

### 3. `truncated: true` → estado mais restritivo da sessão (contrato v0.3 §5, SEC-007)
- **Domínio:** `#decideTruncated(sessionId)` aplica, nesta ordem:

  | Estado da sessão | Decisão |
  |---|---|
  | Sessão parada **ou** qualquer alvo da sessão parado | `deny` |
  | Senão, pausa ativa de qualquer alvo da sessão | `hold`, até o fim mais tardio das pausas |
  | Senão | `none` |

  - Nunca devolve `message` e não consome nenhuma fila.
  - O custo é O(alvos pausados da sessão), por dois índices novos: `#stopsPerSession` (contagem) e `#pausesPerSession` (chaves). Nada varre o estado inteiro por chamada.
- **Serviço:**
  - A chamada truncada segurada fica sob uma chave própria da sessão (`truncatedKey`). Ela não arma timer de pausa.
  - É reconsiderada a cada mudança na sessão: `resume`, expiração de pausa, `stop`, `targetEnded`, `stopSession` e `sessionEnded`.
    - Se ainda há pausa, continua segurada.
    - Se surgiu uma parada, recebe `deny`.
    - Se não sobrou nada, recebe `none`.
  - Como as outras, é liberada em `max_wait − margem`.
  - O log registra só o status: `truncated-deny`, `truncated-held` ou `truncated-none`, com os campos já permitidos.
  - Defesa em profundidade: se o domínio algum dia devolvesse `message` para uma truncada, o serviço faz `requeue` e responde `none`.

## Arquivos
- alterado: `apps/desktop/src/main/control/shared/ports.ts` — `MAX_QUEUED_PER_TARGET`, `MAX_QUEUED_TOTAL` e os códigos de log novos documentados.
- alterado: `apps/desktop/src/main/control/domain/control-state.ts` — teto da fila, `stopSession`, `#decideTruncated`, índices por sessão, `stoppedSessions` no snapshot e persistência v2.
- alterado: `apps/desktop/src/main/control/domain/persisted-state.ts` — schema v2 (`sessionStops`) com migração da v1.
- alterado: `apps/desktop/src/main/control/service/control-service.ts` — `stopSession`, chamadas truncadas seguradas e reconsideradas, logs `truncated-*` e `releaseSession` por chave.
- alterado: `apps/desktop/src/main/control/host/port-protocol.ts` — comando `stopSession`, resultado, `queue_full` e `stoppedSessions` no snapshot.
- alterado: `apps/desktop/src/main/control/host/control-host.ts` — executa `stopSession` e mapeia `queue_full`.
- alterado: `apps/desktop/src/main/control/api/control-api.ts` — `stopSession`, `queue_full` → `QUEUE_FULL` e `ControlStateView.stoppedSessions`.
- alterado: `apps/desktop/src/main/ipc/handlers-control.ts` — `stopSession` externa com uma única chamada.
- alterado: `apps/desktop/src/main/ipc/test-support.ts` — fake de `stopSession` e `stoppedSessions` no estado do fake.
- testes alterados:
  - `control/domain/control-state.test.ts`: 25 casos novos de fila, sessão, truncated e versões;
  - `control/domain/control-state.property.test.ts`: comandos `stopSession` e truncated, tetos, sequências com muitos enqueues, propriedade de 10 000 casos e teste de cobertura;
  - `control/service/control-service.test.ts`;
  - `control/store/state-file.test.ts`;
  - `control/host/port-protocol.test.ts`;
  - `control/host/control-host.test.ts`;
  - `control/api/control-api.test.ts`;
  - `control/integration/control.integration.test.ts`: cenários 3b e 3c com o exe real;
  - `ipc/handlers.test.ts`: só os dois testes de `stopSession`.
- criado: `apps/desktop/src/main/ipc/handlers-control-stop.test.ts` — 40 agentes, uma chamada, `stopped`, 41 `onControlState`, e uma versão com a API e o servidor reais por trás do fake.
- Formatação: rodei `prettier --write` nos arquivos acima. Os arquivos do controle estavam em 120 colunas, contra as 100 do `@escritorio/config/prettier`, por isso o diff de formatação é grande. CRLF foi trocado por LF em `control-api.ts` e `port-protocol.ts`, como manda o `.gitattributes`.

## Verificação (evidência)
- `npx tsc --noEmit` → 0 erros. `npx tsc --noEmit -p scripts` → 0 erros.
- `npx eslint <19 arquivos> --max-warnings 0` → 0 problemas.
- `npx prettier --check <19 arquivos>` → "All matched files use Prettier code style!".
- `npx vitest run src/main/control src/main/ipc --maxWorkers=4`:
  - 39 arquivos passam, 1 pulado e 1 falha;
  - 705 testes passam, 1 pulado e 1 falha;
  - a falha é `ipc/handlers.test.ts > openExternal` (`VALIDATION_FAILED`). Ela já falhava antes da minha primeira edição, na linha de base desta sessão, e é da frente de `handlers-settings`/`external-allowlist`.
- Integração com o exe real (`control.integration.test.ts`): 12/12 passam.
  - **3b:** payload de 1,2 MB. Em (i) há um `agent_id` de subagente de nível 1 antes do `tool_input` enorme. Em (ii) há o formato do SEC-007: `agent_id` forjado dentro do `tool_input` e depois dele. Com só o principal parado, os dois dão stdout = `deny` (`emitted-deny`). Sem parada, dá `none`, e a mensagem enfileirada para o subagente não sai para a chamada truncada. A chamada exata e pequena do mesmo subagente recebe a mensagem. O log tem 1 `truncated-none` e 2 `truncated-deny`.
  - **3c:** depois da parada de sessão, `agent_id` nunca vistos recebem `deny`, também depois de reiniciar o serviço no mesmo diretório. Outra sessão recebe `none`. O fim da sessão limpa a parada.
- Propriedade de 10 000 casos, no domínio: `decide` só devolve `none`/`deny`/`hold`/`message`, com as chaves exatas, e nunca `message` para uma chamada truncada. A propriedade do protocolo ("nunca allow/updatedInput", `protocol/response-schema.test.ts`, 10 000 casos) não foi tocada e passa.
- Um teste confirma que as sequências aleatórias chegam de fato a `queue_full`, à parada de sessão e a cada saída das truncadas. Na medição: 11 `queue_full` por execução nas sequências gerais, muito mais nas sequências com muitos enqueues.

### Como verifiquei que os testes falhavam antes (mutação, depois revertida a partir de uma cópia)
- **Truncated:** removi `if (request.truncated) return this.#decideTruncated(...)` do `decide`.
  - Domínio e serviço: 16 testes falham.
  - Integração 3b com o exe real falha em `expect(r.stdout).toBe(DENY_STDOUT)`: o exe recebeu `''` para o subagente com o principal parado.
  - Mesmo assim, a chamada truncada sem parada continuou sem receber a mensagem por causa da guarda do serviço. Isso confirma que a defesa em profundidade funciona.
- **Teto da fila:** removi as duas linhas `queue_full`. Falham 7 testes: domínio (101ª e 1 001ª), serviço, host, API (`QUEUE_FULL` 429) e as propriedades com muitos enqueues e de cobertura.
- **Parada em lote no IPC:** pus a versão do HEAD de `handlers-control.ts` no lugar da minha.
  - Os 3 testes de `handlers-control-stop.test.ts` falham.
  - Com a API real, o resultado foi `{ outcome: 'stopping' }`, como no L-20 original.
  - Os 2 testes de `stopSession` ajustados em `handlers.test.ts` também falham.
- **`stopSession` de domínio, serviço, API e cenário 3c:** não existiam. Os testes nem compilam sem a mudança.

## Desvios do briefing
- **`ControlSnapshot`/`ControlStateView` ganharam `stoppedSessions`, e o principal de uma sessão parada aparece em `targets` com `stoppedAt`.**
  - Motivo: o `getControlState` (handlers-data, fora do meu escopo) só lê `targets`. Sem isso, a sessão parada sumiria do estado depois de um reload da UI.
- **`ControlApi.stopSession` devolve também `cancelledMessages` (número).**
  - Motivo: o IPC só usa `outcome`. O número fica útil para auditoria e testes.
- **A parada de sessão não cria registros de parada por agente.**
  - Motivo: é um único registro da sessão. Por isso nega também agentes que surgirem depois, sem varrer nada.
- **A truncada segurada fica numa chave da sessão em vez da chave do alvo.**
  - Motivo: o `agent_id` dela não é confiável. Ela é reconsiderada a cada mudança da sessão, em vez de ser liberada pelo primeiro `resume`, o que a soltaria enquanto outro alvo continua pausado.

## Pendências e riscos
- **Pedido ao lead (fora do escopo):** em `apps/desktop/src/main/ipc/handlers-data.ts`, `getControlState`, marcar como parado todo agente de uma sessão que esteja em `state.stoppedSessions`. Hoje só o principal aparece parado, por meio do alvo sintetizado. Os subagentes aparecem parados apenas pelo push ao vivo do `onControlState`. Mudança sugerida: se `state.stoppedSessions.some((s) => s.sessionId === input.sessionId)`, mapear os alvos daquela sessão com `stoppedAt` igual ao da sessão quando o alvo não tiver um próprio.
- **Pedido ao lead (documentação):**
  - `docs/contratos/ipc.md` (L-20): a `stopSession` externa agora é um único comando, nega agentes novos e não devolve mais `stopping` por rate limit.
  - `docs/contratos/controle-pipe.md` §5: o servidor segura a truncada enquanto houver pausa em qualquer alvo da sessão.
- **Risco de downgrade:** um build anterior do app só aceita `schema_version: 1`. Ele poria em quarentena um `state.json` v2 e perderia as paradas. Só acontece se alguém voltar de versão. Os builds futuros sempre leem a v1.
- **Risco de versão entre main e host:** o snapshot do port agora exige `stoppedSessions`. Main e `utilityProcess` saem no mesmo bundle, então não há risco em produção.
- Nenhum pedido de schema ao lead-dados: o estado do controle continua em `state.json`, não no banco.
