# Escritório: cena, HUD e lista acessível (RF-07 a RF-11, RF-20, RF-22)

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

## 1. Propósito e jornadas

O escritório isométrico de **uma sessão**: o time aparece como pessoas num lugar. É a tela que você acompanha, mostra
para os outros e de onde controla os agentes (pelo painel). Precisa ser legível de longe (vídeo) e totalmente usável
por teclado e leitor de tela (lista acessível, RF-22).

- Jornada 1, passos 3–5: ver os leads chegarem, os subagentes sentarem, clicar num agente.
- Jornada 2, passos 1–2: notar o agente errado e abrir o painel.
- Jornada 4: a mesma cena em modo replay (`replay.md`).

**Entradas:** cartão do prédio; notificação (`onOpenSession`); breadcrumb; fim do novo projeto (hospedada abre no
Console, com a aba Escritório ao lado). **Saídas:** painel do agente (mesma tela); abas Console/Métricas; **Rever**;
breadcrumb → prédio.

## 2. Estrutura da tela

| Faixa | Topo | Esquerda | Centro | Direita |
|---|---|---|---|---|
| Todas | Cabeçalho da sessão (40 px): abas **Escritório · Console · Métricas**, **Rever**, menu ⋯ | Lista acessível (coluna ou gaveta) | Cena (canvas) com o **HUD** sobreposto no topo | Painel do agente (coluna ou gaveta) |

### 2.1 Padrão (1440 × 900), com lista aberta e painel aberto

```text
┌nav┬───────────────────────────────────────────────────────────────────────────────────────────────┐
│   │ [Escritório] [Console] [Métricas]                                     [Rever] [⋯]             │ cabeçalho da sessão
│   ├────────────────┬───────────────────────────────────────────────┬──────────────────────────────┤
│   │ Agentes (11) ✕ │ ┌HUD──────────────────────────────────────────┐│ ▣ UI · frontend-ui        ✕  │
│   │ [Só ativos ▾]  │ │loja · Onda 2 de 4 │◉1 ⚠1 ●5 ◌2 ○3│● Ao vivo ☾ 🔈 −2×+ ││ [Frontend] [● trabalhando]   │
│   │ ▣ TechLead     │ └─────────────────────────────────────────────┘│ Editando apps/…/page.tsx     │
│   │   Pensando…  ◌ │      ┌──────────┐    ╱╲  janela: noite           │──────────────────────────────│
│   │ ▣ Frontend     │      │ quadro   │   ╱  ╲                         │ [Mandar mensagem]            │
│   │   Delegando… ● │      │ Onda 2   │  sala do TechLead              │ [Pausar] [Parar]             │
│   │ ▶▣ UI          │      └──────────┘       ▣ "Pensando…"            │──────────────────────────────│
│   │   Editando…  ● │   ilha Frontend         ilha Backend              │ Tarefa ▸                     │
│   │ ▣ Perf/SEO     │   ▣ ▣  "Editando apps/…/page.tsx"                │ Linha do tempo ▸             │
│   │   Rodando…   ● │   ▣ ▣  ◎ (anel de seleção)   ▣ ▣                 │ Arquivos ▸                   │
│   │ ▣ Backend      │                                                 │ Relatório ▸                  │
│   │   Erro no Bash⚠│   … 8 ilhas, porta, área de visitantes          │ Métricas ▸                   │
│   │ …              │                                                 │ Suas ações ▸                 │
│   └────────────────┴───────────────────────────────────────────────┴──────────────────────────────┘
```

Lista: `scene-list.width.standard`; painel: `panel.width.standard`; a cena ocupa o resto (mínimo 560 px CSS; abaixo
disso a lista vira gaveta automaticamente).

### 2.2 Compacta (1024 × 640)

```text
┌n┬───────────────────────────────────────────────────────────────────────────┐
│ │ [Escritório] [Console] [Métricas]                          [Rever] [⋯]    │
│ ├───────────────────────────────────────────────────────────────────────────┤
│ │ ┌HUD──────────────────────────────────────────────────────────────────────┐│
│ │ │loja · Onda 2 │ 11 agentes ▾ │ ◉ 1 precisa de você │ ● Ao vivo │ [≡] [⋯]  ││
│ │ └──────────────────────────────────────────────────────────────────────────┘│
│ │                  cena em tela cheia (zoom 2× ou o maior que couber)        │
│ │         ┌ gaveta do painel (sobreposta, panel.width.compact) ─────────┐   │
│ │         │ ▣ UI · frontend-ui                                      ✕  │   │
│ │         │ …                                                          │   │
│ │         └─────────────────────────────────────────────────────────────┘   │
└─┴───────────────────────────────────────────────────────────────────────────┘
```

