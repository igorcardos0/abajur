# Relatório O1-BE-02a.3: frase do balão e métricas puras

STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O1-BE-02a.3 | Agente: backend-async-integracoes

(Retomada de uma execução cortada pelo limite de uso. O que já estava no disco foi revisado e completado, não refeito.)

## O que foi feito

### A. Balão (`packages/core/src/balloon/`)
- `balloonFor(input, budget = 28)` e `BALLOONS_VERSION`. O dicionário é o `docs/design/ux/baloes.json`, importado como dado
  (`with { type: 'json' }`) e validado com zod na carga (falha cedo se o formato mudar). Nenhuma frase está escrita no código.
- Algoritmo do `baloes.md` §5 a §7 e a garantia final de tamanho em pontos de código. A referência executável do design
  **não é importada**.
- Testes: os 104 exemplos de `baloes.json`, as garantias de "Nunca no balão" (§2) e property tests com fast-check
  (nunca lança, nunca passa do orçamento 28/60, nunca contém `[REDACTED:`, determinística, nenhum segredo de argumento
  ou de URL vaza).

### B. Métricas (`packages/core/src/metrics/`)
- **Fonte da definição: oficial, `docs/dados/metricas.md` v1.0** (já existia). Implementação em uma passada, como no §6.
- API: `computeSessionMetrics`, `computeMetricsBySession`, `createMetricsAccumulator` (`add`/`snapshot`).
  Entrada só `RedactedEvent` (SR-066). Pura, sem relógio nem `node:*` no código de produção.
- **Acrescentado nesta retomada** (o que a revisão achou faltando em relação ao `metricas.md`):
  - `rollup.ts` com `rollupByAgentType` (**M-15d**, antes sem implementação), `rollupCorrections` (M-13 no escopo de
    projeto), `rollupUserActions` (M-16 no escopo de projeto) e `averageTokensPerMessage` (M-06).
  - `SessionMetrics.lead_runs` (M-13 "por lead (rodadas)": nº de tarefas `lead` por `agent_type`), antes ausente.
  - Testes de `rollup.ts` (conferidos contra as durações do `expected.json`, não contra o nosso resultado) e os
    números literais do §7 (1.182 / 4.445 / 1.623 eventos no arquivo; 54 / 150 / 77 `usage` repetidos descartados).

## Cobertura de M-01 a M-16 (onde está e o teste que a confere)

| Métrica | Implementação | Observação |
|---|---|---|
| M-01 duração do agente | `session.ts` | `expected.json` campo a campo; aberto: `null`, `open`, `elapsed_ms` |
| M-02 sessão | `session.ts` | `from`, `to`, `duration_ms`, `active` |
| M-03 tarefa | `session.ts` | `task_id`, `level`, `executor`, `async_launched`, `executor_duration_ms` |
| M-04 onda | `session.ts` | `expected.json` (`waves`); `work_ms`, `critical_lead`, `critical_path`; acréscimo `parallelism` |
| M-05 tokens | `session.ts` | `usage` por `message_id` (via `dedupKey`), `null` sem `usage`, `tokens_subtree`, `tokens_coverage`, `by_model` (como `totals.tokens_by_model`) |
| M-06 mensagens | `session.ts` + `rollup.ts` | `messages`; média por mensagem em `averageTokensPerMessage` |
| M-07 ações | `session.ts` | `tool_calls`, `by_tool`, `by_category`, `files_written`, `files_read` |
| M-08 erros | `session.ts` | `tool_errors`, `error_rate`, `interrupts`, `unfinished_tool_calls` |
| M-09 tempo em ferramentas | `session.ts` | `tool_ms` (`null` sem `duration_ms`); sem `thinking_ms`, como definido |
| M-10 espera e pausa | `session.ts` | `user_wait_ms`, `user_waits`, `open_waits`, `paused_ms`, `stopped_by_user` |
| M-11 lacunas | `session.ts` | `max_gap_*`, com as exclusões do texto |
| M-12 contagens | `session.ts` | todas as chaves de `kind` e `source`, depois da deduplicação |
| M-13 correções | `session.ts` + `rollup.ts` | por agente e por tarefa; `lead_runs`; projeto em `rollupCorrections` |
| M-14 reverificações | `session.ts` | pares distintos (agente de QA, comando) |
| M-15 a/b/c/e/f/g/h/i | `session.ts` (`bottlenecks`, `critical_path`) | tamanho 10, desempate por código de caractere |
| **M-15d** por tipo | `rollup.ts` `rollupByAgentType` | `runs`, `total_ms`, `avg_ms`, `p50_ms`, `p95_ms`, `share` |
| M-16 ações do usuário | `session.ts` + `rollup.ts` | sessão e projeto; `messages_delivered_ratio` |

