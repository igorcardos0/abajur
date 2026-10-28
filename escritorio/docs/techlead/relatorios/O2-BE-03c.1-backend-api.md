STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O2-BE-03c.1 | Agente: backend-api (modelo opus) | Lead: lead-backend #6 | Data: 2026-10-28

Ressalva principal (bloqueia o preload em runtime, não os testes): o bundle `dist/preload/index.cjs` gerado com o
`tsdown.config.ts` atual ainda tem `require("@escritorio/contracts")`, porque a config `preload` não tem
`alwaysBundle: [/^@escritorio\//]` (a `main` tem). Num preload com sandbox esse `require` falha e nada é exposto,
nem o `escritorioShell` do smoke. A correção é de uma linha, no arquivo da infra (pedido 1). Testei a correção com uma
config de rascunho: o bundle fica só com `require("electron")` e nenhum `node:`.

## O que foi feito

### A. Contratos v1.2 (`packages/contracts`), compatíveis
- `IPC_CONTRACT_VERSION = '1.2'`. As mudanças só acrescentam: todo campo novo em saída existente é `.optional()`, nenhum input
  ficou mais restrito e `answerPermission`/`answerQuestion` não mudaram. Um teste confere as chaves dos dois shapes.
- Métodos novos:
  - `getSession`;
  - `getMetricsV1`, com o mesmo input de `getMetrics` (`MetricsInputSchema`);
  - `getControlState`;
  - `inspectProjectFolder`;
  - `getHostedSessionInfo`;
  - `interruptSession`;
  - `openExternal`.
- Assinaturas novas: `onControlNotice` (`ControlNoticeSchema`, estrito, com a lista exata do pedido O2-BE-03b §2.1) e
  `onControlState`.