- A lista acessível vira **gaveta à esquerda** (`scene-list.width.compact`, `z.drawer`), aberta por **[≡]** ou
  `Ctrl+Shift+L`. O painel vira **gaveta à direita** (`panel.width.compact`, `z.panel`) por cima da cena; a câmera
  desloca para o agente selecionado não ficar atrás da gaveta.
- No HUD, as contagens por estado viram **"11 agentes ▾"** (popover com a mesma lista de contagens); dia/noite, som e
  zoom vão para o menu **[⋯]** do HUD.

### 2.3 Ampla (1920 × 1080)

```text
┌nav expandida┬──────────────────────────────────────────────────────────────────────────────────────────────────┐
│             │ abas · Rever · ⋯                                                                                  │
│             ├──────────────────┬───────────────────────────────────────────────────────┬────────────────────────┤
│             │ lista (400)      │ HUD completo numa linha                               │ painel (440)           │
│             │                  │ cena a 2× (1080p) com o escritório inteiro visível     │                        │
└─────────────┴──────────────────┴───────────────────────────────────────────────────────┴────────────────────────┘
```

## 3. HUD (sobreposto ao topo da cena)

`hud.height` numa linha; fundo `hud.bg`, borda `hud.border`, raio `hud.radius`, espaços `hud.gap`/`hud.padding`.
Fica dentro da área da cena, com `z.hud`, e não cobre o quadro na parede (a câmera reserva a faixa do HUD).

| Item | Conteúdo | Dado | Interação |
|---|---|---|---|
| Projeto e sessão | "loja · Sessão de hoje, 21:40" (título da sessão ou data) | `ProjectSummary.name`, `SessionSummary.title`/`startedAt` | Tooltip com o caminho da pasta (`ProjectSummary.dir`) |
| Onda | "Onda 2 de 4" | quadro (`status.md`), lacuna **L-02** | Clique abre o popover do quadro (§9); sem dado, o item some |
| Contagem por estado | Chips com ícone + número, só os não zerados, nesta ordem: precisa de você, erro, trabalhando, pensando, pausado, parado, entregue, ocioso | reducer `office-state` (`packages/core`) | Clique num chip filtra a lista acessível por esse estado e seleciona o primeiro agente; o chip "precisa de você" alterna entre os agentes que precisam |
| Conexão | Ponto + "Ao vivo" / "Atualizando…" / "Leitura parada" | `onConnectionState` | Popover com detalhes (§11) |
| Dia/noite | Ícone `sun-moon` | preferência (Aparência) | Menu: Automático pelo horário (padrão) · Sempre noite · Sempre dia |
| Som | Ícone `volume-2` / `volume-x` | `getSoundSettings` + preferências por barramento (lacuna **L-04**) | Clique: mudo geral; seta abre popover com volume geral e os 3 barramentos (igual a Configurações > Sons) |
| Zoom | "− 2× +" | estado local | Inteiros 1×–4×; "0" volta ao padrão |
| Lista | Ícone `layout-list` | — | Abre/fecha a lista acessível |
| Mais (⋯) | Menu | — | Mostrar o escritório inteiro · Pausar as animações da cena (WCAG 2.2.2: congela tudo; estados seguem por balões de estado, ícones e lista) · Atalhos |

**Indicador "replay"**: no modo replay, o HUD troca a conexão pelo selo **Replay** (`replay-seal.*`) e desliga os
controles de agente (ver `replay.md`).

## 4. A cena

### 4.1 Layout (do kit `@escritorio/brand-assets/pixel`, `pixel/layout/office-default.json`)

Sala do TechLead (abajur de chão, quadro na parede), 8 ilhas de 4 mesas (uma por área: lead + 3 subagentes), porta
(entrada e saída), área de visitantes (≥ 6 lugares + pontos de espera), janelas com a noite. O kit define os assentos,
os pontos de entrega e a grade andável; esta spec define o **comportamento**.

### 4.2 Câmera

| Regra | Valor |
|---|---|
| Zoom | Inteiro, 1×–4×, em **pixels físicos** (1 px da arte = N px físicos); nunca escala fracionária |
| Padrão | `clamp(round(alturaFísica / 540), 1, 4)`: 2× em 1080p, 3× em 1440p, 4× em 2160p. Se o escritório não couber, o maior zoom que couber (mínimo 1×) |
| Escala do Windows | O canvas tem `width/height` em px físicos e é exibido com o tamanho em px CSS correspondente; com 125 % isso mantém o pixel inteiro |
| Zoom com mouse | Roda = ±1 nível, ancorado no cursor; `Ctrl+roda` igual |
| Mover | Arrastar com o botão esquerdo no chão vazio ou com o botão do meio; `Shift+roda` = horizontal; `Shift+setas` com foco na cena |
| Limites | O centro da câmera não sai do escritório + 64 px de arte de margem |
| Seguir agente | `F` ou duplo clique: a câmera mantém o agente no centro; mover a câmera à mão desliga |
| Mostrar tudo | `Home` ou botão no menu ⋯ do HUD: zoom que caiba o escritório inteiro |
| Redimensionar | Mantém o ponto central; recalcula o zoom padrão só se você ainda não mexeu no zoom |
| Painel abrindo | Se o agente selecionado ficaria atrás do painel/gaveta, a câmera desloca o mínimo para mostrá-lo |

