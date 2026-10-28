STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O1-DA-01 | Agente: lead-dados | Retomada após reinício do Claude Code

## O que foi feito
- `packages/db` (SQLite + Drizzle, WAL): cliente, migrations reversíveis (`0001_init`, 15 tabelas STRICT), mapeamento, codec de payload com dicionário, ingestão idempotente (`event_id` e `dedupKey`), repositórios (projetos, sessões, linha do tempo por keyset, snapshots, replay, trilha de ações, `deleteProject` com `secure_delete`), reprocesso por `REDACT_VERSION` (retomável, idempotente), métricas (refresh por sessão, consultas de sessão/agente/tarefa/onda/projeto), qualidade (`checkIntegrity`, `verifyAggregates`, `freshnessReport`), benches.
- Nesta retomada: reconhecido o estado (tudo já commitado como "wip"); typecheck, lint e testes verdes de saída (os erros `must`/`REPROCESS_BATCH_SQL` já estavam resolvidos). Fechado o que faltava:
  - `src/index.ts` (barrel de todas as áreas) + teste de exportação; `SessionOrigin`/`SessionStatus` resolvidos pelo schema.
  - `bench/all.ts` (sequência com veredito, `windowsHide`), `bench/README.md`; `bench/replay.ts` agora sai com código 1 se RNF-05 falhar.
  - **Correção (minha, CORRECAO)** em `metrics/compute.ts` `isCorrectionPath`: projeto na raiz (`dir_key = '/'`) usava prefixo `//` e não contava nenhuma correção; concorda agora com o oráculo; 2 testes novos.
  - `docs/dados/metricas.md`: `metrics_version` inteiro (D-19 da modelagem) e §10 (implementação no banco, ponteiro para `qualidade.md` §9 e `reference-literals.ts`).
  - Subs de fechamento (primeiro plano): `dados-pipelines` (sonnet) preencheu `ingestao.md` §9 com resultados reais e escreveu o relatório .2; `dados-warehouse-qualidade` (opus) reconstruiu `qualidade.md` §9 (dúvidas D-1..D-19) e escreveu o relatório .3.
- Modelos por sub: modelagem (.1) sonnet na sessão original; pipelines (.2 e .2b) sonnet; warehouse (.3) opus e .3b opus.

## Respostas do techlead aplicadas
P-1: `MetricsV1` local em `metrics/types.ts`, `TODO(contrato)`. P-2: `ReplaySnapshot.seq` = `events.seq` do último evento aplicado (documentado em `ingestao.md` §3). P-3: o db só guarda `redact_ref` e expõe `countPendingRedaction`/`reprocessRedaction({ currentVersion, redact })`; não importa o core.

## Verificação (rodada por mim, `--maxWorkers=4`)
- `pnpm --filter @escritorio/db typecheck`: sem erros. `lint` (`--max-warnings 0`): sem avisos. `vitest run`: **22 arquivos, 405 testes, todos passam** (19 s).
- Critérios do briefing:
  - Idempotência 2x/5x, dedup por `tool_use_id`, RNF-03 com reinício, ordem embaralhada: `ingest-batch.test.ts`.
  - Migrations sobem e descem: `migrate.test.ts` (22 testes).
  - 3 fixtures batem com `expected.json` e com o oráculo independente: `metrics/fixtures.test.ts`, `edge-cases.test.ts`.
  - `deleteProject` sem resíduo nos bytes do `.db`/`-wal`: `delete-project.test.ts`; reprocesso idêntico: `reprocess.test.ts`.
  - `getProjectMetrics` nunca toca `events`: `project.test.ts` + EXPLAIN em `qualidade.md` §5.
- Benches (execuções da sessão anterior, máquina compartilhada; **não reexecutados nesta retomada** por folga de CPU, §4.1):
  - RNF-07 ingestão: lote 500 mediana 3.031 ev/s (pior média 2.193; p5 985); 208.555 de 208.555 sem perda; leitor concorrente em WAL sem `SQLITE_BUSY`.
  - RNF-07 métricas, 1.000.000 eventos: `getProjectMetrics` p95 107 ms (frio) no banco oficial, 126 ms no fallback; meta 300 ms.
  - RNF-05: abrir 20.934 eventos frio com payload mediana 870 ms (pior 1.060); seek pior 117 ms.
  - Banco de 1 milhão: 487,7 s, 783 MiB, 821 B/evento (5 milhões ~ 3,8 GiB, dentro de 2 a 5 GB).

## Ressalvas
1. Projeto lido com uma sessão ativa suja (~21 mil eventos) paga refresh + leitura: p95 322 a 404 ms, acima de 300 ms. Recomendação ao app: `refreshDirtyAggregates` em worker ocioso (`limit: 1`) e ler com `refresh: 'none'`. O refresh frio de 1 milhão leva de 17 s a ~2 min: segundo plano.
2. Pior lote isolado de ingestão passou de 1 s (1.100 ms) com a máquina disputada: revalidar `bench:ingest` em máquina quieta (techlead, janela própria).
3. `metrics-result.json` guarda a execução do fallback com `source` impreciso; os números do banco oficial estão em `qualidade.md` §6. Rodar `bench:all` numa janela livre fecha isso.
4. 19 dúvidas sobre `metricas.md` em `qualidade.md` §9 pedem decisão do techlead/lead-backend; mudar qualquer uma = `METRICS_VERSION` 2 nas duas implementações. Os números de `reference-literals.ts` devem ir para o teste do `packages/core`.
5. D-05 (hash de `dedup_key`/`event_id` BLOB): mantido TEXT; reabrir só se o banco real passar de ~4,5 GB (roteiro em `modelo.md` §9).
6. Empacotamento: `migrate.ts` lê `migrations/*.sql` do disco; no bundle do Electron copiar a pasta ou passar `migrationsDir` (lead-infra).
7. `close()` roda `PRAGMA optimize`: chamar fora do caminho crítico de fechar a janela.

## Arquivos
`packages/db/**`, `docs/dados/{modelo,ingestao,metricas,qualidade}.md`, relatórios `O1-DA-01.1/.2/.3-*.md`, briefings `O1-DA-01.2b` e `.3b`. Nada fora do escopo; sem commit.
