# Tarefa O2-BE-03c.1 — Contratos v1.2, handlers IPC do main e preload tipado
Para: backend-api | De: lead-backend #6 | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: opus | Rodada 1 (em paralelo com a .2)

## Contexto
Leia primeiro `docs/techlead/tarefas/O2-BE-03c._comum.md` (produto, regras, portas, escopos, verificação) e a
tarefa-mãe `docs/techlead/tarefas/O2-BE-03c-lead-backend.md`. Você é a fronteira de segurança entre o renderer e o
main: o renderer é tratado como não confiável (XSS possível). A frente .2 (backend-dados-cache) faz ao mesmo tempo o
ingestor e as consultas (`ingest/ports.ts`, `transcripts/ports.ts`); a frente .3 (rodada 2) fará chave da API, hooks,
notificações e a composição do runtime, implementando `secrets/ports.ts`, `hooks-config/ports.ts` e
`notifications/ports.ts`. Você programa contra essas portas com fakes nos testes.

## Objetivo
Contrato IPC v1.2 publicado (compatível) e **todos** os métodos de `IPC_CONTRACT` com handler no main e exposição tipada
no preload, com validação zod, erros RFC 9457, checagem do sender, limites de taxa e confirmação nativa.

## Entregáveis

### A. Contratos v1.2 (`packages/contracts/**`, `docs/contratos/**`) — faça isto primeiro
Mudança **compatível**: só acréscimos; campo novo em saída já existente é `.optional()` (os consumidores atuais, como o
adaptador de fixtures de `apps/web`, continuam produzindo saídas válidas); nenhum input existente fica mais restrito.
**Não altere** os inputs de `answerPermission`/`answerQuestion` (o host do SDK reusa os shapes deles).
1. `ControlNoticeSchema` (união por `kind`, estrita) exatamente como `docs/techlead/pedidos/O2-BE-03b.md` §2.1, mais a
   assinatura `onControlNotice`.
2. L-06 (estado de controle depois de recarregar): `getControlState({ sessionId })` →
   `{ maxPauseMs, targets: [{ agentId: AgentRef, state: 'running'|'paused'|'stopped', pausedUntil: Timestamp|null, queued: int }] }`
   e a assinatura `onControlState` (`{ sessionId, agentId, state, pausedUntil }`). Fonte: `ControlApi.getState().targets`
   (`control/domain/control-state.ts`, `TargetView`).
3. `QUEUE_FULL` no `PROBLEM_CATALOG` (429, "A fila de mensagens deste agente está cheia."), possível em `sendMessage`
   (pedido O2-BE-03b §2.3; a mudança no domínio do controle fica como pedido, não é sua).
4. `USER_ACTION_REDACT_VERSION = 'control-api-no-text-v1'` exportado dos contratos (o valor que o controle já grava) e a
   regra documentada: em `user_action`, `project_dir: null` é preenchido pelo ingestor por junção com a sessão (§2.2).
5. `MetricsV1Schema` (P-1 de `docs/techlead/pedidos/O1-DA-01.md`): a forma de `packages/db/src/metrics/types.ts`
   (`MetricsV1`, `ProjectMetrics`, `SessionMetrics`, `AgentMetrics`, `TaskMetrics`, `WaveMetrics`, `SessionBottlenecks`…)
   convertida campo a campo para camelCase, `version: z.literal(1)`, união discriminada por `scope`; `Tokens` com `total`.
   Novo método **`getMetricsV1`** (mesmo input de `getMetrics`). `getMetrics` continua devolvendo `MetricsV0` (marcado
   como obsoleto na doc); o main deriva o V0 a partir do V1.
6. L-04: `SoundSettingsSchema` ganha `buses?: { ui, cena, ambiente: { enabled: boolean, volume: 0..1 } }`.
7. L-08: `getHostedSessionInfo({ sessionId })` → `{ hostedSessionId, access, permissionMode, projectSettingsLoaded,
   state: 'running'|'stopping'|'ended', startedAt }` ou `SESSION_NOT_FOUND`.
