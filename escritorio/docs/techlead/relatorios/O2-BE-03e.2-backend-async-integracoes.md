# O2-BE-03e.2 — P-7: `session_end` quando a sessão hospedada termina
De: backend-async-integracoes | Para: lead-backend | Onda 2 | Status: **concluída**, com uma pendência fora do escopo (§5.1)

## 1. O que mudou
Toda sessão hospedada que termina, com o `session_id` já conhecido, grava **um** `session_end` (`source: "sdk"`, thread
principal, `payload: { reason }`). Ele vai pelo mesmo caminho dos outros eventos: normalizar → `redact` →
`NormalizedEventSchema` → `type: 'event'` → runtime → ingestor `sdk`. O banco passa a sessão a `ended` (`statusOf`, que
não mudou) e o `onIngested` dispara o `onSessionsChanged`. O protocolo `HostMessage` não mudou.

| `reason` | Quem gera | Quando |
|---|---|---|
| `stopped` | host (`runStop`) | o iterador terminou dentro do `stopGraceMs` |
| `forced` | host (`runStop`) | parada forçada (`abort` + `close`) |
| `ended` | host (`endUnexpectedly`, `crash()`) | o iterador terminou ou falhou sozinho, ou houve erro não tratado no processo |
| `host_exited` | manager do main (`handleExit`), como reserva | o processo saiu **sem** mandar `session_end` (crash, `kill`, `dispose` que mata o filho) |

## 2. Arquivos
| Arquivo | Mudança |
|---|---|
| `packages/contracts/src/normalize.ts` | `normalizeSdkSessionEnd`, `SDK_SESSION_END_REASONS` e `SdkSessionEndReason`. Validam como `normalizeSdkPermissionRequest` (`validMeta`, `SESSION_ID_PATTERN`) e também o `reason`. O índice já reexporta `normalize.ts`. |
| `packages/contracts/src/normalize-session-end.test.ts` (novo) | Cobre: evento válido, os 4 motivos, `session_id`/`reason`/`meta` inválidos, `NormalizedEventSchema` e o `dedupKey`. |
| `packages/contracts/src/events.ts` | **Sem mudança** (decisão no §3). |
| `apps/desktop/src/session-host/worker/event-pipeline.ts` | `processSessionEnd(info)`, no molde de `processPermissionRequest` (nunca lança). Cabeçalho atualizado. |
| `apps/desktop/src/session-host/worker/host.ts` | `reportSessionEnd` com a flag `endReported` por sessão. É chamado só com `s.sessionId` conhecido, antes do `fatal`, do `status` terminal e do `exited`, nos pontos `runStop` (normal e forçado), `endUnexpectedly` e `crash()`. Em `idle` não emite. |
| `apps/desktop/src/session-host/manager.ts` | O `SessionRecord` ganha `cwd` (a pasta aceita no `start`) e `sessionEndSeen`. O `case 'event'` marca `sessionEndSeen` quando vê um `session_end` do host. Em `handleExit` entra a reserva `host_exited`, enviada uma vez, antes do `fatal`/`status`: `normalizeSdkSessionEnd` + `redactNormalizedEvent` + `NormalizedEventSchema.safeParse`, com `project_dir` = `rec.cwd`, `event_id` = `deps.uuid` (UUIDv7) e log só com código. |
| `apps/desktop/src/session-host/test-support.ts` | O `FakeHost` agora manda `session_end` antes do `stopped`, como o host real (opção `emitSessionEnd`, padrão `true`). Novo helper `sessionEndEvent`. |
| `.../worker/event-pipeline.test.ts`, `.../worker/host.test.ts`, `.../manager.test.ts` | Testes novos (§4). Ajustei 3 testes antigos do manager cuja lista exata de mensagens agora inclui o `event`. |
| `apps/desktop/src/main/ipc/e2e/harness.ts` | Nova opção `pickFolder` (o que o seletor nativo devolve). Sem ela, o comportamento é o de antes. |
| `apps/desktop/src/main/ipc/e2e/hosted-session-end.e2e.test.ts` (novo) | Teste ponta a ponta (§4). |
| `apps/desktop/src/session-host/README.md` | Ciclo de vida e o item "Fim de sessão". O prettier reformatou as tabelas, que já estavam fora do padrão. |
| `docs/contratos/eventos.md` | Versão 1.3 (só documentação): changelog, a seção "Fim da sessão hospedada", a linha na tabela de `dedupKey` com uma nota de idempotência e o `payload`. |

