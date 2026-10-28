# escritorio-redact

Motor de mascaramento (`redact`) do hook nativo (`escritorio-hook.exe observe`), dirigido pelo **arquivo de regras
compartilhado** com o TypeScript (`docs/contratos/redact-regras.md`, REC-06 do ADR-009). É uma biblioteca pura: não
faz I/O em runtime, e as regras entram no build. Ela dá a mesma saída que `packages/core/src/redact` (TS), byte a byte
em `redactText`, como provam o teste `tests/conformance.rs` e o comparador.

## Como as regras entram

`build.rs` procura o arquivo nesta ordem:

1. `ESCRITORIO_REDACT_RULES` (caminho absoluto; **só com a feature `test-rules`**, senão é ignorada com aviso;
   `RULES_SOURCE = "env"`);
2. `packages/core/redact/rules.json` (produção; `RULES_SOURCE = "core"`). Ausente → **o build falha** (SEC-029): não
   existe mais o exemplo v0 como reserva.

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

| Item                                                                   | O que faz                                                                                |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `redact_text(&str, Duration) -> Result<String, RedactFailure>`         | mascara um texto dentro do orçamento                                                     |
| `redact_event(Value, Duration) -> Result<Value, RedactFailure>`        | walker + passada final (SR-053)                                                          |
| `FailReason` / `RedactFailure { reason, bytes }`                       | falha fechada (SR-061); o chamador grava só metadados                                    |
| `fail_closed_payload(&RedactFailure)` / `fail_closed_text()`           | `{"redact_falhou":true,"motivo":…,"tamanho":…}` / `[REDACTED:falha_redact]`              |
| `register_known_secret(valor, tipo) -> bool` / `clear_known_secrets()` | SR-060: só em memória, ≥ 12 caracteres, todas as codificações                            |
| `marker(tipo)`, `stats()`                                              | marcador; contadores (`walker_misses`, `fail_closed`, regras compiladas, acertos por id) |

## Mapa contrato → módulo

| Contrato / requisito                                                                                                                                                                  | Módulo                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| §3 formato, §5 subconjunto, §9 validação                                                                                                                                              | `src/schema.rs` (build e testes) |
| §8 forma canônica, SR-067                                                                                                                                                             | `build.rs`, `src/sha256.rs`      |
| modelo em runtime, compilação sob demanda, projeção ASCII                                                                                                                             | `src/rules.rs`                   |
| §3 `views` com mapa de offsets (SR-054)                                                                                                                                               | `src/views.rs`                   |
| codificações, entropia (SR-059)                                                                                                                                                       | `src/codec.rs`                   |
| visão base64 (SEC-005): sequências, decodificação, UTF-8 com perda                                                                                                                    | `src/views.rs`                   |
| §6 semântica: prioridades, pós-filtros, substituição no original, `nao_localizado`, continuação, cauda (SEC-018), recorte e valor só de marcadores (SEC-004b), propagação, ponto fixo | `src/engine.rs`                  |
| limite de comprimento do casamento (`min_match_len`)                                                                                                                                  | `src/rules.rs`                   |
| walker, imagens (SR-053, SR-063)                                                                                                                                                      | `src/walker.rs`                  |
| exclusões por balde de comprimento (`clip_repetitions`)                                                                                                                               | `src/rules.rs`                   |
| falha fechada, segredos conhecidos, aquecimento em threads destacadas                                                                                                                 | `src/lib.rs`                     |

## Semântica (igual à do TS 1.1.4)

`src/engine.rs` é um porte da função `pass` de `packages/core/src/redact/engine.ts`. Em caso de dúvida, o TS manda.
Desde a O1-BE-02d.1, a passada tem **um único conjunto de trechos aceitos**, em coordenadas do texto da passada
(`Accepted`, sem sobreposição), e percorre as regras primeiro e as visões depois, como o TS. Antes ela detectava por
visão e resolvia por prioridade no fim.

### Uma passada

1. **Marcadores** `[REDACTED:<tipo>]` já presentes entram primeiro no conjunto como **marcadores protegidos** (SR-056):
   nunca são reescritos, nunca crescem nem são substituídos. Desde a 1.1.3 eles têm um estado só.
