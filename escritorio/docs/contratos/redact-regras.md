# Arquivo de regras do `redact` (compartilhado entre o hook Rust e o TypeScript)

| Versão                                                              | Data       | Status                                                                                                                                                                     | Dono                                                                                                                                            | Código                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **v1.2** (`format_version: 1`, `catalog_version: 1.1.5`)            | 2026-10-28 | **vigente.** Descreve o que os dois motores implementam (SEC-004b, §6.5; CORR-04, §6.7; O3-CORR ciclo 1, §6.8); a conformidade (§9) é a prova         | lead-backend (redact em `packages/core` e no hook nativo); revisão obrigatória do lead-seguranca em toda mudança de regra                         | `packages/core/redact/rules.json` (catálogo), `packages/core/src/redact/` (TS), `packages/hooks/native/crates/escritorio-redact/` (Rust), `packages/contracts/src/redact-rules.ts` (schema)                                                                                                                  |
| v0 (`format_version: 1`, `catalog_version: 0.1.0`)                  | 2026-10-27 | substituída pela v1                                                                                                                                                        | lead-backend                                                                                                                                    | `packages/contracts/src/redact-rules.ts`, `packages/contracts/redact/rules.v0.example.json`, prova Rust em `tests/fixtures/spike/redact-compat/`                                                                                                                                                              |

## Changelog

- **v1.2 (2026-10-28, O3-CORR ciclo 1 do gate O3-SE-02)** — catálogo **1.1.5** (`1.1.5+bdee269181d2`, 48 regras):
  - **SEC-035 (MÉDIA):** as sete formas de senha que vazavam na 1.1.4 (TS e Rust) passam a ser mascaradas por seis
    regras novas e uma alterada (§6.8): `xml_element` aceita atributos (`<password type="plain">v</password>`), e entram
    `xml_entry_key` (`<entry key="db.password">v</entry>`), `yaml_anchor_value` (`password: &pw v`), `cli_net_use`
    (`net use \\srv\share v`), `cli_redis_password` (`-a v` com o literal `redis-cli`), `cli_sshpass` (`sshpass -p v`) e
    `pgpass_line` (`host:porta:banco:usuario:senha`).
  - **SEC-049 (BAIXA), semântica do walker:** um **número** JSON ≥ 1000 sob uma chave que passa o pré-filtro de literais
    é examinado como `"chave":"<dígitos>"`; se a passada muda o valor, o número vira a string mascarada
    (`{"password":12345678901234}` → `{"password":"[REDACTED:segredo]"}`), como a mesma senha em string (§6.2).
  - Vetores: 33 de regras novas na conformidade (356 casos) e `P-R038`–`P-R045`, `N-R007`–`N-R008` na regressão (SR-072).
    Nenhuma saída antiga da conformidade mudou. Paridade no comparador: 544/544 textos e 30/30 eventos.
- **v1.1 (2026-10-28, O1-BE-02-CORR-04)** — catálogo **1.1.4**, só semântica de motor (nenhuma regra mudou). Corrige os
  três achados MÉDIOS da revisão de segurança automática do commit `f94f955`, que apontavam o crate Rust; o motor TS
  tinha os mesmos três, e os dois foram corrigidos de forma idêntica (§6.7):
  - **Absorção de trechos de busca de valor:** um segredo conhecido, valor do walker ou valor propagado aceito primeiro
    não impede mais um segredo maior que o contém ou se sobrepõe a ele; a união substitui os dois (§6.1, passo 5.5).
  - **Base64 coberto em parte:** só a sequência coberta **inteira** é pulada; a coberta em parte é decodificada e
    reexaminada, e um acerto mascara a sequência inteira (§6.3).
  - **Passada final do JSON sem descarte silencioso:** o trecho é ajustado ao literal (escape inteiro), um valor exato
    (busca de valor) sobre número JSON ou `true`/`false`/`null` faz o evento falhar fechado, e a cauda de token passa a
    valer dentro do literal (§6.2, §6.4).
  - Ordem de busca dos segredos registrados igual nos dois motores (mais longo primeiro, em pontos de código).
  - Vetores: `borda:corr04_*` (conformidade, 323 casos) e `P-R035`–`P-R037` (regressão). O comparador passou a tratar a
    falha fechada dos dois lados como igualdade quando o motivo é o mesmo (§9).
- **v1 (2026-10-28, O1-BE-02d)** — o contrato passa a descrever o que está implementado (catálogo 1.1.3, 42 regras).
  - **§2:** caminhos reais. O arquivo de produção é `packages/core/redact/rules.json` (não mais `packages/contracts/redact/`);
    o Rust o embute via `build.rs`, que **falha** sem o arquivo; `ESCRITORIO_REDACT_RULES` só vale com a feature
    `test-rules` (SEC-029); o hash do exe, que embute o catálogo, entra no manifesto.
  - **§3:** o tipo de marcador `base64_nao_examinado` (SEC-005). `max_sequences` deixa de ser um "teto": é a quantidade
    de sequências base64 **reescaneadas**; acima dele, a sequência imprimível é **mascarada**.
  - **§6 reescrita** como semântica normativa em passos numerados, com as semânticas que a v0 não tinha: **SEC-005**
    (base64 não examinado), **SEC-018** (cauda de token em `jwt`/`header` e regra `jwt_long_payload`) e o limite de
    propagação (≤ 4096 unidades UTF-16). **SEC-004b** (marcador colado ao valor: recorte sem isenção, valor só de marcadores
    e cauda através do marcador), que substitui o recorte da 1.1.0, onde a revisão de segurança achou um contorno. A
    SEC-004b passou pelos catálogos 1.1.1 e 1.1.2, superados; **a 1.1.3 é a final** e a única descrita (§6.5).
  - **§8:** `REDACT_VERSION` vigente e a regra de cálculo. **§9:** conformidade byte a byte (vetores, comparador
    Rust × TS) e ReDoS (recheck 4.5.0, backend `pure`, 3 sementes, SEC-017). **§11:** riscos atualizados.
  - Os vetores de cada semântica estão em `packages/core/src/redact/__fixtures__/conformidade.jsonl` (320 casos) e
    `regressao.jsonl`.
- **v0 (2026-10-27, O0-BE-01.3)** — proposta inicial (REC-06 do ADR-009). Define onde o arquivo vive, o formato
  (`format_version: 1`), o subconjunto de regex comum aos dois motores, a forma canônica que alimenta o
  `REDACT_VERSION` (SR-067), a validação e o custo de partida no hook. Exemplo com 12 regras (uma ou mais de cada tipo),
  8 exclusões de identificador e 9 de referência, todas com vetores sintéticos. **Provado**: o mesmo arquivo dá as
  mesmas substrings casadas no crate `regex` 1.13.1 e no `RegExp` do Node 24 (flag `u`) em 29 padrões × 701 entradas, e
  a forma canônica é idêntica byte a byte (seção 10). O motor completo (visões, prioridades, walker, passada final) é da O1.

## 1. Por que um arquivo de regras

O `redact` roda **no hook nativo antes de gravar o spool** e é **reaplicado no ingestor** (REC-06, SR-052). O hook é
Rust; o ingestor e o resto do app são TypeScript. Duas listas de regex mantidas à mão em duas linguagens divergem. Por
isso as regras são **dados** num único arquivo JSON, lido pelos dois lados, e os dois passam pelos mesmos vetores e pelo
mesmo corpus (`docs/seguranca/corpus-segredos.md`, SR-068) com o mesmo resultado.

## 2. Onde vive e quem é dono

| Item                      | Regra                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Arquivo de produção       | `packages/core/redact/rules.json`. Um único arquivo por versão do app. (A v0 previa `packages/contracts/redact/`: o arquivo mora no `core` porque é o motor que o interpreta.)                                                                                                                                                                                                                                |
| Exemplo histórico         | `packages/contracts/redact/rules.v0.example.json`: vetores sintéticos da v0; **não** é o catálogo de produção e não é lido por nenhum motor                                                                                                                                                                                                                                                                    |
| Schema e forma canônica   | `packages/contracts/src/redact-rules.ts` (zod, puro, sem I/O), reexportado por `@escritorio/contracts`: `RedactRulesFileSchema`, `canonicalizeRedactRules`, `findRegexSubsetViolations`                                                                                                                                                                                                                       |
| Consumo no Rust           | `packages/hooks/native/crates/escritorio-redact/build.rs` procura o arquivo, valida (mesmo schema, subconjunto de regex, "compila e nunca casa vazio"), calcula a forma canônica e o `REDACT_VERSION` e copia o arquivo para `OUT_DIR` para o `include_str!`. **Sem o arquivo de produção o build falha** (SEC-029): não há reserva. Arquivo inválido também falha o build                                    |
| `ESCRITORIO_REDACT_RULES` | Caminho absoluto de um arquivo alternativo, **só com a feature `test-rules`** do crate (SEC-029). Sem a feature, a variável é **ignorada com aviso** (`cargo::warning`): um ambiente de build não consegue trocar as regras do binário de produção                                                                                                                                                              |
| Hash do exe no manifesto  | O catálogo vai **dentro** dos executáveis do hook. `packages/hooks/scripts/make-manifest.mjs <binDir> <versão>` grava o SHA-256 dos dois exes (`escritorio-hook.exe`, `escritorio-hook-ctl.exe`) em `manifest.json`, que o instalador exige (SR-008). O binário expõe o `REDACT_VERSION` embutido (`REDACT_VERSION` em `escritorio-redact`)                                                                  |
| Consumo no TS             | `packages/core/src/redact/index.ts` importa o JSON (`import rulesFile from '../../redact/rules.json' with { type: 'json' }`), valida com `RedactRulesFileSchema` e monta o redactor (`createRedactor`). Arquivo inválido: `REDACT_VERSION` vira `invalido+000000000000` e o `redact` falha fechado                                                                                                              |
| Dono                      | lead-backend (`packages/core`, `packages/hooks/native`, `packages/contracts`)                                                                                                                                                                                                                                                                                                                                  |
| Revisão                   | lead-seguranca aprova toda mudança de regra (corpus, SR-072); a mudança e o caso de regressão entram no mesmo commit                                                                                                                                                                                                                                                                                          |
| Mudança de regra          | sobe `catalog_version` (semver) e, por consequência, o `REDACT_VERSION`; dispara o reprocessamento (REC-23). Mudança de **semântica do motor** (§6) sem mudança de regra também exige subir a versão do catálogo, para o `REDACT_VERSION` distinguir quem reaplicou do que não, e regerar `conformidade.jsonl`                                                                                                  |

