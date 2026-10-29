# session-host

Host das sessões do Claude Code (Agent SDK) do Abajur. Esta pasta tem o **protocolo**, a **API** que o main chama, o **manager** (um `utilityProcess` por sessão) e as **fábricas** (env, opções do SDK, política de pasta). O processo do host (SDK, `canUseTool`, stream) vive em `worker/` (frente O2-BE-03a.2). A ponte com o Electron é `../main/session-host-bridge.ts`.

Decisões fechadas: `docs/techlead/tarefas/O2-BE-03a.0-comum.md`. Evidências do SDK: `tests/fixtures/spike/sdk/RESULTADOS.md`.

## Arquitetura

```
 renderer ──IPC──▶ handlers (O2-BE-03c)
                       │  api.start / send / interrupt / answerQuestion / answerPermission / setPermissionMode / stop
                       ▼
        session-host-bridge.ts ── createSessionHostApi(manager)   (zod strictObject, Result<T>)
                       │
                       ▼
        manager.ts  (main)            ┌─ por sessão ───────────────────────────────────┐
        Map<hostedSessionId, …>  ───▶ │ utilityProcess  ◀── attach(port2) ── main      │
        subscribe(listener)           │      ▲                                          │
                       ▲              │      └── MessagePort (port1 ⇄ port2), JSON v:1 ─┘
                       │              │ worker/ : parseCommand → canUseTool → query()  │
                       │              └───────────────────────────────────────────────┘
        events/interaction/status ◀── ManagerEvent { hostedSessionId, message }
```

- **Um processo por sessão**: falha isolada, a chave da API tem o escopo de uma sessão, `stop` = encerrar o processo, no máximo 5 ao mesmo tempo (`maxSessions`). Nada é compartilhado entre sessões além do mapa por `hostedSessionId`.
- **Um único canal**: `MessageChannelMain` criado pelo main; a porta 2 vai ao utility por `child.postMessage({ v:1, type:'attach' }, [port2])`. Nenhuma porta é transferida a um `webContents` (SR-078).
- **Nada de Electron aqui** (exceto `session-host-bridge.ts`, com `import('electron')` dinâmico): o manager recebe `fork`, `createChannel`, `now`, `uuid`, `logger` e `getApiKey` por injeção, e os testes usam `node:worker_threads` em processo único.

## Ciclo de vida

```
start():  fork(env = allowlist) → attach(port2) → host manda ready → getApiKey() (agora) → start{apiKey?} → ack
          → running; o host manda started{sessionId} depois do system/init (sessionId é null até lá)
stop():   stop → ack{stopping} → event{session_end} → status{stopped} (só depois do fim confirmado do iterador) → o processo sai
          → se não sair em exitGraceMs (2 s): child.kill()
dispose(): stop() de todas as sessões em paralelo, limite total (15 s); o que sobrar leva kill(). Chamar no before-quit.
saída inesperada: [event{session_end, host_exited}] + fatal{HOST_UNAVAILABLE} + status{ended, error}; cartões pendentes viram
          interaction_resolved{session_closed}. O session_end de reserva só sai se o host não mandou o dele e o sessionId é conhecido.
```

Mensagens que chegam enquanto o `start` ainda não foi confirmado ficam em buffer: saem na ordem se o `start` der certo e são descartadas se falhar (nenhum evento de sessão que nunca existiu).

## Protocolo (`protocol.ts`)

Todas as mensagens: objeto JSON com `v: 1` e `type`; `z.strictObject` dos dois lados (campo extra, tipo errado ou valor fora do limite => rejeitado, sem lançar, sem ecoar o valor recebido).

### Main → host (comandos; todos com `cmdId` UUID)