Os campos de projeto que são só soma de agregados (`sessions`, `work_ms`, `by_area`, `sessions_list`, `waves.count`) ficam
com o `packages/db`; não são funções de eventos. Veja "Pendências".

## Arquivos
- criado: `packages/core/src/balloon/{index,dictionary,mapper,command,text}.ts`, `balloon.test.ts`, `README.md`
- criado: `packages/core/src/metrics/{index,types,session,util,rollup}.ts`, `metrics.test.ts`, `fixtures.test.ts`,
  `rollup.test.ts`, `README.md`
- criado: este relatório
- nenhum arquivo fora do escopo foi alterado (`src/index.ts` já exportava `./balloon/index.ts` e `./metrics/index.ts`)

## Verificação (evidência)
Rodados no fim, com a saída vista:
- `pnpm --filter @escritorio/core exec vitest run src/balloon src/metrics` → 4 arquivos, **242 testes, todos passam**
  (eram 222; +20 desta retomada).
- 104/104 exemplos: 106 casos `balloonFor: the 104 examples ...` (104 exemplos + pureza + limite de 28 pontos), todos passam.
- Property tests do balão (fast-check) e do metrics (ordem de chegada e duplicatas não mudam o resultado; nada negativo
  ou `NaN`) verdes.
- Métricas × `expected.json` campo a campo (`agents`, `waves`, `corrections`, `reverifications`, `totals`, `kinds`,
  `sources`, `internal_agents`, `pending_tool_uses`) nas 3 fixtures: passam. `kinds`, `sources` e `events` do
  `expected.json` contam as linhas do arquivo; o M-12 conta depois da deduplicação, e o teste reconcilia pela diferença
  exata dos `usage` repetidos.
- Valores de referência do §7: 11 agentes / 380 chamadas / 1 erro / tokens `1.160 / 212.895 / 548.939 / 16.352.443`
  e 3 ondas (`landing-pequena`); 4 ondas e 1 correção em 1 arquivo (`produto-medio`); 14 agentes, 4 ondas, correções
  `lead-backend` (2 arquivos) e `lead-frontend` (5), 3 reverificações (`com-erro-e-correcao`); eventos no arquivo e
  repetidos (1.182 − 54, 4.445 − 150, 1.623 − 77): passam.
- Teste de tipos `// @ts-expect-error` com `NormalizedEvent` cru em `computeSessionMetrics` e no acumulador
  (`metrics.test.ts`): passa. O balão recebe `BalloonInput`.
- `pnpm exec eslint src/balloon src/metrics --max-warnings 0` → sem erros. `prettier --check` limpo.
- `pnpm exec tsc --noEmit` → 0 erros em `src/balloon` e `src/metrics`.
- `pnpm --filter @escritorio/core lint` e `typecheck` (pacote inteiro) **falham só em `src/office-state/**`** (reducer de outro
  sub: `derive.test.ts`, `reducer.test.ts`, `snapshot.test.ts`, `test-utils/events.ts`), nada nos meus arquivos.
  `vitest run` do pacote inteiro: 10 arquivos, 344 testes passam.
- Nenhum `node:*` em código de produção das duas pastas (só em testes e num comentário).

## Divergências

### Em relação ao `baloes.md` / `baloes.json` (o JSON não foi alterado)
Detalhadas na tabela do `balloon/README.md`. Resumo:
1. `\t`, `\v`, `\f` viram espaço **antes** da remoção de controles (o §6 literal cola as palavras); em comandos, `\r\n`/`\n`/`\r`
   viram o separador do dicionário (o §6 apaga as quebras de linha antes de o §7 mandar dividir por elas). Os 104 exemplos não mudam.
