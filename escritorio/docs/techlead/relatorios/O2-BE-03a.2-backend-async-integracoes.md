STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O2-BE-03a.2 | Agente: backend-async-integracoes

Ressalvas (detalhe em "Pendências e riscos"): a auditoria de 100 % das chamadas por hook `PreToolUse` do SR-092 não estava neste briefing e não foi feita; as regras de foco da janela e de idade do cartão (< 700 ms) do SR-077 ficam com o main.

## O que foi feito
- Criei o processo do host completo em `apps/desktop/src/session-host/worker/`. Ele roda dentro do `utilityProcess` e conduz **uma** sessão do Agent SDK 0.3.310 em streaming input:
  - `entry.ts` (attach -> `ready`);
  - núcleo `createSessionHostWorker`, com estados, todos os comandos, `started`/`status`/`fatal`/`exited` e a parada;
  - fila de entrada com `message_status`;
  - adaptador do SDK, com `cancelQueued` não tipado e a capability;
  - broker do `canUseTool`, para permissões e `AskUserQuestion`;
  - pipeline de eventos (normaliza, mascara, valida, deduplica e monta a hierarquia);
  - JSON canônico e SHA-256.
- O núcleo foi validado de três formas:
  - testes unitários com o SDK falso;
  - um teste em processo com o **manager real** e a **API real** (SDK falso, `MessageChannel`, o `attachWorker` real);
  - o **teste de integração real**: login do Claude Code, `haiku`, pergunta respondida e escrita negada. Rodei 3 vezes e passou nas 3.
- Medi a memória com Electron 45 sem janela, rodando o **`entry.ts` real** dentro de um `utilityProcess` de verdade. Isso também serviu de smoke ponta a ponta do entry: attach, ready, start, started, eventos, stop, stopped, exited, saída 0.
- Atualizei no `README.md` da pasta a seção "Para a frente O2-BE-03a.2" e criei a seção "Worker".

## Arquivos
- criado: `apps/desktop/src/session-host/worker/entry.ts`
  - É a única parte que toca `process.parentPort`, com tipo local e sem importar `electron`.
  - `attachWorker` aceita só um `attach` válido com exatamente 1 porta. O primeiro vence. Ordem: instala o listener, faz `port.start()` e responde `ready`.
  - `installCrashGuards`: um `uncaughtException`/`unhandledRejection` vira `fatal` + `exited(1)`.
  - O `exit` real espera 100 ms, para as últimas mensagens saírem.
- criado: `.../worker/host.ts` — núcleo `createSessionHostWorker(deps)`, com tudo injetável: `port`, `query`, `now`, `uuid`, `randomUUID`, `exit`, `sourceEnv`, `resolveBundled`, `executableExists`, `registerSecret` e os prazos.
  - Valida todo comando com `parseCommand`; em caso de falha, responde `ackFail(extractCmdId)` ou registra só um log.
  - Todo envio passa antes por `parseHostMessage`.
