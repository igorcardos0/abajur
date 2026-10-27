# UX do app — índice, arquitetura e regras globais

| Versão | Data | Autor | Status |
|---|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) | Contrato com o frontend (O1-FE-01) e o QA |

## Changelog

- **1.0 (2026-10-27):** versão inicial. Todas as telas, estados, fluxos, microcopy, dicionário de balões e tokens.

> **Como ler.** Cada spec de tela segue a mesma ordem: propósito → entradas e saídas → wireframes por faixa →
> componentes → dados → interações e atalhos → estados → microcopy → acessibilidade → movimento → som → tokens.
> Cores, tamanhos e tempos aparecem **só como tokens** `semantic`/`component` de `@escritorio/design-tokens`
> (`packages/design-tokens/README.md`). Nenhum hex, nenhuma primitiva. O teste `ux-docs.test.ts` confere isso.
> `{app}` = nome do app (provisório: "Abajur", `docs/design/naming.md`).

## 1. Índice

| Arquivo | O quê | Requisitos |
|---|---|---|
| [`README.md`](README.md) | Índice, mapa de navegação, casca da janela, faixas de largura, estados globais, atalhos, glossário, conteúdo não confiável | RNF-10 |
| [`fluxos.md`](fluxos.md) | Fluxos em Mermaid: 4 jornadas, primeiro uso, mensagem, pausa/parada, novo projeto, replay, apagar histórico, notificação | PLANO §3 |
| [`predio.md`](predio.md) | Prédio: todas as sessões | RF-06 |
| [`escritorio.md`](escritorio.md) | Cena, HUD, coreografia, balões, crachás, quadro, lista acessível | RF-07–RF-11, RF-20, RF-22 |
| [`painel-agente.md`](painel-agente.md) | Painel do agente: tarefa, linha do tempo, relatório, métricas, trilha, mensagem, pausa, parada | RF-12, RF-15, RF-16, RF-21 |
| [`replay.md`](replay.md) | Histórico e replay | RF-13 |
| [`metricas.md`](metricas.md) | Métricas e gargalos | RF-14 |
| [`console-sessao.md`](console-sessao.md) | Console da sessão hospedada: chat, perguntas, plano, permissões | RF-18 |
| [`novo-projeto.md`](novo-projeto.md) | Novo projeto e pré-voo | RF-17 |
| [`configuracoes.md`](configuracoes.md) | Hooks, acesso, sons, aparência | RF-01, RF-20 |
| [`confirmacoes.md`](confirmacoes.md) | Diálogos nativos do Windows (texto e momento de cada um) | REC-13, SR-076 |
| [`notificacoes.md`](notificacoes.md) | Notificações do Windows | RF-19, SR-103 |
| [`componentes.md`](componentes.md) | Inventário de componentes, variantes, estados e tokens | — |
| [`microcopy.md`](microcopy.md) | Todas as strings por chave | guia §3 |
| [`baloes.md`](baloes.md) + [`baloes.json`](baloes.json) + [`baloes.schema.json`](baloes.schema.json) | Dicionário ferramenta → balão | RF-10 |
| [`acessibilidade.md`](acessibilidade.md) | WCAG 2.2 AA para tudo | RNF-10 |
| [`../contraste.md`](../contraste.md) | Tabela de contraste dos tokens (gerada) | RNF-10 |

**Fora de escopo por decisão do usuário (ADR-009 REC-21 e REC-22):** não há modo apresentação nem omissão de imagens.
Os requisitos SR-112 e SR-118 não se aplicam e nenhuma tela os especifica.

## 2. Arquitetura de informação

