# Tarefa O2-BE-03e.3: P-8, duração parcial do agente aberto nas métricas
Para: backend-dados-cache | De: lead-backend | Onda: 2 | Tipo: IMPLEMENTACAO
Leia antes: `docs/techlead/tarefas/O2-BE-03e._comum.md`, `docs/dados/metricas.md` (a definição única) e `docs/dados/qualidade.md` §9 (D-1 a D-19).

## Contexto
Hoje o agente aberto (com início e sem fim) tem `duration_ms: null`, `open: true` e `elapsed_ms = as_of − start` (convenção 10 e M-01 de `metricas.md`; implementações em `packages/core/src/metrics/session.ts` e `packages/db/src/metrics/{oracle,compute}.ts`). O frontend viu `null` e mostrou "indisponível". **Decisão do techlead (P-8):** a duração de um agente ainda aberto vem **parcial** (até agora, `as_of − start`), **marcada como em andamento** (`open: true`), e não `null`. O tipo não muda de forma: `duration_ms` continua `number | null`, `open` continua o marcador. O frontend mostra "em andamento" quando `open` for `true`.

## Objetivo
`AgentMetrics.duration_ms` de agente aberto = `as_of − start` (inteiro ≥ 0), com `open: true`; agente fechado inalterado. As duas implementações (core e db) dão o mesmo número, com `METRICS_VERSION = 2` nas duas.

## Entregáveis
1. **Regra** (M-01 e convenção 10): aberto → `duration_ms = elapsed_ms = as_of − start`; fechado → `duration_ms = end − start`, `elapsed_ms = null` (`elapsed_ms` fica como está, para não quebrar consumidor). `as_of` continua: o informado, ou o `ts` do último evento. Vale também para a thread principal de sessão ativa (edge case 3 de `metricas.md` §8: "durações do agente principal `null`" passa a parcial).
2. **O que NÃO muda** (decisão do lead; registre e justifique no doc): tudo que depende de duração **fechada** continua só com agentes fechados: `slowest_agents` (M-15a, já diz "fechados"), `by_agent_type` (M-15d: `runs`, `total_ms`, `avg_ms`, `p50`, `p95` só de execuções fechadas), a duração somada de `by_area`, `work_ms`, durações de tarefa/onda (`task.duration_ms`, `wave.duration_ms`, M-03/M-04 seguem `null` quando abertas). Confira **cada** uso de `duration_ms` de agente em `session.ts`, `rollup.ts`, `compute.ts`, `oracle.ts` e `queries.ts` e use `open`/`end !== null` para manter esses filtros: hoje alguns filtram por `duration_ms !== null` e passariam a incluir os abertos por acidente. `executor_duration_ms` da tarefa (M-03, "M-01 do executor"): siga M-01, isto é, parcial enquanto o executor está aberto; o `status` da tarefa (`open`/`async`) já a marca. Se isso quebrar algum ranking ou soma, **mantenha `null`** para o executor aberto e documente.
3. **Versão**: `METRICS_VERSION = 2` em `packages/db/src/metrics/definitions.ts` (agregados com versão antiga são recalculados na abertura, já implementado em `queries.ts`/`refresh.ts`) e **crie/exporte** `METRICS_VERSION = 2` em `packages/core/src/metrics` (hoje o core não tem a constante; exporte no `index.ts`). Um teste de paridade que compare as duas constantes ajuda: coloque-o no pacote que já depende do outro (confira o grafo). Teste: linha de `session_aggregates` com `metrics_version = 1` é tratada como stale e recalculada.
4. **Documento** `docs/dados/metricas.md`: versão 1.1 (data 2026-10-28), convenção 10, M-01 ("Ausente: agente aberto → `duration_ms` parcial, `open: true`"), §5 (comentário de `duration_ms`), §8 casos 3 e 4, §9 (`metrics_version` 2 e o motivo), §10 e qualquer item de `qualidade.md` §9 que fale disso (só essa linha). Atualize `docs/dados/modelo.md` se citar a duração nula do agente aberto.
5. **Contrato/IPC**: `packages/contracts/src/metrics-v1.ts` (comentários e qualquer refinamento que force `durationMs == null` com `open`) e `apps/desktop/src/main/ipc/mappers.ts` (+ `mappers.test-fixtures.ts`, `mappers.test.ts`): ajuste só o que for necessário (comentário de `durationMs` parcial quando `open`; sem mudar o formato). `docs/contratos/ipc.md`, seção "Métricas v1": **uma frase** dizendo que `durationMs` de agente aberto é parcial (outro sub edita outras seções do arquivo: edição pontual, nada de reescrever o arquivo).
6. **Testes**: fixtures e literais que fixavam `null` para agente aberto passam a fixar o número (`packages/core/src/metrics/*.test.ts`, `packages/db/src/metrics/*.test.ts`, `testing/*literals.ts` só dos casos de agente aberto). Casos novos nas duas implementações, com os **mesmos números**: (a) agente aberto com `as_of` padrão; (b) com `as_of` explícito; (c) agente que fecha depois; (d) sessão ativa (main aberto); (e) `slowest_agents` e `by_agent_type` não incluem o aberto; (f) paridade core × db sobre as fixtures. Se algum `tests/fixtures/events/*.expected.json` (verdade de chão do gerador, fora do seu escopo) fixar `duration_ms: null` para agente aberto, **não o edite**: relate qual arquivo/campo e como os testes lidam com ele.

## Critérios de aceite
- [ ] Core e db devolvem o mesmo `duration_ms` parcial para agente aberto, `open: true`; `METRICS_VERSION === 2` nas duas.
- [ ] Rankings, `by_agent_type`, `by_area`, durações de tarefa/onda inalterados nas fixtures completas.
- [ ] `lint`, `typecheck`, `test` (`--maxWorkers=4`) de `@escritorio/core`, `@escritorio/db`, `@escritorio/contracts` e dos testes de `mappers` do `@escritorio/desktop` passam.

## Escopo de arquivos
- Pode criar/alterar: `packages/core/src/metrics/**`, `packages/db/src/metrics/**`, `packages/contracts/src/metrics-v1.ts` e seus testes/fixtures (`metrics-v1*.ts`), `apps/desktop/src/main/ipc/{mappers.ts,mappers.test.ts,mappers.test-fixtures.ts}`, `docs/dados/metricas.md`, `docs/dados/qualidade.md` e `docs/dados/modelo.md` (só as linhas afetadas), `docs/contratos/ipc.md` (uma frase em "Métricas v1").
- Não pode alterar: `tests/fixtures/**`, `apps/web/**`, `packages/db/src/migrations/**` e o schema (a versão é uma constante; a coluna `metrics_version` já existe), `packages/contracts/src/{ipc.ts,normalize*,events*}`, `apps/desktop/src/{session-host,main/hooks-config,main/ingest}/**`, `docs/contratos/eventos.md`.

## Restrições
- "Indisponível é `null`, nunca zero nem estimativa": o parcial é um fato medido (até `as_of`) e o `open` o marca; nunca estime o fim.
- Inteiros em ms, `as_of − start ≥ 0` (clamp se `as_of` < `start`, como o `span` já faz).
- As duas implementações seguem o mesmo algoritmo de `metricas.md` §6; nenhuma pode divergir.

## Fora de escopo
- Tela de métricas; recalcular agregados em lote (a versão cuida disso na abertura); mudança em `elapsed_ms`.
