# escritorio-redact

Motor de mascaramento (`redact`) do hook nativo (`escritorio-hook.exe observe`), dirigido pelo **arquivo de regras
compartilhado** com o TypeScript (`docs/contratos/redact-regras.md`, REC-06 do ADR-009). É uma biblioteca pura: não
faz I/O em runtime, e as regras entram no build. Ela dá a mesma saída que `packages/core/src/redact` (TS), byte a byte
em `redactText`, como prova o comparador.

## Como as regras entram

`build.rs` procura o arquivo nesta ordem:

1. `ESCRITORIO_REDACT_RULES` (caminho absoluto, só para testes; `RULES_SOURCE = "env"`);
2. `packages/core/redact/rules.json` (produção; `RULES_SOURCE = "core"`);
3. `packages/contracts/redact/rules.v0.example.json` (com `cargo:warning`; `RULES_SOURCE = "example"`).

O arquivo passa por um **parse estrito** (`src/schema.rs`), equivalente ao `RedactRulesFileSchema` (zod):

- campos obrigatórios, sem campos desconhecidos;
- tipos e limites, com comprimentos em unidades UTF-16 como o zod;
- `marker_types` fechado;
- grupos nomeados existentes;
- literais minúsculos quando `case_insensitive`;
- a primeira visão é `raw`;
- porte linha a linha de `findRegexSubsetViolations`.

Ele também prova que cada padrão compila no crate `regex` e não casa a string vazia. Qualquer problema **falha o
build**. A única diferença deliberada é que números JSON com ponto (`4.0`) são recusados, para que a forma canônica não
mude entre `serde_json` e `JSON.stringify`.

`build.rs` grava em `OUT_DIR` três arquivos:

- `rules.json`: a forma canônica, com `serde_json` e mapas ordenados, igual byte a byte ao `canonicalJson` do TS;
- `rules.runtime.json`: as mesmas regras sem `tests`/`description`, que é o que o motor lê na partida;
- `meta.rs`: as constantes.

## `REDACT_VERSION`

`REDACT_VERSION = "<catalog_version>+<sha256(forma canônica)[0..12]>"` (SR-067). O SHA-256 é escrito à mão em
`src/sha256.rs`, para o build não depender do Node. Mudar qualquer campo do arquivo muda a versão: há um teste
unitário e a prova com dois builds no relatório.

Constantes públicas: `REDACT_VERSION`, `RULES_SOURCE`, `CATALOG_VERSION`, `RULES_SHA256`, `RULES_JSON`,
`MAX_INPUT_BYTES` (`fail_closed.max_input_bytes`).

## API

| Item | O que faz |
|---|---|
| `redact_text(&str, Duration) -> Result<String, RedactFailure>` | mascara um texto dentro do orçamento |
| `redact_event(Value, Duration) -> Result<Value, RedactFailure>` | walker + passada final (SR-053) |
| `FailReason` / `RedactFailure { reason, bytes }` | falha fechada (SR-061); o chamador grava só metadados |
| `fail_closed_payload(&RedactFailure)` / `fail_closed_text()` | `{"redact_falhou":true,"motivo":…,"tamanho":…}` / `[REDACTED:falha_redact]` |
| `register_known_secret(valor, tipo) -> bool` / `clear_known_secrets()` | SR-060: só em memória, ≥ 12 caracteres, todas as codificações |
| `marker(tipo)`, `stats()` | marcador; contadores (`walker_misses`, `fail_closed`, regras compiladas, acertos por id) |

## Mapa contrato → módulo

| Contrato / requisito | Módulo |
|---|---|
| §3 formato, §5 subconjunto, §9 validação | `src/schema.rs` (build e testes) |
| §8 forma canônica, SR-067 | `build.rs`, `src/sha256.rs` |
| modelo em runtime, compilação sob demanda, projeção ASCII | `src/rules.rs` |
| §3 `views` com mapa de offsets (SR-054) | `src/views.rs` |
| codificações, base64, entropia (SR-059) | `src/codec.rs` |
| §6 semântica: prioridades, pós-filtros, substituição no original, `nao_localizado`, continuação, ponto fixo | `src/engine.rs` |
| walker, imagens (SR-053, SR-063) | `src/walker.rs` |
| falha fechada, segredos conhecidos, pré-compilação paralela | `src/lib.rs` |

## Semântica (igual à do TS)

### Uma passada

Todas as visões são construídas a partir do **mesmo** texto da passada, na ordem do arquivo:

- `raw`;
- `json_unescape` (níveis 1..depth);
- `clean`: remove ANSI CSI/OSC e invisíveis; NBSP e U+202F viram espaço; CRLF vira LF; aplica NFKC;
- `percent_decode` (url e form);
- `base64`.

