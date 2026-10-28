# Tarefa O2-BE-03a.2: processo do host (`worker/`), adaptador do SDK, `canUseTool`, eventos e teste real
Para: backend-async-integracoes | De: lead-backend (#5, retomada) | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: opus (concorrência, segurança, ciclo de vida)

## Contexto
A frente .1 (protocolo, API, manager, fábricas, ponte do main) **já está pronta, testada e commitada** (309 testes verdes, tsc e eslint limpos). Falta o lado de dentro do `utilityProcess`: a pasta `apps/desktop/src/session-host/worker/` **não existe ainda**. É isso que você entrega.

Leia **nesta ordem**:
1. `docs/techlead/tarefas/O2-BE-03a.0-comum.md` (decisões fechadas, proibições, regra do PC do usuário. **Obrigatório**; vale integralmente para você).
2. `docs/techlead/tarefas/O2-BE-03a-lead-backend.md` (briefing do techlead) e `docs/techlead/tarefas/_regras-paralelo.md`.
3. `apps/desktop/src/session-host/README.md` (protocolo, ciclo de vida, "Para a frente O2-BE-03a.2").
4. `apps/desktop/src/session-host/{protocol,options,env,errors,logger,folder-policy,permission-mode,manager,test-support}.ts` (o que você consome; o manager mostra exatamente o que espera do host: `ready`, `ack`, `started`, `status`, o `exited`, o `process.exit`).
5. `docs/techlead/spike-o0-be-01.md` §(f) §(g); `tests/fixtures/spike/sdk/RESULTADOS.md` e os scripts `lib.mjs`, `g4`, `g5`, `g6`, `g7`, `g8`, `f1` (**comportamento real do SDK 0.3.310 é a fonte da verdade**).
6. `packages/contracts/src/{normalize,events,ipc,ids}.ts` (`normalizeSdkMessage`, `normalizeSdkPermissionRequest`, `NormalizedEventSchema`, `PendingInteraction`, `QuestionSchema`, `uuidv7`) e `packages/core/src/redact/index.ts` (`redactNormalizedEvent`, `redactText`, `registerKnownSecret`, `redactEvent`).
7. Threat model `docs/seguranca/threat-model.md`: SR-077, SR-090..SR-102, SD-01..SD-11, REC-08..REC-13.
8. Tipos do SDK: `apps/desktop/node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`, `sdk-tools.d.ts`; implementação `sdk.mjs`.

## Objetivo
Implementar o host que roda dentro do `utilityProcess`: recebe comandos pela porta, conduz **uma** sessão do Agent SDK em streaming input, transforma `canUseTool`/`AskUserQuestion` em interações com id de correlação, normaliza e mascara os eventos, e encerra de forma limpa. Entregar também o **teste de integração real** (login do Claude Code, `haiku`).

## Entregáveis (todos em `apps/desktop/src/session-host/worker/`, com testes `*.test.ts` ao lado)
Sugestão de divisão (pode ajustar se justificar no relatório):
- `entry.ts`: **única** parte que toca `process.parentPort`. Valida o `attach` com `parseAttachMessage`, pega `e.ports[0]`, `port.start()`, responde `ready`, instala o host. Sem lógica de negócio; `process.exit` e `parentPort` injetáveis no núcleo para teste.
- `host.ts` (núcleo, ex.: `createSessionHostWorker(deps)`): recebe `port` (interface `HostPort`/`ParentPortLike` do manager/protocolo), `query` (injetável), `now`, `uuid`, `exit`, `sourceEnv`, `resolveBundled`. Valida **todo** comando com `parseCommand`; erro → `ackFail(extractCmdId(...), ...)`; sucesso → `ackOk(cmdId, data)` com o `data` de `AckDataSchemas[type]`. Estados e mensagens `started`/`status`/`fatal`/`exited` conforme README.
- `input-queue.ts`: fila de entrada em streaming input (AsyncIterable de `SDKUserMessage`). `send` devolve `message_status` (`queued` → `sent`/`failed`/`cancelled`, como em `MessageStatusPayload`), preserva ordem, rejeita texto fora dos limites (já validado), descarta a fila ao `stop`/`interrupt({cancelQueued})`.
- `sdk-adapter.ts`: **isola tudo que é específico do SDK**: chamada de `query()`, `interrupt()`, `close()`, e `interrupt({ cancelQueued: true })`, que é opção **não tipada** no 0.3.310. Teste de contrato contra o `sdk.mjs` instalado (a string/ramo do `cancelQueued` existe) e checagem da capability `interrupt_cancel_queued_v1` vinda do `system/init`; sem a capability, degradar para `interrupt()` simples + descartar a fila local, registrando `log` sem conteúdo.
- `interactions.ts`: o `canUseTool` (ver "Regras de `canUseTool`").
- `event-pipeline.ts`: SDK message → `normalizeSdkMessage` / `normalizeSdkPermissionRequest` → `redactNormalizedEvent` → `NormalizedEventSchema.parse`; descarta inválido com `log` sem conteúdo; dedup por `dedupKey` (conjunto limitado ~10 mil, FIFO); hierarquia (`tool_use_id` do `Agent` → `parent_agent_id` do `agent_start`, mapa limitado); `source: "sdk"`, `event_id` UUIDv7, `usage` com tokens.
- Teste de **integração real** (`worker/host.real.test.ts`): ver abaixo.
- Probe de memória (ver abaixo), registrada no relatório.
- Atualize a seção "Para a frente O2-BE-03a.2" do `README.md` da pasta (só essa seção e uma nova seção "Worker"; o resto é da frente .1).

## Regras de `canUseTool` e interações (comum §10)
- Cada pedido vira `interaction` com `requestId` (o do SDK; se ausente `crypto.randomUUID()`), `toolUseId`, `kind` (`permission` | `question`: `AskUserQuestion` é `question`), `toolName`, `agentId`, `input` **mascarado** (cópia para exibição), `inputSha256` (SHA-256 hex do **JSON canônico** do input original: chaves ordenadas, determinístico), `questions` (via `QuestionSchema`; `previewFormat` é `markdown`), `title`/`decisionReason`, `sessionRule` (montada **pelo host**, nunca de `suggestions` do SDK), `createdAt`, `expiresAt`.
- O input original **nunca** sai do host e nunca vai para log.
- `answer_question` / `answer_permission`: exigem `requestId` pendente + `toolUseId` + `inputSha256` iguais; **uso único** (segunda resposta → erro `CONFLICT`/`SESSION_NOT_ACTIVE` conforme o contrato; escolha e documente); o `updatedInput` devolvido ao SDK é **sempre** o original (no `AskUserQuestion`: `questions` original + `answers`), nunca algo vindo do renderer.
- `allow_session` só com `sessionRuleConfirmedByMain: true` (o protocolo já exige) e envia **somente** `updatedPermissions: [{ type: 'addRules', rules: [<sessionRule>], behavior: 'allow', destination: 'session' }]`. Nunca `suggestions`, nunca `localSettings`/`projectSettings`/`userSettings`. Teste com `suggestions` hostis do SDK que tenham destino `localSettings`: não podem vazar.
- Timeout padrão 30 min (configurável via `interactionTimeoutMs`; testes usam valores curtos) → `deny` com mensagem **fixa** + `interaction_resolved{expired}`. `signal` abortado → `deny` + `aborted`. `stop`/encerramento/saída do iterador → `deny` em todos os pendentes (`session_closed`). Limpar timers sempre (sem handle pendurado que impeça o `exit`).
- `set_permission_mode`: repetir no host a checagem de elevação em relação ao **modo atual** (`validatePermissionMode(raw, { confirmed, current })`); `bypassPermissions` nunca (nem como valor interno); `allowDangerouslySkipPermissions` nunca existe.
- Concorrência: vários `canUseTool` simultâneos (subagentes em paralelo), respostas fora de ordem, resposta chegando depois do timeout, resposta duplicada, `stop` durante interação pendente: **todos testados**.

## Chave de API (SR-100, SR-102)
- Chega no `start` (modo `api-key`), vai **só** para `options.env` (`buildQueryOptions` já faz) e é registrada com `registerKnownSecret`. Depois de montar as opções, **descarte o objeto do comando** (nada de campo de estado, closure de longa vida, log, evento, `Problem`, ack ou exceção contendo a chave).
- Teste com `KEY_CANARY` (de `test-support.ts`): rodar uma sessão simulada que **provoca** erro, eco do canário pelo SDK falso (no texto do assistente, em `stderr`, em mensagem de exceção) e verificar que nenhuma mensagem enviada pela porta e nenhum log contém o canário (nem codificado em base64/JSON).
- `stderr` do SDK: callback `stderr` de `buildQueryOptions` → só `log` com contagem/`code`, nunca o conteúdo cru.

## Parada (comum §13, REC-11, SR-095/096)
`stop` = estado `stopping` + ack `{outcome:'stopping'}` imediato → `deny` nos pendentes → descartar a fila local (`message_status cancelled/failed`) → `interrupt({cancelQueued:true})` pelo adaptador → esperar o fim do iterador até `stopGraceMs` (padrão 10 s) → `close()` → **só então** emitir `status{stopped}` → `exited` → `exit(0)` injetável. Se o iterador não terminar no prazo: `close()` forçado, `status{ended, error}` com `Problem`. Teste com SDK falso que **ignora** o interrupt (trava) e com um que termina na hora. Não pode sobrar `claude.exe` filho: o teste real confere (lista de processos por PID filho do host antes e depois, sem janela, `windowsHide`).
Saída inesperada do iterador/erro do SDK → `fatal{...}` + `status{ended,error}` com `Problem` sem detalhe sensível.

## Regras do PC do usuário (§4.1) para você
- Nenhuma janela: todo `spawn/execFile/fork` seu com `windowsHide: true`. O SDK já usa `windowsHide:!0` internamente nos spawns do `claude.exe` (confirmado em `sdk.mjs`); se usar `spawnClaudeCodeProcess`, repasse `windowsHide: true`. Não abra `BrowserWindow`, navegador nem dev server.
- Vitest sempre `--maxWorkers=4`. Sem medição de fps/GPU.

## Teste de integração real (critério de aceite principal)
`worker/host.real.test.ts`, **fora do caminho padrão** para não gastar a cada `vitest run`: só roda com `ABAJUR_SDK_REAL=1` (use `describe.skipIf`). Eu (lead) rodo com a variável ligada. Roda **dentro do processo do vitest**: núcleo do host + `MessageChannel` de `node:worker_threads` + **manager real** (`createSessionHostManager`) + **API real** (`createSessionHostApi`) + SDK real (`claude-login`, binário embutido, modelo `haiku`). Passos:
1. Pasta sandbox temporária em `os.tmpdir()` (nunca dentro de `~/.claude`, nunca em `Desktop`), `persistSession: false`, `maxTurns` pequeno, `tools` restrita (`['AskUserQuestion','Write']` ou o que for necessário), `projectSettings:{load:false}`, `permissionMode:'default'`.
2. `api.start` com prompt mínimo que faça o modelo (a) chamar `AskUserQuestion` com uma pergunta de múltipla escolha e (b) depois tentar gravar um arquivo na sandbox.
3. O teste responde a pergunta via `api.answerQuestion` (usando `requestId/toolUseId/inputSha256` do evento `interaction`), **nega** a permissão de escrita via `api.answerPermission({decision:'deny'})` e confere que o arquivo **não** foi criado.
4. Confere: eventos normalizados validam em `NormalizedEventSchema`, `source:"sdk"`, `event_id` UUIDv7, tokens de uso presentes, ausência do canário/chave, `apiKeySource` coerente com login (`none`), `started.sessionId` presente.
5. `api.stop` e confere `stopped` + processo/`claude.exe` filho encerrado + sandbox removida.
Custo esperado: centavos. Sem retry em loop (no máximo uma repetição se o modelo não chamar a ferramenta; documente a flakiness). `~/.claude` **só é lido pelo próprio SDK/CLI**; o teste não escreve nada lá.
Opcional (se o tempo permitir e sem janela): variação `api-key` **apenas com SDK falso** (nunca uma chave real).

## Probe de memória
Meça (e registre no relatório) a memória de um host ocioso e de um host com sessão ativa, para justificar "um processo por sessão". Pode ser o script mínimo com `electron.exe` sem janela como o `tests/fixtures/spike/sdk/electron-main.mjs` (sem `BrowserWindow`, `windowsHide`, `app.getAppMetrics()` ou `process.memoryUsage()` do utility), **uma vez**, rápido. Se não for viável sem janela, meça `process.memoryUsage()` do núcleo sob Node e diga claramente que é estimativa. Não deixe processo Electron vivo.

## Critérios de aceite
- [ ] `pnpm --filter @escritorio/desktop exec vitest run src/session-host src/main/session-host-bridge.test.ts --maxWorkers=4` verde (inclui os 309 existentes); com `ABAJUR_SDK_REAL=1` o teste real também passa.
- [ ] `tsc --noEmit` do pacote e `eslint src/session-host src/main/session-host-bridge.ts --max-warnings 0` limpos.
- [ ] `bypassPermissions` recusado no host por teste (start e set_permission_mode, inclusive elevação).
- [ ] Canário da chave ausente de tudo que sai pela porta e do log (teste).
- [ ] Eventos emitidos validam em `NormalizedEventSchema`; dedup e hierarquia testados.
- [ ] `allow_session` só com a flag, só `destination:'session'`, nunca `suggestions`.
- [ ] Timeout/aborto/stop negam pendentes; resposta duplicada/tardia/forjada (hash errado) rejeitada.
- [ ] `stop` só emite `stopped` após o fim do iterador; iterador travado tratado.
- [ ] Nenhum import de `electron` em `worker/` (o `entry.ts` usa só `process.parentPort`, tipado localmente).

## Escopo de arquivos
- **Pode criar/alterar:** `apps/desktop/src/session-host/worker/**` (novo), seção do `README.md` da pasta citada acima, `docs/techlead/relatorios/O2-BE-03a.2-backend-async-integracoes.md`.
- **Pode ajustar com mínimo e justificativa** (são da frente .1, já verdes): `protocol.ts`/`options.ts`/`test-support.ts` só para **adicionar** exports ou corrigir bug real que você prove com teste; liste cada toque no relatório. Não mude comportamento coberto por testes existentes.
- **Não pode:** `apps/desktop/src/main/**` (exceto ler), `src/main/control/**`, `tsdown.config.ts`, `vitest.config.ts`, `scripts/`, `packages/**`, `apps/web/**`, `package.json`, `~/.claude/**`, `pnpm install/add`, `git commit/push`. Se faltar contrato/código de erro, escreva o pedido (o lead consolida) e use `// TODO(contrato)`.

## Entrega
Relatório (formato PROTOCOLO §6) em `docs/techlead/relatorios/O2-BE-03a.2-backend-async-integracoes.md`, com: arquivos, decisões, testes (quantos, o que cobrem), resultado do teste real (custo, duração, flakiness), memória medida, pedidos a outros donos, e qualquer coisa que **não** conseguiu fechar. Resumo curto de volta. Não devolva com processo filho rodando.