```mermaid
flowchart LR
  subgraph casca["Casca da janela"]
    TB["Barra de título<br/>breadcrumb · conexão · precisa de você"]
    NAV["Navegação lateral"]
    BAN["Faixas globais"]
  end
  NAV --> PR["Prédio<br/>/"]
  NAV --> HI["Histórico<br/>/historico/"]
  NAV --> ME["Métricas<br/>/metricas/"]
  NAV --> CF["Configurações<br/>/configuracoes/"]
  NAV --> NP["Novo projeto<br/>/novo-projeto/"]
  PR -->|abrir cartão| SE["Sessão<br/>/sessao/?id="]
  SE --> ES["Aba Escritório<br/>cena + HUD + lista"]
  SE --> CO["Aba Console<br/>só hospedada"]
  SE --> MS["Aba Métricas da sessão"]
  SE -->|Rever| RP["Replay<br/>/replay/?id="]
  ES -->|clicar agente| PA["Painel do agente"]
  HI --> RP
  NP -->|sessão criada| CO
  CF --> CFH["Hooks"] & CFA["Acesso"] & CFS["Sons"] & CFP["Aparência"]
  NOT["Notificação do Windows"] -->|clique| SE
```

- **Rotas** (export estático do Next: a sessão vai por query, não por segmento dinâmico): `/`, `/sessao/?id=<sessionId>&aba=escritorio|console|metricas`,
  `/replay/?id=<sessionId>`, `/historico/`, `/metricas/?projeto=<projectId>`, `/novo-projeto/`,
  `/configuracoes/?secao=hooks|acesso|sons|aparencia`. O `id` é o `sessionId` do contrato (`SessionSummary.sessionId`).
- **Navegação principal** (ordem fixa): **Novo projeto** (ação primária, no topo), **Prédio**, **Histórico**, **Métricas**,
  e no rodapé **Configurações**.
- **Navegação de sessão** (abas no cabeçalho da sessão): **Escritório** · **Console** (só sessão hospedada) · **Métricas**,
  e o botão **Rever** (abre o replay da mesma sessão).
- O app abre sempre no **Prédio**. Uma notificação clicada abre a sessão pelo id interno (`onOpenSession`, SR-087).

## 3. Casca da janela

```text
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ ▣ Prédio › loja › hoje, 21:40                    ● Ao vivo   ◉ 2 precisam de você │ – ▢ ✕   │ title-bar (40)
├───────┬──────────────────────────────────────────────────────────────────────────────────────┤
│  ＋   │ ⚠ Os hooks não estão instalados. Sem eles, as sessões externas…  [Instalar hooks] [✕] │ banner (≥ 40)
│  ▦    ├──────────────────────────────────────────────────────────────────────────────────────┤
│  ⟲    │                                                                                      │
│  ▥    │                              área de conteúdo                                        │
│       │                                                                                      │
│  ⚙    │                                                                                      │
└───────┴──────────────────────────────────────────────────────────────────────────────────────┘
 nav-rail
```

| Região | Landmark | Conteúdo | Tokens |
|---|---|---|---|
| Barra de título | `banner` (`<header>`) | Símbolo do app (`app-icon-24.png`, `image-rendering: pixelated`); breadcrumb; indicador de conexão; contador "precisa de você"; reserva para os botões nativos (`titleBarOverlay`) | `title-bar.height`, `title-bar.caption-reserve`, `title-bar.bg`, `title-bar.text`, `title-bar.text-strong` |
| Navegação | `navigation` "Principal" | Itens com ícone lucide + rótulo | `nav-rail.*` |
| Faixas globais | `region` "Avisos" | Até 2 faixas visíveis (§5) | `banner.*` |
| Conteúdo | `main` | A tela | `color.surface.app` |
| Toasts | `region` "Notificações do app" (`aria-live="polite"`) | Canto inferior direito, até 3 empilhados | `toast.*`, `z.toast` |

- **Barra de título:** a área vazia é arrastável (`-webkit-app-region: drag`); breadcrumb, indicadores e botões são
  `no-drag`. Os botões minimizar/maximizar/fechar são os **nativos** do Windows (`titleBarOverlay` com cor
  `title-bar.bg` e símbolos `title-bar.text`); a implementação é do lead-backend/infra (casca Electron) e está listada
  como dependência no relatório.
