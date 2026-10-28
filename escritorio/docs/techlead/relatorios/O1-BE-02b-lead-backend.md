# Relatório O1-BE-02b — Hooks: binários Rust e instalador (`packages/hooks`)

STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O1-BE-02b (+ acréscimos do techlead: pedido O2-BE-03b §3 e correções da revisão de segurança antecipada) | Lead: lead-backend (#3, três instâncias: a terceira retomou e fechou) | Data: 2026-10-28

## 1. Entregue
- **Workspace Cargo** `packages/hooks/native` (Rust 1.99.1, edição 2024, MSVC, `panic = abort`, `lto fat`, `.gitignore` do `target/`): `escritorio-hook.exe observe`, `escritorio-hook-ctl.exe ctl`, `hook-common`, `escritorio-redact`. Hashes do build de produção (2026-10-28 07:10, catálogo 1.1.0): `escritorio-hook.exe aa3096e4…9140`, `escritorio-hook-ctl.exe 3f328dbf…4a54`.
- **Servidor de teste do pipe** `packages/hooks/test-server/ctl-test-server.mjs` (protocolo `controle-pipe.md` v0.1 ponta a ponta, pausa segurando todas as conexões do alvo).
- **Motor `redact` Rust** dirigido por `packages/core/redact/rules.json` (embutido no build, `REDACT_VERSION 1.1.0+5b6167a21da1`, forma canônica igual à do TS byte a byte).
- **Instalador TS** (`packages/hooks/src`): merge atômico com backup datado, preservação total dos hooks, manifesto de integridade, `dryRun`/`verify`/`status`, `escritorio-hook.json` com `allowed_server_images` (acréscimo O2-BE-03b §3).
- **Bench** `packages/hooks/bench/hooks-bench.mjs` (total − piso) e `examples/startup-cost.rs` (redact interno).
- Docs: `native/README.md`, `crates/escritorio-redact/README.md`, `packages/hooks/README.md`; pedidos consolidados em `docs/techlead/pedidos/O1-BE-02b.md` (§1–§6).

## 2. Delegações
| Sub | Modelo | Frente | Briefing | Relatório | Resultado |
|---|---|---|---|---|---|
| backend-api | opus | Workspace, `hook-common`, `observe`, `ctl`, servidor de teste, bench | `tarefas/O1-BE-02b.1-backend-api.md` | `relatorios/O1-BE-02b.1-backend-api.md` | concluído (67 testes na entrega) |
| backend-dados-cache | opus | Motor `redact` Rust | `O1-BE-02b.2-…` | — (sessão cortada pelo reinício) | motor, testes, comparador e README no disco; verificado pelo lead |
| backend-dados-cache (re-delegação) | opus | Custo de partida das exclusões, política do aquecimento, lint, relatório | `O1-BE-02b.2b-…` | `relatorios/O1-BE-02b.2-backend-dados-cache.md` | concluído com ressalva (64 KiB p95 12,1 ms) |
| backend-async-integracoes | sonnet | Instalador/desinstalador | `O1-BE-02b.3-…` | `relatorios/O1-BE-02b.3-…` | concluído (248 testes) |
| backend-async-integracoes (re-delegação) | opus | `install()` grava `allowed_server_images`, manifesto cobre a config, `status`/`verify` avisam da imagem | `O1-BE-02b.3b-…` | `relatorios/O1-BE-02b.3b-…` | concluído (270 testes) |

## 3. Correções feitas pelo lead (revisão de segurança antecipada, cada uma com teste que reproduz o achado)
| Achado | Correção | Teste |
|---|---|---|
| SEC-007 (MÉDIA) `agent_id`/`tool_use_id` forjáveis acima do limite | `fields::meta_from_prefix`: tokenizador do **nível 1** do prefixo (strings com escape e profundidade acompanhadas); a cauda não é mais lida; `observe` (> 8 MiB) e `ctl` (> 1 MiB) usam só ele | `fields::prefix_reads_only_level_one_pairs`, `protocol::truncated_stdin_uses_only_level_one_of_the_prefix`, `observe::failure_inputs_give_metadata_only_lines` (ids forjados em `tool_response` não promovidos) |
| SEC-008 (MÉDIA) servidor com integridade baixa/AppContainer | `win::inspect_process`: `TokenIntegrityLevel` ≥ Medium (`server-integrity-low`) e `TokenIsAppContainer` recusado (`server-appcontainer`) | unit `check_server_…`; integração `neg_server_with_low_integrity_is_refused` (servidor node real herdando rótulo Low de um `cmd.exe` rotulado) |
| SEC-019 corrida de PID | processo aberto **uma** vez; imagem, SID, integridade e AppContainer do mesmo handle; PID reconferido (`server-pid-changed`) | idem + `win::current_process_inspection_…` |
| SEC-021 chave sem conferência de dono/ACL | `win::file_security_ok` antes do HELLO: dono = usuário; ACE de permissão só para usuário/SYSTEM/Administrators (`key-owner-mismatch`, `key-acl-weak`) | `neg_key_readable_by_everyone_is_refused` (icacls Everyone:R → recusado; removido → aceito), unit `file_security_accepts_own_temp_file…` |
| SEC-023 `additionalContext` com bidi/largura zero; chave duplicada | `clean_text` remove `Cf` bidi/invisíveis/tags; `fields::level_one_keys` → `response-duplicate-key` | `allowed_responses`, `forbidden_responses_are_dropped` (4 casos novos), `level_one_keys_…` |
| SEC-016 spool segue junction/reparse | pasta do dia não pode ser symlink/junction; caminho final do handle (`GetFinalPathNameByHandleW`) = `<spool canônico>\<data>\<arquivo>` (`spool-reparse`) | `spool_day_folder_that_is_a_junction_is_refused` (mklink /J real: nada gravado fora) |
| SEC-020 binário aceita args de teste e cai em LOCALAPPDATA | feature Cargo `test-args` (hook-common → bins); sem ela os args não compilam e sem `escritorio-hook.json` válido o hook sai (`config-absent`/`config-ignored`, `config::production_gate`); testes de integração com `required-features`; scripts `test:native`/`clippy:native`/`bench:native` com as features, `build:native` sem | `production_gate_requires_a_valid_file_unless_test_args`; prova manual no binário de produção (§5) |
| SEC-029 `build.rs` aceita regras por env e cai no exemplo v0 | sem `rules.json` o build falha; `ESCRITORIO_REDACT_RULES` só com a feature `test-rules` (senão aviso e ignorada) | build de produção com fonte `core`; `canonical.rs` ajustado |
| SEC-015 rollback apaga escrita concorrente | só restaura o backup se o conteúdo relido tem o SHA-256 que gravamos; senão `CONCURRENT_MODIFICATION`, backup mantido e nossas entradas retiradas do conteúdo atual (`withdrawOurEntries`) | 4 testes reescritos em `installer.test.ts` (escritor concorrente real, releitura divergente, sem arquivo prévio, rename falhando) + `uninstall` |

Também pelo lead: diagnóstico do custo de partida (`RegexSet` das 17 exclusões de referência = 5,8–11 ms; paralelismo perdendo sob carga), que virou o briefing 2b; revisão de código dos três subs; `taskkill /T` no teste que lança servidor por `cmd` (órfão de `node`).

## 4. Verificação (saídas reais, 2026-10-28)
- `pnpm --filter @escritorio/hooks test:native` (features `test-args`): observe 7 + 12, ctl 10 + 19, redact 23 (+2 `#[ignore]` adversariais, rodados pelo sub: SR-071 pior caso 9,0 ms) + 10 + 1 + 2, hook-common 27 → **111 verdes**. Sem features (produção): 80 verdes, integração ausente por `required-features`.
- `cargo clippy --release --workspace --all-targets -- -D warnings`: limpo com e sem `test-args`.
- `pnpm --filter @escritorio/hooks lint typecheck test`: verdes; **270 testes** vitest (16 arquivos), inclusive 22 do `control-config.test.ts`.
- `cargo metadata --locked`: Cargo.lock consistente; nenhuma dependência nova.
- **Comparador Rust × TS** (`scripts/redact-compare.mjs`, catálogo 1.1.0, sha do arquivo `8b7116a3…1ecd`, canônica `5b6167a2…a723` igual nos dois lados): `redactText` 442/456, `redactEvent` 21/22 → **15 divergências, todas nos casos novos do TS** (P-R015–P-R022, `borda:sec004_*`, `sec005_*`, `sec018_*`); com o 1.0.4 era 399/399 e 21/21. Ver §6.
- Corpus (teste `corpus.rs`): recall 146/146, FP 0/37, preservação 98/98, idempotência 135/135, JSON válido 20/20.
- **Custo de partida** (`startup-cost 20`, máquina mais calma, piso 24,1 ms): 37 payloads reais interno p50 1,7 / p95 6,2 ms; `observe-rules` p50 7,9 / p95 12,0 ms (18 regras compiladas); 64 KiB p50 9,1 / p95 12,8 ms; na série intercalada o padrão (4 threads) deu 11,3 ms e 8,9 ms p95. Antes do fechamento: ~120 ms (origem: compilação sob demanda + `RegexSet` das exclusões). Dentro da SR-005 (≤ 15 ms); a meta do contrato §10 (≤ 10 ms) só é atingida no 64 KiB.
- **Bench** (`bench:native`, N=300, piso p50 24,8 / p95 37,9 ms): `ctl-up` p95−piso **4,6 ms**, `ctl-down` **3,2 ms** (meta ≤ 10 ✓); `observe-real` p95 **41,0 ms** (meta ≤ 50 ✓); `observe-rules` p95 **55,9 ms** (interno 15 ms; 6 ms acima da meta absoluta, dominado pelo piso de processo da máquina). Resultado em `bench/results/hooks-bench-2026-10-28T07-08-29-292Z.jsonl`.
- **Binário de produção** (sem features), exe copiado para pasta temporária: sem config → `config-absent` nos dois; `--spool-dir` ignorado (nada criado); config inválida → `config-ignored`; config válida → `observed` e linha no spool; `version` → `{"name":"escritorio-hook","version":"0.1.0","redact_version":"1.1.0+5b6167a21da1","rules_source":"core"}`.
- Nenhum processo órfão ao final; nada em `~/.claude`; nenhum hook real instalado (testes só em pastas temporárias).

## 5. Critérios de aceite
- [x] Instalador preserva 100 % dos hooks em 10+ cenários (`scenarios.test.ts`, property com fast-check), inclusive arquivo ausente, JSON inválido, terceiros e versão antiga.
- [x] `observe` nunca falha a sessão; falhas testadas (disco cheio/sem permissão, payload inválido, junction, watchdog). p95 ≤ 50 ms no payload real (41 ms); no sintético com regras 55,9 ms (ressalva).
- [x] `ctl` p95 medido com servidor de pé e fora do ar; negativos: servidor falso, HMAC errado, SID diferente (unit), imagem fora da allowlist, integridade baixa, chave com ACL fraca; recusa `allow`/`updatedInput`/etc.
- [~] `redact` Rust = TS no corpus (135 casos) e nos vetores 1.0.x; **divergente nos 15 casos novos do 1.1.0** (semântica ainda não contratada).
- [x] `cargo test` e `pnpm --filter @escritorio/hooks lint typecheck test` verdes.

## 6. Ressalvas, pendências e pedidos
1. **Paridade redact 1.1.0 (bloqueia o fechamento total do critério 4).** O lead #2 mudou a semântica do motor TS fora do contrato (recorte em volta de marcadores, cauda de token em `jwt`/`header`, `base64_nao_examinado`). O sub do redact já usou as duas rodadas permitidas; pedi (pedidos §5) que a semântica entre na §6 do contrato com vetores; a correção do crate é uma tarefa curta de seguimento (estimativa `engine.rs` ~150 linhas + testes). Até lá o hook usa o catálogo 1.1.0 com a semântica 1.0.x: recall e FP do corpus iguais, diferença só nos casos de borda novos.
2. Meta do contrato §10 (redact ≤ 10 ms p95) não atingida no `observe-rules` (11–12 ms); opções registradas no relatório .2 (DFAs serializados, projeção minúscula para regras sem caixa). `observe-rules` p95 absoluto 55,9 ms (piso da máquina 38 ms no p95): remedir ociosa.
3. Contrato `controle-pipe.md` e `eventos.md`: códigos e passos novos no pedido §5 (dono: lead-backend #1). O servidor real (O2-BE-03) tem de criar `ctl.key` com `NO_READ_UP`, rodar em integridade ≥ Medium e aplicar o estado mais restritivo com `truncated:true`; `install()` agora exige `appExePath`.
4. Pipeline O4: `build:native` (produção) antes do `make-manifest`; testes/bench usam as features `test-args`.
5. Fora do escopo tocado: nenhum. `pnpm-workspace.yaml` (catalog `fast-check`) já tratado pelo techlead (§3 dos pedidos).
6. O rollback por restauração do backup (bytes iguais aos nossos e verificação falhando) ficou como rede de segurança sem teste reproduzível: não há como provocar isso sem um bug no merge.

## 7. Arquivos do lead nesta sessão
`packages/hooks/native/crates/hook-common/src/{fields,win,config}.rs`, `hook-common/Cargo.toml`, `escritorio-hook/{Cargo.toml,src/main.rs,src/spool.rs,tests/observe.rs}`, `escritorio-hook-ctl/{Cargo.toml,src/main.rs,src/protocol.rs,tests/ctl.rs}`, `escritorio-redact/{Cargo.toml,build.rs,src/lib.rs,tests/canonical.rs,README.md}`, `packages/hooks/{package.json,src/installer.ts,src/installer.test.ts}`, `native/README.md`, `docs/techlead/tarefas/O1-BE-02b.{2b,3b}-*.md`, `docs/techlead/pedidos/O1-BE-02b.md`, este relatório.
