# `office-state` — estado do escritório (O1-BE-02a.1)

Reducer **puro e determinístico** que transforma o stream de eventos normalizados e mascarados (`RedactedEvent`, SR-066)
no estado de cada sessão e de cada agente. O mesmo estado alimenta a cena ao vivo (O2) e o replay com relógio controlado
(O1-FE-01). Tudo o que depende do tempo é decidido nas **views** (`deriveAgentView`, `deriveSessionView`) a partir de
carimbos guardados no estado e do `nowMs` que você passa — nunca `Date.now()`.

- Sem relógio, sem aleatoriedade, sem I/O, sem `node:*`, sem ordenação por locale, sem iteração de `Map`/`Set`.
- Nunca muta o estado de entrada (testado com o estado congelado em profundidade a cada evento).
- Nenhum evento válido pelo schema lança exceção (fora de ordem, `agent_end` sem `agent_start`, `tool_end` sem
  `tool_start`, duplicatas, ids `__proto__`/`constructor`, `ts` ilegível).
- O estado é JSON puro: `JSON.parse(JSON.stringify(state))` é igual ao estado.

## API

```ts
import {
  createOfficeState, reduceOffice, reduceMany, reduceAll,
  deriveAgentView, deriveSessionView,
  createSnapshot, restoreSnapshot, buildSeekIndex, seek,
} from '@escritorio/core';

createOfficeState(options?: OfficeOptions): OfficeState
reduceOffice(state: OfficeState, event: RedactedEvent): OfficeState        // puro
reduceMany(state: OfficeState, events: Iterable<RedactedEvent>): OfficeState
reduceAll(events: Iterable<RedactedEvent>, options?: OfficeOptions): OfficeState
deriveAgentView(state, sessionId, agentKey, nowMs): AgentView | null      // null: sessão/agente inexistente
deriveSessionView(state, sessionId, nowMs): SessionView | null
createSnapshot(state): OfficeSnapshot          // { format: 'escritorio.office-state', version: 1, position, state }
restoreSnapshot(snapshot: unknown): OfficeState // valida; lança OfficeSnapshotError
buildSeekIndex(events, { every = 500, options }): SeekIndex
seek(index, events, position): OfficeState      // === reduceAll(events.slice(0, position), options)
resolveOfficeOptions(options?): ResolvedOfficeOptions // RangeError para opção inválida
```

- **Entrada só `RedactedEvent`**: um `NormalizedEvent` cru não compila (teste com `@ts-expect-error`). Para eventos lidos
  do SQLite ou das fixtures (já mascarados), use `assumeRedacted`.
- **Chave do agente**: `"main"` (`MAIN_AGENT_KEY`) para a thread principal (evento sem `agent_id`), senão o `agent_id`.
- `OfficeOptions`: `visitorSeats` (padrão 6 = `visitors.seats` do layout), `visitorWaitSpots` (padrão 6 =
  `visitors.wait`), `timing` (sobrescreve as constantes abaixo). O pacote **não** importa `brand-assets`: passe as
  capacidades do layout por opção.
- `seek` parte do checkpoint ≤ `position` e reduz no máximo `every` eventos. `position` é truncado e limitado a
  `[0, events.length]`; `events` pode ter mais eventos que o índice (sessão ao vivo crescendo).
- `restoreSnapshot` lança `OfficeSnapshotError` com `code`: `UNKNOWN_FORMAT`, `UNSUPPORTED_VERSION` (o replay mostra
  "Versão antiga" e reconstrói do início) ou `INVALID_SNAPSHOT` (schema zod estrito + referências cruzadas). O
  `stateVersion` do `ReplaySnapshot` do IPC é `OFFICE_STATE_VERSION` (= 1).

## Forma do estado (`types.ts`)

`OfficeState` = `{ version, options, sessions: Record<sessionId, SessionState>, sessionOrder, events, duplicates }`.