- **Breadcrumb:** "Prédio" › nome do projeto (`ProjectSummary.name`) › título da sessão ou "hoje, 21:40" (data de
  `startedAt`, guia §3 datas). Cada nível é link, menos o último (`aria-current="page"`).
- **Indicador de conexão** (componente `ConnectionIndicator`): ponto + rótulo curto ("Ao vivo", "Atualizando…",
  "Leitura parada"); clicável, abre um popover com o estado de `getConnectionState` em texto.
- **Contador "precisa de você"** (`NeedsYouCounter`): ícone `status-needs-you` + número de sessões com
  `needsAttention`; some quando é 0. Clique abre um menu com as sessões (nome do projeto, motivo) que leva direto a ela.
- **Título da janela** (`document.title`, visto na barra de tarefas): "{app}" no prédio; "{projeto} · {app}" numa sessão;
  com pendência: "(2) {projeto} · {app}".

### 3.1 Faixas de largura e altura

| Faixa | Largura da janela (px CSS) | Exemplos com a escala do Windows | Navegação | Painel do agente | Lista acessível |
|---|---|---|---|---|---|
| **Compacta** | 1024–1279 (`breakpoint.compact`) | 1366 × 768 a 100 %; 1600 × 900 a 125 %; 1920 × 1080 a 150 % = 1280 (já padrão) | Recolhida (ícones, `nav-rail.width-collapsed`) | Sobreposto à cena (gaveta à direita, `panel.width.compact`, `z.panel`) | Gaveta sobreposta à esquerda (`scene-list.width.compact`) |
| **Padrão** | 1280–1599 (`breakpoint.standard`) | 1920 × 1080 a 125 % (1536); 1920 × 1080 a 150 % (1280) | Recolhida; o usuário pode expandir (preferência local) | Ao lado da cena (`panel.width.standard`), a cena encolhe | Coluna à esquerda (`scene-list.width.standard`), recolhível |
| **Ampla** | ≥ 1600 (`breakpoint.wide`) | 1920 × 1080 a 100 %; 2560 × 1440 a 150 % (1706) | Expandida (`nav-rail.width-expanded`) | Ao lado (`panel.width.wide`) | Coluna à esquerda (`scene-list.width.wide`) |

- **Mínimo da janela:** 1024 × 640 (`layout.window.min-width`, `layout.window.min-height`), aplicado no
  `BrowserWindow` (dependência do lead-backend).
- **Altura:** abaixo de 760 px, a barra de título e as faixas continuam; o HUD da cena passa para uma linha só e o
  quadro de métricas usa rolagem interna. Nada some por altura.
- **Escala do Windows 100–150 %:** os px CSS já vêm escalados. O canvas da cena desenha em **pixels físicos** com zoom
  inteiro (ver `escritorio.md` §4), para a pixel art não borrar em 125 %.
- **Tamanho da interface** (Configurações > Aparência): 100 % (padrão), 112,5 %, 125 % e 150 % mudam o `font-size` raiz; os
  tamanhos em rem dos tokens acompanham. A faixa de largura é calculada sobre a largura em px CSS (media queries em
  rem não mudam com o `font-size` raiz).

## 4. Estados de carregamento, vazio e erro (padrão para todas as telas)

| Situação | Padrão | Componente |
|---|---|---|
| Carregando (< 300 ms) | Nada (evita piscar) | — |
| Carregando (≥ 300 ms) | Esqueleto com a forma do conteúdo; `aria-busy="true"` na região e texto oculto "Carregando…" | `Skeleton` |
| Carregando longo (≥ 2 s, conhecido) | Barra de progresso com número ("Carregando 20.412 eventos…") | `Progress` |
| Vazio | Ícone, título, frase com o próximo passo e no máximo 1 ação | `EmptyState` |
| Erro de uma região | Faixa local dentro da região: o que aconteceu + efeito + "Tentar de novo" | `InlineError` |
| Erro de ação (botão) | Toast com o `title` do `Problem` (catálogo PT-BR do contrato) + frase de próximo passo; o botão volta ao estado anterior | `Toast` |
| Dado indisponível | A palavra "indisponível" no lugar do valor, nunca "0" nem estimativa (premissa P8) | `MetricTile`, células |