### 4.3 Seleção, hover e foco

- **Clique** num personagem seleciona (área de clique = caixa do sprite + 4 px de arte; o personagem mais à frente
  ganha). Clique no chão vazio desmarca. Selecionar abre o painel (padrão/ampla: coluna; compacta: gaveta).
- **Hover:** contorno `floor-ring.hover` no chão + tooltip HTML (não pixel): "UI · `frontend-ui` · trabalhando ·
  Editando apps/…/page.tsx". O balão do agente aparece mesmo se estava oculto (§7).
- **Selecionado:** anel isométrico no chão `floor-ring.ring` (arte do kit) + balão sempre visível + crachá visível.
- **Foco por teclado** na cena (`Tab` entra na cena, depois `Tab`/`Shift+Tab` percorrem os agentes na ordem da lista;
  setas = agente mais próximo naquela direção na tela; `Enter` abre o painel; `Esc` desmarca e, de novo, sai da cena):
  o anel de seleção é o indicador de foco; o nome do agente é anunciado (§12).
- A seleção é **uma só** e sincronizada: cena ↔ lista ↔ painel.
- **Precisa de você:** halo `floor-ring.needs-you-halo` com pulso (guia §8); a câmera **não** se move sozinha; o chip
  do HUD leva até ele.

## 5. Coreografia (evento → comportamento)

Ids de animação do kit: `idle`, `walk`, `sit`, `type`, `read`, `think`, `carry`, `handover`, `celebrate`, `error`,
`sleep`, `paused`, `wave`; direções `NE`, `NW`, `SE`, `SW` (a do segmento do caminho ao andar; a da mesa sentado). A
frase e a animação de cada ferramenta vêm de `baloes.json` (fase → regra). Ao abrir uma sessão em andamento, a cena
começa **no estado atual** (todos já nos lugares, sem refazer as chegadas).

