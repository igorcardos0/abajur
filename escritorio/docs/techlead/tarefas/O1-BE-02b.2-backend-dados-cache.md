# Tarefa O1-BE-02b.2 — Motor `redact` em Rust (`crates/escritorio-redact`) dirigido pelo arquivo de regras compartilhado
Para: backend-dados-cache | De: lead-backend (#3) | Onda: 1 | Tipo: IMPLEMENTACAO

## Contexto
Escritório: app Electron + Next que observa e controla o time de agentes do Claude Code. Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.
O hook de observação (binário Rust, `escritorio-hook.exe observe`) grava cada evento do Claude Code num spool em disco. Por decisão de
segurança (ADR-009 REC-06), **o mascaramento de segredos roda no hook, antes de gravar**, e é reaplicado no app em TypeScript. Para as
duas implementações não divergirem, as regras são **dados** num único arquivo JSON (`docs/contratos/redact-regras.md`, formato v0),
consumido pelo Rust (`include_str!` no build) e pelo TS (`packages/core/redact`, feito **em paralelo** por outra instância do
lead-backend). Os dois passam pelo mesmo corpus (`docs/seguranca/corpus-segredos.md`) e têm de dar o mesmo resultado.

Sua tarefa é o **lado Rust**: um crate de biblioteca, puro (sem I/O em runtime), que implementa a semântica completa do contrato.

Leia antes de começar (obrigatório, nesta ordem):
1. `docs/techlead/tarefas/_regras-paralelo.md`.
2. **`docs/contratos/redact-regras.md`** inteiro (formato, subconjunto de regex, semântica §6, listas auxiliares §7, forma canônica
   §8, validação §9, prova e custo de partida §10).
3. `packages/contracts/src/redact-rules.ts` (schema zod = a verdade do formato; seu parse estrito tem de aceitar exatamente o que
   ele aceita) e `packages/contracts/redact/rules.v0.example.json` (exemplo v0 com 12 regras).
4. `docs/seguranca/threat-model.md` §4.13 e §5.1 SR-051 a SR-072 (em especial SR-053, 054, 055, 056, 057, 058, 059, 061, 062, 064,
   067, 068, 071) e `docs/seguranca/corpus-segredos.md` §1–§3 (como o teste consome o corpus e as 5 métricas).
5. A prova de compatibilidade da O0: `tests/fixtures/spike/redact-compat/{src/main.rs,compare.mjs,README.md}` e o relatório
   `docs/techlead/relatorios/O0-BE-01.3-backend-dados-cache.md` (não edite nada do spike).
6. `docs/techlead/adr/ADR-009-ajustes-de-seguranca-o0.md` (REC-06, REC-23, REC-24).

## Objetivo
`crates/escritorio-redact` implementado: carrega o arquivo de regras no build, expõe `REDACT_VERSION`, aplica a semântica do contrato
a textos e eventos, passa nos vetores do arquivo e no corpus com as métricas de SR-068, com custo de partida medido e dentro do
orçamento do hook.

## Entregáveis (tudo em `packages/hooks/native/crates/escritorio-redact/` + 1 script)
1. **`build.rs`**: localiza o arquivo de regras nesta ordem: variável `ESCRITORIO_REDACT_RULES` (caminho absoluto; só para testes);
   `packages/core/redact/rules.json` (produção, publicado pela instância #2 — **pode ainda não existir quando você começar; cheque de
   novo antes de encerrar**); se não existir, `packages/contracts/redact/rules.v0.example.json` com `cargo:warning` explícito.
   Emite `cargo:rerun-if-changed` dos dois caminhos e da variável. Valida o arquivo com um **parse estrito** equivalente ao schema zod
   (campos obrigatórios, sem desconhecidos, tipos, `marker_types` fechado, `mask_group` presente no padrão, literais minúsculos se
   `case_insensitive`, subconjunto de regex — reimplemente `findRegexSubsetViolations` em Rust ou, no mínimo, prove que cada padrão
   compila no crate `regex` e não casa a string vazia) e **falha o build** se o arquivo for inválido. Calcula a forma canônica
   (`serde_json::to_string` com `BTreeMap`, como provado na O0 — confirme byte a byte contra `canonicalJson` do TS: rode
   `node -e` com `packages/contracts/src/redact-rules.ts` via type stripping do Node 24 e compare o SHA-256), define
   `ESCRITORIO_REDACT_VERSION = "<catalog_version>+<sha256(canônica)[0..12]>"` e `ESCRITORIO_REDACT_RULES_SOURCE = core|example`.
   Copia o JSON validado para `OUT_DIR` e o `lib.rs` faz `include_str!` dele.
2. **`src/lib.rs`** mantendo **exatamente** a API pública que já está no esqueleto (`REDACT_VERSION`, `RULES_SOURCE`, `FailReason`,
   `RedactFailure`, `redact_text(&str, Duration)`, `redact_event(Value, Duration)`); pode acrescentar `MAX_INPUT_BYTES`,
   `CATALOG_VERSION`, `RULES_SHA256`, `marker(kind)`, `register_known_secret` (SR-060, só memória) e tipos auxiliares. O `observe`
   (outro sub, em paralelo) já chama `redact_event`/`REDACT_VERSION`: não mude assinaturas.
3. **Motor** (módulos a seu critério: `rules.rs`, `views.rs`, `engine.rs`, `walker.rs`, `entropy.rs`…), semântica da §6 do contrato:
   - compilação **sob demanda** pelo pré-filtro de literais (`literals`; busca `contains` na visão, minúscula quando
     `case_insensitive`), nunca tudo na partida; cache por processo (`OnceLock`/`HashMap`); `RegexBuilder::case_insensitive` pelo campo;
     `size_limit` suficiente para as regras grandes (PEM 16 384, JWT 8 192);
   - visões na ordem do arquivo: `raw`; `json_unescape` (depth 1..3); `clean` (strip ANSI CSI/OSC, invisíveis U+200B–U+200D, U+2060,
     U+FEFF, U+00AD; U+00A0 e U+202F → espaço; **NFKC** com `unicode-normalization` (já no workspace); CRLF→LF); `percent_decode`
     (url, userinfo, form `+`→espaço); `base64` (std e url, sequências ≥ `min_length`, ≥ `min_printable_permille` imprimível,
     ≤ `max_sequences`, ≤ `max_decoded_bytes`, `levels`);
   - por visão, regras por `priority` decrescente (empate: ordem do arquivo), casamentos não sobrepostos leftmost-first; pós-filtros
     do `mask_group`: `entropy_filter` (Shannon por caractere ≥ `min_millibits_per_char/1000`, comprimento ≥ `min_length`),
     `identifier_exclusions`, `reference_exclusions` (casamento inteiro `^…$`); descartar casamento rejeitado sem nova busca dentro
     dele; sobreposição com trecho aceito de prioridade maior → descartar;
   - substituição **no original** do valor aceito em todas as codificações (crua, JSON-escapada 1× e 2×, percent-encoded, blob
     base64 inteiro) por `[REDACTED:<marker_type>]`, preservando `preserve_groups`; não localizado → a string inteira vira
     `[REDACTED:nao_localizado]` (SR-054); PEM inteiro → um marcador; JWT inteiro;
   - idempotência: o marcador nunca casa (`reference_exclusions` contém o marcador); `redact(redact(x)) == redact(x)`;
   - `redact_event`: walker recursivo em objetos/arrays mascarando **chaves e valores**; strings que começam com `{`/`[` e são JSON
     válido reabertas até profundidade 3 e reserializadas; depois `redact_text` sobre o JSON inteiro serializado e **passada final**
     de verificação; resultado sempre JSON válido ou falha fechada; blocos de imagem (`type:"image"`, `source.type:"base64"`) viram
     `{"type":"image","omitido":true,"mime":…,"bytes":…}` e `data:image/*` > 16 KiB em texto vira `[IMAGEM_OMITIDA]` (SR-063);
   - **falha fechada** (SR-061): pânico capturado (`catch_unwind` — o binário usa `panic = "abort"` em release, então **não dependa
     de unwind**: escreva o motor sem `unwrap`/`expect`/indexação que possa entrar em pânico; use `Result` em tudo), orçamento de
     tempo estourado (`Instant` checado entre regras/visões), entrada > `max_input_bytes` → `Err(RedactFailure{reason, bytes})`.
   - desempenho: sem alocação quadrática; medir.
4. **Testes (`cargo test`)**:
   - vetores do arquivo: cada `positive` mascara exatamente `masked` e mantém `preserved`; cada `negative` intacto; exclusões
     `match`/`no_match`;
   - **corpus** (`docs/seguranca/corpus-segredos.md`, lido pelo teste como o §1 do corpus manda: trecho entre as linhas
     `<!-- corpus:begin -->`/`<!-- corpus:end -->`, bloco `jsonl`): as 5 métricas de SR-068 — recall por trecho ≥ 99 %, FP ≤ 3 % e 0
     nas categorias de identificador, preservação ≥ 95 %, idempotência 100 %, JSON válido 100 % nos contextos `json`/`json_escapado`
     via `redact_event`, com campos estruturais intactos. O teste **imprime** as 5 métricas e os ids (nunca valores) dos casos que
     falharam. Se o catálogo disponível no build (exemplo v0, sem Stripe/Google/GitLab…) não alcançar 99 %, o teste de recall fica
     `#[ignore]` com a métrica real impressa e o relatório diz exatamente quais categorias faltam — **não invente regras no crate**:
     o catálogo é de `packages/core` (instância #2). Se `packages/core/redact/rules.json` aparecer antes de você encerrar, rode tudo
     com ele e registre as métricas;
   - idempotência e JSON válido em 100 % dos casos; `nao_localizado` forçado num unit; falha fechada (orçamento 0 → `BudgetExceeded`;
     9 MiB → `TooLarge`); `REDACT_VERSION` muda ao alterar uma regra (teste com `ESCRITORIO_REDACT_RULES` num arquivo temporário
     modificado — se for difícil no `cargo test`, prove com dois builds e cole as versões no relatório);
   - **adversarial (SR-071)**: por regra, entradas de 1 MiB (`a`×N, `=`×N, `%`×N, `\`×N, `-----BEGIN `×N, `eyJ`×N, prefixo repetido)
     ≤ 50 ms cada;
   - sondas de Unicode da O0 (U+2028, `\r` solto, NBSP, Kelvin, `ſ`, `İ`, fullwidth, emoji, ANSI, BOM) e NFKC.
5. **Comparador Rust × TS**: `packages/hooks/scripts/redact-compare.mjs` + um binário de exemplo/teste do crate (`examples/redact-cli.rs`:
   lê JSONL de entradas no stdin, escreve JSONL com `redact_text`/`redact_event`). O script roda o corpus pelos dois lados e compara
   a saída **byte a byte** (§9 item 5 do contrato). O lado TS é `packages/core/src/redact/**` (instância #2, em paralelo): se não
   existir ainda, o script detecta e termina com a mensagem "TS indisponível" e código 0; deixe a chamada pronta (importe
   `@escritorio/core` e procure `redactText`/`redactEvent`; registre no relatório a interface que assumiu).
6. **Bench de partida**: `cargo bench` não é necessário; um teste `#[ignore]` ou `examples/startup-cost.rs` que mede parse +
   compilação sob demanda nos 37 payloads reais (`tests/fixtures/spike/payloads/hooks/*.json`, leitura em teste é permitida) e
   imprime p50/p95 (meta do contrato §10 item 6: o `redact` soma ≤ 10 ms p95 ao hook; SR-005: ≤ 15 ms p95 para payload ≤ 64 KiB).
7. **`README.md`** do crate: como as regras entram, `REDACT_VERSION`, mapa contrato → módulo, limitações, como rodar corpus/compare/bench.

## Critérios de aceite (verificáveis)
- [ ] `cargo build --release --locked` e `cargo test --release -p escritorio-redact` verdes; `cargo clippy -p escritorio-redact
  --release -- -D warnings` limpo.
- [ ] Forma canônica/`REDACT_VERSION` igual à do TS (SHA-256 comparado, comando e saída no relatório).
- [ ] Vetores do arquivo 100 %; corpus com as 5 métricas impressas (recall ≥ 99 % com o catálogo de produção; com o exemplo v0,
  métrica real + lista de categorias faltantes).
- [ ] Idempotência 100 %, JSON válido 100 %, falha fechada provada, adversarial ≤ 50 ms/regra.
- [ ] Custo de partida medido nos 37 payloads reais e no relatório.
- [ ] Nenhum arquivo fora do escopo; nenhum valor do corpus copiado em código ou relatório.

## Escopo de arquivos
- Pode criar/alterar: `packages/hooks/native/crates/escritorio-redact/**` (mantendo a API pública), `packages/hooks/scripts/redact-compare.mjs`,
  `packages/hooks/native/Cargo.lock` (só se precisar de dependência nova — justifique com data de publicação ≥ 72 h; prefira não).
- Não pode alterar: `packages/hooks/native/Cargo.toml` (peça), os outros crates (`hook-common`, `escritorio-hook`, `escritorio-hook-ctl`,
  backend-api em paralelo), `packages/hooks/src/**`, `packages/hooks/package.json`, `packages/core/**`, `packages/contracts/**`,
  `docs/**` (exceto seu relatório), `tests/fixtures/**`, `~/.claude/**`.

## Entradas
- Esqueleto já compilando: `crates/escritorio-redact/{Cargo.toml,build.rs,src/lib.rs}` (dependências `serde_json`, `regex` com
  `unicode`, `unicode-normalization` já no workspace).
- Arquivo de regras: `packages/core/redact/rules.json` (quando publicado) ou `packages/contracts/redact/rules.v0.example.json`.
- Corpus: `docs/seguranca/corpus-segredos.md` (98 positivos, 37 negativos, 146 trechos).

## Restrições
- Rust 1.99.1, edição 2024; `panic = "abort"` no release → motor sem pânico possível; sem `unsafe`.
- Nenhuma dependência além de `serde_json`, `regex`, `unicode-normalization` (base64/percent-decode/entropia/SHA-256 à mão —
  SHA-256 no `build.rs` pode ser implementado à mão em ~60 linhas ou calculado chamando `node -e` com `crypto`; prefira à mão para
  o build não depender de Node).
- Outro sub trabalha no mesmo workspace em paralelo: rode `cargo` a partir de `packages/hooks/native/` e **só `-p escritorio-redact`**
  (`cargo test -p escritorio-redact`); não use `--locked` se o lock mudar por causa dele; não edite os crates dele.
- Nada de `pnpm install`/`pnpm add`. Nada em `~/.claude`.
- Nunca copie valores do corpus para código, fixtures ou relatório (só ids).

## Fora de escopo
O binário `observe` (outro sub), o `redact` TS (`packages/core`, instância #2), o ingestor (O2), o catálogo de regras em si.

## Entrega
Relatório completo em `docs/techlead/relatorios/O1-BE-02b.2-backend-dados-cache.md` (formato PROTOCOLO §6, com comandos e saídas
reais: métricas do corpus, SHA-256 canônico Rust × TS, custo de partida, adversarial) e o resumo no chat no mesmo formato.
