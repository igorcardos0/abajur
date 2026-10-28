# Qualidade e agregados de métricas (SQLite)

| Versão | Data | Dono | Código |
|---|---|---|---|
| 1.0 (`METRICS_VERSION = 1`) | 2026-10-28 | dados-warehouse-qualidade (lead-dados) | `packages/db/src/metrics/**`, `packages/db/src/quality/**`, `packages/db/bench/metrics.ts` |

Aqui "warehouse" é a **camada de leitura analítica dentro do SQLite** (ADR-005): agregados por sessão recalculados a partir de `events`
e consultas de métricas por agente, tarefa, onda, sessão e projeto. Não há ClickHouse, dbt nem BI neste produto (app local).
"Qualidade" é: verificadores de integridade, prova de que o agregado reproduz a definição (`docs/dados/metricas.md`) e a medição de custo.

## 1. Como os agregados são mantidos

```
ingestão (dados-pipelines) ── grava events/event_payloads/user_actions ──► sessions.agg_state = 'dirty'
reprocesso do redact (REC-23) ─ regrava target/payload ─────────────────► sessions.agg_state = 'dirty'
markSessionsDirty(db, {...})  ─ explícito (ex.: METRICS_VERSION mudou) ─► sessions.agg_state = 'dirty'

leitura (getSessionMetrics / getProjectMetrics, refresh: 'dirty' por padrão)
  └─ sessões dirty, sem agregado ou com metrics_version ≠ METRICS_VERSION ─► refreshSessionRef (1 transação IMMEDIATE por sessão)
       DELETE + INSERT de session_aggregates, agent_metrics, agent_tool_stats, agent_model_tokens, agent_files, tasks, waves
       agg_state = 'fresh', through_seq = maior seq lido, computed_ms = asOfMs ?? Date.now()
```

- **Quem atualiza:** só `packages/db/src/metrics/refresh.ts`. A ingestão nunca escreve agregado. O app pode chamar
  `refreshDirtyAggregates(db, { limit })` num worker ocioso para não pagar o refresh na leitura.
- **Sempre a sessão inteira.** Não existe acúmulo incremental, então evento fora de ordem, lote repetido ou redact reprocessado
  nunca deixam número errado: basta a sessão estar `dirty` (casos de borda 1 e 2 de `metricas.md` §8, testados).
- **Transação IMMEDIATE:** o lock de escrita é tomado **antes** de ler os eventos. Nenhum evento novo entra (nem a sessão é marcada
  `dirty` de novo) entre a leitura e o `fresh`; escritores esperam no `busy_timeout` (5 s) durante um refresh de sessão.
- **Leitura dos eventos:** `idx_events_session_ts` em ordem `(ts_ms, seq)`, só colunas leves, por `iterate()`, com `user_actions`
  por rowid. O payload é decodificado **apenas** para: `tool_start` de `Agent`/`Task` (`tool_input.description`/`prompt`),
  `tool_end` de `Agent`/`Task` (`tool_response.status`) e `prompt` da thread principal (`/techlead`, para no primeiro que bate).
  Teste: na `produto-medio` (4.295 eventos) são **53 leituras de payload** (52 chamadas `Agent` + 1 prompt).
- **Custo** (medido, seção 6): proporcional aos eventos da sessão; a consulta de projeto custa o número de sessões e agentes,
  não de eventos.
- **Versão:** `METRICS_VERSION = 1` (o "1.0" de `metricas.md`; `modelo.md` D-19). Mudou a definição: aumente a constante; toda
  sessão com versão antiga é recalculada na próxima leitura (teste "an aggregate of an older metrics_version is recomputed on read").
- **Modos de leitura:** `refresh: 'dirty'` (padrão: recalcula antes só o necessário), `'none'` (devolve o que está materializado,
  com `freshness.stale = true` se estiver velho; sem agregado nenhum lança `NOT_COMPUTED`), `'force'` (recalcula sempre).
  Handle somente leitura nunca recalcula (comporta-se como `'none'`).

