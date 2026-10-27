# Histórico e replay (RF-13)

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

## 1. Propósito e jornadas

Rever qualquer execução como um filme: o mesmo escritório, a mesma coreografia, com play/pausa, velocidade de 0,5× a
16×, linha do tempo com marcadores e salto para qualquer evento. Serve para entender o que aconteceu e para mostrar
o time (jornada 4).

**Entradas:** navegação **Histórico** (`Ctrl+2`); botão **Rever** (prédio, sessão encerrada, cabeçalho da sessão);
"Ver no replay neste instante" (painel do agente, métricas → gargalo). **Saídas:** voltar ao histórico; "Ir para o ao
vivo" (sessão ainda ativa); aba Métricas da sessão.

## 2. Histórico (lista de execuções)

### 2.1 Wireframe (padrão)

```text
┌nav┬──────────────────────────────────────────────────────────────────────────────────────────┐
│   │ Histórico                                                                                │
│   │ [Projeto: Todos ▾] [Origem: Todas ▾] [Período: Últimos 30 dias ▾]                        │
│   │ ┌────────────┬──────────────────────────┬───────────┬──────────┬──────────┬────────────┐ │
│   │ │ Projeto    │ Sessão                   │ Origem    │ Duração  │ Eventos  │            │ │
│   │ ├────────────┼──────────────────────────┼───────────┼──────────┼──────────┼────────────┤ │
│   │ │ loja       │ hoje, 21:40 · ao vivo    │ Externa   │ 32 min   │ 4.210    │ [Rever]    │ │
│   │ │ blog       │ ontem, 09:12             │ Externa   │ 2 h 13 min│ 18.240  │ [Rever]    │ │
│   │ │ api        │ 25 out., 18:03           │ Hospedada │ 41 min   │ indisponível│ [Rever] │ │
│   │ └────────────┴──────────────────────────┴───────────┴──────────┴──────────┴────────────┘ │
│   │                                                              [Carregar mais]             │
└───┴──────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Compacta:** some a coluna "Origem" (vira chip na coluna Sessão); filtros num botão "Filtros (N)".
- **Ampla:** mais uma coluna "Agentes" quando o contrato tiver o dado (lacuna **L-01**).
- Dados: `listSessions` (paginado, ordenado por `lastEventAt`), `listProjects`. "Eventos" não existe no contrato
  (lacuna **L-17**): enquanto não existir, a coluna mostra "indisponível". A linha de sessão ativa tem o selo "ao vivo".

## 3. Replay

### 3.1 Padrão (1440 × 900)

```text
┌nav┬───────────────────────────────────────────────────────────────────────────────────────────────┐
│   │ ← Histórico · blog · ontem, 09:12                                      [Métricas] [⋯]         │
│   ├────────────────┬──────────────────────────────────────────────────────────────────────────────┤
│   │ lista (estado  │ ┌HUD──────────────────────────────────────────────────────────────────────┐ │
│   │ no instante)   │ │[▶ Replay · 09:52:04] blog · Onda 2 de 4 │●5 ◌2 ⚠1│ ☾ 🔈 −2×+ ≡        │ │
│   │                │ └──────────────────────────────────────────────────────────────────────────┘ │
│   │                │                      cena (sem controles de agente)                          │
│   │                │                                                                              │
│   │                ├──────────────────────────────────────────────────────────────────────────────┤
│   │                │ [⏮] [◀◆] [▶] [◆▶]  [1× ▾]  00:40:04 / 02:13:20  ·  09:52:04     [Marcadores ▾]│
│   │                │ ▲  ■ ◆  ▲▲  ●  │ ◆ ■      ▲  ■■ ◆  ●   ■                    ▲  ■ ★       │
│   │                │ ━━━━━━━━━━━━━━━━━━━━━━━━━┃───────────────────────────────────────────────────│
│   │                │ 09:12        09:40       ┃10:00         10:20        10:40        11:00  11:25 │
└───┴────────────────┴──────────────────────────────────────────────────────────────────────────────┘
  ▲ entrada de agente  ■ entrega  ◆ erro  ● permissão/pergunta  ★ ação sua  │ onda
