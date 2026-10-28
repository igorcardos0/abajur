STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O1-BE-02a.2 (com a retomada O1-BE-02a.2r) | Agente: backend-dados-cache

> Ressalvas: (1) dois números do bench de SR-062 ficam acima da meta. São do motor e não deste arquivo de regras:
> o p95 de `redactEvent` ≤ 8 KiB e o MB/s do JSON de fixture. Ver "Bench". (2) O veredito do recheck depende da semente,
> e a 1.0.3 já dava `safe` com outras sementes. Ver "ReDoS". (3) Redigi a seção "Paridade com o Rust" sem ver o código
> Rust da instância #3.

## Identificação final do catálogo

| Item | Valor |
|---|---|
| Arquivo | `packages/core/redact/rules.json` (36 regras, `format_version` 1) |
| `catalog_version` | **1.0.4** |
| `REDACT_VERSION` | **`1.0.4+a4ffd20dd1c2`** |
| sha256 do arquivo em disco (`sha256sum`) | **`bc5212fa2e7c6766ca17a8a8fbfab1a1214904bf0dd6aaf8f8f246daf6092774`** (67 566 bytes) |
| sha256 da forma canônica JCS (`canonicalizeRedactRules`) | `a4ffd20dd1c24a78f714f2412cfb791f138c06b42180e5739a05e543a0b12aa1` (50 238 bytes) |
| Gravado em | 2026-10-28 02:57:06 -03:00 (mtime do arquivo). **A partir deste relatório o arquivo não muda mais** |

## Histórico 1.0.0 → 1.0.4

Os horários e hashes vêm das mensagens que a sessão anterior mandou ao lead. Os hashes de 1.0.2 e 1.0.3 foram
recalculados das cópias guardadas no scratchpad daquela sessão. As `REDACT_VERSION` foram calculadas com `computeRedactVersion`.

| Versão | Gravada em (-03:00) | sha256 do arquivo | `REDACT_VERSION` | Motivo |
|---|---|---|---|---|
| 1.0.0 | 2026-10-28 00:30:18 | `845b15e4cf1e0205fc504ff1a446d6e96f4780032d590c302fdb4ce7d88c2ea2` | `1.0.0+38130c6ff0e5` | Primeiro catálogo de produção: 36 regras SR-057/SR-058, validado no schema, 0 violações do subconjunto |
| 1.0.1 | 2026-10-28 00:52:05 | `b5146710fbd841cbc33e003a4b05cee08ec9520df6376981fafb41e0382b1d4c` | (não recalculada: a cópia não existe mais) | ReDoS: o recheck acusou polinomial em `cli_docker_login`, `cli_mysql_password` e `entropy_near_keyword`, e as três foram reescritas. Desempenho: as três `assignment_*` passaram a ancorar na palavra-chave, sem o grupo `lead` |
| 1.0.2 | 2026-10-28 01:12:49 | `8fe2ccae041fa4744171a516256e2631773757d76c562e1b6f10a87f2874ce9c` | `1.0.2+dd9831876f78` | Recall: `entropy_near_keyword` passou de 2 para 4 palavras curtas, porque o property tinha 0 % de recall em "a secret do serviço é …", em que o `ç` parte a palavra. Limiar de entropia mantido em 4,0 bits |
| 1.0.3 | 2026-10-28 01:50:21 | `841cd3190027cf9fcf4c5c2b903557fbbba0e12e1d50fee872ff722a340edf32` | `1.0.3+98720e4c0e21` | ReDoS/desempenho: os 4 grupos opcionais irmãos da entropia viraram grupos aninhados. Com 1 MiB de `token: "x` o tempo caiu de 362 ms para ~100 ms (máquina carregada) |
| **1.0.4** | **2026-10-28 02:57:06** | **`bc5212fa…6092774`** | **`1.0.4+a4ffd20dd1c2`** | ReDoS: o recheck 4.5.0, com a semente do teste, ainda achava a 1.0.3 `vulnerable, 3rd degree polynomial`, com o ataque `'token\x00passwd'.repeat(910)+…`. A regra `entropy_near_keyword` passou a aceitar **até 3 palavras de até 9 caracteres**; antes eram 4 de até 12. Entrou também um vetor positivo com 3 palavras. Nada mais mudou no arquivo |

