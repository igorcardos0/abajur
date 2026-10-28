STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O3-CORR-2.1 | Agente: backend-async-integracoes (opus, sem subagentes)

Ressalva única: falta colar a ligação de 3 linhas no `runtime.ts`. O briefing reserva isso ao lead, e o trecho exato está
na seção 1.4. Sem essa ligação o produtor de `unconfirmed` existe e está testado, mas o app real ainda não o usa.

## O que foi feito

### 1. QA-101 (ALTA): produtor do status `unconfirmed` (RF-15, SR-034, PI-06)

**1.1 `ControlApi.markUnconfirmed(messageId): boolean`** (`control-api.ts`)
- O `message_delivered` do servidor agora guarda `{ sha, target }` num mapa `delivered`, com no máximo
  `MAX_DELIVERED_TRACKED = 10 000` itens e descarte FIFO.
- `markUnconfirmed` tira a mensagem desse mapa e emite, pelo mesmo caminho do `messageStatus()` que o `register.ts` já
  repassa:
  - `message_status` `{ messageId, status: 'unconfirmed', updatedAt }`;
  - um `user_action` `{ action: 'message', outcome: 'unconfirmed', content_sha256 (o da entrega), payload: { message_id } }`,
    sem texto.
- Devolve `false` e não emite nada nestes casos: id desconhecido, mensagem que já não está `delivered` (2ª chamada), id que
  não é string e API descartada.
- **Sem `tool_use_id` no `user_action` `unconfirmed`, de propósito.** O `dedupKey` de um `user_action` com `tool_use_id` é
  `tool|<sessão>|<tool_use_id>|user_action`, a mesma chave do registro `delivered`. O ingestor descartaria o `unconfirmed`
  como duplicata. Os dois registros se ligam pelo `payload.message_id`.
- No `ControlApi` (interface) o método é **opcional**, porque os dublês de outras frentes (`ipc/test-support.ts`,
  `ipc/runtime.test.ts`) implementam a interface. `createControlApi` devolve o novo tipo `ControlApiImpl`, em que o
  método é obrigatório.

**1.2 Novo módulo `control/api/delivery-confirm.ts`: `attachDeliveryConfirmer(options): Unsubscribe`**
- **Opções:** `{ control, ingest, now?, setTimer?, clearTimer?, timeoutMs = 60_000, maxPending = 1000, recentTtlMs = 120_000,
  maxRecentPerSession = 256, maxRecentSessions = 128, warn? }`.
- **Entrada pelo controle:** `control.onEvent` com `user_action` `message`/`delivered` guarda `{ messageId, sessionId, toolUseId }`
  e arma o prazo.
- **Confirmação pelo ingestor:** `ingest.onIngested` com um evento do mesmo par `(session_id, tool_use_id)` confirma a
  entrega e desarma o prazo.