```

- **Barra de transporte** (`ReplayTransport`): início; marcador anterior; tocar/pausar; próximo marcador; velocidade
  (0,5×, 1×, 2×, 4×, 8×, 16×); tempo decorrido / total; relógio real do instante; filtro de marcadores.
- **Linha do tempo** (`Timeline` variante replay): trilho `timeline.track-bg` com os marcadores em cima, a cabeça de
  leitura `timeline.playhead`, a linha do que já tocou `timeline.progress-fill` na base do trilho (os marcadores
  nunca ficam sobre ela) e rótulos de hora `timeline.tick-label`.

### 3.2 Compacta

A lista acessível é gaveta; a barra de transporte fica numa linha só com velocidade e filtro dentro de um menu ⋯;
os marcadores muito próximos se agrupam num marcador com número ("3").

### 3.3 Ampla

Como a padrão, com a lista e o painel abertos ao mesmo tempo e rótulos de hora a cada 10 min.

## 4. Marcadores

| Tipo | Evento | Forma | Token | Rótulo (tooltip) |
|---|---|---|---|---|
| Entrada de agente | `agent_start` | triângulo | `timeline.marker-spawn` | "09:40 · UI chegou (frontend-ui)" |
| Entrega | `agent_end` com relatório | quadrado | `timeline.marker-delivered` | "10:02 · UI entregou ao lead-frontend" |
| Erro | `tool_error` | losango | `timeline.marker-error` | "10:05 · Erro no Bash (backend-api)" |
| Permissão / pergunta | `permission_request`, `question` | círculo | `timeline.marker-permission` | "10:07 · Pedido de permissão (Bash)" |
| Ação sua | `user_action` | estrela | `timeline.marker-user-action` | "10:09 · Você pausou o UI" |
| Onda | quadro (L-02) | linha vertical | `timeline.marker-wave` | "10:30 · Onda 2 concluída" |

- Forma **e** cor distinguem os tipos (nunca só cor); a legenda fica no popover "Marcadores", que também liga/desliga
  cada tipo.
- Marcadores a menos de 6 px uns dos outros se agrupam: o grupo mostra o número; clique dá zoom na linha do tempo
  naquele trecho (o trilho tem zoom próprio com `Ctrl+roda`).
- O tooltip só usa texto do app (rótulo do agente, ferramenta e frase do dicionário), nunca conteúdo da ferramenta.

## 5. Interações e atalhos

- `Espaço` tocar/pausar; `←`/`→` ±5 s; `Shift+←`/`Shift+→` ±30 s; `[`/`]` marcador anterior/próximo; `,`/`.`
  velocidade −/+; `Home`/`End` início/fim (foco na linha do tempo ou na cena).
- **Seek:** clique no trilho ou arrastar a cabeça. Durante o arrasto, a hora acompanha e a cena atualiza no máximo a
  cada 100 ms; ao soltar, a cena vai ao estado exato (snapshot mais próximo + eventos até o instante, ≤ 200 ms).
- **Pular para o evento:** clique num marcador ou `[`/`]`; a cena para no instante e seleciona o agente do evento.
- **Pular tempos parados** (menu ⋯, desligado por padrão): trechos sem eventos maiores que 30 s passam em 1 s (o relógio
  continua mostrando a hora real; o trecho comprimido aparece hachurado no trilho).
- **Painel do agente** em modo replay: só leitura (sem Mandar mensagem, Pausar, Parar); a linha do tempo do painel
  destaca o item do instante atual.
- **Ir para o ao vivo:** em sessões ativas, botão no HUD que leva ao Escritório.
- Parâmetro `t` na URL (`/replay/?id=…&t=<ISO>`) abre já no instante.

## 6. Cena em modo replay

- Mesmo motor e mesmo reducer do ao vivo, alimentados pelo banco com relógio controlado.
- Selo **Replay** no HUD (`replay-seal.*`, ícone `history`) com a hora do instante; a conexão some do HUD.
- Controles de agente desligados em toda a tela.
- Velocidade ≥ 8×: o motor usa a versão de 2 quadros de `walk`/`carry` e encurta pausas de coreografia (entregas, leituras)
  proporcionalmente; os balões seguem as mesmas regras (mínimo de `speech-balloon.min-ms` em tempo de tela).
- Sons: até 2×, todos (como ao vivo); acima de 2×, só o barramento `ui` com o cooldown normal (`sons.md` §2); o
  `ambiente` nunca toca em replay.

## 7. Estados

| Estado | Quando | O que aparece |
|---|---|---|
| Histórico carregando | `listSessions` ≥ 300 ms | 8 linhas `Skeleton` |
| Histórico vazio | nenhuma sessão | `EmptyState` `replay.history.empty.*` |
| Histórico vazio por filtro | filtro sem resultado | `replay.history.empty-filtered` + **Limpar filtros** |
| Histórico erro | falha | `InlineError` `replay.history.error` + **Tentar de novo** |
| Carregando a execução | snapshots + primeira página | Cena vazia + `Progress`: "Carregando 20.412 eventos…" (determinado quando houver contagem, L-17; senão "Carregando eventos… 8.400" com barra indeterminada) |
| Pronto para tocar | snapshots + 1ª página prontos | Play habilitado; o trilho mostra até onde já carregou (o resto hachurado `replay.loading-rest`) |
| Seek num trecho ainda não carregado | arrastou além do carregado | A cabeça espera nesse ponto com "Carregando este trecho…" |
| Tocando / pausado | — | Ícone e rótulo do botão alternam ("Tocar" / "Pausar") |
| Fim | chegou ao último evento | Pausa no fim + `replay.end` com **Voltar ao início** |
| Sessão ao vivo | `status` ativo | O fim acompanha o ao vivo; **Ir para o ao vivo** |
| Versão antiga | `stateVersion` desconhecido | `replay.old-version` (o replay reconstrói do início, sem snapshots; seek mais lento) |
| Sem eventos | sessão vazia | `replay.empty` |
| Erro ao carregar | falha | `InlineError` `replay.error.*` com **Tentar de novo** e **Voltar ao histórico** |
| Sessão não encontrada | `SESSION_NOT_FOUND` | `EmptyState` `replay.not-found.*` |
| Muito grande | > 200 mil eventos | Aviso `replay.large` antes de abrir (carregamento progressivo, sem bloquear) |

## 8. Microcopy

| Chave | Texto |
|---|---|
| `replay.history.title` | Histórico |
| `replay.history.col.project` | Projeto |
| `replay.history.col.session` | Sessão |
| `replay.history.col.origin` | Origem |
| `replay.history.col.duration` | Duração |
| `replay.history.col.events` | Eventos |
| `replay.history.col.agents` | Agentes |
| `replay.history.live` | ao vivo |
| `replay.history.unavailable` | indisponível |
| `replay.history.action` | Rever |
| `replay.history.filter.period` | Período |
| `replay.history.filter.period.7` | Últimos 7 dias |
| `replay.history.filter.period.30` | Últimos 30 dias |
| `replay.history.filter.period.all` | Tudo |
| `replay.history.load-more` | Carregar mais |
| `replay.history.empty.title` | Nenhuma execução ainda |
| `replay.history.empty.body` | As sessões aparecem aqui assim que começam. Rode `/techlead` no Claude ou comece um Novo projeto. |
| `replay.history.empty-filtered` | Nenhuma execução com esses filtros. |
| `replay.history.error` | Não deu para carregar o histórico. Tente de novo. |
| `replay.back` | Histórico |
| `replay.seal` | Replay · {hora} |
| `replay.play` | Tocar |
| `replay.pause` | Pausar |
| `replay.start` | Voltar ao início |
| `replay.prev-marker` | Marcador anterior |
| `replay.next-marker` | Próximo marcador |
| `replay.speed` | Velocidade |
| `replay.speed.value` | {n}× |
| `replay.time` | {decorrido} / {total} |
| `replay.clock` | {hora} |
| `replay.markers` | Marcadores |
| `replay.markers.spawn` | Entrada de agente |
| `replay.markers.delivered` | Entrega |
| `replay.markers.error` | Erro |
| `replay.markers.permission` | Permissão ou pergunta |
| `replay.markers.user-action` | Ação sua |
| `replay.markers.wave` | Onda |
| `replay.markers.group` | {n} eventos |
| `replay.marker.spawn` | {hora} · {rotulo} chegou ({nome}) |
| `replay.marker.delivered` | {hora} · {rotulo} entregou ao {pai} |
| `replay.marker.error` | {hora} · Erro no {ferramenta} ({nome}) |
| `replay.marker.permission` | {hora} · Pedido de permissão ({ferramenta}) |
| `replay.marker.question` | {hora} · Pergunta do {rotulo} |
| `replay.marker.user-action` | {hora} · Você {acao} o {rotulo} |
| `replay.marker.wave` | {hora} · Onda {n} concluída |
| `replay.skip-idle` | Pular tempos parados |
| `replay.go-live` | Ir para o ao vivo |
| `replay.loading` | Carregando {n} eventos… |
| `replay.loading-count` | Carregando eventos… {n} |
| `replay.loading-rest` | Carregando o resto da execução… |
| `replay.loading-segment` | Carregando este trecho… |
| `replay.end` | Fim da execução. |
| `replay.old-version` | Esta execução foi gravada numa versão antiga do {app}. O replay funciona, mas pular para um ponto pode demorar mais. |
| `replay.empty` | Esta sessão não tem eventos para rever. |
| `replay.large` | Esta execução tem {n} eventos. Ela abre aos poucos; você já pode tocar o começo. |
| `replay.error.title` | Não deu para abrir esta execução |
| `replay.error.body` | Os eventos não carregaram. Tente de novo; se continuar, volte ao histórico e abra outra vez. |
| `replay.error.retry` | Tentar de novo |
| `replay.error.back` | Voltar ao histórico |
| `replay.not-found.title` | Esta execução não existe mais |
| `replay.not-found.body` | Ela pode ter sido apagada com o histórico do projeto. |
| `replay.panel.readonly` | No replay, o painel só mostra. Para agir, vá ao ao vivo. |
| `replay.live.position` | {hora}, {n} de {total} eventos |

## 9. Acessibilidade

- Histórico: `table` com `caption` "Execuções"; ordenação anunciada (`aria-sort`); o botão **Rever** tem nome
  "Rever {projeto}, {sessão}".
- Barra de transporte: `role="toolbar"`; o botão tocar/pausar troca o nome acessível; velocidade é um `menu` de rádio.
- Linha do tempo: `role="slider"` com `aria-valuemin`/`max`/`now` em segundos e `aria-valuetext` = `replay.live.position`;
  setas, `Shift+setas`, `Home`/`End`, `PageUp`/`PageDown` (±1 min). Os marcadores também estão numa lista navegável
  (popover "Marcadores" → "Ir para…" com cada marcador como item de menu), para quem não usa o mouse.
- Cada salto para um marcador é anunciado (região polida): "10:05, erro no Bash, backend-api".
- Lista acessível: mostra o estado do instante; anúncios desligados enquanto toca (para não inundar); ligados ao
  pausar ou saltar.
- Marcadores: forma + cor + tooltip com texto.

## 10. Movimento

| Elemento | Normal | Reduzido |
|---|---|---|
| Cena | Igual ao ao vivo, acelerada | Igual ao reduzido do ao vivo; em ≥ 4× os deslocamentos viram teletransporte |
| Cabeça de leitura | Anda a cada quadro | Anda a cada 250 ms |
| Salto | A cena corta para o novo estado (nunca "rebobina" animando) | Igual |

## 11. Som

Até 2×: como ao vivo. Acima de 2×: só `ui` (`erro`, `precisa-de-voce`, `onda-concluida`, `projeto-entregue`) com o
cooldown normal; teclado e passos mudos; `ambiente` nunca. O `precisa-de-voce` no replay toca no máximo 1 vez por marcador
(sem as repetições de 30 s) e não dispara notificação do Windows.

## 12. Tokens

`timeline.*`, `replay-seal.*`, `hud.*`, `scene-list.*`, `panel.*`, `progress.*`, `skeleton.*`, `menu.*`, `tooltip.*`,
`button.ghost.bg-hover`, `button.height.sm`, `typography.mono`, `typography.small`, `typography.caption`,
`color.fg.secondary`, `color.fg.tertiary`, `color.surface.base`, `color.focus.ring`, `motion.duration.fast`.
