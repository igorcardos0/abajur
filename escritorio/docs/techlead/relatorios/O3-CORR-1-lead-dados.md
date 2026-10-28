STATUS: APROVADO_COM_RESSALVAS
Tarefa: O3-CORR-1 (ciclo 1) | Lead: lead-dados | Tipo: CORRECAO (feita pelo lead, sem subagentes)

## Correções
| SEC / SR | Correção | Teste (`packages/db/src/hardening.test.ts`) |
|---|---|---|
| SEC-040 / SR-124 | `PRAGMA trusted_schema = OFF` em toda conexão (`client.ts`) | `every connection ... trusted_schema = 0` (falha com o pragma em ON); varredura de `sql.raw`/`loadExtension`; corpus de injeção |
| SEC-041 / SR-129 | `ingestBatch(db, readonly RedactedEvent[])`; `isRedacted` conferido para o lote antes da transação; `IngestError` `NOT_REDACTED` (índice, sem conteúdo) | `@ts-expect-error` com o evento cru; cast; cópia por spread; mensagem sem canário |
| SEC-046 / SR-049 | em sessão hospedada (já era ou virou no lote) só `source` `sdk`/`app` move o `status`; o evento de spool é gravado com sua `source` | bloco `SR-049` (4 testes, inclui ordem invertida) |
| SEC-045 / SR-126 | teto de 1 MiB (marcador `_truncated`, `original_bytes`, `head` de 4096 car.) só no caminho de ingestão e do reprocesso, nunca no snapshot; `diskSpaceLevel` (2 GiB / 500 MiB); `metadataOnly` | bloco `SR-126` (6 testes) |
| SEC-045 / SR-127 | `quick_check` na abertura (`INTEGRITY_CHECK_FAILED`, arquivo intacto, bytes comparados); backup verificado antes de migration (`VACUUM INTO ?`, máx. 3, `BACKUP_FAILED`); `deleteProject` remove os backups | bloco `SR-127` (6 testes) |
| SEC-045 / SR-128 | migration `0002_audit_append_only` (2 triggers, sem tabela nova, com `down`) | bloco `SR-128` (5 testes) |

Linhas "Correção (O3-CORR-1, commit pendente)" acrescentadas aos SEC-040/041/045/046 em `docs/seguranca/relatorio-2026-10-28.md`; veredito intocado.

## Evidências
- `pnpm`-equivalente em `packages/db`: `vitest run --maxWorkers=4` 23 arquivos, 444 testes passando (antes: 416); `tsc --noEmit` limpo; `eslint . --max-warnings 0` limpo.
- Prova de falha antes: com `trusted_schema = ON` o teste de SR-124 falha (conferido).
- `apps/desktop`: `tsc` acusa só 2 erros, ambos da mudança de tipo do SEC-041 (`engine.ts:760`, `engine.test.ts:448`); `engine.test.ts` 9/10 passam, o 1 que falha grava um evento cru direto. Detalhe e ajuste pedido em `docs/techlead/pedidos/O3-CORR-1-dados.md`.

## Arquivos
- `packages/db/src`: `client.ts`, `backup.ts` (novo), `disk.ts` (novo), `payload-codec.ts`, `ingest/{ingest-batch,state,errors,test-utils}.ts`, `repos/delete-project.ts`, `reprocess/reprocess.ts`, `index.ts`, `migrations/0002_audit_append_only/{up,down}.sql`, `hardening.test.ts` (novo); testes existentes ajustados (`ingestTrusted`, trigger derrubado no teste de dano, versões de migration).
- `packages/db/bench/{ingest,load-db,replay}.ts`, `packages/db/package.json` (+ `@escritorio/core`), `pnpm-lock.yaml` (3 linhas à mão, link local criado).
- `docs/dados/{modelo,ingestao}.md`.

## Ressalvas e dependências
- lead-backend: ajustar `maskEvent`/`Item`/`events` no engine para `RedactedEvent` (typecheck do desktop quebrado até lá) e ligar `diskSpaceLevel`, `metadataOnly` e os erros novos de abertura. SR-129 completo para snapshots exige uma marca de tipo no `core` (`RedactedState`); hoje `saveSnapshot` recebe `JsonObject`.
- lead-infra: `pnpm install --frozen-lockfile` para validar o lock editado à mão; incluir `0002_audit_append_only` na lista do `smoke.ts`; runbook sobre `escritorio.db.bak-v*`.
- O trigger de `DELETE` direto olha o evento pai: apagar um evento diretamente (fora do `deleteProject`) também remove a linha da trilha; nenhum código do pacote faz isso (teste de varredura).
- A marca "não confirmado" da SR-049 é derivada de `events.source`, sem coluna nova.
- Não rodei `EXPLAIN` novo: nenhuma consulta nova nem índice novo.
- Subagentes: nenhum usado.
