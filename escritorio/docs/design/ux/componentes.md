# Inventário de componentes

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

Base: **shadcn/ui** (estilo new-york, já no scaffold) ajustado aos tokens (`packages/design-tokens/README.md`), mais os
componentes próprios. Ícones de controle: `lucide-react`; ícones de **estado** e **área**: próprios
(`@escritorio/brand-assets/icons/status-<id>.svg`, `area-<id>.svg`), 16/20/24 px (`size.icon.sm`/`md`/`lg`),
`currentColor`. Preferir variante a componente novo.

## Estados comuns (valem para todo componente interativo)

| Estado | Regra visual | Tokens |
|---|---|---|
| Padrão | — | do componente |
| Hover | fundo um degrau acima (ou borda `color.line.strong` em campos) | `*.bg-hover`, `color.surface.hover` |
| Foco (teclado) | anel de 2 px com afastamento de 2 px na cor do fundo, só com `:focus-visible` | `color.focus.ring`, `focus.ring.width`, `focus.ring.offset` |
| Pressionado | um degrau abaixo ou sombra interna | `*.bg-pressed`, `shadow.pressed` |
| Desabilitado | `aria-disabled` quando precisa continuar focável (com a razão no tooltip); senão `disabled`; texto `color.fg.disabled` | `button.disabled.*`, `input.disabled-*` |
| Carregando | spinner `loader-circle` no lugar do ícone, rótulo mantido, `aria-busy="true"` | — |
| Erro | borda/ícone de perigo + mensagem de texto associada | `input.border-error`, `input.error-text` |

Transições de estado: `motion.duration.fast` com `motion.easing.ui` (reduzido: `motion-reduced.duration.fast`).

## 1. Base (shadcn/ui ajustado)

| Componente | Variantes | Tokens | Ícone | Acessibilidade |
|---|---|---|---|---|
| `Button` | primária (uma por região), secundária, fantasma, perigo (só ação destrutiva); tamanhos sm/md/lg; só ícone | `button.*` (`button.primary.bg`, `button.secondary.border`, `button.ghost.bg-hover`, `button.danger.bg`, `button.height.md`, `button.padding-x.md`, `button.radius`, `button.gap`) | lucide opcional à esquerda | Só ícone exige `aria-label` + `Tooltip`; alvo ≥ `size.target.min` |
| `Input` | texto, senha (`PasswordInput`), busca | `input.*` | — | `<label>` sempre; erro via `aria-invalid` + `aria-describedby` |
| `Textarea` | auto-altura (4–10 linhas) | `input.*`, `input.textarea-min-height` | — | idem |
| `Select` | simples | `input.*`, `menu.*` | `chevron-down` | Rótulo visível; opções com nome completo |
| `Checkbox` / `RadioGroup` | com descrição | `control.*` | `check` | Rótulo clicável; descrição em `aria-describedby`; alvo do conjunto ≥ 24 px |
| `Switch` | — | `control.track-off-bg`, `control.track-on-bg`, `control.thumb-on`, `control.thumb-off` | — | `role="switch"` + `aria-checked` |
| `Slider` | 0–100 % | `control.slider-*` | — | `aria-valuetext` em % |
| `Tabs` | linha (abas da sessão) | `tabs.*` | — | `tablist`, setas entre abas |
| `SegmentedControl` | 2–3 opções (Gráfico \| Tabela) | `tabs.*`, `chip.neutral-*` | — | `radiogroup` |
| `Tooltip` | texto curto | `tooltip.*`, `motion.duration.tooltip-delay` | — | `aria-describedby`; nunca a única forma de uma informação essencial |
| `Popover` | — | `menu.bg`, `menu.border`, `shadow.overlay`, `z.popover` | — | Foco preso enquanto aberto; `Esc` fecha |
| `Menu` (DropdownMenu) | itens comuns, item destrutivo, separador | `menu.*` (`menu.item-hover`, `menu.item-danger`, `menu.item-danger-hover`) | lucide | `menu`/`menuitem`; setas |
| `Dialog` | modal do app (só para coisas não críticas, ex.: Atalhos) | `dialog.*`, `shadow.dialog`, `z.dialog` | `x` | Foco preso; título; `Esc` |
| `Sheet` | gaveta lateral (lista acessível, painel na compacta, configurar chave) | `panel.*`, `scene-list.*`, `z.drawer`, `z.panel` | `x` | `dialog` não modal na compacta (a cena continua utilizável) |
| `Accordion` | seções do painel | `panel.section-title` | `chevron-right` | Cabeçalhos como `button` com `aria-expanded` |
| `Table` / `DataTable` | densa, ordenável | `color.surface.base`, `color.line.subtle`, `typography.small` | `arrow-down-up` | `th scope`, `aria-sort` |
| `Toast` | info, sucesso, erro, precisa de você | `toast.*`, `z.toast`, `motion.duration.toast-hold` | lucide ou `status-*` | Região viva polida (assertiva só para precisa de você e erro) |
| `Skeleton` | linha, bloco, cartão | `skeleton.base`, `skeleton.highlight` | — | Região com `aria-busy`; texto oculto "Carregando…" |
| `Progress` | determinado, indeterminado | `progress.*` | — | `role="progressbar"` com valor ou sem |
| `Kbd` | tecla | `kbd.*` | — | Texto da tecla por extenso para leitor ("Control mais Shift mais L") |
| `ScrollArea` | — | `color.line.subtle` (barra) | — | Rolável por teclado |