Erros do IPC chegam como `Problem` RFC 9457 (`docs/contratos/ipc.md`). A UI mostra o `title` (PT-BR, vindo do
catálogo do contrato) e escolhe a frase de próximo passo pela tabela de `microcopy.md` §"erros do IPC" (chave =
`code`). O `detail` nunca é mostrado cru (pode trazer texto técnico); ele vai só para o log sem payload.

## 5. Estados globais

Vêm de `getConnectionState` / `onConnectionState` (`ingest`, `controlServer`, `hooks`, `lastEventAt`) e de
`getHooksStatus`. Aparecem como **faixas globais** (componente `Banner`) entre a barra de título e o conteúdo,
em todas as telas, na ordem de prioridade abaixo. No máximo **2** visíveis; as demais ficam num "+N avisos" que
expande. Faixas de perigo não têm "dispensar"; as de aviso e info podem ser dispensadas até o estado mudar.

| # | Estado | Condição | Faixa | Efeito na UI |
|---|---|---|---|---|
| G1 | Ingestão parada | `ingest: "stopped"` | perigo: `global.ingest-stopped.*` | Cena e prédio congelam; o HUD mostra "Leitura parada · última novidade {hora}" (`lastEventAt`); controles continuam |
| G2 | Hooks adulterados ou quebrados | `hooks: "broken"` | perigo: `global.hooks-broken.*` | Botões de controle das sessões externas desabilitados ("O controle fica desligado até você reparar os hooks.") |
| G3 | Servidor de controle fora | `controlServer: "down"` | aviso: `global.control-down.*` | Mensagem, pausa, retomada e parada de sessões **externas** desabilitadas com o motivo; sessões hospedadas seguem |
| G4 | Hooks ausentes | `hooks: "not_installed"` | aviso: `global.hooks-missing.*` | Prédio mostra só sessões hospedadas; vazio explica |
| G5 | Hooks desatualizados | `hooks: "outdated"` | info: `global.hooks-outdated.*` | Nada bloqueia |
| G6 | Recém-aberto, lendo o spool | `ingest: "catching_up"` | info: `global.catching-up.*` (sem ação; barra indeterminada) | Cartões e cena mostram "Atualizando…"; o número de eventos pendentes não existe no contrato (lacuna L-03) |
| G7 | Electron sem suporte | aviso do main (SR-089) | aviso: `global.electron-eol.*` | Nada bloqueia; o contrato ainda não expõe esse estado (lacuna L-14) |
| G8 | Offline do IPC | o preload não responde | perigo: `global.ipc-down.*` | Tela atual vira só leitura até voltar |

Transições anunciadas pela região viva **assertiva** só para G1, G2, G8; as demais, **polida**.

## 6. Mapa de atalhos

Regras: atalho de uma tecla só funciona com o foco na **cena**, no **HUD** ou na **linha do tempo** (WCAG 2.1.4); os
globais usam `Ctrl`. Nenhum atalho aprova permissão, para agente ou apaga algo. A lista completa abre com `Ctrl+/`
(diálogo "Atalhos", componente `ShortcutsDialog`).