8. L-19: `inspectProjectFolder({ folderToken })` → o que a pasta tem (SR-090), mascarado: em `.claude/settings.json`,
   `.claude/settings.local.json` e `.mcp.json`, os hooks (evento + comando mascarado), os servidores MCP (nome + tipo), as
   regras `allow`, só os **nomes** das variáveis de `env`, o `defaultMode`; os nomes em `.claude/{agents,commands,skills}`;
   o SHA-256 de cada arquivo lido (é o `settingsSha256` que o host exige). Limites de tamanho em tudo.
9. L-10: `interruptSession({ sessionId })` → `{ outcome: 'interrupted' }` (sessão hospedada, sem encerrar).
10. L-02: a saída disponível de `getSessionBoard` ganha `wave?: { current, total } | null`.
11. L-01 e L-17: `SessionSummary` ganha `activeAgentTypes?: string[]` (≤ 33) e `eventCount?: int`.
12. L-03 e L-14: `ConnectionState` ganha `pendingEvents?: int` e `electronSupport?: 'supported' | 'eol'`.
13. L-12: `NotificationPayload` ganha `subkind?` (enum: `permission`, `question`, `plan`, `blocked`, `repeated`,
    `session`, `expired`) e `systemSound?: boolean`.
14. L-21 (pedido O1-FE-01b): `openExternal({ url })` → `{ outcome: 'opened' }`, só `https:`, sem usuário/senha,
    ≤ 2048 caracteres (SR-081).
15. `getSession({ sessionId })` → `SessionSummary` (pedido O1-FE-01b "Buscar uma sessão por id").
16. L-05: saídas de `installHooks`/`uninstallHooks` ganham `backupFileName?: string | null` (só o nome do arquivo, nunca o
    caminho). `installHooks` sobre `broken`/`outdated` = reparar (documentar).
17. Só documentação em `docs/contratos/ipc.md`: L-11 (aprovação de plano = `PendingInteraction` de `ExitPlanMode` com o
    texto em `input.plan`; "pedir mudanças" = `deny` + `message`), L-20 (`stopSession` externa = negar os próximos passos
    de todos os agentes da sessão), L-07 (o texto das mensagens do usuário não é persistido, só o SHA-256; a UI mostra
    "Mensagem enviada" e o status; decisão final com o lead-seguranca), P-2 (`ReplaySnapshot.seq` = `events.seq` do último
    evento aplicado; ordem canônica `(ts, seq)`), roteamento de `sendMessage` (abaixo).
18. `docs/contratos/eventos.md`: rotação do spool (`<sessão>-r<N>.jsonl` a partir de 64 MiB; nome do arquivo = SHA-256
    da sessão; `unknown.jsonl`) e o exemplo com `meta`, conforme `docs/techlead/pedidos/O1-BE-02b.md` §2.
    `docs/contratos/controle-pipe.md`: os ajustes de `docs/techlead/pedidos/O1-BE-02b.md` §1 (dois executáveis,
    `escritorio-hook.json`, nome do pipe derivado, `max_wait_ms` 570 000, `additionalContext` em unidades UTF-16).
19. Versões: `ipc.md` e `eventos.md` 1.1 → 1.2, `controle-pipe.md` +0.1; changelog em cada um; exporte
    `IPC_CONTRACT_VERSION = '1.2'`. Testes novos em `packages/contracts` para cada schema, incluindo **compatibilidade**:
    amostras de saída v1.1 (sem os campos novos) continuam válidas.
20. Compatibilidade com `apps/web`: os métodos novos tornam obrigatórios novos handlers no tipo `Handlers` do adaptador de
    fixtures (`apps/web/src/lib/fixtures/runtime.ts`). Você **não edita** `apps/web`; rode
    `pnpm --filter @escritorio/web typecheck` e liste no relatório exatamente o que quebra (vai para a O2-FE-02).

