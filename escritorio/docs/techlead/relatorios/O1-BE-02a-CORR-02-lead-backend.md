STATUS: APROVADO_COM_RESSALVAS
Tarefa: O1-BE-02a-CORR-02 (CORRECAO, SEC-004b ALTO, revisão do commit 80f3b6d) | Lead: lead-backend (instância #9) | Data: 2026-10-28

> **Ressalvas:**
> 1. Há um custo de preservação, aceito pelo techlead. Quando o usuário da URL contém uma palavra-chave
>    (`x-access-token`), o `@host/caminho` passa a ser mascarado. No corpus, o P-010 perde a preservação (99,23 %,
>    limite ≥ 95 %).
> 2. O Rust (#8) deve portar a **1.1.2** diretamente; a 1.1.1 está superada.

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| — | CORRECAO: o lead corrige pessoalmente (PROTOCOLO §4) | não houve delegação |

## O achado, reproduzido
Na 1.1.1, `free` reivindicava os marcadores e o casamento seguinte sobre um marcador reivindicado era **descartado**
sem passar pelo recorte. Exemplos:
- `password=https://u:[REDACTED:x]@SEGREDO`: o `url_userinfo` (85) reivindica, o `assignment_keyword` (50) é
  descartado e `SEGREDO` fica em claro;
- o mesmo acontece em JSON (`{"secret":"postgres://app:[REDACTED:x]@SEGREDO fim"}`) e em XML
  (`<password>https://USUARIO:[REDACTED:x]@SEGREDO</password>`).

Os 7 testes novos (2 concretos e 5 properties) **falham no motor 1.1.1** e passam na 1.1.2. Conferi isso trocando
os motores.

## Correções feitas pelo lead (`packages/core/src/redact/engine.ts`)
- **A reivindicação não suprime.** No `free`, um casamento cujos sobrepostos são todos marcadores, livres ou
  reivindicados:
  - sem pedaço livre → reivindica os livres, ancora a continuação e é descartado, sem mascarar nada e sem impedir
    nenhum outro;
  - com pedaço livre → vai para o `accept` e é recortado.
- **Intervalo registrado.** O `ruleMatches` passa também o casamento inteiro (`m.index`,
  `m.index + m[0].length`). O marcador reivindicado guarda `keep = [fim do grupo de máscara, fim do casamento)`, no
  original.
- **Recorte.** `freePieces` sobre marcadores livres e reivindicados, menos os `keep` dos reivindicados
  (`subtractRanges`). Só fica o que é `CLOSERS` ou `keep`.
- **Cauda `jwt`/`header`.** Cruza também os marcadores reivindicados.
- **`rules.json`.** Só `catalog_version` 1.1.1 → **1.1.2**.
  - `REDACT_VERSION` = **`1.1.2+97b495baa81a`**;
  - sha256 do arquivo = `335169e550fc2e302beea9f5ba1d47d604a29e818c67b907be8884150d4219f1`.
- **Testes** (`security-review.test.ts`):
  - **Property de aninhamento**, uma por contêiner: atribuição, atribuição entre aspas, JSON, JSON dentro de um
    comando e XML. São 2 000 execuções cada, com semente 20261028.
  - Prefixos sorteados entre 15:
    - url_userinfo: `https://u:`, `postgres://app:`, `redis://:`, `https://ci-user:`, `mongodb+srv://root:`;
    - header: `Bearer `, `Authorization: Bearer `, `x-api-key: `, `Cookie: session=`, `Authorization:Basic `;
    - token: `ghp_`, `sk-proj-`, `xoxb-`, `glpat-`, um JWT.
  - Cada valor gerado tem: segredo opcional, 1 ou 2 marcadores forjados, um separador (`@ / : . ~ ! #` ou nenhum),
    o segredo, e opcionalmente mais um grupo de marcador e segredo.
  - Prova: nenhum dígito (marca do segredo) sobrevive fora dos marcadores, e o resultado é idempotente.
  - Testes concretos da reprodução, e o caso `git clone` com o custo explícito.
- **Vetores.**
  - Conformidade: 6 casos novos `borda:sec004b_aninhado_*`; total de 316.
  - Regressão: P-R030 a P-R032. O N-R007 saiu, porque o host deixou de ser preservado.
- **Docs.** README (seção 1.1.2) e a seção SEC-004b do pedido, reescrita para o #8.

## Desvios do briefing
- O briefing permitia preservar "pedaços dentro do intervalo ORIGINAL do casamento que reivindicou". Preservo
  **menos**: só o contexto final desse casamento, depois do grupo de máscara (o `@` do `url_userinfo`, a aspa de
  fechamento).
  - O prefixo do casamento (esquema, usuário da URL, nome) é mascarado quando uma regra mais larga o cobre.
  - O motivo: em `password=https://SEGREDO:[REDACTED:x]@h`, o usuário é segredo do valor externo, e eu não consigo
    provar que é seguro.
  - Mesmo o `@` some numa passada seguinte se nenhuma regra o reivindicar de novo, como no exemplo do pedido.
  - Isso segue o "na dúvida, mascare".

## Custo documentado (SR-056 e preservação)
- Afeta a URL cujo usuário contém palavra-chave, porque o `assignment_keyword` passa a cobrir o host:
  - `git clone https://x-access-token:<token>@github.com/o/r.git` → `…:[REDACTED:senha]@[REDACTED:segredo]`;
  - o vetor `github_token:pos:1` do `rules.json` e o P-010 do corpus seguem o mesmo formato.
- Uma URL sem palavra-chave no usuário mantém o host: `https://ci:<token>@github…`, `curl -u admin:…@host`.
- A idempotência continua 100 %, porque a passada é pura. Sem FP nos negativos.
- Diferença 1.1.1 → 1.1.2 sobre as 483 entradas (motores lado a lado): **7 casos**. São os 3 vetores `x-access-token`
  de conformidade, o P-010 e os 3 positivos novos.

## Evidências finais (`--maxWorkers=4`)
- `pnpm --filter @escritorio/core lint` → exit 0. `typecheck` → exit 0.
- `vitest run` sem o ReDoS → **20 arquivos, 719/719**.
- **Corpus** (SR-068):

  | Métrica | Valor |
  |---|---|
  | Recall | **100 % (186/186)** |
  | Falso positivo | **0 % (0/43)**; identificadores: 0 |
  | Preservação | 99,23 % (só o P-010 falha) |
  | Idempotência | 100 % |
  | JSON válido | 100 % (24 casos) |
- `REDACT_WRITE_CONFORMANCE=1` → 316 casos, `meta.redact_version` `1.1.2+97b495baa81a`.
- Suíte completa com o ReDoS (`pnpm --filter @escritorio/core test -- --maxWorkers=4`) → **21 arquivos, 763/763**,
  exit 0, 392 s.
  - Recheck: **207/207 safe**.
  - Pior caso do engine completo: 110 ms de CPU (limite: 200 ms).

## Contratos publicados/alterados
- `packages/core/redact/rules.json`: `catalog_version` 1.1.2.
- `conformidade.jsonl` (316 casos) e `regressao.jsonl`: vetores TS × Rust.
- `docs/techlead/pedidos/O1-BE-02a.md`, seção **SEC-004b**, reescrita para a 1.1.2. Tem a regra exata, o diff em
  relação à 1.1.1, os vetores, os exemplos e o risco residual.
- `RedactStats.markerClaimed`, sem mudança de forma.

## Pendências, riscos e dependências de outras áreas
- **lead-backend #8:** portar a 1.1.2. Até lá, a conformidade do Rust falha nos vetores `sec004b_*` e no
  `redact_version`.
- **lead-seguranca (dono do corpus):** decidir se o `preservar` do P-010 (`@github.com/…`) muda para refletir o custo
  aceito, ou se continua como único caso de preservação abaixo do ideal. A métrica passa de qualquer forma (≥ 95 %).
- **Contratos:** registrar no `redact-regras.md` a reivindicação sem supressão, o `keep` e a cauda através de
  marcadores.
- **Risco residual, documentado:** um marcador forjado que corta um token antes do mínimo da regra de formato faz a
  regra não casar. Além disso, só os `CLOSERS` e o `keep` ficam em claro.
- Nada commitado.