## 2. Garantias

| Garantia | Como é garantida | Prova |
|---|---|---|
| O agregado reproduz `metricas.md` | uma implementação (`compute.ts`, algoritmo de uma passada do §6) | 3 fixtures campo a campo contra o `expected.json` (números literais), oráculo independente (`oracle.ts`) concordando em **todo** o resultado nas 3 fixtures e em 21 cenários sintéticos |
| Idempotência | refresh = DELETE + INSERT por sessão; ingestão descarta duplicados | caso 1 (lote repetido: `verifyAggregates` igual, métricas idênticas) |
| Ordem não importa | recálculo total ordenado por `(ts_ms, seq)` | caso 2 (evento atrasado = ordem cronológica) |
| Agregado nunca fica velho em silêncio | `dirty` + `metrics_version` + `through_seq` | `checkIntegrity` acusa `fresh` com `through_seq < max(seq)` |
| Projeto nunca varre `events` | consultas só em `projects`, `sessions`, `session_aggregates`, `agent_metrics` (+ `agents` para o tipo), `agent_files`, `agent_model_tokens`, `tasks`, `waves` | teste que grava todo SQL preparado em `getProjectMetrics` e falha se algum ler `events`/`event_payloads`; `EXPLAIN QUERY PLAN` (seção 5) |
| "Indisponível" é `NULL` | grupos de tokens todos-ou-nenhum (`CHECK` da 0001), `null` na API | caso 5 (sem `usage`: `tokens: null`, `messages: 0`, `tokens_coverage: 0`) |
| Erro/log sem conteúdo | `checkIntegrity` só devolve ids internos (seq, session_id, agent id); `computeSession` conta payload ilegível sem registrá-lo | teste "never puts event content in a finding" |

## 3. Verificadores (`packages/db/src/quality`) e plano de ação

`checkIntegrity(db, { sessionId?, includeInfo? }) -> { ok, findings: [{ code, severity, count, sample }] }`. `ok` = nenhum `error`.
Num banco recém-carregado e atualizado o resultado é `{ ok: true, findings: [] }` (teste). Todos os checks têm teste que provoca o defeito.

| Código | Severidade | O que acusa | Ação |
|---|---|---|---|
| `quick_check_failed` | error | `PRAGMA quick_check` ≠ `ok` (página corrompida) | parar a escrita; backup online (`VACUUM INTO`) e restaurar; reingerir do spool o período perdido |
| `foreign_key_violation` | error | `PRAGMA foreign_key_check` (linha órfã) | bug de quem gravou com `foreign_keys` desligado; apagar as órfãs, marcar a sessão `dirty` |
| `dedup_key_mismatch` | error | `dedup_key` diferente da regra do contrato recalculada das colunas (inclui `NULL` onde devia haver chave) | bug da ingestão; corrigir a coluna em lote e rever duplicados da sessão (REC-07) |
| `dedup_key_duplicate` | error | duas linhas com a mesma `dedup_key` (impossível pelo `UNIQUE`; defesa) | índice corrompido: `REINDEX` |
| `event_agent_other_session` | error | evento cujo agente é de outra sessão (a FK não pega) | bug da ingestão; reingerir a sessão |
| `event_payload_missing` | error | evento sem `event_payloads` | reprocessar do spool; métricas que leem payload tratam como ausente |
| `session_event_count_mismatch` | error | `sessions.event_count` ≠ `count(*)` | recalcular o contador; investigar a ingestão |
| `session_time_range_mismatch` | error | `started_ms`/`last_event_ms` ≠ mín./máx. dos eventos | recalcular (a ingestão deve usar mín./máx., nunca o último) |
| `agent_time_range_mismatch` | error | `agents.first_ms/last_ms` ≠ mín./máx. | idem |
| `agent_without_events` | info | agente sem nenhum evento | nada (pode ser legítimo após apagar eventos) |
| `user_action_row_without_event` / `user_action_event_without_row` | error | `user_actions` fora de passo com `kind = 'user_action'` | bug da ingestão; regravar a linha a partir do payload |
| `partial_token_columns` | error | tokens parcialmente preenchidos (o `CHECK` já impede; defesa) | regravar o evento |
| `snapshot_anchor_missing` / `snapshot_anchor_mismatch` | error | snapshot cujo `anchor_seq` não existe na sessão ou cujo `anchor_ts_ms`/`event_id` diverge | apagar os snapshots da sessão (são recriáveis) |
| `fresh_aggregate_behind_events` | error | sessão `fresh` com `through_seq < max(seq)` (evento entrou sem marcar `dirty`) | `markSessionsDirty`; corrigir quem gravou |
| `fresh_session_without_aggregate` | error | `fresh` com eventos e sem agregado | `markSessionsDirty` |
| `aggregate_event_count_mismatch` | error | `session_aggregates.events` ≠ `sessions.event_count` numa sessão `fresh` | `markSessionsDirty` |
| `aggregate_outdated_version` | warn | agregado de outra `metrics_version` | nenhuma: é recalculado na próxima leitura (ou `refreshDirtyAggregates`) |
| `session_dirty` | info | sessões a recalcular | normal; `freshnessReport` dá o tamanho da fila |