## 3. Formato do arquivo (`format_version: 1`)

JSON UTF-8, **sem campos opcionais nem valores padrão** (todo campo é explícito; isso garante que a forma canônica seja a
mesma nos dois lados) e **só números inteiros** (limiares de entropia em milibits). Objetos estritos: campo desconhecido
reprova o arquivo.

| Campo                      | Tipo                                                                          | Regra / requisito                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format_version`           | `1`                                                                           | muda só se o formato mudar de forma incompatível                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `catalog_version`          | semver `X.Y.Z`                                                                | versão do catálogo; base do `REDACT_VERSION` (seção 8)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `marker`                   | `{ prefix: "[REDACTED:", suffix: "]", type_pattern: "^[a-z0-9_]{1,40}$" }`    | marcador do threat model §4.13                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `marker_types`             | lista fechada de tipos `[a-z0-9_]{1,40}`                                      | toda regra usa um tipo desta lista. O catálogo 1.1.5 tem 28 tipos e inclui `conhecido` (SR-060), `nao_localizado` (SR-054), `falha_redact` (SR-061) e **`base64_nao_examinado`** (SEC-005: uma sequência base64 imprimível que os limites impediram de reescanear, mascarada inteira; §6.3). Um arquivo sem esse tipo ainda funciona no TS (usa `falha_redact` no lugar), mas o catálogo de produção o declara                                                                                                                                                                                                                                                          |
| `fail_closed`              | `{ marker_type, max_input_bytes, reasons[] }`                                 | SR-061: exceção, orçamento estourado, entrada > `max_input_bytes` (8 MiB) ou linha de spool inválida → payload `{"redact_falhou": true, "motivo": …, "tamanho": …}` e texto `[REDACTED:falha_redact]`. `reasons` = `exception`, `budget_exceeded`, `too_large`, `invalid_spool_line`                                                                                                                                                                                                                                                                                                                                                                                       |
| `not_located_marker_type`  | tipo                                                                          | SR-054: valor detectado numa visão normalizada que não pode ser localizado no original → a string inteira vira `[REDACTED:nao_localizado]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `views`                    | lista ordenada (a primeira é `raw`)                                           | SR-054: `raw`; `json_unescape` (`depth` 1–3; o catálogo usa 2); `clean` (`strip`: `ansi_csi`, `ansi_osc`, `zero_width` = U+200B–U+200D, U+2060, U+FEFF, `soft_hyphen` = U+00AD; `to_space`: U+00A0 e U+202F; `nfkc`; `crlf_to_lf`); `percent_decode` (`contexts`: url, userinfo, form; o motor TS decodifica o texto todo, o campo só é validado); **`base64`** (`min_length` 24, `min_printable_permille` 900, `max_sequences` 64, `max_decoded_bytes` 16384, `levels` 1). Em `base64`, `max_sequences` é **quantas sequências são reescaneadas**; acima dele, a sequência imprimível é **mascarada** como `base64_nao_examinado` (SEC-005, §6.3). Não é mais um teto que deixa o resto em claro |
| `keywords.assignment_suffixes` | lista                                                                     | SR-058: o **último segmento** do nome (snake, kebab, camel; sem caixa). Lista em §7                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `keywords.headers`         | lista                                                                         | SR-058: nomes de header cujo valor é segredo (`authorization`, `proxy-authorization`, `x-api-key`, `cookie`, …). Lista em §7                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `entropy`                  | `{ min_length, min_millibits_per_char, after_keyword_max_chars, continuation_line }` | SR-059: ≥ 20 pontos de código, ≥ 4000 milibits/caractere (4,0 bits), até 32 caracteres depois da palavra-chave, linha de continuação (§6, passo 5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `identifier_exclusions`    | lista de `{ id, description, pattern, tests }`                                | SR-059: 10 exclusões (hex, UUID, ULID, integridade `sha512-`/SRI, `sha256:`, `toolu_`, caminho, `msg_`, `req_`) — nunca mascarados pela entropia                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `reference_exclusions`     | idem                                                                          | SR-058: 17 exclusões (`$X`, `${X}`, `${{ … }}`, `%X%`, `$env:X`, `process.env.X`, `os.environ[…]`, `<placeholder>`, o **próprio marcador** para a idempotência, SR-056, …)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `rules`                    | lista de regras (seção 4)                                                     | ≥ 1; o catálogo 1.1.5 tem 48                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

## 4. Regra

| Campo                                           | Tipo                                                                                                                | Significado                                                                                                                                                                                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                            | `[a-z][a-z0-9_]{1,63}`, estável                                                                                     | nunca reutilizado; aparece na métrica de qual regra mascarou e no relatório do corpus (só id, nunca valor)                                                                                                                                                                          |
| `kind`                                          | `prefix` \| `format` \| `assignment` \| `pem_block` \| `jwt` \| `url_userinfo` \| `header` \| `entropy`             | tipo (tabela abaixo). **Também decide a cauda de token (SEC-018, §6.4): só `jwt` e `header`**                                                                                                                                                                                       |
| `description`                                   | texto PT-BR                                                                                                         |                                                                                                                                                                                                                                                                                     |
| `pattern`                                       | regex do subconjunto comum (seção 5)                                                                                | com grupos nomeados                                                                                                                                                                                                                                                                 |
| `case_insensitive`                              | booleano                                                                                                            | **flag no campo**, nunca `(?i)` no padrão; JS usa `i`, Rust `RegexBuilder::case_insensitive(true)`                                                                                                                                                                                  |
| `mask_group`                                    | nome de grupo                                                                                                       | trecho substituído por `[REDACTED:<marker_type>]`                                                                                                                                                                                                                                   |
| `preserve_groups`                               | nomes de grupo                                                                                                      | contexto que fica (nome da variável, operador e aspas, `Bearer `, esquema/usuário/host da URL) — SR-055                                                                                                                                                                             |
| `marker_type`                                   | tipo da lista fechada                                                                                               |                                                                                                                                                                                                                                                                                     |
| `priority`                                      | inteiro 0–1000                                                                                                      | maior primeiro; um trecho de regra de prioridade menor que **sobrepõe** um já mascarado é descartado; empate: ordem no arquivo (§6, passo 4)                                                                                                                                        |
| `literals`                                      | lista de literais (minúsculos se `case_insensitive`)                                                                | pré-filtro: a regra só roda (e, no Rust, só é **compilada**) se um literal ocorre na visão; todo positivo contém um literal (testado)                                                                                                                                              |
| `entropy_filter`                                | booleano                                                                                                            | aplica `entropy` ao trecho do `mask_group` (obrigatório em `kind: entropy`)                                                                                                                                                                                                         |
| `identifier_exclusions` / `reference_exclusions` | booleanos                                                                                                           | aplica as listas ao trecho do `mask_group` (casamento inteiro)                                                                                                                                                                                                                      |
| `tests.positive[]`                              | `{ input, masked[], preserved[] }`                                                                                  | sintéticos e obviamente falsos (`EXEMPLOFALSO…`); `masked` = trechos exatos capturados pelo `mask_group`, em ordem                                                                                                                                                                  |
| `tests.negative[]`                              | textos                                                                                                              | a regra sozinha não altera nada                                                                                                                                                                                                                                                     |
| `tests.corpus_refs[]`                           | `P-NNN` / `N-NNN`                                                                                                   | casos do corpus que a regra deve cobrir (ou não tocar); **nenhum valor do corpus é copiado**                                                                                                                                                                                        |

| `kind`         | O que casa                                                                                                                       | Regras do catálogo 1.1.5 (ids)                                                                                                                                                                                                                                                                                   | Requisito     |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `prefix` (13)  | prefixo fixo + alfabeto e tamanho                                                                                                | `github_token`, `gitlab_token`, `anthropic_api_key`, `anthropic_oauth_token`, `openai_api_key`, `slack_token`, `webhook_url`, `stripe_key`, `stripe_webhook_secret`, `google_api_key`, `google_oauth`, `npm_token`, `vendor_api_token`                                                                            | SR-057        |
| `format` (2)   | formato sem prefixo textual livre                                                                                                | `aws_access_key_id` (`AKIA`/`ASIA`/`ABIA`/`ACCA` + 16 de `[A-Z2-7]`), `telegram_bot_token`                                                                                                                                                                                                                      | SR-057        |
| `assignment` (24) | `N=v`, `N: v`, `"N": "v"`, `$env:N = "v"`, `Password=v;`, valor na linha seguinte (YAML), elementos XML/`add key`, tabela Markdown, `IDENTIFIED BY`, opções de CLI, `.netrc`, `.pgpass`, `net use`, `redis-cli -a`, `sshpass -p`, âncora YAML | `assignment_keyword`, `assignment_double_quoted`, `assignment_single_quoted`, `assignment_table`, `assignment_call_args`, `assignment_next_line`, `xml_element`, `xml_add_key_value`, `markdown_table_cell`, `sql_password_literal`, `cli_user_password`, `cli_password_flag`, `cli_docker_login`, `cli_mysql_password`, `netrc_password`, `cli_net_use`, `cli_redis_password`, `cli_sshpass`, `pgpass_line`, `xml_entry_key`, `yaml_anchor_value`, `powershell_securestring`, `azure_storage_key`, `url_signature`              | SR-058        |
| `pem_block` (2) | `-----BEGIN … PRIVATE KEY-----` até `END` (LF, CRLF ou `\n` literal) → **um** marcador; ou até o fim do corpo quando o `END` foi cortado | `private_key_pem`, `private_key_pem_truncated`                                                                                                                                                                                                                                                                  | SR-055, SR-057 |
| `jwt` (2)      | 3 partes `eyJ….eyJ….…` → o token inteiro; payload acima de 8 KiB pela `jwt_long_payload` (+ cauda, §6.4)                             | `jwt`, `jwt_long_payload`                                                                                                                                                                                                                                                                                        | SR-055, SR-057, SEC-018 |
| `url_userinfo` (1) | `esquema://usuario:senha@host` → só a senha                                                                                   | `url_userinfo`                                                                                                                                                                                                                                                                                                   | SR-055, SR-057 |
| `header` (3)   | `Authorization`/`Proxy-Authorization` (esquema fica), headers de chave de API, `Cookie`/`Set-Cookie` (+ cauda, §6.4)               | `authorization_header`, `api_key_header`, `cookie_header`                                                                                                                                                                                                                                                        | SR-058, SEC-018 |
| `entropy` (1)  | token opaco de alta entropia perto de palavra-chave, com exclusões de identificador                                              | `entropy_near_keyword`                                                                                                                                                                                                                                                                                           | SR-059        |

Regras por prefixo/formato **não validam checksum** (recall primeiro, SR-057).

## 5. Subconjunto de regex comum aos dois motores

Motores: Rust `regex` (autômato, linear, sem lookaround/backreference) e JS `RegExp` com a flag **`u`** (backtracking).
O verificador é `findRegexSubsetViolations(pattern)` em `redact-rules.ts`; o schema reprova o arquivo com qualquer
violação, e o teste `redact-rules.test.ts` cobre 33 padrões proibidos e 6 permitidos.

| Proibido                                                                                                                                | Código                               | Por quê                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `(?=` `(?!` `(?<=` `(?<!`                                                                                                               | `lookaround`                         | o Rust não tem; e no JS é fonte de backtracking                                                                                                                                                                                                                          |
| `\1`, `\k<nome>`                                                                                                                        | `backreference`                      | o Rust não tem                                                                                                                                                                                                                                                           |
| `\w` `\d` `\s` (e maiúsculas), também dentro de `[…]`                                                                                   | `shorthand_class`                    | no Rust são Unicode (`\d` casa dígitos árabes, `\s` casa U+0085…), no JS com `u` são ASCII (`\s` inclui U+FEFF e U+2028/2029 mas não U+0085): semântica diferente. Use classes explícitas (`[0-9]`, `[ \t]`)                                                              |
| `\b` `\B`                                                                                                                               | `word_boundary`                      | Unicode no Rust, ASCII no JS. Use um grupo de borda (`(?<lead>^\|[^A-Za-z0-9_])`) e preserve-o                                                                                                                                                                           |
| `\p{…}` `\P{…}`                                                                                                                         | `unicode_property`                   | nomes e versão do Unicode diferem entre os motores                                                                                                                                                                                                                       |
| `.`                                                                                                                                     | `dot`                                | no JS não casa `\r`, `\n`, U+2028, U+2029; no Rust só exclui `\n`. Use `[^\r\n]`                                                                                                                                                                                         |
| `*`, `+`, `{n,}`                                                                                                                        | `unbounded_quantifier`               | SR-062: toda repetição tem limite superior (o JS faz backtracking)                                                                                                                                                                                                       |
| `{n,m}` com `m` > 16384                                                                                                                 | `quantifier_too_large`               | o NFA do Rust cresce com o limite (seção 10)                                                                                                                                                                                                                             |
| quantificador com máximo > 1 sobre grupo que já contém quantificador                                                                    | `nested_quantifier`                  | backtracking exponencial no JS (SR-062). `(?:…{2,10} )?` é permitido (máximo 1)                                                                                                                                                                                          |
| quantificador com máximo > 1 sobre grupo com `\|` (inclusive aninhado)                                                                  | `quantified_alternation`             | alternância sobreposta sob repetição (SR-062)                                                                                                                                                                                                                            |
| `(?i)`, `(?m)`, `(?s)`, `(?x)`, `(?i:…)`                                                                                                | `inline_flags`                       | flags só pelos campos; `m`/`s` mudam `^ $ .` de forma diferente nos dois motores                                                                                                                                                                                         |
| `(…)` sem nome                                                                                                                          | `unnamed_group`                      | grupos só nomeados `(?<nome>…)` ou não capturantes `(?:…)`                                                                                                                                                                                                               |
| `(?P<nome>…)`                                                                                                                           | `python_named_group`                 | o JS não aceita                                                                                                                                                                                                                                                          |
| escape fora de `\\ \. \* \+ \? \( \) \[ \] \{ \} \| \^ \$`, `\t \n \r`, `\xHH`, `\uHHHH` (e `\-` só em classe)                          | `escape_not_allowed`                 | o JS com `u` recusa escapes de identidade (ex.: `\/`, `\-` fora de classe); evita depender de regras de escape do Rust                                                                                                                                                   |
| `{` ou `}` soltos                                                                                                                       | `literal_brace`                      | erro de sintaxe no JS com `u`; escape `\{`                                                                                                                                                                                                                               |
| `[` dentro de classe, `[[:alpha:]]`                                                                                                     | `nested_class`                       | o Rust interpreta classes aninhadas e POSIX; o JS não                                                                                                                                                                                                                    |
| `&&`, `--`, `~~` dentro de classe                                                                                                       | `class_set_operation`                | operações de conjunto no Rust, literais no JS                                                                                                                                                                                                                            |
| `]` logo após `[` ou `[^`; `[]`, `[^]`                                                                                                  | `ambiguous_class_bracket` / `empty_class` | `[]a]` é uma classe no Rust e classe vazia + `a]` no JS; `[^]` é "qualquer" no JS e erro no Rust                                                                                                                                                                    |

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

## 6. Semântica de aplicação (normativa)

Esta seção é a **especificação** que os dois motores implementam. A referência executável é o TS
(`packages/core/src/redact/`: `engine.ts`, `views.ts`, `walker.ts`); os vetores de `conformidade.jsonl` (§9) fixam o
resultado byte a byte. Cada passo cita o símbolo do código TS em que está implementado. Unidades: o TS indexa em
unidades UTF-16 e o Rust em bytes UTF-8, mas **cada limite e cada decisão abaixo tem o mesmo efeito nos dois** (os
vetores com emoji e com substituto solto, em `conformidade.jsonl`, são a prova).

### 6.1 Uma passada sobre uma string

1. **Entrada.** Um texto com mais de `fail_closed.max_input_bytes` (8 MiB em UTF-8) leva à falha fechada `too_large`
   (`redactTextStrict`). Antes da primeira passada, um `data:image/<subtipo>;base64,<corpo>` com corpo
   (`[A-Za-z0-9+/=]`) de mais de 16 384 caracteres vira `[IMAGEM_OMITIDA]` (SR-063, `omitInlineImages`).
2. **Marcadores protegidos.** Todo trecho `[REDACTED:<tipo>]` que **já está no texto** (`<tipo>` = `[a-z0-9_]{1,40}`)
   fica protegido: nenhum trecho mascarado pode se sobrepor a ele e ele nunca é substituído (SR-056, `markerRe` em
   `pass`). É o que torna `redact(redact(x)) === redact(x)`. A exceção, em que um casamento que se sobrepõe **só** a
   marcadores é recortado (ou, se o valor é só de marcadores, apenas ancora a linha de continuação) em vez de ser
   descartado, é a SEC-004b (§6.5).
3. **Visões.** Construídas em cadeia, cada uma a partir da anterior (`buildViews`, `views.ts`): `raw` →
   `json_unescape` (`depth` vezes: `\" \\ \/ \b \f \n \r \t \uXXXX`) → `clean` (remove ANSI CSI/OSC e os invisíveis
   de `strip`; U+00A0 e U+202F viram espaço; CRLF vira LF; NFKC **por ponto de código**) → `percent_decode` (`%HH`
   em UTF-8 estrito; `+` **não** vira espaço). Uma visão cujo texto é igual ao de uma visão anterior é descartada. Cada
   visão guarda o mapa de volta ao original: todo casamento é substituído **no original**, cobrindo escapes, ANSI e
   invisíveis que ficaram no meio. Se o mapa não resolve um trecho, a string inteira vira `[REDACTED:nao_localizado]`
   (SR-054; com mapas posicionais, não acontece em entrada normal). A visão `base64` **não** é uma visão da cadeia: é o
   passo 7.
4. **Segredos conhecidos** (SR-060). Os valores registrados em memória (≥ 12 pontos de código; tipo `conhecido` por
   padrão) são procurados em **todas** as visões e, no texto cru, também nas formas JSON-escapada 1× e 2×,
   percent-encoded (maiúsculas e minúsculas) e base64 alinhado (padrão e url, ≥ 16 caracteres). São procurados **antes**
   das regras (`searchValue`, `encodingsOf`), na ordem **mais longo primeiro (em pontos de código), empate na ordem de
   registro** (`sortedKnown`; o registro do Rust guarda a mesma ordem). Desde a 1.1.4 a ordem decide só o tipo do
   marcador de uma união, nunca o que é mascarado: um trecho de busca de valor é absorvido por quem se sobrepõe a ele
   (passo 5.5).
5. **Regras.** Por `priority` decrescente (empate: ordem no arquivo); **para cada regra, todas as visões, na ordem**
   (regra-major, não visão-major: assim uma regra de prioridade maior numa visão normalizada vence uma de prioridade
   menor na visão crua). Para cada (regra, visão):
   1. pré-filtro de literais: a regra só roda se algum `literals` ocorre na visão (`activeRules`);
   2. casamentos não sobrepostos, da esquerda para a direita, *leftmost-first* (igual nos dois motores: o Rust imita a
      preferência do backtracking, inclusive para quantificadores preguiçosos); um casamento sem o `mask_group` ou com
      ele vazio é ignorado (`ruleMatches`);
   3. o trecho do `mask_group` é mapeado ao original; se **sobrepõe** um trecho já aceito (ou um marcador protegido) o
      casamento é descartado antes dos pós-filtros (`free`), **salvo** a sobreposição só com marcadores, que
      segue a SEC-004b: o casamento é recortado, ou, se o valor é só de marcadores, é descartado e só ancora a linha de
      continuação (§6.5); e salvo a sobreposição só com marcadores, trechos de busca de valor e trechos da mesma regra
      em outra visão, que segue para o `accept` (passo 5);
   4. pós-filtros do trecho (`passesFilters`): entropia (≥ `entropy.min_length` pontos de código e Shannon por ponto
      de código ≥ `min_millibits_per_char`, em milibits, piso), exclusões de identificador e de referência (regex com a
      flag `u` ou equivalente, aplicadas ao trecho inteiro). Um casamento rejeitado é descartado **sem nova busca
      dentro dele**;
   5. aceito: o trecho entra no conjunto de trechos do original. **Exceção (união):** se a **mesma regra** acha, numa
      **outra visão**, um trecho que contém por inteiro os trechos que ela já aceitara (um token partido por um
      invisível ou por um escape), o trecho maior substitui os menores (`accept`, `grows`). **Absorção (1.1.4, §6.7):**
      um trecho de **busca de valor** (segredo conhecido, valor do walker, valor propagado) nunca impede um segredo
      maior; quem se sobrepõe a ele o absorve, e um trecho de busca de valor ou de base64 inteiro absorve qualquer
      trecho não marcador que ele sobrepõe (`absorb`);
   6. se a regra é de `kind` `jwt` ou `header`, a máscara ainda se estende pela cauda do token, inclusive através de
      marcadores colados (§6.4 e §6.5).
6. **Linha de continuação** (`entropy.continuation_line`, P-065). Logo depois de cada detecção, na visão em que ela foi
   achada: um `\r` opcional, `\n`, recuo de 1 a 64 espaços ou tabs e um token `[A-Za-z0-9+/=_-]` de
   `entropy.min_length` a 512 caracteres que termina o texto ou a linha, com entropia ≥ limiar e fora das exclusões de
   identificador e de referência. O token também é mascarado, com o **mesmo tipo**. Uma linha de continuação pode ser
   seguida de outra (a lista de detecções cresce enquanto é percorrida).
7. **Base64** (1 nível, texto cru): §6.3.
8. **Propagação.** Todo valor aceito com **≥ 12 pontos de código** e **≤ 4096 unidades UTF-16** (`MAX_PROPAGATED_LENGTH`)
   também é mascarado onde mais aparecer na string, com o mesmo tipo: na visão crua, nas mesmas formas do passo 4;
   nas demais visões, só na forma literal. O valor propagado é o **casado**, sem a cauda do §6.4, e a cauda é
   reaplicada a cada ocorrência. Um valor com **mais de 4096 unidades** não é propagado (vale para todos os valores,
   não só para os de cauda): o custo das codificações é O(n) por valor, e um token tão longo (PEM, JWT) é pego de novo
   pela sua própria regra onde aparecer. O conjunto dos valores propagados é devolvido a quem chamou (`collect`), para a
   passada final do `redactEvent` (§6.2).
9. **Substituição.** Os trechos aceitos, da esquerda para a direita, viram `[REDACTED:<tipo>]` no original. Se algum
   valor não foi localizado (passo 3), a saída é só `[REDACTED:nao_localizado]`. Sem trechos, o texto sai igual.

**Ponto fixo (`redactTextStrict`).** `redactText` repete a passada até a saída parar de mudar: **no máximo 6 passadas**;
se a 6.ª ainda muda o texto, falha fechada (`budget_exceeded`). Isso dá a idempotência por construção.

**Falha fechada** (SR-061). Exceção, tempo estourado, entrada > 8 MiB, mais de 16 384 trechos numa passada
(`MAX_SPANS_PER_PASS`) ou 6 passadas sem convergir: `redactText` devolve `[REDACTED:falha_redact]`; `redactEvent`
devolve `{ "redact_falhou": true, "motivo": <motivo>, "tamanho": <bytes UTF-8 do valor> }`. O orçamento de tempo da
referência TS (1 000 ms + 250 ms por MiB no texto; 4 000 ms no evento) depende da máquina e **não** é verificado pelos
vetores; os limites de tamanho e de densidade são.

### 6.2 `redactEvent` (walker) e a passada final

(`walker.ts`, SR-053.) Percorre objetos e arrays mascarando **chaves e valores**; um valor string é mascarado sozinho e,
quando a chave passa no pré-filtro de literais, o par `"chave":"valor"` é mascarado de novo, junto, e lido de volta (se
não der para ler, mascara os dois separados). Strings que começam com `{` ou `[` são reabertas como JSON até a
profundidade 3 e reserializadas só quando algo mudou. Blocos de imagem viram `{ type: "image", omitido: true, mime,
bytes }`; binários viram `{ omitido: true, tipo: "binario", bytes }`; ciclo ou profundidade > 64 levam à falha fechada.

Depois, a **passada final** (`jsonFinal`): o evento é serializado e passa pelo motor **só com a visão `raw`**, mais os
valores mascarados no caminho (propagação entre campos, passo 8). Nessa passada, todo trecho é **ajustado a um único
literal string** do JSON, para o resultado continuar sendo JSON válido (`fitToLiteral`, 1.1.4; até a 1.1.3 o trecho que
não cabia era **descartado em silêncio**):

1. **Começa dentro de um literal:** o trecho é cortado nas aspas que fecham esse literal e alargado até cobrir
   sequências de escape inteiras nas duas pontas (nunca começa nem termina no meio de `\n`, `\"` ou `\uXXXX`).
2. **Começa fora de qualquer literal**, com algo antes do primeiro literal alcançado que não é pontuação JSON nem
   branco (`{ } [ ] , : "`, espaço, tab, CR, LF), ou seja, um **número**, `true`, `false` ou `null`:
   - trecho de **busca de valor** (segredo conhecido, valor do walker, valor propagado: um segredo exato) → não pode ser
     mascarado no lugar sem mudar o tipo do campo: a passada **falha fechada** (`exception`) e o evento vira o payload
     de falha;
   - trecho de **regra** (ou base64, ou continuação) → é artefato da serialização, um padrão que atravessou `","` para o
     campo seguinte (o walker já rodou todas as regras em cada string, com o contexto dela): é descartado, como antes.
     Exemplo achado pelo fuzz: `{"command":"$senha ="}` seguido de `,1,null]`, que a `assignment_keyword` tomava como
     valor. Falhar fechado aí perderia eventos legítimos.

   Só pontuação antes do literal: o trecho começa no primeiro literal alcançado (regra 1) ou, se não alcança nenhum, é
   descartado (nada a mascarar).
3. A **cauda de token** do §6.4 vale também aqui, **limitada ao literal** do trecho e fora de escapes.

Se a passada final muda algo, o evento conta como `walkerMiss` (SR-053) e vale a versão final se ainda for JSON
válido; senão, falha fechada.

### 6.3 SEC-005: base64 que os limites não examinaram

**Problema.** Na 1.0.x, as sequências base64 depois da 64.ª, e a parte de uma sequência acima de 16 KiB decodificados,
simplesmente não eram olhadas: um segredo codificado em base64 passava em claro bastando antes dele um bloco de
sequências inócuas ou um blob grande. Um limite de custo não pode ser uma porta aberta. A 1.1.0 troca "ignorar" por
"mascarar".

**Regra** (`findBase64Sequences` em `views.ts`; passo 7 de `pass`):

1. **Sequência.** Corrida máxima de `[A-Za-z0-9+/_-]` (só ASCII), seguida de até dois `=`, com comprimento total
   (com os `=`) ≥ `min_length` (24), no **texto cru**, da esquerda para a direita. Uma sequência **inteiramente** coberta
   por trechos aceitos (ou por marcadores) é ignorada: não é decodificada nem conta no limite. **1.1.4 (§6.7):** a
   sequência coberta **em parte** segue como as outras (é decodificada, conta no limite) e, mascarada, absorve os
   trechos de dentro dela; até a 1.1.3 ela era ignorada, e o resto da sequência ficava em claro.
2. **Contagem.** Toda sequência não ignorada conta, imprimível ou não. As `max_sequences` (64) primeiras são
   **examinadas**; as demais, **não examinadas**.
3. **Decodificação.** Base64 ou base64url sem padding (um resto de 1 caractere é descartado), bytes lidos como **UTF-8
   com perda** (cada byte inválido vira U+FFFD, avançando 1 byte). Examinada: decodifica até `max_decoded_bytes`
   (16 384) bytes. **Não examinada: uma amostra de 768 bytes** (`PROBE_BYTES`; o menor entre 768 e `max_decoded_bytes`).
4. **Imprimível.** Contam como imprimíveis: tab, LF, CR, U+0020–U+007E e todo ponto ≥ U+00A0 exceto U+FFFD. A
   fração é `floor(1000 × imprimíveis / pontos de código decodificados)`. Abaixo de `min_printable_permille` (900‰),
   a sequência é binário e **fica em claro**. Só entra no passo seguinte quem passa em **≥ 900‰** (na amostra, se não
   examinada).
5. **Examinada e imprimível.** Procura-se nos bytes decodificados primeiro os segredos conhecidos (substring) e depois
   cada regra, por prioridade, tratando o decodificado como uma visão crua (pré-filtro de literais, casamento,
   pós-filtros; **um** casamento aceito basta, sem checar sobreposição). Acerto: a sequência inteira, com os `=`, vira
   `[REDACTED:<tipo da regra>]` (ou do segredo conhecido). É o único nível: o decodificado não é reescaneado como base64.
6. **SEC-005 (a), não examinada e imprimível** (≥ 900‰ na amostra de 768 bytes): a sequência inteira vira
   `[REDACTED:base64_nao_examinado]`, **sem reescanear**. Vale para a 65.ª em diante e mascara também as inócuas
   (por desenho: o limite nunca deixa passar).
7. **SEC-005 (b), examinada mas truncada** (a sequência decodificaria para mais de `max_decoded_bytes` bytes:
   `floor(6 × caracteres sem os "=" / 8) > 16384`), imprimível na janela (passo 4) **e sem acerto nela**: a sequência inteira vira
   `[REDACTED:base64_nao_examinado]`. Com acerto na janela, vale o passo 5 (tipo da regra).

**Vetores.**

| Id                                               | O que prova                                                                                                      |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `borda:sec005_apos_64` (`conformidade.jsonl`)    | 66 sequências inócuas e uma com segredo: as 64 primeiras ficam, as três últimas viram `base64_nao_examinado`       |
| `borda:sec005_blob_longo`                        | blob de ~18 000 bytes com o segredo depois de 16 KiB: sem acerto na janela, o blob inteiro é mascarado           |
| `P-R018`, `P-R019` (`regressao.jsonl`)           | o segredo codificado é a 65.ª e a 201.ª sequência                                                                |
| `P-R020`                                         | segredo depois de 16 KiB decodificados                                                                           |

Exemplo (copiado de `borda:sec005_apos_64`, só o fim; as 64 primeiras são `aW5vY3VvLWJsb2ItN…` e ficam como estão):

```text
entrada:  … <sequência 64> cGFzc3dvcmQ9RVhFTVBMT0ZBTFNPLWI2NC02NQ==     (65.ª; decodifica para password=EXEMPLOFALSO-b64-65)
saída:    … <sequência 64> [REDACTED:base64_nao_examinado]
```

Exemplo (`borda:sec005_blob_longo`, a base64 tem 24 061 caracteres no vetor completo):

```text
entrada:  echo bGluaGEgY29tdW0g…(18 000 bytes de "linha comum " e, depois, "password=EXEMPLOFALSO-b64-longo")… | base64 -d
saída:    echo [REDACTED:base64_nao_examinado] | base64 -d
```

### 6.4 SEC-018: cauda de token em `jwt` e `header`

**Problema.** As regras têm limite superior de repetição (SR-062). Um JWT com payload acima de 8 KiB, ou um valor de
`Authorization` acima de 1 024, não casava, ou casava só o começo: o **fim do token** (assinatura, resto do payload)
ficava em claro.

**Regra** (`SpanSet.extend`, `tailRules`, `isTailCode` em `engine.ts`):

1. **Quais regras.** Só as de `kind` `jwt` ou `header` (`jwt`, `jwt_long_payload`, `authorization_header`,
   `api_key_header`, `cookie_header`). Os outros tipos param onde o padrão pára.
2. **Extensão.** Depois de aceito o trecho, a máscara cresce **para a direita, no texto cru**, enquanto o próximo
   caractere for da **cauda** `[A-Za-z0-9+/=_.~-]` e a posição **ainda não estiver coberta** por outro trecho ou
   marcador. Pára na primeira posição coberta ou no primeiro caractere fora da classe. Cada posição é coberta no
   máximo uma vez por passada (custo linear). Um **marcador** `[REDACTED:…]` colado ao fim da cauda é uma posição
   coberta: a cauda o **atravessa** pela regra da SEC-004b (§6.5, regra 3).
3. **Na passada final do JSON** (§6.2), 1.1.4: a extensão fica **dentro do literal** do trecho e fora de sequências de
   escape (até a 1.1.3 era desligada ali, e o fim de um token longo achado só nessa passada ficava em claro).
4. **Propagação.** A detecção guarda o valor **casado**, sem a cauda. Ao propagar (passo 8), as outras ocorrências do
   valor casado também recebem a cauda. Um valor casado com mais de 4096 unidades não é propagado.
5. **Regra `jwt_long_payload`** (prioridade 89, logo abaixo de `jwt`, 90): `eyJ[A-Za-z0-9_-]{8,1024}\.eyJ[A-Za-z0-9_-]{8100,8192}`.
   Casa o cabeçalho e o começo de um payload longo demais para a `jwt` (que exige o `.` da assinatura dentro do
   limite); a cauda do passo 2 cobre o resto do payload e a assinatura.

**Vetores.**

| Id                                                | O que prova                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `borda:sec018_jwt_grande` (`conformidade.jsonl`)  | JWT solto com payload de ~9 200 caracteres: vira um só `[REDACTED:jwt]`, nada do fim sobra         |
| `borda:sec018_bearer_longo`                       | valor de `Authorization: Bearer` com 1 500 caracteres: um só `[REDACTED:bearer]`                   |
| `P-R021`, `P-R022` (`regressao.jsonl`)            | JWT com payload > 8 KiB solto e em `Authorization: Bearer`: payload e assinatura mascarados        |

Exemplo (`borda:sec018_jwt_grande`; `QUFB…` repete 2 300 vezes):

```text
entrada:  cookie_value eyJhbGciOiJIUzI1NiJ9.eyJQUFBQUFB…(×2300).RVhFTVBMT0ZBTFNPLWFzc2luYXR1cmE
saída:    cookie_value [REDACTED:jwt]
```

Exemplo (`borda:sec018_bearer_longo`; `A1b2C3d4E5` repete 150 vezes):

```text
entrada:  Authorization: Bearer A1b2C3d4E5A1b2C3d4E5…(×150) next
saída:    Authorization: Bearer [REDACTED:bearer] next
```

### 6.5 SEC-004 / SEC-004b: marcador colado ao valor (recorte sem isenção, valor só de marcadores e cauda através do marcador)

**Problema.** O marcador `[REDACTED:<tipo>]` que já está no texto é protegido (§6.1, passo 2), e na 1.0.x um casamento
cujo trecho mascarado se sobrepunha a um marcador era **descartado inteiro**: quem forja um `[REDACTED:x]` colado a um
segredo (`password=<segredo>[REDACTED:x]`) o fazia passar em claro (SEC-004). A 1.1.0 passou a recortar esses
casamentos, mas com isenções que a revisão de segurança usou como contorno. A SEC-004b removeu as isenções em três
revisões do catálogo (1.1.1, 1.1.2, 1.1.3); **a 1.1.3 é a semântica final e a única descrita aqui**. As anteriores
estão superadas e não devem ser portadas.

**Princípio: a passada é uma função pura do texto.** O hook mascara e o ingestor mascara de novo, e SR-056 exige
`redact(redact(x)) === redact(x)`. Na segunda chamada, um marcador nosso é indistinguível de um forjado. Por isso
**nada depende de qual passada, chamada ou visão criou ou achou um marcador**, e, fora os marcadores, **nenhum contexto
é preservado dentro de um valor recortado**. Na dúvida, mascara-se.

**Definições** (posições em unidades UTF-16 do texto original da passada):

- `KEPT` = espaço, tab, CR, LF e `, ; . : ) ] } > ' " @`. É a lista de pontuação de fecho da 1.1.0 **mais o `@`**.
- **Marcador protegido:** achado no passo 2 do §6.1. Tem **um estado só**. Nunca é reescrito na saída, nunca cresce nem
  é substituído (a união do passo 5.5 não o alcança) e bloqueia qualquer casamento que o atravesse, exceto pelas regras
  abaixo.
- `freePieces(a, b, M)`, com `M` = os trechos que se sobrepõem a `[a, b)`, em ordem de início: `at = a`; para cada `m`
  em `M`, o pedaço `[at, min(m.start, b))` e depois `at = max(at, m.end)`; por fim o pedaço `[at, b)`. Ficam só os
  pedaços **não vazios** que **não** são feitos só de `KEPT`.

**Regra.**

1. **Valor só de marcadores** (passo 5, no filtro `free`, antes dos pós-filtros). Para cada casamento da regra `R` na
   visão `V`, com o grupo de máscara mapeado para `[a, b)` no original:
   - nenhum trecho aceito se sobrepõe: segue, como sempre;
   - **todos** os sobrepostos `M` são marcadores e `freePieces(a, b, M)` é vazio: o casamento é descartado e guarda-se
     uma **âncora** (visão `V`, fim do grupo na visão, tipo da regra) só para a linha de continuação. Isso **não muda o
     estado de nenhum marcador** e nunca blinda nada: um casamento posterior (de prioridade menor ou de outra visão)
     é avaliado normalmente;
   - todos são marcadores, mas há pedaço livre: segue para os pós-filtros e o `accept`, que recorta (regra 2);
   - senão, segue só se cada sobreposto for um marcador ou um trecho da mesma regra em outra visão (a união do passo
     5.5); caso contrário o casamento é descartado.
2. **Recorte** (todo `accept`). Se a máscara não entra e **todos** os sobrepostos são marcadores, cada pedaço de
   `freePieces(início, fim, M)` vira um trecho próprio, do mesmo tipo e da mesma regra, em ordem, registrado como
   detecção na visão crua (sem cauda) quando a visão crua é o texto da passada. **Não há outra isenção**: antes, depois
   ou entre os marcadores, e qualquer que seja a visão em que o casamento foi achado (`percent_decode`, NFKC,
   invisíveis removidos), todo pedaço que não seja só `KEPT` é mascarado.
3. **Cauda através do marcador** (regras `jwt`/`header`, §6.4; nunca na passada final do JSON). Depois da extensão do
   §6.4 e do registro da detecção principal, com `pos` = fim da cauda, repete-se enquanto um marcador começar
   exatamente em `pos`:
   - `to` = `m.end` avançado sobre `[A-Za-z0-9+/=_.~-]`, parando na primeira posição já coberta;
   - `to == m.end` (marcadores colados): `pos = m.end` e repete;
   - `[m.end, to)` só de `KEPT` (na prática, um `.`): fica sem máscara; se outro marcador começa em `to`, `pos = to` e
     repete, senão a cauda termina;
   - senão `[m.end, to)` vira um trecho próprio (mesmo tipo e regra, detecção crua sem cauda) e `pos = to`.
4. **Linha de continuação** (passo 6 do §6.1): primeiro as âncoras da regra 1, na ordem em que foram criadas; depois as
   detecções, com a lista crescendo durante a iteração.

**Vetores** (`conformidade.jsonl`, 320 casos; `regressao.jsonl`).

| Id | O que prova |
|---|---|
| `borda:sec004_marcador_depois`, `_antes`, `_fechamento`, `_contexto_url` | recorte básico: pedaço depois, pedaço antes, só `KEPT` depois do marcador (fica) e `url_userinfo` |
| `borda:sec004b_pontuacao_depois`, `_valor_comeca_no_marcador`, `_dois_marcadores` | recorte sem isenção em atribuição (pedaço que começa em `!`, `.` ou `~`) |
| `borda:sec004b_url_meio`, `_url_reivindicado`, `_url_proprio` | `url_userinfo` com marcador no meio da senha; valor só de marcadores (`curl -u admin:[REDACTED:x]@host` não muda) |
| `borda:sec004b_bearer_cauda`, `_bearer_cauda_varios`, `_bearer_ponto_final`, `_bearer_ponto_entre`, `_api_key_barra`, `_cookie`, `_jwt_assinatura` | cauda através do marcador em `header` e `jwt` |
| `borda:sec004b_json`, `_json_pem_escape` | o mesmo em valor JSON; o `\n` escapado depois de `[REDACTED:chave_privada]` |
| `borda:sec004b_continuacao`, `_continuacao_docker` | âncora para a linha de continuação |
| `borda:sec004b_aninhado_url`, `_aninhado_url_usuario`, `_aninhado_json`, `_aninhado_xml`, `_aninhado_header`, `_aninhado_token` | um prefixo com cara de outra regra (`https://u:[REDACTED:x]@…`, `Bearer …`, `ghp_`) dentro do valor de uma atribuição não protege o resto do valor |
| `borda:sec004b_sem_keep_percent`, `_sem_keep_nfkc`, `_sem_keep_zero_width` | casamento achado nas visões `percent_decode`, NFKC (`＠`) e sem invisível: nada do contexto fica |
| `borda:sec004b_arroba_sozinho` | `@` entre dois marcadores é `KEPT`: não muda |
| `P-R015`–`P-R017` (SEC-004), `P-R023`–`P-R034` (SEC-004b) | os mesmos casos em `regressao.jsonl`, todos positivos; `P-R033` é a visão `percent_decode` e `P-R034` o `＠` por NFKC |

O `N-R007` da 1.1.1 **não existe mais** em `regressao.jsonl`.

Exemplos (copiados dos vetores):

```text
password=EXEMPLOFALSO-c1[REDACTED:x]!EXEMPLOFALSO-c2        (borda:sec004b_pontuacao_depois)
password=[REDACTED:segredo][REDACTED:x][REDACTED:segredo]

Authorization: Bearer EXEMPLOFALSOc8[REDACTED:x]EXEMPLOFALSOc9 next        (borda:sec004b_bearer_cauda)
Authorization: Bearer [REDACTED:bearer][REDACTED:x][REDACTED:bearer] next

token: [REDACTED:x], ok                                      (borda:sec004_marcador_fechamento: só KEPT, não muda)
token: [REDACTED:x], ok

password=[REDACTED:x]@[REDACTED:y]                           (borda:sec004b_arroba_sozinho: não muda)
password=[REDACTED:x]@[REDACTED:y]

{"secret":"postgres://u:[REDACTED:x]%40EXEMPLOFALSO-k1"}      (borda:sec004b_sem_keep_percent)
{"secret":"[REDACTED:segredo][REDACTED:x][REDACTED:segredo]"}

curl -u admin:[REDACTED:x]@host.example.test                 (borda:sec004b_url_reivindicado: não muda)
curl -u admin:[REDACTED:x]@host.example.test

git clone https://x-access-token:[REDACTED:senha]@github.example.test/o/r.git        (borda:sec004b_url_proprio)
git clone https://x-access-token:[REDACTED:senha][REDACTED:segredo]

password=[REDACTED:x]\n    Zq8RkT4mWx2NpL7vJ3sYc9HdF6gB1nQe\nfim        (borda:sec004b_continuacao; \n = quebra de linha real)
password=[REDACTED:x]\n    [REDACTED:segredo]\nfim
```

**Mudança de saída em relação à 1.1.1 e à 1.1.2.** Os casos `x-access-token` (`github_token:pos:1`,
`borda:sec004_contexto_url`, `borda:sec004b_url_proprio`) saem sem o `@host/caminho` (`…:[REDACTED:senha][REDACTED:segredo]`):
o valor de `x-access-token:` é lido inteiro, marcador e `@host/…`, e nenhum contexto é preservado dentro dele. Já
`curl -u admin:[REDACTED:x]@host.example.test` mantém o host, porque não há regra mais larga por cima. Um `\n` escapado
colado a um marcador (`"[REDACTED:chave_privada]\n"`) ganha um segundo marcador (P-041 do corpus).

**Risco residual (os dois motores).**

- Um marcador forjado que corta um token **antes** do mínimo da regra de formato (`ghp_` + 10 caracteres + marcador +
  resto; `Bearer` com menos de 8 caracteres antes do marcador) faz a regra **não casar**; o token só é pego por uma
  regra de contexto (atribuição, `Bearer` com palavra-chave, entropia).
- Ficam em claro só os pedaços feitos de `KEPT`: um segredo partido caractere a caractere entre marcadores forjados
  vaza, no máximo, esses caracteres.
- Parâmetros de formatação ANSI com `;` (`ESC[38;5;196m`) na borda de um valor ficam fora do casamento, com ou sem
  marcador. Isso é formatação, não SEC-004b.

### 6.6 Vetores de regras novas da 1.1.0 (não são semântica de motor)

`P-R005`–`P-R014` e `N-R004`–`N-R006` (`regressao.jsonl`, SEC-003) testam **regras** novas do catálogo (YAML em bloco
e na linha seguinte, `settings.xml`/`web.config`, tabela Markdown, `IDENTIFIED BY`/`WITH PASSWORD`, valor depois de
CRLF e recuo) e três negativos (`credentials:` aninhado sem segredo, cabeçalho de tabela Markdown, elemento XML sem
palavra-chave). Passam pelo mesmo motor; não acrescentam passo ao §6.1.

### 6.7 CORR-04 (1.1.4): absorção de trechos de valor, base64 coberto em parte e passada final sem descarte

**Problema.** A revisão de segurança automática do commit `f94f955` achou três falhas MÉDIAS no crate Rust; o motor TS,
do qual o Rust é porte, tinha as três:

1. **Ordem dos valores.** Um valor curto aceito primeiro (segredo conhecido, valor do walker na passada final, valor
   propagado no passo 8) impedia um valor mais longo que o contém: o longo era descartado por sobreposição e o resto
   dele ficava em claro (`password=S token=SL e SL` → `… e [REDACTED:segredo]L`). No evento, o mesmo acontecia com os
   valores do walker, na ordem de coleta.
2. **Base64 coberto em parte.** A sequência com **qualquer** posição coberta era pulada. Uma regra que casa no meio de
   um blob (ex.: `AKIA…` depois de um `/`) deixava o resto do blob sem reexame, e o resto, desalinhado, não decodifica
   sozinho na passada seguinte: o segredo codificado ficava em claro.
3. **Passada final do JSON.** Um trecho que o layout recusava (ponta dentro de um escape, fora de literal) era
   descartado em silêncio, e a cauda de token era desligada.

**Regra** (`absorb`, `fitToLiteral`, `tailFrom` e `sortedKnown` em `engine.ts`; `Pass::absorb`, `Layout::fit`,
`tail_pred` e o registro em `lib.rs` no Rust):

1. **Origem do trecho.** Todo trecho aceito tem uma origem: *regra*, *valor* (segredo conhecido, valor do walker, valor
   propagado), *base64* (sequência inteira, §6.3) ou *continuação* (passo 6). Os pedaços recortados em volta de marcador
   (§6.5) e os da cauda através de marcador herdam a origem.
2. **Absorção.** Quando um trecho novo se sobrepõe a trechos já aceitos que **não são marcadores** e não é o caso de
   recorte (§6.5) nem de crescimento pela mesma regra (passo 5.5): se o novo é de *valor* ou de *base64*, ou se **todos**
   os trechos sobrepostos são de *valor*, a **união** de todos substitui os sobrepostos. Senão o novo é descartado, como
   antes. Se o novo não acrescenta nenhuma posição (já está todo coberto), também é descartado, como antes.
3. **Rótulo da união.** O tipo do marcador (e a regra e a visão, que decidem crescimentos futuros) é o do trecho novo
   quando ele cobre todos os sobrepostos; senão, o do primeiro sobreposto (o de menor início). A união é de *valor* só
   se todas as partes forem. Nenhuma dessas decisões usa comprimento, então o TS (UTF-16) e o Rust (UTF-8) decidem igual.
4. **Pré-filtro das regras** (`free`, passo 5.3): um casamento que se sobrepõe só a marcadores, trechos de *valor* e
   trechos da mesma regra em outra visão segue para os pós-filtros e o `accept`; com marcador no meio, o `accept`
   continua descartando.
5. **Base64** (§6.3, passo 1): só a sequência coberta **inteira** é pulada; a coberta em parte é decodificada e conta no
   limite. Acerto, não examinada ou truncada sem acerto: a sequência inteira é aceita como *base64* e absorve os trechos
   de dentro dela.
6. **Passada final do JSON:** §6.2, regras 1 a 3 (ajuste ao literal; valor exato sobre número/`true`/`false`/`null`
   falha fechado, casamento de regra ali é artefato e é descartado; cauda dentro do literal).
7. **Ordem dos segredos registrados:** mais longo primeiro em pontos de código, empate na ordem de registro, nos dois
   motores (§6.1, passo 4).

**Vetores.**

| Id                                                     | O que prova                                                                                         |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `borda:corr04_propagacao_contida` (`conformidade.jsonl`) | valor propagado curto antes do longo que o contém: o longo sai inteiro                              |
| `borda:corr04_propagacao_sobreposta`                   | dois valores propagados que se sobrepõem em parte: a união                                          |
| `borda:corr04_base64_parcial`                          | `AKIA…` no meio de um blob base64: o blob é reexaminado e mascarado inteiro                         |
| `P-R035` (`regressao.jsonl`, evento)                   | valores do walker na passada final, curto antes do longo                                            |
| `P-R036` (evento)                                      | o mesmo blob do `borda:corr04_base64_parcial` dentro de um evento                                   |
| `P-R037` (evento)                                      | valor mascarado que volta como número JSON: o evento falha fechado (`exception`)                    |
| `corr04.test.ts` (TS) e `corr04_*` em `src/tests.rs` (Rust) | segredos conhecidos nas duas ordens, sobreposição parcial, regra que absorve conhecido, escape `\"` alargado, pontuação antes do literal, número com segredo conhecido, casamento de regra que atravessa para um número (artefato, sem falha), cauda na passada final |

Exemplos (copiados dos vetores):

```text
entrada:  password=EXEMPLOFALSO-s1 token=EXEMPLOFALSO-s1-longo-XYZ e EXEMPLOFALSO-s1-longo-XYZ
1.1.3:    password=[REDACTED:segredo] token=[REDACTED:segredo] e [REDACTED:segredo]-longo-XYZ
1.1.4:    password=[REDACTED:segredo] token=[REDACTED:segredo] e [REDACTED:segredo]

entrada (passada final):  {"a":"Cookie: sid=EXEMPLOFALSOck01Zq7\"x"}
1.1.3:                    {"a":"Cookie: sid=EXEMPLOFALSOck01Zq7\"x"}          (trecho terminava dentro do escape: descartado)
1.1.4:                    {"a":"Cookie: sid=[REDACTED:cookie]"}               (escape inteiro; a cauda leva o resto do token)

evento:   {"a":"password=123456789012345","n":123456789012345}
1.1.3:    {"a":"password=[REDACTED:segredo]","n":123456789012345}
1.1.4:    {"redact_falhou":true,"motivo":"exception","tamanho":52}
```

**Efeito medido.** Os 495 casos que já existiam (corpus, regressão e conformidade) dão **a mesma saída** na
1.1.3 e na 1.1.4, em texto e em evento; só os vetores novos mudam.

### 6.8 O3-CORR ciclo 1 (1.1.5): formas de senha do SEC-035 e número sob chave (SEC-049)

Regras (só catálogo; prefixo literal e quantificadores limitados, SR-062; recheck `safe` nas três sementes):

| Regra | Forma | Decisão de desenho |
| --- | --- | --- |
| `xml_element` (alterada) | `<password type="plain">v</password>` | atributos depois do nome; o último caractere antes de `>` não é `/`, então um elemento autofechado nunca toma o texto seguinte |
| `xml_entry_key` | `<entry key="db.password">v</entry>` | mesma lista de nomes do `xml_add_key_value` |
| `yaml_anchor_value` | `password: &pw v` | mesmo nome do `assignment_keyword`; o alias `*pw` não é valor desta regra |
| `cli_net_use` | `net use [X:] \\srv\pasta v [/user:...]` ou a senha depois do `/user:` | o compartilhamento começa com `\`; `*` e opções `/...` não são senha |
| `cli_redis_password` | `-a v` quando o texto cita `redis-cli` | literal como contexto (igual ao `cli_docker_login`). A janela de argumentos foi recusada pelo recheck (polinomial): um `-a` de outro comando no mesmo texto também é mascarado (segurança antes da preservação) |
| `cli_sshpass` | `sshpass [-x] [-y] -p v` / `-pv` | até duas opções antes do `-p`; o `-p` do comando seguinte (porta do ssh) não conta |
| `pgpass_line` | `host:porta:banco:usuario:senha` no começo de uma linha | pré-filtro `:` + primeiro caractere da porta (`:0`…`:9`, `:*`); a senha vai até o primeiro branco (sem âncora de fim, que consumiria a quebra de linha da linha seguinte) |

Walker (SEC-049), nos dois motores (`maskNumberUnderKey` no TS, `mask_number` no Rust):

1. Vale para um número **sob uma chave de objeto** com `|n| ≥ 1000` (`MIN_SECRET_NUMBER`) cuja chave passa o pré-filtro
   de literais. Número em array, número pequeno e chave sem literal seguem o caminho antigo (número intacto).
2. Os dígitos são os do `JSON.stringify` (`Number#toString`; no Rust, `js_number` para float e o texto do `serde_json`
   para inteiro). O par `"chave":"<dígitos>"` passa pelo mesmo `maskPair` das strings. Se o valor muda, o resultado é a
   string mascarada (troca de tipo aceita, como na falha fechada); senão, o número e a chave mascarada sozinha.