### Diff da 1.0.4 (só `entropy_near_keyword`)
- `pattern`: `(?<context>KW W{0,16} S{1,4} (?:W{1,9} S{1,4} (?:W{1,9} S{1,4} (?:W{1,9} S{1,4})?)?)?)(?<secret>W{20,512})`, com
  `W = [A-Za-z0-9+/=_-]`, `S = [^A-Za-z0-9+/=_\r\n\\-]` e `KW` igual ao anterior.
  - Antes: 4 níveis com `W{1,12}`.
  - `W` e `S` são disjuntos, e uma palavra (≤ 9 caracteres seguidos de `S`) nunca se confunde com o segredo (≥ 20). Por isso o
    casamento é único e o resultado é o mesmo da 1.0.3, exceto nas janelas que agora ficam de fora: 4 palavras, ou palavras de 10 a 12 caracteres.
- `description`: "até 3 palavras de até 9 caracteres separadas".
- `tests.positive`: entrou `"o token do serviço é Pq7Wm3Xk9Rt2Lv8Ny4Bz6Hs"`, um valor sintético com 3 palavras: `do`, `servi`, `o`.
- Vetores de conformidade regenerados com `REDACT_WRITE_CONFORMANCE=1`: 258 casos, ou seja, os 257 de antes mais esse vetor novo.
  Comparei o arquivo novo com o da 1.0.3 e nenhuma outra saída mudou. Só mudou a linha `meta`.

### Por que esta forma (e não as alternativas)
Como o recheck chegou ao veredito: o fuzz dele mede passos de uma VM própria de backtracking. Repetições limitadas,
como `{1,12}` dentro de 4 níveis opcionais, geram muitos caminhos nessa VM, e o fuzz extrapola isso para polinomial.
No V8 o custo por início é limitado, então o motor é linear, mas com constante alta.

Medi variantes, sempre `iu` e semente 20261028, salvo indicação:

| Variante | recheck | Observação |
|---|---|---|
| 1.0.3 (4 × `{1,12}`) | **vulnerable** (3º grau, semente 20261028); `safe` com as sementes 1 e 42 | O veredito depende da semente |
| 4 × `{1,8}` | **vulnerable** (2º grau, ataque `'a\x00senha'`) | Descartada |
| `{0,4}` plano em vez de aninhado | `safe`, mas viola o subconjunto (`nested_quantifier`) e é mais lenta | Descartada |
| 2 × `{1,12}`, 3 × `{1,12}`, 4 × `{1,10}`, 3 × `{1,7}`, 3 × `{1,8}`, 3 × `{1,8}` sep `{1,3}` | `safe` | — |
| **3 × `{1,9}` (escolhida)** | **`safe` com as sementes 20261028, 1 e 42** | Mantém o contexto de 3 palavras do property, com o menor custo nas cadeias de palavra-chave |

Menos de 3 níveis derruba o contexto "a secret do serviço é" do property, que leva a taxa de vazamento a ~17 %. Nenhum
caso do corpus precisa de mais de 0 palavras: o P-005 usa só o resto da palavra, `_access_key`.

## Métricas do corpus (SR-068)

Comando: `pnpm --filter @escritorio/core exec vitest run src/redact --maxWorkers=4` (03:08–03:11, 210 s) → **8 arquivos,
303/303 testes verdes**. Saída do `corpus.test.ts`:

```
casos: 135 do corpus + 7 de regressão (102 positivos, 40 negativos)
recall por trecho: 100.00 % (150/150)
falso positivo: 0.00 % (0/40); identificadores: 0
preservação: 100.00 %
idempotência: 100.00 %
JSON válido (redactEvent, campos estruturais intactos): 100.00 % (21 casos)
falhas: nenhuma
```

- Corpus e regressão separados (script de conferência só com ids):
  - **corpus 146/146**;
  - regressão 4/4 (total 150/150).
