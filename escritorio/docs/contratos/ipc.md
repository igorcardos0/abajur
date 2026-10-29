# Contrato IPC do preload (`window.escritorio`)

| Versão | Data | Dono | Código |
|---|---|---|---|
| 1.4 | 2026-10-28 | lead-backend (hosted-perms) | `packages/contracts/src/ipc.ts` (`IPC_CONTRACT`, `IPC_CONTRACT_VERSION`, `EscritorioApi`, `SESSION_RULE_SCOPES`), `metrics-v1.ts` (`MetricsV1Schema`) |

## Changelog
- **1.4 + USO-01/USO-12 (2026-10-28, lead-backend, pasta dos hooks fora do AppData)** — mudança **compatível**, sem mudar
  o número (`IPC_CONTRACT_VERSION` continua `'1.4'`; o techlead escolhe o rótulo junto com a entrada abaixo). Só saídas:
  - **`HooksStatus.failures`** (opcional, até 2 itens, `HookFailureSchema`): os hooks que estão falhando agora, lidos dos
    arquivos de diagnóstico que os próprios hooks gravam em `%USERPROFILE%\.abajur\diag` (só metadados; formato em
    `eventos.md`, "Diagnóstico dos hooks"). Cada item: `hook` (`observe` = eventos; `ctl` = controle), `reason`
    (`HOOK_FAILURE_REASONS`: `config_missing`, `config_invalid`, `spool_redirected`, `spool_unwritable`, `spool_full`,
    `key_mismatch`, `key_unreadable`, `server_refused`, `internal`), `since` e `lastAt` (ISO UTC) e `count`. Ausente ou
    vazio = nenhuma falha desde o último sucesso. O código cru do hook nunca vai para a tela.
  - **issue `hooks_dir_unsafe`**: `%USERPROFILE%\.abajur` (ou uma pasta dele) é junction/link simbólico; o app não usa.
  - **Só comportamento do main**: o `escritorio-hook.json` aponta `spool_dir`/`key_file` para `%USERPROFILE%\.abajur`;
    `getHooksStatus` diz `outdated` quando ele falta, é inválido ou aponta para as pastas antigas do AppData (mesmo com o
    manifesto íntegro); no arranque o main o reescreve sozinho quando os hooks estão no `settings.json` (USO-12), sem
    tocar no `settings.json` e registrando só o código em `<dataDir>\logs\hooks.jsonl`.
