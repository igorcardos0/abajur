# Costuras entre as frentes de apps/web (O1-FE-01b)

Três frentes trabalham em `apps/web` com escopos de arquivo disjuntos. Elas se encontram nestes arquivos. O **dono** pode
trocar o corpo, nunca o nome nem a assinatura exportada; quem consome só importa pelo caminho abaixo.

| Costura                                                                                                | Caminho                                                                                                                                                                                | Dono                                    | Consumidores                                                              |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------- |
| Camada de dados (provider, `useIpcQuery`, `useIpcSubscription`, `useConnectionState`)                  | `src/lib/ipc/index.ts`                                                                                                                                                                 | B                                       | A, C                                                                      |
| Registro da confirmação nativa simulada                                                                | `src/lib/ipc/native-confirm.ts`                                                                                                                                                        | B                                       | C                                                                         |
| View-model da cena e relógio (`useSceneController`, tipos)                                             | `src/lib/scene/`                                                                                                                                                                       | B                                       | A, C                                                                      |
| Hospedeiro do motor (`OfficeCanvas`)                                                                   | `src/lib/engine/office-canvas.tsx`                                                                                                                                                     | B                                       | A                                                                         |
| Preferências de UI                                                                                     | `src/lib/prefs/index.ts`                                                                                                                                                               | A                                       | B, C                                                                      |
| Toast                                                                                                  | `src/components/feedback/toast.tsx`                                                                                                                                                    | A                                       | B, C                                                                      |
| `EmptyState`, `InlineError`                                                                            | `src/components/feedback/`                                                                                                                                                             | A                                       | B, C                                                                      |
| Painel do agente (`AgentPanel`)                                                                        | `src/components/agent-panel/agent-panel.tsx`                                                                                                                                           | C                                       | A (monta no escritório e no replay)                                       |
| Console da sessão hospedada (`SessionConsole`)                                                         | `src/components/console/session-console.tsx`                                                                                                                                           | C                                       | A (aba "Console")                                                         |
| Corpo da tela de métricas (`MetricsView`)                                                              | `src/components/metrics/metrics-view.tsx`                                                                                                                                              | B                                       | A (aba "Métricas"), C (nenhum)                                            |
| `UntrustedContent`, `MarkdownView`, `CommandBlock`, `SecretChip`                                       | `src/components/untrusted/`                                                                                                                                                            | A                                       | C (B não usa)                                                             |
| `AreaChip`, `StatusChip`, `AgentPortrait`                                                              | `src/components/agent/`                                                                                                                                                                | A                                       | C (B não usa: monta o que precisa com o catálogo)                         |
| Cópia de assets da marca para `public/brand/`                                                          | `scripts/sync-brand-assets.mjs`                                                                                                                                                        | A                                       | build                                                                     |
| Cópia das fixtures para `public/fixtures/`                                                             | `scripts/sync-fixtures.mjs`                                                                                                                                                            | B                                       | build                                                                     |
| Hospedeiro do diálogo nativo simulado                                                                  | `src/components/confirm/fixture-native-confirm-host.tsx`                                                                                                                               | C                                       | A (monta em `Providers`, por `next/dynamic`, só com `isFixtureAdapter()`) |
| i18n (`t`, chaves tipadas: textos gerados de `docs/design/ux/microcopy.md` + microcopy própria do app) | `src/lib/i18n/` (`index.ts`, `app-messages.ts`: lead)                                                                                                                                  | lead                                    | todos                                                                     |
| Microcopy própria por frente                                                                           | `src/lib/i18n/texts.shell.ts` / `texts.control.ts` / `texts.data.ts`                                                                                                                   | A / C / B                               | todos, por `t()`                                                          |
| Saúde do enlace (`useIpcLink`) e tipo do adaptador (`isFixtureAdapter`)                                | `src/lib/ipc/use-ipc-link.ts`, `link-monitor.ts`, `adapter-kind.ts`                                                                                                                    | B                                       | A, C                                                                      |
| Só leitura sem enlace                                                                                  | `src/components/shell/read-only.tsx` (`useReadOnly`, `ReadOnlyButton`) e `src/components/agent-panel/link-readonly.ts` (`useLinkReadOnlyReason`), os dois com o texto `ipc.readonly.*` | A, C                                    | A, C                                                                      |
| Abrir link externo (`openExternal` do contrato)                                                        | `src/components/untrusted/external-link-provider.tsx` (`ExternalLinkProvider`, `useExternalOpener`)                                                                                    | A                                       | A, C                                                                      |
| Preload simulado (testes de integração)                                                                | `src/test/preload-sim.ts`                                                                                                                                                              | B                                       | testes                                                                    |
| Harness de testes (jsdom, Testing Library, axe)                                                        | `src/test/`                                                                                                                                                                            | pronto (techlead)                       | todos                                                                     |
| Tema (tokens, shadcn, Tailwind 4)                                                                      | `src/app/globals.css`                                                                                                                                                                  | pronto (techlead); A ajusta             | todos                                                                     |
| Primitivos shadcn base                                                                                 | `src/components/ui/`                                                                                                                                                                   | gerados (techlead); A ajusta aos tokens | todos                                                                     |