- **P-065** (continuação de linha):
  - 2/2 trechos mascarados e 2/2 preservados;
  - regras disparadas: `openai_api_key` + 1 continuação;
  - idempotente.
- **P-094** (base64 → reescaneamento):
  - 1/1 trecho mascarado e 2/2 preservados;
  - regra disparada no texto decodificado: `github_token` (`base64=1`);
  - idempotente.
- Campos estruturais idênticos nos eventos das 3 fixtures `tests/fixtures/events/*.jsonl` (`engine.test.ts`, verde).

### Tabela regra × casos do corpus (SR-057)

Positivos em que a regra disparou (ids só) e `corpus_refs` declarados no arquivo:

| Regra | Tipo | Prioridade | Casos do corpus que dispararam (positivos) | `corpus_refs` do arquivo |
|---|---|---|---|---|
| `private_key_pem` | chave_privada | 100 | P-035, P-036, P-037, P-038, P-039, P-040, P-041, P-042, P-097 | P-035…P-042, P-097, N-031 |
| `private_key_pem_truncated` | chave_privada | 95 | — | N-031 |
| `jwt` | jwt | 90 | P-032, P-033, P-034, P-047 | P-032, P-033, P-034, P-047 |
| `anthropic_oauth_token` | anthropic_oauth | 87 | P-017 | P-017 |
| `anthropic_api_key` | anthropic_key | 85 | P-013, P-014, P-015, P-016 | P-013, P-014, P-015, P-016 |
| `url_userinfo` | senha | 85 | P-010, P-012, P-043, P-044, P-045, P-069, P-070, P-071, P-075, P-076 | os mesmos + N-033 |
| `telegram_bot_token` | telegram_bot | 82 | P-096 | P-096 |
| `github_token` | github_pat | 80 | P-006, P-007, P-008, P-009, P-011, P-067, P-080, P-087, P-091, P-093, P-094, P-095 | os mesmos + P-010, P-044 |
| `gitlab_token` | gitlab_token | 80 | — (P-012 sai inteiro por `url_userinfo`, prioridade maior) | P-012 |
| `aws_access_key_id` | aws_access_key | 80 | P-001, P-002, P-003, P-004, P-084 | os mesmos + N-022 |
| `slack_token` | slack_token | 80 | P-027, P-028 | P-027, P-028 |
| `webhook_url` | webhook | 80 | P-029 | P-029 |
| `stripe_key` | stripe_key | 80 | P-021, P-022, P-023, P-024, P-089 | os mesmos |
| `stripe_webhook_secret` | stripe_webhook | 80 | P-025, P-026 | P-025, P-026 |
| `google_api_key` | google_api_key | 80 | P-030, P-031, P-090 | os mesmos |
| `google_oauth` | google_oauth | 78 | — (só vetores sintéticos) | — |
| `npm_token` | npm_token | 80 | P-068, P-079, P-080 | os mesmos |
| `azure_storage_key` | azure_key | 80 | P-078 | P-078 |
| `vendor_api_token` | api_key | 80 | — (só vetores sintéticos) | — |
| `openai_api_key` | openai_key | 75 | P-018, P-019, P-020, P-065 | os mesmos |
| `url_signature` | assinatura_url | 72 | — (P-R004 da regressão) | — |
| `authorization_header` | bearer | 70 | P-046, P-048, P-049, P-050, P-051, P-052, P-085 | os mesmos + P-047, N-015, N-025, N-026 |
| `api_key_header` | api_key | 70 | P-054 | P-014, P-054, N-037 |
| `cookie_header` | cookie | 65 | — | P-032 |
| `powershell_securestring` | senha | 55 | P-063 | P-063 |
| `cli_user_password` | senha | 55 | P-053, P-085 | P-053, P-085 |
| `cli_password_flag` | senha | 55 | — | N-012 |
| `cli_docker_login` | senha | 55 | P-074 | P-074 |
| `cli_mysql_password` | senha | 55 | P-072 | P-072 |
| `netrc_password` | senha | 55 | — (só vetores sintéticos) | — |
| `assignment_double_quoted` | segredo | 50 | P-004, P-056, P-082, P-086 | os mesmos + P-016, N-010 |
| `assignment_single_quoted` | segredo | 50 | P-057, P-061, P-086, P-088 | os mesmos + P-019 |
| `assignment_keyword` | segredo | 50 | P-003, P-055, P-058, P-059, P-060, P-066, P-073, P-077, P-081, P-083, P-084, P-085, P-092, P-098 | os mesmos + P-004, P-056, P-057 e os negativos N-010, N-011, N-013–N-017, N-027, N-032, N-037 |
| `assignment_table` | segredo | 50 | P-064 | P-064 |
| `assignment_call_args` | segredo | 50 | P-062 | P-062 |
| `entropy_near_keyword` | token_opaco | 10 | P-005 | P-005, N-001, N-002, N-004, N-006, N-008, N-018–N-021, N-028, N-029, N-034 |
| (continuação de linha) | mesmo tipo do trecho anterior | — | P-065 | — |

