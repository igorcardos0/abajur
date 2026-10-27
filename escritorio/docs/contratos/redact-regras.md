# Arquivo de regras do `redact` (compartilhado entre o hook Rust e o TypeScript)

| Versão | Data | Status | Dono | Código |
|---|---|---|---|---|
| v0 (`format_version: 1`, `catalog_version: 0.1.0`) | 2026-10-27 | **proposta v0 — implementação completa na O1** (O1-BE-02) | lead-backend (redact em `packages/core` e no hook nativo); revisão obrigatória do lead-seguranca em toda mudança de regra | `packages/contracts/src/redact-rules.ts`, `packages/contracts/redact/rules.v0.example.json`, prova Rust em `tests/fixtures/spike/redact-compat/` |

## Changelog
- **v0 (2026-10-27, O0-BE-01.3)** — proposta inicial (REC-06 do ADR-009). Define onde o arquivo vive, o formato
  (`format_version: 1`), o subconjunto de regex comum aos dois motores, a forma canônica que alimenta o
  `REDACT_VERSION` (SR-067), a validação e o custo de partida no hook. Exemplo com 12 regras (uma ou mais de cada tipo),
  8 exclusões de identificador e 9 de referência, todas com vetores sintéticos. **Provado**: o mesmo arquivo dá as
  mesmas substrings casadas no crate `regex` 1.13.1 e no `RegExp` do Node 24 (flag `u`) em 29 padrões × 701 entradas, e
  a forma canônica é idêntica byte a byte (seção 10). O motor completo (visões, prioridades, walker, passada final) é da O1.

## 1. Por que um arquivo de regras
O `redact` roda **no hook nativo antes de gravar o spool** e é **reaplicado no ingestor** (REC-06, SR-052). O hook é
Rust; o ingestor e o resto do app são TypeScript. Duas listas de regex mantidas à mão em duas linguagens divergem. Por
isso as regras são **dados** num único arquivo JSON, lido pelos dois lados, e os dois passam pelo mesmo corpus
(`docs/seguranca/corpus-segredos.md`, SR-068) com o mesmo resultado.

## 2. Onde vive e quem é dono
| Item | Proposta |
|---|---|
| Arquivo de produção | `packages/contracts/redact/rules.json` (criado na O1 a partir do exemplo v0). Um único arquivo por versão do app |
| Exemplo desta proposta | `packages/contracts/redact/rules.v0.example.json` (vetores sintéticos; **não** é o catálogo de produção) |
| Schema e forma canônica | `packages/contracts/src/redact-rules.ts` (zod, puro, sem I/O), reexportado por `@escritorio/contracts` |
| Consumo no Rust | `include_str!` do arquivo no binário do hook (`packages/hooks/native/`), parse com `serde_json` na partida; o hash do arquivo entra no manifesto do binário (SR-008) |
| Consumo no TS | `packages/core/redact` importa o JSON (`import rules from '…/rules.json' with { type: 'json' }` ou leitura no build) e valida com `RedactRulesFileSchema` na carga |
| Dono | lead-backend (`packages/core`, `packages/hooks/native`, `packages/contracts`) |
| Revisão | lead-seguranca aprova toda mudança de regra (corpus, SR-072); a mudança e o caso de regressão entram no mesmo commit |
| Mudança de regra | sobe `catalog_version` (semver) e, por consequência, o `REDACT_VERSION`; dispara o reprocessamento da O1 (REC-23) |

## 3. Formato do arquivo (`format_version: 1`)
JSON UTF-8, **sem campos opcionais nem valores padrão** (todo campo é explícito; isso garante que a forma canônica seja a
mesma nos dois lados) e **só números inteiros** (limiares de entropia em milibits). Objetos estritos: campo desconhecido
reprova o arquivo.

