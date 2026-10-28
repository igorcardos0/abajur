# Qualidade e agregados de métricas (SQLite)

| Versão | Data | Dono | Código |
|---|---|---|---|
| 1.1 (`METRICS_VERSION = 2`; 1.0 era `1`) | 2026-10-28 | dados-warehouse-qualidade (lead-dados); P-8 por backend-dados-cache | `packages/db/src/metrics/**`, `packages/db/src/quality/**`, `packages/db/bench/metrics.ts` |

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
  Teste: na `produto-medio` (4.295 eventos) são **53 leituras de payload** (52 eventos `tool_start`/`tool_end` de `Agent`,
  isto é, 26 delegações, + 1 prompt).
- **Custo** (medido, seção 6): proporcional aos eventos da sessão; a consulta de projeto custa o número de sessões e agentes,
  não de eventos.
- **Versão:** `METRICS_VERSION = 2` (o "1.1" de `metricas.md`, duração parcial do agente aberto, P-8; o "1.0" era `1`; `modelo.md` D-19). Mudou a definição: aumente a constante; toda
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
  O refresh grava `NULL` na coluna nesse caso e a API recalcula a razão a partir de `user_actions_json` (seção 9, D-9).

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
- as leituras conservadoras onde `metricas.md` é omisso estão listadas na seção 9 (D-1..D-19); o `packages/core` precisa adotar as mesmas
  (ou o lead decide outra e as duas mudam juntas, com `METRICS_VERSION` 2).

## 8. Limites conhecidos

- `agent_type` de um agente é o de `agents.agent_type` (primeiro evento **na ordem de chegada** que o traz, inclusive eventos `app`); a definição
  fala do primeiro na ordem `(ts, chegada)` e de eventos do agente. `events` não guarda `agent_type` por evento. Diferem só se eventos do mesmo
  agente trouxerem tipos diferentes (D-1).
- Caminhos (`files_written`, correções) saem na forma de comparação da convenção 9 (minúsculas, `/`), não na grafia original (D-17).
- `slowest_tools_json` guarda só o top 10: `top > 10` não devolve mais itens de M-15i.
- Executor, pai ou líder crítico que nunca emitiu evento (sem linha em `agents`) sai `null` (D-4).
- Payload ilegível (corrompido) é tratado como ausente (descrição, status assíncrono, `/techlead`) e contado em `payload_errors` do refresh (D-19).
- `project_dir` igual à raiz `/` (chave de projeto `'/'`) não gera correção nenhuma: `isCorrectionPath` monta o prefixo `//`
  (`compute.ts`, linha 213). Bug conhecido, registrado no relatório `O1-DA-01.3` como pendência; não corrigido nesta retomada.
- Um refresh segura o lock de escrita pelo tempo de uma sessão (seção 6); a ingestão espera no `busy_timeout`.

## 9. Dúvidas sobre `metricas.md` e leituras conservadoras adotadas

Onde `metricas.md` (versão 1.0) é omisso ou ambíguo, o código implementa a leitura mais conservadora e a registra aqui. Cada item traz
o trecho do contrato, a ambiguidade, a leitura implementada (arquivo e função), o efeito observável e a decisão pedida ao lead-dados.
**Regra para qualquer mudança:** mudar uma leitura é mudar a definição (`metricas.md` §9): `METRICS_VERSION` passa a 2, as sessões
são recalculadas na próxima leitura, e o `packages/core` muda **junto** (as duas implementações coincidem por teste, não por import).
O oráculo de teste (`src/metrics/oracle.ts`) adota as mesmas leituras: ele confirma a implementação, não a escolha.
Os números D-6 e D-9 são os já citados no código (`compute.ts`, `groupWaves`) e na seção 4.

