STATUS: APROVADO_COM_RESSALVAS
Tarefa: O1-BE-02a-CORR-01 (CORRECAO, SEC-004b) | Lead: lead-backend (instância #9) | Data: 2026-10-28

> **Ressalvas:**
> 1. A identificação dos marcadores "do próprio engine" **não** foi feita pela posição nem pelo número da passada,
>    como o briefing sugeria. Isso quebraria SR-056 entre chamadas (hook → ingestor). No lugar entrou a
>    **reivindicação**: uma passada pura do texto, com resultado equivalente. Ver "Desvios do briefing".
> 2. Até o lead-backend #8 portar a SEC-004b, o Rust (1.1.0 em semântica, 1.1.1 no `build.rs`) diverge do TS nos 17
>    vetores `borda:sec004b_*`. A divergência é para o lado seguro: o TS mascara mais.

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| — | CORRECAO: o lead corrige pessoalmente (PROTOCOLO §4) | não houve delegação |

## O achado, reproduzido
Os testes abaixo rodaram contra o motor 1.1.0 (`5764dcb`). Os **24 testes novos** de `security-review.test.ts`
falham todos. Exemplos de vazamento:

| Regra | Entrada | Saída 1.1.0 (em claro) |
|---|---|---|
| assignment | `password=A[REDACTED:x]!B` | `…[REDACTED:x]!B` |
| assignment (valor começa no marcador) | `password=[REDACTED:x]!B` | sem mudança |
| token (`token:`/`GITHUB_TOKEN=`) | `token: A[REDACTED:x].B`, `GITHUB_TOKEN=ghp_A[REDACTED:x]~B` | `.B`, `~B` |
| url_userinfo | `postgres://app:A[REDACTED:x]!B@db…`, `…:[REDACTED:x]%21B@db…` | `!B`, `%21B` |
| header | `Authorization: Bearer A[REDACTED:x]B` (inclusive começo de palavra), `x-api-key: A[REDACTED:x]/B`, `Cookie: s=A[REDACTED:x].B` | `B`, `/B`, `.B` |
| jwt | `eyJ….eyJ….sig1[REDACTED:x]sig2` | `sig2` |
| continuação | `password=[REDACTED:x]\n    <token>` | `<token>` |

Há dois vetores além da isenção do `piece`:
- a cauda SEC-018 parava no marcador, então um `Bearer` vazava mesmo quando o pedaço começava com letra;
- um marcador forjado no lugar do valor desligava a linha de continuação.

## Correções feitas pelo lead
- **`packages/core/src/redact/engine.ts`**
  - **Recorte sem isenção.** `freePieces` mais `clipAroundMarkers`: quando a máscara se sobrepõe só a marcadores
    livres, mascara-se todo pedaço livre, esteja antes, entre ou depois deles. Só fica o pedaço feito de espaço e
    pontuação de fechamento. Saíram o `isWordCode` e o tratamento do "primeiro pedaço".
  - **Reivindicação.** É feita no `free` do passo 4, antes dos pós-filtros. Quando o valor casado é só marcadores
    (mais fechamento), eles viram `claimed`:
    - passam a bloquear os casamentos seguintes que se sobreponham, como a máscara daquela regra bloquearia;
    - geram uma âncora de continuação.

    Assim `https://x-access-token:[REDACTED:senha]@host/path` mantém o `@host/path`: o `url_userinfo` (85)
    reivindica antes do `assignment_keyword` (50). Isso vale em qualquer passada e em qualquer chamada.
  - **Cauda através do marcador** (`tailPastMarkers`, kinds `jwt`/`header`). A cauda cruza marcadores colados e
    mascara os caracteres de cauda depois de cada um. Um `.` sozinho no fim fica, mas não interrompe a cauda se outro
    marcador vier logo depois.
  - **Continuação.** Primeiro as âncoras de reivindicação, depois as detecções.
  - **Outros.** `SpanSet.startingAt` e `SpanSet.claim`, o contador `markerClaimed` (também em `index.ts`) e o
    cabeçalho do módulo, que agora explica por que a passada tem de ser pura.
- **`packages/core/redact/rules.json`**: só `catalog_version` 1.1.0 → **1.1.1**. Era necessário, porque
  `REDACT_VERSION` é derivado do arquivo (SR-067). Nenhuma regra mudou.
  - `REDACT_VERSION` = **`1.1.1+dc51480e847e`**;
  - sha256 do arquivo = `22d5dbb645b00550c3d341f2bc8921c22d4ca19cf2d775badd2fc3effd7377bc`.
- **Testes:**
  - `security-review.test.ts`, bloco SEC-004b:
    - 18 casos com saída exata, nas regras assignment (incluindo JSON e XML), token, url_userinfo, header
      (Bearer, x-api-key, Cookie), jwt e continuação;
    - um teste de fechamento;
    - um teste de reivindicação, que confere a equivalência com uma senha real no lugar do marcador;
    - um teste de idempotência hook → ingestor;
    - **6 properties** fast-check (semente 20261028, 1 500 execuções cada), em atribuição, `token:`, JSON,
      url_userinfo, Bearer e x-api-key. Cada uma gera um segredo cortado por 1 a 3 grupos de 1 ou 2 marcadores
      forjados e verifica que nenhum caractere do segredo fica em claro e que o resultado é idempotente.
  - `conformance.test.ts`: 17 vetores de borda `sec004b_*`.
  - `regressao.jsonl`: P-R023 a P-R029 e N-R007.
- **`src/redact/README.md`**: seção 1.1.1.

## Desvios do briefing
- **"Identifique pela posição ou pela passada"**: não foi seguido, por causa de SR-056.
  - Medi antes de decidir. Instrumentei a isenção sobre corpus, regressão e conformidade, num total de 456 entradas.
    Ela só dispara em dois formatos, e **sempre também na segunda chamada**: `token:[REDACTED:senha]@github…` (3
    casos do corpus) e o `\n` depois do PEM do P-041.
  - Se a isenção dependesse da passada, `redact(redact(x))` mascararia o `@github…` na segunda chamada: o hook
    mascara e o ingestor mascara de novo. Isso quebraria a idempotência e a preservação.
  - A reivindicação é pura e tem uma garantia verificável: um marcador forjado **nunca rende mais do que um valor
    real** no mesmo lugar. Exemplo: `curl -u admin:[REDACTED:x]@host` dá a mesma forma que `curl -u admin:pw@host`.
- **"Restrinja a isenção a `@` e `/` em url_userinfo e header"**: não foi preciso. As regras `header` não casam `[`
  (com exceção do `cookie_header`). A isenção deixou de existir, e o contexto passou a vir da gramática da regra que
  reivindica.
- Escopo: além de `packages/core/**`, alterei só `docs/techlead/pedidos/O1-BE-02a.md` (seção SEC-004b, que foi
  pedida) e este relatório.

## Evidências finais (Vitest `--maxWorkers=4`)
- `pnpm --filter @escritorio/core lint` → exit 0. `typecheck` → exit 0.
- `vitest run` sem o ReDoS → **20 arquivos, 714/714**.
- **Corpus** (SR-068), 135 casos do corpus e 36 da regressão:

  | Métrica | Valor |
  |---|---|
  | Recall por trecho | **100 % (182/182)** |
  | Falso positivo | **0 % (0/44)**; identificadores: 0 |
  | Preservação | 100 % |
  | Idempotência | 100 % |
  | JSON válido | 100 % (23 casos) |
- **Diferença de saída 1.1.0 → 1.1.1**, com o motor antigo e o novo lado a lado sobre as 456 entradas: **uma única
  diferença**, o P-041. `"private_key": "[REDACTED:chave_privada]\n"` passa a
  `"[REDACTED:chave_privada][REDACTED:segredo]"`, porque o `\n` escapado dentro do valor de `private_key` também é
  mascarado. Os 293 vetores antigos de conformidade não mudaram.
- `REDACT_WRITE_CONFORMANCE=1` → `conformidade.jsonl` com 310 casos e `meta.redact_version` `1.1.1+dc51480e847e`.
- Suíte completa com o ReDoS (`pnpm --filter @escritorio/core test -- --maxWorkers=4`): **757 de 758** testes
  passam, em 21 arquivos e 602 s.
  - ReDoS: recheck **207/207 safe**; o pior caso do engine completo levou **172 ms** de CPU, dentro do limite de
    200 ms.
  - A única falha é `office-state/cardinality.test.ts`, "4× the agents costs < 8× the time" (616 ms). É uma razão
    de tempo medida enquanto o recheck ocupa a máquina. O `office-state` não foi tocado. Rodei o arquivo isolado
    **3 vezes: 19/19 nas três**. Ou seja, é sensível a carga, e não uma regressão. Sugiro ao dono do SEC-006
    medir esse teste com CPU de thread, como já se faz no ReDoS.

## Contratos publicados/alterados
- `packages/core/redact/rules.json`: `catalog_version` 1.1.1.
- `packages/core/src/redact/__fixtures__/conformidade.jsonl` e `regressao.jsonl`: vetores TS × Rust.
- `docs/techlead/pedidos/O1-BE-02a.md`, **seção SEC-004b**, para o lead-backend #8. Tem a regra exata (definições,
  reivindicação, recorte, cauda, ordem da continuação), a identificação da 1.1.1, os vetores e o risco residual.
  Substitui o item 1 da P1.