Quando um caso aparece em `corpus_refs` mas outra regra disparou, a regra de prioridade maior ficou com o trecho, como
manda o contrato. Os vetores sintéticos de todas as 36 regras passam em `rules.test.ts`.

## Property (SR-069) e fuzz (SR-070)

Mesma execução de 03:08:
- **Property**: ≥ 10 739 execuções válidas por tipo, semente `20261028` + índice do tipo, e **0 vazamentos em todos os
  tipos**, com uma exceção: `token_opaco_perto_de_palavra_chave` teve **66/10 862 (0,61 %)**.
  - Esse número é idêntico ao da 1.0.3 e está dentro do `maxLeakRate` de 1 % do complemento de entropia.
  - A 1.0.4 não piorou nada: as 6 frases de contexto do gerador têm no máximo 3 palavras.
  - Continuação de linha exercitada: 12/1 173, 15/1 219 e 5/376 nos tipos com prefixo.
- **Fuzz**:
  - 200 000 mutações do corpus (30,9 MB de texto) em 25,6 s, com 0 falha fechada;
  - 1 MiB em 71 ms, 4 MiB em 309 ms e 8 MiB em 1 180 ms;
  - 9 MiB → falha fechada (`too_large`).

## ReDoS (SR-071) — medição isolada

Comando: `pnpm exec vitest run src/redact/redos.test.ts --maxWorkers=1`, **com o arquivo rodando sozinho**, sem
nenhum outro teste em paralelo. Rodou das 03:14 às 03:17, levou 169 s, com a máquina a ~20 % de CPU → **38/38 verdes**.

```
recheck: 63/63 safe
adversarial: 615 entradas de 1 MiB no engine completo
pior regra (SR-071): entropy_near_keyword 23.5 ms CPU / 22.1 ms parede "apikey"; slack_token 19.8 ms CPU / 17.1 ms parede "xoxb-AAAAAAAAAAAAAAA "; stripe_key 15.5 ms CPU / 14.2 ms parede "sk_live_AAAAAAAAAAAAAAA "; url_userinfo 8.0 ms CPU / 3.7 ms parede "://AAAAAAAAAAAAAAA "; cli_password_flag 7.8 ms CPU / 4.7 ms parede "-"
pior denso: assignment_keyword 70.0 ms CPU / 56.2 ms parede "token: "; entropy_near_keyword 62.5 ms CPU / 62.5 ms parede "secretx "; assignment_double_quoted 39.0 ms CPU / 30.4 ms parede "senha: \"x"; api_key_header 31.0 ms CPU / 23.3 ms parede "x-vault-token: "; authorization_header 23.5 ms CPU / 20.7 ms parede "authorization: "
pior engine completo: 140 ms CPU "x-auth-token="
```

| As 5 piores regras (entradas de SR-071) | CPU da thread (média de 4 varreduras) | Parede (melhor) | Entrada |
|---|---|---|---|
| `entropy_near_keyword` | 23,5 ms | 22,1 ms | `"apikey"` × N |
| `slack_token` | 19,8 ms | 17,1 ms | `"xoxb-AAAAAAAAAAAAAAA "` × N |
| `stripe_key` | 15,5 ms | 14,2 ms | `"sk_live_AAAAAAAAAAAAAAA "` × N |
| `url_userinfo` | 8,0 ms | 3,7 ms | `"://AAAAAAAAAAAAAAA "` × N |
| `cli_password_flag` | 7,8 ms | 4,7 ms | `"-"` × N |

