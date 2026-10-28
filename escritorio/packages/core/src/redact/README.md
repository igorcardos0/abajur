# `@escritorio/core/redact`: mascaramento de segredos

Motor de mascaramento do Escritório (RF-04, RNF-09, threat model §4.13 e SR-051 a SR-072). É puro e síncrono, sem
I/O e sem `node:*`, e roda no processo principal, em workers e no renderer. As regras são **dados** em
`packages/core/redact/rules.json`; o mesmo arquivo é embutido no hook nativo (Rust, `packages/hooks/native`).

## API

| Export                                                                                                   | O que faz                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REDACT_VERSION`                                                                                         | `"<catalog_version>+<sha256(JCS do rules.json)[0..12]>"` (SR-067). SHA-256 em TS puro (`sha256.ts`)                                                                                      |
| `redactText(text, { budgetMs? })`                                                                        | Mascara um texto. Nunca lança exceção; em falha devolve `[REDACTED:falha_redact]`                                                                                                        |
| `redactEvent(value, { budgetMs? })`                                                                      | Mascara qualquer valor do tipo JSON (chaves, valores, JSON dentro de string, passada final). Nunca lança exceção; em falha devolve `{ redact_falhou: true, motivo, tamanho }`            |
| `redactNormalizedEvent(event)`                                                                           | Mascara `target` e `payload` e grava `redact_version`. Os campos estruturais não mudam (SR-064). Devolve `RedactedEvent`                                                                 |
| `registerKnownSecret(valor, tipo?)` / `unregisterKnownSecret` / `clearKnownSecrets` / `knownSecretCount` | Segredos conhecidos em runtime (SR-060): só em memória, mínimo de 12 caracteres, casados em todas as codificações                                                                        |
| `getRedactStats()` / `resetRedactStats()`                                                                | Contadores por id de regra e motivo de falha fechada, além de `walkerMiss`, `continuation`, `base64`, `propagated`, `knownSecret`, `notLocated` e `imagesOmitted`. Nunca guardam valores |
| `createRedactor(rulesFile, hooks?)`                                                                      | Monta um redactor a partir de outro arquivo de regras (testes, reprocessamento). `hooks` existe só para testes                                                                           |
| `computeRedactVersion(file)`, `failClosedPayload(motivo, valor)`, constantes                             | Auxiliares                                                                                                                                                                               |

Orçamento de tempo padrão: `redactText` tem 1 000 ms + 250 ms por MiB; `redactEvent` tem 4 000 ms. Entrada acima de
8 MiB, exceção, orçamento estourado ou mais de 16 384 trechos mascarados numa passada levam à falha fechada (SR-061).

## Como funciona (uma passada)

1. Os marcadores `[REDACTED:<tipo>]` que já estão no texto ficam protegidos: nenhum trecho pode se sobrepor a eles (SR-056).
2. As **visões** são montadas em cadeia: `raw` → `json_unescape` ×2 (`\" \\ \/ \b \f \n \r \t \uXXXX`) → `clean` (remove
   ANSI CSI/OSC, U+200B–U+200D, U+2060, U+FEFF e U+00AD; U+00A0 e U+202F viram espaço; CRLF vira LF; NFKC **por code
   point**) → `percent_decode` (sequências `%HH` em UTF-8 estrito; `+` **não** vira espaço). Cada visão guarda um mapa
   esparso ("pieces") até a visão-mãe, e todo casamento é substituído no lugar certo do original. Uma visão igual à
   anterior não é varrida.
3. Os segredos conhecidos são procurados em todas as visões, mais as formas base64 alinhadas e percent-encoded no texto cru.
4. As **regras** rodam por prioridade decrescente (empate: ordem no arquivo); cada regra passa por todas as visões, na
   ordem. Antes, o pré-filtro de literais: uma varredura por visão com a alternância de todos os literais. Depois vêm os
   casamentos leftmost-first sem sobreposição, os pós-filtros (entropia, exclusões de identificador e de referência)
   e a regra de sobreposição: um trecho que se sobrepõe a um já aceito é descartado. **Exceção:** se a mesma regra
   acha, em outra visão, um trecho que contém os seus anteriores (token partido por um invisível), fica a união.
5. **Linha de continuação** (`entropy.continuation_line`): logo depois de um trecho mascarado, vem `\n`, recuo de 1 a
   64 espaços ou tabs e um token `[A-Za-z0-9+/=_-]` de 20 a 512 caracteres que termina na linha, com entropia
   ≥ limiar e fora das exclusões. Esse token também é mascarado, com o mesmo tipo (P-065).