2. Marcador `[REDACTED:` comparado sem diferenciar caixa e depois de remover caracteres invisíveis.
3. `Map` em vez de `objeto[chave]` (um alvo `constructor` ou `__proto__` não passa por agente do catálogo); substituição de
   placeholder por função (`$&` e `$1` entram literais); cota do truncamento do meio limitada a >= 0.
4. Fase desconhecida em tempo de execução cai na regra `idle`, em vez de lançar (o renderer não pode cair).
5. Fora do `.md` e **não inventado**: `{parent}` nunca usa `badgeLabel`; `npx -y vitest` vira "Rodando um comando".
6. `baloes.json` inteiro (≈ 68 KB com os 104 `examples`) entra no bundle do renderer; o design pode gerar uma versão sem `examples`.
   O código já ignora o campo.

### Em relação ao `metricas.md` (decisões onde o texto deixa margem; o lead-dados deve conferir com o `packages/db`)
1. **`avg_ms` (M-15d) não é arredondado** (`total_ms / runs`). O texto não diz. Se o banco arredondar, os números divergem.
2. **M-15d** inclui só execuções fechadas de `lead`/`sub` com `agent_type`; um tipo sem nenhuma execução fechada não aparece
   (o texto diz "das execuções fechadas"; não diz se `runs` inclui as abertas).
3. **M-11 "início de uma pausa"**: evento `app` não está na lista do agente; lido como "ignorar a lacuna que contém o início
   de uma pausa do agente".
4. **`critical_path`** lista `agent_key`; `critical_lead` e `leads` usam o `agent_type` (`target` da chamada).
5. **`most_corrected`** é por agente (o texto diz "tarefas/agentes").
6. **Ordem de `reverifications`** não está definida: segue o `expected.json` (agente, depois comando).
7. **Tarefa sem `tool_use_id`** não vira tarefa (não há como fechá-la); continua contando em `tool_calls`.
8. **M-07 não lista `MultiEdit`** entre as ferramentas de escrita; seguiu-se o texto. Se o Claude Code emitir `MultiEdit`, as
   correções e `files_written` o perdem (decidir no `metricas.md`).
9. **M-11 na thread principal** inclui a espera do usuário digitando o prompt seguinte: no ranking "onde travou" a main
   tende a aparecer por isso (é o texto).
10. Extensões fora do §5, só acréscimos: `totals.tokens_by_model`, `WaveMetrics.parallelism` e `SessionMetrics.lead_runs`.
    Não mudam nenhum campo existente.

## Pendências e riscos
- **Pedido ao lead-dados / techlead (nenhum pedido de contrato; nada em `packages/contracts`)**: decidir no `metricas.md`
  (a) arredondamento de `avg_ms`, (b) `MultiEdit` em M-07/M-13, (c) incorporar `lead_runs` ao §5 (ou removê-lo daqui) para o
  `MetricsV1`.
- Campos de projeto que são soma de agregados (`sessions`, `work_ms`, `by_area`, `waves.count/avg_duration_ms`,
  `sessions_list`, `first_ts`/`last_ts`) **não** têm função no core. O briefing pede funções sobre eventos; M-15d, M-13 e M-16
  foram cobertos por serem fórmulas e não só somas. Dizer se o core deve ter também o resto.
- Custo: `snapshot` recalcula tudo (~100 ms para 21 mil eventos). Quem chama em laço (tela ao vivo) deve limitar a frequência.
- A afirmação do `balloon/README.md` de "mesma saída da referência executável em 30 mil entradas" vem da execução anterior
  (comparação feita fora do repositório); **não foi repetida** nesta retomada.
- Erros de lint/typecheck de `src/office-state/**` pertencem a outro sub e continuam; o `pnpm verify` da raiz só fica verde
  quando forem corrigidos.
- Nenhum `pnpm install/add`, nenhum commit, nada em `~/.claude`. Sem subagentes usados.