## 2. Casca e navegação

| Componente | Propósito | Variantes e estados | Tokens | Ícone | Acessibilidade |
|---|---|---|---|---|---|
| `TitleBar` | Barra de título personalizada com área arrastável | — | `title-bar.*` | símbolo do app (`app-icon-24.png`) | `banner`; breadcrumb em `nav` "Você está em" |
| `NavRail` | Navegação principal | recolhida / expandida; item padrão, hover, ativo (barra `nav-rail.indicator`), foco | `nav-rail.*` | `plus`, `building-2`, `history`, `chart-column`, `settings` | `navigation` "Principal"; item ativo com `aria-current="page"`; recolhida com tooltip |
| `Banner` | Faixas globais e locais | info, aviso, perigo; com ação; dispensável (info/aviso) | `banner.*` | `info`, `triangle-alert`, `octagon-x` | `region` "Avisos"; texto completo, não só ícone |
| `ConnectionIndicator` | Estado da ingestão | ao vivo, atualizando, leitura parada | `connection.*` | `circle-dot`, `loader-circle`, `unplug` | Botão com nome "Conexão: ao vivo"; popover com detalhes |
| `NeedsYouCounter` | Contador de sessões que precisam de você | some em 0 | `color.status.needs-you.base`, `chip.*` | `status-needs-you` | Nome "2 sessões precisam de você" |
| `ShortcutsDialog` | Lista de atalhos (`Ctrl+/`) | — | `dialog.*`, `kbd.*` | `keyboard` | Tabela por contexto |
| `FilterBar` | Filtros e ordenação | em linha / num popover "Filtros (N)" | `input.*` | `list-filter` | `toolbar` |

## 3. Identidade de agente, área e estado

| Componente | Propósito | Variantes | Tokens | Ícone | Acessibilidade |
|---|---|---|---|---|---|
| `AreaChip` | Área do agente (sempre ícone + nome) | suave (padrão), sólido; sm/md | `color.area.<id>.soft.*` / `color.area.<id>.solid.*`, `chip.height.*`, `chip.padding-x.*`, `chip.radius`, `chip.gap` | `area-<id>` | O texto é o nome da área; a cor é reforço |
| `StatusChip` | Estado do agente ou da sessão | suave (padrão), ponto + rótulo (denso), sólido (raro); com tempo ("· 3 min") | `color.status.<id>.soft.*`, `color.status.<id>.base` (ponto, `chip.dot-size`) | `status-<id>` | Rótulo PT-BR do contrato (trabalhando, pensando, ocioso, pausado, parado, erro, entregue, precisa de você) |
| `OriginChip` | Externa / Hospedada | — | `chip.neutral-*` | `terminal` / `bot` | Texto |
| `Portrait` | Retrato 16 × 16 do personagem | sm (2×, `size.portrait.sm`), md (3×, `size.portrait.md`); visitante | `portrait.bg`, `portrait.border` | — | `img` com `alt` = rótulo do agente; `image-rendering: pixelated`; escala só inteira |
| `PortraitStack` | Até 6 retratos + "+N" | — | `portrait.*` | — | Lista com nome de cada um; "+N" com o total |
| `NeedsYouBadge` | Faixa "Precisa de você · …" em cartões | — | `color.status.needs-you.soft.*` | `status-needs-you` | Texto completo |
| `StateCountChip` | Contagem por estado no HUD | clicável (filtra) | `color.status.<id>.soft.*` | `status-<id>` | "5 trabalhando, filtrar a lista" |

Regra da marca: **área e estado nunca no mesmo formato lado a lado** — área = etiqueta com ícone de área; estado =
ponto/ícone + rótulo. A cor de estado nunca pinta área e vice-versa.

## 4. Prédio e cena

