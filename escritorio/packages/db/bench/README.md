# Benchmarks de `@escritorio/db`

Reprodutíveis, Node 24 (type stripping), sem dependências novas. Arquivos de dados e resultados em `bench/out/` (ignorado pelo git).
Rode **sem outra carga pesada na máquina** (os números oscilam com a CPU compartilhada) e sem janelas visíveis (nenhum bench abre janela).

| Comando (`pnpm --filter @escritorio/db ...`) | O que mede                                                                                   | Requisito                       | Tempo aprox. |
| -------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------- | ------------ |
| `bench:load`                                 | gera `bench/out/bench-1m.db` (1 milhão de eventos, `produto-medio` x sessões, ingestão real) | base dos demais                 | ~8 min       |
| `bench:ingest`                               | ingestão sustentada, 5 sessões intercaladas, lotes 100/500/1000, leitor concorrente em WAL   | RNF-07 (>= 500 ev/s), RNF-03    | ~25 min      |
| `bench:replay`                               | abrir 20 mil eventos (frio/quente, com/sem payload), 1.000 seeks                             | RNF-05 (<= 2 s; seek <= 200 ms) | ~3 min       |
| `bench:metrics`                              | `getProjectMetrics` com 1 milhão de eventos, sessão, refresh de uma sessão e de todas        | RNF-07 (<= 300 ms)              | ~5 min       |
| `bench:all`                                  | os quatro em sequência, com veredito final (`--skip-load` reaproveita o banco)               | todos                           | ~40 min      |

Cada script aceita flags próprias (veja o cabeçalho do arquivo). Saída: tabela no terminal e JSON em `bench/out/*.json`; máquina e versões vão junto.
Código de saída 1 quando um requisito falha. Resultados de referência e análise: `docs/dados/ingestao.md` §9 e `docs/dados/qualidade.md` §6.