3. Um inteiro acima de 2^53 tem dígitos diferentes nos dois motores (o TS lê `f64`), mas a decisão e a saída são as
   mesmas, porque nenhuma regra depende dos dígitos de um valor de atribuição.
4. O valor mascarado entra nos valores do walker da passada final: se o mesmo número aparece em outro campo, o evento
   falha fechado (CORR-04 item 3).

## 7. Listas auxiliares

- **Palavras-chave (SR-058)**, `keywords.assignment_suffixes` (o último segmento do nome, sem caixa): `connection_string`,
  `connectionstring`, `client_secret`, `private_key`, `credentials`, `passphrase`, `privatekey`, `secret_key`,
  `access_key`, `credential`, `accesskey`, `secretkey`, `password`, `api_key`, `passwd`, `apikey`, `secret`, `senha`,
  `token`, `auth`, `pass`, `pwd`; `keywords.headers`: `authorization`, `proxy-authorization`, `x-api-key`,
  `x-auth-token`, `x-access-token`, `x-functions-key`, `x-gitlab-token`, `x-vault-token`, `private-token`,
  `ocp-apim-subscription-key`, `api-key`, `cookie`, `set-cookie`. Na regra `assignment_keyword` a alternância vem da
  lista, das mais longas para as mais curtas.