| `type`                | Campos                                                                                                                                                                                                                                                                                                                                                                                                             | `data` do ack                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `start`               | `hostedSessionId` (UUIDv7), `cwd`, `access` (`claude-login`\|`api-key`), `apiKey?` (só no modo chave), `permissionMode`, `permissiveConfirmedByMain?`, `projectSettings` (`{load:false}` ou `{load:true, confirmedByMain:true, settingsSha256}`), `initialPrompt` (1..8000 pontos de código), `claudeExecutablePath?`, `model?`, `maxTurns?`, `tools?`, `persistSession?`, `interactionTimeoutMs?`, `stopGraceMs?` | `{ claudeExecutablePath, claudeExecutableSource: 'bundled'\|'custom' }` |
| `send`                | `messageId` (UUIDv7, do manager), `text` (`AgentMessageTextSchema`)                                                                                                                                                                                                                                                                                                                                                | `{ messageId, status }`                                                 |
| `interrupt`           | `cancelQueued?`                                                                                                                                                                                                                                                                                                                                                                                                    | `{ interrupted, cancelledMessages }`                                    |
| `answer_question`     | `requestId`, `toolUseId`, `inputSha256`, `answers`, `annotations?` (mesmos schemas de `answerQuestion` do `ipc.ts`)                                                                                                                                                                                                                                                                                                | `{ outcome: 'answered' }`                                               |
| `answer_permission`   | `requestId`, `toolUseId`, `inputSha256`, `decision` (`allow_once`\|`deny`\|`allow_session`), `message?`, `sessionRuleConfirmedByMain?` (obrigatório em `allow_session`)                                                                                                                                                                                                                                            | `{ outcome: 'applied' }`                                                |
| `set_permission_mode` | `mode`, `permissiveConfirmedByMain?`                                                                                                                                                                                                                                                                                                                                                                               | `{ mode }`                                                              |
| `stop`                | (nenhum)                                                                                                                                                                                                                                                                                                                                                                                                           | `{ outcome: 'stopping' }`                                               |
| `pause_agent`         | `agentId` (`null` = agente principal), `durationMs?` (1..565000; padrão o máximo) — USO-09                                                                                                                                                                                                                                                                                                                       | `{ status: 'paused', maxPauseMs, expiresAt }`                           |
| `resume_agent`        | `agentId`                                                                                                                                                                                                                                                                                                                                                                                                          | `{ status: 'running', wasPaused }`                                      |
| `stop_agent`          | `agentId` (subagente: nega o pendente e as próximas chamadas; principal: interrompe e cancela a fila)                                                                                                                                                                                                                                                                                                             | `{ outcome: 'stopped', denied }`                                        |

Há ainda a mensagem `attach` (`{ v:1, type:'attach', testSdk? }`), enviada por `child.postMessage` (não pela porta) com a porta 2 na lista de transferência. `testSdk: { scriptPath }` só existe em teste (ver "SDK de roteiro" abaixo).

### Host → main

| `type`                 | Campos                                                                                                                                                | Observação                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `ready`                | —                                                                                                                                                     | depois do `attach`; o main só envia `start` depois dele               |
| `ack`                  | `cmdId`, `ok`, `data?` \| `error` (`Problem`)                                                                                                         | `ok:true` não leva `error`; `ok:false` leva `error` e não leva `data` |
| `started`              | `sessionId`, `permissionMode`, `model?`, `apiKeySource?`, `cliVersion?`, `capabilities?`                                                              | depois do `system/init`                                               |
| `status`               | `state` (`SessionStatusSchema`), `error?`                                                                                                             | `stopped`/`ended` são terminais                                       |
| `event`                | `event` (`NormalizedEvent`, `source:"sdk"`)                                                                                                           | já mascarado pelo host                                                |
| `interaction`          | `interaction` (`PendingInteraction`)                                                                                                                  | cartão de permissão ou pergunta                                       |
| `interaction_resolved` | `resolved` (`answered`\|`denied`\|`expired`\|`aborted`\|`session_closed`)                                                                             |                                                                       |
| `message_status`       | `status` (`MessageStatusPayload`)                                                                                                                     | `messageId` é o do `send`                                             |
| `control_released`     | `agentId`, `reason: "pause_expired"`, `at`                                                                                                            | USO-09: a pausa do agente acabou sozinha; o main avisa o renderer      |
| `log`                  | `level`, `event` (snake_case), `fields` (só `hostedSessionId`, `sessionId`, `requestId`, `toolUseId`, `kind`, `code`, `state`, `durationMs`, `count`) | o manager reaplica a allowlist e o `redactText`                       |
| `fatal`                | `error` (`Problem`)                                                                                                                                   | o host está prestes a sair                                            |
| `exited`               | `code`                                                                                                                                                | última mensagem antes de um `process.exit` próprio                    |

