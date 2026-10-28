# Camada de dados de `apps/web`

Dono: frente B (frontend-performance-seo), tarefa O1-FE-01b.2. Esta página explica o que as telas leem, de onde vem o dado nesta onda (fixtures),
como trocar pelo IPC real na O2, como acrescentar um cenário de teste e quais são os limites.

```
tela ──► useIpcQuery / useIpcPages / useIpcSubscription / useConnectionState / useSceneController
              │                                   (src/lib/ipc, src/lib/scene)
              ▼
        EscritorioApi  (packages/contracts: IPC_CONTRACT, todos os métodos tipados, Result<T>)
              │
     ┌────────┴──────────────────────────────┐
     │ window.escritorio  (preload real, O2)  │   ou   adaptador de fixtures (src/lib/fixtures, import() sob demanda)
     └────────────────────────────────────────┘
```

## 1. Qual API a tela usa

`createDefaultApi()` (`src/lib/ipc/api.ts`) decide, na hora em que o `EscritorioProvider` monta:

| Situação | API |
|---|---|
| `window.escritorio` existe (Electron com preload, O2) | o preload |
| `NEXT_PUBLIC_ESCRITORIO_ADAPTER=fixtures` | adaptador de fixtures, mesmo com preload |
| `NEXT_PUBLIC_ESCRITORIO_ADAPTER=preload` e não há preload | uma API que responde `HOST_UNAVAILABLE` a tudo (nunca cai para fixtures) |
| nada de especial (`next dev` no navegador, testes) | adaptador de fixtures |

O adaptador é carregado com `import('@/lib/fixtures')`: vai para um chunk separado e nada é baixado antes da primeira chamada. A comparação com `'preload'` está escrita
**inline** (`process.env.NEXT_PUBLIC_ESCRITORIO_ADAPTER === 'preload'`) para o Next trocá-la por um literal no build e descartar o ramo das fixtures; o teste
`src/lib/fixtures/security.test.ts` garante que nada além de `ipc/api.ts` importa o adaptador.

> **Pendência O2 (build de produção):** o build do instalador deve rodar com `NEXT_PUBLIC_ESCRITORIO_ADAPTER=preload` **e** não publicar `public/fixtures/`
> (10,2 MB). Hoje `scripts/sync-fixtures.mjs` roda sempre em `predev`/`prebuild`; a flag que o pula (ou que apaga a pasta do `out/`) é trabalho de O2 (lead-infra / O2-FE-02).
> Confirmar também, no `next build` da O2, que o chunk do adaptador sumiu do `out/`.

### Hooks (o que as telas importam de `@/lib/ipc`)

| Hook | Para quê |
|---|---|
| `useIpcQuery(método, entrada \| null, opções?)` | uma leitura: `loading` → `ready` (com `refreshing` em refetch) ou `error` (com o `Problem`). `null` = não buscar ainda. Sem corrida (resposta velha é descartada), sem cascata (uma chamada igual em curso é compartilhada). `refetchOnSessionsChanged: ids \| 'all'` e `refetchOn: [canais]` refazem a leitura (rajadas viram uma só, 100 ms) |
| `useIpcPages(método, entrada \| null, { maxItems? })` | todas as páginas de um método paginado (`listProjects`, `listSessions`, `getSessionTimeline`, `getReplaySnapshots`), entregues à medida que chegam; o teto padrão é 25 mil itens (`truncated`) |
| `useIpcSubscription(canal, listener)` | assina um canal `on*` enquanto montado; o listener pode mudar de identidade sem reassinar |
| `useConnectionState()` | `getConnectionState` + `onConnectionState` (o push vence a leitura inicial) |
| `useEscritorio()` | a API crua, para ações (`sendMessage`, `pauseAgent`...): cada chamada devolve `Result`, nunca lança |

Regras: tela não chama `fetch`, não usa `useEffect` para buscar o que cabe nesses hooks e não guarda conteúdo de evento em `localStorage`.

## 2. O adaptador de fixtures (`src/lib/fixtures`)

`createFixtureApi(options): FixtureApi` implementa **todos** os métodos de `IPC_CONTRACT` (o teste `queries.test.ts` itera `IPC_METHOD_NAMES`). Cada chamada passa por:

