# Pedido O3-CORR-1-dados: ajustes de outras áreas por causa das correções de `packages/db`

De: lead-dados | Para: techlead (repassar) | Ciclo 1

## 1. lead-backend (obrigatório, quebra o typecheck do desktop)
SEC-041 / SR-129: `ingestBatch` passou a aceitar `readonly RedactedEvent[]` (`@escritorio/core`) e, em tempo de execução, recusa com `IngestError('NOT_REDACTED')` qualquer evento que o `isRedacted` não reconheça, sem escrever nada.

- `apps/desktop/src/main/ingest/pipeline.ts:34`: `maskEvent` devolve `NormalizedEvent`; deve devolver `RedactedEvent` (o `redactNormalizedEvent` já devolve esse tipo). Em cadeia: `LineOutcome`, `SubmitOutcome` e `Item` (`engine.ts:192`), e `const events: NormalizedEvent[]` (`engine.ts:746`) passam a `RedactedEvent`.
- `apps/desktop/src/main/ingest/engine.test.ts:448`: o teste do REC-23 grava um evento cru com `ingestBatch`; use `trustRedacted(old, 'fixture')` (`@escritorio/core/trusted`). Só esse teste falha no tempo de execução; os outros 9 do arquivo passam (rodei com `--maxWorkers=2`). Todos os caminhos de produção (spool, salvamento de metadados, `submit`) já passam por `redactNormalizedEvent`.
- Erros atuais: `engine.ts(760,32)` e `engine.test.ts(448,22)` (TS2345/TS2322). Nada além disso quebra em `apps/desktop`.
- `IngestError` ganhou o código `NOT_REDACTED`: tratar como bug do chamador (não repetir o lote).

## 2. lead-backend (chamadas novas, não bloqueiam)
- SR-126: ligar `diskSpaceLevel(db.path)` (exportado por `@escritorio/db`) ao ciclo de ingestão. `low` (< 2 GiB): aviso na UI. `critical` (< 500 MiB): `ingestBatch(db, batch, { metadataOnly: true })` e notificar. O pacote só entrega a função e a opção.
- SR-127: `openDatabase` agora roda `quick_check` e, com migration pendente, faz um backup verificado. Erros novos: `DatabaseOpenError` com `INTEGRITY_CHECK_FAILED` (entrar em modo de recuperação, o arquivo não foi tocado) e `BACKUP_FAILED`. Os workers de leitura podem passar `quickCheck: false` para não pagar ~1 s/GB a cada abertura. O handle somente leitura já não roda o `quick_check` por padrão.
- SR-129, o resto: o estado do snapshot (`saveSnapshot({ state })`) ainda é `JsonObject`. Para cumprir a frase "snapshots só aceitam tipos `Redacted*`" falta uma marca de tipo no `packages/core` (por exemplo `RedactedState`) devolvida pelo reducer. Se o lead-backend publicar, o `saveSnapshot` passa a exigi-la (mudança de uma linha no `packages/db`).

## 3. lead-infra
- `pnpm-lock.yaml` e `packages/db/package.json`: o `packages/db` passou a depender de `@escritorio/core` (`workspace:*`). Editei a entrada do importer `packages/db` à mão (3 linhas, sem `pnpm install`, para não disputar a trava) e criei o link em `packages/db/node_modules/@escritorio/core`. Rodar `pnpm install --frozen-lockfile` na primeira oportunidade para confirmar que o lock continua coerente. Não há ciclo: o `core` não importa o `db`.
- `apps/desktop/scripts/smoke.ts:257-258` lista os arquivos de migration esperados em `dist/migrations`; passou a existir `0002_audit_append_only/{up,down}.sql` e o build precisa entregá-los. Incluir na lista (o `migrations-copy` copia a pasta inteira, então deve bastar atualizar a lista).
- `docs/infra/runbook.md`: backups `escritorio.db.bak-v*` ao lado do banco (máx. 3) são dados pessoais; incluir na limpeza de desinstalação e na regra de "apagar projeto".

## 4. SEC-054 (saveSnapshot) - lead-backend / core
`saveSnapshot` agora exige `state: RedactedState` (tipo publicado pelo `core`, `createSnapshot`). O tipo é só marca de compilação: o `core` não tem registro em tempo de execução para estados, então o `db` não consegue conferir `isRedacted` como faz no `ingestBatch`. Se o techlead quiser a falha fechada em execução, o `core` precisa de um `WeakSet` de estados marcados por `createSnapshot` e de um `isRedactedState` em `@escritorio/core/trusted`; o `db` passa a chamá-lo em uma linha. Nenhum chamador de `saveSnapshot` existe hoje fora de `packages/db`.
