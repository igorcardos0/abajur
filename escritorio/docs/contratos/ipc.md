# Contrato IPC do preload (`window.escritorio`)

| Versão | Data | Dono | Código |
|---|---|---|---|
| 1.1 | 2026-10-27 | lead-backend | `packages/contracts/src/ipc.ts` (`IPC_CONTRACT`, `EscritorioApi`) |

## Changelog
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
- **SR-074**: o main rejeita chamada com `senderFrame` nulo, de origem diferente de `app://<host>` (a do `next dev` só em
  desenvolvimento) ou de frame que não é o principal → `SENDER_REJECTED`.
- **SR-075**: o main valida a entrada com o schema `input` (`.strict()`, campos desconhecidos rejeitados) e o preload valida a
  saída com o schema `output` antes de entregar ao renderer. Limites: strings ≤ 64 KB (`MAX_STRING_LENGTH = 65.536`), texto
  para agente 1–8.000 caracteres (pontos de código, `MAX_MESSAGE_CHARS`), arrays ≤ 1.000 (`MAX_ARRAY_LENGTH`), página ≤ 200
  (`MAX_PAGE_LIMIT`, padrão 50). Entrada inválida → `VALIDATION_FAILED` com `errors[]` (caminho + código), em < 50 ms.
- **SR-076**: métodos com confirmação nativa só têm efeito depois do clique num `dialog` do main (texto montado pelo main,
  botão padrão "Cancelar", sem "não perguntar de novo"). Cancelar **não é erro**: a resposta é `{ outcome: "cancelled" }`.
- **SR-077**: `answerPermission`/`answerQuestion` exigem `requestId` pendente (UUID do `canUseTool`), `toolUseId` e o SHA-256
  da entrada exibida (`inputSha256` do `PendingInteraction`); uso único; o main rejeita pedido expirado/abortado
  (`REQUEST_EXPIRED`), já respondido (`REQUEST_ALREADY_ANSWERED`), hash divergente (`INPUT_HASH_MISMATCH`), janela sem foco
  (`WINDOW_NOT_FOCUSED`) ou cartão visível há < 700 ms (`CARD_TOO_RECENT`).
- **SR-078**: o contrato não tem tipos de porta; as mensagens main ↔ `utilityProcess` (host do SDK, servidor de controle) são
  outro contrato (O2), também validado por zod nos dois sentidos.
- **SR-039**: limites de taxa no main, declarados por método (`rateLimit`). Acima do limite → `RATE_LIMITED`.
- **SR-100**: nenhum método devolve a chave da API; só `{ configured: boolean }` (o teste do contrato varre o JSON Schema de
  todas as saídas procurando `apiKey`/`key`/`secret`).
- **IP-08 / RF-04**: eventos e `PendingInteraction.input` saem do main **já mascarados**.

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
| `getSessionTimeline` | página + `sessionId`, `from?`, `to?`, `kinds?`, `agentId?` | `Page<NormalizedEvent>` (mascarado) | `SESSION_NOT_FOUND` | não | — |
| `getReplaySnapshots` | página + `sessionId`, `from?`, `to?` | `Page<{ seq, ts, eventId, stateVersion, state }>` | `SESSION_NOT_FOUND` | não | — |
| `getMetrics` | `{ scope: "project", projectId }` \| `{ scope: "session", sessionId }` \| `{ scope: "agent", sessionId, agentId }` | `MetricsV0` | `NOT_FOUND` | não | — |
| `getSessionBoard` (v1.1) | `{ sessionId }` | `SessionDocument` (`docs/techlead/status.md`) \| `{ outcome: "unavailable", reason }` | `SESSION_NOT_FOUND` | não | — |
| `getAgentReport` (v1.1) | `{ sessionId, agentId: AgentRef }` | `SessionDocument & { source: "report_file" \| "last_assistant_message" }` \| `{ outcome: "unavailable", reason }` | `SESSION_NOT_FOUND`, `AGENT_NOT_FOUND` | não | — |
| `getConnectionState` | — | `{ ingest, controlServer, hooks, lastEventAt }` | — | não | — |
| `getMessageStatus` | `{ messageId }` | `{ messageId, status, reason?, updatedAt }` | `NOT_FOUND` | não | — |
| `listPendingInteractions` | `{ sessionId? }` | `{ items: PendingInteraction[] }` | — | não | — |

### Controle (sessões externas e hospedadas)
| Método | Entrada | Saída | Erros principais | Confirmação nativa | Limite |
|---|---|---|---|---|---|
| `sendMessage` | `{ sessionId, agentId: AgentRef, text (1–8.000) }` | `{ messageId, status: queued\|delivered\|unconfirmed\|failed, reason? }` | `SESSION_NOT_FOUND`, `AGENT_NOT_FOUND`, `AGENT_ENDED`, `RATE_LIMITED` | não | 10/min por agente |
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
| `createHostedSession` | `{ folderToken, access: claude-login\|api-key, permissionMode, description (1–8.000), loadProjectSettings }` | `{ outcome: "created", hostedSessionId, sessionId \| null }` \| cancelado | `NOT_FOUND` (token), `API_KEY_NOT_CONFIGURED`, `PERMISSION_MODE_NOT_ALLOWED`, `FOLDER_NOT_ALLOWED` | **condicional**: `acceptEdits`/`auto` ou `loadProjectSettings: true` (lista o pré-voo do SR-090) | 1 por vez |
| `setSessionPermissionMode` | `{ sessionId, mode }` | `{ outcome: "applied", mode }` \| cancelado | `SESSION_NOT_ACTIVE` | **condicional**: toda elevação (SR-092) | 30/min |
| `answerQuestion` | `{ sessionId, requestId, toolUseId, inputSha256, answers: { pergunta: rótulo } (1–4), annotations? }` | `{ outcome: "answered" }` | `REQUEST_NOT_FOUND`, `REQUEST_EXPIRED`, `REQUEST_ALREADY_ANSWERED`, `INPUT_HASH_MISMATCH`, `WINDOW_NOT_FOCUSED`, `CARD_TOO_RECENT` | não | 5/10 s por sessão |
| `answerPermission` | `{ sessionId, requestId, toolUseId, inputSha256, decision: allow_once\|deny\|allow_session, message? }` | `{ outcome: applied\|cancelled }` | idem `answerQuestion` | **condicional**: `allow_session` (mostra a regra) | 5/10 s por sessão |