- **Exclusões de identificador (SR-059)**: `hex`, `uuid`, `ulid`, `integrity_sha512`, `integrity_sri`, `digest_sha256`,
  `tool_use_id`, `path_like`, `message_id`, `request_id`. **Exclusões de referência (SR-058)**: `shell_var`,
  `shell_braces`, `gha_expression`, `cmd_var`, `powershell_env`, `process_env`, `os_environ`, `code_member_access`,
  `code_env_lookup`, `import_meta_env`, `powershell_cmdlet`, `type_or_literal`, `path_value`, `kv_pair`,
  `placeholder`, `marker`, `image_placeholder`. Padrões ancorados `^…$` aplicados ao trecho inteiro do `mask_group`,
  cada um com vetores `match`/`no_match` e `corpus_refs` (ex.: N-001 commit, N-028 id estrutural, N-032 marcador).
- **Entropia (SR-059)**: Shannon por ponto de código ≥ `min_millibits_per_char / 1000` bits, comprimento ≥
  `min_length`; só complemento (regra de prioridade mínima) e nunca sobre identificador.
- **Visões normalizadas (SR-054)**: implementadas nos dois lados (§6.1, passo 3). **Risco**: NFKC no Rust exige um
  crate cuja versão do Unicode pode diferir da ICU do Node; os vetores de NFKC em `conformidade.jsonl`
  (`borda:fullwidth_nfkc`) são a prova (§11).
