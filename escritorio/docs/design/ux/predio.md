# Prédio (RF-06)

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

## 1. Propósito e jornadas

A tela inicial. Mostra **todas as sessões** (ativas e recentes) como janelas de um prédio em pixel art e como cartões
com os detalhes. Responde em 2 segundos: "o que está rodando, quem precisa de mim, onde entro".

- Jornada 1 (acompanhar), passos 2–3: a sessão externa aparece aqui e você entra nela.
- Jornada 3 (conduzir): o botão **Novo projeto** começa aqui.
- Jornada 4 (revisar): sessões encerradas têm **Rever** e **Métricas**.

**Entradas:** abertura do app; `Ctrl+1`; item "Prédio" da navegação; breadcrumb. **Saídas:** cartão → Sessão
(`/sessao/?id=`); **Novo projeto**; **Rever** → Replay; menu do cartão → Métricas, Parar sessão, Apagar histórico.

## 2. Wireframes

### 2.1 Padrão (1440 × 900)

```text
┌nav┬──────────────────────────────────────────────────────────────────────────────────────────────┐
│ ＋ │ ┌ fachada em pixel (kit "building"), uma janela por sessão ───────────────────────────────┐ │
│ ▦ │ │  ▓ ▓ ░ ▓    ← janela acesa (ativa), ▓✦ precisa de você (pulso rosa), ░ encerrada, · apagada │ │
│ ⟲ │ │  ░ · · ·                                                                                  │ │
│ ▥ │ └──────────────────────────────────────────────────────────────────────────────────────────┘ │
│   │ Prédio                                          3 ativas · 1 precisa de você · 9 recentes      │
│   │ [Origem: Todas ▾] [Status: Todos ▾] [Projeto: Todos ▾] [Ordenar: Precisa de você ▾]  [+ Novo projeto]│
│   │ Ativas                                                                                        │
│   │ ┌───────────────────────┐ ┌───────────────────────┐ ┌───────────────────────┐                 │
│   │ │◉ Precisa de você      │ │ loja-admin            │ │ escritorio            │                 │
│   │ │ loja                  │ │ Sessão de hoje, 20:05 │ │ Sessão de hoje, 21:40 │                 │
│   │ │ Sessão de hoje, 21:40 │ │ [Externa] [● Ativa]   │ │ [Hospedada] [● Ociosa]│                 │
│   │ │ [Externa] [● Ativa]   │ │ ▣▣▣ +2  Onda 2     │ │ ▣       Onda 1       │                 │
│   │ │ ▣▣▣▣▣▣ +3 Onda 2  │ │ 5 agentes · há 2 min  │ │ 1 agente · há 40 min  │                 │
│   │ │ 9 agentes · agora     │ │                 [⋯]   │ │                 [⋯]   │                 │
│   │ │ [Abrir permissão] [⋯] │ └───────────────────────┘ └───────────────────────┘                 │
│   │ └───────────────────────┘                                                                     │
│   │ Recentes                                                     Ver tudo no Histórico →          │
│   │ ┌───────────────────────┐ ┌───────────────────────┐ ...                                       │
│ ⚙ │ │ blog · ontem, 09:12   │ │ api · 25 out., 18:03  │                                           │
│   │ │ [Externa] [Encerrada] │ │ [Hospedada] [Parada]  │                                           │
│   │ │ 2 h 13 min   [Rever] [⋯]│ 41 min      [Rever] [⋯]│                                           │
└───┴──────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 Compacta (1024 × 640)

```text
┌n┬────────────────────────────────────────────────────────────────────────┐
│＋│ ┌ fachada: 1 andar visível, rolagem horizontal dos andares ─────────┐ │
│▦ │ │ ▓ ▓✦ ░ ▓ ░ ·                                             1/2 ▸   │ │
│⟲ │ └───────────────────────────────────────────────────────────────────┘ │
│▥ │ Prédio                         3 ativas · 1 precisa de você            │
│  │ [Filtros (2) ▾] [Ordenar ▾]                         [+ Novo projeto]  │
│  │ Ativas                                                                 │
│  │ ┌──────────────────────┐ ┌──────────────────────┐ ┌──────────────────┐│
│  │ │◉ loja …              │ │ loja-admin …         │ │ escritorio …     ││
│⚙ │ └──────────────────────┘ └──────────────────────┘ └──────────────────┘│
└──┴────────────────────────────────────────────────────────────────────────┘
```

- Os 4 filtros viram um botão "Filtros (N)" que abre um popover com os mesmos controles (N = filtros ativos).
- A fachada mostra 1 andar (6 janelas); os demais por "‹ ›" ou rolagem; cada janela continua clicável.
- Grade de cartões com largura mínima `session-card.min-width`: 3 colunas em 1024.

### 2.3 Ampla (1920 × 1080)

```text
┌nav expandida──┬──────────────────────────────────────────────────────────────────────────────────────────────────┐
│ ＋ Novo projeto│ ┌ fachada: até 4 andares ───────────────────────────────────────────────────────────────────┐    │
│ ▦ Prédio      │ └──────────────────────────────────────────────────────────────────────────────────────────┘    │
│ ⟲ Histórico   │ Prédio · filtros em linha · ordenar · [+ Novo projeto]                                          │
│ ▥ Métricas    │ Ativas  [cartão] [cartão] [cartão] [cartão] [cartão]                                            │
│               │ Recentes [cartão] [cartão] [cartão] [cartão] [cartão]                                           │
│ ⚙ Configurações│                                                                                                 │
└───────────────┴──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- 4–5 colunas; a navegação mostra rótulos.