| D | Tema | Leitura adotada (resumo) |
|---|---|---|
| D-1 | `agent_type` por agente x por evento | o tipo do agente é `agents.agent_type` (primeiro não nulo na ordem de chegada) |
| D-2 | agente interno sem `agent_start` | decidido pela sessão inteira, com ou sem `agent_end`; fora de toda métrica de agente |
| D-3 | agente sem `agent_type` | `role: visitor`, `area: null`, `name` = `agent_id` |
| D-4 | executor, pai ou líder crítico nunca visto | `null` na API; `critical_path` mantém a chave |
| D-5 | campos da tarefa | `description` ausente = `null`; `task_id` do prompt só com `/`; o primeiro fim vale |
| D-6 | tarefa aberta e ondas | `end = null` alcança +infinito: toda tarefa `lead` posterior entra na onda |
| D-7 | `leads` e `critical_lead` da onda | `leads` = `subagent_type` pedido; `critical_lead` = `agent_key` do executor |
| D-8 | `tool_start`/`tool_end` sem `tool` | chave `"desconhecida"` (categoria `outras`) |
| D-9 | `messages_delivered_ratio` | pode passar de 1; coluna `NULL` nesse caso e a API recalcula das contagens |
| D-10 | mensagens e `usage` sem `message_id` | cada `usage` sem id é 1 mensagem; deduplicação por `message_id` dentro do agente |
| D-11 | pausa e lacunas | "início de pausa" = pausa aplicada entre os eventos `i` e `i+1`; 2ª pausa com uma aberta é ignorada |
| D-12 | M-14: o que é "falhou antes" | só `tool_error` de `Bash`/`PowerShell`, `target` idêntico |
| D-13 | M-15a: visitante assíncrono | excluído de `slowest_agents` sempre, mesmo depois de terminar |
| D-14 | sessão retomada | `active` = nunca houve `session_end`; fim do main = último `session_end` |
| D-15 | arredondamento e tipos sem execução fechada | `avg_ms` arredondado; tipo sem execução fechada aparece com `runs: 0` |
| D-16 | `tokens_coverage` do projeto | razão global do projeto + razão por sessão em `sessions_list` |
| D-17 | grafia de `files_written` | forma de comparação da convenção 9 (minúsculas, `/`) |
| D-18 | chamada sem `tool_use_id` | conta para sempre em `unfinished_tool_calls` e, se `question`, em `open_waits` |
| D-19 | payload ilegível ou ausente | tratado como ausente; contado em `payload_errors`, nunca registrado |

### D-1. `agent_type` por evento x por agente
- **Trecho:** §2.1, `agent_type` = "`agent_type` do primeiro evento do agente que o traga"; `role` da thread principal = techlead se
  "algum evento dela traz `agent_type = "techlead"`".
- **Ambiguidade:** `events` não guarda `agent_type` por evento (comum §4.2, `modelo.md`); a definição fala do primeiro na ordem `(ts, chegada)`
  e de **algum** evento da thread principal.
- **Leitura implementada:** `compute.ts`, `computeSession` (`accOf`, linha 340: `agentType: row?.agent_type`; linha 592: techlead se
  `agents.agent_type === 'techlead'`). A ingestão grava em `agents.agent_type` o primeiro não nulo na **ordem de chegada**
  (`ingest/state.ts`, `COALESCE(agent_type, ?)`), inclusive de eventos `app` (seção 8).
- **Efeito:** só difere se eventos do mesmo agente trouxerem tipos diferentes, ou se um evento atrasado (menor `ts`, chegada posterior) trouxer
  outro tipo. A thread principal só vira techlead pelo `agent_type` se o **primeiro** tipo dela for `techlead` (o `/techlead` no prompt continua valendo).
- **Decisão pedida:** manter (caso raro, sem custo) ou exigir a leitura literal, o que pede `agent_type` por evento em `events` (mudança
  estrutural em `events`: tabela nova + cópia em lotes) ou ler o payload de todos os eventos da thread principal.

### D-2. Agente interno sem `agent_start`
- **Trecho:** §2.1 `internal` = "`agent_type === ""` **e** nenhum `agent_start`"; §6 passo 3 marca interno só "se `e.kind = agent_end`";
  §5 `internal_agents: { agent_id: string; end: string }[]`.