`verifyAggregates(db, sessionId) -> { equal, diffs }`: recalcula a sessão **em memória** com a mesma função do refresh
(`computeSession`, sem gravar) e compara campo a campo as 7 tabelas (`computed_ms` excluído). `equal: true` nas 3 fixtures e em todos os
cenários sintéticos (teste); detecta valor adulterado com tabela, chave e coluna (teste). Ação para `equal: false`: `markSessionsDirty`.
Os `diffs` podem conter `target` de ferramentas (vindos de `slowest_tools_json`): mostrar ao usuário, não registrar em log.

`freshnessReport(db, { nowMs? })`: `sessions`, `fresh`, `dirty`, `missing`, `outdated_version`, `pending_events` (eventos das sessões
a recalcular: proxy do custo do próximo refresh), `oldest_computed_ms`, `max_age_ms`. Lê só `sessions` e `session_aggregates`.

Custo dos verificadores: varrem `events` (um passe por índice por check); com `sessionId` usam os índices da sessão.
No banco de 1 milhão de eventos o relatório completo leva segundos (seção 6): uso de diagnóstico, não de toda leitura.

## 4. Mudanças de schema

**Nenhuma.** `schema/aggregates.ts` e a `0001` atendem o algoritmo. Avaliei e **descartei** uma `0002_wave_tokens`
(4 colunas `tok_*` em `waves`, com `CHECK` todos-ou-nenhum; o `up`/`down` funcionava e restaurava o `sqlite_master`): ela quebra
dois testes da modelagem que não são meus (`constraints.test.ts` insere em `waves` sem lista de colunas; `migrate.test.ts` espera
só a versão 1 num arquivo reaberto). Em vez disso, os **tokens da onda** (`metricas.md` §4) são calculados na leitura a partir das
tarefas `lead` gravadas, com a **mesma função** de agrupamento do refresh (`groupWaves` em `compute.ts`): uma definição, dois usos,
custo de dezenas de linhas por sessão. Se o lead preferir materializar, o pedido está no relatório (precisa ajustar os dois testes).

Observações para a modelagem (não exigem mudança):
- Agentes internos ficam em `agent_metrics` com `internal = 1` e todo leitor os exclui; `parent_ref`, `executor_agent_ref` e
  `critical_lead_ref` ficam `NULL` quando o agente referido não tem linha em `agents` (nunca há linha órfã).
- `messages_delivered_ratio` tem `CHECK` em [0, 1], mas a fórmula de M-16 pode passar de 1 (mais `delivered` que `queued`).
  O refresh grava `NULL` na coluna nesse caso e a API recalcula a razão a partir de `user_actions_json` (Dúvida D-9 no relatório).

## 5. Consultas e planos

