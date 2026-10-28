# Relatório O2-BE-03b.3 — Serviço de controle, utilityProcess, API do main e integração com o exe real

STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O2-BE-03b.3 (+ fechamento O2-BE-03b.3r) | Agente: backend-async-integracoes | Lead: lead-backend #4 | Data: 2026-10-28

Ressalvas: (1) o `tsdown.config.ts` ainda não tem a entrada `control-server` (pedido ao lead-infra, `docs/techlead/pedidos/O2-BE-03b.md` §1), então no app empacotado `registerControl` fica `down` com `control_entry_missing`; (2) `allowed_server_images` do instalador precisa da imagem do app (pedido §3), senão o hook fica em silêncio; (3) ninguém chama `targetEnded` até a O2-BE-03c (pedido §4); (4) `ControlNotice` e dois campos do `UserActionEvent` seguem locais (pedido §2).

## O que existe (tudo em `apps/desktop/src/main/control/`)

| Arquivo | Função |
|---|---|
| `service/control-service.ts` | `createControlService`: compõe o servidor de pipe (.1) + `ControlState` (.2) + store JSON. Carrega o `state.json` **antes** de abrir o pipe; `onCall` → `decide` → `respond` sem `await` (SR-032); chamadas retidas por alvo com timer de limite (`receivedAt + clientMaxWait − margem`) e timer de pausa por alvo; `MAX_HELD_PER_SESSION`; `requeue` quando `respond` devolve `false`; persistência coalescida (`enqueue`/`stop`/`targetEnded` esperam o disco; entrega salva em segundo plano); `close()` libera tudo com `none`. **Novo nesta rodada:** `targetEnded` com `agentId === null` encerra a sessão inteira (`sessionEnded`). |
| `service/jsonl-log.ts` | Log JSONL `logs\control.jsonl` só com `ControlLogRecord`, teto 5 MiB com uma rotação, escrita assíncrona; falha de log nunca afeta a resposta. `teeLogSinks`. |
| `service/test-fakes.ts` | Servidor de pipe e store falsos para testes (não importado em produção). |
| `host/port-protocol.ts` | Schemas zod estritos main ↔ utility (`init`, comandos, respostas, eventos, status), validados nos dois lados; `EXIT_*` e `NO_RESTART_EXIT_CODES`. |
| `host/control-host.ts` | Runner independente de transporte (`HostChannel`): recebe `init`, sobe o serviço, atende comandos, repassa eventos e snapshot (coalescido), `shutdown`, `uncaughtException`/`unhandledRejection` → saída ≠ 0. Mensagem inválida: descartada com código de log, nunca lança. |
| `host/utility-entry.ts` | Entrada do `utilityProcess` (`process.parentPort`, 1 porta). Sem import de `electron` em runtime. |
| `api/control-api.ts` | `ControlApi` do main: validação zod, limites de taxa SR-039, `user_action` validado por `UserActionEventSchema`, `message_status`, avisos, `getState()`, `control_unavailable` sem fila. |
| `api/transport.ts`, `api/test-transports.ts` | `ControlTransport` abstrato + transportes falsos. |
| `api/electron-transport.ts` | `utilityProcess.fork` com env mínimo (allowlist), `MessageChannelMain`, reinício com backoff, `before-quit` com `shutdown` ≤ 1 s. Electron injetado (testável sem abrir o app). |
| `api/rate-limit.ts`, `api/restart-policy.ts` | Janela deslizante (10 msg/min por agente; 30 comandos/min) e política de reinício (5 em 60 s, backoff 250 ms…8 s com jitter). |
| `api/safe-storage-sealer.ts` | `KeySealer` sobre `safeStorage.*Async` do Electron 45; erros só com código. |
| `index.ts` | `registerControl()` / `getControlApi()`: `%LOCALAPPDATA%\Escritorio` (validado como caminho absoluto local), cria `dataDir`, `control`, `logs` antes de tudo, SID, nome do pipe, chave, transporte, avisos. |
| `integration/*` | `control.integration.test.ts` (cenários 1–8 com o exe real), `latency.test.ts` (cenário 9), `host-child.ts`, `impostor-child.ts`, `node-transport.ts` (harness de processo filho com IPC, `windowsHide`). |
| `apps/desktop/src/main/index.ts` | Um import e uma chamada `registerControl()` no `.then` do `whenReady` (já estava certo; não toquei). |