- **Falha fechada (SR-061)** e **não localizado (SR-054)**: tipos `falha_redact` e `nao_localizado` declarados no arquivo,
  para os dois lados usarem o mesmo texto.

## 8. `REDACT_VERSION` e forma canônica

`REDACT_VERSION = "<catalog_version>+<sha256(forma canônica)[0..12]>"` (SR-067), gravado em toda linha de spool e em
todo evento normalizado.

**Valor vigente (conferido no disco em 2026-10-28):** `1.1.5+bdee269181d2` (linha `meta` de `conformidade.jsonl`, 356 casos; a 1.1.4 era `1.1.4+59cfe1372587`, 323 casos;
forma canônica de 73 723 bytes UTF-8, SHA-256 `59cfe1372587df154624861aff755aa163ad50c4bc6a23942345411d8b7d4673`, calculado
com `canonicalizeRedactRules`). **Desde a 1.1.0 só `catalog_version` mudou** (nenhuma regra mudou): as revisões 1.1.1,
1.1.2 e 1.1.3 existem para carregar a SEC-004b, e a 1.1.4 a CORR-04 (§6.7), todas mudanças de motor. A 1.1.0 era
`1.1.0+5b6167a21da1` e a 1.1.3 `1.1.3+3a6a25388daa`; as anteriores à 1.1.4 estão superadas.