| Campo | Tipo | Regra / requisito |
|---|---|---|
| `format_version` | `1` | muda só se o formato mudar de forma incompatível |
| `catalog_version` | semver `X.Y.Z` | versão do catálogo; base do `REDACT_VERSION` (seção 8) |
| `marker` | `{ prefix: "[REDACTED:", suffix: "]", type_pattern: "^[a-z0-9_]{1,40}$" }` | marcador do threat model §4.13 |
| `marker_types` | lista fechada de tipos `[a-z0-9_]{1,40}` | toda regra usa um tipo desta lista; inclui `conhecido` (SR-060), `nao_localizado` (SR-054) e `falha_redact` (SR-061) |
| `fail_closed` | `{ marker_type, max_input_bytes, reasons[] }` | SR-061: exceção, orçamento estourado, entrada > 8 MiB ou linha de spool inválida → payload `{"redact_falhou": true, "motivo": …, "tamanho": …}` e texto `[REDACTED:falha_redact]` |
| `not_located_marker_type` | tipo | SR-054: valor detectado numa visão normalizada que não pode ser localizado no original → a string inteira vira `[REDACTED:nao_localizado]` |
| `views` | lista ordenada (a primeira é `raw`) | SR-054: `raw`; `json_unescape` (`depth` 1–3); `clean` (remove ANSI CSI/OSC, invisíveis U+200B–U+200D, U+2060, U+FEFF, U+00AD; U+00A0 e U+202F viram espaço; NFKC; CRLF→LF); `percent_decode` (url, userinfo, form); `base64` (sequências ≥ 24 que decodificam para ≥ 900‰ imprimível; ≤ 64 sequências, ≤ 16 KiB, 1 nível) |
| `keywords.assignment_suffixes` | lista | SR-058: o **último segmento** do nome (snake, kebab, camel; sem caixa) |
| `keywords.headers` | lista | SR-058: `authorization`, `proxy-authorization`, `x-api-key`, `x-auth-token`, `cookie` |
| `entropy` | `{ min_length, min_millibits_per_char, after_keyword_max_chars, continuation_line }` | SR-059: ≥ 20 caracteres, ≥ 4000 milibits/caractere (4,0 bits), até 32 caracteres depois da palavra-chave, linha de continuação |
| `identifier_exclusions` | lista de `{ id, description, pattern, tests }` | SR-059: hex 7–64, UUID, ULID, `sha512-`, `sha256:`, `toolu_`, `msg_`, `req_` — nunca mascarados pela entropia |
| `reference_exclusions` | idem | SR-058: `$X`, `${X}`, `${{ … }}`, `%X%`, `$env:X`, `process.env.X`, `os.environ[…]`, `<placeholder>` e o **próprio marcador** (idempotência, SR-056) |
| `rules` | lista de regras (seção 4) | ≥ 1 |

## 4. Regra
| Campo | Tipo | Significado |
|---|---|---|
| `id` | `[a-z][a-z0-9_]{1,63}`, estável | nunca reutilizado; aparece na métrica de qual regra mascarou e no relatório do corpus (só id, nunca valor) |
| `kind` | `prefix` \| `format` \| `assignment` \| `pem_block` \| `jwt` \| `url_userinfo` \| `header` \| `entropy` | tipo (tabela abaixo) |
| `description` | texto PT-BR | |
| `pattern` | regex do subconjunto comum (seção 5) | com grupos nomeados |
| `case_insensitive` | booleano | **flag no campo**, nunca `(?i)` no padrão; JS usa `i`, Rust `RegexBuilder::case_insensitive(true)` |
| `mask_group` | nome de grupo | trecho substituído por `[REDACTED:<marker_type>]` |
| `preserve_groups` | nomes de grupo | contexto que fica (nome da variável, operador e aspas, `Bearer `, esquema/usuário/host da URL) — SR-055 |
| `marker_type` | tipo da lista fechada | |
| `priority` | inteiro 0–1000 | maior primeiro; um trecho de regra de prioridade menor que **sobrepõe** um já mascarado é descartado; empate: ordem no arquivo |
| `literals` | lista de literais (minúsculos se `case_insensitive`) | pré-filtro: a regra só roda (e, no Rust, só é **compilada**) se um literal ocorre na visão; todo positivo contém um literal (testado) |
| `entropy_filter` | booleano | aplica `entropy` ao trecho do `mask_group` (obrigatório em `kind: entropy`) |
| `identifier_exclusions` / `reference_exclusions` | booleanos | aplica as listas ao trecho do `mask_group` (casamento inteiro) |
| `tests.positive[]` | `{ input, masked[], preserved[] }` | sintéticos e obviamente falsos (`EXEMPLOFALSO…`); `masked` = trechos exatos capturados pelo `mask_group`, em ordem |
| `tests.negative[]` | textos | a regra sozinha não altera nada |
| `tests.corpus_refs[]` | `P-NNN` / `N-NNN` | casos do corpus que a regra deve cobrir (ou não tocar); **nenhum valor do corpus é copiado** |