- criado: `.../worker/input-queue.ts` — `AsyncIterable<SDKUserMessage>`; o `uuid` da mensagem no SDK é o `messageId`. Status: `queued` -> `delivered` -> `failed` (`cancelled` / `session_ended`).
- criado: `.../worker/sdk-adapter.ts` — `openSdkSession`. Usa `interrupt({cancelQueued:true})` só com `interrupt_cancel_queued_v1`; sem a capability, faz o `interrupt()` simples. Também cobre `parseInterruptReceipt`, `setPermissionMode` e um `close()` idempotente.
- criado: `.../worker/interactions.ts` — `createInteractionBroker` (`canUseTool`, `answerQuestion`, `answerPermission`, `close`), `buildSessionRule` e `DENY_MESSAGES`.
- criado: `.../worker/event-pipeline.ts` — `createEventPipeline`. Dedup FIFO de 10 mil chaves. Mapa `tool_use_id -> agente dono` (5 mil) para o `parent_agent_id`.
- criado: `.../worker/canonical.ts` — `canonicalJson` (chaves ordenadas, sobre `toSafeJson`), `sha256Hex`, `canonicalSha256`.
- criado: `.../worker/test-fakes.ts` (só para testes) — SDK falso parecido com o 0.3.310, porta em memória, `createInProcessRuntime` (o `ForkFn` do manager roda o núcleo real pelo `attachWorker` real) e mensagens de exemplo.
- criado: testes `canonical`, `input-queue`, `sdk-adapter`, `interactions`, `event-pipeline`, `host` e `entry` (`*.test.ts`), além de `host.real.test.ts`.
- alterado: `apps/desktop/src/session-host/README.md` — só a seção "Para a frente O2-BE-03a.2" e a nova seção "Worker".
- Não toquei em nenhum arquivo da frente .1 (`protocol.ts`, `options.ts`, `test-support.ts` e os demais), nem em `src/main/**`, `tsdown.config.ts`, `vitest.config.ts`, `package.json` ou `~/.claude`.

## Decisões
1. **Erros de resposta**: usei os códigos dedicados que já estão no `PROBLEM_CATALOG` em vez de `CONFLICT`/`SESSION_NOT_ACTIVE` genéricos.

   | Código | Quando |
   |---|---|
   | `REQUEST_NOT_FOUND` | não existe pedido com esse `requestId` |
   | `REQUEST_ALREADY_ANSWERED` | segunda resposta a um pedido de uso único |
   | `REQUEST_EXPIRED` | pedido expirado, abortado ou fechado com a sessão (inclui resposta tardia) |
   | `INPUT_HASH_MISMATCH` | `toolUseId` ou `inputSha256` diferentes; o pedido continua pendente, porque uma resposta forjada não deve consumi-lo |
   | `CONFLICT` | tipo errado de resposta, ou `allow_session` sem regra |
   | `VALIDATION_FAILED` | `answers` cita pergunta que não está no cartão |
   | `SESSION_NOT_ACTIVE` | o host não está em `running` |

2. **`inputSha256`** = SHA-256 do JSON canônico do input **original**, depois de `toSafeJson`. O cartão mostra a cópia mascarada (`redactEvent`). O `updatedInput` é sempre o original:
   - na pergunta, original + `answers`, mais `annotations` se vierem;
   - as perguntas exibidas são mascaradas, e o texto exibido é mapeado de volta para a chave original.
3. **Regra de sessão** montada pelo host:

   | Ferramenta | Regra |
   |---|---|
   | Bash / PowerShell | o comando exato; recusada se tiver `*` (seria curinga) ou caractere de controle |
   | WebFetch | `domain:<host>` |
   | demais, ou `suppressAlwaysAllowRule` | nenhuma (`allow_session` -> `CONFLICT`) |

   O cartão mostra a regra mascarada; o host aplica a original, apenas como `[{type:'addRules', rules:[regra], behavior:'allow', destination:'session'}]`.
4. **`message_status`**: o contrato não tem `sent` nem `cancelled` como estado.
   - `delivered` = o SDK puxou a mensagem (o `streamInput` do `sdk.mjs` escreve na hora no stdin do CLI).
   - `failed` com `reason:'cancelled'` cobre a fila local descartada, o recibo `cancelled` do interrupt e o `command_lifecycle` `cancelled`.
   - O prompt inicial não tem status.
5. **Parada**, nesta ordem:
   1. Ack `stopping`.
   2. `deny` em todos os pendentes (`session_closed`).
   3. Fila local marcada como `failed/cancelled`.
   4. `interrupt({cancelQueued:true})`, limitado a 8 s.
   5. Fim da entrada: o SDK fecha o stdin do CLI quando o turno acaba.
   6. Espera o fim do iterador até `stopGraceMs`.
   7. `close()`, depois `status{stopped}`, `exited{0}` e `exit(0)`.

   Se o iterador não termina: `abort()` + `close()` forçados e `status{ended, HOST_UNAVAILABLE}`. O interrupt vem antes do fim da entrada porque os pedidos de controle usam o mesmo stdin.