## 3. Componentes

`BuildingFacade`, `SessionCard`, `PortraitStack` (de `Portrait`), `OriginChip`, `SessionStatusChip`, `NeedsYouBadge`,
`FilterBar` (`Select`), `Button` (primária "Novo projeto"), `Menu` (⋯), `EmptyState`, `Skeleton`, `InlineError`,
`Banner` (estados globais), `Toast`. Definições em `componentes.md`.

## 4. Dados

| Elemento | Fonte (contrato) | Regra |
|---|---|---|
| Lista de sessões | `listSessions({ limit: 50, status? , projectId? })` paginado; atualiza em `onSessionsChanged` | "Ativas" = `active`, `idle`, `waiting_user`, `stopping`. "Recentes" = `stopped`, `ended` com `lastEventAt` nos últimos 7 dias, até 12 cartões |
| Nome do projeto | `listProjects` → `ProjectSummary.name` (por `projectId`) | Texto do usuário, mostrado como está (escapado), truncado com "…" em 1 linha e `title` completo no tooltip |
| Título da sessão | `SessionSummary.title`; nulo → "Sessão de {data}" (`startedAt`) | O título vem do Claude Code: dado não confiável curto, mostrado só como texto, nunca como Markdown |
| Origem | `SessionSummary.origin` | `external` → chip "Externa" (ícone `terminal`); `hosted` → "Hospedada" (ícone `bot`) |
| Status | `SessionSummary.status` | Tabela §6.2 |
| Precisa de você | `SessionSummary.needsAttention`; motivo detalhado só nas hospedadas (`listPendingInteractions({ sessionId })`) | Externa: "Precisa de você"; hospedada: "1 permissão", "1 pergunta", "Aprovar o plano" |
| Agentes ativos | `SessionSummary.activeAgents` (número) | Retratos dos agentes ativos: o contrato só tem o número (lacuna **L-01**). Até lá: o número + o retrato do TechLead |
| Onda atual | não existe no contrato (lacuna **L-02**) | Mostrada só quando houver; sem dado, a linha some (nunca "Onda ?") |
| Última atividade | `lastEventAt` | Relativo até 1 h ("agora", "há 5 min"); depois "hoje, 21:40", "ontem, 09:12", "27 out., 18:03" |
| Duração (recentes) | `startedAt`–`lastEventAt` | "2 h 13 min"; < 1 min → "menos de 1 min" |
| Janela da fachada | uma por sessão listada (ativas primeiro, depois recentes) | Estados: `off` (sem sessão naquela janela), `active` (status ativo/ocioso/parando), `needs-you` (`needsAttention`), `ended` (parada/encerrada) |

## 5. Interações e atalhos

- **Abrir a sessão:** clique no cartão (o título do projeto é o link que cobre o cartão) ou `Enter` com o foco nele.
- **Janela da fachada:** clique rola até o cartão correspondente e o destaca por 1,6 s (`motion.duration.pulse`); duplo
  clique abre a sessão. Hover mostra tooltip "loja · Ativa · precisa de você". A fachada não recebe foco de teclado (os
  cartões são o caminho por teclado).
- **Ação de alerta no cartão:** "Abrir permissão"/"Responder pergunta"/"Ver plano" (hospedada) leva ao Console com o
  pedido em foco; externa: "Ver quem precisa" abre o Escritório com o agente selecionado.