- **Ambiguidade:** §2.1 não exige `agent_end`; §6 só marca no `agent_end`, olhando o que veio **até ali**; §5 não admite `end` ausente.
  Não diz se o interno conta nas métricas de sessão que não são "de agente" (M-12, `unfinished_tool_calls`, M-14, M-15i).
- **Leitura implementada:** `compute.ts`, `computeSession`, linha 610: `internal = !isMain && agentType === '' && !hasAgentStart`, decidido
  **depois da passada inteira** (um `agent_start` posterior na ordem também desfaz). `internal_agents[].end` = último `agent_end` ou `null`
  (linhas 872-875; `types.ts`, linha 177). O interno fica fora de: agentes, totais, `tokens_subtree` (linha 662), correções, M-14 como
  executor e `slowest_tools` (linha 879). Fica **dentro** de: `events`/`events_by_*` (M-12), `unfinished_tool_calls` (sessão) e, como
  "falhou antes" de M-14, os `tool_error` dele contam ("de qualquer agente").
- **Efeito:** `internal_agents[].end` pode ser `null` (fora do tipo do §5); um `/compact` interrompido conta em `unfinished_tool_calls`.
- **Decisão pedida:** confirmar as três escolhas (decisão pela sessão inteira; `end` nulo; fora de M-15i e dentro de M-12 e de
  `unfinished_tool_calls`) e acertar o §5 para `end: string | null`.

### D-3. Agente sem `agent_type` conhecido
- **Trecho:** §2.1 `role` por `resolveAgent(agent_type)`; §5 `name` = "`agent_type`; `techlead` ou `main` na thread principal".
- **Ambiguidade:** agente (não principal) cujo tipo nenhum evento informou: `name` não tem valor definido.
- **Leitura implementada:** `compute.ts`, `resolveRole(null)` → `visitor`, `area: null`; `queries.ts`, `buildSession`, linha 226:
  `name = agent_type ?? agent_id` (o mesmo rótulo nos rankings de projeto, linha 811).
- **Efeito:** o agente aparece como visitante, com o `agent_id` como nome; conta em `visitors` e fica fora de ondas e correções.
- **Decisão pedida:** manter, ou definir outro rótulo (ex.: `"desconhecido"`) no §5.

### D-4. Executor, pai ou líder crítico nunca visto
- **Trecho:** §2.1 `parent` = emissor do `tool_end` de `Agent`, senão `parent_agent_id`; §2.2 `executor` = `spawned_agent_id` do `tool_end`;
  M-04 `critical_lead`; M-15c `critical_path`.
- **Ambiguidade:** o id existe no evento, mas o agente nunca emitiu evento na sessão (sem linha em `agents`; as colunas `*_ref` são inteiras).
- **Leitura implementada:** `compute.ts`, linhas 619, 690, 720, 787 e 800: `refOfKey` devolve `null` e a referência é gravada `NULL`;
  na API `executor`, `executor_type`, `parent` e `critical_lead` saem `null` (`queries.ts`, `keyOfRef`). O `critical_path_json`
  (linhas 759-776) **mantém** a chave do líder crítico, mesmo sem agente.
- **Efeito:** a tarefa perde o id de executor que o `tool_end` informou; uma onda pode ter `critical_lead: null` e `critical_path: ["<id>"]`.
  Os números do executor ausente (tokens, chamadas) seriam `null`/`0` de qualquer forma.
- **Decisão pedida:** manter `null` (o banco não guarda id solto) ou exigir o id literal, o que pede colunas `TEXT` (`executor_agent_id`,
  `parent_agent_id`, `critical_lead_id`) numa `0002` e o mesmo no `packages/core`. Pedido também: tornar `critical_lead` e `critical_path` coerentes.

### D-5. Campos da tarefa: `description`, `task_id`, fim repetido
- **Trecho:** §2.2 `description` = `payload.tool_input.description` truncada em 200 caracteres; `task_id` da `description`
  (`^(O\d+-[A-Z]{2}-\d+(?:\.\d+)?)\b`) ou do `prompt` (`tarefas/(O\d+-[A-Z]{2}-\d+(?:\.\d+)?)-`); `end` = `ts` do `tool_end`/`tool_error`;
  §5 `description: string`.