2. **Visões**, todas a partir do texto da passada, na ordem do arquivo, cada uma com o mapa de offsets de volta:
   - `raw`;
   - `json_unescape` (níveis 1..depth);
   - `clean`: remove ANSI CSI/OSC e invisíveis; NBSP e U+202F viram espaço; CRLF vira LF; aplica NFKC;
   - `percent_decode` (url e form).

   Uma visão com o mesmo texto de outra anterior é descartada.

3. **Segredos conhecidos** (SR-060) procurados em todas as visões; na `raw`, em todas as codificações (ver
   Propagação). Na passada final do `redact_event`, a 1.ª passada também procura os valores que o walker mascarou.
4. **Regras**, por `priority` decrescente (empate: ordem do arquivo). Cada regra passa por todas as visões, na
   ordem. Em cada visão:
   - pré-filtro de literal e de comprimento (abaixo);
   - casamentos _leftmost-first_ sem sobreposição, levados ao texto da passada pelo mapa;
   - antes dos pós-filtros, o teste `free`. O casamento segue se não se sobrepõe a nada, ou só a marcadores com
     parte do valor fora deles, ou só a marcadores, trechos de busca de valor (1.1.4) e trechos da mesma regra
     vindos de outra visão;
   - **valor só de marcadores (SEC-004b, 1.1.3):** se ele se sobrepõe só a marcadores e o resto do valor é só
     `KEPT` (espaço, tab, CR, LF, `,;.:)]}>'"` e `@`), a regra toma os marcadores como o valor inteiro. Nada é
     mascarado e o casamento é descartado, mas o fim dele vira uma **âncora** de linha de continuação. Isso **não
     protege nada**: os marcadores não mudam, e um casamento posterior sobre eles é recortado como qualquer outro;
   - pós-filtros no `mask_group` (entropia, exclusões de identificador e de referência);
   - um casamento rejeitado é descartado sem nova busca dentro dele.
5. **Linhas de continuação** (SR-059 b): primeiro depois das âncoras, depois de cada detecção, numa lista que cresce
   enquanto é percorrida. A linha precisa de CR opcional + LF logo após o valor, recuo de 1–64 brancos e um token
   `[A-Za-z0-9+/=_-]` de `entropy.min_length`–512 caracteres que termina a linha.
6. **base64 (SEC-005)**, sobre o texto da passada (`views::find_base64_sequences`):
   - sequências de `[A-Za-z0-9+/_-]` mais até dois `=`, com ≥ `min_length`;
   - uma sequência que os trechos aceitos cobrem **inteira** não é decodificada nem contada; a coberta em parte
     (1.1.4, CORR-04) segue como as outras e, mascarada, absorve os trechos de dentro dela;
   - as `max_sequences` (64) primeiras são decodificadas (até `max_decoded_bytes`, os dois alfabetos, UTF-8 com perda:
     cada byte inválido vira um U+FFFD, que não é imprimível). Se ≥ `min_printable_permille` for imprimível, o texto
     é reescaneado (segredos conhecidos, depois as regras por prioridade). Um acerto mascara a sequência inteira com
     o tipo dele;
   - sem acerto, e com `floor(caracteres·6/8) > max_decoded_bytes` (só a primeira janela foi vista): a sequência
     inteira vira `[REDACTED:base64_nao_examinado]`;
   - da 65.ª em diante: amostra de `min(max_decoded_bytes, 768)` bytes. Se for imprimível, vira
     `base64_nao_examinado` sem reescanear;
   - só um nível (o `levels` do arquivo é validado, mas o TS não o usa).
7. **Propagação**: ver abaixo.
8. **Saída**: os trechos aceitos (menos os marcadores) viram `[REDACTED:<tipo>]`.

### Aceitar um trecho (`accept`)

- **Inteiro**, se não se sobrepõe a nada.
- **Recorte (SEC-004b)**, se ele se sobrepõe só a marcadores. Cada pedaço livre do valor vira um trecho próprio, do
  mesmo tipo e regra: antes, entre ou depois dos marcadores. O marcador fica. Só fica sem máscara o pedaço feito só
  de `KEPT`; não há outra isenção.
- **Crescimento**, se ele se sobrepõe só a trechos da mesma regra vindos de outra visão e os cobre (um token partido
  por um invisível ou escape naquela visão): a união fica.