- **Todas as 36 regras ficam em ≤ 50 ms** por entrada adversarial de 1 MiB. A pior é 23,5 ms.
- **Pior denso** (uma tentativa ou casamento a cada poucos caracteres; meta ≤ 200 ms de SR-062): `assignment_keyword`
  70 ms e `entropy_near_keyword` 62,5 ms.
- **Pior do engine completo: 140 ms de CPU, dentro dos ≤ 200 ms.**
- Na execução com os 8 arquivos em paralelo (03:08) os números foram estes: pior regra `slack_token` 43 ms, pior denso
  `assignment_keyword` 86 ms, engine 125 ms. Todos ficaram dentro das metas.

O que mudou no `redos.test.ts`:
- **Backend do recheck `pure`** (`process.env.RECHECK_BACKEND ??= 'pure'`).
  - No modo `auto`, o recheck tentava o binário nativo (ausente no Windows) e depois `java -jar`. O JAR em
    `node_modules` está corrompido ("Invalid or corrupt jarfile"), e por fim caía num pool de 1 worker.
  - O `pure` roda o mesmo checker Scala.js na própria thread. Os vereditos são iguais, a mensagem do JAR some e nenhum
    processo `java` é criado. Não rodei `pnpm install`.
- **CPU da thread** (`process.threadCpuUsage`) em vez do CPU do processo.
  - O `cpuUsage` soma as threads de GC e as dos workers. Numa execução isolada ele marcou 55 ms de CPU para uma
    varredura de 35 ms de parede, e isso derrubou o teste à toa.
  - O resultado é a **média de 4 varreduras** depois de 1 de aquecimento. No Windows o contador avança de 15,6 em
    15,6 ms; antes se usava o mínimo de 3 medidas, que só podia dar 0, 15,6, 31,2 ou 46,9.
- **Novas entradas densas**:
  - as strings de ataque do recheck (`'token\x00passwd'`, `'a\x00senha'`) em todas as regras;
  - para a regra de entropia, as **cadeias de palavra-chave**: palavra-chave sozinha, completada até 7/9/10/12
    caracteres, ou duas coladas, seguidas de `\x00`, espaço, `: ` ou ` é `.
  - As 5 entradas mais caras de cada regra voltam a rodar no engine completo.
- **Antes e depois em cadeias de palavra-chave** (só esta regra, 1 MiB, CPU da thread):

| Entrada | 1.0.3 | 1.0.4 |
|---|---|---|
| `'token\x00passwd'` | 101,5 ms | 19,8 ms |
| `'passwdchave: '` | 101,5 ms | 23,5 ms |
| `'tokenbearer\t'` | 90,0 ms | 23,5 ms |
| `'password: "x'` | 58,5 ms | 47,0 ms |

  O teste antigo não cobria nenhuma dessas entradas. No pior caso, sob carga, a 1.0.3 chegou a 155–349 ms de parede,
  o que estourava o orçamento do engine.

## Bench (SR-062)

Comando: `pnpm --filter @escritorio/core exec vitest bench --run src/redact --maxWorkers=1`. Rodou às 03:12, com
45–67 % de CPU ocupada por outros agentes.

| Métrica | Medido | Meta | Situação |
|---|---|---|---|
| `redactEvent` ≤ 8 KiB | p50 0,581 ms · **p95 1,249 ms** · p99 1,784 ms | p95 ≤ 1 ms | **acima da meta** |
| Texto de 1 MiB, comum | **35,9 MB/s** (p50 29 ms) | ≥ 20 MB/s | ok |
| Texto de 1 MiB, JSON de fixture (muitos escapes) | 9,1 MB/s (p50 116 ms) | ≥ 20 MB/s | abaixo da meta (caso extremo de escapes) |
| Pior caso adversarial de 1 MiB | **67 ms** (por entrada: 41/39/34/20/37/67/10/8/41) | ≤ 200 ms | ok |
| Eventos de 4 KiB | **2 795 eventos/s** (média 0,358 ms) | ≥ 2 000/s | ok |