| Contexto | Tecla | Ação |
|---|---|---|
| Global | `Ctrl+1` / `Ctrl+2` / `Ctrl+3` | Prédio / Histórico / Métricas |
| Global | `Ctrl+,` | Configurações |
| Global | `Ctrl+N` | Novo projeto |
| Global | `Ctrl+/` | Atalhos |
| Global | `F6` / `Shift+F6` | Próxima / anterior região (barra de título → navegação → conteúdo → painel) |
| Global | `Esc` | Fecha menu, popover, gaveta ou painel (nessa ordem) |
| Sessão | `Ctrl+Shift+L` | Abre/fecha a lista acessível e põe o foco nela |
| Sessão | `Ctrl+Shift+M` | Mudo geral |
| Cena (foco) | `Tab` / `Shift+Tab` | Próximo / anterior agente (ordem da lista) |
| Cena (foco) | `←` `→` `↑` `↓` | Agente mais próximo na direção (na tela) |
| Cena (foco) | `Enter` | Abre o painel do agente selecionado |
| Cena (foco) | `+` / `-` / `0` | Zoom inteiro + / − / padrão |
| Cena (foco) | `Shift+setas` | Move a câmera |
| Cena (foco) | `F` | Seguir / parar de seguir o agente selecionado |
| Cena (foco) | `Home` | Centraliza no escritório inteiro |
| Cena (foco) | `M` / `L` | Mudo / lista acessível |
| Painel | `Ctrl+Enter` | Manda a mensagem (com o foco no campo) |
| Replay (foco na linha do tempo ou na cena) | `Espaço` | Tocar / pausar |
| Replay | `←` / `→` (`Shift`: 30 s) | Volta / avança 5 s |
| Replay | `[` / `]` | Marcador anterior / próximo |
| Replay | `,` / `.` | Velocidade − / + |
| Replay | `Home` / `End` | Início / fim |
| Console | `Ctrl+Enter` | Manda a mensagem ao TechLead |

## 7. Glossário (termos da UI)

| Termo | Definição na UI |
|---|---|
| `{app}` | O nome do app. Provisório: "Abajur" |
| Sessão | Uma execução do Claude Code (um `session_id`). Tem projeto, agentes e eventos |
| Sessão externa | Aberta no app Claude ou no terminal; o {app} observa pelos hooks e controla pelo próximo passo de ferramenta (`origin: "external"`) |
| Sessão hospedada | Iniciada pelo {app} (Novo projeto), rodando pelo Agent SDK; controle direto (`origin: "hosted"`) |
| Projeto | A pasta de trabalho de uma ou mais sessões (`ProjectSummary`) |
| Agente | Um dos 33 do time (TechLead, 8 leads, 24 subagentes) ou um visitante |
| TechLead | O agente principal do time; conduz o questionário, o plano e as ondas |
| Lead | Agente de camada 1, um por área; delega aos seus subagentes |
| Subagente | Agente de camada 2; executa e entrega relatório ao lead |
| Visitante | Agente fora do catálogo do time (ex.: `general-purpose`, plugin, agente do projeto). Crachá "Visitante" |
| Área | TechLead, Frontend, Backend, Dados, Infra, Design, QA, Segurança, Mobile |
| Onda | Etapa do plano do TechLead (`status.md`); "onda atual" vem do quadro |
| Tarefa | O que um agente recebeu ao ser chamado (descrição + briefing do `Agent`) |
| Relatório | O que o agente entrega no fim (`last_assistant_message` ou arquivo em `docs/techlead/relatorios/`) |
| Permissão | Pedido de uma ferramenta para rodar (Bash, Edit…) que depende de você |
| Modo de permissão | Como a sessão hospedada pede permissão: Padrão (`default`), Aceitar edições (`acceptEdits`), Planejar (`plan`), Não perguntar (`dontAsk`), Automático (`auto`) |
| Hooks | Os ganchos que o {app} instala no `settings.json` do Claude Code para ver e controlar as sessões externas |
| Precisa de você | Uma sessão ou agente esperando sua resposta (permissão, pergunta, plano) |
| Pausa | Segura o próximo passo do agente; tem prazo e libera sozinha |
| Parada | Nega os próximos passos do agente (externa) ou encerra a sessão hospedada |
| Mensagem | Texto seu entregue ao agente no próximo passo de ferramenta dele |