- **Absorção (1.1.4, CORR-04)**, se ele se sobrepõe só a trechos que não são marcadores e é de busca de valor
  (segredo conhecido, valor do walker, propagação) ou de base64 inteiro, ou se todos os sobrepostos são de busca de
  valor: a união de todos substitui os sobrepostos (`Pass::absorb`). O rótulo é o do trecho novo quando ele cobre
  todos, senão o do primeiro sobreposto. Um trecho que não acrescenta posição nenhuma continua rejeitado.
- **Cauda (SEC-018)**, para regras de kind `jwt` ou `header`. Ao aceitar o trecho inteiro, a máscara se estende
  sobre os `[A-Za-z0-9+/=_.~-]` seguintes do texto da passada, até a primeira posição já coberta. Assim o fim de um
  JWT com payload > 8 KiB (regra `jwt_long_payload`) ou de um `Bearer` > 1 024 nunca fica exposto. Depois, enquanto
  um marcador começar exatamente no fim da cauda, os caracteres de cauda após ele viram mais um trecho (o marcador
  fica) e a cauda segue. Um pedaço só de `KEPT` (na prática, um `.` final) fica sem máscara e encerra a cauda, a não
  ser que outro marcador comece logo depois dele. A detecção guarda o valor **casado**, sem a cauda.
- **Rejeitado** em qualquer outro caso.

Mapa de offsets:

- um escape, `%XX`, ANSI ou invisível dentro do trecho é substituído junto;
- um invisível logo depois do fim fica de fora.

Uma visão NFKC que não pode ser mapeada (só Rust) procura o valor nas suas codificações no texto da passada. Se ele
não for achado, sai `[REDACTED:nao_localizado]` (SR-054).

### Propagação

Cada valor detectado com ≥ 12 code points é procurado de novo em todas as visões e mascarado onde mais aparecer, desde
que tenha **≤ 4 096 unidades UTF-16** (`MAX_PROPAGATED_UNITS`). Valor mais longo não é propagado nem coletado para a
passada final.

- Na `raw`, o valor é procurado nas codificações do `encodingsOf` do TS: cru, JSON-escapado 1× e 2×,
  `encodeURIComponent` com hex maiúsculo e minúsculo e, com ≥ 16 caracteres, o base64 padrão e url dos primeiros
  `floor(n/3)·3` bytes.
- Nas outras visões, só cru.
- Um valor que pegou cauda reaplica a cauda em cada ocorrência.

### Ponto fixo

Repete as passadas até a saída não mudar (no máximo 6). Se não estabilizar, `budget_exceeded`. A passada é função pura
do texto: um marcador nosso e um forjado são tratados igual, e por isso `redact(redact(x)) == redact(x)`.

### Walker

O walker segue o do TS:

- valor mascarado junto com a chave (`"chave":"valor"`) quando a chave passa no pré-filtro;
- JSON em string reaberto até a profundidade 3 e reserializado como `JSON.stringify` (ordem de chaves JS e
  `Number#toString`);
- colisão de chave vira `"<chave> (2)"`;
- `__proto__`, `constructor` e `prototype` são descartados;
- profundidade ≥ 64 dá `too_large`;
- passada final (`raw_only`, `jsonFinal` do TS):
  - só a visão `raw`, mais o base64;
  - os valores coletados entram como segredos conhecidos de tipo `conhecido`, só na 1.ª passada;
  - cauda só dentro do literal do trecho (1.1.4; antes, sem cauda);
  - todo trecho é ajustado a **uma** string do JSON serializado, com escapes inteiros (`Layout::fit`, 1.1.4); um
    valor exato (busca de valor) sobre número, `true`, `false` ou `null` dá `Fail::Exception` (o evento
    falha fechado) em vez de ser descartado em silêncio; um casamento de regra ali é artefato da serialização e
    é descartado.

O evento de saída tem as chaves de topo ordenadas (`serde_json` sem `preserve_order`).

### Pré-filtro de comprimento (O1-BE-02d.1)

`rules::min_match_len` calcula, a partir do padrão, um limite inferior conservador do tamanho de qualquer casamento,
em code points. Exemplo: `jwt_long_payload` precisa de ≥ 8 115. Uma visão com menos **bytes** que isso não compila a
regra nem a roda.

