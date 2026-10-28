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
stop():   stop → ack{stopping} → status{stopped} (só depois do fim confirmado do iterador) → o processo sai
          → se não sair em exitGraceMs (2 s): child.kill()
dispose(): stop() de todas as sessões em paralelo, limite total (15 s); o que sobrar leva kill(). Chamar no before-quit.
saída inesperada: fatal{HOST_UNAVAILABLE} + status{ended, error}; cartões pendentes viram interaction_resolved{session_closed}
```

Mensagens que chegam enquanto o `start` ainda não foi confirmado ficam em buffer: saem na ordem se o `start` der certo e são descartadas se falhar (nenhum evento de sessão que nunca existiu).

## Protocolo (`protocol.ts`)

Todas as mensagens: objeto JSON com `v: 1` e `type`; `z.strictObject` dos dois lados (campo extra, tipo errado ou valor fora do limite => rejeitado, sem lançar, sem ecoar o valor recebido).

### Main → host (comandos; todos com `cmdId` UUID)

| `type` | Campos | `data` do ack |
|---|---|---|
| `start` | `hostedSessionId` (UUIDv7), `cwd`, `access` (`claude-login`\|`api-key`), `apiKey?` (só no modo chave), `permissionMode`, `permissiveConfirmedByMain?`, `projectSettings` (`{load:false}` ou `{load:true, confirmedByMain:true, settingsSha256}`), `initialPrompt` (1..8000 pontos de código), `claudeExecutablePath?`, `model?`, `maxTurns?`, `tools?`, `persistSession?`, `interactionTimeoutMs?`, `stopGraceMs?` | `{ claudeExecutablePath, claudeExecutableSource: 'bundled'\|'custom' }` |
| `send` | `messageId` (UUIDv7, do manager), `text` (`AgentMessageTextSchema`) | `{ messageId, status }` |
| `interrupt` | `cancelQueued?` | `{ interrupted, cancelledMessages }` |
| `answer_question` | `requestId`, `toolUseId`, `inputSha256`, `answers`, `annotations?` (mesmos schemas de `answerQuestion` do `ipc.ts`) | `{ outcome: 'answered' }` |
| `answer_permission` | `requestId`, `toolUseId`, `inputSha256`, `decision` (`allow_once`\|`deny`\|`allow_session`), `message?`, `sessionRuleConfirmedByMain?` (obrigatório em `allow_session`) | `{ outcome: 'applied' }` |
| `set_permission_mode` | `mode`, `permissiveConfirmedByMain?` | `{ mode }` |
| `stop` | (nenhum) | `{ outcome: 'stopping' }` |

Há ainda a mensagem `attach` (`{ v:1, type:'attach' }`), enviada por `child.postMessage` (não pela porta) com a porta 2 na lista de transferência.

### Host → main

| `type` | Campos | Observação |
|---|---|---|
| `ready` | — | depois do `attach`; o main só envia `start` depois dele |
| `ack` | `cmdId`, `ok`, `data?` \| `error` (`Problem`) | `ok:true` não leva `error`; `ok:false` leva `error` e não leva `data` |
| `started` | `sessionId`, `permissionMode`, `model?`, `apiKeySource?`, `cliVersion?`, `capabilities?` | depois do `system/init` |
| `status` | `state` (`SessionStatusSchema`), `error?` | `stopped`/`ended` são terminais |
| `event` | `event` (`NormalizedEvent`, `source:"sdk"`) | já mascarado pelo host |
| `interaction` | `interaction` (`PendingInteraction`) | cartão de permissão ou pergunta |
| `interaction_resolved` | `resolved` (`answered`\|`denied`\|`expired`\|`aborted`\|`session_closed`) | |
| `message_status` | `status` (`MessageStatusPayload`) | `messageId` é o do `send` |
| `log` | `level`, `event` (snake_case), `fields` (só `hostedSessionId`, `sessionId`, `requestId`, `toolUseId`, `kind`, `code`, `state`, `durationMs`, `count`) | o manager reaplica a allowlist e o `redactText` |
| `fatal` | `error` (`Problem`) | o host está prestes a sair |
| `exited` | `code` | última mensagem antes de um `process.exit` próprio |

## Regras de segurança aplicadas aqui

| Regra | Onde |
|---|---|
| `bypassPermissions` recusado (`PERMISSION_MODE_NOT_ALLOWED`; modo desconhecido => `VALIDATION_FAILED`), `allowDangerouslySkipPermissions` nunca passado (SR-092) | `permission-mode.ts`, `protocol.ts` (`parseCommand`, `parseStartInput`), `options.ts` |
| `acceptEdits`/`auto` e qualquer elevação por `set_permission_mode` só com `permissiveConfirmedByMain` | idem; o manager usa o modo atual (`isPermissionElevation`) |
| `settingSources:["user"]` + `strictMcpConfig:true` por padrão; `load:true` só com `confirmedByMain:true` + hash (SR-090) | `protocol.ts` (`ProjectSettingsSchema`), `options.ts` |
| `toolConfig.askUserQuestion.previewFormat = "markdown"` (SR-094) | `options.ts` |
| Executável por caminho absoluto, `.exe`, existente, fora do `cwd` (SR-097) | `options.ts` (`resolveClaudeExecutable`) |
| `env` do utility e do SDK por allowlist; `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` sempre; chave só no modo chave (SR-099) | `env.ts` |
| Chave: buscada no instante do `start`, nunca guardada, nunca em log/`Problem`/ack/evento (SR-100, SR-102) | `manager.ts`; teste com canário |
| Pasta: sem raiz de unidade, UNC, `%USERPROFILE%`, `%WINDIR%`, `Program Files*`, `~/.claude`, `CLAUDE_CONFIG_DIR` (SR-091) | `folder-policy.ts` |
| Erros RFC 9457, sem stack, sem caminho, sem valor recebido (SR-102) | `errors.ts` |
| `stop`/`dispose` com limite de tempo e `kill()` (SR-095/096) | `manager.ts` |

## Para a frente O2-BE-03a.2 (`worker/`)

- Entrada do utility: `process.parentPort.once('message', (e) => …)` entrega `{ data, ports }`; valide `data` com `parseAttachMessage` e use `e.ports[0]` como porta (`port.on('message', (e) => e.data)`, `port.start()`). Responda `ready` na porta.
- Valide **todo** comando com `parseCommand(e.data)`. Se falhar, responda `ackFail(extractCmdId(e.data), error)` quando houver `cmdId`; o `Problem` já não tem valores recebidos.
- `ackOk(cmdId, data)` com o `data` de `AckDataSchemas[type]`.
- `parseCommand` já recusa `bypassPermissions`, modo permissivo sem flag, `allow_session` sem `sessionRuleConfirmedByMain` e `projectSettings.load:true` sem `confirmedByMain`. A elevação **em relação ao modo atual** (`isPermissionElevation`, `validatePermissionMode(raw, { confirmed, current })`) precisa ser repetida no host, que conhece o modo vigente.
- Opções do SDK: `resolveClaudeExecutable({ cwd, claudeExecutablePath, resolveBundled: resolveBundledClaudeExecutable })` e `buildQueryOptions(startCommand, { canUseTool, abortController, executable, sourceEnv: process.env, stderr })` (devolve `Result<Options>`; já aplica a política de pasta). `describeQueryOptions(options)` é o resumo seguro para log (sem `env`).
- Depois de montar as opções, descarte o objeto do comando (a chave só pode existir dentro de `options.env`) e registre-a com `registerKnownSecret`.
- Logs: use `createSafeLogger`/`sanitizeLogFields` de `logger.ts` e envie `{ v:1, type:'log', … }`.
- Para testar sem Electron: `test-support.ts` (`createFakeRuntime`, `FakeHost`, amostras de comandos e mensagens).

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