- **Menu ⋯ do cartão:** Abrir · Rever · Métricas da sessão · Métricas do projeto · Parar sessão (só ativa; diálogo
  nativo, `confirmacoes.md` C8) · Apagar histórico do projeto (diálogo nativo C9; desabilitado com sessão ativa).
- **Filtros:** Origem (Todas, Externas, Hospedadas), Status (Todos, Ativas, Precisa de você, Encerradas), Projeto (lista
  de `listProjects`). **Ordenar:** Precisa de você primeiro (padrão) · Mais recentes · Projeto (A–Z). Filtros e ordem
  ficam salvos localmente (preferência de UI, SR-113).
- `Ctrl+N` Novo projeto; `Ctrl+1` volta ao prédio de qualquer tela.

## 6. Estados

### 6.1 Tela

| Estado | Quando | O que aparece |
|---|---|---|
| Carregando | primeira chamada de `listSessions` ≥ 300 ms | Fachada com janelas apagadas em `skeleton.base` + 6 cartões `Skeleton`; `aria-busy` |
| Vazio (com hooks) | 0 sessões, hooks instalados | `EmptyState`: `predio.empty.title`, `predio.empty.body`, ação **Novo projeto**; fachada com todas as janelas `off` |
| Vazio (sem hooks) | 0 sessões, `hooks: not_installed` | `EmptyState`: `predio.empty-no-hooks.*` com **Instalar hooks** (primária) e **Novo projeto** (secundária) + faixa G4 |
| Vazio (hooks quebrados) | 0 sessões, `hooks: broken` | `predio.empty-hooks-broken.*` com **Ver hooks** + faixa G2 |
| Vazio por filtro | filtros sem resultado | `predio.empty-filtered.*` com **Limpar filtros** |
| Sem ativas | só recentes | Na seção "Ativas": `predio.no-active` (linha discreta) |
| Ativo | há sessões | Fachada + seções "Ativas" e "Recentes" |
| Atualizando | `ingest: catching_up` | Chip `predio.catching-up` ao lado do título; cartões continuam clicáveis |
| Erro ao listar | `listSessions` falha | `InlineError` `predio.error.*` acima das seções; o que já estava na tela continua |
| Erro ao paginar | "Carregar mais" falha | Linha `predio.error-more` com **Tentar de novo** no lugar do botão |
| Muitas sessões | `nextCursor` não nulo | **Carregar mais** no fim de "Recentes"; a fachada mostra até 4 andares × 6 janelas; acima disso, o último andar mostra "+N" |
| Leitura parada | `ingest: stopped` | Faixa G1; o resumo do topo vira `predio.stale` ("Sem novidades desde 21:40") |
| Controle fora | `controlServer: down` | Faixa G3; "Parar sessão" desabilitado nas externas com o motivo no tooltip |

### 6.2 Cartão de sessão

| Status (`SessionSummary.status`) | Chip | Ícone | Tokens do chip | Ações extras |
|---|---|---|---|---|
| `active` | "Ativa" | `status-working` | `color.status.working.soft.*` | Parar sessão |
| `idle` | "Ociosa" | `status-idle` | `color.status.idle.soft.*` | Parar sessão |
| `waiting_user` | "Esperando você" | `status-needs-you` | `color.status.needs-you.soft.*` | Ação de alerta |
| `stopping` | "Parando…" | `status-stopped` | `color.status.stopped.soft.*` | — |
| `stopped` | "Parada" | `status-stopped` | `color.status.stopped.soft.*` | Rever, Métricas |
| `ended` | "Encerrada" | `status-delivered` | `chip.neutral-*` | Rever, Métricas |

| Variante | Visual |
|---|---|
| Padrão | `session-card.bg`, borda `session-card.border` |
| Hover | `session-card.bg-hover`, borda `session-card.border-hover` |
| Foco | anel `color.focus.ring` (`focus.ring.width` + `focus.ring.offset`) em volta do cartão inteiro |
| Precisa de você | borda `session-card.border-needs-you` com `session-card.border-width-alert`; faixa interna no topo com `NeedsYouBadge` ("Precisa de você · 1 permissão"); pulso suave só na janela da fachada |
| Encerrada/parada | textos em `session-card.ended-text`; sem retratos animados; mostra duração |
| Agente visitante | retrato neutro (roupa de visitante do kit) com tooltip "Visitante" |
| Dado indisponível | linha omitida (onda) ou "indisponível" (duração sem `lastEventAt` confiável) |