1. latência injetada (cenário) → 2. **entrada validada** com o `input` do contrato (erro vira `VALIDATION_FAILED` com `errors[]`) → 3. falha injetada (cenário)
→ 4. limite de taxa do contrato (`rateLimit`: janela por agente/sessão/app, ou uma operação por vez) → 5. o método → 6. **saída validada** com o `output` do contrato
(se não bater, loga e responde `INTERNAL_ERROR`: um bug de contrato aparece aqui, não na tela). Os pushes (`on*`) também são validados antes de chegar aos ouvintes.
Só o `getSessionTimeline` valida o envelope da página, porque cada evento já foi validado com `NormalizedEventSchema` ao ser lido ou criado.

### De onde vêm os dados

- `scripts/sync-fixtures.mjs` (ligado a `predev`/`prebuild`) copia `tests/fixtures/events/*.jsonl` para `public/fixtures/` (ignorada pelo git, cópia idempotente, falha clara
  se a pasta de origem não existe) e escreve `public/fixtures/manifest.json`: por fixture, o id da sessão, a pasta do projeto, primeiro e último `ts`, contagem de eventos e agentes
  e o perfil de agentes ativos no tempo. **As listas nunca leem JSONL**; o JSONL só é lido quando alguém abre uma sessão.
- `fetch('/fixtures/<nome>.jsonl')` da própria origem (o adaptador recusa URL que não comece por `/`), lido em *streaming*: `parseJsonl` quebra em linhas, valida cada uma
  e devolve lotes de 500, cedendo a vez ao laço de eventos a cada 8 ms de trabalho. Linha inválida = `FixtureParseError` com o número da linha, nunca com o conteúdo.
- O mundo: 3 projetos (Café Aurora, Bistrô Ponto, Clínica Patas), uma sessão cada. **Ao vivo**: `produto-medio`, que revela seus eventos com o relógio. **Precisa de você**:
  `com-erro-e-correcao` (`waiting_user`, `needsAttention`). **Encerrada**: `landing-pequena`. Mais as sessões hospedadas que o usuário criar.

### Opções (`FixtureApiOptions`)

| Opção | Padrão | Efeito |
|---|---|---|
| `speed` | `30` | velocidade da sessão ao vivo: `1` = tempo real, `'instant'` = tudo já aconteceu. Em dev, `?fixtureSpeed=60` ou `?fixtureSpeed=instant` na URL vence (ignorado em produção) |
| `liveFixture` / `waitingFixture` | `produto-medio` / `com-erro-e-correcao` | quais fixtures viram a sessão ao vivo e a que precisa de você (`null` = nenhuma) |
| `liveStartEvents` | `150` | eventos já mostrados quando o app abre |
| `clock` | relógio do sistema | injetável: `createManualClock()` + `await clock.advance(ms)` deixa tudo determinístico |
| `source` | `fetch('/fixtures')` | de onde vem o texto; testes usam `createDiskFixtureSource()` (`testing.ts`) |
| `seed` | `1` | semente dos ids gerados (UUIDv7 com o relógio injetado) |
| `hostedStepDelayMs` | `1500` | pausa entre os passos do roteiro do TechLead hospedado |
| `snapshotEvery` | `1000` | um snapshot do replay a cada N eventos |
| `validateOutput` | `true` | desligar só para medir |
| `cardMinAgeMs` | `700` | idade mínima do cartão de aprovação (`CARD_TOO_RECENT`, SR-077); `0` desliga |

O relógio da sessão ao vivo só anda **enquanto alguém assina** `onEvents`/`onSessionsChanged`/`onNotification` (nenhum timer para ninguém); as leituras alcançam o relógio na hora.

### Cenários (`options.scenario`)