6. **Base64** (1 nível): sequências do texto cru que ainda não foram mascaradas. Uma sequência é uma corrida máxima de
   `[A-Za-z0-9+/_-]` mais até dois `=`, com tamanho ≥ 24; valem no máximo 64 por string. Cada uma é decodificada (até
   16 KiB) e, se ≥ 900‰ dos code points forem imprimíveis, é reescaneada com as regras e os segredos conhecidos. Um
   acerto mascara a sequência inteira.
7. **Propagação**: todo valor aceito com ≥ 12 caracteres também é mascarado onde mais aparecer na string.
8. Cada trecho vira `[REDACTED:<tipo>]`.

`redactText` repete a passada até o texto parar de mudar (no máximo 6 vezes). Isso torna o `redact` idempotente por
construção. Uma imagem `data:image/*;base64,` com mais de 16 384 caracteres vira `[IMAGEM_OMITIDA]` antes da primeira
passada (SR-063).

`redactEvent` percorre objetos e arrays e trata chaves e valores:

- **Valores string:** cada valor é mascarado sozinho. Quando a chave passa no pré-filtro, o par `"chave":"valor"` é
  mascarado de novo, junto.
- **JSON dentro de string:** strings que começam com `{` ou `[` são reabertas até a profundidade 3 e reserializadas
  só quando algo mudou.
- **Valores fora de JSON:** blocos de imagem viram `{type:"image", omitido:true, mime, bytes}`; binários viram
  `{omitido:true, tipo:"binario", bytes}`; `BigInt` vira string; `Date` vira ISO; ciclo ou profundidade > 64 levam à
  falha fechada.
- **Passada final** sobre o JSON serializado: só a visão crua, mais os valores mascarados no caminho (propagação entre
  campos). Todo trecho fica dentro de um único literal string, então o resultado continua sendo JSON válido. Se mudar
  algo, conta como `walkerMiss` (SR-053).

## Diferenças em relação à v0 do contrato (`docs/contratos/redact-regras.md`)

- Ordem: **regra-major** (cada regra percorre todas as visões) em vez de visão-major. Assim uma regra de prioridade
  maior numa visão normalizada vence uma de prioridade menor na visão crua (P-093: o ghp_ partido por um invisível
  não pode ser tomado pela regra de entropia).
- União na mesma regra entre visões (passo 4) e ponto fixo com até 6 passadas.
- Propagação dos valores aceitos (≥ 12) e segredos conhecidos procurados em todas as visões.
- `nao_localizado` só acontece quando o mapa de uma visão não resolve: com mapas posicionais, todo valor é localizável.
- Limite de densidade (16 384 trechos por passada) e orçamento proporcional ao tamanho.
- `literals` também funcionam como **contexto** em duas regras (`cli_mysql_password`, `cli_docker_login`): a regra só
  roda se a visão citar o comando. O Rust compila sob demanda pelos mesmos literais, então a semântica é a mesma.
- O arquivo de produção fica em `packages/core/redact/rules.json` (briefing do techlead), não em `packages/contracts/redact/`.

## 1.1.0: revisão de segurança antecipada (O1-BE-02a, lead-backend)

Cada item tem a reprodução em `security-review.test.ts` e casos novos em `__fixtures__/regressao.jsonl`.

- **SEC-003 (recall).** Seis regras novas, todas de dados:
  - `assignment_next_line`: YAML na linha seguinte, blocos `|` e `>`, `=` seguido de CRLF;
  - `xml_element`;
  - `xml_add_key_value`: `web.config`;
  - `markdown_table_cell`;
  - `sql_password_literal`: `IDENTIFIED BY` e `WITH PASSWORD`;
  - `jwt_long_payload`.

  Todas têm prefixo literal e quantificadores limitados, e o recheck dá `safe` com 3 sementes.

- **SEC-004 (marcador forjado).** Antes, se a máscara se sobrepunha só a marcadores que já estavam no texto, o
  casamento inteiro era descartado. Agora mascaram-se os pedaços livres:
  - o pedaço antes do primeiro marcador, sempre;
  - um pedaço depois de um marcador, quando começa com `[A-Za-z0-9_-]`.

  Assim, o `@host/...` que fica depois de um userinfo mascarado continua visível.