## Regras de segurança aplicadas aqui

| Regra                                                                                                                                                            | Onde                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `bypassPermissions` recusado (`PERMISSION_MODE_NOT_ALLOWED`; modo desconhecido => `VALIDATION_FAILED`), `allowDangerouslySkipPermissions` nunca passado (SR-092) | `permission-mode.ts`, `protocol.ts` (`parseCommand`, `parseStartInput`), `options.ts` |
| `acceptEdits`/`auto` e qualquer elevação por `set_permission_mode` só com `permissiveConfirmedByMain`                                                            | idem; o manager usa o modo atual (`isPermissionElevation`)                            |
| `settingSources:["user"]` + `strictMcpConfig:true` por padrão; `load:true` só com `confirmedByMain:true` + hash (SR-090)                                         | `protocol.ts` (`ProjectSettingsSchema`), `options.ts`                                 |
| `toolConfig.askUserQuestion.previewFormat = "markdown"` (SR-094)                                                                                                 | `options.ts`                                                                          |
| Executável por caminho absoluto, `.exe`, existente, fora do `cwd` (SR-097)                                                                                       | `options.ts` (`resolveClaudeExecutable`)                                              |
| `env` do utility e do SDK por allowlist; `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` sempre; chave só no modo chave (SR-099)                                            | `env.ts`                                                                              |
| Chave: buscada no instante do `start`, nunca guardada, nunca em log/`Problem`/ack/evento (SR-100, SR-102)                                                        | `manager.ts`; teste com canário                                                       |
| Pasta: sem raiz de unidade, UNC, `%USERPROFILE%`, `%WINDIR%`, `Program Files*`, `~/.claude`, `CLAUDE_CONFIG_DIR` (SR-091)                                        | `folder-policy.ts`                                                                    |
| Pastas do time lidas sem cartão: `allowedTools` só com `Read(//c/<config>/time-dev/**)` e `Read(//c/<config>/skills/**)` (`<config>` = `CLAUDE_CONFIG_DIR` ou `%USERPROFILE%\.claude`); nunca escrita, nunca nome de ferramenta solto, nunca a raiz da configuração (`settings.json`, credenciais, transcripts) nem `agents`; não usa `additionalDirectories` (pasta de trabalho = escrita sem cartão em `acceptEdits`/`auto`) (SR-174) | `read-rules.ts` (`buildTeamReadRules`), `options.ts` |
| "Aprovar para a sessão" de leitura: `Read` = o arquivo exato, `Glob`/`Grep` com `path` = a pasta (`Read(//c/.../**)`), só leitura; nunca dentro de AppData, da configuração do Claude fora das pastas do time, `~/.claude.json`, raiz de unidade nem pasta que contém o perfil; link/junção, 8.3, ADS, UNC e caracteres de glob/regra = sem regra (SR-175) | `read-rules.ts` (`buildReadSessionRule`), `worker/interactions.ts` |
| Erros RFC 9457, sem stack, sem caminho, sem valor recebido (SR-102)                                                                                              | `errors.ts`                                                                           |
| `stop`/`dispose` com limite de tempo e `kill()` (SR-095/096)                                                                                                     | `manager.ts`                                                                          |

## Para a frente O2-BE-03a.2 (`worker/`)

Entregue (ver a seção "Worker" abaixo). O que a frente .2 consome desta pasta, sem alterar: `parseAttachMessage`, `parseCommand`/`extractCmdId`/`ackOk`/`ackFail`, `AckDataSchemas`, `parseHostMessage` (todo envio do host passa por ele), `validatePermissionMode(raw, { confirmed, current })` (elevação repetida no host contra o modo vigente), `resolveClaudeExecutable` + `resolveBundledClaudeExecutable`, `buildQueryOptions`, `assessSessionFolder`/`folderNotAllowed`, `createSafeLogger`, `hostUnavailable`/`sessionNotActive`. Nenhum arquivo da frente .1 foi alterado.

## Worker (`worker/`, processo do host)