| `kind` | O que casa | Exemplo v0 (id) | Requisito |
|---|---|---|---|
| `prefix` | prefixo fixo + alfabeto e tamanho | `github_token`, `anthropic_api_key`, `openai_api_key`, `slack_token` | SR-057 |
| `format` | formato sem prefixo textual livre | `aws_access_key_id` (`AKIA`/`ASIA`/`ABIA`/`ACCA` + 16 de `[A-Z2-7]`) | SR-057 |
| `assignment` | `N=v`, `N: v`, `"N": "v"`, `$env:N = "v"`, `Password=v;` com palavra-chave como último segmento | `assignment_keyword` | SR-058 |
| `pem_block` | bloco `-----BEGIN … PRIVATE KEY-----` até `END` (LF, CRLF ou `\n` literal) → **um** marcador | `private_key_pem` | SR-055, SR-057 |
| `jwt` | 3 partes `eyJ….eyJ….…` → o token inteiro | `jwt` | SR-055, SR-057 |
| `url_userinfo` | `esquema://usuario:senha@host` → só a senha | `url_userinfo` | SR-055, SR-057 |
| `header` | `Authorization`/`Proxy-Authorization` (esquema fica), `X-Api-Key`, `X-Auth-Token` | `authorization_header`, `api_key_header` | SR-058 |
| `entropy` | token opaco de alta entropia perto de palavra-chave, com exclusões de identificador | `entropy_near_keyword` | SR-059 |

Regras por prefixo/formato **não validam checksum** (recall primeiro, SR-057).

## 5. Subconjunto de regex comum aos dois motores
Motores: Rust `regex` (autômato, linear, sem lookaround/backreference) e JS `RegExp` com a flag **`u`** (backtracking).
O verificador é `findRegexSubsetViolations(pattern)` em `redact-rules.ts`; o schema reprova o arquivo com qualquer
violação, e o teste `redact-rules.test.ts` cobre 33 padrões proibidos e 6 permitidos.

| Proibido | Código | Por quê |
|---|---|---|
| `(?=` `(?!` `(?<=` `(?<!` | `lookaround` | o Rust não tem; e no JS é fonte de backtracking |
| `\1`, `\k<nome>` | `backreference` | o Rust não tem |
| `\w` `\d` `\s` (e maiúsculas), também dentro de `[…]` | `shorthand_class` | no Rust são Unicode (`\d` casa dígitos árabes, `\s` casa U+0085…), no JS com `u` são ASCII (`\s` inclui U+FEFF e U+2028/2029 mas não U+0085): semântica diferente. Use classes explícitas (`[0-9]`, `[ \t]`) |
| `\b` `\B` | `word_boundary` | Unicode no Rust, ASCII no JS. Use um grupo de borda (`(?<lead>^\|[^A-Za-z0-9_])`) e preserve-o |
| `\p{…}` `\P{…}` | `unicode_property` | nomes e versão do Unicode diferem entre os motores |
| `.` | `dot` | no JS não casa `\r`, `\n`, U+2028, U+2029; no Rust só exclui `\n`. Use `[^\r\n]` |
| `*`, `+`, `{n,}` | `unbounded_quantifier` | SR-062: toda repetição tem limite superior (o JS faz backtracking) |
| `{n,m}` com `m` > 16384 | `quantifier_too_large` | o NFA do Rust cresce com o limite (seção 10) |
| quantificador com máximo > 1 sobre grupo que já contém quantificador | `nested_quantifier` | backtracking exponencial no JS (SR-062). `(?:…{2,10} )?` é permitido (máximo 1) |
| quantificador com máximo > 1 sobre grupo com `\|` (inclusive aninhado) | `quantified_alternation` | alternância sobreposta sob repetição (SR-062) |
| `(?i)`, `(?m)`, `(?s)`, `(?x)`, `(?i:…)` | `inline_flags` | flags só pelos campos; `m`/`s` mudam `^ $ .` de forma diferente nos dois motores |
| `(…)` sem nome | `unnamed_group` | grupos só nomeados `(?<nome>…)` ou não capturantes `(?:…)` |
| `(?P<nome>…)` | `python_named_group` | o JS não aceita |
| escape fora de `\\ \. \* \+ \? \( \) \[ \] \{ \} \| \^ \$`, `\t \n \r`, `\xHH`, `\uHHHH` (e `\-` só em classe) | `escape_not_allowed` | o JS com `u` recusa escapes de identidade (ex.: `\/`, `\-` fora de classe); evita depender de regras de escape do Rust |
| `{` ou `}` soltos | `literal_brace` | erro de sintaxe no JS com `u`; escape `\{` |
| `[` dentro de classe, `[[:alpha:]]` | `nested_class` | o Rust interpreta classes aninhadas e POSIX; o JS não |
| `&&`, `--`, `~~` dentro de classe | `class_set_operation` | operações de conjunto no Rust, literais no JS |
| `]` logo após `[` ou `[^`; `[]`, `[^]` | `ambiguous_class_bracket` / `empty_class` | `[]a]` é uma classe no Rust e classe vazia + `a]` no JS; `[^]` é "qualquer" no JS e erro no Rust |