- **SEC-005 (base64 não falha aberto).** Uma sequência imprimível que passa de `max_sequences` vira
  `[REDACTED:base64_nao_examinado]`. O mesmo vale para uma sequência maior que `max_decoded_bytes` sem acerto na
  primeira janela. O contador fica em `base64Unexamined`.
- **SEC-018 (cauda de token).** As regras de kind `jwt` e `header` estendem a máscara sobre `[A-Za-z0-9+/=_.~-]`
  até o fim do token. Isso vale para JWT com mais de 8 KiB e para `Bearer` com mais de 1 024 caracteres. O contador
  fica em `tokenTail`.
- **`SpanSet`.** O mapa de dono por posição (`Int32Array`) mantém `overlapping` e `extend` lineares no tamanho da faixa.
- **SEC-009.** `redactNormalizedEvent` registra o evento numa marca não forjável (`src/redacted.ts`) e o devolve
  congelado.

Os itens que o Rust precisa reproduzir estão em `docs/techlead/pedidos/O1-BE-02a.md` (P1).

## 1.1.1: SEC-004b (O1-BE-02a-CORR-01, lead-backend)

A revisão do commit 5764dcb achou um contorno do SEC-004: um pedaço depois de um marcador forjado que começava com
um caractere fora de `[A-Za-z0-9_-]` (`password=abc[REDACTED:x]!resto`) ficava em claro, e a cauda de um `Bearer`
parava no marcador. Nenhuma regra mudou; só o `catalog_version` (1.1.0 → 1.1.1), porque a semântica do motor mudou.

- **Recorte sem isenção.** Se a máscara se sobrepõe só a marcadores não reivindicados, mascara-se **todo** pedaço
  livre do valor (antes, entre e depois dos marcadores). Só fica o pedaço feito de espaço e pontuação de fechamento.
- **Reivindicação.** Se o valor casado é só marcadores (mais espaço e fechamento), a regra toma os marcadores como
  seu valor: nada é mascarado, o fim do casamento ancora uma linha de continuação e os marcadores registram o
  **contexto final** daquele casamento (do fim do grupo mascarado ao fim do casamento inteiro: o `@` do
  `url_userinfo`, a aspa de fechamento de uma regra entre aspas). Ver 1.1.2 abaixo: a reivindicação não suprime mais
  nenhum casamento.
- **Cauda através do marcador.** Nas regras `jwt`/`header`, a cauda atravessa marcadores colados e mascara os
  caracteres de cauda depois de cada um.
- **Por que não identificar os nossos marcadores pela posição ou pela passada.** O hook mascara e o ingestor mascara
  de novo; `redact(redact(x)) === redact(x)` (SR-056) só vale se a passada for função pura do texto. Um marcador
  "nosso" de uma chamada anterior é indistinguível de um forjado, e a regra tem de dar o mesmo resultado para os dois.
  A reivindicação garante que um marcador forjado nunca rende mais do que um valor real no mesmo lugar.
- Contador novo: `markerClaimed`. Regra exata e vetores para o Rust: `docs/techlead/pedidos/O1-BE-02a.md`, SEC-004b.

## 1.1.2: SEC-004b, a reivindicação não suprime (O1-BE-02a-CORR-02, lead-backend)

A revisão do commit 80f3b6d (gravidade ALTA) mostrou que, na 1.1.1, a reivindicação descartava os casamentos de
prioridade menor sobre os marcadores reivindicados. Com isso, `password=https://u:[REDACTED:x]@SEGREDO` deixava
`SEGREDO` em claro: o `url_userinfo` reivindica, e o `assignment_keyword` era descartado. A decisão do techlead foi
que a segurança vem antes da preservação.

- Um casamento sobre marcadores, reivindicados ou não, **sempre** passa pelo recorte nos seus pedaços livres.
- Só fica em claro o espaço e a pontuação de fechamento, além do contexto final (`keep`) do casamento que
  reivindicou. O prefixo daquele casamento (esquema, usuário da URL, nome) **não** fica: o usuário de uma URL
  aninhada também pode ser o segredo do valor externo. Isso é mais restrito que o "intervalo original inteiro" do
  briefing.