Consulta de projeto (`PROJECT_SQL` em `queries.ts`), `EXPLAIN QUERY PLAN` medido nas fixtures (teste
`EXPLAIN QUERY PLAN of each project statement` falha se aparecer `events`, `event_payloads` ou `SCAN` sem índice):

| Instrução | Plano |
|---|---|
| `project` | `SEARCH projects USING COVERING INDEX sqlite_autoindex_projects_1 (project_id=?)` |
| `sessions` (+ `session_aggregates`) | `SEARCH s USING INDEX idx_sessions_project_last (project_ref=?)`; `SEARCH a USING INTEGER PRIMARY KEY (rowid=?) LEFT-JOIN` |
| `agents` (`agent_metrics` + `agents`) | `SEARCH s ... idx_sessions_project_last`; `SEARCH m USING INDEX idx_agent_metrics_session (session_ref=?)`; `SEARCH ag USING INTEGER PRIMARY KEY` |
| `tasks` | `SEARCH s USING COVERING INDEX idx_sessions_project_last`; `SEARCH t USING INDEX sqlite_autoindex_tasks_1 (session_ref=?)` |
| `waves` | `SEARCH s ...`; `SEARCH w USING PRIMARY KEY (session_ref=?)` |
| `corrections` (`agent_files`) | `... SEARCH f USING PRIMARY KEY (agent_ref=? AND kind=?)`; `USE TEMP B-TREE FOR DISTINCT` (dezenas de linhas) |
| `models` (`agent_model_tokens`) | `... SEARCH t USING PRIMARY KEY (agent_ref=?)`; `USE TEMP B-TREE FOR GROUP BY` (poucos modelos) |

A verificação "não toca `events`" é dupla: (1) teste que substitui `sqlite.prepare` durante `getProjectMetrics` (modos `dirty` e `none`, com
tudo `fresh`) e falha se alguma instrução tiver `FROM/JOIN events|event_payloads`; o mesmo teste prova que o gravador funciona (com uma
sessão `dirty`, a chamada passa pelo refresh e lê `events`); (2) os planos acima.
Percentis (p50/p95) por posto mais próximo (convenção 8) em JS sobre as linhas de `agent_metrics` do projeto.

## 6. Resultados do bench

`pnpm --filter @escritorio/db bench:metrics` (detalhe e saída no relatório `O1-DA-01.3`). Mede com o banco do `bench:load`
(`bench/out/bench-1m.db`, dados-pipelines); se ele não existir, constrói um equivalente com o carregador de teste
(`bench/out/metrics-fallback-1m.db`: as 3 fixtures clonadas num único projeto + uma sessão gerada de ~21,6 mil eventos) e diz isso na saída.

Máquina: 13th Gen Intel Core i5-13420H (12 threads), 15,7 GiB RAM, Windows 11 (10.0.26300); Node v24.22.0, better-sqlite3 13.0.3,
SQLite 3.53.4. **Medido com a máquina carregada** (outros agentes rodando benches e testes em paralelo, CPU em 100 %): os números são um
teto, não o melhor caso. 30 execuções por linha, ms.

| Medida (ms) | Oficial `bench-1m.db` (1.000.000 eventos, 48 sessões de ~21 mil, 1 projeto) | Fallback (1.003.563 eventos, 424 sessões, 1 projeto) |
|---|---|---|
| `getProjectMetrics`, handle quente, p50 / p95 / máx. | 50,6 / 73,1 / 80,0 | 76,8 / 97,9 / 99,4 |
| `getProjectMetrics`, handle frio (reaberto a cada execução), p50 / p95 / máx. | 76,3 / **106,7** / 115,8 | 92,5 / **125,9** / 150,0 |
| `getProjectMetrics` `refresh: 'none'`, quente, p50 / p95 | 48,9 / 66,8 | 73,2 / 113,9 |
| `getSessionMetrics` (20.934 eventos), quente / frio, p95 | 21,5 / 19,3 | 30,8 / 25,5 |
| **Refresh** de uma sessão suja de 20.934 eventos, p50 / p95 / máx. | 189,3 / 240,3 / 270,8 | 228,1 / 319,5 / 2.159 (pico de disputa de CPU) |
| `getProjectMetrics` com essa sessão suja (refresh + leitura), p50 / p95 | 265,5 / 321,6 | 343,6 / 403,8 |
| **Refresh frio de todas as sessões** (total) | 17,0 s (48 sessões, 58,8 mil eventos/s, 354 ms/sessão) | 108,3 s (424 sessões, 9,3 mil eventos/s; 62,2 s na primeira medição) |
| Tamanho dos agregados (7 tabelas + índices) | 8,3 MiB (1,1 % de `events` + payload) | 10,9 MiB (1,4 %) |