## Alterado nesta rodada (3r)

1. `service/control-service.ts`: `targetEnded(target)` com `target.agentId === null` chama `state.sessionEnded(target.sessionId)` e `releaseSession(sessionId)` (cancela os timers de pausa de todos os alvos da sessão e libera com `none`, redecidindo, as chamadas retidas deles). Com `agentId` preenchido segue no alvo exato (`state.targetEnded`). Assinatura e retorno inalterados (`{ failedMessageIds }`); `domain/` não foi editado (`sessionEnded` serviu como está).
2. `service/control-service.test.ts`: 2 testes novos.
   - "targetEnded of a subagent acts on the exact target only".
   - "targetEnded of the main agent ends the whole session": parada de A, fila de B (2 mensagens), pausa + chamada retida + mensagem de C, e outra sessão com parada, pausa, chamada retida e mensagem. Após `targetEnded({sessionId, agentId:null})`: nenhum `deny` na sessão, a retida de C sai com `none`, `failedMessageIds` = as 3 mensagens da sessão em ordem de criação, sem `pause_auto_released` da sessão encerrada, a outra sessão intocada (retida segue retida, parada continua negando, recebe a mensagem ao fim da pausa, `state.json` só com a parada dela).
   - **Verificação de sensibilidade:** com a condição do ramo trocada para nunca entrar nele (equivale ao código antigo), o teste novo falha (`expected [] to deeply equal [ …(3) ]`) e os outros 21 passam; condição restaurada, 22 de 22 passam.
3. `integration/latency.test.ts`: o benchmark só roda com `ESCRITORIO_CTL_BENCH=1` (`describe.runIf`; o `beforeAll` não faz nada sem a variável). Na suíte padrão aparece como 1 pulado. O comando oficial está no comentário do arquivo.

## Cenários do briefing → teste

| # | Cenário | Teste (`integration/control.integration.test.ts` salvo indicação) |
|---|---|---|
| 1 | Mensagem entregue só ao alvo exato | `1. delivers a message only to the exact target (and the pipe ACL applies)` |
| 2 | Pausa com liberação automática (1,5 s ± 300 ms) | `2. pause: two parallel calls held and auto-released…` |
| 2 (var.) | `resume` manual + mensagem da pausa na primeira liberada | `2b. pause: manual resume releases at once…` |
| 2 (var.) | Liberada antes do `max_wait` do cliente (`action-none`, não `deadline`) | `2c. pause: a held call is released before the client max_wait…` |
| 3 | Parada persistida, sobrevive a novo serviço, `targetEnded` limpa | `3. stop: exact deny, persisted across a new service…` |
| 4 | Servidor falso: `PipeInUseError`, exe em silêncio | `4. fake server: the name taken first → PipeInUseError (service and API)…` |
| 5 | HMAC errado: exe em silêncio, nada marcado entregue | `5. wrong HMAC key: the exe stays silent…` |
| 6 | Reinício do app (processo filho, `SIGKILL`) | `6. app restart: server in a child process, SIGKILL, restart…` |
| 7 | Nunca `allow` | `7. never allow: every stdout seen is empty or one of the two exact contract forms` |
| 8 | Nenhum segredo (chave em hex/base64/latin1) | `8. no secret: no form of any key in logs, control.jsonl, state.json, errors, events or child stderr` |
| 9 | Desempenho p95 | `integration/latency.test.ts` (opt-in, abaixo) |

Unitários do serviço (`service/control-service.test.ts`, 22): resposta síncrona, entrega só ao alvo exato, `requeue`, teto de retidas por sessão, liberação ao fim da pausa, `resume`, limite do `max_wait`, pausa renovada, `stop` durante a pausa, `targetEnded` (subagente e sessão), cliente que some, `close()`, carga antes de abrir o pipe, quarentena, `persist_failed`, opções inválidas, ACL. API (11 + 4), transporte Electron (7), host (8), protocolo (5), log (3).

## Verificação (evidência, 2026-10-28)

