# Pedidos da O2-BE-03c (lead-backend #6) — arquivos e contratos de outras áreas

Conforme `docs/techlead/tarefas/_regras-paralelo.md` §3: nada abaixo foi alterado por esta tarefa; o techlead roteia ao dono.

## 1. lead-infra (O2-IN-04) — build do worker do ingestor e do banco

| O quê | Por quê | Proposta |
|---|---|---|
| Entrada `ingest-worker` no build do **main**: `src/main/ingest/worker/entry.ts` → `dist/main/ingest-worker.mjs` (ESM, `electron` e `better-sqlite3` fora do bundle) | A ingestão, o `redact` e o banco rodam num `worker_thread` fora do event loop do main (REC-02, SR-047). Sem o arquivo, o ingestor cai no modo `inline` (no main) com o aviso `[ingest] worker_entry_missing` | Mesma config `main` do `tsdown.config.ts`, uma linha a mais em `entry` (como o `control-server` do pedido O2-BE-03b §1) |
| `drizzle-orm` no bundle do main | `@escritorio/db` usa `drizzle-orm`; hoje `onlyBundle` só aceita `@escritorio/*` e `zod`, e o build falharia | Acrescentar `'drizzle-orm'` a `BUNDLED_PACKAGES` (ou deixá-lo externo e empacotado em `dependencies`) |
| `packages/db/migrations/*.sql` no `dist` | `migrate.ts` lê os `.sql` do disco; o ingestor recebe `migrationsDir` | Copiar para `dist/main/migrations/` (o ingestor procura ali primeiro e, sem empacotar, em `packages/db/migrations`) |
| Dependências novas do `apps/desktop` | Para usar o banco e o instalador de hooks no main | Já adicionadas pelo lead-backend #6 com a trava do pnpm: `@escritorio/db` e `@escritorio/hooks` (`workspace:*`) e `better-sqlite3` (`catalog:`). Conferir nas fichas de supply chain (SR-147) |