**RNF-07 (métricas): atendido.** `getProjectMetrics` p95 ≤ 107 ms no banco oficial e ≤ 126 ms no fallback, contra 300 ms. O custo do
refresh é **à parte** e honesto: uma sessão ativa suja de ~21 mil eventos custa ~0,2 a 0,3 s para recalcular (lock de escrita nesse tempo),
e a tela de projeto que encontra essa sessão suja paga refresh + leitura (p95 322 ms no oficial, 404 ms no fallback carregado: **acima de 300 ms**).
Recomendação ao app: rodar `refreshDirtyAggregates` num worker ocioso (ex.: a cada 2 s com sessão ativa, `limit: 1`) e ler a tela de projeto
com `refresh: 'none'` enquanto houver sessão sendo gravada, mostrando `stale_sessions`. O refresh frio de 1 milhão de eventos (abrir um banco
antigo com `METRICS_VERSION` nova) leva de 17 s a ~2 min conforme o número de sessões e a carga da máquina: deve rodar em segundo plano, por lotes.
"Frio" aqui é o cache de páginas do SQLite vazio (handle novo); o cache de arquivos do Windows continua quente. Com o arquivo fora do cache do SO
a primeira leitura da consulta de projeto foi medida avulsa em ~0,6 s (soma das 7 instruções; perfil no relatório).

## 7. Relação com `packages/core`

Há duas implementações da mesma definição (`metricas.md`): as funções puras de `packages/core` (lead-backend, `NormalizedEvent[]` em memória,
para replay e sessão ao vivo) e esta (banco, histórico e projeto). Não há import entre elas (proibido pelo briefing); elas coincidem **por teste**:
- as duas comparam com os mesmos `expected.json` (números literais);
- as extensões (tarefas, ondas, esperas, pausas, lacunas, `tokens_subtree`, categorias, ações) ficam fixadas em
  `packages/db/src/metrics/testing/reference-literals.ts`, conferidas contra o banco **e** contra o oráculo deste pacote. Pedido ao lead:
  copiar esses números para `metricas.md` §7 para o `packages/core` testar contra eles;
- as leituras conservadoras onde `metricas.md` é omisso estão listadas no relatório ("Dúvidas"); o `packages/core` precisa adotar as mesmas
  (ou o lead decide outra e as duas mudam juntas, com `METRICS_VERSION` 2).

## 8. Limites conhecidos

- `agent_type` de um agente é o de `agents.agent_type` (primeiro evento **na ordem de chegada** que o traz, inclusive eventos `app`); a definição
  fala do primeiro na ordem `(ts, chegada)` e de eventos do agente. `events` não guarda `agent_type` por evento. Diferem só se eventos do mesmo
  agente trouxerem tipos diferentes.
- Caminhos (`files_written`, correções) saem na forma de comparação da convenção 9 (minúsculas, `/`), não na grafia original.
- `slowest_tools_json` guarda só o top 10: `top > 10` não devolve mais itens de M-15i.
- Executor, pai ou líder crítico que nunca emitiu evento (sem linha em `agents`) sai `null`.
- Payload ilegível (corrompido) é tratado como ausente (descrição, status assíncrono, `/techlead`) e contado em `payload_errors` do refresh.
- Um refresh segura o lock de escrita pelo tempo de uma sessão (seção 6); a ingestão espera no `busy_timeout`.