## Regras

1. Campo novo num tipo compartilhado (`AgentView`, `SceneClock`...): quem precisa adiciona como **opcional** em
   `src/lib/scene/types.ts` e anota abaixo, em "Pedidos entre frentes". O dono preenche antes de terminar.
2. Enquanto a costura do outro não existe, os testes de tela usam `vi.mock('@/lib/ipc')`, `vi.mock('@/lib/scene')` etc.
   A integração real (adaptador de fixtures + telas) é verificada pelo lead depois.
3. Textos de interface: sempre `t('chave')` de `@/lib/i18n`. Chave que não existe em `microcopy.md` vai para o `texts.*.ts` da sua frente,
   na voz do microcopy, e entra no pedido ao design (`docs/techlead/pedidos/O2-FE-02.md`, P-4). Número, data e plural: `Intl` pt-BR.
4. Nada de `dangerouslySetInnerHTML`, `eval`, `new Function`, estilo inline com conteúdo de agente.

## Pedidos entre frentes

(vazio)

### frontend-ui (frente A, O1-FE-01b.1)

Costuras que a frente A **entrega** (já no lugar, com testes) e o que ela **assume** das outras.

**Prefs (`src/lib/prefs`)** — implementação real. Campos acrescentados (aditivos): `buildingOrigin`, `buildingProject`, `historyPeriod`;
`buildingFilter` ganhou `'ended'`; `defaultZoom` passou a ser `0` (automático) ou `1..4`. Só o que o usuário mudou vai ao `localStorage`
(`useExplicitPrefs()` diz o que é escolha e o que é padrão: a faixa de navegação segue a largura até o usuário alternar). Exports novos:
`updatePrefs`, `useExplicitPrefs`, `DEFAULT_PREFS`, `parsePrefs`, `applyPrefsToDocument`.

**Toast / feedback** — `ToastProvider` + `useToast().show({ kind, title, description?, action?, id? })` (o `id` é opcional e troca o toast anterior de mesmo id).
`EmptyState` ganhou `secondaryAction?`; `InlineError` ganhou `role?` (padrão `alert`). Props antigas intactas.

**Providers** — `src/components/shell/providers.tsx` monta, nesta ordem, `EscritorioProvider` > `ToastProvider` > `TooltipProvider` > filhos + `NotificationBridge`

- `<FixtureNativeConfirmHost/>`. Enquanto o host de C for o stub que lança erro, o app inteiro quebra ao montar: C precisa entregar o corpo antes da integração.

**`OfficeCanvas` (B)** — A usa só props que já existem: `controller`, `onSelectAgent`, `ariaLabel`, `className`, `onOfficeReady`, `insets`, `lighting`,
`reducedMotion` (só quando a preferência não é "seguir o sistema"), `timeScale` (replay). Os comandos do HUD vão **direto na instância `Office`**
(`camera.zoomBy/resetZoom/fitAll/follow`, `setAnimationsPaused`, `sound.setMuted/setVolume/unlock`; A assina `camera` e `board`). Teclas de uma tecla com o foco no
contêiner da cena são do `OfficeCanvas` (ele chama `preventDefault`); A só trata o que ele não trata (`M`, `L`) e as mesmas teclas quando o foco está no HUD.

