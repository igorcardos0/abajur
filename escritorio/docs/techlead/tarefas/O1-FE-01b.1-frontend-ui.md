# Tarefa O1-FE-01b.1 — Fundação visual, casca, Prédio, Histórico, Escritório e Replay
Para: frontend-ui | De: lead-frontend (instância #2) | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: sonnet

## Contexto
Frente **A** da O1-FE-01b (todas as telas do Escritório, com fixtures). Leia primeiro `docs/techlead/tarefas/O1-FE-01b.0-contexto-comum.md` (vale como parte deste briefing) e `apps/web/SEAMS.md`.
Plano: `docs/techlead/PLANO.md` (RF-06, RF-07, RF-09 a RF-11, RF-13, RF-20 a RF-22; RNF-10). O motor isométrico e a camada de dados são feitos em paralelo por outros
(B e a instância #1 do lead-frontend): você os usa pelas **costuras** (`@/lib/ipc`, `@/lib/scene`, `@/lib/engine/office-canvas`), cujos tipos já estão escritos e cujos corpos hoje lançam erro.

## Objetivo
Entregar a base visual do app e as telas Prédio, Histórico, Escritório (com HUD, lista acessível e quadro) e Replay, com todos os estados da UX, conforme `docs/design/ux/`.

## Entregáveis
1. **Fundação visual**
   - Ajustar os primitivos de `src/components/ui/` que as telas usam aos tokens (README dos tokens, "Ajustes obrigatórios"; `docs/design/ux/componentes.md` §1) e criar o que faltar de §1 (`PasswordInput`, `SegmentedControl`, `Kbd`, `Toast`...). Nenhuma cor/tamanho hardcoded.
   - Componentes próprios de `componentes.md` (§2 a §6), na medida em que as suas telas e as de C precisam: `EmptyState`, `InlineError` (já há versão mínima em `src/components/feedback/`: restilize **mantendo as props**), `Banner`, `Toast`, `ConnectionIndicator`, `NeedsYouCounter`,
     `StatusChip`, `AreaChip`, `StateCountChip`, `AgentPortrait` (+ `src/components/agent/`), `MetricTile` **não** (é de B).
   - **`src/components/untrusted/`**: `UntrustedContent` (moldura tracejada com etiqueta de origem montada só com campos estruturais), `MarkdownView` (Markdown **seguro**, escrito por você, sem dependência: allowlist de elementos, sem HTML cru, links só `https:` com domínio ao lado e
     abertos pelo preload — nesta onda um callback `onOpenExternal`; imagem remota/`data:` vira link de texto; teto de 64 KB + "Mostrar mais"; acima de 1 MiB texto simples), `CommandBlock` (ANSI removido, controles C0/C1/bidi/largura zero como escapes visíveis `⟨U+202E⟩`), `SecretChip` (`[REDACTED:tipo]` → "segredo mascarado · tipo"). C usa tudo isso no painel e no console: documente as props em comentário no topo de cada arquivo e cubra com testes (inclusive vetores de ataque: `<script>`, `javascript:`, `data:`, `[REDACTED:aws]`, bidi).
   - **`src/lib/prefs/index.ts`**: implementação real (localStorage com try/catch, valores padrão, sincronização entre abas via evento `storage`, aplica `html { font-size }` do "tamanho da interface" e `data-motion`). Só preferências de UI; nunca conteúdo de evento.
   - **`src/components/feedback/toast.tsx`**: `ToastProvider` + `useToast()` reais (região `aria-live`, até 3 empilhados, `motion.duration.toast-hold`, assertivo só para `needs-you`/`error`). Decisão do techlead (`docs/design/ux/notificacoes.md`): com a janela **em foco** as notificações do contrato (`onNotification`) aparecem como **toast dentro do app**; sem foco serão notificação do Windows (O2, não implemente).
     Implemente a ponte `onNotification` → toast (usa `document.hasFocus()`/`visibilitychange`), com clique que abre a sessão (`router.push('/sessao/?id=…')`), e a assinatura de `onOpenSession`.
   - **Assets da marca**: `scripts/sync-brand-assets.mjs` real (copia ícones `status-*.svg`/`area-*.svg`/`sprite.svg`, logo, `app-icon-24.png` e o que mais usar de `@escritorio/brand-assets` para `public/brand/`, que já está no `.gitignore`); componente de ícone que usa o `sprite.svg` ou `<img>`; verifique contra a CSP (`apps/desktop/src/main/csp.ts`: `img-src`) e registre pedido em `docs/techlead/pedidos/O1-FE-01b.md` se algo faltar.
2. **Casca** (`docs/design/ux/README.md` §3 a §6): `src/app/layout.tsx` (Server Component) + `src/components/shell/`: barra de título (breadcrumb, `ConnectionIndicator`, `NeedsYouCounter`, área arrastável, reserva dos botões nativos), `NavRail` (recolhida/expandida, faixas de largura), faixas globais G1 a G8 (`Banner`, máx. 2 visíveis + "+N avisos", prioridade e regiões vivas assertiva/polida), `ShortcutsDialog` (`Ctrl+/`) e os atalhos globais de §6 (`Ctrl+1/2/3`, `Ctrl+,`, `Ctrl+N`, `F6`...), `document.title` por tela. Providers montados no layout, nesta ordem: `EscritorioProvider` (B), `ToastProvider`, `TooltipProvider`, e `<FixtureNativeConfirmHost/>` (C).
   O estado global vem de `useConnectionState()` e `useIpcQuery('getHooksStatus', {})`. `src/app/not-found.tsx` e `src/app/error.tsx` próprios (PT-BR).
3. **Prédio** (`/`, `docs/design/ux/predio.md`): fachada, seções (precisam de você, ativas, recentes), cartões de sessão, ordenação/filtros (prefs), estados vazio (inclui G4: hooks ausentes), carregando, erro, "atualizando" (G6), atualização ao vivo via `listSessions` + `onSessionsChanged`.
4. **Histórico** (`/historico/`, `replay.md` §2): lista de execuções com busca/filtros, estados, ação "Rever" para `/replay/?id=`.
5. **Sessão / Escritório** (`/sessao/?id=&aba=`, `escritorio.md`, `acessibilidade.md`): cabeçalho da sessão com abas Escritório · Console (só `origin: "hosted"`, monta `<SessionConsole sessionId/>` de C) · Métricas (monta `<MetricsView scope="session" sessionId/>` de B) e botão **Rever**; aba Escritório com a cena
   (`<OfficeCanvas controller onSelectAgent ariaLabel/>` de B), **HUD** (contagem por estado, dia/noite, som/mudo, zoom, seguir, selo de modo), **lista acessível `SceneList`** (RF-22: `role="grid"`, filtros, "Saíram (N)", região viva com limite de frequência de 1 anúncio / 5 s e preferência de anúncio),
   **quadro na parede** (RF-11: `getSessionBoard`, Markdown seguro, estados `unavailable`), seleção de agente (clique, teclado, lista) e montagem de `<AgentPanel .../>` de C (coluna ao lado em padrão/ampla, gaveta na compacta). Faixas de largura de §3.1. Sons: **não** implemente o motor de áudio (é do engine); implemente o controle de mudo/volume contra `getSoundSettings`/`setSoundSettings`.
   Estados: carregando (esqueleto), vazio (sessão sem eventos), erro, sessão encerrada, leitura parada (G1), atualizando (G6). A cena em si é do motor; os estados da cena que dependem do motor ficam documentados no teste como "coberto pelo engine".
6. **Replay** (`/replay/?id=`, `replay.md`): cena em modo replay (`useSceneController({ mode: 'replay' })`), selo Replay, **linha do tempo** com marcadores (forma + cor, agrupamento a < 6 px, legenda com liga/desliga, zoom `Ctrl+roda`), play/pausa, velocidades 0,5× a 16×, pular para marcador, `Home`/`End`, atalhos de §5 do `replay.md`, controles de agente desligados (`<AgentPanel mode="replay">`), estados (carregando 20 mil eventos com `Progress`, vazio, erro, fim da execução). A linha do tempo é um componente seu (`src/components/replay/`), alimentado por `controller.clock`.
7. **Testes** (ao lado do código): componente de cada tela e de cada componente próprio, com os estados da UX; axe (`seriousViolations`) em Prédio, Escritório+lista, Replay, Histórico, casca, Toast, UntrustedContent/MarkdownView; teclado (lista, linha do tempo, atalhos, foco preso nos diálogos); i18n (nenhum texto fora de `t()`).
8. `apps/web/README.md` curto: estrutura de pastas, como rodar, convenções (`t()`, tokens, `"use client"`), tabela rota → estratégia de renderização (todas estáticas; sessão por query).

## Critérios de aceite
- [ ] Todas as telas acima existem nas rotas combinadas e funcionam com os mocks das costuras em teste.
- [ ] Todos os estados de cada tela (vazio, carregando, erro, ativo e os específicos da spec) têm teste.
- [ ] Microcopy idêntica ao `microcopy.md` (via `t()`); nenhuma string solta.
- [ ] axe sem violações serious/critical nas telas e componentes listados; teclado completo; `prefers-reduced-motion` e `data-motion` respeitados.
- [ ] Nenhuma cor/espaço fora dos tokens; sem `dangerouslySetInnerHTML`; sem Node/SDK no renderer.
- [ ] `tsc --noEmit --incremental false`, `eslint` e `vitest run` nos seus caminhos verdes; Prettier aplicado.

## Escopo de arquivos
- **Pode criar/alterar:** `apps/web/src/app/layout.tsx`, `globals.css`, `page.tsx`, `not-found.tsx`, `error.tsx`, `src/app/historico/**`, `src/app/sessao/**`, `src/app/replay/**`; `src/components/ui/**`, `shell/**`, `feedback/**`, `agent/**`, `untrusted/**`, `building/**`, `office/**`, `replay/**`; `src/lib/prefs/**`, `src/lib/format/**`, `src/lib/shortcuts/**`; `apps/web/scripts/sync-brand-assets.mjs`; `apps/web/README.md`; `apps/web/public/**` (só o que não é gerado); seus testes.
- **Não pode:** `src/lib/ipc/**`, `src/lib/scene/**`, `src/lib/engine/**`, `src/lib/i18n/**`, `src/app/metricas/**`, `src/components/metrics/**`, `src/components/agent-panel/**`, `console/**`, `confirm/**`, `src/app/novo-projeto/**`, `src/app/configuracoes/**`, `scripts/sync-fixtures.mjs`, `package.json`, `next.config.ts`, `tsconfig.json`, `vitest.config.ts`, e tudo fora de `apps/web`.

## Entradas
- UX: `docs/design/ux/README.md`, `predio.md`, `escritorio.md`, `replay.md`, `componentes.md`, `acessibilidade.md`, `notificacoes.md`, `fluxos.md`; marca `docs/design/brand-guide.md`, `docs/design/icones.md`, `docs/design/tipografia.md`, `docs/design/contraste.md`; dicionário de balões `docs/design/ux/baloes.md` (só para entender o que a cena mostra; o texto vem pronto em `AgentView.actionText`/`balloonText`).
- Contrato: `packages/contracts/src/ipc.ts`, `agents.ts`, `events.ts`; `docs/contratos/ipc.md`, `eventos.md`. Tokens: `packages/design-tokens/` (README e `generated/`). Marca: `packages/brand-assets/` (README).
- Costuras: `apps/web/SEAMS.md`, `src/lib/ipc/index.ts`, `src/lib/scene/types.ts`, `src/lib/engine/office-canvas.tsx`, `src/components/agent-panel/agent-panel.tsx`, `console/session-console.tsx`, `metrics/metrics-view.tsx`.

## Restrições
- Next 16 export estático (`output: 'export'`, `trailingSlash`); Server Components por padrão, folhas cliente; `useSearchParams` sob `<Suspense>`.
- Sessão por query (`?id=`), nunca segmento dinâmico. Navegação com `next/link`/`router` (sem `<a href>` que recarregue).
- Lacunas L-01 a L-20 (relatório `docs/techlead/relatorios/O0-DS-01.3-design-ux-ui.md`): o que a sua tela precisa e o contrato não dá → tipo local `TODO(contrato)` + pedido.
- Se faltar um campo em `AgentView`/`SceneClock`, acrescente **opcional** em `src/lib/scene/types.ts` e anote em `SEAMS.md` (B preenche).

## Fora de escopo
Motor isométrico e sons procedurais (instância #1); camada de dados e fixtures (B); painel do agente, console, novo projeto, configurações, confirmações (C); métricas (B); notificação nativa do Windows (O2); modo apresentação e omissão de imagens (cancelados pelo usuário).

## Entrega
Relatório (formato PROTOCOLO §6, subagente) como **texto da resposta final**, com a lista de arquivos, comandos rodados e resultado, desvios e pendências. Não escreva arquivo de relatório.
