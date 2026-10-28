# Relatório O1-BE-02b — Hooks: binários Rust e instalador (`packages/hooks`) — PARCIAL

STATUS: EM_ANDAMENTO (relatório parcial: o harness encerrou o lead com os 3 subagentes ainda executando)
Tarefa: O1-BE-02b | Lead: lead-backend (#3) | Data: 2026-10-28

## Delegações
| Sub | Modelo | Frente | Briefing | Estado ao encerrar |
|---|---|---|---|---|
| backend-api | opus | Workspace Cargo, `hook-common`, `escritorio-hook.exe observe`, `escritorio-hook-ctl.exe ctl`, servidor de teste do pipe, bench | `docs/techlead/tarefas/O1-BE-02b.1-backend-api.md` | `ctl` e `observe` implementados e compilando; 17 testes de integração do `ctl` + 23 unitários verdes; servidor de teste `packages/hooks/test-server/ctl-test-server.mjs` pronto. **Faltam**: testes de integração do `observe`, `bench/hooks-bench.mjs` + medição, README nativo, clippy, 2 builds limpos com hash, relatório |
| backend-dados-cache | opus | Motor `redact` Rust (`crates/escritorio-redact`) | `docs/techlead/tarefas/O1-BE-02b.2-backend-dados-cache.md` | `build.rs` (lookup `packages/core/redact/rules.json` → exemplo v0, validação estrita, canônica, `REDACT_VERSION`) e módulos `schema/sha256/rules/codec/views/engine/walker` escritos; `lib.rs` estava sendo ligado ao motor no momento do corte. **Faltam**: testes (vetores, corpus 5 métricas, idempotência, falha fechada, adversarial, NFKC), prova SHA-256 canônico Rust × TS, `examples/redact-cli.rs` + `scripts/redact-compare.mjs`, custo de partida, README, relatório |
| backend-async-integracoes | sonnet | Instalador/desinstalador TS (`packages/hooks/src`) | `docs/techlead/tarefas/O1-BE-02b.3-backend-async-integracoes.md` | 25 arquivos em `src/` (hooks-block, ours, json, settings-file, merge, atomic-write, backup, installer, manifest, data-dirs, hook-config, paths, mask, errors) + 7 fixtures + 2 snapshots; `typecheck` verde; 109/111 testes verdes. **Faltam**: lint (50 erros, 40 autocorrigíveis), 2 testes de preservação de formato, fixtures 02/09 e as 5 recusadas (11–15), testes do installer (atômico com falha injetada, backup 20, rollback, corrida, manifesto, dryRun, status), propriedade fast-check, `scripts/make-manifest.mjs`, README, relatório |

Os três agentes foram retomados por `SendMessage` após o primeiro corte (limite da API) com instruções precisas do que faltava; estavam em execução quando o harness exigiu o encerramento do lead.

## Estado verificado no disco (2026-10-28 00:30)
- `packages/hooks/native`: `cargo build --release` ✓; `cargo test --release` ✓ (7 + 9 + 17 + 23 testes); `cargo metadata --locked` ✓ (Cargo.lock consistente). Dependências novas em relação ao spike: `unicode-normalization 0.1.26` (2026-10-16) e transitiva `tinyvec 1.13.3` (2026-09-13), ambas > 72 h.
- Prettier da raiz **não** acusa `packages/hooks/native/target/` (só `src/settings-file.test.ts`, formatação pendente do sub).
- `packages/core/redact/rules.json` já publicado pela instância #2 (catalog 1.0.0, 36 regras): o `build.rs` já o usa como fonte `core`.
- `pnpm --filter @escritorio/hooks typecheck` ✓; `lint` ✗ (50 erros de estilo); `test` ✗ (2/111).
- Revisão prévia do lead (código do `ctl`, `observe`, `spool.rs`, `merge.ts`, `hooks-block.ts`, `atomic-write.ts`, `ours.ts`): sem achados bloqueantes. Ponto a confirmar no teste de propriedades: evento do usuário já `[]` antes de instalar deve sobreviver a `uninstall(install(x))` (hoje `removeOurEntries` apaga o evento quando fica vazio).

## Desvios e toques fora do escopo (a registrar)
- O `pnpm add -D fast-check` do sub escreveu `fast-check: 4.10.2` no `catalog` de `pnpm-workspace.yaml` (raiz, lead-infra) por causa de `catalogMode: prefer`; `pnpm-lock.yaml` atualizado. Pedido ao lead-infra: manter ou mover.
- Decisões do lead que ajustam o contrato `controle-pipe.md` §2 (pedido pendente em `docs/techlead/pedidos/O1-BE-02b.md`, ainda não escrito): dois executáveis (`escritorio-hook.exe observe`, `escritorio-hook-ctl.exe ctl`), configuração `escritorio-hook.json` ao lado do exe, pipe `\\.\pipe\escritorio-ctl-<SID>` derivado em runtime, `max_wait_ms` 570 000, rotação do spool `<sessão>-r<N>.jsonl` a partir de 64 MiB.

## Atualização 00:34
- Pedido escrito: `docs/techlead/pedidos/O1-BE-02b.md` (controle-pipe §2/§5/§6, eventos.md rotação, catalog fast-check, O2/O4).
- backend-api criou `crates/escritorio-hook/tests/observe.rs`; os três subs continuam executando (bench, README, relatórios ainda ausentes).

## Como retomar
Relançar o lead-backend #3 com a instrução "continuar O1-BE-02b: conferir o disco, retomar/concluir os subs (ids `a79c533714a912b1c`, `a166d607ed84e0152`, `a6aef7bc0be6dd692`, retomáveis por SendMessage) ou refazer só o que faltar, revisar com o checklist §7, corrigir e fechar o relatório". Nada em `~/.claude` foi tocado.