## 7. Microcopy

| Chave | Texto |
|---|---|
| `predio.title` | Prédio |
| `predio.summary` | {ativas, plural, one {# ativa} other {# ativas}} · {precisam, plural, =0 {ninguém precisa de você} one {# precisa de você} other {# precisam de você}} · {recentes, plural, one {# recente} other {# recentes}} |
| `predio.summary.none-active` | Nenhuma sessão ativa · {recentes, plural, one {# recente} other {# recentes}} |
| `predio.facade.label` | Fachada do prédio: {ativas, plural, one {# sessão ativa} other {# sessões ativas}}, {precisam, plural, =0 {nenhuma precisa de você} one {# precisa de você} other {# precisam de você}} |
| `predio.facade.window-tooltip` | {projeto} · {status} |
| `predio.facade.more-floors` | +{n} |
| `predio.section.active` | Ativas |
| `predio.section.recent` | Recentes |
| `predio.section.recent-all` | Ver tudo no Histórico |
| `predio.no-active` | Nenhuma sessão ativa agora. |
| `predio.new-project` | Novo projeto |
| `predio.filters` | Filtros |
| `predio.filters.count` | Filtros ({n}) |
| `predio.filter.origin` | Origem |
| `predio.filter.origin.all` | Todas |
| `predio.filter.origin.external` | Externas |
| `predio.filter.origin.hosted` | Hospedadas |
| `predio.filter.status` | Status |
| `predio.filter.status.all` | Todos |
| `predio.filter.status.active` | Ativas |
| `predio.filter.status.needs-you` | Precisa de você |
| `predio.filter.status.ended` | Encerradas |
| `predio.filter.project` | Projeto |
| `predio.filter.project.all` | Todos |
| `predio.filter.clear` | Limpar filtros |
| `predio.sort` | Ordenar |
| `predio.sort.needs-you` | Precisa de você primeiro |
| `predio.sort.recent` | Mais recentes |
| `predio.sort.project` | Projeto (A–Z) |
| `predio.card.untitled` | Sessão de {data} |
| `predio.card.origin.external` | Externa |
| `predio.card.origin.hosted` | Hospedada |
| `predio.card.status.active` | Ativa |
| `predio.card.status.idle` | Ociosa |
| `predio.card.status.waiting-user` | Esperando você |
| `predio.card.status.stopping` | Parando… |
| `predio.card.status.stopped` | Parada |
| `predio.card.status.ended` | Encerrada |
| `predio.card.agents` | {n, plural, =0 {Nenhum agente ativo} one {# agente ativo} other {# agentes ativos}} |
| `predio.card.last-activity` | {quando} |
| `predio.card.wave` | Onda {n} |
| `predio.card.duration` | {duracao} |
| `predio.card.needs-you` | Precisa de você |
| `predio.card.needs-you.permission` | Precisa de você · {n, plural, one {# permissão} other {# permissões}} |
| `predio.card.needs-you.question` | Precisa de você · {n, plural, one {# pergunta} other {# perguntas}} |
| `predio.card.needs-you.plan` | Precisa de você · aprovar o plano |
| `predio.card.action.permission` | Abrir permissão |
| `predio.card.action.question` | Responder pergunta |
| `predio.card.action.plan` | Ver plano |
| `predio.card.action.external` | Ver quem precisa |
| `predio.card.replay` | Rever |
| `predio.card.menu` | Mais ações para {projeto} |
| `predio.card.menu.open` | Abrir |
| `predio.card.menu.replay` | Rever |
| `predio.card.menu.metrics-session` | Métricas da sessão |
| `predio.card.menu.metrics-project` | Métricas do projeto |
| `predio.card.menu.stop` | Parar sessão |
| `predio.card.menu.delete` | Apagar histórico do projeto |
| `predio.card.menu.delete-disabled` | Pare as sessões ativas antes de apagar. |
| `predio.card.visitor` | Visitante |
| `predio.card.more-agents` | +{n} |
| `predio.empty.title` | Nenhuma sessão ainda |
| `predio.empty.body` | Rode `/techlead` no Claude ou comece um **Novo projeto**. |
| `predio.empty-no-hooks.title` | Instale os hooks para começar |
| `predio.empty-no-hooks.body` | Para ver aqui as sessões do Claude Code, o {app} precisa dos hooks. Você também pode começar um Novo projeto, que roda dentro do {app}. |
| `predio.empty-no-hooks.install` | Instalar hooks |
| `predio.empty-hooks-broken.title` | Os hooks precisam de reparo |
| `predio.empty-hooks-broken.body` | Os hooks do {app} foram alterados ou estão incompletos. Repare para as sessões externas voltarem a aparecer. |
| `predio.empty-hooks-broken.action` | Ver hooks |
| `predio.empty-filtered.title` | Nenhuma sessão com esses filtros |
| `predio.empty-filtered.body` | Mude ou limpe os filtros para ver as outras sessões. |
| `predio.catching-up` | Atualizando… |
| `predio.stale` | Sem novidades desde {hora} |
| `predio.error.title` | Não deu para carregar as sessões |
| `predio.error.body` | O que já aparecia continua na tela. Tente de novo; se continuar, reinicie o {app}. |
| `predio.error.retry` | Tentar de novo |
| `predio.error-more` | Não deu para carregar mais sessões. |
| `predio.load-more` | Carregar mais |
| `predio.live.needs-you` | Sessão {projeto} precisa de você. |
| `predio.live.new-session` | Nova sessão em {projeto}. |

## 8. Acessibilidade

- Ordem de foco: barra de título → navegação → título → filtros → **Novo projeto** → seção Ativas (cartões em ordem de
  leitura, esquerda→direita, cima→baixo) → **Carregar mais** → seção Recentes.
- Landmarks: `main` com `h1` "Prédio"; seções com `h2` ("Ativas", "Recentes"); cada cartão é `article` com `h3` (nome do
  projeto, que é o link principal). Lista de cartões em `ul`/`li`.
- Fachada: `role="img"` com `aria-label` = `predio.facade.label`; as janelas não são focáveis.
- Cartão: o link principal tem nome acessível "loja, Sessão de hoje, 21:40, Externa, Ativa, precisa de você, 9 agentes
  ativos"; os botões internos ("Abrir permissão", "Mais ações para loja") vêm depois no foco.
- Região viva **polida** (`aria-live="polite"`) para `predio.live.*`, no máximo 1 anúncio a cada 10 s (os demais são
  agrupados: "3 sessões mudaram de estado").
- Estado nunca só por cor: chip com ícone + texto; borda de alerta + `NeedsYouBadge` com texto.
- Alvos: botões `button.height.sm` ou maior (≥ `size.target.min`); o cartão inteiro é alvo.

## 9. Movimento

| Elemento | Normal | Reduzido |
|---|---|---|
| Cartão novo | aparece com opacidade 0 → 1 e deslocamento de 4 px em `motion.duration.ui` / `motion.easing.enter` | só opacidade em `motion-reduced.duration.ui` |
| Reordenação | os cartões trocam de lugar sem animar a posição (evita "dança") | igual |
| Janela `needs-you` | pulso `animate-needs-you-pulse` (`motion.duration.pulse`, opacidade até `motion.pulse.opacity-min`) | halo fixo (`motion-reduced.*`) |
| Destaque ao clicar na janela | borda de foco por `motion.duration.pulse` | igual, sem fade |
| Luz das janelas | degraus do kit (sem interpolação) | igual |

## 10. Som

Nenhum som próprio da tela. O `precisa-de-voce` de uma sessão nova em "precisa de você" é tocado pela camada global
(`notificacoes.md` §5 e `sons.md` §3.5), não pelo prédio.

## 11. Tokens

`color.surface.app`, `color.fg.strong`, `color.fg.secondary`, `color.fg.tertiary`, `typography.title-1`,
`typography.title-3`, `typography.body`, `typography.small`, `typography.caption`, `space.gutter.page`,
`space.gutter.page-compact`, `space.section`, `space.stack.md`, `session-card.*`, `chip.*`, `chip.neutral-bg`,
`chip.neutral-text`, `chip.neutral-border`, `color.status.working.soft.bg`, `color.status.idle.soft.bg`,
`color.status.needs-you.soft.bg`, `color.status.stopped.soft.bg`, `color.status.needs-you.base`, `portrait.border`,
`size.portrait.sm`, `button.primary.bg`, `button.height.md`, `menu.*`, `empty-state.*`, `skeleton.base`,
`skeleton.highlight`, `motion.duration.ui`, `motion.duration.pulse`, `motion.easing.enter`, `motion.pulse.opacity-min`,
`color.focus.ring`, `focus.ring.width`, `focus.ring.offset`.