- `pnpm --filter @escritorio/desktop exec vitest run src/main/control --maxWorkers=4` **duas vezes seguidas**: ambas `21 arquivos passaram | 1 pulado (22)`, `353 testes passaram | 1 pulado (354)`. O pulado é o benchmark.
- `tsc --noEmit` (apps/desktop): saída 0, sem erros.
- `eslint src/main/control/service src/main/control/host src/main/control/api src/main/control/integration src/main/control/index.ts src/main/index.ts --max-warnings 0`: saída 0, sem avisos.
- Sem Electron aberto, sem janelas (todo filho com `windowsHide: true`), `--maxWorkers=4`/`=1`, sem `pnpm install`, sem commit.

### Latência (cenário 9; 300 chamadas `none` + 300 de piso, exe real, i5-13420H)

Comando oficial: `ESCRITORIO_CTL_BENCH=1 pnpm --filter @escritorio/desktop exec vitest run src/main/control/integration/latency.test.ts --maxWorkers=1`

Tentativa 1 (máquina ocupada pelo jogo e por outra instância; piso p95 204 ms > 60 ms, **descartada como medida**; mesmo assim o acréscimo deu −4,93 ms):

| Série (ms) | p50 | p95 | p99 |
|---|---:|---:|---:|
| Total (com servidor, none) | 53,53 | 199,08 | 389,53 |
| Piso (pipe inexistente) | 50,04 | 204,00 | 399,56 |
| Servidor (aceite → resposta) | 2,54 | 10,25 | 33,27 |
| Acréscimo p95 (total − piso) | −4,93 | | |

Tentativa 2 (após ~45 s, máquina calma; piso p95 31,7 ms ≤ 60 ms; **medida oficial**):

| Série (ms) | p50 | p95 | p99 |
|---|---:|---:|---:|
| Total (com servidor, none) | 23,27 | 34,09 | 40,49 |
| Piso (pipe inexistente) | 21,17 | 31,71 | 38,86 |
| Servidor (aceite → resposta) | 1,39 | 2,28 | 3,06 |
| **Acréscimo p95 (total − piso)** | **2,38** | | |

Acréscimo p50: 2,10 ms · p99: 1,63 ms. **Critério (≤ 10 ms): atendido** (2,38 ms). O tempo do servidor (aceite → resposta) é 2,28 ms no p95.

## Garantia de entrega: "pelo menos uma vez"

Uma mensagem é marcada `delivered` em memória no instante em que a resposta é escrita no pipe, e salva no disco **em segundo plano** (coalescida, sem esperar; SR-032). Se o processo do servidor morrer entre a resposta e o `fsync`, o `state.json` ainda tem a mensagem como `queued` e ela é entregue **de novo** após o reinício: entrega **pelo menos uma vez**, nunca "no máximo uma". O bloco leva `id <messageId>`, então um duplicado é reconhecível pelo agente e na trilha. A janela é de alguns milissegundos (um save). O caso inverso (resposta que o cliente nunca recebeu, `respond` devolve `false`) é tratado por `requeue` (evento `message_requeued`), sem perda. A confirmação real de entrega pelo spool (`unconfirmed`) é da O2-BE-03c. `enqueueMessage`, `stop` e `targetEnded` só resolvem **depois** do disco (REC-11).

## Desvios do briefing (lidos no código)

