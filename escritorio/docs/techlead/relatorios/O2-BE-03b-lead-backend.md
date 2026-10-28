# Relatório O2-BE-03b — Servidor de controle do Electron (named pipe)

STATUS: APROVADO_COM_RESSALVAS
Tarefa: O2-BE-03b | Lead: lead-backend #4 | Data: 2026-10-28 (retomada após reinício do Claude Code)

Ressalvas: dependências de outras áreas que impedem o controle de funcionar **no app empacotado** (entrada no tsdown, `allowed_server_images` no instalador) e pedidos de contrato. O código da tarefa está completo e verificado com o exe real.

## Retomada
O código das três frentes já estava commitado como "wip" (`4ff6953`, `764d5e0`). Estado encontrado:
- `tsc --noEmit` limpo; `eslint src/main/control src/main/index.ts` limpo;
- `vitest run src/main/control`: 351/352. A única falha era o benchmark de latência rodando em paralelo com outros arquivos (acréscimo p95 21,5 ms, piso p95 172 ms). Sozinho, ele passava com 2,09 ms;
- faltavam os relatórios .1 e .3 e o pedido `docs/techlead/pedidos/O2-BE-03b.md`. O relatório .2 existia, com três ressalvas.

Nada foi refeito. Re-delegação (uma por sub, permitida pelo PROTOCOLO §3) só para fechar as lacunas.

## Delegações
| Sub | Frente | Modelo | Resultado |
|---|---|---|---|
| backend-api | .1 protocolo, servidor de pipe, ACL, helpers do exe (sessão original) | opus | código entregue antes do reinício |
| backend-dados-cache | .2 domínio, persistência JSON, `ctl.key` | opus | CONCLUIDO_COM_RESSALVAS (relatório .2) |
| backend-async-integracoes | .3 serviço, utilityProcess, MessagePort, API do main, integração (sessão original) | opus | código entregue antes do reinício |
| backend-api | .1r: auditoria contra o briefing e relatório | sonnet | CONCLUIDO. Nenhum código de produção mudou. Dois testes de prova novos: contagem de ≥ 10 000 casos na propriedade e `log-capture.test.ts`, que prova que o detector de segredo funciona |
| backend-async-integracoes | .3r: benchmark opt-in, `sessionEnded`, pedido e relatório | sonnet | CONCLUIDO_COM_RESSALVAS (as ressalvas são pedidos a outras áreas) |

Briefings: `docs/techlead/tarefas/O2-BE-03b.{1,2,3}-*.md`, `O2-BE-03b._comum.md`, `O2-BE-03b.1r-backend-api.md`, `O2-BE-03b.3r-backend-async-integracoes.md`.
Relatórios dos subs: `docs/techlead/relatorios/O2-BE-03b.{1,2,3}-*.md`.

## Entregáveis do briefing → onde estão
| Entregável | Arquivo |
|---|---|
| Pipe num `utilityProcess` dedicado | `host/utility-entry.ts`, `host/control-host.ts`, `api/electron-transport.ts` |
| ACL só do SID do usuário | `server/pipe-acl.ts`. Resultado real: `O:<sid>D:P(A;;0x1f019f;;;<sid>)`, uma ACE |
| `FILE_FLAG_FIRST_PIPE_INSTANCE` / sequestro | `server/pipe-server.ts` (`EADDRINUSE` → `PipeInUseError`, sem tentar outro nome) |
| HMAC mútuo, `ctl.key` com DPAPI/safeStorage, nunca em log | `protocol/frames.ts`, `key/ctl-key.ts`, `api/safe-storage-sealer.ts` |
| Validação zod estrita | `protocol/request-schema.ts`, `protocol/response-schema.ts`, `host/port-protocol.ts`, `domain/persisted-state.ts` |
| Caixa de mensagens por `session_id`+`agent_id`, "na fila"/"entregue", persistência JSON | `domain/control-state.ts`, `store/state-file.ts` (`%LOCALAPPDATA%\Escritorio\control\state.json`) |
| Pausa: segura até `max_wait` − margem, liberação automática, retomada | `service/control-service.ts` |
| Parada `deny` persistida (REC-11) | `domain/control-state.ts` + `service` (resolve depois do disco) |
| Nunca allow/`updatedInput`/`updatedPermissions` | `encodeResponseBody` é a única saída. Provado pela propriedade de 10 000 casos e pelo cenário 7 com o exe |
| API interna por `MessagePort` (`enqueueMessage`/`pause`/`resume`/`stop`, estado, eventos `user_action`) | `api/control-api.ts`, `control/index.ts` (`registerControl`/`getControlApi`) |
| Registro no main | `src/main/index.ts`: um import e uma chamada no `whenReady` |
| Integração com o exe real | `integration/control.integration.test.ts`: cenários 1 a 8, mais 2b e 2c. Benchmark em `integration/latency.test.ts` |