- **Prazo vencido:** chama `control.markUnconfirmed(messageId)`.
- **Decisões:**
  - **Fontes aceitas: `hook`, `transcript`, `sdk`. Nunca `app`**, que é a própria trilha e traz o `delivered` com o mesmo id.
    - Por que aceitar `transcript` e `sdk`: o ingestor deduplica entre fontes por
      `tool|<sessão>|<tool_use_id>|PreToolUse` e só retransmite (`onIngested`) a primeira cópia. Se o transcript chegar
      antes da linha do spool, a cópia do hook nunca aparece. O mesmo vale para o stream do SDK numa sessão hospedada:
      essas sessões carregam `settingSources: ['user']`, então os hooks do usuário, inclusive o de controle, também rodam
      nelas.
    - Aceitar só `hook` geraria `unconfirmed` falso nesses casos.
    - As três fontes são escritas pelo Claude Code ou pelo SDK, não por quem fala com o pipe. O resíduo é o mesmo do
      spool (RR-09).
  - **Casamento pelo par `(session_id, tool_use_id)`**, que é o "spool da sessão" do contrato. Um id visto em outra
    sessão não confirma (PI-06). O `agent_id` não entra no casamento porque o stream do SDK não o traz em chamadas de
    subagente.
  - **`delivered` sem `tool_use_id`:** vira `unconfirmed` logo depois do evento, num timer de 0 ms, e registra
    `warn('delivery_without_tool_use_id')`. O SR-034 exige o id, e o servidor nunca entrega em requisição `truncated`
    (`controle-pipe.md`).
    - Por que 0 ms e não na hora: assim o registro `unconfirmed` sempre chega depois do `delivered` em todos os ouvintes
      do `ControlApi`, sem reentrância no laço de emissão.
  - **Ordem invertida** (o `observe` grava o PreToolUse enquanto o hook de controle ainda fala com o pipe):
    - todo id aceito fica numa memória curta, com TTL de 2 min, no máximo 256 por sessão e 128 sessões, tudo em ordem LRU;
    - um `delivered` cujo id já está na memória é confirmado na hora.
  - **Limites:**
    - no máximo 1000 entregas pendentes;
    - a mais velha é descartada com `warn('delivery_confirm_evicted')` e continua `delivered`;
    - a mesma entrega duas vezes arma um único prazo;
    - uma evidência que chega depois do prazo não muda nada, porque o contrato não tem caminho de volta.
  - **Relógio e timers injetáveis.** Um timer que dispara cedo é rearmado com o que falta: o prazo é medido pelo relógio,
    não pelo timer.
  - **`dispose`:** limpa todos os timers, os dois ouvintes e as memórias, e é idempotente. Se for chamado no meio de uma
    emissão, ou com um timer que não foi limpo, nada mais acontece.

**1.3 Tipos das dependências**
- `control: Pick<ControlApi, 'onEvent' | 'markUnconfirmed'>`, ou seja, o `ControlApi` de `control/api/control-api.ts`.
- `ingest: Pick<IngestService, 'onIngested'>`, ou seja, o `IngestService` de `ingest/ports.ts` (lê
  `IngestedBatch.events[].{source, kind, session_id, tool_use_id}`).
- Se o `control` não tiver `markUnconfirmed`, nada é ligado e aparece `warn('delivery_confirm_unsupported')`.

**1.4 Ligação no `runtime.ts` (passo 5, para o lead colar)**

Import, junto dos outros de `../control/api/`:

```ts
import { attachDeliveryConfirmer } from '../control/api/delivery-confirm.ts';
```

Dentro do `try` de `attachControl()`, logo depois do `unsubscribes.push(control.onEvent(...))` que manda o `user_action`
ao ingestor:

```ts
      // SR-034 / PI-06 (QA-101): delivered message whose tool_use_id the spool does not show in 60 s -> `unconfirmed`.
      unsubscribes.push(attachDeliveryConfirmer({ control, ingest, warn: sub('control') }));
```

- `control` é o `ControlApi` daquele escopo; `ingest` é o `IngestService` do passo 2; `sub('control')` produz códigos
  como `control:delivery_confirm_evicted`.
- O `dispose` do runtime já percorre `unsubscribes`, o que limpa os timers.
- O `user_action` `unconfirmed` vai à trilha pelo mesmo ouvinte que já existe (`ingest.submit([e.event], 'app')`).

### 2. QA-211 (MEDIA): SDK de roteiro no host de sessões, só em teste (P-311)

- **Decisão no main** (`main/env.ts`, `resolveTestSessionHost(env, isPackaged)`): duas variáveis de teste.
  - `ESCRITORIO_TEST_SDK_SCRIPT`: caminho absoluto de um `.json` em disco local, sem UNC, sem `..`, sem caractere de
    controle, até 1024 caracteres.
  - `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS`: inteiro de 1000 a 1 800 000. O `DEFAULT_INTERACTION_TIMEOUT_MS` (30 min)
    não mudou.
  - **Condição de ativação:** as duas só valem com o app **não empacotado** e `ESCRITORIO_TEST_HIDE_WINDOW=1`.
  - **Fora disso**, ficam em `ignored` com o motivo (`packaged` ou `window_not_hidden`), nunca com o valor. O app
    empacotado ignora as variáveis mesmo quando os valores são inválidos.
  - **Com a condição ativa**, um valor inválido lança erro sem ecoar o valor.