- **Ambiguidades:** (a) chamada sem `description`; (b) "caractere" (unidade UTF-16 ou ponto de código); (c) no Windows o caminho do briefing
  pode vir com `\` (`tarefas\O1-...`), que a expressão do contrato não aceita; (d) a mesma `tool_use_id` com `tool_end` **e** `tool_error`
  (a `dedupKey` distingue por `hook_event_name`) ou com dois `tool_start`.
- **Leitura implementada:** `compute.ts`, `computeSession`, linhas 680-716, com as expressões de `definitions.ts` (linhas 37-41, lidas
  literalmente): (a) `description: null`; (b) pontos de código (`truncate`, nunca parte um par substituto); (c) só `/`; (d) o primeiro
  `tool_start` cria a tarefa (linha 483) e o **primeiro** fim na ordem `(ts, seq)` vale (linha 532).
- **Efeito:** `description` pode ser `null` (fora do tipo do §5); briefing citado com `\` e descrição sem ID dão `task_id: null`,
  `wave_number: null` e onda com id `W<n>` (o nível continua pelo tipo do agente).
- **Decisão pedida:** acertar o §5 para `description: string | null`; decidir se o `prompt` aceita `[\\/]` (mudança de definição: versão 2).

### D-6. Tarefa aberta e ondas (`end = null` = +infinito)
- **Trecho:** §2.3 "intervalos `[start, end]` se sobrepõem (`start_b ≤ end_a`) ... Tarefa `lead` aberta (sem `end`) torna a onda aberta
  (`end = null`)"; M-04 `end = max(end)`, `work_ms = Σ duration_ms`, `critical_lead` = tarefa de maior `end`.
- **Ambiguidade:** não diz até onde uma tarefa aberta alcança para a sobreposição, nem o que valem `work_ms` e `critical_lead` de onda aberta.
- **Leitura implementada:** `compute.ts`, `groupWaves` (linhas 246-269, usada pelo refresh e pelo leitor dos tokens da onda): `end = null`
  alcança `+Infinity`, então **toda** tarefa `lead` posterior da thread principal entra na mesma onda. Onda aberta (linhas 742-757):
  `end`, `duration_ms`, `work_ms`, `parallelism` e `critical_lead` = `null`, `critical_path = []`; os `tokens` da onda continuam somados.
- **Efeito:** um lead que nunca termina (sessão interrompida, `agent_end` perdido) junta numa só onda todas as ondas seguintes da sessão.
  É a leitura conservadora: não inventa fim (convenção 5) nem separa ondas sem prova de que não se sobrepõem.
- **Decisão pedida:** manter, ou adotar outra regra (ex.: a tarefa aberta alcança `as_of`, ou só o próprio `start`). Qualquer outra é versão 2.

### D-7. `leads` e `critical_lead` da onda
- **Trecho:** M-04 `leads` = "lista de `agent_type` das tarefas, na ordem do `start`"; `critical_lead` = "lead da tarefa com o maior `end`";
  M-15c `critical_path` "de `agent_key`/`agent_type`".
- **Ambiguidade:** tarefa não tem `agent_type`: pode ser o `subagent_type` pedido (`target` da chamada) ou o tipo do executor; e "lead"
  pode ser o tipo ou a execução.
- **Leitura implementada:** `compute.ts`, linha 786: `leads` = `subagent_type` pedido (`''` se ausente); linhas 750-757: `critical_lead` =
  `agent_key` do executor da tarefa crítica (empate: menor `start`); `critical_path` em `agent_key`.
- **Efeito:** `leads` existe mesmo sem executor visto; `critical_lead` identifica a execução (duas execuções do mesmo tipo não se confundem).
  Coincide com o `expected.json` nas 3 fixtures.
- **Decisão pedida:** confirmar e escrever no §5 (`leads`: `subagent_type` pedido; `critical_lead`: `agent_key`).

### D-8. `tool_start`/`tool_end` sem `tool`
- **Trecho:** M-07 `by_tool` "por `tool`"; M-15i (`tool`, `target`, ...). Não define a chave quando o evento não traz `tool`.
- **Leitura implementada:** `definitions.ts`, `UNKNOWN_TOOL = 'desconhecida'` (linha 29, no precedente do `"desconhecido"` de `by_model`);
  `compute.ts`, `toolAcc` (linha 375) e `slowTools` (linha 510); categoria `outras` (`categoryOf`). A chamada conta em `tool_calls`.
- **Efeito:** `by_tool["desconhecida"]` pode aparecer; nada se perde da contagem.
- **Decisão pedida:** manter e registrar o nome no M-07 (o `packages/core` precisa usar a mesma grafia).

### D-9. `messages_delivered_ratio` recalculado
- **Trecho:** M-16 `messages_delivered_ratio` = `message/delivered ÷ message/queued` (`null` se não houve mensagem); convenção 6 (razão em [0, 1],
  divisão por zero `null`). A `0001` tem `CHECK` em [0, 1] em `session_aggregates.messages_delivered_ratio` (`modelo.md`).
- **Ambiguidade:** a fórmula passa de 1 quando há mais `delivered` que `queued` (ex.: `queued` não registrado), o que a convenção 6 e o
  `CHECK` não admitem; também não diz o valor quando há mensagem mas `queued = 0`.
- **Leitura implementada:** `compute.ts`, linha 913: a coluna recebe a razão só se `≤ 1`, senão `NULL`; `queries.ts`, linhas 443 e 859:
  a API **recalcula** com `deliveredRatio` (`definitions.ts`, linha 230) a partir de `user_actions_json` (sessão) e das contagens somadas
  (projeto: Σ `delivered` / Σ `queued`, não a média das sessões). `queued = 0` → `null`. Teste "messages_delivered_ratio above 1 is kept
  in the API and not stored in the CHECKed column".
- **Efeito:** a API devolve o valor da fórmula (pode ser > 1); a coluna nunca é lida pela API e fica `NULL` nesse caso.
- **Decisão pedida:** (a) manter a fórmula e aceitar > 1 (então remover a coluna ou o `CHECK` numa `0002`, já que ela não serve para filtro), ou
  (b) limitar a 1 (`min(1, ...)`), ou (c) contar só `delivered` com `queued` correspondente. (b) e (c) são versão 2.

### D-10. Mensagens e `usage` sem `message_id`
- **Trecho:** M-05 "um por `message_id` ... `usage` sem `message_id` conta cada um"; M-06 `messages` = "nº de `message_id` distintos".
- **Ambiguidade:** M-05 conta os tokens de cada `usage` sem id; M-06 só conta ids distintos (um `usage` sem id daria 0 mensagens). O escopo
  da deduplicação defensiva por `message_id` (agente ou sessão) não é dito.
- **Leitura implementada:** `compute.ts`, linhas 564-574: `usage` sem tokens é ignorado; sem `message_id` conta como **uma mensagem** e soma
  os tokens; com `message_id`, deduplica **dentro do agente** (`acc.messageIds`).
- **Efeito:** `messages` = ids distintos + `usage` sem id, e tokens médios por mensagem (M-06) ficam definidos. O mesmo `message_id` em dois
  agentes contaria duas vezes (não acontece nas fixtures; no transcript o id é de um agente).
- **Decisão pedida:** confirmar e reescrever M-06 ("mensagens = `usage` contados em M-05").

### D-11. Pausa e lacunas
- **Trecho:** M-10b pausa = `pause applied` → `resume applied` seguinte do mesmo alvo, "sem `resume`: aberta"; M-11 a lacuna é ignorada
  "se o evento `i` for `question`, `permission_request` ou o início de uma pausa do agente".
- **Ambiguidades:** o início da pausa é um evento `app`, que M-11 exclui da lista do agente, então nunca é o evento `i`; segunda
  `pause applied` com pausa aberta; onde aparece a pausa aberta.
- **Leitura implementada:** `compute.ts`, linhas 402-415 e 431-443: a lacuna entre `i` e `i+1` é ignorada se uma pausa aplicada **começou
  entre eles** (`pauseSinceLast`); a segunda `pause` com pausa aberta é ignorada (vale a primeira); a pausa aberta não entra em `paused_ms`
  e não tem campo próprio. Alvo sem evento observado até a pausa não marca lacuna.
- **Efeito:** `paused_ms` só soma pausas fechadas; uma pausa em curso só aparece em `user_actions`.
- **Decisão pedida:** confirmar; decidir se cabe `open_pauses` (contagem), como `open_waits`.

### D-12. M-14: o que é "falhou antes"
- **Trecho:** M-14 "roda com sucesso (`tool_end`) um `Bash`/`PowerShell` cujo `target` já falhou antes na sessão (`tool_error` com o mesmo
  `target`, de qualquer agente)".
- **Ambiguidade:** não restringe a ferramenta do `tool_error` nem diz se o `target` é comparado normalizado.
- **Leitura implementada:** `compute.ts`, linha 543: só `tool_error` de `Bash`/`PowerShell` entra em `failed`; `target` **idêntico**
  (já mascarado), na ordem `(ts, seq)`; par `(agente QA, comando)` distinto (`reverified` é um conjunto).
- **Efeito:** um `Read` que falhou com um `target` igual ao texto de um comando não conta (caso teórico); comandos que diferem por espaço ou
  caixa não casam.
- **Decisão pedida:** confirmar.

### D-13. M-15a: visitante assíncrono em `slowest_agents`
- **Trecho:** M-15a "agentes **fechados** (exceto a thread principal e visitantes em segundo plano com `status` assíncrono)"; §8.8 "fora de
  `slowest_agents` enquanto não terminar".
- **Ambiguidade:** M-15a exclui o visitante assíncrono sempre; §8.8 sugere excluir só enquanto aberto (e aberto já está fora por não ser fechado).
- **Leitura implementada:** `queries.ts`, `buildSession`, linhas 346-361: exclui sempre o executor visitante de tarefa `async`, mesmo depois
  de terminar; agente do time executor de tarefa `async` **não** é excluído.
- **Efeito:** um `Explore` em segundo plano que levou horas não domina o ranking de lentidão.
- **Decisão pedida:** confirmar (é a leitura de M-15a) e alinhar o texto do §8.8.

### D-14. Sessão retomada (vários `session_start`/`session_end`)
- **Trecho:** §2.1 `start` do main = **primeiro** `session_start`, `end` = **último** `session_end`; M-02 "Sessão ainda ativa: ... `active: true`";
  §8.3 "sem `session_end` → `active: true`".
- **Ambiguidade:** sessão retomada depois de um `session_end`, com eventos novos e sem novo `session_end`.
- **Leitura implementada:** `compute.ts`, linhas 447-455 e 905: `active = 0` se a thread principal teve **algum** `session_end`; o `end` do main é o
  último `session_end`, mesmo com eventos depois dele.
- **Efeito:** sessão retomada e ainda em andamento aparece `active: false`, com o main fechado antes dos últimos eventos (o `to` da sessão,
  M-02, continua sendo o último evento).
- **Decisão pedida:** manter (literal) ou definir `active` = "o último evento de ciclo de vida do main não é `session_end`", com o main aberto
  nesse caso (versão 2).

### D-15. Arredondamentos e tipos sem execução fechada
- **Trecho:** convenção 3 (durações inteiras em ms); M-15d `avg_ms`, `share`; §5 `waves.avg_duration_ms`; `by_area` "duration somada".
- **Ambiguidade:** média de inteiros não é inteira; tipo do time sem execução fechada; agente aberto na soma por área.
- **Leitura implementada:** `queries.ts`, linhas 743 e 848: `Math.round` em `avg_ms` e `waves.avg_duration_ms`; linhas 724-748: todo tipo do
  time visto aparece em `by_agent_type`, com `runs: 0`, `avg_ms`/`p50_ms`/`p95_ms` `null` e `share` 0 (ou `null` se nenhum tipo tiver execução
  fechada); a thread principal fica fora. Linha 766: `by_area.duration_ms` soma só os agentes fechados (aberto conta 0) e inclui a área
  `techlead` da thread principal. **Desde a 1.1 (P-8):** o agente aberto tem `duration_ms` parcial na API (`queries.ts`, `buildSession`), mas continua
  fora de `by_agent_type`, de `by_area` e de `slowest_agents`: a coluna `agent_metrics.duration_ms` guarda só a duração fechada e os filtros usam `open`.
- **Decisão pedida:** confirmar e escrever no M-15d e no §5.

### D-16. `tokens_coverage` do projeto
- **Trecho:** §4 escopo `project`: "tokens (`tokens_coverage` por sessão)"; §5 `ProjectMetrics.totals` "como acima, somados".
- **Ambiguidade:** cobertura do projeto como lista por sessão ou como um número do projeto.
- **Leitura implementada:** `queries.ts`, linha 843: `totals.tokens_coverage` = Σ agentes com tokens / Σ agentes (exceto internos) do projeto;
  linha 708: cada item de `sessions_list` traz a cobertura da sessão.
- **Decisão pedida:** confirmar os dois.

### D-17. Grafia de `files_written` e dos arquivos de correção
- **Trecho:** convenção 9 (forma de comparação; "o valor guardado em `target` não é alterado"); M-07 `files_written` = `target` distintos
  pela convenção 9; §5 `files_written: string[]`.
- **Ambiguidade:** devolver a grafia original (qual, entre as que normalizam igual?) ou a forma de comparação.
- **Leitura implementada:** `compute.ts`, linha 552: `normalizePath` antes de guardar; `agent_files.path` guarda essa forma (`modelo.md`: a PK
  depende dela); `queries.ts`, linha 252. O teste de fixture normaliza o `expected.json` para comparar (`fixtures.test.ts`, linha 102).
- **Efeito:** a tela mostra os caminhos em minúsculas e com `/`. O `target` dos eventos (linha do tempo, `slowest_tools`) continua original.
- **Decisão pedida:** manter, ou guardar a grafia do primeiro evento (nova coluna em `agent_files` numa `0002`; versão 2).

### D-18. Chamada sem `tool_use_id`
- **Trecho:** M-08 `unfinished_tool_calls` = `tool_start`/`question` sem fim "da mesma `tool_use_id`"; M-10a espera da `question` até o fim
  da mesma `tool_use_id`.
- **Ambiguidade:** sem `tool_use_id` não há como casar o fim.
- **Leitura implementada:** `compute.ts`, linhas 475-479 e 822-825: conta em `tool_calls` e `by_tool`, entra em `unfinished_tool_calls`
  e, se for `question`, em `open_waits`, para sempre; não cria tarefa.
- **Decisão pedida:** confirmar.

### D-19. Payload ilegível ou ausente
- **Trecho:** §2.2 `description`, `task_id` e `status` (`async_launched`) e §2.1 `/techlead` dependem do payload; a definição não trata payload
  corrompido.
- **Leitura implementada:** `compute.ts`, `payloadOf` (linhas 295-304): linha ausente ou falha do `decodePayload` = payload ausente; conta em
  `payload_errors` do resultado do refresh (`refresh.ts`, linha 163) e nunca registra conteúdo. Consequências: `description`/`task_id` `null`,
  tarefa assíncrona vista como `completed` (fim = `tool_end`), thread principal techlead só pelo `agent_type`.
- **Efeito:** número plausível, mas sem a informação do payload. `checkIntegrity` acusa `event_payload_missing` para a linha ausente;
  o corrompido só aparece em `payload_errors`.
- **Decisão pedida:** confirmar; decidir se `checkIntegrity` deve decodificar os payloads que o refresh lê, para acusar corrupção
  (custo: um decode por delegação).