- **A 1.0.4 não causou o p95 alto.** Rodei os dois catálogos intercalados no mesmo motor, 3 000 amostras: 1.0.3 deu
  p50 0,548 / p95 1,098 ms, e 1.0.4 deu p50 0,545 / p95 1,080 ms.
- **Perfil de CPU do evento de 8 KiB**:

  | Onde | CPU |
  |---|---|
  | Alternância do pré-filtro de literais | 12 % |
  | `url_userinfo` (começa num grupo `lead` sem literal fixo) | 10,8 % |
  | `findBase64Sequences` | 9,2 % |
  | `assignment_*` | ~17 % |
  | Regra de entropia | 2,3 % |

  Pendência de otimização do motor; ver abaixo.

## Paridade com o Rust (instância #3)

O hook nativo precisa fazer **igual**. A referência é este motor (`engine.ts`, `views.ts`, `walker.ts`); os vetores byte
a byte estão em `packages/core/src/redact/__fixtures__/conformidade.jsonl` (258 casos, `meta.redact_version` =
`1.0.4+a4ffd20dd1c2`).

1. **Versão**: `REDACT_VERSION = catalog_version + "+" + sha256(JCS)[0..12]`, calculado sobre a forma canônica de
   `canonicalizeRedactRules`, não sobre os bytes do arquivo. O `build.rs` já faz `format!("{catalog}+{sha[..12]}")`.
   Confira que o sha dele é da forma JCS, e não do arquivo; o valor esperado é `a4ffd20dd1c2`.
2. **Compilação**: cada regra vira `(?u)` + `(?i)` se `case_insensitive`. Case-insensitive = *simple case folding* do
   Unicode, como a flag `iu` do JS e o `(?i)` do crate `regex`: `ſ` (U+017F) casa `s`, e `K` (U+212A) casa `k`.
   - Uma classe negada sob `i` exclui também essas variantes.
   - Vetores `kelvin_ci`, `kelvin_na_palavra_chave` e `s_longo_ci`.
3. **Ordem**: regra-major.
   - Regras por `priority` decrescente; no empate vale a ordem no arquivo.
   - Cada regra percorre **todas as visões, na ordem** `raw` → `json_unescape` → `json_unescape_2` → `clean` →
     `percent_decode`.
   - Uma visão com texto idêntico a outra anterior é pulada.
4. **Casamentos**: leftmost-first sem sobreposição, como o `find_iter` do `regex` e o `exec` com `g`.
   - Para cada casamento, pega o grupo `mask_group`. Se ele estiver vazio ou ausente, ignora o casamento.
   - Depois aplica os pós-filtros, nesta ordem:
     - entropia: ≥ `min_length` **code points** e Shannon por code point em **milibits com floor** ≥
       `min_millibits_per_char`, com `log2` em f64;
     - `identifier_exclusions`;
     - `reference_exclusions`.
5. **Sobreposição**:
   - Os marcadores `[REDACTED:<tipo>]` já presentes ficam protegidos.
   - Um trecho que se sobrepõe a outro já aceito é descartado.
   - Exceção: se a mesma regra achar, em **outra** visão, um trecho que contém todos os anteriores dela, fica a união.
6. **Offsets**: cada visão mapeia unidades **UTF-16** de volta para o original. O Rust trabalha em bytes UTF-8, então
   precisa mapear para o original da mesma forma.
   - Toda codificação do valor fica dentro do trecho: escapes, ANSI e invisíveis.
   - Uma expansão NFKC, como `ﬁ` → `fi`, mapeia a peça inteira.
   - Se o mapa não resolver, a string inteira vira `[REDACTED:nao_localizado]`.
7. **Visão `clean`**:
   - remove ANSI CSI/OSC, U+200B–U+200D, U+2060, U+FEFF e U+00AD;
   - converte U+00A0 e U+202F em espaço;
   - converte CRLF em LF;
   - aplica **NFKC por code point**, na tabela Unicode do Node 24 (ICU do V8). Normaliza code point a code point, não a
     string inteira, então não junta combinantes entre code points.