Regras de escrita (lint de desenho, além do verificador):
- **Grupo de borda com o complemento da classe do token**: `(?<lead>^|[^A-Za-z0-9_])(?<secret>ghp_[A-Za-z0-9]{36,255})`.
  Assim uma tentativa só começa depois de um caractere que não é do token, e cada sequência é varrida por **uma**
  tentativa: o custo no JS fica linear mesmo com entrada adversarial (`eyJ`×N, prefixo repetido).
- Classes do corpo de um bloco excluem o caractere que abre o próximo bloco (o corpo PEM não aceita `-`), para a
  tentativa morrer no próximo `-----BEGIN `.
- O padrão não pode casar a string vazia (testado).
- Comparação entre motores: **pela substring casada** (casamento inteiro e cada grupo nomeado), nunca por offset — o
  Rust indexa bytes UTF-8 e o JS unidades UTF-16.
- `case_insensitive`: os dois usam case folding Unicode **simples**, então `K` (U+212A, sinal Kelvin) casa `k` e `ſ`
  (U+017F) casa `s` nos dois; `İ` (U+0130) não casa `i` em nenhum (provado pelas sondas da seção 10).

## 6. Semântica de aplicação (referência)
Para cada **visão** (seção 3), na ordem: para cada regra por `priority` decrescente cujo literal ocorre na visão:
1. casamentos não sobrepostos, da esquerda para a direita, semântica *leftmost-first* (igual nos dois motores: o Rust
   imita a preferência do backtracking, inclusive para quantificadores preguiçosos);
2. para cada casamento, o trecho do `mask_group` passa pelos pós-filtros declarados (entropia, exclusões de identificador
   e de referência). Um casamento rejeitado é descartado **sem nova busca dentro dele**;
3. trechos que sobrepõem um trecho já aceito de prioridade maior são descartados;
4. cada valor aceito é substituído **no original** em todas as codificações (crua, JSON-escapada 1× e 2×,
   percent-encoded, blob base64 inteiro); se não for localizado, `[REDACTED:nao_localizado]` (SR-054);
5. o marcador nunca casa (exclusão `marker`): `redact(redact(x)) === redact(x)` (SR-056).
Depois: walker sobre o objeto (chaves e valores, strings com JSON reabertas até a profundidade 3) e a passada final de
verificação sobre o serializado (threat model §4.13, SR-053). A função `applyRule` de `redact-rules.test.ts` é a
referência de **uma** regra (passos 1–2 e substituição); o motor completo é da O1.

## 7. Listas auxiliares
- **Palavras-chave (SR-058)**: `secret`, `token`, `password`, `passwd`, `pwd`, `pass`, `senha`, `api_key`, `apikey`,
  `access_key`, `private_key`, `client_secret`, `credentials`, `credential`, `auth`, `connection_string`; headers
  `authorization`, `proxy-authorization`, `x-api-key`, `x-auth-token`, `cookie`. Na regra `assignment_keyword` a
  alternância vem da lista, das mais longas para as mais curtas.
- **Exclusões de identificador (SR-059)** e **de referência (SR-058)**: padrões ancorados `^…$` aplicados ao trecho
  inteiro do `mask_group`, cada um com vetores `match`/`no_match` e `corpus_refs` (ex.: N-001 commit, N-028 id
  estrutural, N-032 marcador).
- **Entropia (SR-059)**: Shannon por caractere (código Unicode) ≥ `min_millibits_per_char / 1000` bits, comprimento ≥
  `min_length`; só complemento (regra de prioridade mínima) e nunca sobre identificador.