| # | Evento (contrato `kind` / origem) | Quem | Comportamento | Animação | Balão (regra de `baloes.json`) | Som |
|---|---|---|---|---|---|---|
| C1 | `session_start` ao vivo | Agente principal | Se é o TechLead: entra pela porta e anda até a sala dele; se é visitante (`resolveAgent` → `main` sem `/techlead`): anda até a área de visitantes | `walk` → `sit` | — | passos |
| C2 | `agent_start` de agente do time | Subagente ou lead | A porta abre; ele entra e anda (A*) até o **próprio assento**; ao sentar, fica pensando | `walk` → `sit` → `think` | `thinking` | passos |
| C3 | `agent_start` de visitante | Visitante | Anda até o primeiro lugar livre da área de visitantes; sem lugar, até um ponto de espera (em pé); sem ponto, entra e o contador "+N visitantes" da área sobe | `walk` → `sit` ou `idle` | `thinking` | passos |
| C4 | `agent_start` de um agente do time que **já está** na sessão (2ª instância simultânea) | O mesmo personagem, crachá com sufixo `·2` | Senta na área de visitantes (a mesa é da 1ª instância) | `walk` → `sit` | `thinking` | passos |
| C5 | `tool_start` | O agente | Troca a animação e o balão conforme a regra; se ainda está andando, a ação vale ao sentar (o balão já aparece andando) | da regra | da regra | da regra (só edição tem teclado) |
| C6 | `tool_start` de `Agent`/`Task` | Lead ou TechLead | Continua sentado; balão "Delegando ao …". O subagente chega pelo C2 quando o `agent_start` dele vier | `type` | `delegate` | — |
| C7 | `tool_end` | O agente | Mantém o balão até a duração mínima; sem nova ação em 1,5 s, volta a pensar | `think` | `thinking` | — |
| C8 | `tool_error` | O agente | Animação de erro uma vez (≈ 1 s), depois pensa; estado `error` por 6 s ou até a próxima ação | `error` → `think` | `tool-error` | erro (agrupado em 1,5 s) |
| C9 | `permission_request` pendente / `question` (`AskUserQuestion`) / plano pendente | O agente que pediu | Estado `needs-you`: acena em laço; halo com pulso | `wave` | `waiting-permission` / `ask-user-question` / `needs-you` | precisa de você (repete 2× em 30 s, `sons.md` §3.5) |
| C10 | Pedido respondido / expirado | O agente | Volta ao estado anterior | da ação | da ação | — |
| C11 | `user_action` `pause` aplicada | O agente | Congela na pose de pausa; o tempo restante fica no painel e no HUD | `paused` | `paused` (só ícone) | — |
| C12 | `user_action` `resume` ou pausa expirada | O agente | Volta à animação da ação | da ação | da ação | — |
| C13 | `user_action` `stop_agent` confirmada | O agente | De pé, quieto, na mesa, até sair (C17/C18) | `idle` | `stopped` (só ícone) | — |
| C14 | Mensagem do app `delivered` (`onMessageStatus`) | O agente alvo | Lê por 2 s, depois segue | `read` | `reading-message` | — |
| C15 | `agent_end` com relatório (`last_assistant_message` presente) | Subagente (ou lead) | Levanta, pega o papel, anda até o ponto de entrega de **quem chamou** (sub → seu lead; lead → TechLead); entrega; quem recebe lê por 1,5 s; volta à mesa e fica `delivered` por 10 s, depois ocioso | `carry` → `handover` → `walk` → `sit` | `carrying` → `delivered` | passos → entrega |
| C16 | `agent_end` sem relatório | O agente | Fica ocioso na mesa | `sit` | `idle` | — |
| C17 | `agent_end` de visitante ou de 2ª instância | O agente | Depois da entrega (se houver), anda até a porta e sai | `walk` | `ended` | passos |
| C18 | `session_end` | Todos | Saem pela porta em ordem (subagentes, leads, TechLead por último), com 300 ms entre um e outro; a luz da cena desce um degrau; selo "Sessão encerrada" | `walk` | `ended` | passos |
| C19 | Sem evento há 5 min | O agente | Dorme na mesa; qualquer evento acorda | `sleep` | `sleeping` | — |
| C20 | `stop` do agente principal (fim do turno) | Agente principal | Ocioso na sala | `sit` | `idle` | — |
| C21 | `compact` | O agente | Pensa | `think` | `compacting` | — |
| C22 | `prompt` (UserPromptSubmit) | Agente principal | Lê por 2 s, depois pensa | `read` → `think` | `reading-prompt` | — |
| C23 | `notification` com `permission_prompt` | O agente | Como C9 (`needs-you`) | `wave` | `needs-you` | precisa de você |
| C24 | `notification` com `idle_prompt` | Agente principal | Ocioso (a sessão espera você no terminal; não é alerta) | `sit` | `idle` | — |
| C25 | Onda concluída (`status.md`, `wave.completed`) | TechLead + todos os presentes | Comemoração de 1 ciclo; depois cada um volta ao que fazia | `celebrate` | `celebrating-wave` (só no TechLead) | onda concluída |
| C26 | Projeto entregue (relatório final do TechLead, `project.delivered`) | Todos | Comemoração de 2 ciclos | `celebrate` | `celebrating-project` (só no TechLead) | projeto entregue |
| C27 | Dia/noite | Cena | Troca a faixa de luz do kit pelo horário local, em degraus | — | — | — |

- **Caminhos:** A* do kit na grade andável; velocidade de 3 tiles/s; quem anda não atravessa móveis; dois que se cruzam
  podem se sobrepor (sem colisão entre personagens).
- **Fila de entregas:** se dois entregam ao mesmo lead, o segundo espera no ponto de espera ao lado.
- **Ordem de desenho:** a do kit (profundidade isométrica); balões e crachás numa camada acima de tudo.
- **Saída sem relatório e sem `agent_end`** (sessão cai): no `session_end` ou após 10 min sem eventos da sessão, todos
  saem como no C18.

## 6. Crachás

- Texto: `badgeLabel` fixo do agente (contrato compartilhado, ≤ `name-badge.max-chars`), fonte `font.family.pixel`
  (desenho do kit). Visitante: "Visitante" na placa `name-badge.visitor-bg`. Lead: borda dourada
  (`name-badge.lead-border`, arte do kit).
- 2ª, 3ª… instância: o mesmo `badgeLabel` + sufixo "·2", "·3". O sufixo é uma plaquinha à direita da placa (a placa
  principal continua com ≤ 10 caracteres); ponto de coordenação com o kit no relatório.
- Visibilidade: com zoom ≥ 2×, sempre para quem está sentado ou andando; com zoom 1×, só do selecionado, do que está sob
  o mouse e dos que precisam de você.
- Na UI (lista, painel, tooltips), nunca o crachá: o rótulo longo do catálogo (`AgentEntry.label`) + o nome técnico em
  mono ("UI · `frontend-ui`"; visitante: "Visitante · `general-purpose`").

## 7. Balões da cena

Texto, tipo, animação e som vêm de `baloes.json` (ver `baloes.md`). Aqui ficam as regras de **exibição**.