- Campos opcionais novos:
  - `SessionSummary.activeAgentTypes` (no máximo 33) e `eventCount`;
  - `ConnectionState.pendingEvents` e `electronSupport`;
  - `getSessionBoard.wave` (com `current <= total`; a extensão vale só para o quadro, não para o relatório);
  - `SoundSettings.buses`;
  - `NotificationPayload.subkind` (enum de 7) e `systemSound`;
  - `backupFileName` em `installHooks`/`uninstallHooks`: só nome de arquivo, sem `\`, `/` ou `:`.
- `QUEUE_FULL` (429) entrou no catálogo. `USER_ACTION_REDACT_VERSION = 'control-api-no-text-v1'` é exportado e passa no
  `UserActionEventSchema`.
- `MetricsV1Schema` (`src/metrics-v1.ts`): os campos de `packages/db/src/metrics/types.ts` convertidos um a um para camelCase.
  - É uma união por `scope` (`project`, `session`, `agent`), com `version: 1`.
  - `TokensV1` tem `total`.
  - As chaves de registro são dados: limitadas, nunca `__proto__`/`constructor`/`prototype`, e no máximo 1.000 por registro.
  - `getMetrics` continua devolvendo `MetricsV0`, agora marcado como obsoleto.
- `normalizeExternalUrl` e `ExternalUrlSchema` (SR-081) só aceitam `https:`:
  - sem usuário ou senha, com host, até 2.048 caracteres;
  - sem espaço, `\` ou caractere de controle;
  - o resultado é o `URL.href`, com o host em punycode.
- Testes novos em `ipc-v1-2.test.ts` (65):
  - compatibilidade: as amostras v1.1 sem os campos novos continuam válidas;
  - cada schema novo;
  - um corpus de 33 URLs negadas e 4 aceitas.
- `ipc.test.ts`: acrescentei amostras de todos os métodos novos, `openExternal` na lista de confirmação `always` e ajustei o
  teste do SR-100. O `"key"` do ranking de métricas é dado, não segredo. A regra continua valendo para os outros métodos, e
  `apiKey`/`secret`/`password`/`credential` continuam proibidos em todos.

### Documentação (`docs/contratos`)
- `ipc.md` foi de 1.1 para 1.2, com changelog e as tabelas atualizadas. A seção nova "Comportamento do main (v1.2)" cobre:
  - o roteamento de `sendMessage`;
  - L-20 (`stopSession` externa) e L-11 (plano: `ExitPlanMode`, `input.plan`, "pedir mudanças" = `deny` + `message`);
  - tokens de pasta e o pré-voo;
  - L-07, com a decisão final pendente do lead-seguranca;
  - P-2 (`seq` e a ordem `(ts, seq)`);
  - `USER_ACTION_REDACT_VERSION` e o `project_dir` preenchido pelo ingestor;
  - o agrupamento dos limites de taxa;
  - a trava de 750 ms;
  - a regra "um diálogo nativo por vez";
  - as métricas v1 e a derivação do v0.
- `eventos.md` foi de 1.1 para 1.2, só com documentação:
  - uma seção "Arquivos do spool": pasta do dia em UTC, nome do arquivo, `unknown.jsonl`, rotação `-r<N>` a partir de 64 MiB
    até `-r9999`, e leitura de todos os `*.jsonl` do dia;
  - um exemplo de linha com `meta`.
- `controle-pipe.md` foi de 0.1 para 0.2: dois executáveis (com o JSON do hook de observação), `escritorio-hook.json` estrito
  com `allowed_server_images`, nome do pipe derivado do SID, `max_wait_ms` de 570 000 e o teto de 9.000 unidades UTF-16.

### B. Handlers IPC (`apps/desktop/src/main/ipc/**`)
- A entrada é `registerIpc(deps: IpcDeps): IpcRegistration` (`register.ts`), que exporta `IpcDeps`. `dispose()` remove os
  handlers, as assinaturas e os timers, e pode ser chamado mais de uma vez. `stats()` devolve as contagens por código.
- O dispatcher único segue esta ordem:
  1. sender (SR-074);
  2. entrada `safeParse` estrita (SR-075);
  3. limite de taxa ou trava (SR-039);
  4. handler, com a confirmação nativa dentro;
  5. saída validada com `resultSchema(spec.output)`.
- Os erros seguem a RFC 9457: `instance` = `urn:escritorio:request:<uuid>`, e todo problema vindo de uma dependência é
  validado de novo. `errors[]` traz só o caminho, com segmentos de chave de registro trocados por `*`, mais o código e uma
  mensagem genérica, nunca o valor. Uma exceção vira `INTERNAL_ERROR` sem stack. O log registra só
  `{ method, code, durationMs }`.
- O sender é rejeitado quando:
  - `senderFrame` é nulo, está `detached` ou o getter lança erro;
  - o frame não é o `mainFrame` (comparo processId e routingId);
  - a origem não está em `allowedOrigins`. A origem é refeita como `<esquema>://<host>`, porque o WHATWG dá `"null"` para
    `app://`; URL com credencial é rejeitada;
  - o `event.sender` não é o `webContents` da janela principal, ou a janela foi destruída.
- Limites: métodos que declaram o mesmo objeto `RateLimit` dividem a janela ou a trava. Assim, pause/resume/stop dividem
  30/min e os "1 por vez" se excluem entre si. Além disso, só um diálogo nativo fica aberto por vez (confirmações e seletor
  de pasta), o que impede um XSS de empilhar diálogos.
- Confirmação nativa: `showMessageBox(janela, …)` com os botões `[ação, Cancelar]`, `defaultId = cancelId = 1` e `noLink`.
  Os textos C1 a C12 de `confirmacoes.md` são preenchidos só com dados do main; caracteres de controle, bidi e largura zero
  viram `⟨U+…⟩`, e há os cortes de 60, 80 e 10. Se o diálogo falha ou não há janela, conta como cancelado.
- Mapeamento (todos os 36 métodos `invoke`):
  - leituras vêm de `queries`/`documents`;
  - `SessionRow` vira `SessionSummary`;
  - `DbMetricsV1` vira `MetricsV1` (camelCase, listas cortadas para continuar válidas) e daí `MetricsV0`.
- `sendMessage`: sessão hospedada com agente principal vai para `host.api.send`; o resto vai para `control.enqueueMessage`.
  Antes, há uma checagem de melhor esforço no banco (`SESSION_NOT_FOUND`, `SESSION_NOT_ACTIVE`, `AGENT_NOT_FOUND`).
- Sessões hospedadas:
  - `pickProjectFolder` faz `realpath`, aplica `assessSessionFolder` e emite um token UUIDv7 de uso único, válido por 10 min
    (no máximo 16 vivos), além dos avisos;
  - `createHostedSession` monta `"/techlead " + description` (o host não acrescenta nada), com no máximo 8.000 caracteres;
  - C2/C4 (ou os dois num diálogo só) mostram o pré-voo, e `settingsSha256` vai para o host;
  - `API_KEY_NOT_CONFIGURED` quando falta a chave;
  - o token só é consumido quando a sessão começa;
  - o main guarda `hostedSessionId → { loadProjectSettings, cwd }`.
- Interações (SR-077):
  - um registro alimentado por `sessionHost().subscribe`;
  - `requestId` pendente, mais `toolUseId` e `inputSha256` iguais aos exibidos;
  - uso único, inclusive contra duas respostas em paralelo;
  - expiração, `WINDOW_NOT_FOCUSED` e `CARD_TOO_RECENT` abaixo de 750 ms;
  - `allow_session` mostra C1 com a `sessionRule` do host e repassa `sessionRuleConfirmedByMain: true`;
  - um pedido que expira com o diálogo aberto dá `REQUEST_EXPIRED`;
  - quando a sessão sai, os pedidos dela viram `session_closed`.
- Pushes (`push.ts`): cada payload é validado e enviado só para o `webContents` da janela principal.
  - `onEvents` vai em pedaços de no máximo 1.000;
  - `onSessionsChanged` é agrupado a cada 250 ms;
  - `onConnectionState` só sai quando muda (poll de 2 s; hooks a cada 5 min e depois de instalar/desinstalar);
  - `onControlNotice`/`onControlState` saem depois de pause/resume/stop e da liberação automática;
  - `onMessageStatus` vem do controle e do host;
  - `onInteractionRequest`/`Resolved`;
  - `onNotification`/`onOpenSession` são validados, e um `subkind` desconhecido é descartado;
  - o controle e o host que só aparecem depois do registro são ligados pelo poll.
- `electron-compat.ts` prova em compilação que `ipcMain`, `dialog`, `shell`, `BrowserWindow` e `IpcMainInvokeEvent` reais
  satisfazem as fatias de `types.ts`. Testei o mecanismo forçando um caso falso: o tsc acusa o erro.

### C. Preload (`apps/desktop/src/preload/**`)
- `api.ts` traz `createEscritorioApi(ipcRenderer)`:
  - as chaves são exatamente as de `IPC_METHOD_NAMES`, e o objeto é congelado;
  - `invoke` valida a resposta com `resultSchema`; resposta inválida ou `invoke` rejeitado viram `INTERNAL_ERROR`;
  - métodos sem parâmetro não recebem argumento, mesmo que a página passe um;
  - assinaturas entregam só o payload validado (um argumento, sem `event`) e devolvem a função de cancelar, que é idempotente;
  - um listener que lança erro não derruba o canal.
- `index.ts` expõe `escritorioShell`, mantido, e `escritorio`. Nada de `ipcRenderer` nem de API genérica.

## Arquivos
- alterado: `packages/contracts/src/ipc.ts`: contrato v1.2.
- criado: `packages/contracts/src/metrics-v1.ts`: `MetricsV1Schema`.
- alterado: `packages/contracts/src/index.ts`: exporta `metrics-v1`.
- alterado: `packages/contracts/src/ipc.test.ts`: amostras dos métodos novos e ajuste do SR-100.
- criado: `packages/contracts/src/ipc-v1-2.test.ts`: testes da v1.2 e de compatibilidade.
- criado: `packages/contracts/src/metrics-v1.test-fixtures.ts`: amostras de MetricsV1.
- alterado: `docs/contratos/ipc.md` (1.2), `docs/contratos/eventos.md` (1.2), `docs/contratos/controle-pipe.md` (0.2).
- criado: `apps/desktop/src/main/ipc/`:
  - `register.ts`: entrada pública e dispatcher;
  - `types.ts`: `IpcDeps` e as fatias do Electron;
  - `context.ts`: estado compartilhado e rótulos dos diálogos;
  - `handler-types.ts`;
  - `handlers.ts`, `handlers-data.ts`, `handlers-control.ts`, `handlers-hosted.ts`, `handlers-settings.ts`;
  - `sender.ts`: SR-074;
  - `errors.ts`: RFC 9457;
  - `limits.ts`: SR-039;
  - `confirm.ts`: REC-13;
  - `texts.ts`: catálogo C1 a C12 e o texto de `openExternal`;
  - `interactions.ts`: SR-077;
  - `folders.ts`: tokens e pré-voo SR-090;
  - `sound-settings.ts`, `mappers.ts`, `push.ts`, `node-fs.ts`, `electron-compat.ts`;
  - `test-support.ts`, `mappers.test-fixtures.ts`;
  - os testes `register`, `handlers`, `interactions`, `push`, `api-key-canary`, `confirm`, `folders`, `sound-settings`,
    `sender` e `mappers` (`.test.ts`).
- criado: `apps/desktop/src/preload/api.ts`, `apps/desktop/src/preload/api.test.ts`.
- alterado: `apps/desktop/src/preload/index.ts`.
- Nenhuma porta `*/ports.ts` foi alterada. Também não toquei em `index.ts` do main, `control/**`, `session-host/**`,
  `apps/web/**`, `~/.claude` nem `package.json`.

## Verificação (evidência)
- `pnpm --filter @escritorio/contracts test`: saída 0, 8 arquivos e 545 testes. Antes eram 7 arquivos e 450 testes.
- `pnpm --filter @escritorio/contracts typecheck`: saída 0. `pnpm --filter @escritorio/contracts lint`: saída 0.
- `pnpm --filter @escritorio/desktop typecheck`: saída 0 (`tsc --noEmit && tsc --noEmit -p scripts`).
- `pnpm --filter @escritorio/desktop lint`: saída 0.
- `pnpm --filter @escritorio/desktop exec vitest run src/main/ipc src/preload --maxWorkers=4`: saída 0, 11 arquivos e 135 testes,
  em 2,0 s.
- Regressão de quem consome os contratos:
  `vitest run src/session-host src/main/control/{api,domain,protocol} src/main/session-host-bridge.test.ts --maxWorkers=4`
  deu 25 arquivos, 576 testes e 1 pulado (que já era pulado antes). Os processos desses testes são fakes; não abri nenhum
  processo real.
- `npx prettier --check` nos arquivos de código do escopo: ok. A pasta `docs/**` está no `.prettierignore`.
- `pnpm --filter @escritorio/desktop exec tsdown`: saída 0, mas `dist/preload/index.cjs` tem `require("@escritorio/contracts")`
  e `require("electron")`. Com a config de rascunho
  `C:\Users\igord\AppData\Local\Temp\claude\C--Users-igord-Desktop-AGENTES\5113c7d8-1c77-4ca6-85c3-79f482003985\scratchpad\preload-check.config.mjs`,
  que é a do repo mais `alwaysBundle`, o resultado tem só `require("electron")`, 0 `node:` e 256 KB.
- `pnpm --filter @escritorio/web typecheck`:
  - na primeira execução, logo depois dos contratos, só quebrou
    `src/lib/fixtures/create-api.ts(194,9): TS2740: o tipo 'Handlers' está sem getSession, getMetricsV1, getControlState,
    inspectProjectFolder, getHostedSessionInfo, interruptSession, openExternal` (os 7 métodos novos);
  - numa das execuções apareceram erros em `session-console.test.tsx`, um arquivo que estava sendo editado por outra frente
    na mesma hora e que não tem relação com os contratos;
  - na última execução a saída foi 0, porque o frontend acrescentou `handlers-v12.ts` em paralelo.
- Critérios cobertos por teste:
  - o conjunto de handlers é igual ao conjunto de métodos `invoke` do contrato, derivado da tabela e não de uma lista à mão;
  - a tabela `CASES` do `handlers.test.ts` é tipada por `InvokeMethodName`, então um método sem caso quebra o typecheck;
  - sender: 8 casos mais a janela destruída, sem executar o handler nem abrir diálogo;
  - canário: uma chave `sk-ant-api03-CANARY…` aleatória passada por salvar, cancelar, entradas inválidas, `set` com problema
    limpo, `set` com problema que vaza a chave e `set` lançando erro não aparece em respostas, pushes, diálogos, `console.*`
    nem `stats`;
  - em cada método `always`, cancelar não executa nada e confirmar executa uma vez; o botão padrão é Cancelar.

## Desvios do briefing
- `openExternal` ganhou `nativeConfirmation: 'always'`, a saída `{ outcome: 'cancelled' }` e o limite de 10/min. O SR-081
  exige o diálogo com a URL normalizada. O briefing pedia só `{ outcome: 'opened' }`, e o frontend já seguiu a forma nova.
- O pré-voo devolve `defaultModes`, uma lista por arquivo, em vez de um `defaultMode` único, e um `settingsSha256` agregado
  além do SHA-256 de cada arquivo. O motivo é que o host aceita um único hash, e a regra do agregado está documentada. Com
  `loadProjectSettings` e algum arquivo que não pôde ser lido inteiro, a resposta é `FOLDER_NOT_ALLOWED`, porque o usuário só
  confirma o que viu.
- Na rotação do spool, o nome do arquivo é o próprio `session_id` quando ele é seguro, senão o SHA-256 dele, senão `unknown`.
  Documentei a regra real do `sanitize_session`; o briefing dizia "SHA-256 da sessão".
- `stopSession` externa com algum agente que não parou dá `{ outcome: 'stopping' }`, que é parcial (pedido 2c).
- `MetricsV0` no escopo de projeto vem com `agents: []`, para não inventar números (o v1 agrega por tipo de agente).
- `deleteProject` devolve `CONFLICT` quando o projeto tem sessão em andamento. Isso é conservador e segue o "Momento" do C9.
- `IpcDeps` ganhou membros opcionais além do mínimo: `env`, `knownFolders`, `externalHostAllowlist`, `log`, `warn`, `fs`,
  `connectionPollMs` e `hooksRefreshMs`.
- O IPC não chama `notifier.notifyInteraction`, para não notificar em dobro. Fica para a composição (ver "Pendências").

## Pedidos a outras áreas
1. **lead-infra (bloqueante para runtime)**: em `apps/desktop/tsdown.config.ts`, config `preload`,
   `deps: { neverBundle: ['electron'], alwaysBundle: [/^@escritorio\//], onlyBundle: BUNDLED_PACKAGES }`. Até isso entrar, o
   preload empacotado não carrega, e o smoke do `escritorioShell` falha. O `dist/` atual tem esse bundle quebrado.
2. **Dono do `control/**`** (lead-backend #4):
   - (a) trocar o `ControlNotice`/`ControlNoticeKind` local e o `USER_ACTION_REDACT_VERSION` local pelos de
     `@escritorio/contracts`;
   - (b) o `queue_full` no `ControlState.enqueueMessage` (100 por alvo, 1.000 no total) e o `ControlApiErrorCode` com
     `'queue_full'` mapeado para `QUEUE_FULL`;
   - (c) um `stopSession`/parada em lote no domínio, ou uma isenção do limitador de 30/min nas paradas por agente de um
     `stopSession` já confirmado. Hoje, numa sessão com mais de cerca de 29 agentes, a parada fica parcial.
3. **Frente .2 / lead (portas `ingest/ports.ts`)**: membros opcionais.
   - `DataQueries.getProject({ projectId })`, para o nome do projeto nos diálogos. Hoje uso o nome da pasta de
     `getSessionContext` ou `getProjectDeletionInfo`.
   - `AgentSummary.active` (ou um filtro em `listAgents`), para parar só os agentes ativos no `stopSession` externo. Hoje
     paro todos os agentes conhecidos da sessão.
4. **Host do SDK (lead #5)**, três confirmações:
   - se o host confere de novo o `settingsSha256` quando carrega os settings do projeto (TOCTOU entre o pré-voo e o `start`);
   - se `SessionInfo.permissionMode` é atualizado depois de `setPermissionMode` (a detecção de elevação depende disso);
   - que o host não acrescenta nada ao `initialPrompt` (eu mando `/techlead …`).
5. **Design**:
   - microcopy do diálogo de `openExternal` ("Abrir {host} no navegador?", "Endereço: …", **Abrir no navegador**);
   - os textos de recusa de pasta (`FOLDER_DETAIL` em `handlers-hosted.ts`);
   - o `{app}` usado é "Abajur", mas a janela se chama "Escritório".
6. **lead-seguranca**:
   - a allowlist de hosts do SR-081: hoje vazia, ou seja, qualquer `https`, sempre com diálogo; a configuração existe em
     `IpcDeps.externalHostAllowlist`;
   - a decisão L-07;
   - registrar os 750 ms do main contra os 700 ms do SR-077.
7. **Frontend (O2-FE-02)**:
   - `openExternal` pode devolver `cancelled`;
   - `getMetrics` (v0) no escopo de projeto vem com `agents: []`; a tela deve migrar para `getMetricsV1`;
   - `onConnectionState` só sai quando o estado muda.

## Pendências e riscos
- Para a composição (frente .3):
  - chamar `registerIpc` com `getMainWindow`, `allowedOrigins: [target.origin]`, `settingsDir` (sugiro `userData`),
    `knownFolders: [app.getPath('desktop'), app.getPath('documents')]`, `electronSupport`, `control: getControlApi`,
    `sessionHost` e `env`;
  - chamar `dispose()` antes de fechar;
  - encaminhar ao ingestor os `user_action` do controle e os eventos do host (o IPC não faz isso);
  - chamar `notifier.notifyInteraction` para os cartões do host.
- O dispatcher não vê se um evento já foi mascarado. A garantia IP-08 depende do ingestor (eventos) e do host
  (`PendingInteraction.input`).
- Não rodei o build completo nem abri Electron. Os testes não abrem janela nem processo filho; os arquivos de teste usam
  `mkdtemp(os.tmpdir())` e apagam a pasta no fim.
