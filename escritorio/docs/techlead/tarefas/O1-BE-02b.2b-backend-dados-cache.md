# Tarefa O1-BE-02b.2b — Fechar o `escritorio-redact`: custo de partida das exclusões, política do aquecimento paralelo, lint, relatório
Para: backend-dados-cache (model opus) | De: lead-backend (#3) | Onda: 1 | Tipo: IMPLEMENTACAO (retomada da O1-BE-02b.2 após o reinício do Claude Code)

## Contexto
A sua sessão anterior foi cortada. O que já está no disco e **verificado pelo lead** em 2026-10-28 (não refaça):
- `cargo test --release -p escritorio-redact`: 34 testes verdes (21 unit + 10 `tests/api.rs` + 1 `tests/canonical.rs` + 2 `tests/corpus.rs`), 2 `#[ignore]` (adversariais com limite de tempo).
- `cargo clippy --release --workspace --all-targets -- -D warnings`: limpo.
- `node packages/hooks/scripts/redact-compare.mjs`: Rust = TS byte a byte (399/399 `redactText`, 21/21 `redactEvent`), forma canônica igual (`98720e4c0e21…`), `REDACT_VERSION 1.0.3+98720e4c0e21`, fonte `core`. O `rules.json` no disco é o 1.0.3 (sha256 do arquivo `841cd3190027cf9fcf4c5c2b903557fbbba0e12e1d50fee872ff722a340edf32`).
- `examples/startup-cost.rs` (20 processos por payload): 37 payloads reais interno p50 1,3 / p95 7,1 ms; payload `observe-rules` do bench p50 8,5 / p95 12,3 ms (13–14 regras compiladas); PostToolUse 64 KiB p50 9,8 / p95 12,5 ms.
- `pnpm --filter @escritorio/hooks typecheck` e `test` verdes; **`lint` falha** com 13 erros `no-console`, todos em `packages/hooks/scripts/redact-compare.mjs`.

Briefing original (continua valendo no que não for contrariado aqui): `docs/techlead/tarefas/O1-BE-02b.2-backend-dados-cache.md`.
Leia também: `docs/techlead/tarefas/_regras-paralelo.md` (§4.1: `cargo -j 4`, nenhuma janela, `CREATE_NO_WINDOW` em todo processo filho), `docs/contratos/redact-regras.md` §5, §7 e §10.

## O que o lead mediu (2026-10-28, máquina em uso pelo usuário, portanto ruidosa)
Compilação em série, processo novo, por regra (µs): `private_key_pem` 11449, `private_key_pem_truncated` 8880, `jwt` 6240, `cookie_header` 1429, `url_signature` 1131, `assignment_*` ≈ 1000 cada, `entropy_near_keyword` 932, `netrc_password` 890, `api_key_header` 800, `google_oauth` 764, `authorization_header` 642; as demais 50–400. Total das 36: 44 ms. Parse do catálogo: 0,6 ms.

**Achado 1 — a lista de exclusões de referência domina o caminho crítico.** `RegexSet` das 17 `reference_exclusions`: **5,8 ms** (segunda medição, sob carga: 11,2 ms). Individualmente: `path_value` 3293 µs, `kv_pair` 1478 µs, as outras 15 somam ≈ 2,1 ms. `RegexSet` das 10 `identifier_exclusions`: 1,4 ms (`path_like` 618 µs). O `precompile` de `lib.rs` aquece a lista inteira sempre que **qualquer** regra acionada tem `reference_exclusions` (`assignment_*`, `authorization_header`, `api_key_header`, `url_signature`, `cli_password_flag`), mesmo sem nenhum candidato — e, se houver candidato, paga tudo de uma vez por causa das repetições `{0,3000}` de `path_value`/`kv_pair`.
Medições de `warm_up(texto)`: só `AKIA…` (1 regra, sem exclusões) 0,6–0,8 ms; só `pass` (5 `assignment_*` + lista de referência) 5,7–7,7 ms; só `senha` (`entropy_near_keyword` + lista de identificadores) 6,4–7,9 ms.

**Achado 2 — o aquecimento paralelo não rende nesta máquina.** 5 regras `assignment_*`: em série 8,7 ms (segunda medição 12,9 ms); em 5 threads **20,2 ms** (26,4 ms); 5 threads vazias custam 1,0–1,3 ms só de criação. Sob carga de CPU (o caso normal: Claude Code + app + o que o usuário estiver rodando), as threads disputam núcleos e perdem. O bench anterior do backend-api (01:16, menos ruído) deu `observe-rules` interno p50 14 / p95 20 ms com o paralelo ligado.

## Objetivo
`observe-rules` e PostToolUse 64 KiB com `redact` interno **p95 ≤ 10 ms** (contrato §10 item 6) no `startup-cost`, sem mudar nenhum resultado do motor (o `redact-compare.mjs` e todos os testes continuam iguais), lint do pacote verde, relatório da frente escrito.

## Entregáveis
1. **Exclusões com limites de repetição recortados pelo tamanho do candidato** (semântica exata; é a correção principal).
   - As exclusões são casamento **inteiro** (`^…$`, contrato §7). Para um candidato com **L pontos de código** (= bytes da projeção ASCII de `rules.rs`), toda repetição `{n,m}` do padrão pode virar `{n, max(n, min(m, B))}` com B ≥ L sem mudar a resposta: pelo §5, `*`/`+`/`{n,}` são proibidos, e um grupo repetido com máximo > 1 não contém quantificador nem alternância (`nested_quantifier`, `quantified_alternation`), logo cada iteração consome ≥ 1 ponto de código e nenhuma repetição pode iterar mais de L vezes num casamento inteiro de L caracteres. Se `n > B`, `{n,n}` continua não casável em ≤ B caracteres: exato também.
   - Implementação sugerida em `rules.rs`: `ExclusionList` passa a ter um cache por **balde** de comprimento (B ∈ {32, 64, 128, 256, 512, 1024, 2048, 4096, ∞}; escolha o menor B ≥ L) → `OnceLock<Option<regex::bytes::RegexSet>>` por balde (ou `Mutex<HashMap<usize, …>>`), construído com os padrões reescritos. A reescrita de `{n,m}` tem de respeitar o léxico do §5: não tocar em `\{` escapado nem em `{`/`}` dentro de classe `[…]` (o §5 proíbe `{` solto, mas `[{}]` e `\{` existem); reaproveite o tokenizador de `schema.rs` se ajudar (hoje é `#[cfg(test)]`; pode promover a parte necessária para runtime, sem pânico possível, sem `unwrap`/indexação — lints do `lib.rs`). Se um padrão tiver um corpo de repetição que você não consiga provar não nulo (ex.: grupo vazio `(?:)`), **não recorte esse padrão** (use-o como está): o recorte é uma otimização conservadora, nunca um risco de divergência.
   - Mantenha a mesma estratégia de fallback de hoje (padrão que precisa de Unicode → `Matcher` individual).
   - **Prova obrigatória** (teste unitário, roda no `cargo test` normal): para cada exclusão e cada balde, o `RegexSet`/regex recortado e o original dão o mesmo `is_match` em: todos os `match`/`no_match` das exclusões do arquivo; todos os candidatos que o motor gera no corpus (`docs/seguranca/corpus-segredos.md`, só ids em mensagens); e entradas sintéticas nos limites dos baldes (comprimentos B−1, B, B+1 para cada B, com os caracteres das classes do padrão — ex.: `/`×L, `a=`+`b`×L, `A`×L, `-`×L, misturas). Falhou = não recorta.
   - Opcional, só se sobrar tempo e for simples: o mesmo recorte para as **regras** pelo comprimento do **texto da visão** (um casamento não excede o haystack) — ganha só em payloads pequenos; não vale complexidade.
2. **Política do aquecimento paralelo, decidida por dados.** Acrescente ao `examples/startup-cost.rs` um modo que mede o payload `observe-rules` e o 64 KiB em três configurações: aquecimento desligado (compilação só sob demanda no momento do casamento), em série (`precompile` com 1 thread), paralelo como hoje. Exponha o que precisar com uma API `#[doc(hidden)]` (ex.: `set_warm_up_threads(usize)`), nunca por variável de ambiente lida no hook. Escolha o padrão pela medição **depois** do item 1 e justifique no relatório. Minha expectativa: com as exclusões baratas, o trabalho acionado cai para 1–5 ms e as threads deixam de compensar; se o paralelo ainda ganhar, limite a ≤ 4 threads e só quando o custo estimado (`compile_cost`) passar de um limiar. O que não ganhar, remova (código morto não fica).
3. **Lint**: `packages/hooks/scripts/redact-compare.mjs` sem `console.*` (use `process.stdout.write`/`process.stderr.write` como `bench/hooks-bench.mjs` faz) — nada de desligar a regra. `pnpm --filter @escritorio/hooks lint` verde.
4. **Adversariais**: rode uma vez `cargo test --release -j 4 -p escritorio-redact -- --ignored --test-threads=1` e cole o resultado no relatório (se estourar 50 ms por causa do ruído da máquina, diga o número real e a condição).
5. **README do crate** atualizado: estratégia das exclusões por balde (com a prova de exatidão em uma frase), política do aquecimento, como rodar `startup-cost`, `redact-compare`, corpus e adversariais; `ESCRITORIO_REDACT_RULES` só em build/teste.
6. **Relatório da frente** em `docs/techlead/relatorios/O1-BE-02b.2-backend-dados-cache.md` (PROTOCOLO §6, com comandos e saídas reais): métricas do corpus (5 de SR-068, impressas pelo teste), SHA-256 canônico Rust × TS, `startup-cost` antes (números acima) e depois nas três configurações, adversariais, lista de arquivos tocados, desvios. Nunca valores do corpus; só ids.

## Critérios de aceite
- [ ] `cargo build --release -j 4 -p escritorio-redact`, `cargo test --release -j 4 -p escritorio-redact` (34 + os novos), `cargo clippy --release -j 4 -p escritorio-redact --all-targets -- -D warnings` verdes; `cargo test --release -j 4 --workspace` ainda verde (o `observe` depende de você).
- [ ] `node packages/hooks/scripts/redact-compare.mjs` continua "Rust e TS iguais" (399/399 e 21/21) com o mesmo sha canônico `98720e4c0e2141c1…`.
- [ ] `startup-cost`: `observe-rules` e 64 KiB com interno p95 ≤ 10 ms (se a máquina estiver ruidosa, rode com 40 processos e reporte p50/p95/máx e o piso; a meta é sobre o p95 interno).
- [ ] Teste de exatidão do recorte presente e verde; nenhum vetor/corpus/compare mudou de resultado.
- [ ] `pnpm --filter @escritorio/hooks lint typecheck test` verdes (248 testes TS continuam passando; você não toca `src/`).
- [ ] README e relatório escritos. Nenhum arquivo fora do escopo.

## Escopo de arquivos
- Pode: `packages/hooks/native/crates/escritorio-redact/**`, `packages/hooks/scripts/redact-compare.mjs`, `packages/hooks/native/crates/escritorio-redact/README.md`, `docs/techlead/relatorios/O1-BE-02b.2-backend-dados-cache.md`.
- Não pode: `packages/hooks/native/Cargo.toml`, `Cargo.lock` (nenhuma dependência nova: `regex-automata` direto **não**; DFAs serializados ficam como opção registrada no relatório para a O2), os outros crates, `packages/hooks/src/**`, `packages/hooks/bench/**`, `packages/core/**`, `packages/contracts/**`, `tests/fixtures/**`, `docs/**` fora do seu relatório, `~/.claude/**`.
- API pública do crate (`REDACT_VERSION`, `RULES_SOURCE`, `FailReason`, `RedactFailure`, `redact_text`, `redact_event`, constantes já públicas): não mude assinaturas.

## Restrições
- `cargo … -j 4`; todo processo filho com `CREATE_NO_WINDOW` (o `startup-cost` já faz); nada de `pnpm install`; nada em `~/.claude`.
- Rust 1.99.1, edição 2024, `panic = "abort"` no release: motor sem `unwrap`/`expect`/indexação (lints do `lib.rs`), sem `unsafe`.
- Outro lead pode estar rodando `cargo` no mesmo workspace; se o lock de `target/` segurar, espere.
- Entregue o resumo no chat no formato do PROTOCOLO §6 (≤ 40 linhas) com os números reais; o lead revisa e remede.
