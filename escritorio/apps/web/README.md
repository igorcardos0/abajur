# @escritorio/web

Renderer do Escritório (nome provisório **Abajur**): Next 16 em **export estático** (`output: 'export'`, `trailingSlash: true`), servido por `app://` no Electron.
React 19, Tailwind 4, shadcn/Radix, TypeScript estrito. Não é um site: sem SEO, sem rede externa, sem Node no renderer.

## Como rodar

```sh
pnpm --filter @escritorio/web dev        # sync de assets e fixtures + next dev em http://127.0.0.1:3417
pnpm --filter @escritorio/web build      # sync + export estático em out/
pnpm --filter @escritorio/web test       # vitest (jsdom + Testing Library + axe)
pnpm --filter @escritorio/web lint
pnpm --filter @escritorio/web typecheck
```

`sync` copia `@escritorio/brand-assets` (ícones, logo, `app-icon-*.png`) para `public/brand/` (`scripts/sync-brand-assets.mjs`) e as fixtures para
`public/fixtures/` (`scripts/sync-fixtures.mjs`). Os dois diretórios estão no `.gitignore`.

## Estrutura

| Pasta                                                                    | O que tem                                                                                                                                                                        |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/`                                                               | Rotas (Server Components finos que montam uma folha cliente), `layout.tsx`, `not-found.tsx`, `error.tsx`, `globals.css` (tokens, tema, foco)                                     |
| `src/components/ui/`                                                     | Primitivos shadcn ajustados aos tokens (`button`, `input`, `select`, `tabs`, `dialog`, `sheet`...) mais `BrandIcon`, `Kbd`, `PasswordInput`, `SegmentedControl`, `LabeledSelect` |
| `src/components/shell/`                                                  | Casca: `AppShell`, `TitleBar`, `NavRail`, faixas globais G1 a G8, atalhos, `Providers`; `test-support.tsx` (mocks de teste)                                                      |
| `src/components/feedback/`                                               | `Toast` (+ ponte de notificações), `Banner`, `EmptyState`, `InlineError`, anúncios em região viva                                                                                |
| `src/components/agent/`                                                  | `AgentPortrait`, `StatusChip`, `AreaChip`, `StateCountChip`, `OriginChip`, `PortraitStack`                                                                                       |
| `src/components/untrusted/`                                              | **Tudo o que vem de agente ou ferramenta**: `UntrustedContent`, `MarkdownView` (seguro, sem dependência), `CommandBlock`, `SecretChip`                                           |
| `src/components/building/`                                               | Prédio: fachada em pixel, cartões de sessão, filtros                                                                                                                             |
| `src/components/office/`                                                 | Sessão: cabeçalho com abas, HUD, lista acessível (RF-22), quadro, `SceneWorkspace` (compartilhado com o replay)                                                                  |
| `src/components/replay/`                                                 | Histórico, replay, linha do tempo, transporte                                                                                                                                    |
| `src/components/{agent-panel,console,confirm,metrics}/`                  | Outras frentes (C, B): painel do agente, console, diálogo nativo simulado, métricas                                                                                              |
| `src/lib/ipc/`, `src/lib/fixtures/`, `src/lib/scene/`, `src/lib/engine/` | Camada de dados, adaptador de fixtures, projeção da cena, hospedeiro do motor (frente B)                                                                                         |
| `src/lib/prefs/`, `src/lib/format/`, `src/lib/shortcuts/`                | Preferências de UI, datas/durações/problemas, atalhos globais                                                                                                                    |
| `src/lib/i18n/`                                                          | `t()` e as 793 chaves geradas de `docs/design/ux/microcopy.md`                                                                                                                   |

As costuras entre as frentes e quem é dono de cada arquivo estão em [`SEAMS.md`](SEAMS.md).

## Rotas e renderização

Tudo é estático. A sessão vai por **query string** (`?id=`), nunca por segmento dinâmico; `useSearchParams` fica sob `<Suspense>`.

| Rota                                             | Tela                                   | Renderização                                                      |
| ------------------------------------------------ | -------------------------------------- | ----------------------------------------------------------------- |
| `/`                                              | Prédio                                 | estática; dados no cliente (`listSessions` + `onSessionsChanged`) |
| `/sessao/?id=&aba=escritorio\|console\|metricas` | Sessão (Escritório, Console, Métricas) | estática; `Suspense` + leitura da query no cliente                |
| `/replay/?id=&t=`                                | Replay                                 | estática; `Suspense` + query                                      |
| `/historico/`                                    | Histórico                              | estática; dados no cliente                                        |
| `/metricas/?projeto=`                            | Métricas (`getMetricsV1`)              | estática (frente B)                                               |
| `/novo-projeto/`, `/configuracoes/?secao=`       | Novo projeto, Configurações            | estáticas (frente C)                                              |

## Convenções

- **Texto**: todo texto visível sai de `t('chave')` (`@/lib/i18n`). O `t()` lê o `microcopy.md` gerado e, depois, a microcopy própria do app em `src/lib/i18n/texts.shell.ts` (casca, prédio, escritório, replay), `texts.control.ts` (painel, console, Novo projeto, Configurações, diálogo simulado) e `texts.data.ts` (camada de dados, Métricas). Texto novo vai para o arquivo da sua área, na voz do microcopy; o pedido para o design adotá-lo fica em `docs/techlead/pedidos/O2-FE-02.md` (P-4). `app-messages.test.ts` reprova chave repetida entre os arquivos ou já presente no microcopy; os `source-rules.test.ts` reprovam texto solto em JSX e chave sem uso.
- **Tokens**: só as classes dos tokens `semantic`/`component` (`bg-surface-base`, `text-fg-secondary`, `h-button-height-md`, `p-inset-panel`...). Nada de hex, de `rgb()` nem de paleta do Tailwind (`bg-white`); o mesmo teste confere. Durações e curvas: `duration-(--esc-motion-duration-fast)`, `ease-ui`.
- **`"use client"` só nas folhas**: páginas e `layout.tsx` são Server Components; a interatividade (menus, formulários, dados) fica em componentes marcados.
- **Conteúdo não confiável** (README de UX, seção 8): texto de agente ou ferramenta só entra na tela por `UntrustedContent`, `MarkdownView`, `CommandBlock` ou `PlainText`. Nunca em título, botão, menu ou atributo sem passar por `toSafeLabel`. Proibidos `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function`.
- **Preferências** (`usePrefs`): só estado de interface no `localStorage`; nunca conteúdo de evento.
- **Estados**: toda tela trata carregando (esqueleto só depois de 300 ms, com `aria-busy`), vazio, erro (o que já estava na tela fica) e os estados próprios da spec.
- **Acessibilidade**: landmarks, um `h1` por tela (o foco vai para ele ao navegar), foco visível (anel de `focus.ring.*`), teclado completo, regiões vivas com limite de frequência, `prefers-reduced-motion` e `data-motion` respeitados.
- **Testes** ficam ao lado do código. Telas usam `vi.mock('@/lib/ipc')` e `vi.mock('@/lib/scene')` com os helpers de `src/components/shell/test-support.tsx`; cada tela tem teste axe sem violações `serious`/`critical`.

## Camada de dados

As telas leem por `useIpcQuery`/`useIpcPages`/`useIpcSubscription`/`useSceneController` (`src/lib/ipc`, `src/lib/scene`); a API por trás é o preload real (O2) ou o adaptador de fixtures
(`src/lib/fixtures`, carregado sob demanda), escolhido por `NEXT_PUBLIC_ESCRITORIO_ADAPTER=fixtures|preload`. Em dev, `?fixtureSpeed=60` (ou `instant`) acelera a sessão ao vivo.

Builds (O2-FE-02):

| Comando | Adaptador | `out/fixtures/` |
| --- | --- | --- |
| `pnpm --filter @escritorio/web build` | `preload` (padrão do `next.config.ts` na fase de build): o build do app e do instalador, sem código de fixtures em nenhum chunk | não existe (o `prebuild` apaga `public/fixtures/`) |
| `NEXT_PUBLIC_ESCRITORIO_ADAPTER=fixtures pnpm --filter @escritorio/web build` | fixtures (E2E do QA) | existe |
| `pnpm --filter @escritorio/web dev` | fixtures, ou o preload quando ele existe | copiado no `predev` |

O `postbuild` (`scripts/flatten-segments.mjs`) grava a cópia "achatada" dos payloads de segmento (`historico/__next.historico.__PAGE__.txt`), que é o caminho que o roteador do export pede: sem ela, cada prefetch e cada navegação dava 404 em `app://` e caía num recarregamento completo da página.