- **Visões normalizadas (SR-054)**: a O1 implementa as mesmas transformações nos dois lados. **Risco**: NFKC no Rust
  exige um crate (`unicode-normalization`) cuja versão do Unicode pode diferir da ICU do Node; a O1 fixa a versão e
  inclui casos de NFKC no teste de conformidade.
- **Falha fechada (SR-061)** e **não localizado (SR-054)**: tipos `falha_redact` e `nao_localizado` declarados no arquivo,
  para os dois lados usarem o mesmo texto.

## 8. `REDACT_VERSION` e forma canônica
`REDACT_VERSION = "<catalog_version>+<sha256(forma canônica)[0..12]>"` (SR-067), gravado em toda linha de spool e em todo
evento normalizado. Exemplo v0: `0.1.0+f5b0b5d9fcc6`.

Forma canônica = **JSON canônico RFC 8785 (JCS)** do arquivo validado: chaves ordenadas por unidade de código UTF-16, sem
espaços, strings escapadas como `JSON.stringify`, números como `Number#toString`. Restrições do formato que tornam a
implementação trivial e idêntica nos dois lados: chaves só ASCII (a ordem UTF-16 = ordem de bytes), **só inteiros** (sem
`4.0` × `4`), **sem valores padrão** (o objeto validado tem exatamente as chaves do arquivo). No TS:
`canonicalizeRedactRules(file)` (o hash fica em `packages/core`, O1). No Rust: `serde_json::to_string(&value)` com o
`Map` padrão (`BTreeMap`, sem `preserve_order`) produz os mesmos bytes — **provado** pelo comparador (seção 10).
Qualquer mudança de regra muda a versão (teste em `redact-rules.test.ts`).

## 9. Validação e o que cada implementação precisa fazer
1. **Schema**: `RedactRulesFileSchema` (zod) no TS; no Rust, parse estrito do mesmo formato na partida (campo
   desconhecido ou ausente → falha fechada do hook: não grava conteúdo, só metadados). O build do hook roda o mesmo
   schema sobre o arquivo antes do `include_str!`.