Em cada visão:

- marcadores já presentes contam como trechos aceitos (SR-056);
- depois vêm os segredos conhecidos;
- depois as regras, por `priority` decrescente (empate: ordem do arquivo), só as cujo literal ocorre na visão;
- em cada regra, casamentos *leftmost-first* sem sobreposição e pós-filtros no `mask_group`;
- um casamento rejeitado é descartado sem nova busca dentro dele;
- por fim, as linhas de continuação (SR-059 b).

### Localização no original

Cada trecho aceito é levado de volta ao original pelo **mapa de offsets** da visão:

- um escape, `%XX`, ANSI ou invisível dentro do trecho é substituído junto;
- um invisível logo depois do fim do trecho fica de fora;
- em `base64`, o blob inteiro.

Uma visão NFKC que não pode ser mapada recorre à busca do valor nas suas codificações. Se ele não for achado,
`[REDACTED:nao_localizado]` (SR-054).

### Propagação

Cada valor com ≥ 12 caracteres é substituído onde quer que apareça: cru, JSON-escapado 1× e 2× e percent-encoded.

### Resolução final

Os trechos de todas as visões são resolvidos por prioridade. Um trecho que sobrepõe outro já aceito é descartado.

### Ponto fixo

Repete as passadas até a saída não mudar (no máximo 6). Se não estabilizar, `budget_exceeded`.

### Walker

O walker segue o do TS:

- valor mascarado junto com a chave (`"chave":"valor"`) quando a chave passa no pré-filtro;
- JSON em string reaberto até a profundidade 3 e reserializado como `JSON.stringify` (ordem de chaves JS e
  `Number#toString`);
- colisão de chave vira `"<chave> (2)"`;
- `__proto__`, `constructor` e `prototype` são descartados;
- profundidade ≥ 64 dá `too_large`;
- a passada final usa só a visão `raw` mais os valores coletados.

O evento de saída tem as chaves de topo ordenadas (`serde_json` sem `preserve_order`).

## Custo de partida

O hook é um processo por evento, então cada evento compila as regras de que precisa. São três medidas:

1. **Sob demanda.** Só compilam as regras cujo literal ocorre no payload. A mediana nos 37 payloads reais é 1 regra.
2. **Projeção ASCII** (`src/rules.rs`). Todo padrão do subconjunto é escrito sobre ASCII, então ele roda em
   `regex::bytes` com `unicode(false)` sobre uma projeção do texto: 1 byte por code point, `0xFF` para não-ASCII,
   `K`/`ſ` → `k`/`s` nas regras sem caixa. Os resultados são os mesmos do `regex` Unicode (teste
   `projection_equals_unicode_regex`), com cerca de metade do tempo de compilação e da memória.
3. **Pré-compilação paralela.** Antes da varredura, as regras acionadas e as listas de exclusão (cada lista num
   `RegexSet`) compilam em até 8 threads.

O `observe-rules` do bench caiu de p95 interno 121 ms / 27 MB para 20 ms / 14 MB.

## Como rodar

```powershell
cd packages\hooks\native
cargo test -j 4 --release -p escritorio-redact -- --test-threads=1 --nocapture   # vetores, corpus (5 métricas), API, canônica × TS
cargo test -j 4 --release -p escritorio-redact -- --ignored --test-threads=1      # limites de tempo (máquina ociosa)
cargo clippy -j 4 -p escritorio-redact --release -- -D warnings
cargo run -j 4 --release -p escritorio-redact --example startup-cost -- 20        # custo de partida (processos novos)
node packages\hooks\scripts\redact-compare.mjs --build                            # na raiz: Rust × TS byte a byte
```

## Limitações

- **Surrogate solto**: um `String` Rust não o representa. O payload com `\ud800` é recusado pelo parse JSON do hook,
  que falha fechado, e o comparador o lista à parte.
- Contagem `{n,m}`: o Rust conta code points e o JS conta unidades UTF-16. Diverge só em caracteres astrais perto do
  limite (herdado do contrato §5).
- NFKC: o `unicode-normalization` 0.1.26 usa Unicode 18 e o Node 24 usa Unicode 17. Muda só em caracteres novos do
  Unicode 18.
- Os limites de tempo (SR-071 50 ms por regra, SR-062 200 ms) são testes `#[ignore]`: medidos numa máquina carregada,
  eles variam 2–3×. Os testes sempre ativos provam que todas as entradas adversariais terminam, porque o motor é
  linear, e imprimem os tempos.
- Entradas com milhares de casamentos reais de 1 KiB (`authorization=`×N) custam cerca de 80 µs por casamento, por
  causa da extração de grupos sobre `{8,1024}`. O custo é linear, não é ReDoS.