- **Ponte** (`session-host-bridge.ts`):
  - `initSessionHostBridge` chama `resolveSessionHostTestHooks(env, isPackaged, logger)`. O `isPackaged` vem de
    `electron.app.isPackaged`; se o módulo não tiver `app`, conta como empacotado (falha fechada).
  - **Logs:** `test_switch_ignored {kind: <variável>, code: <motivo>}`, `test_sdk_script_enabled` e
    `test_interaction_timeout_enabled`. O caminho nunca vai para o log.
  - **Valor inválido com a condição ativa:** a ponte não sobe e o runtime registra `session_host_start_failed`. Assim, um
    teste que pediu o roteiro nunca cai no SDK real.
- **Manager** (`manager.ts`):
  - nova dependência opcional `testHooks?: { sdkScriptPath?, interactionTimeoutMs? }`;
  - o `attach` leva `testSdk: { scriptPath }`, e essa é a marca do main;
  - o `start` leva `interactionTimeoutMs`, a menos que a sessão traga o seu.
- **Protocolo** (`protocol.ts`): `AttachMessageSchema` ganhou `testSdk?` (`TestSdkAttachSchema`, estrito: absoluto,
  `.json`, até 1024 caracteres, sem caractere de controle).
- **Host** (`worker/entry.ts`):
  - `createWorker(port, attach)` recebe o `attach` validado;
  - `selectQueryFn(attach, real)` usa o SDK real **sempre**, a menos que o `attach` traga `testSdk`;
  - o host nunca lê variável de teste do próprio ambiente (a allowlist de `env.ts` nem as copia).
- **SDK de roteiro** (`worker/scripted-sdk.ts`, entra no bundle):
  - **Leitura do roteiro:** zod estrito, versão 1, passos de tipos fechados (`init`, `wait_input`, `text`, `question`,
    `plan` com `ifDenied: continue | repeat`, `permission`, `result`, `pause` ≤ 10 s, `end`), limites de tamanho e
    `toolUseId` único.
    - O arquivo é lido pelo host a cada `start`: só leitura, arquivo comum de até 256 KiB, UTF-8 estrito (BOM aceito).
    - Problema na leitura: `query()` lança `ScriptedSdkError` genérico e o host responde
      `HOST_UNAVAILABLE "Não foi possível iniciar o Claude Code."`, sem caminho.
  - **Comportamento reproduzido do SDK 0.3.310:**
    - puxa o streaming input;
    - emite `system/init` (`cliVersion: roteiro-1`), mensagens do assistente e `tool_result`;
    - emite o `tool_use` e **espera o host consumi-lo** antes de chamar `canUseTool`, para que o texto venha antes do
      cartão;
    - chama `canUseTool` para `AskUserQuestion`, `ExitPlanMode` e `Bash`, e espera a decisão;
    - guarda a regra de sessão devolvida por "aprovar para a sessão" (regra C1): a mesma chamada não pede de novo;
    - `interrupt()` aborta o pedido pendente, responde o recibo (`still_queued`, ou `cancelled` com `cancelQueued`),
      fecha o turno com `result error_during_execution` e segue no próximo `wait_input`;
    - termina no fim da entrada, no `close()` e no `abortController`.
  - **Nunca executa ferramenta.**
- **Roteiro de exemplo** `worker/scripts/f4-roteiro.json` (passos 8 a 17), nesta ordem:
  1. pergunta;
  2. plano com `repeat` (pedir mudanças, depois aprovar);
  3. `Bash` aprovado uma vez;
  4. `Bash` aprovado para a sessão;
  5. o mesmo `Bash` de novo, sem cartão;
  6. `Bash` negado;
  7. `Bash` que expira;
  8. `Bash` pendente ao fechar o app.
