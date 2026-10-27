# Métricas e gargalos (RF-14)

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

## 1. Propósito e jornadas

Quanto tempo e quantos tokens cada parte do time gastou, quantas ações e erros houve e onde o trabalho travou.
Jornada 4, passo 4. As definições de cada métrica são do lead-dados (`docs/dados/metricas.md`, O1); esta spec define a
apresentação. A regra de ouro (premissa P8): **dado ausente é "indisponível"**, nunca 0 nem estimativa.

**Entradas:** navegação **Métricas** (`Ctrl+3`, escopo projeto); aba **Métricas** da sessão (escopo sessão); seção
Métricas do painel (escopo agente); menu do cartão no prédio. **Saídas:** "Ver no replay" (gargalos e barras);
"Apagar histórico do projeto" (diálogo nativo C9).

## 2. Wireframes

### 2.1 Padrão (1440 × 900), escopo projeto

```text
┌nav┬──────────────────────────────────────────────────────────────────────────────────────────────┐
│   │ Métricas   [Projeto: loja ▾]  [Sessões: Todas ▾]          [Gráfico | Tabela]                 │
│   │ ┌──────────┐┌──────────┐┌───────────────┐┌──────────┐┌──────────┐                            │
│   │ │ Duração  ││ Sessões  ││ Tokens        ││ Ações    ││ Erros    │                            │
│   │ │ 6 h 41min││ 4        ││ 1,2 mi entrada││ 3.418    ││ 27       │                            │
│   │ │          ││          ││ 84 mil saída  ││          ││ 0,8 %    │                            │
│   │ └──────────┘└──────────┘└───────────────┘└──────────┘└──────────┘                            │
│   │ Duração por agente                         Tokens por agente   [Agrupar por lead ☐]          │
│   │ TechLead  ▇▇▇▇▇▇▇▇▇▇▇▇▇ 2 h 10 min         TechLead ▇▇▇▇▇▇▇▇ 410 mil                         │
│   │ Frontend  ▇▇▇▇▇▇▇▇ 1 h 22 min              UI       ▇▇▇▇▇ 260 mil                            │
│   │ UI        ▇▇▇▇▇▇ 58 min                    API      ░░░░░ indisponível                       │
│   │ …                                                                                             │
│   │ Linha do tempo das tarefas (por onda)                                                         │
│   │ Onda 1 │ TechLead ▇▇▇▇                                                                         │
│   │        │ Design      ▇▇▇▇▇▇▇                                                                   │
│   │ Onda 2 │ Frontend            ▇▇▇▇▇▇▇▇▇▇▇                                                       │
│   │        │ Backend             ▇▇▇▇▇▇▇◆▇▇▇▇▇▇▇▇ ← mais lento                                    │
│   │ Ações e erros por categoria                    Gargalos                                       │
│   │ Edição   ▇▇▇▇▇▇▇▇▇▇ 812  ▒ 3                  Mais lentos   1. backend-api · 1 h 02 min [▸]  │
│   │ Comando  ▇▇▇▇▇▇▇ 540     ▒ 19                 Mais correções 1. qa-unit-integracao · 6 [▸]   │
│   │ Leitura  ▇▇▇▇▇▇▇▇▇▇▇▇ 1.210                    Onde travou   1. Permissão esperando 12 min [▸]│
│   │                                                       [Apagar histórico do projeto]          │
└───┴──────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 Compacta

Os 5 cartões de número em 2 linhas (3 + 2); os gráficos em 1 coluna, um embaixo do outro; o seletor "Gráfico | Tabela"
vale para todos.

### 2.3 Ampla

Cartões numa linha; "Duração por agente" e "Tokens por agente" lado a lado; "Linha do tempo das tarefas" em largura
total; "Ações e erros" e "Gargalos" lado a lado.

## 3. Componentes

`ScopeSelect` (`Select`), `MetricTile`, `BarChart` (horizontal), `TaskTimelineChart` (Gantt), `CategoryChart`,
`BottleneckList`, `ChartLegend`, `DataTable`, `SegmentedControl` (Gráfico | Tabela), `AreaChip`, `Tooltip`,
`EmptyState`, `Skeleton`, `InlineError`, `Button` (secundária de perigo no fim).

## 4. Dados

Fonte: `getMetrics({ scope, … })` → `MetricsV0` (versão provisória; o lead-dados substitui por `version: 1` na O1).

| Bloco | Campo v0 | Falta no contrato |
|---|---|---|
| Duração | `durationMs` (escopo) e `agents[].durationMs` | por onda e por tarefa (**L-13**) |
| Sessões | contagem de `listSessions({ projectId })` | — |
| Tokens | `tokens` `{ input, output, cacheCreation, cacheRead }` e `agents[].tokens`; `null` = indisponível | — |
| Ações | `toolCalls`, `agents[].toolCalls` | por categoria de ferramenta (**L-13**; até lá, a UI agrega a partir de `getSessionTimeline` no escopo sessão) |
| Erros | `errors`, `agents[].errors` | — |
| Gargalos | — | "mais lentos" por tarefa, "mais correções", "onde travou" (tempo esperando permissão, pausas, intervalos sem eventos) (**L-13**) |
| Por lead | — | a UI soma os subagentes de cada lead pelo catálogo (`AgentEntry.lead`) |

## 5. Gráficos

Regras comuns: barras horizontais com rótulo à esquerda (ícone de área + rótulo do catálogo) e valor no fim da barra;
cor da barra = `color.chart.area.<id>` da área do agente; grade `color.chart.grid`; eixo `color.chart.axis`; rótulos e
legendas `color.chart.label` em `typography.caption`; números tabulares. Tooltip (componente `Tooltip`) com o valor
exato e a composição. **Toda cor vem com rótulo** (o nome da área está na linha); a legenda de áreas (`ChartLegend`)
mostra chip + nome. Cada gráfico tem a **tabela equivalente** (seletor Gráfico | Tabela, e a tabela sempre existe para
leitor de tela).

| Gráfico | Tipo | Eixo X | Eixo Y | Ordem | "Indisponível" |
|---|---|---|---|---|---|
| Duração por agente | barras horizontais | tempo ("0", "30 min", "1 h", "1 h 30 min") | agentes | maior → menor | barra hachurada (`color.chart.unavailable-hatch`) com a palavra "indisponível" |
| Tokens por agente | barras horizontais (total); tooltip com entrada/saída/cache | tokens ("0", "100 mil", "1 mi") | agentes ou leads (Agrupar por lead) | maior → menor | idem; tooltip "O Claude Code não informou tokens deste agente." |
| Linha do tempo das tarefas | Gantt: uma barra por tarefa (do `agent_start` ao `agent_end`) | hora real | agentes agrupados por onda (sem onda: por área) | por início | tarefa sem fim: barra até o último evento com ponta tracejada |
| Ações e erros por categoria | barras horizontais; erros como segunda barra fina com hachura | contagem | categorias de `baloes.json` (ícone + rótulo) | maior → menor | — |

- Ações usam `color.accent.fill`; erros, `color.feedback.danger.base` com hachura (forma diferente, não só cor).
- Clique numa barra de agente seleciona o agente (escopo sessão: abre o painel); na linha do tempo das tarefas,
  clique numa barra abre "Ver no replay" naquele instante.
- Escala: números grandes abreviados ("1,2 mi", "84 mil", "12.480" até 99.999); a tabela mostra o número inteiro com
  separador de milhar.

## 6. Gargalos

Três listas de até 5 itens, cada item com o motivo em texto e **Ver no replay** (`/replay/?id=…&t=`):

| Lista | Item | Exemplo |
|---|---|---|
| Mais lentos | tarefa (agente) e duração | "backend-api · Implementar a API · 1 h 02 min" |
| Mais correções | agente e número de correções (definição do lead-dados: erros seguidos de nova tentativa, reedições do mesmo arquivo) | "qa-unit-integracao · 6 correções" |
| Onde travou | espera e quanto tempo | "Permissão do `Bash` esperando 12 min", "Pausa de 9 min 30 s", "Sem eventos por 18 min" |

Sem a métrica no contrato (L-13), a lista mostra `metricas.bottlenecks.unavailable`.

## 7. Estados

| Estado | Quando | O que aparece |
|---|---|---|
| Carregando | `getMetrics` ≥ 300 ms | 5 `Skeleton` de cartão + blocos de gráfico |
| Vazio (sem projeto) | nenhum projeto | `EmptyState` `metricas.empty.*` |
| Vazio (projeto sem sessões) | `sessionCount = 0` | `metricas.empty-project` |
| Sem eventos de ferramenta | `toolCalls = 0` | Gráficos de ações e duração mostram `metricas.no-tools`; tokens podem existir |
| Parcial | algum campo `null` | O cartão mostra "indisponível" com tooltip do motivo; os gráficos mostram barras hachuradas |
| Tudo indisponível | sessão sem transcript lido | Faixa local `metricas.all-unavailable` |
| Sessão ativa | escopo sessão ativa | Selo "parcial · atualiza a cada 30 s"; `metricas.live` |
| Erro | falha | `InlineError` `metricas.error.*` com **Tentar de novo** |
| Não encontrado | `NOT_FOUND` | `metricas.not-found` |
| Apagar desabilitado | sessão ativa no projeto | Botão desabilitado com `metricas.delete.disabled` |

## 8. Microcopy

| Chave | Texto |
|---|---|
| `metricas.title` | Métricas |
| `metricas.scope.project` | Projeto |
| `metricas.scope.sessions` | Sessões |
| `metricas.scope.sessions.all` | Todas |
| `metricas.view.chart` | Gráfico |
| `metricas.view.table` | Tabela |
| `metricas.tile.duration` | Duração |
| `metricas.tile.sessions` | Sessões |
| `metricas.tile.tokens` | Tokens |
| `metricas.tile.tokens.in` | {n} entrada |
| `metricas.tile.tokens.out` | {n} saída |
| `metricas.tile.tokens.cache` | {n} cache |
| `metricas.tile.actions` | Ações |
| `metricas.tile.errors` | Erros |
| `metricas.tile.errors.rate` | {p} % das ações |
| `metricas.unavailable` | indisponível |
| `metricas.unavailable.tokens` | O Claude Code não informou tokens deste agente. |
| `metricas.unavailable.duration` | Não há início e fim registrados para calcular a duração. |
| `metricas.chart.duration` | Duração por agente |
| `metricas.chart.tokens` | Tokens por agente |
| `metricas.chart.tokens.by-lead` | Agrupar por lead |
| `metricas.chart.tasks` | Linha do tempo das tarefas |
| `metricas.chart.tasks.wave` | Onda {n} |
| `metricas.chart.tasks.no-wave` | Sem onda |
| `metricas.chart.tasks.open` | ainda em andamento |
| `metricas.chart.actions` | Ações e erros por categoria |
| `metricas.chart.actions.actions` | Ações |
| `metricas.chart.actions.errors` | Erros |
| `metricas.chart.legend` | Áreas |
| `metricas.chart.axis.time` | Tempo |
| `metricas.chart.axis.tokens` | Tokens |
| `metricas.chart.axis.count` | Quantidade |
| `metricas.chart.table-caption` | {grafico} em tabela |
| `metricas.bottlenecks` | Gargalos |
| `metricas.bottlenecks.slowest` | Mais lentos |
| `metricas.bottlenecks.corrections` | Mais correções |
| `metricas.bottlenecks.stuck` | Onde travou |
| `metricas.bottlenecks.corrections.item` | {nome} · {n} correções |
| `metricas.bottlenecks.stuck.permission` | Permissão do {ferramenta} esperando {tempo} |
| `metricas.bottlenecks.stuck.pause` | Pausa de {tempo} |
| `metricas.bottlenecks.stuck.gap` | Sem eventos por {tempo} |
| `metricas.bottlenecks.replay` | Ver no replay |
| `metricas.bottlenecks.unavailable` | Os gargalos aparecem quando as métricas detalhadas estiverem disponíveis. |
| `metricas.empty.title` | Nenhuma métrica ainda |
| `metricas.empty.body` | As métricas aparecem depois da primeira sessão. |
| `metricas.empty-project` | Este projeto ainda não tem sessões. |
| `metricas.no-tools` | Nenhuma ferramenta usada nesta sessão. |
| `metricas.all-unavailable` | As métricas desta sessão estão indisponíveis: o {app} não conseguiu ler o histórico do Claude Code dela. |
| `metricas.live` | Parcial · atualiza a cada 30 s |
| `metricas.error.title` | Não deu para calcular as métricas |
| `metricas.error.body` | Tente de novo. Os outros dados do projeto continuam disponíveis. |
| `metricas.error.retry` | Tentar de novo |
| `metricas.not-found` | Este projeto ou sessão não existe mais. |
| `metricas.delete` | Apagar histórico do projeto |
| `metricas.delete.disabled` | Pare as sessões ativas antes de apagar. |
| `metricas.deleted` | Histórico de "{projeto}" apagado deste computador. |

## 9. Acessibilidade

- Cada gráfico é uma `figure` com `figcaption` (o título) e um resumo em texto ("Maior duração: TechLead, 2 h 10 min;
  menor: QA, 4 min"); o SVG é `aria-hidden` e a tabela equivalente existe sempre (visível no modo Tabela, e como
  `table` acessível também no modo Gráfico, oculta visualmente).
- Tabelas: `th` com `scope`, ordenáveis por botão no cabeçalho (`aria-sort`); números alinhados à direita.
- Barras clicáveis também são botões na tabela ("Ver no replay").
- Cor nunca sozinha: rótulo de área em cada linha; erros com hachura e rótulo "Erros".
- "Indisponível" lido como palavra; o motivo no `aria-describedby`.

## 10. Movimento

Barras aparecem sem animar o crescimento (evita leitura errada durante a animação). Troca Gráfico | Tabela é corte seco.
Tooltips com o atraso `motion.duration.tooltip-delay`.

## 11. Som

Nenhum.

## 12. Tokens

`metric-tile.*`, `color.chart.area.techlead`, `color.chart.area.frontend`, `color.chart.area.backend`,
`color.chart.area.dados`, `color.chart.area.infra`, `color.chart.area.design`, `color.chart.area.qa`,
`color.chart.area.seguranca`, `color.chart.area.mobile`, `color.chart.grid`, `color.chart.axis`, `color.chart.label`,
`color.chart.unavailable-hatch`, `color.accent.fill`, `color.feedback.danger.base`, `tooltip.*`, `card.*`,
`typography.display`, `typography.title-2`, `typography.title-3`, `typography.caption`, `typography.small`,
`button.secondary.bg`, `button.danger.bg`, `skeleton.*`, `motion.duration.tooltip-delay`.