| Regra | Valor |
|---|---|
| Um balão por agente | O mais recente substitui o anterior |
| Duração mínima | `speech-balloon.min-ms`: uma ação nova espera esse tempo antes de trocar o texto; se chegarem 3 em sequência, a do meio é pulada (sem fila longa) |
| Duração máxima | `speech-balloon.max-ms` sem ação nova: o balão de texto some (o agente segue com a animação). Exceções que ficam: selecionado, sob o mouse, precisa de você, erro (até virar estado) |
| Simultâneos | No máximo `speech-balloon.max-visible` balões de **texto** na tela. Prioridade: precisa de você > erro > selecionado > sob o mouse > entrega > ações mais recentes. Os demais ficam sem balão |
| Balão de estado | `status` (só ícone: pausado, parado) não conta no limite e não some por tempo |
| Pensamento | `thought` ("Pensando…", "Organizando a memória…", "Zzz") só aparece no selecionado, no que está sob o mouse ou se não houver outros balões de texto naquela ilha |
| Colisão | Se dois balões se sobrepõem na tela, o de menor prioridade sobe uma altura de balão; se ainda colidir, some. O balão do selecionado nunca é coberto |
| Bordas | O balão fica dentro da área visível da cena (a ponta continua apontando para a cabeça) e não entra sob o HUD |
| Escala | Balões e crachás em `max(2, zoom)` px físicos por px de arte, sempre inteiro |
| Cores | `speech-balloon.bg`, `speech-balloon.text`, `speech-balloon.outline` (arte e 9-slice do kit) |
| Conteúdo | Só o texto do dicionário (≤ 28 caracteres, já limpo); nunca argumentos, consulta, mensagem ou segredo |

## 8. Visitantes e segunda instância

- Visitante = agente fora do catálogo (`resolveAgent` → `visitor`): roupa neutra do kit, crachá "Visitante", senta na
  área de visitantes. Na lista e no painel: "Visitante · `<agent_type>`" com o tipo em mono e escapado; o motivo
  (`builtin`, `plugin`, `unknown`, `internal`) aparece como texto: "agente embutido do Claude Code", "agente de plugin",
  "agente do projeto ou do usuário", "agente interno".
- Agente interno (`agent_type: ""`, ex.: `/compact`): não entra na cena; aparece só na linha do tempo.
- Área cheia: até 6 sentados; os próximos esperam em pé nos pontos de espera; além disso, uma placa "+N" na área
  (`escritorio.visitors.more`), e todos aparecem na lista.

## 9. Quadro na parede (RF-11)

- Fonte: `docs/techlead/status.md` da sessão (lido pelo backend). O contrato ainda não expõe esse dado (lacuna
  **L-02**: proposta `getSessionBoard(sessionId)` → `{ wave: { current, total }, tasks: [{ id, title, status }] }`,
  mascarado).
- Na cena: o quadro mostra "Onda 2/4" e até 4 tarefas curtas (o kit define linhas e caracteres; o texto é truncado no
  fim com "…" e passa pela mesma limpeza dos balões). Sem `status.md`: o quadro fica em branco (só a moldura).
- Clique no quadro (ou no item "Onda" do HUD): popover de UI com o quadro completo em texto (`UntrustedContent`,
  origem "Quadro (status.md)"), rolável, com o título "Onda 2 de 4".

## 10. Lista acessível (RF-22)

Espelha a cena em texto: quem está ativo e fazendo o quê. É a alternativa para leitor de tela e teclado, e também
um jeito rápido de achar um agente.

### 10.1 Estrutura

| Coluna | Conteúdo | Exemplo |
|---|---|---|
| Agente | Retrato (`size.portrait.sm`) + rótulo do catálogo + nome técnico em mono; visitante: "Visitante" + tipo | ▣ UI · `frontend-ui` |
| Área | Chip de área (ícone `area-<id>` + nome) | [▢ Frontend] |
| Estado | Chip de estado (ícone `status-<id>` + rótulo) | [● trabalhando] |
| Ação atual | O texto da regra do dicionário com orçamento de **60** caracteres (mesmo dicionário, mesma limpeza, mais espaço para o caminho) | Editando apps/web/src/app/page.tsx |
| Tempo no estado | "12 s", "3 min", "1 h 05 min" | 3 min |

- Ordem: hierarquia (TechLead; depois cada área na ordem do catálogo, lead e seus subagentes); visitantes no fim.
- Filtro no topo: **Todos** · **Só ativos** (padrão: sem quem saiu) · por estado (o chip do HUD também filtra).
- Sem retrato no compacto (só o ícone de área no chip), para caber.
- Quem já saiu da sessão aparece em "Saíram (N)", recolhido.

### 10.2 Interação

- Componente `SceneList` com `role="grid"` (linhas = agentes, uma célula de cada vez anunciada como linha inteira).
  `↑`/`↓` movem a seleção, `Home`/`End` primeiro/último, `Enter` abre o painel, `Esc` volta ao filtro.