2. **Subconjunto**: `findRegexSubsetViolations` sem violações; cada padrão compila nos dois motores; nenhum casa vazio.
3. **Backtracking (SR-071)**: análise estática de todo padrão no lado JS — ferramenta a escolher e fixar na O1
   (candidata: `recheck`, versão verificada no npm na hora da instalação, com `minimumReleaseAge`) — e teste adversarial
   por regra com 1 MiB (`a`×N, `=`×N, `%`×N, `\`×N, `-----BEGIN `×N, `eyJ`×N, prefixo repetido) em ≤ 50 ms. Candidatas a
   pior caso no JS (medir primeiro na O1): `assignment_keyword` (valor de até 512 após cada palavra-chave) e
   `entropy_near_keyword` (intervalo preguiçoso de 32 × token de até 512).
4. **Vetores**: cada `positive` mascara exatamente `masked` e mantém `preserved`; cada `negative` fica intacto (TS:
   `redact-rules.test.ts`; Rust: os mesmos casamentos, provado pelo comparador).
5. **Conformidade no corpus (SR-068)**: as duas implementações rodam todo o corpus e o arquivo de regressão (SR-072) e
   **as saídas são comparadas entre si** (igualdade byte a byte de `redactText`, não só "passou/falhou"), além das cinco
   métricas de SR-068. O comparador de `tests/fixtures/spike/redact-compat/` é o embrião desse teste.
6. **Versão**: o binário do hook expõe o `REDACT_VERSION` embutido; o ingestor compara com o seu e reaplica quando
   diferente (SR-052, RX-30).

## 10. Prova de compatibilidade e custo de partida no hook
`node tests/fixtures/spike/redact-compat/compare.mjs` (crate em `tests/fixtures/spike/redact-compat/`, `regex` 1.13.1 +
`serde_json` 1.0.154, `CARGO_TARGET_DIR` fora do repositório). Saída real (2026-10-27):
```text
regras: 12 · exclusões: 17 · padrões comparados: 29
entradas comparadas: 701 (vetores + 21 sondas por padrão) · casamentos: 65
forma canônica igual: true · 17527 bytes · sha256 f5b0b5d9fcc6efa5e37b53a8f9df84dd29924407fd34dfe78757abf0d45b1391
REDACT_VERSION (exemplo): 0.1.0+f5b0b5d9fcc6
custo de partida (Rust, processo novo, N=30, 12 regras): parse p50 277 / p95 420 µs; compilar individuais p50 31488 / p95 41842 µs; RegexSet p50 28774 / p95 33816 µs; total interno p50 61755 / p95 71412 µs; processo inteiro p50 76557 / p95 88451 µs
custo de partida (Rust, processo novo, N=30, 48 regras): … compilar individuais p50 116467 / p95 186359 µs; RegexSet p50 123833 / p95 240845 µs …
compilação por regra (p50, µs): private_key_pem 9901 · jwt 6092 · url_userinfo 2751 · anthropic_api_key 382 · github_token 329 · aws_access_key_id 86 · slack_token 204 · openai_api_key 153 · authorization_header 3259 · api_key_header 3087 · assignment_keyword 3475 · entropy_near_keyword 1619
compilação sob demanda nos 37 payloads reais do spike: regras acionadas p50 0 / máx 3; custo estimado p50 0 / p95 5094 µs
RESULTADO: JS e Rust iguais em todos os padrões, vetores e sondas.
```
As sondas cobrem U+2028, `\r` solto, NBSP, sinal Kelvin, `ſ`, `İ`, fullwidth, emoji (astral), ANSI, BOM, 5.000
caracteres antes do token, dois tokens na mesma linha, `eyJ`×60, `-----BEGIN …`×20 e entrada vazia.

**Custo de partida.** O spike mediu +5 ms p95 para 40 regex simples. As regras reais custam muito mais: o NFA do crate
`regex` cresce com o limite das repetições e com classes Unicode (negadas ou com `case_insensitive`, que dobra `k`/`s`
para U+212A/U+017F). Medições com variantes do exemplo (compilação de todas, p50): limites como no exemplo ≈ 31–46 ms;
limites ≤ 512 ≈ 15 ms; ≤ 512 e sem `case_insensitive` ≈ 11 ms; ≤ 128 ≈ 8 ms. Um `RegexSet` com o catálogo inteiro custa
o mesmo que compilar tudo e **estoura o limite padrão de 10 MiB** do crate (precisou de `size_limit` maior). Recomendações
para a O1 (packages/hooks/native):
1. **Compilar sob demanda pelo pré-filtro de literais** (`literals`, busca com `memchr::memmem`/`str::contains`): cada
   processo do hook vê um único payload e, nos 37 payloads reais, a mediana é 0 regras acionadas (p95 ≈ 5 ms).
2. Limites: ≤ 1.024 nos tokens e headers; só o corpo PEM (16.384) e o payload do JWT (8.192) ficam grandes, e são as
   regras com literal mais raro (`-----BEGIN `, `eyJ`).
3. Evitar `case_insensitive` em regras com classe grande: o custo vem das classes, não da palavra-chave.
4. `RegexSet` não reduz a partida; só vale como triagem se muitas regras forem acionadas no mesmo payload.
5. Avaliar na O1 DFAs serializados no build (`regex-automata`, desserialização sem custo de compilação) para as regras
   caras, com os grupos resolvidos só no trecho casado.
6. Orçamento: o `observe` de hoje custa p95 65 ms por processo (piso do SO ≈ 57 ms); o `redact` no hook deve somar
   ≤ 10 ms p95 no catálogo final (medir no binário de produção, `tests/perf/hooks`).

## 11. Riscos e pendências
- **Gitleaks**: os vetores sintéticos com formato real (`ghp_EXEMPLOFALSO…`, `AKIAEXEMPLOFALSO2345`, PEM) podem disparar o
  scanner do repositório. Pedido ao lead-seguranca: allowlist **por caminho** para `packages/contracts/redact/*.example.json`
  (mesma política do corpus).
- Pior caso de backtracking no JS das regras `assignment_keyword` e `entropy_near_keyword` ainda não medido (SR-071, O1).
- NFKC e base64/percent-decode precisam de implementação idêntica nos dois lados (seção 7); a conformidade no corpus
  (seção 9, item 5) é o que prova.
- O exemplo v0 cobre os tipos, não o catálogo mínimo de SR-057 (faltam Stripe, Google, GitLab, npm, Azure, Telegram,
  Slack webhook…): a O1 completa o catálogo e roda o corpus inteiro.