`SessionState`: `id`, `projectDir`, `status` (`active` · `turn-ended` · `stopped` · `ended`), `stopRequested`,
`startMs` (1º `session_start`), `endMs` (`session_end`), `firstEventMs`, `lastEventMs`, `lastObservedMs` (último evento
que não veio do app), `agents`, `agentOrder` (ordem de criação), `visitorSeats`/`visitorWait` (chave do agente por
lugar, `null` = livre), `visitorOverflow` ("+N"), `agentCalls` (chamadas `Agent`/`Task` abertas), `seen` (chaves de
deduplicação), `events`, `duplicates`.

`AgentState` (o que interessa ao frontend está todo no `AgentView`): identidade (`agentType`, `identity` =
`resolveAgent`, `internal`, `mainRole`, `instance`), `parent` `{ key, source }`, ciclo (`lifecycle`, `startMs`, `endMs`),
lugar (`home`, `arrivedMs`, `relocatedMs`, `leavesAfterEnd`, `departedMs`, `exit`), ação (`pendingTools`,
`lastToolEnd`, `lastError`, `permission`, `needsYouMs`, `readingPromptMs`, `readingMessageMs`, `compactingMs`,
`idleMs`, `pausedMs`, `stoppedMs`), `report` (`{ eventId }` — só o id do `agent_end`, nunca o texto), mensagens
(`messagesQueued`, `messagesDelivered`), `deniedToolUseIds` e `counters`.

### `AgentView` (o que a cena, a lista e o painel consomem)