- A cauda `jwt`/`header` atravessa marcadores reivindicados também.
- **Custo (SR-056, preservação):** quando o usuário da URL contém uma palavra-chave (`x-access-token`), o
  `assignment_keyword` cobre também `@host/caminho`. Então `git clone https://x-access-token:<token>@github.com/o/r.git`
  dá `…:[REDACTED:senha]@[REDACTED:segredo]`. No corpus, só o P-010 perde a preservação (99,2 %, limite ≥ 95 %). A
  idempotência continua 100 %, porque a passada é pura. Uma URL sem palavra-chave no usuário mantém o host.

## 1.1.3: SEC-004b sem `keep` (O1-BE-02a-CORR-03, lead-backend)

A revisão do commit 443923f (MÉDIA) apontou que o `keep` da 1.1.2 vinha do casamento inteiro mapeado da visão. Numa
visão que tira caracteres (`clean`, `percent_decode`), o intervalo preservado podia cobrir texto que não é
fechamento: `%40`, um `＠` de largura total, caracteres invisíveis. Decisão do techlead: a opção mais simples e
fechada.

- **O `keep` saiu**, junto com o estado "reivindicado". Um casamento cujo valor é só marcadores não mascara nada e
  ancora uma linha de continuação; qualquer outro casamento sobre marcadores é recortado.
- **Depois do recorte, só fica sem máscara** um pedaço feito só de espaço, tab, CR, LF, `,;.:)]}>`, aspas (`'"`) e
  `@`. Isso vale em qualquer visão e para qualquer regra.
- **Custo:** `git clone https://x-access-token:<token>@host/caminho` dá `…:[REDACTED:senha][REDACTED:segredo]`.
  Agora o `@` também some, porque `@host/caminho` é um pedaço só. No corpus, o P-010 continua sendo o único caso
  abaixo do ideal, e a preservação fica em 99,24 % (limite ≥ 95 %), então a opção do `keep` restrito não foi
  necessária.

## 1.1.4: absorção, base64 coberto em parte e passada final sem descarte (O1-BE-02-CORR-04, lead-backend)

A revisão de segurança automática do commit f94f955 achou três MÉDIOS no crate Rust; este motor, de onde o Rust é
porte, tinha os três. Corrigidos igual nos dois (contrato §6.7; testes em `corr04.test.ts`):

- **Absorção (`absorb`).** Todo trecho aceito tem uma origem (`rule`, `value`, `base64`, `continuation`). Um trecho de
  busca de valor (segredo conhecido, valor do walker, propagação) é absorvido por quem se sobrepõe a ele, e um trecho
  de valor ou de base64 inteiro absorve os trechos não marcadores que sobrepõe: a união substitui todos. Antes, um
  valor curto aceito primeiro descartava o longo que o contém, e o resto do longo ficava em claro.
- **Base64:** só a sequência coberta **inteira** é pulada (`SpanSet.covers`); a coberta em parte é decodificada.
- **Passada final do JSON (`fitToLiteral`):** o trecho é cortado no fim do literal e alargado até escapes inteiros;
  um valor exato (busca de valor) sobre número/`true`/`false`/`null` lança `RedactFailure('exception')` (o evento falha
  fechado), e um casamento de regra ali é artefato da serialização e é descartado; a cauda de token vale
  dentro do literal (`tailFrom`). Antes o trecho que não cabia era descartado em silêncio e a cauda ficava desligada.
- **Ordem dos segredos registrados (`sortedKnown`):** mais longo primeiro em pontos de código, empate na ordem de
  registro, igual ao registro do Rust. Só decide o rótulo de uma união.
- **Custo da união (`SpanSet.replace`):** a união mantém o slot do maior pedaço e só reetiqueta os outros pedaços e as
  posições novas (pequeno-no-grande, O(n log n) por passada). A versão da pausa repintava a união inteira a cada
  absorção, e o `redos.test.ts` pegou isso: `"-Token="` × 1 MiB, com 2 025 valores propagados encadeados, levava
  453 ms de CPU, acima do limite de 200 ms. Agora leva cerca de 94 ms; o 1.1.3 levava 108 ms. O Rust (`BTreeMap`) não
  tinha o problema e dá a mesma saída.
- Nenhum dos 495 casos que já existiam (corpus, regressão, conformidade) mudou de saída; só os vetores novos
  (`borda:corr04_*`, `P-R035`–`P-R037`).

## 1.1.6: variantes do SEC-035 (SEC-052, O3-CORR ciclo 2, lead-backend)