- `permissionMode` ∈ `default` (padrão), `acceptEdits`, `plan`, `dontAsk`, `auto` (`HOSTED_PERMISSION_MODES`); permissivos =
  `acceptEdits`, `auto` (`PERMISSIVE_PERMISSION_MODES`).
- `loadProjectSettings: false` (padrão) = `settingSources: ["user"]` + `strictMcpConfig: true` (REC-08, spike g1/g2).
- `answerQuestion` → `canUseTool` devolve `{ behavior: "allow", updatedInput: { questions: <idênticas>, answers } }` (spike g5).
  `answerPermission` → `allow_once`: `{ behavior: "allow", updatedInput: <idêntico ao exibido> }`; `deny`: `{ behavior: "deny",
  message }`; `allow_session`: o main acrescenta `updatedPermissions: [{ type: "addRules", rules: [PendingInteraction.sessionRule],
  behavior: "allow", destination: "session" }]` (literal `"session"` confirmado no `sdk.d.ts`, spike g6). **O renderer nunca
  envia `updatedPermissions` nem `suggestions`** (SR-093).
- `PendingInteraction` = `{ requestId, toolUseId, sessionId, agentId, kind: permission|question, toolName, input (mascarado),
  inputSha256, questions?, title?, decisionReason?, sessionRule?, createdAt, expiresAt }`.

### Configurações
| Método | Entrada | Saída | Erros principais | Confirmação nativa | Limite |
|---|---|---|---|---|---|
| `getHooksStatus` | — | `{ state: installed\|not_installed\|outdated\|broken, version \| null, issues[] }` | — | não | — |
| `installHooks` | — | `{ outcome: "installed", backupCreated }` \| cancelado | `OPERATION_IN_PROGRESS` | **sim** (diff das nossas entradas) | 1 por vez |
| `uninstallHooks` | — | `{ outcome: "uninstalled", backupCreated }` \| cancelado | `OPERATION_IN_PROGRESS` | **sim** | 1 por vez |
| `getApiKeyStatus` | — | `{ configured: boolean }` | — | não | — |
| `setApiKey` | `{ apiKey (20–512, sem espaços) }` | `{ outcome: "saved", configured: true }` \| cancelado | `ENCRYPTION_UNAVAILABLE` | **sim** | 1 por vez |
| `removeApiKey` | — | `{ outcome: "removed", configured: false, sessionsUsingPreviousKey }` \| cancelado | — | **sim** | 1 por vez |
| `getSoundSettings` | — | `{ muted, volume 0..1 }` | — | não | — |
| `setSoundSettings` | `{ muted, volume 0..1 }` | idem | `VALIDATION_FAILED` | não | — |
| `deleteProject` | `{ projectId }` | `{ outcome: "deleted" }` \| cancelado | `NOT_FOUND` | **sim** (nome e tamanho) | 1 por vez |

### Assinaturas (cada uma devolve `unsubscribe()`)
| Método | Payload |
|---|---|
| `onEvents` | `{ events: NormalizedEvent[] (≤ 1.000, mascarados) }` |
| `onConnectionState` | `{ ingest, controlServer, hooks, lastEventAt }` |
| `onSessionsChanged` | `{ sessionIds: string[] }` |
| `onMessageStatus` | `{ messageId, status, reason?, updatedAt }` |
| `onInteractionRequest` | `PendingInteraction` |
| `onInteractionResolved` | `{ requestId, sessionId, outcome: answered\|denied\|expired\|aborted\|session_closed }` |
| `onNotification` | `{ notificationId, kind: needs_you\|wave_done\|error\|delivered, sessionId, title, body, createdAt }` |
| `onOpenSession` | `{ sessionId }` — clique numa notificação do Windows abre a sessão pelo **id interno** (SR-087) |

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
| `PAYLOAD_TOO_LARGE` | 413 | Conteúdo grande demais |
| `FOLDER_NOT_ALLOWED` | 422 | Pasta não permitida para sessão hospedada |
| `PERMISSION_MODE_NOT_ALLOWED` | 422 | Modo de permissão não permitido |
| `RATE_LIMITED` | 429 | Muitas ações em pouco tempo |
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
`pnpm --filter @escritorio/contracts test` cobre, para **cada** método: entrada e saída válidas, campo extra rejeitado
(entrada e saída), `__proto__` rejeitado, entrada não-objeto; limites (8.000/8.001 caracteres, 64 KB, 1.000 itens, página
200/201, cursor); ausência de `bypassPermissions` e de qualquer saída com a chave; vínculo `requestId` + `toolUseId` +
`inputSha256`; catálogo RFC 9457; e o tipo `EscritorioApi` com `expectTypeOf`.