```
entry.ts          única parte que toca process.parentPort: attach válido com 1 porta -> port.start() -> ready -> núcleo
host.ts           núcleo createSessionHostWorker(deps): estados, comandos, started/status/fatal/exited, parada
input-queue.ts    streaming input (AsyncIterable<SDKUserMessage>), uuid do SDK = messageId, message_status
sdk-adapter.ts    tudo que é do SDK 0.3.310: query(), interrupt({cancelQueued}) não tipado, setPermissionMode, close
interactions.ts   canUseTool -> cartões interaction com requestId/toolUseId/inputSha256; respostas de uso único
event-pipeline.ts normalizeSdk* -> redactNormalizedEvent -> NormalizedEventSchema; dedup FIFO; parent_agent_id
canonical.ts      JSON canônico (chaves ordenadas) e SHA-256 do input original
scripted-sdk.ts   SDK de roteiro para o E2E (entra no bundle, mas só é usado com a marca do main no attach)
scripts/          roteiros de exemplo (f4-roteiro.json: passos 8 a 17 da F4)
test-fakes.ts     SDK falso, porta em memória e runtime em processo (só testes)
```

- **Estados**: `idle` -> `start` -> `running` -> `stop` -> `stopping` -> `stopped` -> `exited{0}`; fim inesperado do iterador -> `ended` (`status{ended,error}`; com exceção também `fatal`, saída 1). `status` em execução: `active`, `waiting_user` (há cartão pendente), `idle` (depois de um `result`).
- **`start`**: pasta primeiro (`FOLDER_NOT_ALLOWED`), executável (`resolveClaudeExecutable`), opções (`buildQueryOptions`). Com `apiKey`: `registerKnownSecret` antes de tudo, `Reflect.deleteProperty(cmd,'apiKey')` (também na cópia crua recebida) logo depois de montar as opções; a chave só vive em `options.env` dentro do SDK. As peças da sessão (fila, broker, pipeline) são criadas numa função que não recebe nem o comando nem as opções. Segundo `start` -> `CONFLICT`. `query()` que lança -> `HOST_UNAVAILABLE` sem detalhe.
- **`started`**: no primeiro `system/init` (que se repete por turno): `sessionId`, `permissionMode`, `model`, `apiKeySource`, `cliVersion`, `capabilities` (a capability `interrupt_cancel_queued_v1` liga o `cancelQueued` no adaptador).
- **`send`**: ack `{messageId, status:'queued'}`; `message_status` `queued` -> `delivered` (o SDK puxou a mensagem e a escreveu no stdin do CLI) -> `failed` com `reason:'cancelled'` (fila local descartada, recibo `cancelled` do interrupt ou `command_lifecycle` `cancelled`) ou `reason:'session_ended'`. O contrato não tem `sent`/`cancelled` como estado: `delivered` e `failed+cancelled` fazem esse papel.
- **`interrupt`**: `cancelQueued:true` descarta a fila local e chama `interrupt({cancelQueued:true})` quando a capability existe; sem ela, `interrupt()` simples e `log interrupt_cancel_queued_unsupported` (só contagem). Pedido de controle limitado a 8 s (`HOST_UNAVAILABLE`).
- **Interações**: `requestId` do SDK (UUID, senão `randomUUID`), `inputSha256` = SHA-256 do JSON canônico do input ORIGINAL; o cartão leva cópia mascarada (`redactEvent`), perguntas mascaradas (o texto exibido é mapeado de volta à pergunta original nas `answers`). Erros de resposta (códigos do catálogo): `REQUEST_NOT_FOUND`, `REQUEST_ALREADY_ANSWERED` (uso único), `REQUEST_EXPIRED` (expirado/abortado/encerrado), `INPUT_HASH_MISMATCH` (`toolUseId` ou hash diferentes; o pedido continua pendente), `CONFLICT` (tipo de resposta errado; `allow_session` sem regra), `VALIDATION_FAILED` (pergunta desconhecida). O `updatedInput` é sempre o original (pergunta: original + `answers` [+ `annotations`]). Regra de sessão montada pelo host (com ou sem `suggestions` do SDK, que nunca são usadas): Bash/PowerShell = comando exato (recusa `*` e caracteres de controle), WebFetch = `domain:<host>`, Read = o arquivo exato (`Read(//c/...)`), Glob/Grep com `path` = a pasta (`Read(//c/.../**)`; Grep num arquivo = o arquivo), só leitura e só onde a SR-175 deixa (`read-rules.ts`); demais ferramentas (Edit/Write inclusive) e `suppressAlwaysAllowRule` = sem regra. O cartão leva `sessionRule = { toolName, ruleContent, scope: command|domain|read_file|read_folder, target }` (contrato v1.4; `target` = comando, domínio ou caminho Windows, mascarado); sem `sessionRule`, o renderer não mostra "Aprovar para esta sessão". `allow_session` envia só `[{type:'addRules', rules:[regra], behavior:'allow', destination:'session'}]`. Prazo padrão 30 min; `deny` com textos fixos (`DENY_MESSAGES`).
- **Parada**: ack `stopping` imediato -> `deny` em todos os pendentes (`session_closed`) -> fila local `failed/cancelled` -> `interrupt({cancelQueued:true})` (até 8 s) -> fim da entrada (o SDK fecha o stdin do CLI quando o turno acaba) -> espera o iterador até `stopGraceMs` (10 s) -> `close()` -> `status{stopped}` -> `exited{0}` -> `exit(0)`. Iterador que não termina: `abort()` + `close()` forçados, `status{ended, HOST_UNAVAILABLE}`, `exited{0}`.
- **Fim de sessão (O2-BE-03e.2, P-7)**: o SDK não avisa o fim da sessão; o host emite **um** `session_end` (`payload.reason`: `stopped` na parada normal, `forced` na parada forçada, `ended` no fim/erro do iterador e no `crash()`) pelo pipeline de eventos, antes do `fatal`/`status` terminal e do `exited`, só se o `sessionId` já é conhecido (`stop` em `idle` não emite). O `post` é síncrono no mesmo port (ordem garantida) e o `entry.ts` adia o `process.exit` 100 ms depois do `exited`. Se o processo sumir sem ele (crash, `kill`, `dispose`), o manager publica o equivalente com `reason: "host_exited"` (veja `docs/contratos/eventos.md`).
- **Eventos**: `source:"sdk"`, `event_id` UUIDv7, `project_dir` = pasta da sessão, `usage` com tokens; dedup por `dedupKey` (FIFO de 10 mil; chaves `event|<id>` não ocupam o conjunto); `agent_start` sem `parent_agent_id` recebe o agente dono do `tool_use` do `Agent`/`Task` (mapa FIFO de 5 mil). Inválido -> `log event_invalid {code}`.
- **Logs**: `createSafeLogger` -> `{v:1,type:'log'}` com `hostedSessionId`; nunca input, prompt, conteúdo, env, chave; `stderr` do CLI só como contagem (`sdk_stderr {count}`).
- **Sem Electron**: nenhum import de `electron` em `worker/` (teste). `entry.ts` lê `process.parentPort` por um tipo local; sem ele (Node/Vitest) o módulo não faz nada.
- **Teste real** (fora do caminho padrão; login do Claude Code, `haiku`, pasta temporária em `os.tmpdir()`, ~0,001 USD, ~9 s): `ABAJUR_SDK_REAL=1 pnpm --filter @escritorio/desktop exec vitest run src/session-host/worker/host.real.test.ts --maxWorkers=4`. Sem a variável ele é pulado (`describe.skipIf`).
- **Execução direta**: o `entry.ts` roda no `utilityProcess` do Electron 45 sem bundle (Node 24 remove os tipos), o que foi usado na medição de memória; o empacotado é `dist/session-host/index.mjs` (entrada do `tsdown.config.ts`, com o SDK externo).