Só regras (o motor não mudou): CDATA, valor na linha seguinte e atributo `value=` no XML (`xml_element`, `xml_entry_key`,
`xml_value_attribute`); tag e bloco depois da âncora no YAML (`yaml_anchor_value`, `yaml_anchor_block`); `/u:` e aspas no
`net use`, `net user` (`cli_net_user`); `sshpass` com opção de argumento, 3 opções e o fallback linear pedido pelo techlead
(`cli_sshpass_options`, `cli_sshpass_three_flags`, `cli_sshpass_fallback`: com `sshpass` no texto todo `-p <v>` é mascarado,
inclusive a porta de um `ssh -p` depois) e `SSHPASS=` (`env_sshpass`); `.pgpass` com escapes `\:`/`\` e senha até o fim da
linha. 22 casos novos em `regressao.jsonl` (P-R046..P-R067), conformidade regenerada (403 casos), `N-R007` sem o `-p`. recheck
das regras novas: seguras nas 3 sementes; `redact-compare.mjs --build`: TS = Rust (613/613 e 30/30).

## 1.1.7: formas comuns do SEC-061 (O3-CORR ciclo 3, lead-backend)

Só regras (o motor não mudou): `.pgpass` indentado (`pgpass_line`) e escrito por script, entre aspas ou não, com o
literal `pgpass` no texto (`pgpass_quoted`, `pgpass_bare`); `NOMEPASS=`/`NOMEPWD=` em maiúsculas (`env_name_pass_upper`) e
uma lista fechada de prefixos (`dbpass:`, `smtpPass`, `env_name_pass_prefixed`); `SSHPASS:` em mapa do compose, do Actions e
em JSON (`env_sshpass_map`) e o par `name:`/`value:` do Kubernetes com nome em maiúsculas (`env_name_value`); `net user` com
conta entre aspas e opção antes, e pré-filtro `net` no `net use`/`net user`. 25 casos novos em `regressao.jsonl`
(P-R068..P-R092) e 4 negativos (N-R009..N-R012), conformidade regenerada (450 casos). Cauda longa que continua (aceite do
usuário, RR da RX-23): CDATA com quebra de linha, `.pgpass` com 3 escapes num campo, tag YAML verbosa e o binário
`SSHPASS -p` em maiúsculas. Aceito: `BYPASS=`/`COMPASS=` em maiúsculas são mascarados.

## Paridade com o Rust

A seção "Paridade com o Rust" do relatório `docs/techlead/relatorios/O1-BE-02a.2-backend-dados-cache.md` lista tudo o
que o hook nativo precisa fazer igual. Os vetores byte a byte ficam em `__fixtures__/conformidade.jsonl`
(regenerar com `REDACT_WRITE_CONFORMANCE=1 pnpm --filter @escritorio/core exec vitest run src/redact/conformance.test.ts`).

## Testes

| Arquivo               | O quê                                                                                                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `corpus.test.ts`      | Corpus + `__fixtures__/regressao.jsonl`: as 5 métricas de SR-068 (imprime só id e regra)                                                                                                                  |
| `rules.test.ts`       | Schema, subconjunto, vetores por regra (semântica de `applyRule`), palavras-chave, limites, cobertura de SR-057                                                                                           |
| `engine.test.ts`      | Segredos conhecidos, falha fechada, `nao_localizado`, imagens, walker, campos estruturais nas 3 fixtures                                                                                                  |
| `property.test.ts`    | fast-check, ≥ 10 000 execuções válidas por tipo (semente `20261028` + índice do tipo)                                                                                                                     |
| `fuzz.test.ts`        | 200 000 mutações do corpus (`REDACT_FUZZ_RUNS`), bytes aleatórios, 1/4/8/9 MiB, objetos hostis                                                                                                            |
| `redos.test.ts`       | recheck 4.5.0 (backend `pure`, semente fixa) em todas as regex; 1 MiB adversarial por regra (≤ 50 ms de CPU da thread); entradas densas e cadeias de palavra-chave (≤ 200 ms); engine completo (≤ 200 ms) |
| `version.test.ts`     | SHA-256 × `node:crypto`; `REDACT_VERSION` muda quando uma regra muda                                                                                                                                      |
| `conformance.test.ts` | Vetores TS × Rust                                                                                                                                                                                         |
| `corr04.test.ts`      | CORR-04 (1.1.4): absorção de trechos de valor, base64 coberto em parte, passada final do JSON (escape, número, cauda)                                                                                     |
| `redact.bench.ts`     | `pnpm --filter @escritorio/core bench`: os 4 números de SR-062                                                                                                                                            |