`apps/web`: nada a ajustar. O renderer já recebe `onSessionsChanged` e relê a sessão.

## 3. Decisões
- **`dedupKey` continua `event|<event_id>`.** Avaliei uma chave por sessão (`sdk-end|<session_id>`) e não a adotei, por dois motivos:
  1. `packages/db/src/quality/integrity.ts` recalcula a chave em SQL (`EXPECTED_DEDUP_KEY`). A chave nova faria a
     verificação `dedup_key_mismatch` (severidade `error`) acusar todas as linhas novas, e `packages/db/**` está fora do
     meu escopo.
  2. Ela engoliria um segundo fim legítimo se a sessão hospedada passar a ser retomada (`resume`) com o mesmo `session_id`.

  Como fica a idempotência:
  - reenvio do mesmo evento: o `UNIQUE` de `event_id` descarta;
  - "um por sessão": fica a cargo dos produtores (a flag no host; a reserva do manager só sai se ele não viu o `session_end` do host).
  - **no máximo um chega ao ingestor**: o manager descarta mensagens que chegam depois da saída do processo (`onMessage` com
    `rec.exited`), então a mensagem do host e a reserva não chegam as duas.

  Testado no contrato, no pipeline, no manager e no e2e (1 linha só no banco).
- **Entrega antes da saída (entry.ts):** não precisei mudar nada.
  - O `post` é síncrono no mesmo port, então a ordem `event` → `status` → `exited` é garantida.
  - O `realDeps.exit` já adia o `process.exit` em 100 ms depois do `exited`.
  - Se o processo morrer antes de a mensagem atravessar, o manager descarta o que chegar depois do `exit` e manda a
    reserva `host_exited`. Continua sendo um único `session_end`.
- **Sem lacuna de `session_id` na reserva:** o host manda `started` **antes** do evento `session_start` no mesmo port. Por
  isso, se a sessão existe no banco, o manager já conhecia o `sessionId`. Se ele não conhece, a sessão também não chegou ao
  banco, e não há o que encerrar.
- **`crash()`** também emite (`ended`). O briefing listava três pontos, mas o crash é um fim de sessão como os outros, e
  ele não depende da reserva para chegar ao banco.
- A reserva sai mesmo quando o host já mandou um `status` terminal sem `session_end`, porque o objetivo é o banco ficar `ended`.

## 4. Testes e comandos
| Comando | Resultado |
|---|---|
| `pnpm --filter @escritorio/contracts typecheck` / `lint` | ok / ok |
| `pnpm --filter @escritorio/contracts exec vitest run --maxWorkers=4` | 9 arquivos, **552 passaram** |
| `pnpm --filter @escritorio/desktop typecheck` / `lint` (pacote inteiro) | ok / ok |
| `vitest run src/session-host src/main/ipc/e2e/hosted-session-end.e2e.test.ts src/main/ipc/runtime.test.ts src/main/session-host-bridge.test.ts --maxWorkers=4` | 18 arquivos, **442 passaram**, 1 pulado (o `host.real.test`, que exige `ABAJUR_SDK_REAL`) |
| `vitest run` do desktop inteiro (`--maxWorkers=4`) | 1595 passaram, 7 falharam **fora do escopo** (§5.2) |
| `prettier --check` nos arquivos tocados | ok |

**Falhava antes da correção:** voltei `host.ts` e `manager.ts` ao `HEAD` (o resto ficou com a mudança) e rodei os testes
novos. Deu **12 falhas** em 93, entre elas:
- os 6 de `session_end (P-7)` do host;
- os 3 da reserva no manager;
- os **2 e2e**: o banco ficou `active` e a condição "ended" estourou o prazo.

Depois disso restaurei os dois arquivos e tudo voltou a passar.

O que cada grupo de testes cobre:
- **Host:** parada normal, parada forçada, fim limpo do iterador, erro do SDK e `crash()` (duas vezes) emitem exatamente 1
  `session_end` antes do `fatal`, do `status` terminal e do `exited`. `stop` 2× (com o iterador terminando no meio) não
  duplica. `stop` em `idle` não emite, nem uma sessão que termina antes do `system/init`.