Enlace com o app: `useIpcLink()` (`connected | reconnecting | unavailable`, um batimento de `getConnectionState` por provider, a cada 5 s) alimenta o indicador da barra de título, as faixas G8 e "reconectando" e o modo só leitura (`useReadOnly` da casca; `useLinkReadOnlyReason` do painel e do console, com o mesmo texto `ipc.readonly.*`). Testes de integração do caminho real: `src/test/preload-sim.ts` espelha `apps/desktop/src/preload/api.ts` (se o preload mudar, mude o simulado junto) e roda cada método do contrato contra o adaptador de fixtures. `src/test/no-node-in-renderer.test.ts` reprova Node e Electron no código que vai para a janela.

CSP sem `unsafe-eval`: `src/instrumentation-client.ts` (roda antes do app) liga `z.config({ jitless: true })` (`src/lib/zod-jitless.ts`), e a sonda `new Function("")` do zod não roda; medido no Electron, 0 violações por carga. Fronteira de confiança (SEC-009): só `src/lib/scene/store.ts` e `src/lib/fixtures/**` importam `@escritorio/core/trusted` (`trustRedacted`), regra de lint em `eslint.config.mjs`; a cena reduz em lote com `reduceMany` (SEC-006).
Como funciona, como acrescentar um cenário, como trocar pelo IPC real e as medidas de desempenho: [`docs/dados.md`](docs/dados.md).

