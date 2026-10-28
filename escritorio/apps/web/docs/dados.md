# Camada de dados de `apps/web`

Dono: frente B (frontend-performance-seo), tarefas O1-FE-01b.2 e O2-FE-02.1. Esta página explica o que as telas leem, de onde vem o dado (o preload real ou as
fixtures), como os builds escolhem o adaptador, a saúde do enlace, o preload simulado dos testes, como acrescentar um cenário e quais são os limites.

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

| Situação                                                                 | API                                                                                                     | `isFixtureAdapter()` |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | -------------------- |
| `next build` sem variável (build do instalador)                          | o preload; sem preload, uma API que responde `HOST_UNAVAILABLE` a tudo e `useIpcLink()` = `unavailable` | `false`              |
| `NEXT_PUBLIC_ESCRITORIO_ADAPTER=fixtures` (build do E2E, ou dev forçado) | adaptador de fixtures, mesmo com preload                                                                | `true`               |
| `NEXT_PUBLIC_ESCRITORIO_ADAPTER=preload`                                 | o preload, nunca as fixtures                                                                            | `false`              |
| nada de especial e `window.escritorio` existe (Electron em dev)          | o preload                                                                                               | `false`              |
| nada de especial e sem preload (`next dev` no navegador, testes)         | adaptador de fixtures                                                                                   | `true`               |

O adaptador é carregado com `import('@/lib/fixtures')`: vai para um chunk separado e nada é baixado antes da primeira chamada. A comparação com `'preload'` está escrita
**inline** (`process.env.NEXT_PUBLIC_ESCRITORIO_ADAPTER === 'preload'`) para o Next trocá-la por um literal no build e descartar o ramo das fixtures; o teste
`src/lib/fixtures/security.test.ts` garante que nada além de `ipc/api.ts` importa o adaptador. `isFixtureAdapter()` (`src/lib/ipc/adapter-kind.ts`) usa as mesmas
comparações: num build `preload` ela vira `return false`.

### Build de produção e build de fixtures (O2-FE-02)

| Comando                                                                       | Adaptador                                                               | `public/fixtures/` e `out/fixtures/`                            |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------- |
| `pnpm --filter @escritorio/web build`                                         | `preload` (padrão do `next.config.ts` na fase `phase-production-build`) | apagada pelo `prebuild`; não existe no `out/`                   |
| `NEXT_PUBLIC_ESCRITORIO_ADAPTER=fixtures pnpm --filter @escritorio/web build` | `fixtures`                                                              | copiada; `out/fixtures/` tem os 3 JSONL e o manifesto (10,2 MB) |
| `pnpm --filter @escritorio/web dev`                                           | sem valor: fixtures (ou o preload, se houver)                           | copiada, salvo com `NEXT_PUBLIC_ESCRITORIO_ADAPTER=preload`     |

- **Ordem de precedência** (documentação do Next 16.4 instalado, `node_modules/next/dist/docs/01-app/02-guides/environment-variables.md`, "Environment Variable Load Order"):
  `process.env` → `.env.$(NODE_ENV).local` → `.env.local` → `.env.$(NODE_ENV)` → `.env`. O Next carrega esses arquivos **antes** de avaliar o `next.config.ts`
  (`loadEnvConfig` em `next/dist/server/config.js`), então a variável do ambiente sempre vence o padrão.
- **Por que o padrão está no `next.config.ts` e não num `.env.production`:** o `.gitignore` da raiz do monorepo ignora `.env*` (só `.env.example` passa), então um
  `apps/web/.env.production` nunca chegaria ao repositório. O `next.config.ts` exporta `config(phase)`: com a variável ausente, `next build` recebe
  `env: { NEXT_PUBLIC_ESCRITORIO_ADAPTER: 'preload' }`; `next dev` não recebe nada.