- Selecionar uma linha seleciona o agente na cena e, se ele estiver fora da área visível, a câmera desloca até ele
  (corte seco com movimento reduzido).
- Abre por **[≡]** no HUD ou `Ctrl+Shift+L` (o foco vai para a linha selecionada ou a primeira); fecha pelo ✕ ou pelo
  mesmo atalho (o foco volta à cena).

### 10.3 Anúncios (região viva)

- Região `aria-live="polite"` própria da lista, com **limite de frequência**: no máximo 1 anúncio a cada 5 s; mudanças no
  intervalo se juntam ("3 agentes mudaram: UI está com erro no Bash; mais 2").
- Prioridade: precisa de você e erro sempre entram; trocas de ação comuns só no modo "Todas".
- Preferência no topo da lista (`escritorio.list.announce`): **Só importantes** (padrão: precisa de você, erro, entrega,
  pausa/parada, chegada e saída) · **Todas** · **Nenhuma**. Guardada localmente.
- Formato: "{rótulo} ({área}) {estado}: {ação}." Ex.: "UI (Frontend) precisa de você: esperando sua permissão."

## 11. Estados

| Estado | Quando | O que aparece |
|---|---|---|
| Carregando | `getSessionTimeline`/snapshots da sessão ainda chegando (≥ 300 ms) | Fundo `color.scene.backdrop` com o escritório vazio desenhado + texto central `escritorio.loading`; lista com 6 linhas `Skeleton`; HUD com o nome do projeto |
| Ativo | eventos chegando | Cena viva, HUD com "Ao vivo" |
| Vazio (só o agente principal) | sessão sem subagentes | TechLead na sala; o resto do escritório vazio e com a luz apagada nas ilhas; dica discreta no HUD `escritorio.empty.hint` |
| Vazio (principal visitante) | sessão sem `/techlead` | Sala do TechLead vazia; o agente principal na área de visitantes; `escritorio.empty.no-techlead` na lista |
| Sessão não encontrada | `SESSION_NOT_FOUND` | `EmptyState` `escritorio.not-found.*` com **Voltar ao prédio** |
| Erro ao montar | falha no carregamento | `InlineError` sobre a cena `escritorio.error.*` com **Tentar de novo** e **Abrir a lista** (a lista pode ter dados parciais) |
| Atualizando | `ingest: catching_up` | Chip do HUD "Atualizando…"; a cena pode pular estados até alcançar o presente (sem animar chegadas antigas) |
| Leitura parada (desconectado) | `ingest: stopped` | Véu `color.scene.dim` sobre a cena; animações congeladas; chip do HUD "Leitura parada · última novidade 21:40"; faixa G1 |
| Controle fora / hooks quebrados | `controlServer: down` ou `hooks: broken` | Cena normal; no painel, os botões de controle das sessões externas ficam desabilitados com o motivo (G2/G3) |
| Hooks ausentes | `hooks: not_installed` numa sessão externa aberta | Faixa G4; a cena para de receber eventos novos (vira "Leitura parada" se nada chegar) |
| Sessão encerrada | `status: ended`/`stopped` | Depois do C18: escritório vazio com a luz um degrau abaixo; selo `escritorio.ended.seal` no centro do HUD; ações **Rever** e **Métricas** em destaque; controles somem |
| Parando | `status: stopping` | Chip "Parando…" no HUD; controles desabilitados |
| Dado indisponível | sem `status.md` / sem tokens | Quadro em branco; item "Onda" some do HUD; nada de "0" |
| Limite atingido | `RATE_LIMITED` numa ação do painel | Toast `errors.rate-limited` (no painel) |
| Muitos visitantes | > lugares + pontos de espera | Placa "+N" na área de visitantes |
| Cena indisponível | WebGL/PixiJS não inicia | A cena vira o texto `escritorio.no-webgl.*`; a lista acessível abre ocupando o lugar da cena; HUD e painel funcionam |
| Janela fora de foco | `blur` | Sons de `cena` silenciam (`sons.md` §2); animações continuam (com custo de quadro reduzido pelo motor) |
| Modo replay | `/replay/` | Selo Replay; controles de agente desligados (ver `replay.md`) |

## 12. Microcopy