- **Documentação** em `session-host/README.md`, seção "SDK de roteiro (só testes)": variáveis, condição de ativação,
  formato, comportamento e exemplo.
- `worker/test-fakes.ts`: `createInProcessRuntime(build)` passa o `attach` como 3º argumento do `build`. É compatível com
  quem já usa.

### 3. QA-121 (MEDIA): cobertura do `control-api.ts`

- Novo `control-api.branches.test.ts`, todo com o transporte roteirizado e síncrono. Cobre:
  - entradas que não são objeto;
  - os 10 `HOST_ERROR_CODES` mapeados, separando `rejected` de `failed`;
  - `send` recusado e `send` que lança;
  - timeout de comando no relógio falso (9 999 ms ainda pendente, 10 000 ms `control_unavailable`) e resposta atrasada
    ignorada;
  - falhas de `pause`, `resume`, `stop`, `stopSession` e `targetEnded`;
  - limite de taxa de `pause`/`resume`;
  - `status failed`, `failed` do transporte, queda repetida e `starting` durante `pipe_in_use`;
  - notice inválido;
  - `message_requeued`;
  - hash vindo do snapshot;
  - relógio fora da faixa ISO (`message_status_invalid`, `user_action_invalid`);
  - ouvinte que lança;
  - `console.warn` padrão;
  - os limites de 10 000 hashes e de 10 000 entregas;
  - `dispose` com comandos pendentes e um `shutdown` que lança.

## Arquivos
- alterado: `apps/desktop/src/main/control/api/control-api.ts`: `markUnconfirmed`, mapa `delivered`, `ControlApiImpl`, `MAX_DELIVERED_TRACKED`.
- criado: `apps/desktop/src/main/control/api/delivery-confirm.ts`: o confirmador (60 s).
- criado: `apps/desktop/src/main/control/api/delivery-confirm.test.ts`: 22 testes; os 2 últimos usam o `ControlApi` real.
- criado: `apps/desktop/src/main/control/api/control-api.branches.test.ts`: ramos de erro (QA-121).
- alterado: `apps/desktop/src/main/env.ts`: `resolveTestSessionHost` e as constantes; só acréscimo.
- alterado: `apps/desktop/src/main/env.test.ts`: testes do leitor novo (empacotado, janela visível, valores inválidos).
- alterado: `apps/desktop/src/main/session-host-bridge.ts`: `resolveSessionHostTestHooks`, `ElectronLike.app?`, opção `isPackaged?`.
- alterado: `apps/desktop/src/main/session-host-bridge.test.ts`: o `fakeElectron` registra o `attach` e aceita `app`; 5 testes novos.
- alterado: `apps/desktop/src/session-host/protocol.ts`: `TestSdkAttachSchema`, `attach.testSdk?`.
- alterado: `apps/desktop/src/session-host/protocol.test.ts`: o `attach` com e sem `testSdk`.
- alterado: `apps/desktop/src/session-host/manager.ts`: `testHooks` (no `attach` e no `interactionTimeoutMs` do `start`).
- alterado: `apps/desktop/src/session-host/worker/entry.ts`: `createWorker(port, attach)`, `selectQueryFn`.
- alterado: `apps/desktop/src/session-host/worker/entry.test.ts`: escolha do SDK e repasse do `attach`.
- alterado: `apps/desktop/src/session-host/worker/test-fakes.ts`: o `build` recebe o `attach`.
- criado: `apps/desktop/src/session-host/worker/scripted-sdk.ts`: formato, leitor e `ScriptedQuery`.
- criado: `apps/desktop/src/session-host/worker/scripted-sdk.test.ts`: 43 testes unitários (formato, arquivo, comportamento).
- criado: `apps/desktop/src/session-host/worker/scripted-host.test.ts`: integração do host real e do manager com o roteiro.
- criado: `apps/desktop/src/session-host/worker/scripts/f4-roteiro.json`: o roteiro de exemplo da F4.
- alterado: `apps/desktop/src/session-host/README.md`: seção "SDK de roteiro".
- criado: `docs/techlead/relatorios/O3-CORR-2.1-backend-async-integracoes.md`: este relatório.