- `RedactStats.markerClaimed` (campo novo; os consumidores só leem).

## Pendências, riscos e dependências de outras áreas
- **lead-backend #8 (Rust):** portar a SEC-004b. Enquanto isso, os `tests/` de conformidade do Rust falham nos 17
  vetores novos e no `redact_version`, porque o `build.rs` já lê a 1.1.1.
- **`docs/contratos/redact-regras.md`** (dono: techlead/contratos): registrar a reivindicação e a cauda através do
  marcador junto com as semânticas da P3.
- **Risco residual, documentado:** um marcador forjado que corta um token **antes** do mínimo da regra de formato
  faz a regra não casar. Exemplos: `ghp_` + 10 caracteres + marcador, ou `Bearer` com menos de 8 caracteres antes do
  marcador. Nesses casos o token só é pego por contexto (atribuição, palavra-chave, entropia). Fechar isso pede uma
  visão "sem marcadores", com risco alto de falso positivo nas saídas do próprio hook. Fica como proposta para O3.
- Um marcador reivindicado por uma regra de cauda (`cookie_header`) não estende a cauda. É inócuo, porque a classe
  do cookie já cobre a classe de cauda.
- Nada foi commitado: a árvore tem trabalho de outros leads (`apps/desktop`). O commit fica com o techlead.