## SDK de roteiro (só testes; QA-211, P-311)

Troca o Agent SDK real por um roteiro determinístico, para o E2E alcançar pergunta (`AskUserQuestion`), plano
(`ExitPlanMode`) e cartões de permissão (`Bash`) sem falar com nenhum serviço.

### Variáveis (lidas pelo main, nunca pelo host)

| Variável                                 | Valor                                                                                    | Efeito                                                                                                  |
| ---------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `ESCRITORIO_TEST_SDK_SCRIPT`             | caminho absoluto de um `.json` num disco local (sem UNC, sem `..`, até 1.024 caracteres) | as sessões hospedadas rodam o roteiro em vez do SDK real                                                |
| `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS` | inteiro de 1000 a 1800000                                                                | prazo dos cartões de permissão/pergunta (padrão 30 min, `DEFAULT_INTERACTION_TIMEOUT_MS`, que não muda) |

**Condição de ativação**: as duas só valem com o app **não empacotado** **e** `ESCRITORIO_TEST_HIDE_WINDOW=1` (a mesma
regra da janela oculta de teste). Quem decide é o main (`resolveTestSessionHost` em `src/main/env.ts`, chamado por
`initSessionHostBridge`):

- app empacotado (ou módulo `electron` sem `app`): as variáveis são ignoradas, mesmo inválidas, e o log registra
  `test_switch_ignored {kind: <variável>, code: packaged}`;
