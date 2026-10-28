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
| `/metricas/?projeto=`                            | Métricas                               | estática (frente B)                                               |
| `/novo-projeto/`, `/configuracoes/?secao=`       | Novo projeto, Configurações            | estáticas (frente C)                                              |

## Convenções

- **Texto**: todo texto visível sai de `t('chave')` (`@/lib/i18n`). Chave que ainda não existe no microcopy fica em `src/lib/format/pending-texts.ts` (`tp()`), com pedido registrado em `docs/techlead/pedidos/O1-FE-01b.md`. O teste `source-rules.test.ts` reprova texto solto em JSX e chave inexistente.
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
Como funciona, como acrescentar um cenário, como trocar pelo IPC real e as medidas de desempenho: [`docs/dados.md`](docs/dados.md).