- **Pipeline:** o evento é válido e mascarado (`redact_version` = `REDACT_VERSION`, `payload` só `{reason}`). Cada chamada
  é um evento. Entrada ruim (`null`, `42`, canário da chave) não lança: só log com código, sem conteúdo. Um `emit` que lança vira log.
- **Manager:** a saída abrupta publica a reserva uma vez, antes de `fatal`/`status`; um segundo `exit` não repete. Com o
  `session_end` já visto, não duplica. Na parada normal, o manager não acrescenta nada. Um `kill` na parada sem resposta
  gera 1 reserva. O `dispose` que mata gera 1 por sessão. Sem `sessionId`, nada.
- **Ponta a ponta** (`hosted-session-end.e2e.test.ts`): `startRuntime` real (ingestor inline sobre um SQLite temporário,
  IPC real com Electron falso), bridge e manager reais, e o **núcleo real do host** em processo com SDK falso
  (`createInProcessRuntime`). O fluxo é `pickProjectFolder` → `createHostedSession` → `system/init` → `getSession` =
  `active` → `stopSession`. Verifiquei:
  1. `getSession` = `ended`, vindo do banco, com 1 `session_end` de origem `sdk` na timeline;
  2. `onSessionsChanged` empurrado com o `sessionId` depois do stop;
  3. o segundo `stopSession` dá `SESSION_NOT_ACTIVE`.

  O segundo caso mata o processo do host sem `session_end` (host falso do manager): a reserva leva o banco a `ended`,
  dispara o `onSessionsChanged` e o segundo stop dá `SESSION_NOT_ACTIVE`. Ficou de fora só o Electron real
  (`utilityProcess`/`MessagePortMain`), que no teste é trocado pelos ports de `node:worker_threads`.

## 5. Riscos e pendências
### 5.1 Ao fechar o app, o `session_end` se perde (precisa de ajuste em `runtime.ts`, fora do meu escopo)
Testei com um teste temporário, que depois apaguei: sessão hospedada ativa → `runtime.dispose()`. O banco ficou com
`[session_start]` e status `active`.

A causa está em `doDispose` (`apps/desktop/src/main/ipc/runtime.ts`): ele roda os `unsubscribes` (incluindo o
`bridge.subscribe` que manda `event` → `ingest.submit`) **antes** do `await bridge.dispose()`. Assim, o `session_end` que o
host emite ao parar no fechamento não chega ao ingestor, e a sessão fica `active` para sempre depois de reabrir o app.

**Proposta ao lead** (o arquivo está fora do meu escopo):
- guardar o unsubscribe do bridge à parte;
- chamar `bridge.dispose()` primeiro;
- só então desinscrever o listener do bridge.

O `ingest.stop()` já vem depois e drena a fila. Vale um teste em `runtime.test.ts` que reproduza o fechamento com a sessão
ativa.

### 5.2 Falhas do desktop inteiro que não são deste briefing
7 testes falham, todos do **hook nativo real** (`escritorio-hook.exe observe`):
- `data-acl.test.ts` (1);
- `worker.test.ts` (2);
- `runtime.e2e.test.ts` (4).

O `.exe` foi recompilado às 06:42 por outro trabalho em andamento (o crate `escritorio-redact` está alterado na árvore). Rodei
o `.exe` à mão com um `SessionStart` e um `LOCALAPPDATA` temporário: ele sai com código 0 e **não grava nenhuma linha no
spool**. Nenhum desses testes passa pelo host de sessão nem pelo `session_end`.

### 5.3 Outros
- Um segundo `session_end` **distinto** da mesma sessão (só se um produtor futuro furar a regra de "um por sessão") vira
  uma segunda linha, com o status ainda `ended`. Se o lead preferir a chave por sessão, é preciso pedir ao lead-dados a
  mudança casada em `integrity.ts` (`EXPECTED_DEDUP_KEY`) e mudar `dedupKey` com teste.
- Sessões externas (hooks) não mudaram: continuam com o `SessionEnd` do Claude Code.

## 6. Modelos
Não chamei subagentes: tudo foi feito por este agente.