## Painel, console, novo projeto e configurações

Frente C (O1-FE-01b.3). Tudo funciona contra o adaptador de fixtures; nada chama o SDK nem o Node.

| Tela                        | Onde                                                                                            | O que tem                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Painel do agente            | `src/components/agent-panel/` (`AgentPanel`, montado por A no Escritório e no Replay)           | identidade, estado e tempo; mandar mensagem (8.000 pontos de código, `Ctrl+Enter`, status fila/entregue/falha por `onMessageStatus`, 10 por minuto); pausar/retomar com contador até `expiresAt`; parar (a confirmação é o diálogo nativo, a UI só chama `stopAgent`); seções Tarefa, Linha do tempo, Arquivos, Relatório, Métricas e Suas ações. No replay é só leitura |
| Console da sessão hospedada | `src/components/console/` (`SessionConsole`)                                                    | indicador permanente do modo (SR-114), chat com o TechLead, cartões de pergunta (`AskUserQuestion`), plano (`ExitPlanMode` como permissão) e permissão, com a trava de 700 ms e a janela em foco; fila de pendências; mudar modo e parar sessão                                                                                                                          |
| Novo projeto                | `src/app/novo-projeto/` + `src/components/new-project/`                                         | pasta (seletor nativo, só o `folderToken`), acesso (login ou chave), os 5 modos do contrato, descrição, pré-voo e `createHostedSession`; depois abre `/sessao/?id=&aba=console`                                                                                                                                                                                          |
| Configurações               | `src/app/configuracoes/` + `src/components/settings/` (`?secao=hooks\|acesso\|sons\|aparencia`) | hooks (instalar, atualizar, reparar, desinstalar, verificar), chave da API, mudo e volume, aparência                                                                                                                                                                                                                                                                     |
| Diálogo nativo simulado     | `src/components/confirm/` (`FixtureNativeConfirmHost`)                                          | o Windows abre estes diálogos no app instalado; aqui um diálogo marcado como simulação, com o texto exato de `confirm.*`, **Cancelar** como padrão, `Esc` cancela, foco preso                                                                                                                                                                                            |

Regras que valem nestas telas (conferidas por `src/components/confirm/source-rules.test.ts`):

- Conteúdo de agente só dentro de `UntrustedContent`, `MarkdownView`, `CommandBlock` ou `PlainText`. Título do cartão de permissão, botões e menus são texto fixo do app; o `title` que o agente manda no pedido nunca aparece.
- **Nenhum atalho aprova nada.** Aprovar (uma vez, para a sessão, o plano, as respostas) só habilita depois de o cartão ficar a metade visível por 700 ms com a janela em foco (`approve-guard.ts`); o foco inicial de um cartão é o título.
- Não existe o modo que pula as permissões: os 5 modos vêm de `HOSTED_PERMISSION_MODES`. `acceptEdits` e `auto` mostram o aviso e pedem a confirmação nativa ao começar (C2) e ao elevar (C3).
- A chave da API só existe no campo enquanto o usuário digita. Depois de salva o campo é esvaziado e ela não volta ao DOM, a log nem a `localStorage`.
- Mensagens e rascunhos ficam só em memória (`control-store.ts`); o texto de uma mensagem antiga não volta depois de reabrir o app (a trilha só guarda o hash).
- Textos que não estão no microcopy ficam em `src/lib/i18n/texts.control.ts` e saem por `t()`, com pedido em `docs/techlead/pedidos/O2-FE-02.md`.

A fonte do painel é `controller.events` (a sessão até a posição do relógio), então o mesmo código serve ao vivo e no replay; Métricas e Relatório vêm de `getMetricsV1` (escopo `agent`)/`getAgentReport`.

Sobre o runtime real (O2-FE-02): a pausa e a parada vêm do main (`getControlState` ao abrir, depois `onControlState` e `onControlNotice`, em `agent-panel/use-control-sync.ts`; o `control-store.ts` só guarda o que a tela mostra e as mensagens); o status das mensagens segue `queued → sent → delivered | failed | cancelled` (`use-message-sync.ts`, também no console); o console lê modo, acesso e estado de `getHostedSessionInfo`, tem **Interromper** (`interruptSession`) e mostra as falas de fim de turno do TechLead (`stop` com `payload.result` ou `last_assistant_message`, sempre em `UntrustedContent`; aproximação da L-09 até o contrato ter o texto do assistente); o Novo projeto espera a sessão aparecer pelo `hostedSessionId` quando `createHostedSession` devolve `sessionId: null` (`new-project/session-arrival.ts`). O diálogo nativo simulado só é montado com o adaptador de fixtures (`isFixtureAdapter()`, por `next/dynamic`).
Testes: `agent-panel/`, `console/`, `new-project/`, `settings/` e `confirm/` (componente, axe, teclado, segurança e integração com `createFixtureApi` dentro do `EscritorioProvider`: `test-support.tsx` de `confirm/` e `console/`).