| Componente | Propósito | Variantes e estados | Tokens | Acessibilidade |
|---|---|---|---|---|
| `BuildingFacade` | Fachada em pixel com uma janela por sessão (arte do kit) | janelas `off`, `active`, `needs-you` (pulso), `ended`; andares com rolagem | `color.status.needs-you.base` (pulso), `motion.duration.pulse` | `role="img"` com resumo em texto; janelas não focáveis |
| `SessionCard` | Uma sessão | padrão, hover, foco, precisa de você, encerrada, parando, carregando | `session-card.*` | `article` + `h3` link principal; botões internos depois |
| `SceneViewport` | Contêiner do canvas PixiJS | ao vivo, carregando, desconectado (véu `color.scene.dim`), sem WebGL, replay | `color.scene.backdrop`, `color.scene.dim` | Focável, `role="group"`, `aria-roledescription="cena"`, instruções no `aria-label`; canvas `aria-hidden` |
| `Hud` | Barra sobre a cena | completa (padrão/ampla), compacta (contagens num popover) | `hud.*`, `z.hud` | `toolbar` |
| `SceneList` | Lista acessível (RF-22) | coluna / gaveta; filtros; linhas padrão, hover, selecionada (barra `scene-list.row-indicator`), saíram | `scene-list.*` | `grid`; região viva própria com limite de frequência |
| `SpeechBalloon` (cena, desenhado pelo motor) | Balão de ação | `speech`, `thought`, `status` | `speech-balloon.*` | Equivalente em texto na lista |
| `NameBadge` (cena) | Crachá | time, lead (borda dourada), visitante, `·2` | `name-badge.*` | Equivalente na lista |
| `FloorRing` (cena) | Seleção, hover, halo | seleção, hover, precisa de você (pulso/fixo) | `floor-ring.*` | Indicador de foco da cena |
| `BoardPopover` | Quadro completo (RF-11) | com dados, vazio | `menu.*`, `untrusted.*` | `dialog` não modal com título "Onda 2 de 4" |

## 5. Painel e controle

| Componente | Propósito | Variantes e estados | Tokens | Ícone | Acessibilidade |
|---|---|---|---|---|---|
| `AgentPanel` | Composição do painel do agente | coluna / gaveta; ao vivo / replay (só leitura) / encerrado | `panel.*` | `x` | `complementary`; foco inicial no título |
| `ControlBar` | Mandar mensagem, Pausar/Retomar, Parar | habilitado, desabilitado com motivo, confirmando | `button.*` | `mail`, `pause`, `play`, `square` | Nomes com o agente ("Parar UI") |
| `MessageComposer` | Campo da mensagem | vazio, digitando, perto do limite, acima do limite, mandando, limite por minuto | `input.*`, `input.counter-text`, `input.counter-limit` | `send` | `label` + aviso "chega na próxima ação" em `aria-describedby`; nunca pré-preenchido |
| `CharCounter` | "214 / 8.000" | normal, perto (≥ 7.200), acima | `input.counter-text`, `input.counter-limit`, `input.error-text` | — | Lido só ao passar de limites (região polida) |
| `MessageStatus` | Status de uma mensagem | rascunho, mandando, na fila, entregue, não confirmada, falhou (motivo) | `message-status.*` | `clock`, `check-check`, `circle-help`, `circle-x` | Texto sempre junto do ícone |
| `PauseCounter` | Tempo restante da pausa | normal, aviso (≤ 1 min), liberado | `pause-counter.*` | `pause`, `triangle-alert` | `role="timer"` sem anúncio por segundo; anúncios únicos |
| `Timeline` (painel) | Lista de ferramentas | item ok, item erro, expandido, carregando mais | `timeline.marker-error`, `color.fg.tertiary` | ícones das categorias de `baloes.json` | Lista; itens expansíveis com `aria-expanded` |
| `FileList` | Arquivos tocados | editados, lidos | `typography.mono` | `file-code`, `file-text`, `copy` | Lista com contagem |
| `AuditTrail` | Suas ações (RF-21) | — | `color.fg.secondary` | — | Lista cronológica |

## 6. Conteúdo não confiável e comandos

| Componente | Propósito | Variantes | Tokens | Acessibilidade |
|---|---|---|---|---|
| `UntrustedContent` | Moldura de todo conteúdo de agente/ferramenta, com a origem rotulada (SR-110) | bloco (borda tracejada), bolha (chat), linha (curto); com "Mostrar mais" (64 KB, `untrusted.max-bytes`) | `untrusted.*`, `chat.agent-*` | `figure`/`section` com `aria-label` "{origem}, conteúdo de fora do app" |
| `MarkdownView` | Markdown seguro (SR-105, SR-109) | — | `typography.*`, `color.fg.link` | Títulos rebaixados (h1 → h3…); links "https" com o domínio visível |
| `CommandBlock` | Comando, caminho, saída, diff, JSON (SR-107) | comando, diff (+/−), JSON, saída; recolhido com "+N caracteres" | `command-block.*`, `typography.mono` | Escapes lidos por extenso; botão "Copiar" (copia o texto com os escapes) |
| `SecretChip` | `[REDACTED:<tipo>]` → "segredo mascarado · tipo" (SR-115) | — | `secret-chip.*` | Texto acessível "segredo mascarado, tipo aws"; sem ação de revelar |