Forma canônica = **JSON canônico RFC 8785 (JCS)** do arquivo validado: chaves ordenadas por unidade de código UTF-16,
sem espaços, strings escapadas como `JSON.stringify`, números como `Number#toString`. Restrições do formato que tornam
a implementação trivial e idêntica nos dois lados: chaves só ASCII (a ordem UTF-16 = ordem de bytes), **só inteiros**
(sem `4.0` × `4`), **sem valores padrão** (o objeto validado tem exatamente as chaves do arquivo). No TS:
`canonicalizeRedactRules(file)` (em `@escritorio/contracts`) e `computeRedactVersion(file)` (em `engine.ts`, com o
SHA-256 em TS puro de `sha256.ts`). No Rust: `serde_json::to_string(&value)` com o `Map` padrão (`BTreeMap`, sem
`preserve_order`), no `build.rs`, produz os mesmos bytes.

- **Não confundir** o `REDACT_VERSION` (hash da forma canônica) com o SHA-256 dos **bytes** do `rules.json` em disco
  (hoje `a7c49f106e417834cf6fb9aa60a8b6e4e8cc5b8c4f3e25e40e12307d56b6482b`): o segundo muda com espaço em branco ou
  ordem das chaves, o primeiro não.
- Qualquer mudança de regra muda a versão (teste em `version.test.ts` e `redact-rules.test.ts`). Uma mudança de
  semântica do motor sem mudança de regra **não** muda o `REDACT_VERSION` sozinha: por isso o §2 exige subir o
  `catalog_version` junto (foi o que a 1.1.0 fez).