**`AgentPanel` (C)** — A monta `<AgentPanel sessionId controller mode layout onClose/>` numa coluna (`div[data-region="panel"]`, `side`) ou numa gaveta não modal
(`drawer`, `Sheet`), e **fechar o painel desmarca o agente** (`controller.select(null)`). O painel abre quando o usuário escolhe um agente na cena, aperta `Enter` ou clica numa
linha da lista; `↑`/`↓` na lista só movem a seleção. O landmark `complementary` é do próprio `AgentPanel`.

**Marcadores `data-region`** — F6/Shift+F6 percorrem `titlebar`, `nav`, `content` (o `main`) e `panel`. Telas novas que tenham uma região própria devem marcá-la.

**Helpers de teste** — `src/components/shell/test-support.tsx` (mocks de `@/lib/ipc`, `@/lib/scene`, motor, painel, console, métricas; `renderScreen` com Toast e Tooltip;
`makeSession/makeAgent/makeController/makeFakeOffice`). B e C podem usá-lo.

**Campos do contrato de cena que A lê** (todos já em `src/lib/scene/types.ts`, preenchidos por B): `clock.loadedMs`, `clock.atEnd`, `controller.progress`,
`controller.problem`, `controller.oldVersion`, `controller.sessionActive`.

**Textos que não estão no microcopy** — (O2-FE-02: hoje em `src/lib/i18n/texts.shell.ts`, por `t()`; `pending-texts.ts` e `tp()` não existem mais): nomes de região ("Avisos",
"Notificações do app"), descrições dos atalhos, rótulos de acessibilidade do histórico, da lista e da linha do tempo, "Quadro indisponível", "Ver o quadro"...
Também ficam fora do `t()` os nomes falados das teclas (`SPOKEN` em `src/lib/shortcuts/index.ts`) e os rótulos de estado e de área, que vêm de `@escritorio/brand-assets`
(`ICONS[...].label`), a fonte dos nomes PT-BR dos ícones.

### frontend-performance-seo (frente B, O1-FE-01b.2)

O que a frente B **entrega** nas suas costuras, o que mudou nelas (só acréscimos) e o que ela **assume** das outras. Detalhe e limites: [`docs/dados.md`](docs/dados.md).

**`@/lib/ipc`** — mesmos nomes e assinaturas dos stubs. Exports novos: `useIpcPages(método, entrada | null, { maxItems? })` (todas as páginas de `listProjects`, `listSessions`,
`getSessionTimeline`, `getReplaySnapshots`, entregues à medida que chegam), `createDefaultApi`, `createLazyApi`. `useIpcQuery` compartilha a chamada quando dois componentes pedem o mesmo (sem cascata)
e junta rajadas de `refetchOnSessionsChanged`/`refetchOn` numa leitura só (100 ms). Métodos sem campo (`getApiKeyStatus`...) são chamados **sem argumento**.
`@/lib/ipc/native-confirm` não mudou. O provider sem `api` usa `window.escritorio` ou o adaptador de fixtures (`NEXT_PUBLIC_ESCRITORIO_ADAPTER=fixtures|preload`).

**`@/lib/scene`** — `types.ts` só ganhou campos **opcionais**, todos preenchidos: `AgentView.instance`; `SceneClock.loadedMs`, `atEnd`, `idleGaps`, `skipIdle`, `setSkipIdle`;
`SceneController.engineState`, `summary` (contagens do HUD), `progress` (`{ loaded, total | null }`), `problem`, `oldVersion`, `sessionActive`. `agents` mantém a identidade dos objetos que não mudaram
(memoize por `AgentView`/array). Quem saiu do escritório continua em `agents` com `present: false`. A cena vem do reducer de `@escritorio/core` (não há projeção provisória).
Replay: `seek` é imediato (checkpoint a cada 500 eventos); `play()` no fim recomeça do zero; `setSpeed` aceita qualquer número e encaixa em 0,5 / 1 / 2 / 4 / 8 / 16; em modo ao vivo `play/pause/seek/setSpeed` não fazem nada.
`needsYou.requestId` vem `null` (o reducer não guarda o id do pedido): quem precisa do id lê `listPendingInteractions`/`onInteractionRequest`. `needsYou.kind`: `plan` (ExitPlanMode), `question` (AskUserQuestion), `permission`.