- **`scripts/sync-fixtures.mjs --mode=build|dev`** (chamado por `prebuild`/`predev`): lê o adaptador na mesma ordem do Next (ambiente, depois os `.env*` de `apps/web`
  com `NODE_ENV` = `production` no build e `development` no dev). No build, só copia quando o adaptador é `fixtures`; em qualquer outro caso **apaga** `public/fixtures/`, e o
  `next build` (que copia `public/` para `out/`) não as publica. No dev, copia, salvo com `preload`. `pnpm run sync` continua sendo o modo dev.
- **Evidência do build `preload`** (2026-10-28): `out/fixtures/` não existe; nenhuma das strings próprias do adaptador (`escritorio-fixture:`, `toolu_fx_`,
  `fixture adapter: the fixtures could not be loaded`, `Pausa encerrada: liberado automaticamente`) aparece em `out/_next`; `out/` tem 3,8 MB em 130 arquivos (o build de
  fixtures tem 14 MB). Ver o relatório `docs/techlead/relatorios/O2-FE-02.1-frontend-performance-seo.md`.

### Hooks (o que as telas importam de `@/lib/ipc`)

| Hook                                                  | Para quê                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useIpcQuery(método, entrada \| null, opções?)`       | uma leitura: `loading` → `ready` (com `refreshing` em refetch) ou `error` (com o `Problem`). `null` = não buscar ainda. Sem corrida (resposta velha é descartada), sem cascata (uma chamada igual em curso é compartilhada). `refetchOnSessionsChanged: ids \| 'all'` e `refetchOn: [canais]` refazem a leitura (rajadas viram uma só, 100 ms) |
| `useIpcPages(método, entrada \| null, { maxItems? })` | todas as páginas de um método paginado (`listProjects`, `listSessions`, `getSessionTimeline`, `getReplaySnapshots`), entregues à medida que chegam; o teto padrão é 25 mil itens (`truncated`)                                                                                                                                                 |
| `useIpcSubscription(canal, listener)`                 | assina um canal `on*` enquanto montado; o listener pode mudar de identidade sem reassinar                                                                                                                                                                                                                                                      |
| `useConnectionState()`                                | o batimento do enlace (`getConnectionState` na hora, depois a cada 5 s e logo que o enlace volta) + `onConnectionState`; vale o mais novo dos dois. `null` antes da primeira leitura (e para sempre sem preload)                                                                                                                               |
| `useIpcLink()`                                        | saúde do enlace janela ↔ app: `connected` \| `reconnecting` \| `unavailable` (ver abaixo)                                                                                                                                                                                                                                                      |
| `isFixtureAdapter()`                                  | `true` quando a API em uso é a de fixtures (tabela da seção 1); a frente A só monta o diálogo nativo simulado nesse caso                                                                                                                                                                                                                       |
| `useEscritorio()`                                     | a API crua, para ações (`sendMessage`, `pauseAgent`...): cada chamada devolve `Result`, nunca lança                                                                                                                                                                                                                                            |

### Saúde do enlace (`useIpcLink`, `src/lib/ipc/link-monitor.ts`)

- **Um batimento por provider** (um monitor por instância de `EscritorioApi`, num `WeakMap`), por mais componentes que usem `useIpcLink`/`useConnectionState`. Ele só roda enquanto
  alguém assina e para quando o último desmonta.
- `getConnectionState` a cada **5 s**, só com `document.visibilityState === 'visible'`; quando a janela volta a ficar visível, confere na hora. Esse método nunca falha no
  main: `ok: false`, exceção ou nenhuma resposta em 5 s (15 s na primeira chamada, enquanto a janela e o adaptador ainda carregam) = enlace caído.
- Caiu: `reconnecting` na hora; novas tentativas depois de **1, 2, 4, 4…** s (visível ou não); depois de **~15 s** sem sucesso, `unavailable` (as tentativas continuam a cada 4 s).
- Qualquer sucesso: `connected`, e todo `useIpcQuery`/`useIpcPages` montado refaz a leitura (o `useConnectionState` mostra o estado novo que o próprio batimento trouxe).
- Num build `preload` sem preload, `unavailable` logo de cara e nenhum batimento.
- **`HOST_UNAVAILABLE` de outro método não derruba o enlace**: é um serviço interno do main fora do ar, não a janela.
- Com o adaptador de fixtures, `api.fixture.setLink('down' | 'up')` simula a queda (seção 2) e o monitor confere na hora, sem esperar o próximo batimento.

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
- `fetch('/fixtures/<nome>.jsonl')` da própria origem (o adaptador recusa URL que não comece por `/`), lido em _streaming_: `parseJsonl` quebra em linhas, valida cada uma
  e devolve lotes de 500, cedendo a vez ao laço de eventos a cada 8 ms de trabalho. Linha inválida = `FixtureParseError` com o número da linha, nunca com o conteúdo.
- O mundo: 3 projetos (Café Aurora, Bistrô Ponto, Clínica Patas), uma sessão cada. **Ao vivo**: `produto-medio`, que revela seus eventos com o relógio. **Precisa de você**:
  `com-erro-e-correcao` (`waiting_user`, `needsAttention`). **Encerrada**: `landing-pequena`. Mais as sessões hospedadas que o usuário criar.

### Opções (`FixtureApiOptions`)

| Opção                            | Padrão                                  | Efeito                                                                                                                                                                     |
| -------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `speed`                          | `30`                                    | velocidade da sessão ao vivo: `1` = tempo real, `'instant'` = tudo já aconteceu. Em dev, `?fixtureSpeed=60` ou `?fixtureSpeed=instant` na URL vence (ignorado em produção) |
| `liveFixture` / `waitingFixture` | `produto-medio` / `com-erro-e-correcao` | quais fixtures viram a sessão ao vivo e a que precisa de você (`null` = nenhuma)                                                                                           |
| `liveStartEvents`                | `150`                                   | eventos já mostrados quando o app abre                                                                                                                                     |
| `clock`                          | relógio do sistema                      | injetável: `createManualClock()` + `await clock.advance(ms)` deixa tudo determinístico                                                                                     |
| `source`                         | `fetch('/fixtures')`                    | de onde vem o texto; testes usam `createDiskFixtureSource()` (`testing.ts`)                                                                                                |
| `seed`                           | `1`                                     | semente dos ids gerados (UUIDv7 com o relógio injetado)                                                                                                                    |
| `hostedStepDelayMs`              | `1500`                                  | pausa entre os passos do roteiro do TechLead hospedado                                                                                                                     |
| `snapshotEvery`                  | `1000`                                  | um snapshot do replay a cada N eventos                                                                                                                                     |
| `validateOutput`                 | `true`                                  | desligar só para medir                                                                                                                                                     |
| `cardMinAgeMs`                   | `700`                                   | idade mínima do cartão de aprovação (`CARD_TOO_RECENT`, SR-077); `0` desliga                                                                                               |

O relógio da sessão ao vivo só anda **enquanto alguém assina** `onEvents`/`onSessionsChanged`/`onNotification` (nenhum timer para ninguém); as leituras alcançam o relógio na hora.

### Cenários (`options.scenario`)

| Campo                                                              | Para exercitar                                                                                                                                         |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `connection: 'live' \| 'catching_up' \| 'stopped'`                 | faixa "Atualizando…" (G6) e ingestão parada                                                                                                            |
| `controlServer: 'up' \| 'down'`                                    | controle fora (G2): `sendMessage`/`pauseAgent`/`stopAgent` respondem `HOST_UNAVAILABLE` em sessão externa                                              |
| `hooks: 'installed' \| 'not_installed' \| 'outdated' \| 'broken'`  | estados dos hooks (G3, Configurações); `broken` traz `issues`                                                                                          |
| `list: 'empty'`                                                    | nenhum projeto e nenhuma sessão                                                                                                                        |
| `emptySession: true`                                               | uma sessão externa sem eventos                                                                                                                         |
| `failMethod: { método \| '*': { code, after?, times?, detail? } }` | falha de propósito, depois de N chamadas e por M chamadas                                                                                              |
| `latencyMs: n \| { método: n }`                                    | atraso de resposta (esqueletos de 300 ms)                                                                                                              |
| `windowFocused: false`                                             | aprovações respondem `WINDOW_NOT_FOCUSED`                                                                                                              |
| `apiKeyConfigured: true`                                           | chave já salva                                                                                                                                         |
| `messageOutcome: 'delivered' \| 'unconfirmed' \| 'failed'`         | fim da vida de uma mensagem                                                                                                                            |
| `hostedSession: 'running'`, `hostedMode`                           | sessão hospedada já em andamento ao abrir o app                                                                                                        |
| `folderPicks: [...]`                                               | sequência do seletor de pasta: `loja`, `settings` (pré-voo), `root` (aviso), `forbidden` (`FOLDER_NOT_ALLOWED`), `cancel`                              |
| `hostedSessionIdLag: ms`                                           | `createHostedSession` devolve `sessionId: null` e a sessão aparece depois (o `system/init`)                                                            |
| `pendingEvents: n` (v1.2, L-03)                                    | linhas do spool ainda não lidas mostradas em `ConnectionState.pendingEvents` enquanto `connection` é `catching_up` (0 nos outros estados). Padrão 1840 |
| `electronSupport: 'supported' \| 'eol'` (v1.2, L-14)               | `ConnectionState.electronSupport`; `eol` = faixa G7. Padrão `supported`                                                                                |
| `link: 'up' \| 'down'`                                             | enlace janela ↔ app já caído ao abrir (ver `setLink`). Padrão `up`                                                                                     |

### Controles do teste e da demo (`api.fixture`, nunca presentes no preload real)

| Função                                                                                     | Efeito                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `api.fixture.ready()`                                                                      | resolve quando o manifesto e as fixtures ao vivo/esperando foram lidos                                                                                                                                                                                                                                                                           |
| `api.fixture.simulateOpenSession(sessionId)`                                               | finge o clique numa notificação do Windows (`onOpenSession`)                                                                                                                                                                                                                                                                                     |
| `api.fixture.setConnection({ ingest?, controlServer?, pendingEvents?, electronSupport? })` | muda o estado da conexão e emite `onConnectionState`. `pendingEvents` só aparece com `ingest: 'catching_up'` (como no main)                                                                                                                                                                                                                      |
| `api.fixture.setLink('down' \| 'up')`                                                      | quebra ou conserta o enlace simulado. Com `down`, **todo invoke** responde `INTERNAL_ERROR` (é o que o preload real dá quando o main para de responder) e o `useIpcLink()` passa a `reconnecting` na hora, `unavailable` depois de ~15 s; `up` volta a `connected`. Os pushes continuam chegando (simplificação, para a cena não perder eventos) |
| `api.fixture.link`                                                                         | o enlace simulado agora (`'up'` \| `'down'`)                                                                                                                                                                                                                                                                                                     |
| `api.fixture.onLinkChange(listener)`                                                       | avisado a cada `setLink` que muda o enlace (o monitor de `src/lib/ipc` escuta para conferir sem esperar); devolve a função de cancelar                                                                                                                                                                                                           |
| `api.fixture.dispose()`                                                                    | para os relógios; a API continua respondendo, mas nada mais se mexe                                                                                                                                                                                                                                                                              |

### Contrato v1.2 no adaptador (O2-FE-02)

| Item                                                             | Como as fixtures fazem                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getMetricsV1` (P-1, L-13)                                       | seção "Métricas" abaixo                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SessionSummary.eventCount` (L-17)                               | o número do manifesto até o JSONL ser lido; depois, os eventos visíveis da sessão                                                                                                                                                                                                                                                                                                                                                                                     |
| `SessionSummary.activeAgentTypes` (L-01)                         | como o main: `agent_type` dos agentes com `agent_start` e sem `agent_end`, na ordem de início, sem repetir, no máximo 33, só em sessão que não está `stopped`/`ended` (a thread principal e os internos ficam fora)                                                                                                                                                                                                                                                   |
| `ConnectionState.pendingEvents` / `electronSupport` (L-03, L-14) | cenário e `setConnection` (acima). `getConnectionState` responde **antes** de as fixtures serem lidas: ele é o batimento do enlace                                                                                                                                                                                                                                                                                                                                    |
| Status de mensagem (v1.2)                                        | sessão **hospedada** com `agentId: null`: `queued` → `sent` (400 ms, entregue ao `streamInput`) → `delivered` (1,6 s, o modelo leu); `interruptSession` e `stopSession` levam as que ainda estão na fila (`queued`/`sent`) a `cancelled`, com um `user_action` `message`/`cancelled` cada (`cancelHostedQueue` em `handlers-control.ts`). Subagente hospedado: `delivered` direto. Sessões externas: como antes (`queued` → `delivered` \| `unconfirmed` \| `failed`) |
| Pausa                                                            | liberação automática em `expiresAt` (570 s): `onControlState` com `running`, `onControlNotice` `{ kind: 'pause_auto_released', target, at, message: 'Pausa encerrada: liberado automaticamente.' }` (texto constante do main) e o `user_action` `resume` automático                                                                                                                                                                                                   |
| `buses` em `get/setSoundSettings` (L-04)                         | `getSoundSettings` traz `ui`, `cena` e `ambiente` (padrão: todos ligados no volume geral, 0,7). Um `setSoundSettings` **sem** `buses` mantém os que já estavam salvos                                                                                                                                                                                                                                                                                                 |
| `backupFileName` (L-05)                                          | `installHooks`/`uninstallHooks` com `backupCreated: true` dão `settings-AAAAMMDD-HHMMSS.json` (hora do relógio do adaptador; só o nome, nunca o caminho); `null` sem backup. `installHooks` sobre `broken`/`outdated` é o reparo                                                                                                                                                                                                                                      |
| `subkind` e `systemSound` em `onNotification` (L-12)             | `question`, `permission` (sessão hospedada), `plan` (`ExitPlanMode`) e `repeated` (3 erros seguidos), como a tabela `TEMPLATE_KIND` do main; o pedido de permissão de sessão externa vai sem `subkind`. `systemSound` = `true` quando o cenário diz `windowFocused: false`                                                                                                                                                                                            |
| `wave` em `getSessionBoard` (L-02)                               | `parseWave` (`handlers-queries.ts`) com a mesma regra do main: "Onda N de M" estrito entre as 10 primeiras linhas não vazias, `N ≤ M`; sem o cabeçalho, `null`. O roteiro hospedado grava um quadro com `**Onda 1 de 2**`; o quadro das 3 fixtures não tem o cabeçalho (`wave: null`)                                                                                                                                                                                 |

### Texto de fim de turno do TechLead hospedado (P-3, aproximação da L-09)

No fim do roteiro, o TechLead emite um evento `stop` (fonte `sdk`, da thread principal) com:

```json
{ "kind": "stop", "payload": { "subtype": "success", "result": "<Markdown já mascarado>" } }
```

- `payload.result` é o texto de fim de turno do SDK (`result` da mensagem `result`), **já mascarado** pelo `redact` do main: Markdown, caminho relativo e um valor trocado pelo
  marcador `[REDACTED:<tipo>]`. O texto da demo é `TURN_RESULT` (`hosted-script.ts`).
- A frente C mostra esse texto no chat como fala do TechLead (pedido P-3 em `docs/techlead/pedidos/O2-FE-02.md`), sempre por `MarkdownView`/`UntrustedContent`.
- No hook `Stop` das sessões externas o equivalente é `payload.last_assistant_message` (as fixtures externas não têm `stop` com `result`).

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
`frontend-ui`: `Bash` e `Edit` com `sessionRule` (`Bash(pnpm add:*)`, `Edit(src/app/**)`), `Write` sem regra (o cartão só oferece "Aprovar só desta vez" e "Negar";
`allow_session` sem regra devolve `CONFLICT`, como o main). O modo de permissão decide quem pergunta (`acceptEdits` dispensa Edit/Write; `auto` dispensa tudo; `dontAsk` e `plan` negam).
`answerQuestion`/`answerPermission` conferem `requestId`, `toolUseId`, `inputSha256` (`INPUT_HASH_MISMATCH`), expiração em 30 min (`REQUEST_EXPIRED`), resposta repetida
(`REQUEST_ALREADY_ANSWERED`), foco da janela e idade do cartão; a confirmação nativa cancelada deixa o pedido pendente. `stopSession` fecha o que estava pendente
(`session_closed`).

### Métricas, quadro e relatório

- **`getMetricsV1`** (`metrics-v1.ts`, O2-FE-02): `computeSessionMetrics` de `@escritorio/core` (snake_case, `docs/dados/metricas.md`) convertido para o `MetricsV1Schema`
  do contrato (camelCase), do mesmo jeito que o main converte os agregados do `packages/db` (`apps/desktop/src/main/ipc/mappers.ts`): só os nomes de campo mudam; as chaves de
  registro são dados (chaves proibidas e vazias saem; listas no teto do contrato).
  - `session`: tudo do core; `asOf` = último evento; `byModel` da sessão = `totals.tokens_by_model`; `byModel` **por agente** é somado aqui dos eventos `usage`
    (deduplicados por `dedupKey`, `"desconhecido"` sem modelo), com a mesma regra do core. Sessão sem eventos (`emptySession`): `events: 0`, `agents: {}`, `tokens: null`.
  - `agent`: os campos do agente + `version`, `scope`, `sessionId`; `agentId: null` = thread principal; agente desconhecido = `NOT_FOUND`.
  - `project`: as fórmulas do `packages/db` (`queries.ts`) sobre as sessões do projeto que têm eventos: totais somados, `workMs`, ondas (`avgDurationMs` das fechadas),
    `byAgentType` (M-15d: execuções fechadas dos agentes do time; tipo visto só aberto tem `runs: 0` e médias `null`), `byArea`, `byModel`, correções, `userActions`,
    gargalos (`<sessão>/<agente>`) e `sessionsList` (mais recente primeiro).
  - **O que as fixtures não sabem fica `null`**: `tasks[].subagentType` (o core guarda o tipo pedido só internamente). `freshness` descreve um cálculo feito agora
    (`stale: false`, `throughSeq` = eventos contados, `computedMs` = relógio do adaptador).
  - Testes (`v12-complete.test.ts`): os três escopos passam no `MetricsV1Schema`; para as 3 fixtures, `from`/`to`, duração, totais, tokens, ondas e cada agente batem com os
    `*.expected.json`; o projeto bate com a soma.
- `getMetrics` (v0, **obsoleto**) continua: `computeSessionMetrics` convertido para `MetricsV0` (`metrics.ts`). A tela de Métricas não o chama mais.
- `getSessionBoard` devolve o último `Write` de `docs/techlead/status.md` (com `wave`, acima); `getAgentReport` devolve o `last_assistant_message` do `agent_end` (ou `unavailable`).

### A tela de Métricas (`src/components/metrics`, `/metricas/`)

Lê só `getMetricsV1` (o contorno da L-13, que paginava `getSessionTimeline` para o Gantt e as categorias, saiu). `model.ts` deriva tudo, sem React:

| Bloco            | Escopo sessão                                                                                                                                                                | Escopo projeto                                                                      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Cartões          | `durationMs`, `totals.tokens`, `totals.toolCalls`, `totals.toolErrors` (`events = 0` → faixa "tudo indisponível")                                                            | `workMs` e os mesmos totais                                                         |
| Duração / Tokens | por agente (`agents`), "Agrupar por lead" pelo catálogo                                                                                                                      | "Duração por tipo de agente" (`byAgentType.totalMs`) e "Tokens por área" (`byArea`) |
| Linha do tempo   | uma barra por tarefa (`tasks[]`, da chamada ao retorno), agrupadas por onda (`waveNumber`; "Sem onda" no fim), a thread principal no topo; sem tarefas, uma barra por agente | "Escolha uma sessão…"                                                               |
| Ações e erros    | `byCategory` (M-07) somado nos agentes; erros por categoria = `byTool[].errors` agrupado pela tabela fixa do M-07                                                            | "Escolha uma sessão…"                                                               |
| Gargalos         | mais lentos (`slowestTasks`, senão `slowestAgents`), mais correções, mais erros, onde travou (`mostWaiting` como espera ou pausa, `largestGaps` como "sem eventos")          | média por tipo, `mostCorrected`, `mostErrors`, `mostWaiting`                        |
| Sessões          | —                                                                                                                                                                            | tabela de `sessionsList` com "Ver no replay"                                        |

A descrição da tarefa é conteúdo de agente: só aparece por `PlainText`.

## 3. A cena (`src/lib/scene`)

`useSceneController({ sessionId, mode })` cria um `SceneStore` (`store.ts`, sem React) lido por `useSyncExternalStore`:

- **Carga**: páginas de 200 eventos de `getSessionTimeline` (o máximo do contrato), reduzidas com o reducer `office-state` de `@escritorio/core` em fatias de 8 ms (cede a vez entre
  elas) e com um _checkpoint_ do estado a cada 500 eventos. Os marcadores (entrada, entrega, erro, permissão, ação sua, onda) saem de cada evento na carga, sem segunda passada.
  O `onEvents` é assinado antes da primeira página e o que chega no meio é descartado se repetido (por `event_id`).
- **Ao vivo**: segue `onEvents`; o relógio parte do último evento e anda na velocidade do adaptador (`api.fixture.speed`; 1 com o IPC real).
- **Replay**: relógio próprio (0,5× a 16×, play/pausa, seek, "pular tempos parados" via `clock.setSkipIdle`). O estado na posição vem do checkpoint mais próximo + no máximo 500 eventos;
  tocando, avança incrementalmente. `getReplaySnapshots` é consultado só para detectar `stateVersion` desconhecido (`oldVersion`).
- **Saída**: `agents` (ordem hierárquica do catálogo, visitantes no fim, quem saiu continua na lista), `engineState` (`SceneState` do motor, `toSceneState` em `scene-state.ts`),
  `summary`, `progress`, `problem`, `oldVersion`, `sessionActive`, e no relógio `loadedMs`, `atEnd`, `idleGaps`. Tudo que não mudou mantém a identidade do objeto.

### Medidas (RNF-04, RNF-05)

`src/lib/scene/perf.test.ts` abre a sessão gerada de 21.664 eventos (`node tests/fixtures/generator/generate.ts --scenario produto-medio --scale 5`, não versionada; o teste é
pulado se o arquivo não existe) pelo mesmo caminho da tela e imprime os números. Na máquina de desenvolvimento (jsdom, Node 24), com outros processos rodando em paralelo:

| Medida                                                                  | Resultado                                   | Meta     |
| ----------------------------------------------------------------------- | ------------------------------------------- | -------- |
| Pronto para tocar (1ª página)                                           | 23 a 66 ms                                  | —        |
| Todos os eventos lidos, reduzidos e marcados                            | 279 a 874 ms                                | ≤ 2 s    |
| Seek (9 saltos, para frente e para trás)                                | pior 3 a 17 ms                              | ≤ 200 ms |
| Maior bloqueio da thread principal na abertura                          | 30 a 65 ms (fatia de 8 ms + GC e agendador) | ≤ 50 ms  |
| Leitura e validação de 32 MB de JSONL (custo do adaptador, não da tela) | 0,8 a 3,4 s, maior bloqueio 25 a 45 ms      | —        |

## 4. Trocar o adaptador pelo IPC real (O2)

1. O preload expõe `window.escritorio` com exatamente as chaves de `IPC_METHOD_NAMES` e valida as saídas com `resultSchema(IPC_CONTRACT[nome].output)`.
2. Nada nas telas muda: `createDefaultApi()` já prefere o preload. O build do instalador (`next build` sem variável) já é `preload` (seção 1).
3. `SceneController` em modo ao vivo assume `ts` ≈ relógio de parede (taxa 1). `getSessionTimeline` precisa devolver os eventos em ordem de `ts`, com cursor estável
   enquanto a sessão cresce, e `onEvents` não pode perder lotes (a tela dedupa por `event_id`).
4. Item que o contrato ainda não tem e que a tela contorna: o texto do TechLead (L-09; aproximação P-3 acima).
5. Os testes continuam usando o adaptador: `createFixtureApi` é independente do preload.

### Preload simulado (`src/test/preload-sim.ts`)

Reproduz, sem importá-la, a semântica de `apps/desktop/src/preload/api.ts` (leia esse arquivo antes de mexer no simulado): chaves exatas de `IPC_METHOD_NAMES`, objeto congelado,
métodos sem entrada chamados sem argumento, saída validada com `resultSchema(spec.output)` (fora do contrato, ou `invoke` rejeitado → `INTERNAL_ERROR`), push validado com
`spec.payload` (inválido não chega), ouvinte recebe **só** o payload e a exceção dele não quebra o canal, `unsubscribe` idempotente. Atrás dele, um "main" falso valida a
entrada com `spec.input` (estrito → `VALIDATION_FAILED`) e responde com **o próprio adaptador de fixtures**; repassa os pushes dele como mensagens IPC cruas.

`createPreloadSim(api)` devolve `{ api, calls, setMainUp, tamper, push, listenerCount, dispose }`. `preload.integration.test.tsx` põe `window.escritorio = sim.api` e prova:
`createDefaultApi()` escolhe o preload; os hooks funcionam de ponta a ponta; **cada** método invoke é chamado com entrada válida e devolve saída válida (o teste falha se
aparecer um método sem caso); erro de negócio chega como `Result`; saída inválida vira `INTERNAL_ERROR`; o main "cai" e volta (`reconnecting` → `unavailable` → `connected`).

## 5. Testes e utilitários

`src/lib/fixtures/testing.ts` (só para testes, usa `node:fs`): `createTestApi()` (fixtures reais do disco + relógio manual), `createDiskFixtureSource()`, `expectedOf(nome)`,
`loadFixtureEvents(nome)`, `must()`. `src/lib/scene/testing.ts`: `createManualEnv()` e `untilLoaded()`. `src/test/preload-sim.ts`: `createPreloadSim()` e `createPreloadApi()`.

Regras de fonte: `src/test/no-node-in-renderer.test.ts` varre todo `src/**` que vai para o app (fora `*.test.*`, `src/test/**` e `src/lib/fixtures/testing.ts`) e reprova
import `node:*`, `require(`, `process.versions`, `process.platform` e `from 'electron'`.

Gancho de fps (RNF-04): `src/lib/engine/engine-loader.ts` instala `exposePerfHook` quando `NEXT_PUBLIC_ESCRITORIO_PERF === '1'` (build de medição) **ou**
`window.escritorioShell?.perfHook === true` (a flag do preload pedida em P-1 ao backend; tipo local `// TODO(contrato): P-1 O2-FE-02`, lida de forma defensiva). A leitura acontece
quando o motor carrega (`perfHookEnabled()`), não no topo do módulo.

Limites conhecidos do adaptador: uma sessão por fixture; as ações do usuário numa sessão encerrada são recusadas (`AGENT_ENDED`/`SESSION_NOT_ACTIVE`); o roteiro hospedado não escreve arquivos
de verdade; `getSessionBoard`/`getAgentReport` só têm o que as fixtures contêm; os textos das notificações vêm do microcopy (`notif.*`).