8. **`json_unescape`** (profundidade 2): só as sequências `\" \\ \/ \b \f \n \r \t \uXXXX`. Uma sequência inválida fica
   como está. **`percent_decode`**: `%HH` em UTF-8 estrito; `+` **não** vira espaço.
9. **Segredos conhecidos e propagação**:
   - os valores ≥ 12 code points aceitos numa passada são procurados de novo em todas as visões;
   - no texto cru, também nas formas JSON-escape (1× e 2×), percent (maiúsculo e minúsculo) e base64 alinhado (std e
     url, se ≥ 16).
10. **Continuação de linha**, logo depois de um trecho:
    - `\r?\n`, recuo de 1 a 64 espaços ou tabs e token `[A-Za-z0-9+/=_-]` de 20 a 512 caracteres que termina na linha;
    - o token passa no limiar de entropia e fica fora das exclusões;
    - recebe o mesmo tipo do trecho anterior.
11. **Base64** (1 nível, só no texto cru):
    - candidatas são corridas máximas de `[A-Za-z0-9+/_-]` mais até dois `=`, com tamanho ≥ 24, no máximo 64 por string;
    - cada uma é decodificada (até 16 KiB);
    - se ≥ 900‰ dos code points forem imprimíveis, é reescaneada com as regras e os segredos conhecidos;
    - um acerto mascara a sequência **inteira**.
12. **Ponto fixo**: repetir a passada até o texto parar de mudar, no máximo 6 vezes. Na 7ª, falha fechada.
13. **Falha fechada** (o texto vira `[REDACTED:falha_redact]`):
    - entrada > 8 MiB (`too_large`);
    - exceção;
    - orçamento de tempo estourado: 1 000 ms + 250 ms por MiB por texto;
    - mais de 16 384 trechos numa passada (`budget_exceeded`).
    - No walker, o payload vira `{redact_falhou:true, motivo, tamanho}`.
14. **Imagens**: `data:image/*;base64,` com mais de 16 384 caracteres vira `[IMAGEM_OMITIDA]` antes da primeira passada.
15. **Pré-filtro de literais**: só uma otimização, que não pode mudar o resultado. Uma regra roda numa visão só se algum
    literal dela aparecer na visão; nas regras `i`, a comparação é feita com case folding. As regras
    `cli_mysql_password` e `cli_docker_login` usam o literal como **contexto**.

Não li o código Rust da instância #3. Esta lista descreve o lado TS; a prova de paridade fica nos vetores de conformidade.

## Ajustes propostos ao formato v0 (`docs/contratos/redact-regras.md`) — não alterei o contrato

1. **`entropy.after_keyword_max_chars` (32)** é só declarativo: nenhum motor o aplica, e o subconjunto, sem lookaround,
   não consegue expressar "≤ 32 caracteres no total".
   - A janela real da 1.0.4 é de até 16 + 4 + 3 × (9 + 4) = 59 caracteres; na 1.0.3 eram 84.
   - Proposta: aplicar o limite como pós-filtro nos dois motores, comparando o início do grupo `secret` com o fim da
     palavra-chave, ou tirar o campo.
2. **Fixar a análise estática**: o veredito do `recheck` muda com a semente. A 1.0.3 era `vulnerable` com 20261028 e
   `safe` com 1 e 42. O contrato e o SR-071 devem fixar a ferramenta, a versão, o backend (`pure`) e a semente, e de
   preferência exigir `safe` em 3 sementes.
3. Registrar no contrato a semântica de **case folding** (item 2 da paridade) e o uso de `literals` como contexto.
4. Divergência de caminho, que continua: o arquivo de produção está em `packages/core/redact/rules.json` (briefing do
   techlead), não em `packages/contracts/redact/`.

## Arquivos
- alterado: `packages/core/redact/rules.json` — 1.0.4. Muda só `entropy_near_keyword`: padrão, descrição e um vetor positivo.
- alterado: `packages/core/src/redact/redos.test.ts` — backend `pure` do recheck, CPU da thread com média de 4
  varreduras, entradas densas novas (cadeias de palavra-chave e strings de ataque do recheck), saída com as 5 piores
  regras, as 5 piores densas e o pior do engine.