- **`pipeServerOptions`** (opcional em `ControlServiceOptions`): repassa `msFrom`, `helloTimeoutMs`, `requestTimeoutMs`, `maxConnections`, `lingerMs` ao servidor da .1. Existe para o benchmark (`msFrom: 'connection'`, mede aceite → resposta) e para os testes; produção usa os padrões.
- **Opções extras do serviço**: `monotonic` (relógio de `PendingCall.receivedAt`, padrão `performance.now`), `onChange` (o host junta as mudanças num único snapshot), `deps` (injeção do servidor/ACL/SID/store nos unitários). `status` ganhou `maxPauseMs`; o serviço expõe `heldCount`.
- **`persist_failed`**: `ControlServiceError('persist_failed')` quando o disco falha em `enqueue`/`stop`/`targetEnded`. A decisão em memória continua valendo (um `stop` ainda nega mesmo sem disco); o host responde `persist_failed` ao main, a API devolve `persist_failed` (problema `INTERNAL_ERROR`, audit `failed`) e a próxima mudança refaz o save. Não há nova tentativa automática em laço.
- **`NO_RESTART_EXIT_CODES`** = `{3 (EXIT_PIPE_IN_USE), 4 (EXIT_INIT_INVALID)}`: o main **não** reinicia nesses casos (reiniciar com o pipe ocupado só repetiria; `init` inválido não melhora). `1` (`EXIT_FATAL`: exceção, falha de partida) reinicia com backoff; `0` com `stopping` é encerramento normal. Passado o limite (5 reinícios em 60 s) → `failed: restart_limit` → `server_down`.
- **`pipe_in_use`** é um estado próprio da API (`ControlServerState`): aviso "possível sequestro", não é sobrescrito por `exited`/`failed` posteriores.
- **`user_action`**: `redact_version = 'control-api-no-text-v1'` e `project_dir = null` (constantes, pedido §2.2). Rejeições de validação e de limite de taxa também geram `user_action` (`rejected`/`failed`), para a trilha.
- **Env do utilityProcess** sem `Path`/`PATH`; só `SystemRoot`, `windir`, `LOCALAPPDATA`, `TEMP`, `TMP`, `USERNAME`, `USERDOMAIN`.
- `registerControl` também cria `dataDir\logs` (o log JSONL é do host), além de `dataDir` e `dataDir\control`.
- `targetEnded` do **principal** agora encerra a sessão toda (rodada 3r; decisão do lead), ao contrário do briefing original ("alvo exato").

## Pendências e riscos

- **Build do utility**: sem a entrada `control-server` no tsdown, o controle não sobe no app empacotado (`control_entry_missing`, `server_down`). Trecho exato no pedido §1. Verificar também empacotamento de `dist/main/*.mjs` e o `failOnWarn` com chunks compartilhados.
- **Instalador**: `allowed_server_images` precisa conter o exe do app; o padrão `[]` deixa o `ctl` mudo (pedido §3). Em desenvolvimento a imagem é `node_modules\electron\dist\electron.exe`.
- **Quem chama `targetEnded`**: só o ingestor (O2-BE-03c) sabe de `SubagentStop`/`SessionEnd`. Até lá, paradas e filas de alvos mortos permanecem no `state.json`. Pedido §4.
- **Fila sem limite** no domínio (relatório .2): proposta `queue_full` (100 por alvo, 1 000 no total) antes da O2-BE-03c (pedido §2.3). O rate limit (10/min por agente) mitiga, não elimina.
- **`ControlNotice` e `UserActionEvent`** com constantes locais até o contrato aceitar (pedido §2).
- **Estado `unconfirmed`** (mensagem marcada `delivered` cuja resposta se perdeu na queda do app): O2-BE-03c.
- **ACL do pipe**: `restrictPipeToUser` pode não ser aplicado (`aclApplied: false`); o canal segue protegido por dono + imagem + SID + HMAC e o main avisa (`acl_not_applied`).
- **Benchmark opt-in**: deixou de proteger contra regressão de latência na suíte padrão. O lead (ou o CI) deve rodá-lo explicitamente, sozinho, com a máquina calma (piso p95 ≤ 60 ms). Rodado em paralelo a outros arquivos de teste, o piso passa de 170 ms e o acréscimo p95 oscila (visto 21,5 ms).
- **Quirks do ambiente**: `eslint` tipado demora (~3 min com a máquina ocupada); o `vitest --reporter=json --outputFile` em caminho `/tmp` do Git Bash grava em outro lugar para o Node; usei a pasta de scratchpad.

## Escopo

Alterados nesta rodada: `service/control-service.ts`, `service/control-service.test.ts`, `integration/latency.test.ts`. Criados: `docs/techlead/pedidos/O2-BE-03b.md` e este relatório. Nada em `domain/`, `shared/`, `protocol/`, `server/`, `testing/`, `store/`, `key/`, `main/index.ts`, `package.json`, `tsdown.config.ts`, `vitest.config.ts`, `packages/**` ou `apps/web/**`. Os arquivos `protocol/response-schema.test.ts` e `testing/log-capture.test.ts` aparecem alterados/novos no `git status`: são da frente .1 (backend-api), em paralelo.