## 7. Console (sessão hospedada)

| Componente | Propósito | Variantes e estados | Tokens | Acessibilidade |
|---|---|---|---|---|
| `ModeIndicator` | Modo de permissão + settings do projeto + acesso, sempre visível (SR-114) | padrão, restrito (`plan`, `dontAsk`), permissivo (`acceptEdits`, `auto`), settings carregados | `mode-indicator.*` | `status` com texto completo; o ícone `shield-alert` reforça o permissivo |
| `ChatThread` / `ChatBubble` | Conversa com o TechLead | sua, do TechLead (`UntrustedContent` bolha) | `chat.*` | `log` com região viva polida |
| `QuestionForm` | `AskUserQuestion` | escolha única, múltipla, com "Outro", com preview, respondido | `control.*`, `input.*`, `untrusted.*` | `fieldset`/`legend` por pergunta |
| `PlanCard` | Aprovação do plano | pendente, aprovado, mudanças pedidas | `permission-card.*`, `untrusted.*` | `article` com título |
| `PermissionCard` | Aprovar uma vez / negar / aprovar para a sessão | pendente (trava), pronto, sem foco, enviando, confirmando, respondido, expirado, abortado, sessão fechou, entrada mudou | `permission-card.*`, `command-block.*` | Foco inicial no título; botões travados com `aria-disabled` |
| `ApproveGuard` | Trava de 700 ms visível + janela em foco | travado, pronto | `permission-card.approve-delay` | Razão em `aria-describedby` |
| `PendingList` | Pendências da sessão | com validade | `menu.*`, `color.status.needs-you.base` | Lista; cada item leva ao cartão |

## 8. Novo projeto e configurações

| Componente | Propósito | Variantes | Tokens | Acessibilidade |
|---|---|---|---|---|
| `FolderPicker` | Botão do seletor nativo + caminho + avisos | vazio, escolhendo, escolhido, recusado | `input.*`, `banner.warning-*` | Anuncia o resultado |
| `RadioCardGroup` | Acesso e modo | padrão, com aviso (permissivo) | `control.*`, `card.*`, `banner.warning-*` | `radiogroup` com descrições |
| `PreflightPanel` | O que a pasta tem + escolha | genérico, detalhado (L-19), decisão anterior | `card.*`, `command-block.*`, `banner.warning-*` | `fieldset` |
| `HooksStatus` | Status, versão e problemas dos hooks | instalado, desatualizado, não instalado, quebrado | `color.feedback.*.soft.*`, `chip.*` | Status lido antes das ações |
| `IssueList` | Problemas dos hooks | — | `color.feedback.danger.text` | Lista |
| `PasswordInput` | Chave da API | vazio, digitando (mostrar/ocultar), inválido | `input.*` | Rótulo visível; `aria-pressed` no mostrar |

## 9. Métricas e replay

| Componente | Propósito | Variantes | Tokens | Acessibilidade |
|---|---|---|---|---|
| `MetricTile` | Número grande | valor, indisponível, carregando | `metric-tile.*`, `typography.display` | "Duração: 6 horas e 41 minutos" |
| `BarChart` | Barras horizontais por agente | com hachura de indisponível | `color.chart.*` | `figure` + tabela equivalente |
| `TaskTimelineChart` | Gantt das tarefas | por onda / por área | `color.chart.area.*`, `color.chart.grid` | idem |
| `CategoryChart` | Ações e erros por categoria | — | `color.accent.fill`, `color.feedback.danger.base` | idem |
| `ChartLegend` | Áreas (chip + nome) | — | `color.chart.area.*` | Lista |
| `BottleneckList` | Gargalos | com link para o replay | `card.*` | Lista ordenada |
| `ReplayTransport` | Controles de reprodução | tocando, pausado, carregando, fim | `button.ghost.*`, `menu.*` | `toolbar` |
| `Timeline` (replay) | Trilho com marcadores e cabeça de leitura | carregado parcial, agrupado, zoom | `timeline.*` | `slider` + lista de marcadores |
| `ReplayMarker` | Marcador por tipo | entrada, entrega, erro, permissão, ação sua, onda; agrupado | `timeline.marker-*` | Forma + cor + tooltip; navegável pela lista |
| `ReplaySeal` | Selo "Replay" | — | `replay-seal.*` | Texto |

## 10. Estados vazios e erros

| Componente | Propósito | Tokens | Acessibilidade |
|---|---|---|---|
| `EmptyState` | Ícone + título + frase com próximo passo + até 1 ação primária e 1 secundária | `empty-state.*` | Título como `h2` da região |
| `InlineError` | Erro de uma região com "Tentar de novo" | `banner.danger-*` | `role="alert"` só quando aparece por ação sua; senão `status` |