| Campo | Para exercitar |
|---|---|
| `connection: 'live' \| 'catching_up' \| 'stopped'` | faixa "Atualizando…" (G6) e ingestão parada |
| `controlServer: 'up' \| 'down'` | controle fora (G2): `sendMessage`/`pauseAgent`/`stopAgent` respondem `HOST_UNAVAILABLE` em sessão externa |
| `hooks: 'installed' \| 'not_installed' \| 'outdated' \| 'broken'` | estados dos hooks (G3, Configurações); `broken` traz `issues` |
| `list: 'empty'` | nenhum projeto e nenhuma sessão |
| `emptySession: true` | uma sessão externa sem eventos |
| `failMethod: { método \| '*': { code, after?, times?, detail? } }` | falha de propósito, depois de N chamadas e por M chamadas |
| `latencyMs: n \| { método: n }` | atraso de resposta (esqueletos de 300 ms) |
| `windowFocused: false` | aprovações respondem `WINDOW_NOT_FOCUSED` |
| `apiKeyConfigured: true` | chave já salva |
| `messageOutcome: 'delivered' \| 'unconfirmed' \| 'failed'` | fim da vida de uma mensagem |
| `hostedSession: 'running'`, `hostedMode` | sessão hospedada já em andamento ao abrir o app |
| `folderPicks: [...]` | sequência do seletor de pasta: `loja`, `settings` (pré-voo), `root` (aviso), `forbidden` (`FOLDER_NOT_ALLOWED`), `cancel` |
| `hostedSessionIdLag: ms` | `createHostedSession` devolve `sessionId: null` e a sessão aparece depois (o `system/init`) |

**Como acrescentar um cenário:** (1) um campo opcional em `FixtureScenario` (`types.ts`), documentado aqui; (2) ler `rt.scenario.<campo>` no ponto certo
(`create-api.ts` para efeitos em todas as chamadas, `handlers-*.ts` para um método, `world.ts` para o mundo); (3) um teste que liga o campo e confere o `Problem` ou o estado.

### Controle e confirmação nativa

`stopAgent`, `stopSession`, `installHooks`, `uninstallHooks`, `setApiKey`, `removeApiKey` e `deleteProject` (e, condicionalmente, `createHostedSession`,
`setSessionPermissionMode` ao elevar e `answerPermission` com `allow_session`) chamam `requestNativeConfirmation({ method, input })` antes de agir. O
`FixtureNativeConfirmHost` (frente C) responde; sem host montado a resposta é "cancelar" (`{ outcome: 'cancelled' }`), que também é o botão padrão do diálogo real.
Cada ação deixa um `user_action` na linha do tempo da sessão (com `content_sha256`, nunca o texto).

### Sessão hospedada simulada

`pickProjectFolder` → `createHostedSession` → roteiro determinístico do TechLead (`hosted-script.ts`): uma chamada `AskUserQuestion` com 3 perguntas (uma de múltipla escolha),
aprovação do plano (`ExitPlanMode`; "Pedir mudanças" = `deny` com mensagem e o plano volta revisado), depois permissões de `Bash`, `Edit` e `Write` pedidas pelo subagente
`frontend-ui` (com `sessionRule`). O modo de permissão decide quem pergunta (`acceptEdits` dispensa Edit/Write; `auto` dispensa tudo; `dontAsk` e `plan` negam).
`answerQuestion`/`answerPermission` conferem `requestId`, `toolUseId`, `inputSha256` (`INPUT_HASH_MISMATCH`), expiração em 30 min (`REQUEST_EXPIRED`), resposta repetida
(`REQUEST_ALREADY_ANSWERED`), foco da janela e idade do cartão; a confirmação nativa cancelada deixa o pedido pendente. `stopSession` fecha o que estava pendente
(`session_closed`).

### Métricas, quadro e relatório

`getMetrics` usa `computeSessionMetrics` de `@escritorio/core` e converte para `MetricsV0` (`null` continua `null`). O teste confere, para as 3 fixtures, duração, ações, erros, tokens e
cada agente contra os `*.expected.json`. Escopo de projeto soma as sessões; agrupa agentes por tipo (`agentId: null`). `getSessionBoard` devolve o último `Write` de
`docs/techlead/status.md`; `getAgentReport` devolve o `last_assistant_message` do `agent_end` (ou `unavailable`).

## 3. A cena (`src/lib/scene`)

`useSceneController({ sessionId, mode })` cria um `SceneStore` (`store.ts`, sem React) lido por `useSyncExternalStore`:

- **Carga**: páginas de 200 eventos de `getSessionTimeline` (o máximo do contrato), reduzidas com o reducer `office-state` de `@escritorio/core` em fatias de 8 ms (cede a vez entre
  elas) e com um *checkpoint* do estado a cada 500 eventos. Os marcadores (entrada, entrega, erro, permissão, ação sua, onda) saem de cada evento na carga, sem segunda passada.
  O `onEvents` é assinado antes da primeira página e o que chega no meio é descartado se repetido (por `event_id`).
- **Ao vivo**: segue `onEvents`; o relógio parte do último evento e anda na velocidade do adaptador (`api.fixture.speed`; 1 com o IPC real).
- **Replay**: relógio próprio (0,5× a 16×, play/pausa, seek, "pular tempos parados" via `clock.setSkipIdle`). O estado na posição vem do checkpoint mais próximo + no máximo 500 eventos;
  tocando, avança incrementalmente. `getReplaySnapshots` é consultado só para detectar `stateVersion` desconhecido (`oldVersion`).
- **Saída**: `agents` (ordem hierárquica do catálogo, visitantes no fim, quem saiu continua na lista), `engineState` (`SceneState` do motor, `toSceneState` em `scene-state.ts`),
  `summary`, `progress`, `problem`, `oldVersion`, `sessionActive`, e no relógio `loadedMs`, `atEnd`, `idleGaps`. Tudo que não mudou mantém a identidade do objeto.

### Medidas (RNF-04, RNF-05)

`src/lib/scene/perf.test.ts` abre a sessão gerada de 21.664 eventos (`node tests/fixtures/generator/generate.ts --scenario produto-medio --scale 5`, não versionada; o teste é
pulado se o arquivo não existe) pelo mesmo caminho da tela e imprime os números. Na máquina de desenvolvimento (jsdom, Node 24), com outros processos rodando em paralelo:

| Medida | Resultado | Meta |
|---|---|---|
| Pronto para tocar (1ª página) | 23 a 66 ms | — |
| Todos os eventos lidos, reduzidos e marcados | 279 a 874 ms | ≤ 2 s |
| Seek (9 saltos, para frente e para trás) | pior 3 a 17 ms | ≤ 200 ms |
| Maior bloqueio da thread principal na abertura | 30 a 65 ms (fatia de 8 ms + GC e agendador) | ≤ 50 ms |
| Leitura e validação de 32 MB de JSONL (custo do adaptador, não da tela) | 0,8 a 3,4 s, maior bloqueio 25 a 45 ms | — |

## 4. Trocar o adaptador pelo IPC real (O2)

1. O preload expõe `window.escritorio` com exatamente as chaves de `IPC_METHOD_NAMES` e valida as saídas com `IPC_CONTRACT[nome].output`.
2. Nada nas telas muda: `createDefaultApi()` já prefere o preload. Build do instalador com `NEXT_PUBLIC_ESCRITORIO_ADAPTER=preload`.
3. `SceneController` em modo ao vivo assume `ts` ≈ relógio de parede (taxa 1). `getSessionTimeline` precisa devolver os eventos em ordem de `ts`, com cursor estável
   enquanto a sessão cresce, e `onEvents` não pode perder lotes (a tela dedupa por `event_id`).
4. Itens que o contrato ainda não tem e que a tela contorna (pedidos em `docs/techlead/pedidos/O1-FE-01b.md`): contagem de eventos (L-17), tarefas e categorias por métrica (L-13),
   `getHostedSessionInfo` (L-08), texto do TechLead (L-09), `interruptSession` (L-10).
5. Os testes continuam usando o adaptador: `createFixtureApi` é independente do preload.

## 5. Testes e utilitários

`src/lib/fixtures/testing.ts` (só para testes, usa `node:fs`): `createTestApi()` (fixtures reais do disco + relógio manual), `createDiskFixtureSource()`, `expectedOf(nome)`,
`loadFixtureEvents(nome)`, `must()`. `src/lib/scene/testing.ts`: `createManualEnv()` e `untilLoaded()`.

Limites conhecidos do adaptador: uma sessão por fixture; as ações do usuário numa sessão encerrada são recusadas (`AGENT_ENDED`/`SESSION_NOT_ACTIVE`); o roteiro hospedado não escreve arquivos
de verdade; `getSessionBoard`/`getAgentReport` só têm o que as fixtures contêm; os textos das notificações vêm do microcopy (`notif.*`).