## Verificação (evidência)

**Comandos e resultados**
- `pnpm --filter @escritorio/desktop typecheck` passou (`tsc --noEmit && tsc --noEmit -p scripts`, sem erros).
- `pnpm --filter @escritorio/desktop lint` passou (`eslint . --max-warnings 0`, sem erros).
- `pnpm --filter @escritorio/desktop exec vitest run src/main/control src/session-host src/main/session-host-bridge.test.ts src/main/env.test.ts --maxWorkers=2`
  passou: 47 arquivos, 1071 testes e 2 pulados. Os pulados já existiam: o teste real do SDK e a integração do pipe, que
  dependem de flag.
- Consumidores dos meus módulos, só leitura:
  `vitest run src/main/ipc/interactions.test.ts src/main/ipc/e2e/hosted-session-end.e2e.test.ts src/main/ipc/handlers-control-stop.test.ts --maxWorkers=2`
  passou: 3 arquivos, 17 testes.

**Cobertura** (config da QA copiado para o scratchpad, provider por caminho absoluto, `COV_INCLUDE` por arquivo, nada
instalado). Medida com `vitest run src/main/control src/session-host ... --config <scratchpad>/cov/cov.config.mjs`.

| Arquivo | Antes (linhas / ramos) | Depois (linhas / ramos) | Observação |
| --- | --- | --- | --- |
| `control-api.ts` | 88,5 % / 78,4 % | **100 % / 97,8 %** | também 99,7 % das instruções e 100 % das funções |
| `delivery-confirm.ts` | novo | 99,2 % / 94,9 % | |
| `scripted-sdk.ts` | novo | 95,8 % / 89,5 % | medido antes do teste da pausa padrão, que cobre `defaultSleep` |
| `env.ts` | — | 99,0 % / 98,0 % | |

**Cada achado tem um teste que falharia no código de antes**

- **QA-101.** O teste `delivery-confirm.test.ts › markUnconfirmed reaches the listeners as a valid message_status and
  user_action` falharia no código antigo.
  - **Por quê:** no código antigo nada levava uma mensagem `delivered` a `unconfirmed`. O `ControlApi` não tinha
    `markUnconfirmed` nem guardava as entregas.
  - **O que o teste prova:** com o `ControlApi` real e o transporte de `test-transports.ts`, aos 59 999 ms o status
    continua `delivered`; aos 60 000 ms (literal 60_000) chegam um `message_status` e um `user_action` `unconfirmed`,
    válidos pelos schemas `MessageStatusPayloadSchema` e `UserActionEventSchema`.
  - **Também cobertos:** confirmação dentro do prazo; id forjado; id de outra sessão; evento `app`; ordem invertida; TTL;
    idempotência; limites; `dispose`.
- **QA-211.** Dois testes falhariam no código antigo:
  - `scripted-host.test.ts › question, plan …, Bash once / for the session (C1) / deny, expiry and stop` (até a decisão)
    e `manager + host › with the test hooks`. Antes não havia `QueryFn` de roteiro, o `attach` era estrito sem `testSdk` e
    o manager não tinha `testHooks`.
  - `session-host-bridge.test.ts › not packaged with the hidden window: the attach carries the script`. Antes a ponte
    ignorava as variáveis.
  - **Ativação recusada:** `env.test.ts` e `session-host-bridge.test.ts` provam que a ativação é recusada no app
    empacotado e com a janela visível.
- **QA-121.** O critério é numérico: no código antigo, `control-api.ts` media 88,6 % de linhas e 78,9 % de ramos (medição
  da QA). Os testes novos levam o arquivo a 100 % de linhas e 97,8 % de ramos.

