# ADR-005: SQLite local com Drizzle (desvio do padrão Postgres/Prisma)

- Status: Proposto · Data: 2026-10-27

## Contexto
O app é local e monousuário e guarda o histórico inteiro, que chega a milhões de eventos. Não pode exigir um serviço de banco instalado.

## Decisão
- SQLite via better-sqlite3 no processo principal, em modo WAL, com o arquivo em `%APPDATA%/Escritorio/escritorio.db`.
- Drizzle ORM com migrations versionadas.
- Payloads grandes ficam numa tabela separada, comprimidos.
- Snapshots do estado para o seek do replay.

## Alternativas
- **Postgres/Prisma (padrão do time).** Exige servidor e é pesado para desktop.
- **Só JSONL.** Deixa lentas as consultas de métricas e o replay.
- **DuckDB.** O perfil de escrita é transacional. Pode entrar no futuro para analytics pesado.

## Consequências
- Rápido e sem operação.
- Módulo nativo exige rebuild para o Electron (fica com infra).
- O backup do usuário é copiar um arquivo.