- não empacotado com a janela visível: ignoradas, `code: window_not_hidden`;
- não empacotado com a janela oculta: valor inválido **impede o host de subir** (`initSessionHostBridge` rejeita; o app
  segue sem sessões hospedadas): um teste que pediu o roteiro nunca cai no SDK real. Valor válido: log
  `test_sdk_script_enabled` / `test_interaction_timeout_enabled` (o caminho nunca vai para o log).

**Como chega ao host**: o manager põe `testSdk: { scriptPath }` no `attach` (essa é a marca do main) e o prazo no campo
`interactionTimeoutMs` do `start` (quando a sessão não traz o seu). O host escolhe o `query()` em `entry.ts`
(`selectQueryFn`): sem `testSdk` no `attach`, sempre o SDK real; ele não lê nenhuma variável de teste do próprio ambiente
(a allowlist de `env.ts` nem as copia). Nenhum caminho do roteiro sai do host em mensagem ao main ou ao renderer.

**Leitura do arquivo**: feita pelo host a cada `start`, só leitura, arquivo comum de no máximo 256 KiB, UTF-8 estrito
(BOM aceito), JSON validado com zod estrito. Qualquer problema faz o `start` falhar com o problema genérico
`HOST_UNAVAILABLE` "Não foi possível iniciar o Claude Code." (sem caminho, sem conteúdo).

### Formato (versão 1)

```json
{
  "version": 1,
  "sessionId": "opcional; padrão: um UUID novo por sessão",
  "model": "opcional (padrão claude-roteiro-de-teste)",
  "afterSteps": "idle | end (padrão idle)",
  "steps": [{ "type": "..." }]
}
```