## 8. Conteúdo não confiável (vale para todas as telas)

Tudo o que vem de agente ou de ferramenta é **dado, não interface** (SR-104 a SR-111, SR-115):

1. **Moldura `UntrustedContent`** em volta de todo texto de agente/ferramenta: borda tracejada (`untrusted.border`),
   fundo `untrusted.bg`, etiqueta de origem no topo ("Saída do `Bash` · backend-api", "Relatório de frontend-ui",
   "Briefing do lead-frontend", "Pergunta do TechLead"). A etiqueta é montada pelo app com campos estruturais
   (ferramenta, nome do agente do catálogo), nunca com o conteúdo.
2. **Títulos, botões, cartões e menus nunca são montados com texto não confiável** (SR-110). Ex.: o cartão de
   permissão tem título fixo ("O `Bash` quer rodar um comando"); o comando fica dentro do `CommandBlock`.
3. **Markdown** sem HTML cru e com allowlist de elementos (parágrafo, ênfase, lista, código, tabela, citação, título
   até h4 rebaixado em 2 níveis); **links só `https:`**, mostrados com o domínio ao lado e abertos pelo preload
   (abre o navegador do sistema); outros esquemas viram texto. **Imagem remota ou `data:` vira link de texto**
   "imagem: exemplo.com/…" (SR-105). Sem iframe/object/embed.
4. **Teto de 64 KB por campo** (`untrusted.max-bytes`) com "Mostrar mais" paginado e a contagem "mostrando 64 KB de
   1,2 MB" (SR-109). Documento Markdown acima de 1 MiB aparece como texto simples.
5. **Segredos mascarados:** `[REDACTED:<tipo>]` vira o chip **"segredo mascarado · <tipo>"** (`SecretChip`), sem ação
   de revelar; o leitor de tela lê "segredo mascarado, tipo aws"; copiar o texto copia o marcador (SR-115).
6. **Arquivos HTML/SVG/PDF** produzidos por ferramenta aparecem **só como texto** (SR-108).
7. **Comandos, caminhos e saídas** passam pelo `CommandBlock`: ANSI removido; controles C0/C1, bidi e largura zero
   como escapes visíveis `⟨U+202E⟩` (SR-107).
8. **Agente fora do catálogo** aparece como "Visitante" + nome técnico em mono ("Visitante · `general-purpose`"); nunca
   herda o visual de um agente do time.
9. O **campo de mensagem** só contém o que você digitou ou colou; nenhuma ação "responder citando" (SR-111).
10. O renderer não guarda conteúdo de eventos em `localStorage`/`sessionStorage`/IndexedDB; só preferências de UI
    (SR-113): faixa de navegação expandida, lista aberta, zoom padrão, dia/noite, movimento, tamanho da interface,
    filtros e ordenação do prédio.

## 9. Lacunas de contrato (resumo)

A lista completa, com o que a UX precisa e a proposta, está no relatório
`docs/techlead/relatorios/O0-DS-01.3-design-ux-ui.md`. Nas specs, cada lacuna aparece como **L-NN**.

## 10. Microcopy global

Regras de escrita: guia de marca §3 (você; gerúndio nos balões; "…" de um caractere só em ação em andamento ou texto
cortado; sem ponto final em botão, rótulo e título; exclamação só na comemoração; erro = o que aconteceu + efeito +
próximo passo; botão destrutivo com o verbo e "Cancelar"). Placeholders entre chaves (`{projeto}`); plurais em ICU
MessageFormat (`{n, plural, one {# agente} other {# agentes}}`), resolvidos com `Intl.PluralRules("pt-BR")`. Números com
`Intl.NumberFormat("pt-BR")` (vírgula decimal, ponto de milhar, unidade com espaço). Datas: "agora", "há 5 min" (até
1 h), "hoje, 21:40", "ontem, 09:12", "27 out., 18:03".