## Revisão
- Checklist universal (PROTOCOLO §7): 9/9.
  - Escopo: `git status` mostra só `apps/desktop/src/main/control/**` e os docs da tarefa. As outras alterações do working tree são de outras frentes.
- Checklist da área, adaptado (não há HTTP, OpenAPI nem banco nesta tarefa): itens aplicáveis ok.
  - Validação em todas as fronteiras: pipe, MessagePort e arquivo.
  - Estado persistido com escrita atômica.
  - Timeouts: HELLO e REQUEST com 2 s, PowerShell da ACL com 30 s, icacls com 15 s.
  - Logs só pela allowlist de `ControlLogRecord`.
  - Shutdown: `close()` em ≤ 1 s e `before-quit` com espera de ≤ 1 s.
  - Não se aplicam: OpenAPI, cliente tipado, `EXPLAIN`, Redis.
- Revisei o diff da .3r (`targetEnded` do principal → `sessionEnded` + `releaseSession`): ok. O teste novo falha sem a mudança, conforme mutação relatada pelo sub.

## Correções feitas pelo lead
- `apps/desktop/src/main/control/shared/ports.ts`: o comentário da allowlist de status citava `handshake-timeout`, mas o servidor emite `hello-timeout` e `request-timeout`. O comentário foi alinhado ao código.

## Evidências finais (rodadas pelo lead)
- `tsc --noEmit` e `tsc --noEmit -p scripts` (apps/desktop) → exit 0.
- `eslint src/main/control src/main/index.ts --max-warnings 0` → exit 0.
- `vitest run src/main/control --maxWorkers=4` → 22 arquivos passaram, 1 pulado (benchmark); 361 testes passaram, 1 pulado.
- `vitest run --maxWorkers=4` (pacote inteiro) → 40 arquivos passaram, 1 pulado; 804 testes passaram.
- `eslint .` (pacote inteiro) → 2 erros, só em `src/session-host/worker/interactions.ts:302-303` (`no-unnecessary-condition`). O arquivo é da frente O2-BE-03a e não é meu.
- Benchmark: `ESCRITORIO_CTL_BENCH=1 pnpm --filter @escritorio/desktop exec vitest run src/main/control/integration/latency.test.ts --maxWorkers=1`. Rodada do lead, sozinha, exe real, i5-13420H:

| Série (ms) | p50 | p95 | p99 |
|---|---:|---:|---:|
| Total (com servidor, none) | 20,53 | 26,62 | 33,12 |
| Piso (pipe inexistente) | 19,10 | 25,07 | 30,16 |
| Servidor (aceite → resposta) | 1,25 | 1,72 | 2,17 |
| **Acréscimo p95** | **1,55** | | |

Critério de ≤ 10 ms atendido. Rodadas anteriores: 2,09 ms e 2,38 ms (a do sub).

## Contratos publicados/alterados
- Nenhum contrato alterado. Pedidos em `docs/techlead/pedidos/O2-BE-03b.md`:
  - §1 lead-infra: entrada `control-server` no `tsdown.config.ts`, com o trecho exato;
  - §2 contratos: `ControlNotice`, `redact_version`/`project_dir` do `UserActionEvent`, erro `queue_full`;
  - §3 instalador: `allowed_server_images`;
  - §4 O2-BE-03c: quem chama `targetEnded`.

## Pendências, riscos e dependências de outras áreas
- **Bloqueia o app empacotado.** Sem a entrada no tsdown (lead-infra), o `registerControl` fica `down` (`control_entry_missing`), com aviso e sem quebrar o app. Sem `allowed_server_images` com o exe do app (instalador), o hook fica mudo.
- **Electron não foi aberto** (§4.1: o usuário está jogando). O `electron-transport` e o `safe-storage-sealer` estão testados com fakes. Fica pendente um smoke real do `utilityProcess` e do `safeStorage`, junto com a entrada do tsdown.
- **Benchmark opt-in.** Ele não roda mais na suíte padrão, porque os números são falsos sob carga paralela. O CI ou o techlead roda o comando acima numa janela calma. O teste de latência da .1 (tempo interno do servidor) continua na suíte e é estável.
- **Entrega "pelo menos uma vez".** Se o processo morrer entre a resposta e o disco, a mensagem é reentregue, com o mesmo `messageId` no bloco. A confirmação `unconfirmed` fica para a O2-BE-03c.
- **Fila sem teto no domínio.** O único limite é o rate limit do main (10/min por agente). Pedido de `queue_full`, §2.3.
- **`targetEnded` sem chamador até a O2-BE-03c.** Paradas e filas de alvos encerrados ficam no `state.json` até o ingestor existir.
- **Lint do pacote.** Os 2 erros são da frente O2-BE-03a (`session-host/worker`).