### B. Handlers IPC (`apps/desktop/src/main/ipc/**`)
Entrada pública: `registerIpc(deps: IpcDeps): IpcRegistration` em `ipc/register.ts` (`dispose()` remove handlers e
assinaturas). `IpcDeps` é seu (exporte-o); no mínimo:
- `ingest: Pick<IngestService, 'queries' | 'getState' | 'onState' | 'onIngested'>` e `documents: SessionDocuments`;
- `control: () => ControlApi | undefined` (de `control/index.ts` `getControlApi`; pode ser `undefined` → `HOST_UNAVAILABLE`);
- `sessionHost: () => SessionHostBridge | undefined` (`session-host-bridge.ts`: `api`, `subscribe`, `list`);
- `apiKey: ApiKeyStore`, `hooks: HooksConfig`, `notifier: Notifier`;
- `electron`: fatia injetável de `ipcMain`, `dialog`, `shell`, `BrowserWindow` (fakes nos testes);
- `getMainWindow(): BrowserWindowLike | null`, `allowedOrigins: readonly string[]` (produção `app://escritorio`; em dev a
  origem de `ESCRITORIO_RENDERER_URL`, ver `src/main/env.ts`), `settingsDir` (pasta para o JSON de sons e do que mais
  precisar persistir), `electronSupport: 'supported' | 'eol'`, `now`, `newId` (UUIDv7).

Regras de todo handler:
- **Sender (SR-074)**: rejeite com `SENDER_REJECTED`, sem executar nada, se `event.senderFrame` for nulo, se o frame não
  for o `mainFrame`, se a origem não estiver em `allowedOrigins` ou se `event.sender` não for o `webContents` da janela
  principal. Teste cada caso.
- **Entrada (SR-075)**: `spec.input.safeParse` estrito; erro → `VALIDATION_FAILED` com `errors[]` (caminho + código,
  mensagem genérica; **nunca** o valor recebido). Métodos sem parâmetro aceitam só `undefined`/`{}`.
- **Saída**: valide com `resultSchema(spec.output)` também no main (falha → `INTERNAL_ERROR`, contado por código).
- **Limites (SR-039)**: aplique o `rateLimit` declarado em cada spec (janela deslizante por agente/sessão/app;
  `concurrency: 1` → `OPERATION_IN_PROGRESS`). Em memória está certo (processo único).
- **Confirmação nativa (REC-13, SR-076)**: `nativeConfirmation: 'always'` sempre, `'conditional'` conforme a nota da spec;
  `dialog.showMessageBox(janela, …)` com botão padrão e `cancelId` = **Cancelar**, `noLink: true`; textos fixos em PT-BR de
  `docs/design/ux/confirmacoes.md`, preenchidos só com dados do main (nome do projeto e tamanho vindos do banco, regra de
  sessão montada pelo main, diff do `HooksConfig.preview`, avisos do pré-voo); cancelou → `{ outcome: 'cancelled' }`.
- **Erros**: nenhuma exceção vaza; `INTERNAL_ERROR` sem stack/caminho; `instance` = `urn:escritorio:request:<uuid>`;
  log só com `{ method, code, durationMs }`.
- **Chave da API (SR-100)**: o valor de `setApiKey` só existe dentro do handler até `apiKey.set`; não entra em log, erro,
  problema, saída ou `errors[]`. Teste **canário**: uma chave falsa única (gere no teste, ex. `sk-ant-api03-CANARY…`)
  passada por `setApiKey` (válida, inválida, cancelada, com `set` falhando) nunca aparece em nada capturado de
  `console.*`, das respostas IPC, dos problemas e dos pushes.

Mapeamento (todo método de `IPC_CONTRACT`; um teste garante que o conjunto de handlers = conjunto de métodos `invoke`):
- Leituras → `deps.ingest.queries` (`SessionRow` → `SessionSummary`; `DbMetricsV1` → `MetricsV1` camelCase e → `MetricsV0`)
  e `deps.documents` (board/relatório).
- `sendMessage`: sessão hospedada (o `sessionId` está em `sessionHost().list()`) **e** `agentId === null` →
  `sessionHost().api.send`; qualquer outro caso → `control().enqueueMessage`. `getMessageStatus` procura no controle
  (`getState().messages`) e nos status vindos do host. Documente no `ipc.md`.
- `pauseAgent`/`resumeAgent`/`stopAgent` → controle. `stopSession`: hospedada → `sessionHost().api.stop` (REC-11);
  externa → `control().stop` no principal e em cada agente ativo da sessão (`queries.listAgents`), conforme L-20.