### 10.1 Casca e navegação

| Chave | Texto |
|---|---|
| `shell.window-title` | {app} |
| `shell.window-title.session` | {projeto} · {app} |
| `shell.window-title.pending` | ({n}) {projeto} · {app} |
| `shell.breadcrumb.label` | Você está em |
| `shell.breadcrumb.home` | Prédio |
| `shell.needs-you.label` | {n, plural, one {# sessão precisa de você} other {# sessões precisam de você}} |
| `shell.needs-you.menu-title` | Precisam de você |
| `shell.connection.live` | Ao vivo |
| `shell.connection.catching-up` | Atualizando… |
| `shell.connection.stopped` | Leitura parada |
| `shell.connection.label` | Conexão: {estado} |
| `shell.connection.detail.ingest` | Leitura de eventos: {estado} |
| `shell.connection.detail.control` | Controle das sessões externas: {estado} |
| `shell.connection.detail.hooks` | Hooks: {estado} |
| `shell.connection.detail.last` | Última novidade: {quando} |
| `shell.connection.detail.last.none` | Nenhum evento ainda |
| `shell.connection.state.up` | funcionando |
| `shell.connection.state.down` | fora do ar |
| `nav.label` | Principal |
| `nav.new-project` | Novo projeto |
| `nav.building` | Prédio |
| `nav.history` | Histórico |
| `nav.metrics` | Métricas |
| `nav.settings` | Configurações |
| `nav.expand` | Mostrar os nomes |
| `nav.collapse` | Esconder os nomes |
| `shortcuts.title` | Atalhos |
| `shortcuts.context.global` | Em qualquer tela |
| `shortcuts.context.session` | Na sessão |
| `shortcuts.context.scene` | Com o foco na cena |
| `shortcuts.context.panel` | No painel do agente |
| `shortcuts.context.replay` | No replay |
| `shortcuts.context.console` | No console |
| `shortcuts.close` | Fechar |

### 10.2 Faixas globais

| Chave | Texto |
|---|---|
| `global.ingest-stopped.text` | A leitura de eventos parou. A tela não recebe novidades desde {hora}. Feche e abra o {app} de novo; os eventos guardados não se perdem. |
| `global.hooks-broken.text` | Os hooks do {app} foram alterados ou estão incompletos. O controle das sessões externas fica desligado até você reparar. |
| `global.hooks-broken.action` | Ver hooks |
| `global.control-down.text` | O controle das sessões externas está fora do ar. Mensagem, pausa e parada não funcionam nelas até ele voltar. Os projetos iniciados pelo {app} seguem normais. |
| `global.hooks-missing.text` | Os hooks não estão instalados. Sem eles, as sessões externas não aparecem aqui. |
| `global.hooks-missing.action` | Instalar hooks |
| `global.hooks-outdated.text` | Há uma versão nova dos hooks. |
| `global.hooks-outdated.action` | Atualizar hooks |
| `global.catching-up.text` | Lendo os eventos guardados enquanto o {app} estava fechado… |
| `global.electron-eol.text` | Esta versão do Electron não recebe mais correções de segurança. Reconstrua o {app} com a versão nova. |
| `global.ipc-down.text` | A janela perdeu contato com o {app}. O que está na tela fica só para leitura até voltar. Se não voltar em alguns segundos, feche e abra o {app}. |
| `global.dismiss` | Dispensar |
| `global.more` | {n, plural, one {+# aviso} other {+# avisos}} |

### 10.3 Comum

| Chave | Texto |
|---|---|
| `common.loading` | Carregando… |
| `common.retry` | Tentar de novo |
| `common.cancel` | Cancelar |
| `common.close` | Fechar |
| `common.back` | Voltar |
| `common.show-more` | Mostrar mais |
| `common.show-less` | Mostrar menos |
| `common.showing-of` | Mostrando {mostrado} de {total} |
| `common.copy` | Copiar |
| `common.copied` | Copiado. |
| `common.unavailable` | indisponível |
| `common.now` | agora |
| `common.minutes-ago` | há {n} min |
| `common.today-at` | hoje, {hora} |
| `common.yesterday-at` | ontem, {hora} |
| `common.date-at` | {data}, {hora} |
| `common.less-than-minute` | menos de 1 min |
| `common.untrusted.label` | {origem}, conteúdo de fora do app |
| `common.untrusted.origin.tool-output` | Saída do {ferramenta} · {agente} |
| `common.untrusted.origin.tool-input` | Entrada do {ferramenta} · {agente} |
| `common.untrusted.origin.report` | Relatório de {agente} |
| `common.untrusted.origin.briefing` | Briefing do {agente} |
| `common.untrusted.origin.question` | Pergunta do {agente} |
| `common.untrusted.origin.agent-text` | {agente} |
| `common.secret` | segredo mascarado · {tipo} |
| `common.secret.label` | segredo mascarado, tipo {tipo} |
| `common.link.external` | {texto} ({dominio}) |
| `common.image-as-link` | imagem: {endereco} |
| `common.escape` | ⟨U+{codigo}⟩ |
| `common.too-big-markdown` | Este documento é grande demais para formatar. Ele aparece como texto simples. |

### 10.4 Erros do IPC (código do `Problem` → próximo passo)

O título vem do catálogo do contrato (`Problem.title`); a UI acrescenta o próximo passo abaixo.

| Chave | Texto |
|---|---|
| `errors.validation-failed` | Confira os campos destacados e tente de novo. |
| `errors.sender-rejected` | O {app} recusou a chamada por segurança. Feche e abra o {app}. |
| `errors.not-found` | Isto não existe mais. Volte e atualize a tela. |
| `errors.session-not-found` | A sessão não existe mais. Volte ao prédio. |
| `errors.agent-not-found` | Este agente não está mais nesta sessão. |
| `errors.request-not-found` | Este pedido não existe mais. |
| `errors.conflict` | Algo mudou enquanto você agia. Atualize e tente de novo. |
| `errors.agent-ended` | O agente já terminou: não dá para mandar nada a ele. |
| `errors.session-not-active` | A sessão não está mais ativa. |
| `errors.request-already-answered` | Este pedido já foi respondido. |
| `errors.input-hash-mismatch` | O pedido mudou depois que apareceu na tela. Confira de novo antes de responder. |
| `errors.window-not-focused` | Volte à janela do {app} e tente de novo. |
| `errors.card-too-recent` | O cartão acabou de aparecer. Leia o pedido e aprove em seguida. |
| `errors.operation-in-progress` | Já existe uma operação em andamento. Espere ela terminar. |
| `errors.request-expired` | O pedido expirou ou foi cancelado. O agente seguiu sem ele. |
| `errors.api-key-not-configured` | Configure a chave da API em Configurações > Acesso, ou use o login do Claude Code. |
| `errors.payload-too-large` | O conteúdo é grande demais. Encurte e tente de novo. |
| `errors.folder-not-allowed` | Escolha a pasta do projeto (não a raiz do disco, a pasta de usuário, pastas do sistema ou de rede). |
| `errors.permission-mode-not-allowed` | Este modo não está disponível. Escolha outro. |
| `errors.rate-limited` | Muitas ações em pouco tempo. Espere alguns segundos e tente de novo. |
| `errors.internal-error` | Algo falhou dentro do {app}. Tente de novo; se continuar, reinicie o {app}. |
| `errors.encryption-unavailable` | A criptografia do Windows não está disponível agora. Tente de novo depois de reiniciar o computador. |
| `errors.host-unavailable` | O serviço que roda as sessões não respondeu. Tente de novo em alguns segundos. |