- **1.4 + bugs de uso (2026-10-28, lead-backend #2, USO-03 a USO-11, C-14, C-17, C-18)** — mudança **compatível**, sem
  mudar o número (`IPC_CONTRACT_VERSION` continua `'1.4'`; uma tarefa paralela também acrescentou campos, e o techlead
  escolhe o rótulo). Só acréscimos e um limite maior:
  - **`AUTH_REQUIRED`** (401, "O Claude Code não está conectado"), problema novo do catálogo (USO-08): o host encerra a
    sessão hospedada quando o CLI diz que não tem login (ou recusa a chave), em `status.error` e em
    `session_end.payload.error_code` (ver `eventos.md`). O `detail` diz o que fazer (`claude` + `/login`, ou a Chave da API).
  - **`SESSION_RULE_SCOPES`** ganha `edit_folder` (criar e editar arquivos dentro da pasta da sessão `target`; regra
    `Edit(<pasta>/**)`). **USO-05-CORR (revisão de segurança)**: não há escopo `command_prefix` — o host nunca oferece
    regra de prefixo de comando, só o comando exato (`command`). Um renderer que não conhece o escopo lê as palavras de
    `toolName` + `ruleContent` (o de hoje já faz isso).
  - **`ProjectFolderInspection.otherSettings`** (opcional, até 100 itens de `{ file, name, value }`, USO-06): as chaves
    documentadas que só guardam dados (`model`, `language`, `outputStyle`...) com texto, mascaradas. Deixaram de ir em
    `hooks`.
  - **Limite das respostas a cartões**: `answerQuestion` + `answerPermission` = **20 a cada 10 s por sessão** (antes 5;
    USO-11: pegava um humano aprovando vários seguidos). A trava de 700 ms por cartão, a janela em foco e a confirmação
    nativa do `allow_session` continuam.
  - **Só comportamento do main/host** (sem mudança de schema): `pauseAgent`/`resumeAgent`/`stopAgent` de sessão
    hospedada vão ao host (USO-09); `getHostedSessionInfo` de sessão hospedada encerrada, depois de reabrir o app, vem dos
    eventos dela (C-17); fechar a janela com sessão hospedada em andamento pede confirmação nativa (USO-03); regras de
    sessão de Bash/PowerShell e de Write/Edit (USO-05); o modo pedido vale desde o primeiro prompt (USO-10). Detalhes em
    "Comportamento do main".
- **1.4 (2026-10-28, lead-backend, hosted-perms)** — mudança **compatível** (só acréscimos: dois campos opcionais numa
  saída; nenhuma entrada mudou; `answerPermission` intocado). Exporta `IPC_CONTRACT_VERSION = '1.4'`.
  - **`PendingInteraction.sessionRule.scope`** (opcional, `SESSION_RULE_SCOPES`): o que "aprovar para a sessão" cobre —
    `command` (este comando exato: Bash/PowerShell), `domain` (este domínio: WebFetch), `read_file` (ler só este
    arquivo), `read_folder` (ler esta pasta e o que está dentro dela). Leitura nunca vira regra de escrita.
  - **`PendingInteraction.sessionRule.target`** (opcional, até 4.096): o comando, o domínio ou o caminho Windows
    (`C:\...`) que a regra cobre, mascarado pelo host. Texto não confiável: exibir como texto puro.
  - **Semântica fixada** (vale para produtor 1.3 também): `sessionRule` presente = o cartão oferece "aprovar para a
    sessão"; ausente = só "aprovar só desta vez" e "negar" (o renderer **não mostra** o botão). `allow_session` num
    cartão sem regra continua `CONFLICT`.
  - **Só comportamento do host** (sem mudança de schema): leituras (`Read` de arquivo, `Glob`/`Grep` com `path`) passam a
    ter regra de sessão de leitura (`Read(//c/...)` ou `Read(//c/.../**)`), montada pelo host com ou sem `suggestions`
    do SDK; e as pastas do time da configuração do Claude Code (`time-dev`, `skills`) são lidas sem cartão (SR-174/175 do
    threat model).
- **1.3 (2026-10-28, backend-api, O3-CORR-2.2)** — mudança **compatível** (só acréscimos: um campo opcional numa saída e
  um código de erro novo; nenhuma entrada mudou). Exporta `IPC_CONTRACT_VERSION = '1.3'`. Sobe a versão (em vez de entrar
  na 1.2, como o `HOOKS_BINARIES_MISSING`) porque a 1.2 já foi consumida e auditada pelo gate O3-QA-01 (renderer, adaptador
  de fixtures e e2e): um renderer pode precisar saber se o produtor manda `lastErrorCode` (campo ausente = produtor 1.2,
  "desconhecido", não "saudável"). Nada no monorepo compara a versão em tempo de execução, então nenhum consumidor quebra.
  - **`ConnectionState.lastErrorCode`** (opcional, `IngestErrorCode | null`; pedido O3-CORR-1b-lead-frontend): o código do
    último problema do ingestor, em `getConnectionState` e `onConnectionState`. Lista **fechada** (`INGEST_ERROR_CODES`,
    recomendação AUT-R1-i2 do lead-seguranca: nunca código livre): `disk_low`, `disk_critical` (avisos, a ingestão segue;
    `critical` grava sem payload), `disk_full`, `io_error` (falha de escrita, o ingestor tenta de novo com espera),
    `db_integrity_failed` (banco falhou o `quick_check`, modo de recuperação, SR-127), `db_backup_failed`, `db_open_failed`
    (abertura do banco, tentada de novo) e `worker_crashed` (o worker caiu vezes demais e parou: reiniciar o app). Código
    que o ingestor produzir fora da lista atravessa como `null` (o main conta `ingest_error_code_unknown`);
    `toIngestErrorCode()` faz esse mapeamento.
  - **Erro novo `HOOKS_BINARIES_TAMPERED`** (412, QA-210): ver "Configurações". O renderer que não conhecer o código trata
    como qualquer `Problem` (usa `title`/`detail`). Um executável adulterado deixa de responder `CONFLICT` em
    `installHooks` (o "Reparar hooks" repara a partir da cópia do app ou explica com este código).
  - **Só comportamento do main** (sem mudança de schema): a trilha RF-21 cobre as 16 ações (ver "Trilha", QA-102) e os
    handlers existem antes de a janela carregar (ver "Partida", QA-212).
- **1.2 (2026-10-28, backend-api, O2-BE-03c.1)** — mudança **compatível** (só acréscimos; campo novo em saída existente é
  opcional; nenhum input existente ficou mais restrito; `answerPermission`/`answerQuestion` intocados). Exporta
  `IPC_CONTRACT_VERSION = '1.2'`.
  - **Métodos novos** (o adaptador de fixtures de `apps/web` precisa implementá-los, ver O2-FE-02): `getSession` (pedido
    O1-FE-01b), `getMetricsV1` (P-1/L-13), `getControlState` (L-06), `inspectProjectFolder` (L-19), `getHostedSessionInfo`
    (L-08), `interruptSession` (L-10), `openExternal` (L-21).
  - **Assinaturas novas**: `onControlNotice` (`ControlNoticeSchema`, pedido O2-BE-03b §2.1) e `onControlState` (L-06).
  - **Campos opcionais novos**: `SessionSummary.activeAgentTypes` (≤ 33, L-01) e `eventCount` (L-17);
    `ConnectionState.pendingEvents` (L-03) e `electronSupport` (L-14); `getSessionBoard.wave` (L-02);
    `SoundSettings.buses` (L-04); `NotificationPayload.subkind` e `systemSound` (L-12); `backupFileName` em
    `installHooks`/`uninstallHooks` (L-05).
  - **Erro novo**: `QUEUE_FULL` (429), possível em `sendMessage` (pedido O2-BE-03b §2.3; o limite no domínio do controle é
    pedido à parte). `SESSION_LIMIT_REACHED` (429): o host já roda o máximo de sessões hospedadas simultâneas (pedido
    O2-BE-03a §2; o host hoje devolve `CONFLICT` e passa a usar este código quando adotar a v1.2).
  - **Erro novo `HOOKS_BINARIES_MISSING`** (412, O2-BE-03e.1/P-6): os executáveis dos hooks ou o `manifest.json` não estão
    onde o main procura; possível em `installHooks`. Entrou na 1.2 (sem subir a versão): é só um código a mais no catálogo,
    a 1.2 é de hoje e ainda não foi consumida fora do monorepo, e subir a versão obrigaria os adaptadores de `apps/web` a
    seguir. O renderer que não conhecer o código trata como qualquer `Problem` (usa `title`/`detail`).
  - **`MessageStatus` ganha `sent` e `cancelled`** (pedido O2-BE-03a §2): `sent` = entregue ao streaming input da sessão
    hospedada, ainda não lido pelo modelo; `cancelled` = retirada antes da entrega (interrupção com `cancel_queued`,
    parada). O canal de controle das sessões externas segue `queued → delivered | failed`, e `failed` com
    `reason: "cancelled"` continua válido. O renderer deve tratar os dois valores novos (enumeração aberta para frente).
  - **`USER_ACTION_REDACT_VERSION = 'control-api-no-text-v1'`** exportado (pedido O2-BE-03b §2.2, ver "Trilha").
  - **Métricas**: `getMetrics` continua devolvendo `MetricsV0`, agora **obsoleto** e derivado do v1 pelo main; use
    `getMetricsV1`.
  - **Só documentação**: L-11 (plano), L-20 (`stopSession` externa), L-07 (texto das mensagens), P-2 (`ReplaySnapshot.seq`),
    roteamento de `sendMessage`, agrupamento dos limites de taxa e a trava de 700 ms do main (SR-077).
- **1.1 (2026-10-27, lead-backend, revisão da O0-BE-01)** — mudança compatível (só acréscimos):
  - **`getSessionBoard`** (RF-11): o quadro na parede lê `<cwd>/docs/techlead/status.md` da sessão. Sem esse método o
    renderer não teria como mostrar onda e tarefas.
  - **`getAgentReport`** (RF-12): relatório final do agente, do arquivo em `<cwd>/docs/techlead/relatorios/` quando o main
    consegue associá-lo ao agente, ou do `last_assistant_message` do `SubagentStop` (`source` diz qual).
  - Os dois devolvem `SessionDocument` (`relativePath` relativo à pasta da sessão ou `null`, `markdown` ≤ 64 KiB já mascarado,
    `truncated`, `updatedAt`) ou `{ outcome: "unavailable", reason }`. O main só lê os caminhos do SR-045 (até 1 MiB).
- **1.0 (2026-10-27)** — versão inicial (O0-BE-01.2). Decisões em relação ao briefing:
  - **Sem `bypassPermissions`** (REC-10): os modos são os do `PermissionMode` do `sdk.d.ts` 0.3.310 (`default`, `acceptEdits`,
    `bypassPermissions`, `plan`, `dontAsk`, `auto`) **menos** `bypassPermissions`. Não existe campo
    `allowDangerouslySkipPermissions` no contrato.
  - **Pasta por token** (`pickProjectFolder` → `folderToken`): a pasta da sessão hospedada é escolhida no seletor nativo do
    main; o renderer só devolve o token. Um XSS não consegue iniciar sessão numa pasta arbitrária sem interação no diálogo
    nativo (IP-04, SD-09). O main valida a pasta (SR-091) no `pickProjectFolder`.
  - **Interações pendentes por assinatura** (`onInteractionRequest`/`onInteractionResolved` + `listPendingInteractions`): os
    pedidos do `canUseTool` (cartões de permissão e `AskUserQuestion`) chegam do main ao renderer; o briefing não nomeava esse
    canal, mas ele é necessário para responder (RF-18).
  - **Métricas v0** (`MetricsV0Schema`, `version: 0`): forma provisória; a definição é do lead-dados na O1 e substitui esta
    (com `version: 1`).
  - **Replay**: `ReplaySnapshot.state` é **opaco** (`unknown`) e versionado por `stateVersion`; o schema do estado é do
    `packages/core` (reducer `office-state`, O1).

## Regras do preload que o contrato assume (SR-073 a SR-078)
- **SR-073**: o preload expõe por `contextBridge` **só** o objeto `EscritorioApi`, com exatamente as chaves de
  `IPC_METHOD_NAMES` (o E2E compara chave a chave). Nada de `invoke`/`send`/`on` genéricos, `ipcRenderer`, `MessagePort`,
  `Buffer` ou módulos do Node. Callbacks de assinatura recebem **só o payload** (um argumento, sem `event`/`sender`).
- Canal interno de cada método: `ipcChannel(nome)` = `escritorio:<nome>` (uso exclusivo preload ↔ main).
- **SR-074**: o main rejeita chamada com `senderFrame` nulo ou desligado (`detached`), de origem diferente de
  `app://escritorio` (a do `ESCRITORIO_RENDERER_URL` só em desenvolvimento), de frame que não é o principal ou de um
  `webContents` que não é o da janela principal → `SENDER_REJECTED`, sem executar nada. A origem é refeita como
  `<esquema>://<host>` a partir de `senderFrame.url` (o WHATWG dá `"null"` como origem de `app://`); URL com usuário/senha
  não tem origem.
- **SR-075**: o main valida a entrada com o schema `input` (`.strict()`, campos desconhecidos rejeitados) e o preload valida a
  saída com o schema `output` antes de entregar ao renderer. Limites: strings ≤ 64 KB (`MAX_STRING_LENGTH = 65.536`), texto
  para agente 1–8.000 caracteres (pontos de código, `MAX_MESSAGE_CHARS`), arrays ≤ 1.000 (`MAX_ARRAY_LENGTH`), página ≤ 200
  (`MAX_PAGE_LIMIT`, padrão 50). Entrada inválida → `VALIDATION_FAILED` com `errors[]` (caminho + código), em < 50 ms.
- **SR-076**: métodos com confirmação nativa só têm efeito depois do clique num `dialog` do main (texto montado pelo main,
  botão padrão "Cancelar", sem "não perguntar de novo"). Cancelar **não é erro**: a resposta é `{ outcome: "cancelled" }`.
- **SR-077**: `answerPermission`/`answerQuestion` exigem `requestId` pendente (UUID do `canUseTool`), `toolUseId` e o SHA-256
  da entrada exibida (`inputSha256` do `PendingInteraction`); uso único; o main rejeita pedido expirado/abortado
  (`REQUEST_EXPIRED`), já respondido (`REQUEST_ALREADY_ANSWERED`), hash divergente (`INPUT_HASH_MISMATCH`), janela sem foco
  (`WINDOW_NOT_FOCUSED`) ou cartão com menos de **700 ms** desde que o main o recebeu (`CARD_TOO_RECENT`; conforme SR-077 e o pedido O2-BE-03a §3,
  o main exige ≥ 700 ms de cartão visível). Duas respostas ao mesmo pedido em paralelo: a
  segunda recebe `REQUEST_ALREADY_ANSWERED`. Uma recusa (hash, foco, cartão recente, diálogo cancelado) não consome o
  pedido.
- **SR-078**: o contrato não tem tipos de porta; as mensagens main ↔ `utilityProcess` (host do SDK, servidor de controle) são
  outro contrato (O2), também validado por zod nos dois sentidos.
- **SR-039**: limites de taxa no main, declarados por método (`rateLimit`), em janela deslizante em memória. Acima do
  limite → `RATE_LIMITED`; `concurrency: 1` com outra chamada em andamento → `OPERATION_IN_PROGRESS`. Métodos que declaram
  o **mesmo** objeto de limite dividem a janela ou a trava: `pauseAgent`/`resumeAgent`/`stopAgent`/`stopSession`/
  `setSessionPermissionMode`/`interruptSession` (30/min no app), `answerQuestion`/`answerPermission` (20/10 s por sessão, USO-11) e
  todas as operações "1 por vez" (`pickProjectFolder`, `createHostedSession`, `installHooks`, `uninstallHooks`,
  `setApiKey`, `removeApiKey`, `deleteProject`) se excluem entre si. A janela conta a chamada já validada, antes do
  diálogo nativo. Além disso, **um diálogo nativo por vez**: com um aberto, outro pedido de confirmação ou o seletor de
  pasta → `OPERATION_IN_PROGRESS`.
- **SR-100**: nenhum método devolve a chave da API; só `{ configured: boolean }` (o teste do contrato varre o JSON Schema de
  todas as saídas procurando `apiKey`/`key`/`secret`).
- **IP-08 / RF-04**: eventos e `PendingInteraction.input` saem do main **já mascarados**.
- **Saída validada nos dois lados**: o main valida cada resposta com `resultSchema(spec.output)` antes de enviá-la (falha →
  `INTERNAL_ERROR`, contado por método) e o preload valida de novo (falha → `INTERNAL_ERROR`). Cada push é validado com o
  `payload` da spec e enviado **só** ao `webContents` da janela principal.

## Tabela de métodos
Tipos abaixo em notação resumida; a fonte da verdade é `IPC_CONTRACT`. `Page<T>` = `{ items: T[] (≤ 200), nextCursor: string
| null }`; entrada de página = `{ cursor?: base64url ≤ 512, limit?: 1..200 }`. `AgentRef` = id de agente ou `null` (agente
principal). Métodos sem campos de entrada são chamados sem argumento (`api.getApiKeyStatus()`); os demais recebem um objeto
(`api.listProjects({})`).

### Consulta
| Método | Entrada | Saída | Erros principais | Confirmação nativa | Limite |
|---|---|---|---|---|---|
| `listProjects` | página | `Page<ProjectSummary>` | `VALIDATION_FAILED` | não | — |
| `listSessions` | página + `projectId?`, `status?` | `Page<SessionSummary>` | `VALIDATION_FAILED` | não | — |
| `getSession` (v1.2) | `{ sessionId }` | `SessionSummary` | `SESSION_NOT_FOUND` | não | — |
| `getSessionTimeline` | página + `sessionId`, `from?`, `to?`, `kinds?`, `agentId?` | `Page<NormalizedEvent>` (mascarado) | `SESSION_NOT_FOUND` | não | — |
| `getReplaySnapshots` | página + `sessionId`, `from?`, `to?` | `Page<{ seq, ts, eventId, stateVersion, state }>` | `SESSION_NOT_FOUND` | não | — |
| `getMetrics` (obsoleto) | `{ scope: "project", projectId }` \| `{ scope: "session", sessionId }` \| `{ scope: "agent", sessionId, agentId }` | `MetricsV0` (derivado do v1) | `NOT_FOUND` | não | — |
| `getMetricsV1` (v1.2) | mesma entrada de `getMetrics` | `MetricsV1` (por `scope`, ver "Métricas v1") | `NOT_FOUND` | não | — |
| `getSessionBoard` (v1.1) | `{ sessionId }` | `SessionDocument & { wave?: { current, total } \| null }` (`docs/techlead/status.md`; `wave` v1.2, de um cabeçalho estrito "Onda N de M") \| `{ outcome: "unavailable", reason }` | `SESSION_NOT_FOUND` | não | — |
| `getAgentReport` (v1.1) | `{ sessionId, agentId: AgentRef }` | `SessionDocument & { source: "report_file" \| "last_assistant_message" }` \| `{ outcome: "unavailable", reason }` | `SESSION_NOT_FOUND`, `AGENT_NOT_FOUND` | não | — |
| `getConnectionState` | — | `{ ingest, controlServer, hooks, lastEventAt, pendingEvents?, electronSupport? }` | — | não | — |
| `getMessageStatus` | `{ messageId }` | `{ messageId, status, reason?, updatedAt }` | `NOT_FOUND` | não | — |
| `listPendingInteractions` | `{ sessionId? }` | `{ items: PendingInteraction[] }` | — | não | — |
| `getControlState` (v1.2) | `{ sessionId }` | `{ maxPauseMs, targets: [{ agentId, state: running\|paused\|stopped, pausedUntil, queued }] }` | `HOST_UNAVAILABLE` | não | — |

### Controle (sessões externas e hospedadas)
| Método | Entrada | Saída | Erros principais | Confirmação nativa | Limite |
|---|---|---|---|---|---|
| `sendMessage` | `{ sessionId, agentId: AgentRef, text (1–8.000) }` | `{ messageId, status: queued\|delivered\|unconfirmed\|failed, reason? }` | `SESSION_NOT_FOUND`, `SESSION_NOT_ACTIVE`, `AGENT_NOT_FOUND`, `AGENT_ENDED`, `RATE_LIMITED`, `QUEUE_FULL` (v1.2) | não | 10/min por agente |
| `pauseAgent` | `{ sessionId, agentId }` | `{ status: "paused", maxPauseMs, expiresAt }` | `AGENT_NOT_FOUND`, `RATE_LIMITED` | não | 30/min |
| `resumeAgent` | `{ sessionId, agentId }` | `{ status: "running" }` | `AGENT_NOT_FOUND`, `RATE_LIMITED` | não | 30/min |
| `stopAgent` | `{ sessionId, agentId }` | `{ outcome: stopping\|stopped\|cancelled }` | `AGENT_NOT_FOUND`, `RATE_LIMITED` | **sim** | 30/min |
| `stopSession` | `{ sessionId }` | `{ outcome: stopping\|stopped\|cancelled }` | `SESSION_NOT_FOUND`, `SESSION_NOT_ACTIVE` | **sim** | 30/min |

Status da mensagem (SR-034): `queued` (na fila) → `delivered` (entregue em `additionalContext`/`streamInput`) ou
`unconfirmed` (entregue sem o `tool_use_id` aparecer no spool em 60 s) ou `failed` com `reason` (`agent_ended`,
`session_ended`, `block_too_large`, `cancelled`). Atualizações chegam por `onMessageStatus`.

"Parar" sessão hospedada (REC-11/SR-096): `interrupt({ cancelQueued: true })` + `close()` em até 10 s; `stopped` só depois do
fim confirmado (antes disso `stopping`). Ver spike g4 (`tests/fixtures/spike/sdk/RESULTADOS.md`).

### Sessões hospedadas
| Método | Entrada | Saída | Erros principais | Confirmação nativa | Limite |
|---|---|---|---|---|---|
| `pickProjectFolder` | — | `{ outcome: "picked", folderToken, displayPath, warnings[] }` \| `{ outcome: "cancelled" }` | `FOLDER_NOT_ALLOWED` | não (é o próprio seletor nativo) | 1 por vez |
| `inspectProjectFolder` (v1.2) | `{ folderToken }` | pré-voo mascarado (ver "Pré-voo da pasta") | `NOT_FOUND` (token) | não | — |
| `createHostedSession` | `{ folderToken, access: claude-login\|api-key, permissionMode, description (1–8.000), loadProjectSettings }` | `{ outcome: "created", hostedSessionId, sessionId \| null }` \| cancelado | `NOT_FOUND` (token), `API_KEY_NOT_CONFIGURED`, `PERMISSION_MODE_NOT_ALLOWED`, `FOLDER_NOT_ALLOWED` | **condicional**: `acceptEdits`/`auto` ou `loadProjectSettings: true` (lista o pré-voo do SR-090) | 1 por vez |
| `setSessionPermissionMode` | `{ sessionId, mode }` | `{ outcome: "applied", mode }` \| cancelado | `SESSION_NOT_FOUND`, `SESSION_NOT_ACTIVE` | **condicional**: toda elevação (SR-092), na ordem `plan` < `dontAsk` < `default` < `acceptEdits` < `auto` | 30/min |
| `getHostedSessionInfo` (v1.2) | `{ sessionId }` | `{ hostedSessionId, access, permissionMode, projectSettingsLoaded, state: running\|stopping\|ended, startedAt }` (C-17: também de sessão encerrada depois de reabrir o app, `state: "ended"`) | `SESSION_NOT_FOUND` | não | — |
| `interruptSession` (v1.2) | `{ sessionId }` | `{ outcome: "interrupted" }` (interrompe o turno, não encerra) | `SESSION_NOT_FOUND`, `SESSION_NOT_ACTIVE` | não | 30/min |
| `answerQuestion` | `{ sessionId, requestId, toolUseId, inputSha256, answers: { pergunta: rótulo } (1–4), annotations? }` | `{ outcome: "answered" }` | `REQUEST_NOT_FOUND`, `REQUEST_EXPIRED`, `REQUEST_ALREADY_ANSWERED`, `INPUT_HASH_MISMATCH`, `WINDOW_NOT_FOCUSED`, `CARD_TOO_RECENT` | não | 20/10 s por sessão (compartilhado) |
| `answerPermission` | `{ sessionId, requestId, toolUseId, inputSha256, decision: allow_once\|deny\|allow_session, message? }` | `{ outcome: applied\|cancelled }` | idem `answerQuestion` | **condicional**: `allow_session` (mostra a regra) | 20/10 s por sessão (compartilhado) |

- `permissionMode` ∈ `default` (padrão), `acceptEdits`, `plan`, `dontAsk`, `auto` (`HOSTED_PERMISSION_MODES`); permissivos =
  `acceptEdits`, `auto` (`PERMISSIVE_PERMISSION_MODES`).
- `loadProjectSettings: false` (padrão) = `settingSources: ["user"]` + `strictMcpConfig: true` (REC-08, spike g1/g2).
- `answerQuestion` → `canUseTool` devolve `{ behavior: "allow", updatedInput: { questions: <idênticas>, answers } }` (spike g5).
  `answerPermission` → `allow_once`: `{ behavior: "allow", updatedInput: <idêntico ao exibido> }`; `deny`: `{ behavior: "deny",
  message }`; `allow_session`: o host acrescenta `updatedPermissions: [{ type: "addRules", rules: [{ toolName, ruleContent } de PendingInteraction.sessionRule, sem mascarar e sem scope/target],
  behavior: "allow", destination: "session" }]` (literal `"session"` confirmado no `sdk.d.ts`, spike g6). **O renderer nunca
  envia `updatedPermissions` nem `suggestions`** (SR-093).
- `PendingInteraction` = `{ requestId, toolUseId, sessionId, agentId, kind: permission|question, toolName, input (mascarado),
  inputSha256, questions?, title?, decisionReason?, sessionRule?, createdAt, expiresAt }`; `sessionRule` = `{ toolName,
  ruleContent?, scope? (v1.4: command|domain|read_file|read_folder; USO-05: edit_folder; USO-05-CORR removeu command_prefix), target? (v1.4)
  }`, presente só quando o cartão oferece "aprovar para a sessão" (sem ele, o renderer não mostra o botão). Regras
  montadas pelo host:
  - **Bash/PowerShell (USO-05 + USO-05-CORR, revisão de segurança)**: só o comando **exato** (`command`), nunca prefixo, e
    **só** (allowlist fechada, default-deny) para um programa de leitura pura: `ls`, `cat`, `head`, `tail`, `wc`, `stat`,
    `pwd`, `echo`, `which`, `file`, `du`, `df`, `tree`, `grep`; `Get-Content`, `Get-ChildItem`, `Test-Path`,
    `Get-Location`, `Get-Item`, `Select-String`, `Measure-Object` e seus aliases; `find` sem `-exec`/`-delete`/`-fprint*`,
    `rg` sem `--pre`; `git` só nos subcomandos de leitura `status`/`log`/`diff`/`show`/`branch`/`rev-parse` e sem
    `-c`/`--output`/`--ext-diff`/`--textconv`/`-C`/`--git-dir`... (`command-rules.ts`). **Sem regra** para todo o resto:
    qualquer programa fora da lista (runners `npm`/`pnpm`/`cargo`/`pytest`..., interpretadores, `pip`, `uvx`, `conda`,
    `pre-commit`...), `git` com subcomando de escrita ou flag proibida, comando composto ou com metacaractere (`;`, `&`,
    `|`, `<`, `>`, `$`, crase, parênteses, chaves, colchetes, `*`, `?`, `!`, `#`, `^`, quebra de linha, invisível/bidi,
    aspas abertas; no PowerShell também `@` e as aspas/travessões tipográficos), ou programa chamado por caminho/aspas/
    atribuição. Um prefixo deixaria a chamada seguinte alcançar outro caminho (UNC, dispositivo, provider `HKLM:`/`Env:`/
    `Cert:`) ou uma opção de pager/exec; por isso só o comando exato, e só da allowlist.
  - WebFetch = `domain:<host>`; Read = o arquivo exato, `Read(//c/...)`; Glob/Grep com `path` = a pasta, `Read(//c/.../**)`
    (só leitura).
  - **Write/Edit/MultiEdit/NotebookEdit (USO-05)**: arquivo estritamente dentro da pasta da sessão → `Edit(<pasta>/**)`
    (`edit_folder`), a pasta inteira; o CLI continua perguntando pelos lugares sensíveis dele mesmo com a regra (`.git`,
    `.claude`, `.vscode`, `.idea`, `.husky`, `.cargo`, `.devcontainer`, `.yarn`, `.mvn`, `.config/git`, `.gitconfig`,
    `.bashrc`, `.mcp.json`, `.npmrc`...), e para esses o cartão não oferece regra. Fora da pasta, nunca; pasta da sessão
    que a regra não nomeia literalmente, que contém o perfil ou que fica na configuração do Claude ou no AppData, nunca.
  - Demais ferramentas: sem regra.

### Configurações
| Método | Entrada | Saída | Erros principais | Confirmação nativa | Limite |
|---|---|---|---|---|---|
| `getHooksStatus` | — | `{ state: installed\|not_installed\|outdated\|broken, version \| null, issues[], failures?: { hook, reason, since, lastAt, count }[] (USO-01) }` | — | não | — |
| `installHooks` | — | `{ outcome: "installed", backupCreated, backupFileName? }` \| cancelado | `OPERATION_IN_PROGRESS`, `HOOKS_BINARIES_MISSING` (v1.2), `HOOKS_BINARIES_TAMPERED` (v1.3), `CONFLICT` | **sim** (diff das nossas entradas) | 1 por vez |
| `uninstallHooks` | — | `{ outcome: "uninstalled", backupCreated, backupFileName? }` \| cancelado | `OPERATION_IN_PROGRESS` | **sim** | 1 por vez |
| `getApiKeyStatus` | — | `{ configured: boolean }` | — | não | — |
| `setApiKey` | `{ apiKey (20–512, sem espaços) }` | `{ outcome: "saved", configured: true }` \| cancelado | `ENCRYPTION_UNAVAILABLE` | **sim** | 1 por vez |
| `removeApiKey` | — | `{ outcome: "removed", configured: false, sessionsUsingPreviousKey }` \| cancelado | — | **sim** | 1 por vez |
| `getSoundSettings` | — | `{ muted, volume 0..1, buses? }` (padrão `{ muted: false, volume: 0.6 }`) | — | não | — |
| `setSoundSettings` | `{ muted, volume 0..1, buses?: { ui, cena, ambiente: { enabled, volume 0..1 } } }` | idem | `VALIDATION_FAILED` | não | — |
| `deleteProject` | `{ projectId }` | `{ outcome: "deleted" }` \| cancelado | `NOT_FOUND`, `CONFLICT` (sessão em andamento) | **sim** (nome e tamanho) | 1 por vez |
| `openExternal` (v1.2) | `{ url }` (`https:`, sem usuário/senha, ≤ 2.048) | `{ outcome: "opened" }` \| cancelado | `VALIDATION_FAILED` | **sim** (URL normalizada) | 10/min |

### Assinaturas (cada uma devolve `unsubscribe()`)
| Método | Payload |
|---|---|
| `onEvents` | `{ events: NormalizedEvent[] (≤ 1.000 por push, mascarados) }` |
| `onConnectionState` | `{ ingest, controlServer, hooks, lastEventAt, pendingEvents?, electronSupport? }` — só quando muda |
| `onSessionsChanged` | `{ sessionIds: string[] }` — agrupados a cada 250 ms |
| `onMessageStatus` | `{ messageId, status, reason?, updatedAt }` |
| `onInteractionRequest` | `PendingInteraction` |
| `onInteractionResolved` | `{ requestId, sessionId, outcome: answered\|denied\|expired\|aborted\|session_closed }` |
| `onNotification` | `{ notificationId, kind: needs_you\|wave_done\|error\|delivered, subkind?, sessionId, title, body, systemSound?, createdAt }` |
| `onOpenSession` | `{ sessionId }` — clique numa notificação do Windows abre a sessão pelo **id interno** (SR-087) |
| `onControlNotice` (v1.2) | `ControlNotice` (abaixo) |
| `onControlState` (v1.2) | `{ sessionId, agentId, state: running\|paused\|stopped, pausedUntil }` — depois de pausar/retomar/parar e na liberação automática |

## Comportamento do main (v1.2)

### Roteamento de `sendMessage`
- Sessão **hospedada** (o `sessionId` está na lista do host do SDK) **e** `agentId === null` → `streamInput` do SDK
  (`sessionHost().api.send`): o TechLead recebe a mensagem como turno do usuário.
- Qualquer outro caso (sessão externa, ou um subagente de sessão hospedada) → canal de controle
  (`control().enqueueMessage`): a mensagem entra na fila do alvo e é entregue como `additionalContext` na próxima
  ferramenta dele. Antes, o main confere no banco (melhor esforço): sessão desconhecida → `SESSION_NOT_FOUND`; sessão
  `stopped`/`ended` → `SESSION_NOT_ACTIVE`; agente nunca visto na sessão → `AGENT_NOT_FOUND`. Banco indisponível não
  bloqueia o controle.
- `getMessageStatus` procura o último status conhecido (pushes do controle e do host, até 10.000 mensagens) e depois o
  snapshot do controle (`getState().messages`); senão `NOT_FOUND`.

### Parar
- `stopAgent` → canal de controle (`stop` com `confirmation: "native_dialog"`): os próximos passos do agente são negados.
- **Sessão hospedada (USO-09)**: `pauseAgent`, `resumeAgent` e `stopAgent` vão ao **host** da sessão, não ao canal dos
  hooks (que pode nem existir na sessão). O host segura o agente na próxima chamada de ferramenta, no mesmo ponto em que o
  hook de controle segura uma sessão externa: o callback `PreToolUse` do SDK (registrado pelo host para toda ferramenta,
  inclusive as que não pedem cartão) e o `canUseTool` esperam o fim da pausa (no máximo 565 s, e então libera sozinho:
  `onControlNotice` `pause_auto_released` + `onControlState` `running`, como no canal dos hooks). `stopAgent` de
  subagente nega o pedido pendente dele e todas as próximas chamadas, com "Parado pelo usuário via Abajur."; do agente
  principal = interromper o turno e cancelar as mensagens na fila (ele não retoma sozinho; uma mensagem nova do usuário o
  retoma). C7 continua obrigatório. Sessão hospedada que não está rodando → `SESSION_NOT_ACTIVE`.
- `stopSession` hospedada → `sessionHost().api.stop` (REC-11: `interrupt` + fila cancelada + `close()`; `stopped` só depois do
  fim confirmado).
- **L-20 — `stopSession` externa**: nega os próximos passos de **todos** os agentes da sessão: `stop` no agente principal e em
  cada agente que o banco conhece na sessão (`listAgents`). A sessão continua aberta no Claude Code, mas sem conseguir usar
  ferramentas. Se o principal parou mas algum agente não pôde ser parado (limite de taxa do controle, servidor fora),
  a resposta é `{ outcome: "stopping" }` (parcial); `{ outcome: "stopped" }` quando todos pararam.

### Sessões hospedadas
- `pickProjectFolder`: seletor nativo → `realpath` (resolve junções) → `assessSessionFolder` (SR-091) → token UUIDv7 de
  **uso único** válido por **10 min** (no máximo 16 vivos). `inspectProjectFolder` não consome o token;
  `createHostedSession` consome só quando a sessão começa (cancelar o diálogo ou um erro mantém o token).
- `createHostedSession` envia ao SDK `initialPrompt = "/techlead " + description` (o host não acrescenta o comando); com o
  prefixo, o texto continua limitado a 8.000 caracteres (`VALIDATION_FAILED` em `description`). Confirmação nativa C2
  (`acceptEdits`/`auto`), C4 (`loadProjectSettings: true`, com a lista do pré-voo) ou as duas num diálogo só. Com
  `loadProjectSettings: true`, se algum arquivo de configuração não pôde ser lido por inteiro (`invalid_json`,
  `too_large`, `unreadable`, link) → `FOLDER_NOT_ALLOWED`: o usuário só confirma o que viu. A confirmação é amarrada ao
  `settingsSha256` do pré-voo.
- **L-11 — aprovação de plano**: chega como `PendingInteraction` de `kind: "permission"` com `toolName: "ExitPlanMode"` e o
  texto do plano em `input.plan`. Aprovar = `answerPermission` `allow_once`; **"pedir mudanças" = `deny` + `message`** (o
  texto vai ao agente).
- `answerPermission` com `allow_session`: o main mostra C1 com a regra **montada pelo main/host** (`sessionRule`); sem
  regra → `CONFLICT` (o renderer 1.4 nem mostra o botão nesse caso). Confirmado, repassa `sessionRuleConfirmedByMain:
  true`; se o pedido expirou com o diálogo aberto → `REQUEST_EXPIRED`.
- `setSessionPermissionMode` para um modo permissivo (`acceptEdits`/`auto`) repassa `permissiveConfirmedByMain: true`
  quando houve confirmação agora ou quando é uma descida a partir de um modo ainda mais permissivo já confirmado
  (`auto` → `acceptEdits`).
- **Modo inicial (USO-10)**: com `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` ligado (proteção de credenciais, mantida) o CLI força o
  modo inicial para `default`. Para qualquer outro modo, o host segura o primeiro prompt, aplica o modo com
  `setPermissionMode` (o caminho do "Mudar modo") e só então entrega o prompt; se o `system/init` ainda disser outro modo,
  aplica de novo uma vez.
- **Sem login (USO-08)**: a mensagem do CLI com `error: "authentication_failed"` (sem login, chave recusada) encerra a
  sessão na hora: `status` `ended` com o problema `AUTH_REQUIRED` e `session_end` com `payload.error_code:
  "AUTH_REQUIRED"`. Nada do CLI depois disso vira evento (o aviso em inglês nunca vira fala do TechLead).
- **`getHostedSessionInfo` depois de reabrir o app (C-17)**: o host não conhece mais a sessão; o main lê o primeiro
  `session_start` (`sdk`) dela, que traz `payload.host_session` (id da sessão hospedada, acesso, modo, configurações do
  projeto), e a última troca de modo aplicada (`user_action` `set_permission_mode`, `applied`, `payload.to`), e responde
  com `state: "ended"`. Sessão sem esse dado (de versão anterior, ou externa) → `SESSION_NOT_FOUND`, nunca um palpite.
- **Fechar a janela (USO-03)**: com sessão hospedada em andamento (`running`/`stopping`), o X (e Alt+F4, a barra de
  tarefas) pede a confirmação nativa C13 "Há uma sessão em andamento. Fechar vai encerrá-la." [Fechar] [Cancelar]
  (Cancelar é o padrão). A UX não define bandeja. O `app.quit()` (instalador, desinstalador, testes) e o fim da sessão do
  Windows não esperam a confirmação (`main/close-guard.ts`).

### Pré-voo da pasta (`inspectProjectFolder`, L-19, SR-090)
Lê `.claude/settings.json`, `.claude/settings.local.json` e `.mcp.json` (até 1 MiB cada; link ou não-arquivo →
`not_allowed`, sem ler) e lista os nomes em `.claude/agents/*.md`, `.claude/commands/*.md` e `.claude/skills/*/`. Devolve só:
hooks (evento, `matcher` e comando **mascarados** pelo `redact` do core), servidores MCP (nome + tipo), regras `allow`
(mascaradas), **nomes** das variáveis de `env` (nunca os valores), `defaultMode`, os nomes das extensões, e por arquivo o
`status`, o tamanho e o SHA-256 dos bytes lidos. USO-06: as chaves documentadas que só guardam dados e têm texto
(`model`, `language`...) vão em `otherSettings` (nome + valor mascarado), "Outras configurações" no diálogo C4, e não mais
em `hooks` ("Hooks (rodam comandos)"); uma chave de dados que guarda `command`/`*Helper` em qualquer nível continua em
`hooks`; chave desconhecida, valor grande demais para mostrar e lista cortada continuam reprovando o pré-voo. Cada lista tem no máximo 100 itens (`truncated: true` quando cortou).
`settingsSha256` = SHA-256 do texto `"<relativePath>\n<sha256>\n"` de cada arquivo lido, na ordem acima; `null` sem arquivos.

### Configurações
- `installHooks` sobre uma instalação `broken`/`outdated` **repara** (mesmo método; o diálogo diz "Reparar"/"Atualizar").
  `backupFileName` é só o nome do arquivo de backup, nunca o caminho.
- `installHooks` e `HOOKS_BINARIES_MISSING` (v1.2, P-6): antes do diálogo de confirmação o main confere o `manifest.json` e os
  dois executáveis (`escritorio-hook.exe`, `escritorio-hook-ctl.exe`). Se algum não existe, ou o manifesto está ausente ou
  inválido, devolve `HOOKS_BINARIES_MISSING` (412) **sem abrir o diálogo** e sem tocar no `settings.json`; o mesmo problema
  vem se o `install` falhar por isso. `errors[0]` = `{ path: "hooks", code: "MANIFEST_MISSING" | "EXECUTABLE_MISSING" }`.
  `detail` (PT-BR, sem caminho) muda com o app: empacotado, "reinstale o Abajur"; em desenvolvimento, os comandos
  (`pnpm --filter @escritorio/hooks build:native`, `node packages/hooks/scripts/make-manifest.mjs <pasta> <versão>`, e opcionalmente
  `stage:hooks`) ou a variável `ESCRITORIO_HOOKS_BIN_DIR`. `getHooksStatus` não muda: o mesmo caso é
  `issues: ["executable_missing"]`.
- `installHooks` sobre um executável **adulterado** (hash/tamanho diferente do `manifest.json`; `getHooksStatus` =
  `broken` + `executable_hash_mismatch`; v1.3, QA-210): o "Reparar hooks" **restaura** os dois executáveis e o manifesto a
  partir da cópia que acompanha o app (a pasta de origem, cujo `manifest.json` confere com os arquivos), copiando cada
  arquivo para um temporário e renomeando por cima; confere de novo o manifesto, e só então segue a instalação normal
  (configuração, entrada do manifesto, merge e a verificação pós-escrita do pacote). Termina `installed`. Sem cópia
  utilizável a resposta é **`HOOKS_BINARIES_TAMPERED`** (412, nunca `CONFLICT`), já no `preview` (antes do diálogo) e no
  `install`: `errors[0].code` = `EXECUTABLE_TAMPERED` (não há outra cópia: no app empacotado a cópia do app é a própria
  pasta instalada `resources\hooks`), `SOURCE_TAMPERED` (a cópia do app também não confere) ou
  `REPAIR_VERIFICATION_FAILED` (depois de copiar, ainda não confere); um `MANIFEST_VERIFICATION_FAILED` do pacote vira o
  mesmo problema. `detail` (PT-BR, sem caminho): "Um programa dos hooks foi alterado... Reinstale o Abajur..." (em
  desenvolvimento, com os comandos de build). Falha ao copiar (arquivo em uso) = `INTERNAL_ERROR`
  (`REPAIR_WRITE_FAILED`), sem tocar no `settings.json`. A pasta de origem: empacotado, `staged` e `monorepo` = a própria
  pasta dos executáveis; com `ESCRITORIO_HOOKS_BIN_DIR` (desenvolvimento, E2E) = `apps/desktop/release/resources/hooks`
  quando tem `manifest.json`, senão `packages/hooks/native/target/release`.
  Em desenvolvimento a pasta dos executáveis é, nesta ordem: `ESCRITORIO_HOOKS_BIN_DIR`; `apps/desktop/release/resources/hooks`
  (saída do `stage:hooks`, só se tiver `manifest.json`); `packages/hooks/native/target/release`.
- `getConnectionState`: `ingest`/`lastEventAt`/`pendingEvents` do ingestor; `controlServer: "up"` só com o servidor de
  controle `up` (`starting`, `down` e `pipe_in_use` → `down`); `hooks` é o último status conhecido (lido na abertura, a
  cada 5 min, em `getHooksStatus` e depois de instalar/desinstalar); `electronSupport` vem do main (SR-089);
  `lastErrorCode` (v1.3) é o `lastErrorCode` do ingestor filtrado pela lista fechada `INGEST_ERROR_CODES` (fora dela →
  `null`). Com `disk_low`/`disk_critical` o `ingest` continua `live`/`catching_up`; nos demais costuma vir `stopped`.
- `getSoundSettings`/`setSoundSettings`: um JSON na pasta de configurações do app, gravado de forma atômica; arquivo
  ausente ou inválido = padrão `{ muted: false, volume: 0.6 }`.
- `deleteProject` com uma sessão do projeto em andamento (`active`, `idle`, `waiting_user`, `stopping`) → `CONFLICT`, sem
  diálogo.
- `openExternal` (SR-081): só `https:`, sem usuário/senha, ≤ 2.048 caracteres, sem espaço, `\` ou caractere de controle
  (o parser do WHATWG os descartaria em silêncio). O diálogo mostra a URL normalizada (`URL.href`, host em punycode).
  Com uma allowlist de hosts configurada no main, host fora dela → `VALIDATION_FAILED` (`HOST_NOT_ALLOWED`: a UI oferece
  "copiar link"). A allowlist padrão está vazia (qualquer host `https`, sempre com diálogo) até o lead-seguranca decidir.

### Controle (L-06) e avisos
- `getControlState`: alvos da sessão no snapshot do controle; `stopped` vence `paused`; pausa vencida = `running`.
- `ControlNotice` (união por `kind`, estrita): `pause_auto_released` (`target: { sessionId, agentId }`), `pipe_in_use`,
  `acl_not_applied`, `key_restored`, `state_quarantined`, `server_restarted` e `server_down` (`code`:
  `^[A-Za-z0-9_.:-]{1,64}$` ou `null`); todos com `at` e `message` (texto PT-BR constante, ≤ 200, nunca com dados).

### Trilha (`user_action`) e mensagens do usuário
- **`USER_ACTION_REDACT_VERSION = 'control-api-no-text-v1'`**: `redact_version` dos eventos `user_action` do controle (eles
  nunca carregam texto livre; só ids, códigos e o SHA-256 da mensagem). Nesses eventos `project_dir: null` é preenchido
  pelo **ingestor** por junção com a sessão.
- **Cobertura (v1.3, QA-102, SR-040/IP-07/SD-10)**: toda ação privilegiada deixa **uma** linha na trilha, com ação, alvo,
  horário, desfecho, confirmação e SHA-256 do conteúdo, sem texto. Tabela método → ações em
  `apps/desktop/src/main/ipc/privileged-actions.ts` (`PRIVILEGED_ACTIONS`; os demais métodos ficam em
  `NON_PRIVILEGED_METHODS` com o motivo; o teste `privileged-actions.test.ts` percorre o `IPC_CONTRACT` e falha com um
  método novo sem decisão ou um handler que deixe de gravar):

  | Método | Ação(ões) | Quem grava |
  |---|---|---|
  | `sendMessage` | `message` | sessão hospedada (thread principal): o main; externa: o controle (o main só grava o que não chega a ele: controle fora, sessão/agente recusado) |
  | `pauseAgent` / `resumeAgent` | `pause` / `resume` | o controle (o main grava `failed` com o controle fora) |
  | `stopAgent` | `stop_agent` | o controle depois do diálogo; o main grava diálogo cancelado e controle fora |
  | `stopSession` | `stop_session` | hospedada: o main; externa: o controle depois do diálogo (o main grava cancelado/recusado) |
  | `createHostedSession` | `create_session` | o main (`content_sha256` = hash do prompt inicial; `payload`: `access`, `permission_mode`, `load_project_settings`, `hosted_session_id`, `settings_sha256`) |
  | `setSessionPermissionMode` | `set_permission_mode` | o main (`payload`: `from`, `to`, `elevation`) |
  | `answerPermission` | `approve_once` / `approve_session` / `deny` (pela decisão) | o main (SD-10) |
  | `answerQuestion` | `answer_question` | o main (`payload.answers` = quantas respostas, nunca o texto) |
  | `installHooks` / `uninstallHooks` | `install_hooks` / `uninstall_hooks` | o main (registro local) |
  | `setApiKey` / `removeApiKey` | `set_api_key` / `remove_api_key` | o main (registro local; nunca a chave nem um hash dela) |
  | `deleteProject` | `delete_project` | o main (registro local) |

  Desfechos: `applied` (feito; mensagem hospedada: `queued`/`delivered`/... pelo status do host, `sent` → `queued`),
  `cancelled` (o usuário cancelou o diálogo nativo), `rejected` (validação/precondição recusou: problema 4xx) e `failed`
  (erro: problema 5xx ou exceção). Em erro, `payload.error` = o código do problema. Confirmação: `native_dialog` quando o
  diálogo apareceu (confirmado ou cancelado), `card` nas decisões do cartão (`approve_session` com o diálogo nativo =
  `native_dialog`), `none` nos demais. Recusas do próprio despachante (remetente, validação de entrada, limite de taxa,
  uma-por-vez) não chegam ao handler e não geram linha.
- **SD-10**: decisão de cartão grava `payload.request_id`, `payload.decision`, `tool`, `tool_use_id`, `agent_id` e
  `content_sha256` = o `inputSha256` que o **main guardou** para o pedido (o recebido do host), nunca o que o renderer
  mandou; pedido desconhecido fica só com o `request_id`.
- **Sem sessão** (`install_hooks`, `uninstall_hooks`, `set_api_key`, `remove_api_key`, `delete_project`, e o
  `create_session` cuja sessão ainda não tem id): uma linha em `<dataDir>/audit/app-actions.jsonl` (ver
  `docs/contratos/eventos.md`, "Trilha fora de `events`"). `create_session` com o id da sessão vai ao ingestor com
  `project_dir` = a pasta escolhida.
- O `stop_session` de sessão hospedada leva o horário do pedido de parada (antes do `session_end` que ele causa), para o
  status da sessão terminar `ended` (P-7).
- **L-07**: o texto das mensagens do usuário **não é persistido**; a trilha guarda só o SHA-256 (`content_sha256`). Depois
  de recarregar, a UI mostra "Mensagem enviada" e o status (`getMessageStatus`), não o texto. Decisão final com o
  lead-seguranca.

### Partida: handlers antes da janela (v1.3, QA-212)
- O main registra **todos** os canais `invoke` antes do `loadURL` da janela (`prepareRuntime()` em
  `apps/desktop/src/main/ipc/runtime-electron.ts`, portão em `ipc/ipc-gate.ts`). Uma chamada feita enquanto o runtime ainda
  sobe (banco, ingestor, host) **espera** o despachante, até 30 s, e então passa pelas mesmas checagens (remetente,
  entrada, limites) e recebe a resposta certa. Nunca "No handler registered".
- Sem runtime a tempo (prazo vencido, partida falhou, desligamento, mais de 256 chamadas esperando): `HOST_UNAVAILABLE`
  com `detail` "O app ainda está iniciando; tente de novo em instantes.".
- Log de partida, sem dados: `[boot] ipc_registered +<ms>ms` e `[boot] runtime_ready +<ms>ms` (ou `runtime_failed`),
  em milissegundos desde o início do processo.

### Replay (P-2)
`ReplaySnapshot.seq` = `events.seq` do **último** evento aplicado ao `state` (ordem de ingestão, inteiro único e crescente
por instalação). A ordem canônica da linha do tempo é `(ts, seq)`.

### Métricas v1 (`getMetricsV1`, P-1)
Forma de `docs/dados/metricas.md` §5 (`packages/db/src/metrics/types.ts`) com os **nomes de campo** em camelCase
(`duration_ms` → `durationMs`, `tokens_subtree` → `tokensSubtree`…); chaves de registros são dados e ficam como vieram
(ids de agente, nomes de ferramenta, `kind`s, modelos, ações, tipos de agente, áreas); chaves de `Ranked.detail` também
viram camelCase. União por `scope`, todas com `version: 1`:
- `session`: `sessionId`, `projectDir`, `from`, `to`, `durationMs`, `active`, `asOf`, `events`, `eventsByKind`,
  `eventsBySource`, `agents` (por `agentKey`), `tasks[]`, `waves[]`, `corrections[]`, `reverifications[]`,
  `internalAgents[]`, `unfinishedToolCalls`, `userActions`, `messagesDeliveredRatio`, `totals`, `byModel`, `bottlenecks`
  (`slowestAgents`, `slowestTasks`, `mostCorrected`, `mostErrors`, `mostWaiting`, `largestGaps`, `slowestTools`), `freshness`;
- `project`: `projectId`, `sessions`, `sessionsWithoutMetrics`, `staleSessions`, `firstTs`, `lastTs`, `workMs`, `totals`,
  `waves`, `byAgentType`, `byArea`, `byModel`, `corrections`, `userActions`, `messagesDeliveredRatio`, `bottlenecks`,
  `sessionsList[]`;
- `agent`: os campos de `AgentMetrics` + `sessionId`.
`Tokens` = `{ input, output, cacheCreation, cacheRead, total }`. "Indisponível" é `null`, nunca 0. `durationMs` de agente aberto (`open: true`) é **parcial** (`asOf − start`, igual a `elapsedMs`), não `null`: a tela mostra "em andamento" (metricas.md 1.1, P-8). Listas cortadas em 1.000
(rankings em 100). `MetricsV0` derivado: sessão = totais + um item por agente; agente = ele mesmo; projeto = totais com
`agents: []` (o v1 agrega por tipo, não por agente).

## Erros: RFC 9457
Toda chamada `invoke` resolve para `Result<T>` = `{ ok: true, data: T } | { ok: false, error: Problem }` (o preload nunca
rejeita a Promise por erro de negócio).

```ts
Problem = {
  type: `urn:escritorio:problem:${kebab(code)}`; // ex.: urn:escritorio:problem:rate-limited
  title: string;      // PT-BR, do catálogo
  status: number;     // 400..599
  detail?: string;    // ≤ 1.000, sem caminho absoluto, UNC, file://, stack
  instance?: `urn:escritorio:request:${uuid}`;
  code: ProblemCode;  // SCREAMING_SNAKE_CASE estável
  errors?: { path: string; code: string; message: string }[]; // ≤ 100
}
```
O schema rejeita `detail`/`title`/`errors[].message` com caminho absoluto (`C:\…`, `C:/…`, `\\servidor\…`, `/Users/`,
`/home/`…), `file://` ou linha de stack (`\n    at …`), e qualquer campo extra (como `stack`). `problem(code, extra)` monta um
`Problem` válido a partir do catálogo.

| `code` | `status` | `title` |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Entrada inválida |
| `SENDER_REJECTED` | 403 | Origem da chamada não permitida |
| `NOT_FOUND` | 404 | Não encontrado |
| `SESSION_NOT_FOUND` | 404 | Sessão não encontrada |
| `AGENT_NOT_FOUND` | 404 | Agente não encontrado nesta sessão |
| `REQUEST_NOT_FOUND` | 404 | Pedido não encontrado |
| `CONFLICT` | 409 | Conflito com o estado atual |
| `AGENT_ENDED` | 409 | O agente já encerrou |
| `SESSION_NOT_ACTIVE` | 409 | A sessão não está ativa |
| `REQUEST_ALREADY_ANSWERED` | 409 | Pedido já respondido |
| `INPUT_HASH_MISMATCH` | 409 | A entrada exibida não confere com o pedido |
| `WINDOW_NOT_FOCUSED` | 409 | A janela do app não está em foco |
| `CARD_TOO_RECENT` | 409 | O cartão acabou de aparecer; confira antes de aprovar |
| `OPERATION_IN_PROGRESS` | 409 | Já existe uma operação em andamento |
| `REQUEST_EXPIRED` | 410 | Pedido expirado ou cancelado |
| `API_KEY_NOT_CONFIGURED` | 412 | Chave da API não configurada |
| `AUTH_REQUIRED` (USO-08) | 401 | O Claude Code não está conectado |
| `HOOKS_BINARIES_MISSING` (v1.2) | 412 | Programas dos hooks não encontrados |
| `HOOKS_BINARIES_TAMPERED` (v1.3) | 412 | Os programas dos hooks foram alterados |
| `PAYLOAD_TOO_LARGE` | 413 | Conteúdo grande demais |
| `FOLDER_NOT_ALLOWED` | 422 | Pasta não permitida para sessão hospedada |
| `PERMISSION_MODE_NOT_ALLOWED` | 422 | Modo de permissão não permitido |
| `RATE_LIMITED` | 429 | Muitas ações em pouco tempo |
| `QUEUE_FULL` (v1.2) | 429 | A fila de mensagens deste agente está cheia. |
| `INTERNAL_ERROR` | 500 | Erro interno |
| `ENCRYPTION_UNAVAILABLE` | 503 | Criptografia do sistema indisponível |
| `HOST_UNAVAILABLE` | 503 | Serviço interno indisponível |

## Tipo `EscritorioApi`
Derivado dos schemas (`packages/contracts/src/ipc.ts`):
```ts
import type { EscritorioApi } from '@escritorio/contracts';
// invoke:   (input) => Promise<Result<Output>>   ou () => Promise<Result<Output>> sem campos de entrada
// subscribe: (listener: (payload) => void) => Unsubscribe
```
O frontend implementa um adaptador de fixtures com esse tipo na O1; o preload real (O2) implementa o mesmo tipo e valida as
saídas com `IPC_CONTRACT[nome].output`. `IpcInput<'sendMessage'>` e `IpcOutput<'sendMessage'>` dão os tipos de um método.

## Testes
`pnpm --filter @escritorio/contracts test` cobre, para **cada** método (v1.2: também `ipc-v1-2.test.ts`, com as amostras
v1.1 sem os campos novos continuando válidas, o corpus de URLs do SR-081 e as três formas do `MetricsV1`): entrada e saída válidas, campo extra rejeitado
(entrada e saída), `__proto__` rejeitado, entrada não-objeto; limites (8.000/8.001 caracteres, 64 KB, 1.000 itens, página
200/201, cursor); ausência de `bypassPermissions` e de qualquer saída com a chave; vínculo `requestId` + `toolUseId` +
`inputSha256`; catálogo RFC 9457; e o tipo `EscritorioApi` com `expectTypeOf`.