**`OfficeCanvas`** — props antigas intactas; acrescentadas (opcionais) as que A já usa: `onOfficeReady(office | null)`, `insets`, `lighting`, `reducedMotion`, `timeScale`, e `forcePlaceholder` (testes). Sem WebGL, ou se o motor falhar ao
iniciar, o contêiner mostra o _placeholder_ 2D (mesmas props, mesmo teclado). Teclas tratadas no contêiner: setas (`focusToward`), `Shift`+setas (pan), `Tab`/`Shift+Tab` (`focusNext`), `+`/`-`, `0`, `Home`, `F`, `Esc`, `Enter`.
`M`, `L` e atalhos de HUD ficam com A. O motor entra por `import('@escritorio/office-engine')` (chunk à parte).

**Modo determinístico da cena (QA-220, `src/lib/engine/engine-loader.ts`)** — `deterministicMode()` liga a cena congelada para os testes visuais: o preload manda `escritorioShell.deterministic = { seed, minuteOfDay }` (inteiros; `minuteOfDay` 0-1439; qualquer outra coisa = desligado; `TODO(contrato)` P-312) ou o build é gerado com `NEXT_PUBLIC_ESCRITORIO_DETERMINISTIC=1` (semente 1, minuto 600). Ligado, `loadOffice` cria o motor com `deterministic: { seed, minuteOfDay, manualTicker: true }` e relógio fixo, e instala `window.__escritorioTest = { advance(ms), settled() }` (congelado, não enumerável, removido no `release`): `advance` aceita 0 < ms <= 600000, avança o motor e desenha; `settled()` desenha e resolve no próximo quadro pintado (chame antes do screenshot). Desligado, nada muda e nada é exposto.

**`MetricsView`** — props antigas intactas; o escopo `project` aceita `onProjectChange?(projectId)` (a rota põe o id na URL). O escopo `session` busca os eventos do próprio painel (`agent_start/end`, `tool_start`, `question`, `tool_error`)
para o Gantt e as categorias, porque o contrato ainda não tem isso (L-13). `/metricas/?projeto=` é `src/app/metricas/`.

**Adaptador de fixtures para os testes de A e C** — `import { createTestApi, expectedOf, loadFixtureEvents, must } from '@/lib/fixtures/testing'` (só testes: usa `node:fs`).
`createTestApi({ speed, scenario, ... })` devolve `{ api, clock }`; `api.fixture.{ready, simulateOpenSession, setConnection, dispose}`. Cenários em `docs/dados.md`. Quem usa o relógio manual avança com `await clock.advance(ms)`.
O limite de taxa do contrato é por método, em janela deslizante: tentativas recusadas também contam.

**Textos que não estão no microcopy (Métricas)** — rótulos das categorias de ação (`CATEGORY_LABELS` em `src/components/metrics/model.ts`, copiados de `categories` em `docs/design/ux/baloes.json`), e o resumo em texto de cada
gráfico (hoje "TechLead 2 h 10 min · UI 58 min", montado só com peças existentes). Pedido ao design em `docs/techlead/pedidos/O1-FE-01b.md`.

### frontend-cro-analytics (frente C, O1-FE-01b.3)

O que a frente C **entrega** nas suas costuras e o que **assume** das outras. Detalhe e lacunas: `docs/techlead/pedidos/O1-FE-01b.md` (seção "frontend-cro-analytics").