- regenerado: `packages/core/src/redact/__fixtures__/conformidade.jsonl` — 258 casos, `1.0.4+a4ffd20dd1c2`.
- alterado: `packages/core/src/redact/README.md` — linha do `redos.test.ts` (backend, CPU da thread, entradas densas);
  o resto só foi reformatado pelo prettier.
- criado: este relatório.

## Verificação (evidência)
- `pnpm --filter @escritorio/core exec vitest run src/redact --maxWorkers=4` → 8 arquivos, 303/303 verdes (210 s).
- `pnpm exec vitest run src/redact/redos.test.ts --maxWorkers=1` (isolado) → 38/38; recheck 63/63 safe.
- `REDACT_WRITE_CONFORMANCE=1 … vitest run src/redact/conformance.test.ts` → regenerado; a verificação normal passa.
- `pnpm --filter @escritorio/core exec eslint src/redact --max-warnings 0` → 0 problemas (rodei de novo depois do prettier).
- `pnpm --filter @escritorio/core typecheck` → 0 erros (pacote inteiro).
- `prettier --check packages/core/src/redact packages/core/redact/rules.json` → ok.
- `vitest bench --run src/redact` → números na seção "Bench".
- `sha256sum packages/core/redact/rules.json` → `bc5212fa2e7c6766ca17a8a8fbfab1a1214904bf0dd6aaf8f8f246daf6092774`.
- Processos: não deixei nenhum `vitest`, `node` ou `java` rodando. Com o backend `pure`, o recheck não cria processo.

## Desvios do briefing
- A asserção de ReDoS não virou exceção: a regra foi reescrita e dá `safe`.
- O critério do teste de ReDoS mudou de CPU do processo para CPU da thread. Sem isso, o teste falhava à toa
  (`slack_token` marcava 55 ms de CPU para 35 ms de parede).
- As strings de ataque do recheck entraram no conjunto denso (≤ 200 ms), não no de 50 ms. Elas são cadeias de
  palavra-chave, com uma tentativa a cada 6–7 caracteres, da mesma família de `lit: `. Mesmo assim ficam em 19,8 ms
  e 39,3 ms na 1.0.4.

## Pendências e riscos
- **SR-062 p95 ≤ 1 ms para evento de 8 KiB**: o medido é 1,08–1,25 ms com a máquina carregada, e não depende do catálogo.
  - Pede otimização do motor (escopo `src/redact`), sem mudar a saída:
    - pré-filtro com autômato de literais (Aho-Corasick) em vez da alternância;
    - pular a varredura de base64 quando não houver corrida de 24 ou mais caracteres;
    - cache de visões por string no walker.
  - Também falta medir com a máquina livre. Sugiro uma tarefa curta separada.
- **JSON de fixture de 1 MiB a 9,1 MB/s**: é o caso extremo de escapes, com 2 visões `json_unescape` mais `clean` e
  `percent`. Mesma frente de otimização.
- **`url_userinfo`** (10,8 % do evento de 8 KiB) começa num grupo `lead` sem literal fixo. A regra poderia ancorar em
  `://`, mas isso muda o arquivo, que está congelado, e fica para uma 1.0.5 combinada com a instância #3.
- **Recheck**: o fuzz é heurístico e depende da semente. O teste usa a semente fixa 20261028, e a 1.0.4 deu `safe`
  também com 1 e 42. Uma regex nova pode flutuar entre `safe` e `vulnerable` sem mudar o custo real. O teste
  adversarial com tempo medido é a rede de segurança.
- **JAR corrompido** em `node_modules/recheck-jar`: deixou de bloquear com o backend `pure`. O lead-infra decide se
  reinstala.
- **Instância #3**: precisa embutir a 1.0.4. O `build.rs` lê o mesmo arquivo; a `REDACT_VERSION` esperada é
  `1.0.4+a4ffd20dd1c2`, e ela precisa conferir os 258 vetores.