- O resultado não muda, porque bytes ≥ code points.
- Construção que o lexer não modela dá limite 0, ou seja, sem filtro.
- O walker continua usando só o literal (`hasLiteral` do TS) para decidir se mascara chave e valor juntos.
- O teste `min_match_len_is_a_lower_bound` confere o limite contra todos os casamentos dos vetores do catálogo.

## Custo de partida

O hook é um processo por evento, então cada evento compila as regex de que precisa. São quatro medidas:

1. **Sob demanda.** Só compilam as regras cujo literal ocorre no payload. A mediana nos 37 payloads reais é 1 regra.
2. **Projeção ASCII** (`src/rules.rs`). Todo padrão do subconjunto é escrito sobre ASCII, então ele roda em
   `regex::bytes` com `unicode(false)` sobre uma projeção do texto: 1 byte por code point, `0xFF` para não-ASCII,
   `K`/`ſ` → `k`/`s` nas regras sem caixa. Os resultados são os mesmos do `regex` Unicode (teste
   `projection_equals_unicode_regex`), com cerca de metade do tempo de compilação e da memória.
3. **Exclusões por balde de comprimento** (`ExclusionList`, `src/rules.rs`). Cada lista de exclusão é um `RegexSet`,
   e o `{0,1023}` de `path_value`/`kv_pair` fazia a lista de referência custar 3,5–11 ms numa compilação. Um casamento
   nunca é mais longo que o texto, então o candidato de L code points é testado por um conjunto cujos `{n,m}` foram
   recortados para `{n, max(n, min(m, B))}`, com B ≥ L e B ∈ {64, 256, 1024} (acima disso, os padrões originais).
   **Por que é exato:** cada iteração de uma repetição cujo corpo não é anulável consome ≥ 1 code point, e nenhum
   casamento num texto de L ≤ B code points itera mais que B vezes. O recorte (`clip_repetitions`) só toca repetições
   cujo corpo ele prova não anulável (literal, escape, classe ou grupo com todo ramo consumindo). Construções que ele
   não modela, como `\d`, flags, classes aninhadas ou chave solta, deixam o padrão como está. Cada conjunto é montado
   no primeiro uso; um candidato usa o menor conjunto **já montado** com B ≥ L, e só monta o do seu balde se não
   houver nenhum. O teste `clipped_exclusions_equal_original` compara, padrão a padrão, o conjunto recortado de cada
   balde ≥ L com o original. Ele cobre os vetores do arquivo, todos os candidatos que o motor gera no corpus e nos
   37 payloads reais (só comprimentos e ids nas mensagens) e entradas nas bordas B−1, B e B+1. Resultado: 0
   divergências.
4. **Aquecimento em threads destacadas** (`precompile`, `src/lib.rs`). Antes da varredura, a mesma pré-filtragem
   por literais estima o trabalho: as regras acionadas mais o conjunto do primeiro balde de cada lista de exclusão
   que elas usam. Com esse trabalho, decide quantas threads compensam: mais uma thread só entra enquanto o ganho dela,
   `trabalho / (k(k+1))`, supera os ~250 µs de criação. O teto é **4 threads**, a da varredura incluída.
   - As threads compilam o mais caro primeiro, e a varredura começa na hora.
   - Os `OnceLock` fazem a varredura esperar só pela regex que ainda está sendo montada, ou montá-la ela mesma, então
     o resultado não muda.
   - Pouco trabalho fica sob demanda. É o caso da maioria dos eventos reais, com uma regra barata.
   - Aquecimento em série perdeu nas medições: é o mesmo trabalho que o sob demanda, só que antes. Por isso não é um
     modo. `set_warm_up_threads` (`#[doc(hidden)]`) existe só para o bench; o hook nunca lê variável de ambiente.

Medido em 2026-10-28 com `startup-cost` e 40 processos por configuração, intercalados. A máquina estava em uso
(CPU 19–43 %, processo vazio p50 19 ms). Redact interno p50 / p95 em ms:

| Payload            | Desligado   | Até 4 threads (padrão) | Até 8 threads |
| ------------------ | ----------- | ---------------------- | ------------- |
| `observe-rules`    | 10,3 / 16,2 | 5,6 / 8,8              | 5,6 / 7,1     |
| PostToolUse 64 KiB | 13,4 / 19,4 | 8,1 / 12,1             | 9,6 / 14,4    |