**`AgentPanel`** — props e exports intactos. Escolhe o agente por `controller.selectedKey`; renderiza `null` sem seleção. O foco vai para o título (um `setTimeout(0)` depois de abrir, para vencer o foco automático da gaveta do Radix). `Esc` no campo de mensagem é do composer (`preventDefault`), então o `onRootKeyDown` de A só fecha o painel quando o composer não usou o `Esc`. Em `mode="replay"` o painel não mostra controles (`replay.panel.readonly`). Usa de A: `useOverview` e `useSessionSummary` (origem e estado da sessão), `useBand`, `routes`, `StatusChip`/`AreaChip`/`AgentPortrait`, `UntrustedContent`/`MarkdownView`/`CommandBlock`, `Banner`, `InlineError`, `useToast`; de B: `useIpcQuery`, `useIpcSubscription`, `useConnectionState`, `CATEGORY_LABELS` e `MetricTile`.

**`SessionConsole`** — props intactas. O cabeçalho da sessão (A) pode mostrar o modo da sessão hospedada com `useHostedSessionInfo(sessionId)` de `src/components/console/hosted-info.ts` (`permissionMode`, `access`, `loadProjectSettings`, lidos de `getHostedSessionInfo` desde a O2-FE-02; `null` com `SESSION_NOT_FOUND`) e `modeLabel` de `console/mode-meta.ts`.

**`FixtureNativeConfirmHost`** — corpo real. Registra o handler de `native-confirm.ts`, mostra um diálogo por vez (fila), lê o contexto pela própria API (nome do projeto, sessão, agente, estado dos hooks e da chave, regra da sessão) e responde `false` para qualquer método que o app não confirma. Para `createHostedSession` o diálogo precisa da pasta, que o contrato não carrega (só o `folderToken`): o formulário de Novo projeto a entrega em memória por `rememberPickedFolder` (`confirm/folder-hint.ts`); no app real quem sabe é o main.

**Pedidos a A (frontend-ui)**: `UntrustedContent` não tem origem para a descrição da tarefa ("Descrição do {pai}"), para o plano do TechLead nem para o conteúdo dos arquivos do projeto (pré-voo). A frente C usa `agent-text` com o rótulo do pai; um `kind` próprio para cada um deixaria a etiqueta exata. O `source-rules.test.ts` de A não cobre as pastas de C; a frente C tem o seu em `components/confirm/source-rules.test.ts`.

**Pedidos a B** (resolvidos na O2-FE-02): o adaptador implementa todos os métodos do contrato v1.2.

## O2-FE-02 (integração com o runtime real)

- **B (camada de dados):** `next build` sai `preload` (`next.config.ts`); `NEXT_PUBLIC_ESCRITORIO_ADAPTER=fixtures` gera o build do E2E. `useIpcLink()`: um batimento por provider (`link-monitor.ts`), 5 s, recuo 1/2/4 s, `unavailable` aos ~15 s; ao voltar, as leituras montadas são refeitas. `HOST_UNAVAILABLE` de outros métodos não derruba o enlace. Controles novos das fixtures para os testes: `api.fixture.setLink('down' | 'up')`, `api.fixture.link`, `setConnection({ pendingEvents, electronSupport })`; `getMetricsV1` nos três escopos; `sent`/`cancelled` na sessão hospedada; `pause_auto_released`; `wave`; `stop` hospedado com `payload.result`. `components/metrics/model.ts` exporta a forma v1 (`agentRows`, `taskBars`, `categoryRows`, `sessionBottlenecks`, `projectBottlenecks`); `CATEGORY_LABELS` continua.
- **A (casca):** `ConnectionIndicator` com cinco aparências; faixas G6 (com `pendingEvents`), G7, G8 e "reconectando" (`G8r`); `NotificationBridge` abre o Console para sessão hospedada com pergunta, permissão ou plano (`getSession`), o Escritório no resto e avisa sessão inexistente; o renderer não toca o `systemSound`. `useSessionSummary` usa `getSession`. `test-support.tsx` ganhou `ipcState.link` e `ipcState.fixtureAdapter`.
- **C (controle):** pausa e parada do main (`use-control-sync.ts`), status de mensagem (`use-message-sync.ts`), `getHostedSessionInfo`, Interromper, falas do TechLead (`console/techlead-speech.tsx`), chegada da sessão nova (`session-arrival.ts`), barramentos de som, `backupFileName`. Helpers de teste em `confirm/test-support.tsx`: `overrideApi`, `pushChannel`, `mountWithFixtures`.