**Testes sem espera real**

Nenhum teste novo espera tempo real.
- `delivery-confirm` usa relógio e timers injetados.
- O timeout de comando, a expiração do cartão e a pausa padrão usam `vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })`.
- O resto avança com ticks de `setImmediate` (`flush`).
- A única espera é a de 20 ms do `createInProcessRuntime` em `test-fakes.ts`, que já existia: é o `emitExit` do processo
  falso, não uma espera do teste.

## Desvios do briefing
- **Fontes que confirmam:** `hook`, `transcript` e `sdk`, não só `hook`. A justificativa (deduplicação entre fontes) está
  em 1.2. `app` nunca confirma.
- **`markUnconfirmed` opcional** na interface `ControlApi`, com `ControlApiImpl` obrigatório. Isso não quebra os dublês de
  `ipc/**`, que eu não posso editar.
- **`user_action` `unconfirmed` sem `tool_use_id`**, por causa da colisão do `dedupKey` com o `delivered` (ver 1.1). O
  briefing não pedia o `tool_use_id`; registro para que ninguém o acrescente depois.
- **`delivered` sem `tool_use_id`** vira `unconfirmed` num timer de 0 ms, não dentro do evento (motivo em 1.2).
- **A "marca do main" é o próprio campo `testSdk` do `attach`**, sem variável de ambiente extra. O host nunca lê a
  variável. Um segundo canal não daria mais segurança, porque só o main envia o `attach`.
- **Valor inválido com a ativação ligada:** a ponte rejeita, em vez de seguir com o SDK real (falha fechada).
- **O roteiro é relido a cada `start`**, não no `attach`. A QA pode trocar o arquivo entre testes sem reiniciar o app.
- **Formatação:** não reformatei arquivos que já estavam fora do Prettier no HEAD (`protocol.ts`, `protocol.test.ts`,
  `session-host-bridge.ts` e o teste dele). Só os trechos novos seguem o estilo. As quebras de linha continuam CRLF, como
  o resto da árvore de trabalho.

## Pendências e riscos
- **Lead:** colar a ligação da seção 1.4 no `runtime.ts`. É o que faz o app real produzir `unconfirmed`.
- **QA:** escrever o E2E dos passos 8 a 17 com `ESCRITORIO_TEST_HIDE_WINDOW=1`,
  `ESCRITORIO_TEST_SDK_SCRIPT=<absoluto>\f4-roteiro.json` e, para a expiração, `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS`
  curto.
  - Cada cartão do exemplo espera a decisão do anterior.
  - O passo 17 (fechar o app) encontra o último `Bash` pendente, que vira `session_closed`.
- **Não verificado no app real:** não rodei build nem Electron (regra da rodada).
  - O bundle do host passa a importar `node:fs` (permitido: `allowNodeBuiltins: true` em `bundle-checks.ts`).
  - O main passa a importar `main/env.ts` pela ponte (já fazia parte do bundle do main).
  - Confirmar no próximo `pnpm build` mais o smoke.
- **Contratos e documentação** (fora do meu escopo, sugestão ao lead):
  - registrar em `docs/contratos/ipc.md` e `docs/contratos/eventos.md` que o `user_action` `unconfirmed` não leva
    `tool_use_id` (a ligação com o `delivered` é por `payload.message_id`);
  - registrar quais fontes confirmam a entrega;
  - registrar que uma confirmação que chega depois do prazo não reverte o status (o contrato não tem esse caminho).
- **Trilha:** a trilha das 16 ações (outra frente, `ipc/audit-trail.ts`) passa a receber `outcome: 'unconfirmed'`. O valor
  já está em `USER_ACTION_OUTCOMES`; vale conferir se a trilha o trata.
- **Testes de `ipc/**`:** rodei só os 3 que consomem meus módulos (passaram). O resto de `ipc/**` é de outras frentes.