- `pickProjectFolder`: `dialog.showOpenDialog({ properties: ['openDirectory'] })`, `assessSessionFolder` de
  `session-host/folder-policy.ts` (só importe, não altere), registro de tokens UUIDv7 em memória (uso único, validade de
  10 min) e os avisos. `inspectProjectFolder` e `createHostedSession` aceitam só o token.
- `createHostedSession`: confirmação condicional (modo `acceptEdits`/`auto` ou `loadProjectSettings`, mostrando o
  pré-voo); `access: 'api-key'` sem chave → `API_KEY_NOT_CONFIGURED`; chama `sessionHost().api.start({ cwd, access,
  permissionMode, permissiveConfirmedByMain, projectSettings, initialPrompt })`. O `initialPrompt` é o comando do
  TechLead com a descrição: confira em `apps/desktop/src/session-host/README.md` e no `O2-BE-03a.0-comum.md` se o host já
  monta `/techlead …`; se não, monte `"/techlead " + description` respeitando o limite de 8 000. Guarde
  `hostedSessionId → { loadProjectSettings }` para o `getHostedSessionInfo`.
- `setSessionPermissionMode`: confirmação em toda elevação (SR-092) → `sessionHost().api.setPermissionMode`.
- Interações (RF-18, SR-077): mantenha no main o registro das pendentes a partir de `sessionHost().subscribe` (mensagens
  `interaction` / `interaction_resolved`, ver `session-host/protocol.ts`). `answerQuestion`/`answerPermission` exigem
  `requestId` pendente, `toolUseId` e `inputSha256` iguais aos exibidos, uso único; janela em foco
  (`WINDOW_NOT_FOCUSED`); cartão com pelo menos 750 ms de vida (`CARD_TOO_RECENT`); `allow_session` exige a confirmação
  nativa com a regra montada pelo main e passa `sessionRuleConfirmedByMain: true`.
- `getHooksStatus`/`installHooks`/`uninstallHooks` → `deps.hooks` (`preview` dentro do diálogo).
- `getApiKeyStatus`/`setApiKey`/`removeApiKey` → `deps.apiKey`; `sessionsUsingPreviousKey` = sessões do host em
  `running` com `access: 'api-key'`.
- `getSoundSettings`/`setSoundSettings`: JSON em `settingsDir`, escrita atômica, padrão `{ muted: false, volume: 0.6 }`.
- `deleteProject`: confirmação sempre, com `queries.getProjectDeletionInfo` → `queries.deleteProject`.
- `getConnectionState`: `ingest.getState()` (+ `pendingEvents`), `control().getState().server` (`up` → `up`, o resto →
  `down`), estado dos hooks (cache, atualizado na abertura, depois de instalar/desinstalar e a cada 5 min),
  `electronSupport`.
- `getControlState`, `getHostedSessionInfo`, `interruptSession`, `openExternal` (`shell.openExternal` depois da
  validação), `getMetricsV1`, `getSession`.

Pushes (`ipc/push.ts`): cada payload é validado com o `payload` da spec e enviado **só** para o `webContents` da janela
principal (se existir e não estiver destruída), no canal `ipcChannel(nome)`. Ligue dentro do `registerIpc`:
`onEvents` (de `ingest.onIngested`, em pedaços ≤ 1 000), `onSessionsChanged` (ids, agrupados a cada 250 ms),
`onConnectionState` (quando muda), `onMessageStatus` (controle `message_status` + host `message_status`),
`onInteractionRequest`/`onInteractionResolved` (host), `onControlNotice`/`onControlState` (controle `notice`; estado
derivado depois de pause/resume/stop e da liberação automática), `onNotification`/`onOpenSession` (`deps.notifier`).
O encaminhamento de eventos do host e do `user_action` do controle **para o ingestor** não é seu (composição, frente .3).

### C. Preload (`apps/desktop/src/preload/**`)
- `window.escritorio` por `contextBridge.exposeInMainWorld`, com **exatamente** as chaves de `IPC_METHOD_NAMES`
  (SR-073), objeto congelado, sem `ipcRenderer`, `invoke`/`send`/`on` genéricos, `Buffer` nem nada do Node.