| Campo                                                                                      | Conteúdo                                                                                                                                                         |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`                                                                                   | um dos 8 `AgentStatus` (tabela "Fase → status")                                                                                                                  |
| `phase`, `phaseSinceMs`                                                                    | `BalloonPhase` atual e quando começou ("No estado há")                                                                                                           |
| `balloon`                                                                                  | `BalloonInput` pronto para `balloonFor` (`phase`, `tool`/`target` em `tool`/`tool-error`/`waiting-permission`, `projectDir`, `parent` em `carrying`/`delivered`) |
| `phrase`                                                                                   | `{ scene, panel }`: `balloonFor(balloon, 28)` e `balloonFor(balloon, 60)` (O1-BE-02a). Só texto do dicionário; o `target` já vem mascarado                       |
| `needsYou`                                                                                 | `status === 'needs-you'`                                                                                                                                         |
| `place`                                                                                    | lugar lógico (destino) — ver "Lugar e movimento"                                                                                                                 |
| `movement`                                                                                 | `{ kind: 'none' }` ou `{ kind, sinceMs, untilMs, to }`                                                                                                           |
| `inScene`, `present`                                                                       | `present` = ainda no escritório; `inScene` = `present` e não interno                                                                                             |
| `badge`                                                                                    | `{ name, label, instance, suffix }` — `suffix` `""`, `"·2"`, `"·3"`…                                                                                             |
| `identity`, `agentType`, `internal`                                                        | `resolveAgent` (time: nome, área, papel, lead, rótulo; visitante: motivo)                                                                                        |
| `parent`                                                                                   | `{ key, source, name }`                                                                                                                                          |
| `lifecycle`, `startMs`, `endMs`, `durationMs`, `lastEventMs`                               |                                                                                                                                                                  |
| `report`                                                                                   | `{ eventId }` ou `null`                                                                                                                                          |
| `pendingToolUseIds`, `deniedToolUseIds`, `messagesQueued`, `messagesDelivered`, `counters` |                                                                                                                                                                  |

### `SessionView`

`status` (o estado guardado, ou `stopping` quando há `stop_session` pendente), `inactive` (sem evento observado há
`sessionIdleMs`), `agents` (não internos, em ordem de hierarquia: TechLead, áreas na ordem do catálogo com lead → subs →
instâncias, visitantes no fim), `internalAgents`, `inScene` (chaves desenhadas agora), `activeAgents`, `needsYou`
`{ count, agentKeys }`, `statusCounts` (por `AgentStatus`, só quem está na cena — chips do HUD), `visitorOverflow`
("+N"), `messagesQueued`, `totals` (`agents`, `teamAgents`, `visitors`, `toolCalls`, `toolErrors`, `messages`,
`tokens` — `null` quando nenhum agente tem `usage`).

## Constantes de tempo (`DEFAULT_TIMING`, ms)

| Constante                         | Valor   | Regra                                                                         |
| --------------------------------- | ------- | ----------------------------------------------------------------------------- |
| `toolErrorMs`                     | 6 000   | C8: `tool-error` por 6 s ou até a próxima ação                                |
| `toolLingerMs`                    | 1 500   | C7: depois do `tool_end` o balão mantém a ferramenta 1,5 s, depois `thinking` |
| `readingPromptMs`                 | 2 000   | C22: `reading-prompt`                                                         |
| `readingMessageMs`                | 2 000   | C14: `reading-message`                                                        |
| `carryMs`                         | 8 000   | C15: orçamento da caminhada com o relatório (o motor anda o A* real)          |
| `handoverMs`                      | 1 500   | C17: visitante/2ª instância entrega e só então vai à porta                    |
| `deliveredMs`                     | 10 000  | C15: `delivered` depois da entrega, depois ocioso                             |
| `sleepAfterMs`                    | 300 000 | C19: `sleeping` após 5 min sem eventos do agente                              |
| `sessionIdleMs`                   | 600 000 | C18/§5: sessão sem eventos há 10 min → todos saem                             |
| `exitStaggerMs`                   | 300     | C18: intervalo entre saídas                                                   |
| `arriveMs`, `returnMs`, `leaveMs` | 8 000   | orçamentos de chegada, volta à mesa e saída                                   |
| `relocateMs`                      | 4 000   | visitante promovido para um lugar melhor                                      |

Os orçamentos de caminhada só decidem até quando a view diz "andando"; o motor pode chegar antes ou depois (o destino
é o mesmo). Ao reduzir um histórico (seek, sessão aberta no meio) as chegadas antigas já expiraram: todos aparecem no
lugar, sem refazer a entrada. Agente criado sem ver o `agent_start` (app aberto no meio) não tem chegada.

## Fase do balão (precedência em `deriveAgentView`)

1. Saiu do escritório → `ended`, `place: outside`, `present: false`. Saindo → `ended`, `place: door`, `movement: leaving`.
2. `stop_agent`/`stop_session` aplicado → `stopped` (para sempre).
3. `pause` aplicado → `paused` (até `resume` aplicado).
4. Depois do `agent_end` (C15/C16): com relatório e pai conhecido → `carrying` (`place: deliver`) por `carryMs`, depois
   `delivered` por `deliveredMs` (com `movement: returning` nos primeiros `returnMs`), depois `idle`. Com relatório e
   sem pai → `delivered` no lugar, depois `idle`. Sem relatório → `idle` (C16). Visitante e 2ª instância:
   `carrying` → `delivered` por `handoverMs` → saem pela porta (C17); sem relatório saem logo.
5. `permission_request` pendente → `waiting-permission` (vale sobre a ferramenta).
6. `AskUserQuestion` aberta (`question`) → `tool` com `tool: AskUserQuestion`, status `needs-you`.
7. `notification` `permission_prompt` atribuída ao agente → `needs-you`.
8. Mensagem entregue há < 2 s → `reading-message`. Prompt do main há < 2 s → `reading-prompt`.
9. `tool_error` há < 6 s (e nenhuma ação nova) → `tool-error`.
10. Ferramenta aberta → `tool` com a **mais recente ainda aberta** (paralelas por `tool_use_id`).
11. `compact` (`PreCompact`, ou do SDK) → `compacting` até `PostCompact` ou a próxima ação.
12. `tool_end` há < 1,5 s → `tool` com a ferramenta que acabou.
13. `stop` (fim do turno) ou `notification` `idle_prompt` → `idle` até a próxima ação.
14. Senão → `thinking` (ao sentar, depois de ler, entre ferramentas).

`sleeping` substitui 11, 13 e 14 quando o agente está há `sleepAfterMs` sem eventos próprios **e não tem ferramenta
aberta** (um lead esperando o sub dentro de uma chamada `Agent` não dorme). Eventos do app não contam como atividade do
agente. Agentes que já terminaram não dormem (ficam `idle`).

"Próxima ação" (limpa erro, leitura, compactação, ocioso, permissão e `needs-you`): `tool_start`, `question`,
`prompt`, `stop`, `compact`, `agent_end`, `session_end`. `tool_end`/`tool_error` limpam a permissão e o `needs-you`
(a ferramenta rodou), mas não o erro de outra ferramenta paralela. `usage` e `notification` não limpam nada.

`celebrating-wave` / `celebrating-project` ficam no tipo, mas **não são produzidas** (dependem do `status.md`, fora de
escopo).

### Fase → status

| Fase                                     | Status                                       |
| ---------------------------------------- | -------------------------------------------- |
| `tool`                                   | `working` (AskUserQuestion: `needs-you`)     |
| `reading-prompt`, `reading-message`      | `working`                                    |
| `thinking`, `compacting`                 | `thinking`                                   |
| `tool-error`                             | `error`                                      |
| `waiting-permission`, `needs-you`        | `needs-you`                                  |
| `paused`                                 | `paused`                                     |
| `stopped`                                | `stopped`                                    |
| `idle`, `sleeping`                       | `idle`                                       |
| `carrying`, `delivered`, `celebrating-*` | `delivered`                                  |
| `ended`                                  | `idle` (ou `stopped` se o agente foi parado) |

## Regras de transição (reducer)

- **Sessão desconhecida** é criada sob demanda (o app pode abrir no meio); idem agentes. `project_dir` nulo é
  preenchido pelo primeiro evento que o traz.
- **Deduplicação**: a chave é `dedupKey(e)` do contrato sem o id da sessão. Repetição exata de `event_id`, a mesma fase
  de ferramenta de outra origem (hook × SDK), o mesmo `agent_start`/`agent_end` e a mesma `usage` (`message_id`) são
  ignorados (só incrementam `duplicates`). O conjunto é persistente (trie 64 × 64 com compartilhamento estrutural).
- **Identidade**: `resolveAgent(agent_type)`. A thread principal é o **techlead** quando o primeiro `prompt` dela
  começa com `/techlead` (espaços à esquerda ignorados; `/techleadx` não conta); senão é visitante (motivo `main`).
  Se o main agir (ferramenta, `usage`, `stop`…) antes de qualquer `prompt`, vira visitante. Antes de decidir, fica na
  porta. `agent_type: ""` = agente **interno**: fica no estado (`internalAgents`), nunca na cena (`place: hidden`). Um
  agente criado sem `agent_type` (ex.: `usage` do transcript) é visitante desconhecido até o primeiro evento que traga
  o tipo.
- **Instâncias (C4)**: `agent_start` de um agente do time cujo nome já tem instância **em execução** na sessão (o main
  techlead conta) → instância 2 (3…), senta na área de visitantes, crachá `·2`, sai pela porta depois do fim.
  Execuções sequenciais reusam a mesa: a nova 1ª instância chega e a execução anterior, ociosa na mesa, sai da cena
  (`departedMs`, sem caminhar).
- **Área de visitantes**: primeiro lugar livre (`visitor-seat`), senão ponto de espera (`visitor-wait`), senão "+N"
  (`visitor-overflow`). O lugar é liberado no `agent_end` do visitante/2ª instância (e o próximo da espera sobe para o
  lugar, o primeiro do "+N" para a espera, com `movement: relocating`).
- **Lugar lógico**: time → `desk` (`seat` = nome do catálogo = chave de `seats` do layout); TechLead →
  `techlead-room`; visitantes/2ª instância → slots acima; entregando → `deliver` (`agentKey` do pai, `seat` = chave
  de `deliver` do layout quando o pai é um lead na própria mesa ou o TechLead na sala; `null` = ir até o pai onde ele
  estiver); saindo → `door`; fora → `outside`; interno → `hidden`.
- **Pai**, em ordem de autoridade (guardada em `parent.source`): `parent_agent_id` do evento (`event`, qualquer evento)
  → `spawned_agent_id` do `tool_end` de `Agent`/`Task` ou `tool_use_id` do `agent_start` do SDK (`spawned`; corrige
  uma inferência errada: o filho mal inferido volta ao catálogo) → **inferido** no `agent_start`: a chamada `Agent`/
  `Task` aberta e não vinculada, na mesma sessão, cujo `target` é o `agent_type` do filho, a mais antiga primeiro
  (`inferred`) → catálogo: sub → 1ª instância em execução do seu lead, lead → `main` (`catalog`) → `unknown`. O main é
  a raiz (`{ key: null, source: 'unknown' }`). `PostToolUse` de `Agent` com `async_launched` **não** encerra o filho.
  Um `tool_end` com `spawned_agent_id` de um filho nunca visto cria o filho (terminado se `tool_response.status` for
  `completed`).
- **Relatório**: `agent_end` com `payload.last_assistant_message` não vazio → `report: { eventId }`; o texto não entra
  no estado.
- **Controles** (`user_action`, alvo = `agent_id` do evento ou `main`): só `outcome: applied` muda `pause`, `resume`,
  `stop_agent`, `stop_session`. `stop_agent` aplicado → parado para sempre; as ferramentas abertas viram **negadas**
  (`deniedToolUseIds`; as das fixtures em `pending_tool_uses`) e as que começarem depois também. `stop_session`
  aplicado → sessão `stopped` (mesmo depois do `session_end`) e todos os agentes em execução parados;
  `queued`/`delivered`/`unconfirmed` → `stopRequested` (view `stopping`), `failed`/`rejected`/`cancelled` → cancela o
  pedido. `message`: `queued` +1 na fila; `delivered` → `reading-message`, −1 na fila, +1 entregue;
  `failed`/`cancelled`/`rejected` → −1 na fila. `approve_once`/`approve_session`/`deny` `applied` ou `delivered` →
  fecha a permissão e o `needs-you`. Demais ações não mudam a cena.
- **Precisa de você**: `question` até o `tool_end`/`tool_error` dela; `permission_request` (sem `tool_use_id`) até o
  próximo passo do agente (ver "Próxima ação" e `tool_end`/`tool_error`), um `approve`/`deny`, um `stop_agent` ou o fim
  do agente; `notification` `permission_prompt`: do agente do evento; sem `agent_id`, vai para o main **só se nenhum
  outro agente já espera uma permissão** (o hook do main anuncia a permissão do sub: sem alerta duplicado).
- **Turno**: `stop` do main → sessão `turn-ended` e main `idle`; `prompt` ou qualquer `tool_start` do main → `active`.
- **`session_end`**: sessão `ended`, main terminado (`endMs`), e todos os presentes saem em ordem subs/visitantes →
  leads → main, `exitStaggerMs` entre um e outro (C18). `session_start` depois do fim reabre a sessão (quem saiu não
  volta). Sem `session_end`, a view esvazia o escritório com a mesma ordem quando a sessão fica `sessionIdleMs` sem
  eventos observados; qualquer evento novo traz todos de volta aos lugares.
- **Fora de ordem**: `tool_end`/`tool_error` antes do `tool_start` → o id vai para `closedEarly` e o `tool_start` tardio
  só conta; `agent_start` depois do `agent_end` mantém o agente terminado; `lastEventMs` só cresce.

## Contadores (`tests/fixtures/README.md` "Definições das métricas")

`toolCalls` = `tool_start` + `question`; `toolErrors` = `tool_error`; `messages` = `usage` distintas por `message_id`
(sem `message_id`, cada evento é uma mensagem); `tokens` somados das `usage` deduplicadas, `null` sem nenhuma `usage`;
`filesWritten` = `target` distintos de `tool_end` de Write/Edit/NotebookEdit/MultiEdit; `filesRead` = `target`
distintos de `tool_end` de Read; início/fim: `agent_start`/`agent_end` (main: 1º `session_start` / `session_end`);
`durationMs` = fim − início. Eventos do app não contam.

## Custo por cardinalidade e marca de evento (SEC-006, SEC-009)

- **Lote transitório (`transient.ts`).** `reduceMany`, `reduceAll`, `buildSeekIndex` (um lote por intervalo de
  checkpoint) e `seek` aplicam os eventos de um lote atualizando no lugar só os mapas e arrays **criados pelo próprio
  lote**. Ficam de fora, e são copiados uma vez, a entrada, os checkpoints e os objetos congelados. O resultado é o
  mesmo JSON do caminho copy-on-write, coberto pelo teste de equivalência e pelo property em `cardinality.test.ts`.
  `reduceOffice` sozinho continua sendo um lote de 1 evento.
- **Índice por sessão** (memo do lote, chave = `agentOrder`): agentes de equipe por nome, em ordem de chegada; números
  de instância em uso, com um heap de livres; primeiras instâncias encerradas na mesa (alvo do `supersede`); e quem
  espera permissão. O `put` mantém o índice. Com isso, `nextInstance`, `supersede`, `catalogParent` e o aviso de
  permissão deixam de varrer a sessão inteira.
- **Listas distintas** (`filesRead`, `filesWritten`, `deniedToolUseIds`, `closedEarly`, folhas do dedup) usam um
  `Set` do lote: pertinência O(1).
- **Orçamentos testados**, com o tempo antes da correção entre parênteses:
  - 4 000 agentes ≤ 500 ms (13–39 s antes);
  - 16 000 `Read` distintos ≤ 300 ms (2,4–5,2 s);
  - 4 000 sessões ≤ 500 ms (3,5–7,1 s);
  - 4 000 execuções do mesmo agente ≤ 500 ms;
  - 4 000 colisões de dedup ≤ 200 ms.

  O bench fica em `office-state.bench.ts`.

- **Marca não forjável (SEC-009).** O reducer passa cada evento por `verifiedEvent`. Um evento que não veio de
  `redactNormalizedEvent` nem de `trustRedacted` (`@escritorio/core/trusted`) é reduzido sem `target` e com
  `payload` vazio.

## Verificação

```bash
pnpm --filter @escritorio/core exec vitest run src/office-state      # unitários + fixtures + propriedades
pnpm --filter @escritorio/core test:coverage                          # limiar 90 % em src/office-state/**
pnpm --filter @escritorio/core exec vitest bench --run --silent=false --reporter=verbose   # números do bench
```

O bench gera `produto-medio` × 5 (21 664 eventos) **em memória** e mede `reduceAll`, `buildSeekIndex`, `seek` em 400
posições aleatórias (p50/p95) e `deriveSessionView`; falha se o seek p95 passar de 200 ms.

## Limitações conhecidas

- O main só é reconhecido como TechLead pelo primeiro `prompt` visto: uma sessão aberta no meio (sem o `/techlead`)
  mostra o main como visitante.
- A liberação do lugar de visitante acontece no `agent_end` (o visitante ainda leva o relatório): um novo visitante
  pode receber o mesmo lugar durante essa caminhada.
- "Quem recebe lê por 1,5 s" (C15) e a fila de entregas são animação do motor; o reducer não marca o receptor.
- "Pausa expirada" (C12) não tem evento no contrato: só `resume` aplicado tira a pausa.
