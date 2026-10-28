STATUS: APROVADO
Tarefa: O1-BE-02a-CORR-03 (CORRECAO MÉDIA, SEC-004b, revisão do commit 443923f) | Lead: lead-backend (instância #9) | Data: 2026-10-28

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| — | CORRECAO: o lead corrige pessoalmente (PROTOCOLO §4) | não houve delegação |

## O achado
Na 1.1.2, o `keep` era calculado a partir do casamento inteiro do reivindicador, mapeado da visão. Numa visão que
tira caracteres, esse intervalo cobria texto que não é fechamento. Reproduzi três casos:
- `{"secret":"postgres://u:[REDACTED:x]%40S"}` (visão `percent_decode`): o `keep` cobre `%40`;
- `＠` de largura total (NFKC na visão `clean`);
- um zero-width antes do `@`.

## Correções feitas pelo lead (opção simples e fechada do techlead)
- `packages/core/src/redact/engine.ts`:
  - **saíram o `keep`, o `subtractRanges` e o estado "reivindicado"** (`CLAIMED_VIEW`, `SpanSet.claim`). O filtro
    `free` também não recebe mais o casamento inteiro;
  - **depois do recorte, só fica sem máscara** o pedaço feito só de `KEPT` = espaço, tab, CR, LF,
    `,;.:)]}>`, aspas `'"` e `@`, em qualquer visão;
  - um casamento cujo valor é só marcadores não mascara nada e só ancora a continuação. Ele não altera nenhum
    marcador e não bloqueia nada.
- `rules.json`: `catalog_version` 1.1.2 → **1.1.3**, sem nenhuma regra alterada.
  - `REDACT_VERSION` = **`1.1.3+3a6a25388daa`**;
  - sha256 do arquivo = `1425669a4b7ba7268e1a50cf147fbecede84bba5a3f491d117f7ed40992735df`.
- **Property com visões que tiram caracteres** (`security-review.test.ts`), cobrindo 4 contêineres: atribuição,
  atribuição entre aspas, JSON e XML, com 1 500 execuções cada (semente 20261028).
  - Monta prefixos com cara de url_userinfo, header ou token, marcadores forjados e o segredo.
  - Ruído removido pela `clean`, inserido em posições aleatórias do valor: zero-width, `U+2060`, BOM, soft hyphen,
    ANSI CSI e OSC.
  - A palavra-chave às vezes leva um zero-width (`pas<U+200B>sword`), o que obriga o casamento a sair da `clean`.
  - Separadores incluem `＠`, `：` e `／` de largura total (NFKC).
  - Às vezes `@ : / . ~` vira `%XX` (visão `percent_decode`).
  - Prova: nenhum dígito do segredo sobrevive, e o resultado é idempotente.
- **Testes concretos** para `%40` e `＠` depois do marcador, e para o `@` sozinho entre dois marcadores. As
  expectativas da 1.1.2 foram atualizadas.
- **Vetores:** 4 casos novos `borda:sec004b_sem_keep_*` e `_arroba_sozinho` (total de 320), mais P-R033 e P-R034 na
  regressão.
- **Docs:** seção 1.1.3 no README e a seção SEC-004b do pedido reescrita para a 1.1.3.

## Decisão sobre o `keep` restrito
A preservação continuou ≥ 95 % (**99,24 %**), então a variante "`keep` só nas visões `raw` e `json_unescape` com
texto idêntico" **não foi implementada**, como o briefing previa. A perda do `@host` foi aceita.

## Custo
- `git clone https://x-access-token:<token>@host/caminho` → `…:[REDACTED:senha][REDACTED:segredo]`. Na 1.1.2 o
  resultado era `…@[REDACTED:segredo]`.
- No corpus, só o P-010 falha em preservação.
- Uma URL sem palavra-chave no usuário mantém o host.

## Achado lateral (não é SEC-004b; fica para registro)
Parâmetros ANSI com `;` (`ESC[38;5;196m`) na borda de um valor ficam em claro, com ou sem marcador. O `;` encerra o
`assignment_keyword` na visão `raw`, e a visão `clean` mapeia o início do valor para depois da sequência. São
parâmetros de formatação, não conteúdo do valor. Excluí esse ruído da property, com um comentário explicando.

## Evidências finais (`--maxWorkers=4`)
- `pnpm --filter @escritorio/core lint` → exit 0. `typecheck` → exit 0.
- `vitest run` sem o ReDoS → **20 arquivos, 723/723**.
- **Corpus** (SR-068), 135 casos do corpus e 40 da regressão:

  | Métrica | Valor |
  |---|---|
  | Recall | **100 % (190/190)** |
  | Falso positivo | **0 % (0/43)**; identificadores: 0 |
  | Preservação | **99,24 %** (só o P-010 falha) |
  | Idempotência | **100 %** |
  | JSON válido | **100 % (26 casos)** |
- Diferença 1.1.2 → 1.1.3, com os motores lado a lado sobre 495 entradas: 17 casos, todos de SEC-004b, mais o
  P-010.
- `REDACT_WRITE_CONFORMANCE=1` → 320 casos, `meta.redact_version` `1.1.3+3a6a25388daa`.
- Suíte completa com o ReDoS (`pnpm --filter @escritorio/core test -- --maxWorkers=4`) → **21 arquivos, 767/767**,
  exit 0, 460 s.
  - Recheck: **207/207 safe**.
  - Pior caso do engine completo: 156 ms de CPU (limite: 200 ms).

## Contratos publicados/alterados
- `packages/core/redact/rules.json` (1.1.3).
- `conformidade.jsonl` (320 casos) e `regressao.jsonl`.
- `docs/techlead/pedidos/O1-BE-02a.md`, seção SEC-004b reescrita para a 1.1.3: definições, regras 1 a 4, diferenças
  em relação à 1.1.2, vetores, exemplos e risco residual.

## Pendências, riscos e dependências de outras áreas
- **lead-backend #8:** portar a 1.1.3 diretamente. A versão é mais simples que a 1.1.2, porque não há estado de
  marcador.
- **lead-seguranca:** decidir sobre o `preservar` do P-010.
- **Contratos:** registrar a 1.1.3 no `redact-regras.md`.
- Nada foi commitado.