- O binário do hook expõe o `REDACT_VERSION` embutido; o ingestor compara com o seu e reaplica quando diferente
  (SR-052, RX-30). O comparador (§9) confere que os dois lados calculam o mesmo valor.

## 9. Validação e o que cada implementação precisa fazer

1. **Schema**: `RedactRulesFileSchema` (zod) no TS; no Rust, parse estrito do mesmo formato no `build.rs` (campo
   desconhecido ou ausente → o **build falha**; em runtime o hook não grava conteúdo, só metadados).
2. **Subconjunto**: `findRegexSubsetViolations` sem violações; cada padrão compila nos dois motores; nenhum casa vazio.
3. **ReDoS (SR-071, SEC-017)**: `packages/core/src/redact/redos.test.ts` roda a análise estática com
   **`recheck` 4.5.0, backend `pure`** (`RECHECK_BACKEND=pure`, o checker Scala.js no mesmo processo: sem o JAR Java,
   que está corrompido no Windows, nem binário nativo) sobre os **69 padrões** (42 regras + 10 + 17 exclusões),
   com **3 sementes fixas: 20261028, 1 e 42** (uma só semente esconde ou revela por acaso um caso polinomial; o fuzzer do
   recheck é aleatório). Todo padrão tem de sair `safe` nas três. Mais: teste adversarial por regra com 1 MiB
   (`a`×N, `=`×N, `%`×N, `\`×N, `-----BEGIN `×N, `eyJ`×N, prefixo repetido, cadeias de palavra-chave) em ≤ 50 ms
   por regra e o motor inteiro nas mesmas entradas em ≤ 200 ms (SR-062). Os ataques que o recheck já apontou ficam como
   regressão.
4. **Vetores**: cada `positive` mascara exatamente `masked` e mantém `preserved`; cada `negative` fica intacto (TS:
   `rules.test.ts`/`redact-rules.test.ts`; Rust: os mesmos casamentos).
5. **Conformidade (SR-068)** = os dois motores produzem **a mesma saída, byte a byte**, para:
   - `packages/core/src/redact/__fixtures__/conformidade.jsonl` (323 casos: os vetores positivos e negativos de cada
     regra, os vetores das exclusões e as bordas `borda:*`; a primeira linha é `{"meta":true,"redact_version":…,"casos":…}`).
     **TS:** `conformance.test.ts` confere o arquivo contra o motor (`REDACT_WRITE_CONFORMANCE=1` o regera depois de
     uma mudança de regra ou de motor). **Rust:** `packages/hooks/native/crates/escritorio-redact/tests/conformance.rs`;
   - `regressao.jsonl` (achados da revisão, `P-R…`/`N-R…`; Rust: `tests/corpus.rs`) e o corpus de segredos
     (`docs/seguranca/corpus-segredos.md`), com as cinco métricas de SR-068;
   - o **comparador** `node packages/hooks/scripts/redact-compare.mjs [--build]` roda corpus, regressão e conformidade
     pelos dois lados e exige **100 % de igualdade**: `redactText` byte a byte e `redactEvent` em JSON canônico
     (chaves ordenadas). Confere também a forma canônica e o `REDACT_VERSION`. A **falha fechada** conta como igual
     quando os dois lados falham pelo **mesmo motivo**: o `redact-cli` devolve `{"error": "<motivo>"}`, e o TS devolve o
     marcador `[REDACTED:falha_redact]` (texto) ou o payload `{redact_falhou, motivo, tamanho}` (evento); os ids nesse
     caso são listados à parte. Imprime só ids e contagens; sai com código 1 em qualquer divergência.
6. **Versão**: o binário do hook expõe o `REDACT_VERSION` embutido; o ingestor compara com o seu e reaplica quando
   diferente (SR-052, RX-30).

## 10. Prova de compatibilidade e custo de partida no hook (registro histórico da v0)

Esta seção é o registro da prova da v0 (27/10), que sustentou o formato e o subconjunto de regex; a prova da v1 é a
conformidade do §9. Os números de custo de partida valem como ordem de grandeza para o catálogo de 42 regras.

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
que orientaram a O1 (packages/hooks/native):

1. **Compilar sob demanda pelo pré-filtro de literais** (`literals`, busca com `memchr::memmem`/`str::contains`): cada
   processo do hook vê um único payload e, nos 37 payloads reais, a mediana é 0 regras acionadas (p95 ≈ 5 ms).
2. Limites: ≤ 1.024 nos tokens e headers; só o corpo PEM (16.384) e o payload do JWT (8.192) ficam grandes, e são as
   regras com literal mais raro (`-----BEGIN `, `eyJ`). A cauda de token (§6.4) é o que cobre o que passa desses limites.
3. Evitar `case_insensitive` em regras com classe grande: o custo vem das classes, não da palavra-chave.
4. `RegexSet` não reduz a partida; só vale como triagem se muitas regras forem acionadas no mesmo payload.
5. Avaliar DFAs serializados no build (`regex-automata`, desserialização sem custo de compilação) para as regras caras,
   com os grupos resolvidos só no trecho casado.
6. Orçamento: o `observe` custa p95 65 ms por processo (piso do SO ≈ 57 ms); o `redact` no hook deve somar ≤ 10 ms p95
   no catálogo final (medir no binário de produção, `tests/perf/hooks`).

## 11. Riscos e pendências

- **SEC-004 residual (marcador forjado que corta um token antes do mínimo da regra).** Um `[REDACTED:…]` forjado no
  meio de um token, **antes** do mínimo de caracteres da regra de formato (`ghp_` + 10 caracteres + marcador + resto;
  `Bearer` com menos de 8 caracteres antes do marcador), faz a regra de formato **não casar**; o token só é pego por uma
  regra de contexto (atribuição, `Bearer` com palavra-chave, entropia). Fechar isso exigiria uma visão "sem marcadores",
  com risco alto de falso positivo nas saídas do próprio hook. Risco aceito, vale para os dois motores (§6.5). O
  marcador em si nunca é reescrito.
- **SEC-004b: o que fica em claro.** Só os pedaços feitos de `KEPT` (espaço, tab, CR, LF e `, ; . : ) ] } > ' " @`):
  um segredo partido caractere a caractere entre marcadores forjados vaza, no máximo, esses caracteres. Parâmetros de
  formatação ANSI com `;` (`ESC[38;5;196m`) na borda de um valor ficam fora do casamento, com ou sem marcador; é
  formatação, não SEC-004b.