Nos 37 payloads reais, o padrão deu p50 1,3 / p95 4,1 ms. O histórico e a comparação com a versão anterior estão no
relatório O1-BE-02b.2. No 64 KiB, o piso é a própria varredura (walker e passada final, cada um até o ponto fixo):
2,9 ms com tudo compilado no mesmo processo e 4–5 ms num processo novo.

**O1-BE-02d.1 (motor 1.1.3).** A passada nova, com conjunto único e regras primeiro, foi medida contra o binário
anterior, intercalada processo a processo na mesma sessão. O resultado ficou igual dentro do ruído. Em interno p50 /
p95, depois × antes: `observe-rules` 5,8 / 9,3 × 5,7 / 11,9 ms e 64 KiB 8,5 / 14,0 × 8,6 / 13,4 ms. Os números estão
no relatório O1-BE-02d.1.

A regra `jwt_long_payload` (`{8100,8192}`) custa 4–11 ms para compilar num processo novo. Todo texto com `eyJ` aciona
o literal dela, e o pré-filtro de comprimento evita essa compilação em todo texto com menos de 8 115 bytes. Num
payload com um `Bearer` JWT comum, são 13 regras compiladas em vez de 14, e o interno vai de 10,2 / 18,3 para
9,5 / 14,1 ms.

## Como rodar

Na pasta `packages\hooks\native`:

```powershell
cargo test -j 4 --release -p escritorio-redact -- --nocapture                       # vetores, corpus (5 métricas), recorte, API, canônica × TS, conformidade
cargo test -j 4 --release -p escritorio-redact --test conformance -- --nocapture    # conformidade byte a byte com o TS (conformidade.jsonl)
cargo test -j 4 --release -p escritorio-redact --test corpus -- --nocapture         # corpus + regressao.jsonl (SR-068)
cargo test -j 4 --release -p escritorio-redact -- --ignored --test-threads=1        # limites de tempo SR-071/SR-062 (máquina ociosa)
cargo clippy -j 4 --release -p escritorio-redact --all-targets -- -D warnings
cargo run -j 4 --release -p escritorio-redact --example startup-cost -- 40          # custo de partida e política do aquecimento
```

O teste de conformidade lê `packages/core/src/redact/__fixtures__/conformidade.jsonl`, que o `packages/core` gera com
`REDACT_WRITE_CONFORMANCE=1`. Primeiro ele confere se a linha `meta.redact_version` é igual ao `REDACT_VERSION` deste
build: vetores de outra versão das regras falham com essa mensagem, sem listar centenas de diferenças. Depois exige
`redact_text(input) == output` em todos os casos. Só `borda:surrogate_solto` fica de fora, porque não é representável
em `String`. As mensagens trazem só ids.

Na raiz do repositório, o comparador Rust × TS byte a byte (`--build` recompila o `redact-cli`):

```powershell
node packages\hooks\scripts\redact-compare.mjs --build
```

`ESCRITORIO_REDACT_RULES=<caminho absoluto>` troca o arquivo de regras **só em build de teste**, com
`cargo test -p escritorio-redact --features test-rules`; o `build.rs` o lê e o `RULES_SOURCE` vira `env`. Sem a feature
(todo build de produção) a variável é ignorada com `cargo:warning` (SEC-029). Nunca é lida em runtime.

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
- **Diferenças latentes com o TS**, que nenhum vetor, corpus ou evento do comparador exercita hoje (O1-BE-02d.1):
  - as visões `clean` e `percent_decode` partem do texto da passada; no TS, cada visão parte da anterior
    (`raw → json → clean → percent`);
  - o Rust tem a variante `form` do `percent_decode` (`+` vira espaço), que o TS não tem;
  - o NFKC do Rust compõe entre code points; o do TS é por code point;
  - o TS falha fechado (`budget_exceeded`) acima de 16 384 detecções numa passada (`MAX_SPANS_PER_PASS`), e o Rust
    não tem esse teto;
  - segredos conhecidos, ordem de busca: **fechada na 1.1.4**, os dois procuram o mais longo primeiro (pontos de
    código, empate na ordem de registro). Sobra: registrar de novo o mesmo valor com outro tipo troca o tipo no TS e
    mantém o primeiro no Rust (só o rótulo).

  Fechar essas diferenças é alinhar as visões ao TS, numa tarefa própria, com vetores novos.