| Chave | Texto |
|---|---|
| `escritorio.tab.office` | Escritório |
| `escritorio.tab.console` | Console |
| `escritorio.tab.metrics` | Métricas |
| `escritorio.replay` | Rever |
| `escritorio.menu` | Mais ações da sessão |
| `escritorio.menu.stop-session` | Parar sessão |
| `escritorio.menu.show-all` | Mostrar o escritório inteiro |
| `escritorio.menu.metrics` | Métricas da sessão |
| `escritorio.menu.freeze` | Pausar as animações da cena |
| `escritorio.menu.unfreeze` | Retomar as animações da cena |
| `escritorio.menu.shortcuts` | Atalhos |
| `escritorio.hud.label` | Painel da sessão |
| `escritorio.hud.untitled` | Sessão de {data} |
| `escritorio.hud.wave` | Onda {atual} de {total} |
| `escritorio.hud.count` | {n} {estado} |
| `escritorio.hud.agents-total` | {n, plural, one {# agente} other {# agentes}} |
| `escritorio.hud.needs-you` | {n, plural, one {# precisa de você} other {# precisam de você}} |
| `escritorio.hud.daynight` | Dia e noite |
| `escritorio.hud.daynight.auto` | Automático pelo horário |
| `escritorio.hud.daynight.night` | Sempre noite |
| `escritorio.hud.daynight.day` | Sempre dia |
| `escritorio.hud.sound` | Som |
| `escritorio.hud.mute` | Silenciar |
| `escritorio.hud.unmute` | Ligar o som |
| `escritorio.hud.zoom-in` | Aproximar |
| `escritorio.hud.zoom-out` | Afastar |
| `escritorio.hud.zoom-level` | Zoom {n}× |
| `escritorio.hud.list` | Lista de agentes |
| `escritorio.hud.more` | Mais opções da cena |
| `escritorio.connection.live` | Ao vivo |
| `escritorio.connection.catching-up` | Atualizando… |
| `escritorio.connection.stopped` | Leitura parada · última novidade {hora} |
| `escritorio.scene.label` | Escritório da sessão {projeto}. Use Tab para percorrer os agentes, setas para ir ao mais próximo e Enter para abrir o painel. |
| `escritorio.scene.selected` | Selecionado: {rotulo}, {area}, {estado}. {acao}. |
| `escritorio.scene.tooltip` | {rotulo} · {nome} · {estado} · {acao} |
| `escritorio.board.title` | Onda {atual} de {total} |
| `escritorio.board.source` | Quadro (status.md) |
| `escritorio.board.empty` | Esta sessão não tem quadro. Ele aparece quando o TechLead escreve o status.md. |
| `escritorio.visitors.more` | +{n} |
| `escritorio.visitor.label` | Visitante |
| `escritorio.visitor.reason.builtin` | agente embutido do Claude Code |
| `escritorio.visitor.reason.plugin` | agente de plugin |
| `escritorio.visitor.reason.unknown` | agente do projeto ou do usuário |
| `escritorio.visitor.reason.internal` | agente interno |
| `escritorio.visitor.reason.main` | agente principal sem /techlead |
| `escritorio.instance` | {rotulo} ({n}ª instância) |
| `escritorio.list.title` | Agentes ({n}) |
| `escritorio.list.close` | Fechar a lista |
| `escritorio.list.filter.all` | Todos |
| `escritorio.list.filter.active` | Só ativos |
| `escritorio.list.filter.state` | Só {estado} |
| `escritorio.list.col.agent` | Agente |
| `escritorio.list.col.area` | Área |
| `escritorio.list.col.state` | Estado |
| `escritorio.list.col.action` | Ação atual |
| `escritorio.list.col.time` | No estado há |
| `escritorio.list.left` | Saíram ({n}) |
| `escritorio.list.announce` | Anunciar mudanças |
| `escritorio.list.announce.important` | Só importantes |
| `escritorio.list.announce.all` | Todas |
| `escritorio.list.announce.none` | Nenhuma |
| `escritorio.list.live.one` | {rotulo} ({area}) {estado}: {acao}. |
| `escritorio.list.live.many` | {n} agentes mudaram: {primeiro}; mais {resto}. |
| `escritorio.list.empty` | Nenhum agente com esse filtro. |
| `escritorio.loading` | Montando o escritório… |
| `escritorio.empty.hint` | Só o TechLead por enquanto. Os leads chegam quando ele delegar. |
| `escritorio.empty.no-techlead` | Esta sessão não usa o /techlead: o agente principal está na área de visitantes. |
| `escritorio.not-found.title` | Esta sessão não existe mais |
| `escritorio.not-found.body` | Ela pode ter sido apagada com o histórico do projeto. |
| `escritorio.not-found.action` | Voltar ao prédio |
| `escritorio.error.title` | Não deu para montar o escritório |
| `escritorio.error.body` | Os eventos desta sessão não carregaram. A lista pode mostrar parte deles. Tente de novo. |
| `escritorio.error.retry` | Tentar de novo |
| `escritorio.error.open-list` | Abrir a lista |
| `escritorio.ended.seal` | Sessão encerrada às {hora} |
| `escritorio.stopping` | Parando… |
| `escritorio.no-webgl.title` | A cena não pôde ser desenhada |
| `escritorio.no-webgl.body` | Este computador não iniciou o desenho da cena. A lista ao lado mostra tudo o que acontece, e o controle continua no painel. |

## 13. Acessibilidade

- **Ordem de foco:** abas da sessão → Rever → ⋯ → HUD (da esquerda para a direita) → lista acessível (se aberta) →
  cena → painel.
- **Cena:** contêiner focável (`tabindex="0"`), `role="group"`, `aria-roledescription="cena"`, `aria-label` =
  `escritorio.scene.label`. O canvas é `aria-hidden`. Cada troca de seleção é anunciada numa região viva polida
  (`escritorio.scene.selected`). Indicador de foco = anel de seleção (≥ 3:1 sobre o piso, verificado no kit) + contorno
  do contêiner da cena em `color.focus.ring` enquanto ele tem foco.
- **HUD:** `role="toolbar"` com `aria-label` `escritorio.hud.label`; setas entre os itens; cada chip de contagem tem
  nome acessível completo ("5 trabalhando, filtrar a lista").
- **Lista:** §10; é o caminho completo por teclado/leitor de tela para tudo o que a cena mostra.
- **Movimento:** nenhuma informação depende só de animação (estado também no balão de estado, no chip e na lista).
- **Cor:** área e estado sempre com ícone e rótulo; o halo de precisa de você tem também o balão e a pose.
- **Som:** todo som tem equivalente visual (balão, pose, chip, notificação) e texto na lista.
- **Flash:** nenhum pisca mais de 1 vez por segundo (pulso de 1,6 s).

## 14. Movimento

| Elemento | Normal | Reduzido (`prefers-reduced-motion` ou Aparência > Movimento reduzido) |
|---|---|---|
| Andar (`walk`, `carry`) | Quadros do kit a 8 fps, 3 tiles/s | Versão de 2 quadros do kit; ou teletransporte (aparece no destino) quando o caminho tem mais de 12 tiles |
| Animações decorativas (CRT com código rolando, `celebrate`, `sleep`) | Laço do kit | Congeladas no 1º quadro (CRT sem rolar) |
| Halo de precisa de você | Pulso 100 → 60 % em `motion.duration.pulse` | Halo fixo (`motion-reduced.pulse.opacity-min`) |
| Balão aparecendo/sumindo | Opacidade em `motion.duration.fast` | Corte seco |
| Câmera seguindo / indo até o agente | Desloca com `motion.easing.move` em `motion.duration.slow` | Corte seco |
| Gavetas, painel, popovers | `motion.duration.slow`/`motion.duration.ui` com `motion.easing.enter` | `motion-reduced.duration.ui` (≤ 80 ms) |
| Luz dia/noite | Degraus do kit, sem transição | Igual |

## 15. Som

| Gatilho (`sons.md`) | Quando | Condições |
|---|---|---|
| `teclado` (`agent.typing`) | Regra `edit` (Edit/Write/NotebookEdit/MultiEdit), nos quadros de tecla da animação `type` | Janela em foco, agente na área visível, só os 4 mais perto do centro, replay ≤ 2× |
| `passos` (`agent.footstep`) | Quadros de apoio do pé em `walk`/`carry` | Janela em foco, área visível |
| `entrega` (`agent.delivered`) | Fim do `handover` (C15) | Cooldown 300 ms |
| `erro` (`agent.error`) | C8 | Agrupado em 1,5 s |
| `precisa-de-voce` (`session.needs-you`) | C9, C23 | Toca 1×, repete até 2× (30 s); não toca se a notificação do Windows já tocou som (`notificacoes.md`) |
| `onda-concluida` / `projeto-entregue` | C25 / C26 | Barramento `ui` (toca mesmo fora de foco) |
| `ambiente` | Escritório aberto, ambiente ligado em Configurações > Sons | Fade de 4 s; nunca em replay nem fora de foco |

Mudo: `Ctrl+Shift+M` (global) ou `M` com foco na cena; o ícone do HUD mostra o estado.

## 16. Tokens

`hud.*`, `scene-list.*`, `panel.*`, `speech-balloon.*`, `name-badge.*`, `floor-ring.*`, `color.scene.backdrop`,
`color.scene.dim`, `color.scene.selection`, `color.scene.hover`, `color.scene.needs-you-halo`, `color.scene.balloon.bg`,
`color.scene.badge.text`, `color.area.frontend.soft.bg`, `color.status.working.soft.bg`, `chip.height.sm`,
`chip.dot-size`, `tabs.*`, `replay-seal.*`, `connection.*`, `tooltip.*`, `kbd.*`, `size.portrait.sm`, `z.hud`, `z.drawer`,
`z.panel`, `typography.body`, `typography.small`, `typography.caption`, `typography.mono`, `motion.duration.fast`,
`motion.duration.ui`, `motion.duration.slow`, `motion.duration.pulse`, `motion.easing.move`, `motion.easing.enter`,
`motion.pulse.opacity-min`, `motion-reduced.duration.ui`, `motion-reduced.pulse.opacity-min`, `color.focus.ring`.