- **Efeito colateral da SEC-004b.** Um `\n` escapado colado a um marcador (`"[REDACTED:chave_privada]\n"`) deixou de
  ser isento e ganha um segundo marcador (`[REDACTED:segredo]`); e o `@host/caminho` depois de `x-access-token:
  [REDACTED:senha]` também é mascarado (§6.5). Mais mascaramento, nunca menos (P-041 do corpus).
- **Limite de propagação (4096 unidades UTF-16).** Um valor mascarado maior que isso não é procurado nas outras
  ocorrências da mesma string; depende de a sua própria regra pegá-lo de novo (PEM, JWT, `Bearer`). Um valor longo que só
  uma regra de contexto (atribuição, `kind` sem cauda) detecta, e que reaparece **sem** o contexto, pode ficar em claro
  na segunda ocorrência. A cauda de token (§6.4) cobre `jwt` e `header`; os demais `kind` não têm cauda.
- **Máscara de base64 por excesso (SEC-005).** Uma sequência base64 imprimível além da 64.ª, ou truncada sem acerto, é
  mascarada **mesmo sem segredo** (`base64_nao_examinado`): perda de legibilidade aceita; o oposto seria um limite
  que deixa passar. Uma sequência **binária** (< 900‰ imprimível) além do limite continua em claro: não é texto, e um
  segredo ali só aparece se codificado de modo que o decodificado seja texto.
- **Densidade.** Mais de 16 384 trechos numa passada levam à falha fechada (a string inteira vira `falha_redact`): um
  texto adversarial pode forçar a perda do conteúdo, nunca o vazamento.
- **Gitleaks**: os vetores sintéticos com formato real (`ghp_EXEMPLOFALSO…`, `AKIAEXEMPLOFALSO2345`, PEM) podem disparar o
  scanner do repositório. Pedido ao lead-seguranca, feito na v0: allowlist **por caminho** para
  `packages/core/redact/rules.json`, `packages/core/src/redact/__fixtures__/*.jsonl` e
  `packages/contracts/redact/*.example.json` (mesma política do corpus). Situação não reverificada nesta revisão.
- **NFKC e percent-decode** precisam de implementação idêntica nos dois lados (§7): a conformidade (§9, item 5) é o que
  prova. A versão do Unicode do crate de NFKC no Rust e da ICU do Node deve ser fixada e os casos de NFKC mantidos nos
  vetores.
- **Conformidade do Rust com o catálogo 1.1.4.** O crate `escritorio-redact` está em paridade com o TS (SEC-005,
  SEC-018, SEC-004b e CORR-04). Rodado pelo lead-backend #11 na O1-BE-02-CORR-04: comparador `redact-compare.mjs --build`
  com `redactText` 501/501 e `redactEvent` 29/29 (o `P-R037` falha fechado nos dois, motivo `exception`);
  `tests/conformance.rs` 322/322 (fora só `borda:surrogate_solto`, o caso do substituto UTF-16 solto). Qualquer mudança
  de semântica ou de regra volta a exigir os dois resultados em 100 %.
- **CORR-04: evento inteiro perdido por um número.** Um valor mascarado em algum campo (ou um segredo registrado) que
  reaparece como **número** JSON no mesmo evento faz o evento inteiro virar o payload de falha (§6.2, regra 2): não há
  como mascarar um número no lugar sem mudar o tipo do campo. Perda de conteúdo, nunca vazamento; quem controla o
  conteúdo consegue provocar isso só repetindo, como número, um valor que já foi mascarado.
- **CORR-04: mais base64 mascarado por excesso.** A sequência coberta em parte agora conta no limite de `max_sequences`
  (§6.3): um texto com muitas sequências assim pode empurrar blobs imprimíveis inócuos para `base64_nao_examinado`.
- **CORR-04: rótulo da união.** O tipo do marcador de uma união depende da ordem de busca (§6.7, regra 3); a ordem dos
  segredos registrados é a mesma nos dois motores. Diferença latente sem vetor: registrar de novo o **mesmo** valor com
  outro tipo troca o tipo no TS e mantém o primeiro no Rust (só o rótulo; o que é mascarado é igual).