| `type`       | Campos                                                                                                                                                                   | O que o roteiro faz                                                                                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wait_input` | —                                                                                                                                                                        | espera a próxima mensagem do streaming input (a primeira é a descrição do projeto)                                                                                                              |
| `init`       | `model?`, `tools?`                                                                                                                                                       | emite `system/init` (o host manda `started`; `cliVersion` = `roteiro-1`)                                                                                                                        |
| `text`       | `text` (1 a 8.000)                                                                                                                                                       | mensagem do assistente com texto (a fala do TechLead)                                                                                                                                           |
| `question`   | `toolUseId`, `questions` (1 a 4; cada uma com `question`, `header`, `multiSelect?`, `options` 2 a 4 com `label`, `description`, `preview?`), `afterAllow?`, `afterDeny?` | emite o `tool_use` e chama `canUseTool('AskUserQuestion')`; espera a resposta; devolve as respostas no `tool_result`                                                                            |
| `plan`       | `toolUseId`, `plan` (até 20.000), `ifDenied` (`continue` \| `repeat`), `afterAllow?`, `afterDeny?`                                                                       | `canUseTool('ExitPlanMode')`; com `repeat`, um "pedir mudanças" propõe o plano de novo com `toolUseId` `<id>_r1`, `_r2`... (até 5 vezes)                                                        |
| `permission` | `toolUseId`, `toolName`, `input` (objeto plano, até 32 campos), `title?`, `decisionReason?`, `afterAllow?`, `afterDeny?`                                                 | `canUseTool(<toolName>)`; **nunca executa** nada; com uma regra de sessão já aprovada para a mesma chamada (Bash/PowerShell: o comando exato; WebFetch: o domínio; Read/Glob/Grep: o caminho ou o que está abaixo dele), ou uma leitura coberta pelos `Read(...)` de `allowedTools` (pastas do time), não pede (regra C1) |
| `result`     | `text?`                                                                                                                                                                  | fim do turno (`result` `success`; a sessão fica ociosa)                                                                                                                                         |
| `pause`      | `ms` (1 a 10.000)                                                                                                                                                        | espera real, interrompível                                                                                                                                                                      |
| `end`        | —                                                                                                                                                                        | o CLI encerra o stream (o host reporta fim inesperado)                                                                                                                                          |

`toolUseId`: `[A-Za-z0-9_-]{1,120}`, único no roteiro. `afterAllow`/`afterDeny`: fala do assistente depois da decisão
(`afterDeny` vale para negar, expirar, interromper e encerrar). Depois do último passo, `idle` responde cada nova mensagem
com um turno curto ("Mensagem recebida (roteiro de teste).") e `end` encerra.

Comportamento do SDK 0.3.310 reproduzido: puxa o streaming input; emite o `tool_use` e espera o host lê-lo antes de
pedir a permissão; `interrupt()` aborta o pedido pendente (o cartão vira `aborted`), responde o recibo
(`still_queued`, ou `cancelled` com `cancelQueued`), fecha o turno com `result` `error_during_execution` e segue no
próximo `wait_input`; ociosa (esperando entrada), a interrupção não faz nada; o stream termina no fim da entrada (stdin
EOF), no `close()` e no `abortController`. `setPermissionMode` muda o modo informado no próximo `init`.

### Exemplo: `worker/scripts/f4-roteiro.json` (F4, passos 8 a 17)

Ordem dos cartões: pergunta de estilo (8-9) -> plano com `ifDenied: repeat` (10: "pedir mudanças" e depois aprovar) ->
`Bash npm --version` (aprovar uma vez) -> `Bash npm run build` (aprovar para a sessão) -> `Bash npm run build` de novo
(sem cartão, regra C1) -> `Bash rm -rf dist` (negar) (11-13) -> `Bash npm test` (deixar expirar, com
`ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS` curto) -> `Bash npm run lint` (fica pendente ao fechar o app: vira
`session_closed`) (14-17). Cada passo espera a decisão do anterior.

```
set ESCRITORIO_TEST_HIDE_WINDOW=1
set ESCRITORIO_TEST_SDK_SCRIPT=C:\caminho\absoluto\f4-roteiro.json
set ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS=5000
```

## Correções de uso (2026-10-28, lead-backend #2)

- **USO-10, modo inicial**: o `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` (mantido) faz o CLI começar em `default`. Para outro modo, o
  host segura o primeiro prompt, chama `setPermissionMode(modo)` e só então entrega o prompt; se o `system/init` disser outro
  modo, aplica de novo uma vez. O aviso do CLI no stderr vira só o código `cli_permission_mode_forced` no log.
- **USO-04, prompts**: cada texto entregue ao SDK (prompt inicial e mensagens) vira evento `prompt` (`normalizeSdkUserPrompt`),
  pelo pipeline com redact, logo depois do `session_start`.
- **USO-05 + USO-05-CORR + USO-05-CORR-2 (revisões de segurança), regras de sessão**: `command-rules.ts` (Bash/PowerShell:
  **só o comando exato**, nunca prefixo, e **só** para leitor de uma allowlist fechada de programas **com allowlist de
  opções por programa** — `ls -l -a -h -R...`, `head`/`tail -n N`/`-c N`, `grep -r -n -i...`, `find -name -type
  -maxdepth...`, `tree -L N -a -d`, `rg` sem `--pre`/`-z`, e os cmdlets `Get-Content`/`Get-ChildItem`/`Test-Path`... com
  os parâmetros nomeados listados; qualquer outra opção, ou argumento que comece com `-`, dá só "desta vez";
  default-deny para todo o resto, inclusive runners, interpretadores e **todo comando `git`**, cujo comportamento
  depende de arquivos que o agente grava na pasta: `.git/config`, `.gitattributes`, repositório descoberto) e
  `edit-rules.ts` (Write/Edit: `Edit(<pasta da sessão>/**)`, só dentro da pasta, nunca nos lugares sensíveis do CLI nem
  num `.gitattributes`; segura porque nenhum comando que executa código ganha regra de sessão).
- **Premissas das regras de comando** (registradas para que uma mudança futura não as quebre em silêncio):
  - **Alias do PowerShell (SEC-072)**: o host decide pelo cmdlet resolvido (`cat` → `Get-Content`, `ls` → `Get-ChildItem`)
    mas a regra guarda o comando como foi escrito; na re-execução o PowerShell resolve o alias de novo. É seguro porque o
    estado do shell não persiste entre chamadas e o `$PROFILE` (onde um alias poderia ser redefinido) fica **fora** de
    qualquer pasta de sessão: `edit-rules.ts` recusa a regra de pasta para uma pasta que contém o perfil do usuário. Se o
    shell passar a ser persistente, ou se a pasta de sessão puder abranger o perfil, isso precisa ser revisto.
  - **Configuração lida do projeto**: um programa só entra na allowlist se não lê arquivo de configuração gravável na
    pasta. O `rg` só lê config com `RIPGREP_CONFIG_PATH`, e o ambiente do SDK é uma allowlist sem ela (`env.ts`).
  - **Casamento de regra do CLI**: a regra exata cobre só o comando simples idêntico (lido no CLI 2.1.310, não medido
    com o SDK real; SEC-069).
- **USO-08, sem login**: `error: "authentication_failed"` numa mensagem do assistente encerra a sessão com `AUTH_REQUIRED`
  (`status.error` e `session_end.payload.error_code`); nada do CLI depois disso vai ao pipeline.
- **USO-09, pausar/retomar/parar**: `worker/tool-gate.ts`, aplicado pelo callback `PreToolUse` do SDK (todo tool, timeout
  600 s) e pelo `canUseTool`.
- **C-17**: o primeiro `session_start` leva `payload.host_session` (`hosted_session_id`, `access`, `permission_mode`,
  `project_settings_loaded`).
- **C-18**: `tool_start` do SDK com `payload.tool_input`; o resultado da chamada `Agent` ganha `spawned_agent_id` quando o
  `agent_start` do subagente chega (`worker/event-pipeline.ts`).
- O SDK de roteiro reproduz as regras (comando exato, `Edit(<pasta>/**)` exceto os lugares sensíveis), chama os
  `PreToolUse` de `options.hooks` antes de toda ferramenta e aplica `setPermissionMode` (o `init` seguinte informa o modo).

## Decisões desta rodada

- **Dois ids**: a chave primária das chamadas é `hostedSessionId` (UUIDv7 nosso). O id do Claude Code (`sessionId`) também endereça a sessão, um dos dois (exatamente um) por chamada, para casar com os nomes de `ipc.ts`; o manager aprende o `sessionId` pela mensagem `started`.
- **Ordem de abertura dos modos** (elevação): `plan` < `dontAsk` < `default` < `acceptEdits` < `auto`. Qualquer subida exige a confirmação do main; descer não exige.
- **Limite de sessões**: `CONFLICT` com `detail` (falta um código dedicado, pedido em `docs/techlead/pedidos/O2-BE-03a.md`).
- **Executável embutido**: o pacote `@anthropic-ai/claude-agent-sdk-win32-x64` é dependência opcional do SDK, não do app. Com o layout estrito do pnpm, `require.resolve('@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe')` a partir do app falha; o resolvedor acha o SDK primeiro e procura o binário a partir dele (como o próprio SDK faz). Dentro de um `app.asar`, aponta para `app.asar.unpacked` se existir.
- **`stdio` do utility**: `pipe`, drenado e descartado; nada do que o filho escreve cru é logado.

## Como testar

```
cd C:/Users/igord/Desktop/AGENTES/escritorio
pnpm --filter @escritorio/desktop exec vitest run src/session-host src/main/session-host-bridge.test.ts --maxWorkers=4
pnpm --filter @escritorio/desktop exec tsc --noEmit
pnpm --filter @escritorio/desktop exec eslint src/session-host src/main/session-host-bridge.ts --max-warnings 0
```

Os testes não abrem janela, não iniciam processo do sistema e não usam o SDK real.