- `invoke`: `ipcRenderer.invoke(ipcChannel(m), input)` e validação da resposta com `resultSchema(spec.output)` (inválida →
  `{ ok: false, error: INTERNAL_ERROR }`). Métodos sem parâmetro não recebem argumento.
- Assinaturas: o listener recebe **só** o payload validado (um argumento, sem `event`); devolvem a função de cancelar.
- Mantenha o marcador `escritorioShell` (o smoke da infra o usa).
- O preload é CommonJS com sandbox: só `electron` pode sobrar como import no bundle. Garanta que o que você importa de
  `@escritorio/contracts` não puxa `node:*`; verifique com `pnpm --filter @escritorio/desktop exec tsdown` e uma busca
  por `require(` no `dist/preload/index.cjs` (só `electron`). Não rode o `build` completo.

## Critérios de aceite
- [ ] `pnpm --filter @escritorio/contracts test`, `typecheck` e `lint` verdes; docs com versão e changelog.
- [ ] Todo método `invoke` de `IPC_CONTRACT` tem handler e teste; o conjunto é checado por teste (não por lista à mão).
- [ ] Sender rejeitado (frame nulo, subframe, outra origem, outro `webContents`) em teste, sem executar o handler.
- [ ] Canário da chave da API ausente de logs, IPC, erros e pushes.
- [ ] Confirmação nativa: cancelar não executa nada; confirmar executa uma vez; botão padrão = Cancelar.
- [ ] Preload expõe exatamente `IPC_METHOD_NAMES`, valida saídas e não vaza `event`; bundle sem `require` além de `electron`.
- [ ] `pnpm --filter @escritorio/desktop typecheck`, `lint` e `exec vitest run src/main/ipc src/preload --maxWorkers=4` verdes.

## Escopo de arquivos
- Pode criar/alterar: `packages/contracts/**`, `docs/contratos/**`, `apps/desktop/src/main/ipc/**` (menos
  `ipc/runtime*.ts` e `ipc/e2e/**`), `apps/desktop/src/preload/**`, seu relatório.
- Não pode alterar: o resto (lista em `_comum.md` §4), incluindo as portas `*/ports.ts` e `src/main/index.ts`.

## Entradas
- `packages/contracts/src/ipc.ts`, `events.ts`, `json.ts`; `docs/contratos/ipc.md`, `eventos.md`, `controle-pipe.md`.
- `docs/techlead/pedidos/O2-BE-03b.md` (§2), `O1-DA-01.md` (P-1, P-2), `O1-BE-02b.md` (§1, §2), `O1-FE-01b.md`.
- Lacunas L-01 a L-21: `docs/techlead/relatorios/O0-DS-01.3-design-ux-ui.md` (tabela) e `O1-FE-01b.md`.
- Threat model §4.5 e §5.1 (SR-036, SR-039, SR-040, SR-073 a SR-078, SR-081, SR-087, SR-090 a SR-101).
- UX: `docs/design/ux/confirmacoes.md`, `configuracoes.md`, `novo-projeto.md`, `console-sessao.md`.
- Código: `src/main/control/index.ts` e `control/api/control-api.ts`; `src/main/session-host-bridge.ts`,
  `src/session-host/api.ts`, `protocol.ts`, `folder-policy.ts`; as portas em `src/main/*/ports.ts`; `src/main/env.ts`.

## Restrições
Electron 45 (Node 24), zod 4, TypeScript estrito. Nada de estado em disco além do `settingsDir`. Nenhum segredo nos
testes além de canários gerados. Use `--maxWorkers=4`.

## Fora de escopo
Ingestor, consultas ao banco, transcripts (frente .2); implementação de chave/hooks/notificações e a composição em
`index.ts` (frente .3); mudanças em `control/**` e `session-host/**` (vão como pedido).

## Entrega
Relatório em `docs/techlead/relatorios/O2-BE-03c.1-backend-api.md` (PROTOCOLO §6) e resumo ao lead.