6. **Fim inesperado**:
   - exceção do SDK -> `fatal{HOST_UNAVAILABLE}` + `status{ended,error}`, saída 1;
   - iterador que termina limpo -> `status{ended,error}`, saída 0.

   O `Problem` tem texto fixo, nunca a mensagem do erro, que pode trazer stderr ou caminhos.
7. **Chave da API**: `registerKnownSecret` antes de tudo e `Reflect.deleteProperty(cmd,'apiKey')` logo depois de montar as opções; também apago a chave da cópia crua recebida pela porta. As peças da sessão são criadas numa função que não recebe nem o comando nem as opções, então nenhum closure fica com a chave. O tratador de falha guarda só `type` e `cmdId`.
8. **Ordem no `start`**: a pasta é checada **antes** do executável. Na raiz `C:\` o erro certo é `FOLDER_NOT_ALLOWED`, e não "executável dentro da pasta".
9. **`canUseTool` antes do `system/init`**: espera o `session_id` por até 10 s, ou até o `signal` abortar; sem ele, `deny`. Hoje o init sempre vem antes, mas o consumo do stream é assíncrono e essa corrida existe.
10. **Status em execução**: `active` / `waiting_user` (há cartão pendente) / `idle` (depois de um `result` sem fila), emitido só quando muda.

## Verificação (evidência)
- `pnpm --filter @escritorio/desktop exec vitest run src/session-host src/main/session-host-bridge.test.ts --maxWorkers=4` -> **17 arquivos: 16 passaram e 1 foi pulado (o real); 417 testes passaram** (os 309 que já existiam + 108 novos) e 1 foi pulado. Duração de 4,3 s.
- `pnpm --filter @escritorio/desktop exec tsc --noEmit` -> limpo.
- `pnpm --filter @escritorio/desktop exec eslint src/session-host src/main/session-host-bridge.ts --max-warnings 0` -> limpo. `prettier --check src/session-host/worker` -> limpo.
- O que os 108 testes novos cobrem:
  - **Opções seguras**: `settingSources:["user"]`, `strictMcpConfig`, `previewFormat:"markdown"`, sem `allowDangerouslySkipPermissions`, env sem `ANTHROPIC_API_KEY`/`AUTH_TOKEN` no login, scrub ligado.
  - **Modos de permissão**: `bypassPermissions` recusado no `start` e no `set_permission_mode`, inclusive com a flag; elevação em relação ao modo **atual** (plan -> default sem flag é recusado, descer é livre).
  - **Pasta e executável**: pasta proibida; executável dentro do `cwd`, `.js` e custom válido.
  - **Ciclo do `start`**: segundo `start`; `query()` que lança; `started` só uma vez; eventos válidos (UUIDv7, `usage`).
  - **Comandos**: `send` com o `uuid` do SDK igual ao `messageId`; `interrupt` com e sem a capability; interrupt travado (HOST_UNAVAILABLE).
  - **Interações**: card -> resposta pela porta; `allow_session` sem a flag; `suggestions` hostis (`localSettings`/`userSettings`/`projectSettings`/`setMode bypass`/`addDirectories`) sem vazar; hash e `toolUseId` forjados; resposta duplicada, tardia e desconhecida; 3 pedidos paralelos respondidos fora de ordem; timeout; abort; signal já abortado; `close()` com 3 pendentes; pergunta com texto mascarado mapeada para a chave original; resposta a pergunta que não existe; cartão que não pôde ser enviado.
  - **Parada**: `stopped` só depois do fim do iterador (verificado no instante do envio); SDK travado (ignora o fim da entrada e o `close`) -> `ended`; interrupt que nunca responde; stop idempotente; stop antes do start; **nenhum timer de Node vivo** depois da parada.
  - **Erros do SDK**: erro com canário e caminho -> `fatal` sem detalhe; fim limpo; `crash()`.
  - **Canário da chave** (modo api-key): o SDK falso devolve o canário no texto do assistente, no input da ferramenta, no `stderr`, num pedido de permissão e numa exceção, e o host recebe um comando inválido contendo o canário. Nenhuma mensagem da porta nem nenhum log contém o canário, nem em base64, base64url, JSON ou URL-encoded.
  - **Contrato do SDK**: versão 0.3.310 e regex do ramo `cancel_queued` no `sdk.mjs` instalado; `interrupt()` sem argumento no `sdk.d.ts`.
  - **Pipeline de eventos**: dedup (`usage` por frame, `tool_use`, `system/init` por turno, evicção FIFO); hierarquia (subagente -> `parent_agent_id`; do agente principal fica sem pai; o pai vindo do SDK prevalece); mensagem inválida -> `log` só com o código; frames conhecidos pulados sem aviso.
  - **Entry**: attach inválido, com 0 ou 2 portas, ou porta malformada; ordem `on` -> `start` -> `ready`; crash guards.
  - **Isolamento**: nenhum import de `electron` em `worker/`.
  - **Integração em processo** com o manager e a API reais.
- **Teste real** com `ABAJUR_SDK_REAL=1 pnpm --filter @escritorio/desktop exec vitest run src/session-host/worker/host.real.test.ts --maxWorkers=4`. Rodei 3 vezes; passou nas 3, todas na primeira tentativa, sem usar o `retry: 1`. A 3ª rodada já foi com a versão final, que inclui a checagem de "nenhum claude.exe filho antes".

  | Medida | Resultado |
  |---|---|
  | Duração do teste | 8,5 a 9,2 s (9,7 s com o vitest) |
  | Custo por rodada | 0,00088 USD (`total_cost_usd` do `result`; login por assinatura, então conta para o limite do plano, não é cobrado) |
  | Modelo e CLI | `claude-haiku-5-5`, CLI 2.1.310 (embutido) |
  | `apiKeySource` | `none` |
  | `started.sessionId` | presente |
  | Eventos | 10, todos válidos em `NormalizedEventSchema`, `source:"sdk"`, UUIDv7 |
  | Eventos de `usage` | 3, com `output_tokens` > 0 |
  | `question` / `permission_request` | 1 / 1 (Write) |
  | Arquivo `color.txt` | **não criado**; a sandbox ficou vazia |
  | Status final | `stopped` (nunca `ended`), saída 0 sem `kill()` |
  | claude.exe filho (antes / durante / depois) | 0 / 1 / 0 |
  | Sandbox | removida |
  | Canário e chave do ambiente | ausentes |
  | `host_message_invalid` no manager | 0 |

  Conferi depois: nenhum `claude.exe` do SDK vivo e nenhuma `abajur-real-*` em `%TEMP%`.
- **Custo total das chamadas reais**: 3 × 0,00088 + 0,00057 (probe) ≈ **0,0032 USD**.

## Memória medida (justifica "um processo por sessão")
Medi com Electron 45.0.0 / Node 24.22.0:
- `electron.exe` iniciado por `spawn` com `windowsHide`, sem nenhum `BrowserWindow`, com `disableHardwareAcceleration()` e `userData` no scratchpad;
- `utilityProcess.fork` do **`worker/entry.ts` real** (o Node 24 remove os tipos, sem bundle), com o env da allowlist;
- `app.getAppMetrics()` para o utility e `Win32_Process` para o `claude.exe` filho;
- uma rodada só, com prompt "ok" (0,00057 USD).

| Processo | Working set | Privada |
|---|---:|---:|
| host ocioso (depois do `ready`, SDK já carregado) | 99,3 MB | 59,9 MB |
| host com sessão ativa (depois de 1 turno) | 107,8 MB | 67,6 MB |
| `claude.exe` da sessão (filho do host) | 214,6 MB | 481,8 MB (commit) |
| main (Browser), para referência | 76–78 MB | 27–28 MB |

Leitura dos números:
- Cada sessão custa ~320 MB de working set. O `claude.exe` responde por ~2/3 desse total e existe de qualquer forma, seja qual for o desenho.
- O processo do host acrescenta ~100 MB por sessão. No limite de 5 sessões, isso dá ~0,5 GB de host e ~1,6 GB no total.
- Um gerenciador único economizaria parte desses ~100 MB por sessão extra, mas perderia o isolamento de falha, a chave com escopo de uma sessão e o "parar = encerrar o processo".
- Recomendo manter um processo por sessão.
- Os números vêm de uma medição só. O bundle de produção deve ficar igual ou um pouco abaixo (sem o custo de remover tipos).
- O probe saiu com código 0 e não deixou filho do Electron vivo. Os scripts estão no scratchpad: `C:\Users\igord\AppData\Local\Temp\claude\C--Users-igord-Desktop-AGENTES\5113c7d8-1c77-4ca6-85c3-79f482003985\scratchpad\memprobe\probe-main.mjs` e `launch.mjs`.

## Desvios do briefing
- **Probe de memória sem bundle**: rodei o `entry.ts` direto no utility em vez de um script mínimo. Não mexi no `tsdown.config.ts` nem no `dist/`.
- **Achado**: o outro lead já colocou no `tsdown.config.ts` a entrada `session-host` -> `src/session-host/worker/entry.ts`, com `@anthropic-ai/claude-agent-sdk` externo. Isso bate com o que entreguei e não exige nenhuma mudança.
- **Mais de uma rodada do teste real**: o briefing dizia "rodar uma vez". Rodei 3, porque a 1ª não mostrou as métricas (o vitest silencia o `console` de teste que passa) e porque mudei uma linha do teste depois disso. Custo total de centavos, sem loop.
- **Status de mensagem**: os estados `sent`/`cancelled` do briefing foram mapeados para `delivered` e `failed+cancelled` (decisão 4), porque o `MessageStatusSchema` do contrato não tem esses estados.

## Pendências e riscos
- **SR-092 (fora deste briefing)**: o "hook `PreToolUse` do SDK que audita 100 % das chamadas e aplica pausa/parada" não foi implementado. Sugiro uma tarefa própria; o `options.hooks` passaria pelo adaptador e pelo `buildQueryOptions`.
- **SR-077, parte do main**: a janela em foco e o cartão visível há ≥ 700 ms são checagens do main ou dos handlers IPC (O2-BE-03c). O host cobre `requestId`, `toolUseId`, hash, uso único e expiração.
- **Opção `cancelQueued` não tipada**: o teste de contrato quebra se o `sdk.mjs` mudar. Ao atualizar o SDK, revisar `worker/sdk-adapter.ts` e `SDK_CONTRACT_VERSION`.
- **Flakiness do teste real**: o modelo pode pular a ferramenta. Tem `retry: 1` (no máximo uma repetição) e timeouts de 120 s por etapa, mas não precisou do retry em nenhuma das 3 rodadas.
- **Observação de ambiente** (não é meu): durante a sessão houve uma instalação de outro lead (`apps/desktop/package.json` ganhou `@escritorio/db`, `@escritorio/hooks` e `better-sqlite3`), e o pnpm avisou uma vez "node_modules are out of sync with your lockfile". Parei, conferi que o aviso tinha sumido na execução seguinte (era o estado transitório da instalação) e segui.
- **Observação de processo** (não é meu): havia um `electron.exe` vivo de outro agente (`scripts/electron-db-probe.ts`, pai `node.exe` às 02:43). Não mexi nele.
- **Pedidos a outros donos**: nenhum código de erro novo foi necessário. Para o lead-infra: o `utilityProcess` de produção pode rodar o bundle `dist/session-host/index.mjs`; o `entry.ts` também funciona sem bundle (útil para um smoke de dev).
