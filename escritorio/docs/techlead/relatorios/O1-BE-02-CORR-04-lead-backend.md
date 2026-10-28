# Relatório O1-BE-02-CORR-04: três achados MÉDIOS do redact (Rust e TS, com paridade)
Lead: lead-backend (retomada após a pausa do commit `338eb0c`) | Para: techlead | Data: 2026-10-28 | STATUS: **APROVADO_COM_RESSALVAS**

> **Ressalvas:**
> 1. No item 3, a falha fechada vale para trecho de **valor** (segredo conhecido, valor do walker, valor propagado) que cai
>    sobre número, `true`, `false` ou `null`. Um casamento de **regra** que começa fora de literal e atravessa um escalar
>    antes de chegar a uma string continua descartado. Nesse caso ele é artefato da serialização (o caso de fuzz
>    `["$senha =",1,null]`), nenhuma regra do catálogo é só numérica e o walker nunca mascara número. Falhar fechado ali
>    derrubaria eventos legítimos. Decisão a confirmar com o lead-seguranca (§ Pendências).
> 2. Um valor mascarado que volta como número JSON no mesmo evento derruba o evento inteiro (`P-R037`). Isso é perda de
>    conteúdo provocável, nunca vazamento, e está documentado no contrato §11.

## Levantamento do que já estava feito (diff `f94f955..338eb0c` no escopo)
O commit de pausa já trazia a correção completa nos dois motores (18 arquivos, +903/−142):
- **engine.ts / engine.rs:** origem do trecho (`rule`/`value`/`base64`/`continuation`), `absorb` / `Pass::absorb`,
  `SpanSet.covers` / `Accepted::covers`, `fitToLiteral` / `Layout::fit` (com `Layout.end`), `tailFrom` / `tail_pred`,
  e `sortedKnown` no TS (no Rust, o registro foi para ordem por pontos de código).
- **views e walker:** só comentários. A mudança de semântica está no `skip` que o engine passa (`covers` no lugar de `overlaps`).
- **Vetores:** `rules.json` 1.1.4, `conformidade.jsonl` regenerado (323 casos, `1.1.4+59cfe1372587`), 3 bordas novas e
  `P-R035`–`P-R037` em `regressao.jsonl`.
- **Testes:** `corr04.test.ts` e `corr04_item{1,2,3}_*` em `src/tests.rs`. O `tests/corpus.rs` aceita o payload de falha
  fechada e `redact-compare.mjs` compara a falha fechada dos dois lados pelo motivo.
- **Docs:** contrato §6.7, changelog, §8 e §11, e os READMEs do core e do crate.

O briefing citava erros de tipo em `engine.ts` (`Span` sem `value`). **Não se confirmaram:** `tsc --noEmit` e o eslint
passam limpos no estado do commit. Os `Span` literais (linhas ~752, ~870 e ~903) já têm `value`, e os `{...span}` herdam o campo.

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| — | Nenhuma. A tarefa é CORRECAO, então o lead corrige pessoalmente (regra de ouro §3), e o código já estava escrito | — |

## Revisão
- **Item 1 (walker/ordem):** escolhi "crescer sobre os mais curtos" (absorção), não só ordenar. A ordenação sozinha não
  cobre dois valores que se sobrepõem **em parte**, e a absorção cobre. A ordem (mais longo primeiro, empate pela ordem de
  registro) fica igual nos dois motores e decide só o rótulo. Os valores do walker na passada final seguem a ordem de
  coleta, e a cobertura não depende dela.
- **Item 2 (base64):** `skip = covers`. A sequência coberta em parte é decodificada e, se houver acerto, mascarada inteira
  como `base64`, absorvendo os trechos de dentro.
- **Item 3 (accept_range):** o trecho é encaixado no literal: corte no `"` de fechamento e alargamento até o escape inteiro
  nas duas pontas. Pontuação antes do literal leva o trecho para o literal seguinte. Valor sobre escalar dá
  `Fail::Exception` / `RedactFailure('exception')` (ressalva 1). Além disso, a cauda SEC-018 deixou de ser desligada na
  passada final e fica dentro do literal (antes, o fim de um token longo ficava em claro).
- **Os testes reproduzem o problema.** Rodei os testes novos **contra o código de `f94f955`** (worktree temporário):
  - TS: 13 de 16 falham. Os 3 que passam são guardas de regressão: sequência coberta inteira, artefato de regra e cauda
    sem vazar para o literal seguinte.
  - Rust: os 3 testes `corr04_*` falham, com as mesmas saídas vazadas do TS (`…[REDACTED:segredo]-longo-XYZ`, blob com
    `AcGFzc3dvcmQ9…` em claro, `Cookie: sid=EXEMPLOFALSOck01Zq7\"x` intacto).
- **Efeito sobre o que já existia:** comparei o motor velho e o novo, TS × TS, em 501 entradas (corpus, regressão e
  conformidade) e 44 eventos. Só mudam os 6 vetores novos (`P-R035`/`036`/`037` e `borda:corr04_*`). Os 495 casos antigos
  dão a mesma saída.
- **Custo: achado na revisão e corrigido (abaixo).** O `redos.test.ts` reprovou o código da pausa: `"-Token="` × 1 MiB
  levava 453 ms de CPU no engine completo, com limite de 200 ms. Medi o 1.1.3 e o código da pausa na mesma máquina,
  5 execuções cada: mediana de 155 ms contra 562 ms. A causa era o `SpanSet.replace`, que repintava a união inteira a
  cada absorção. Os 2 025 valores propagados encadeados formam uma única união de 1 MiB, e o custo ficava quadrático.
  - Com o reparo, a mediana caiu para 94 ms (o 1.1.3 dá 108 ms na mesma rodada).
  - O Rust (`BTreeMap`, O(log n) por operação) não tinha o problema e leva ~110 ms de parede no `redact-cli`, com o
    processo incluído.
  - Uma cadeia de 8 000 valores sobrepostos leva cerca de 1 s com orçamento de 120 s, o mesmo custo da linha de base sem
    sobreposição. Esse custo vem da propagação O(k·n), que já existia, e com o orçamento padrão o caso falha fechado.
- Checklist da área (o que se aplica a uma lib sem HTTP): 6/6. Validação na fronteira, falha fechada, nada de segredo em
  log ou teste (só `EXEMPLOFALSO`), testes de regressão que falhavam antes, lint, typecheck, test e clippy verdes, e
  nenhum arquivo fora do escopo.

## Correções feitas pelo lead
- `packages/hooks/scripts/redact-compare.mjs` e `packages/hooks/native/crates/escritorio-redact/README.md`: formatados
  com prettier (o `prettier --check` da raiz acusava os dois; as tabelas do README já vinham sem formatação). Não há
  mudança de conteúdo.
- `packages/core/src/redact/engine.ts`, `SpanSet`: o mapa de dono passou a apontar para um **slot**, não mais para o
  início do trecho. A união (`replace`) mantém o slot do maior pedaço e só reetiqueta os outros pedaços e as posições
  novas (pequeno-no-grande, O(n log n) por passada). `startingAt`, `extend` e `spans` foram ajustados ao slot.
  - A saída não muda: a comparação com o Rust continua 501/501 e 29/29, e a suíte do core continua 750/750.
  - O `redos.test.ts` já tem a entrada `"-Token="`, então ele é o teste de regressão do caso.
  - `packages/core/src/redact/README.md` ganhou uma nota sobre o custo da união.
- Fora isso, a implementação da pausa ficou como estava: a revisão e as medições a confirmaram.

## Evidências finais
- `pnpm --filter @escritorio/core lint` / `typecheck` → limpos.
- `vitest run --maxWorkers=4` (sem `redos.test.ts`) → 21 arquivos, **750/750**. Corpus: recall **195/195 = 100 %**,
  falso positivo **0/43 = 0 %**, identificadores 0.
- `vitest run src/redact/redos.test.ts` rodou 3 vezes.
  - 1ª: reprovou o código da pausa (engine completo com 453 ms), o que levou ao reparo do `SpanSet`.
  - 2ª: o engine passou (125 ms), mas o recheck deu o falso alarme do `assignment_keyword@1` (ver Pendências).
  - 3ª (final, sozinha na máquina): **44/44**, recheck **207/207 safe**, pior engine completo 188 ms de CPU com
    `SharedAccessKey=: "x`, dentro do limite de 200 ms. A folga é pequena, mas já era assim antes: o 1.1.3 mede de 157 a
    188 ms na mesma entrada, e a máquina tem ruído.
- Depois do reparo rodei de novo a suíte do core (750/750), o recall de 195/195, o FP de 0/43, `hooks test` (270/270)
  e `redact-compare` (501/501 e 29/29).
- `pnpm --filter @escritorio/hooks lint` / `typecheck` / `test` → limpos, 270/270.
- `pnpm --filter @escritorio/hooks test:native` (cargo `-j 4`, features `test-args`) → todas as suítes ok, 0 falha.
  - `tests/conformance.rs`: 322/322 byte a byte. Só `borda:surrogate_solto` fica fora, por não ser representável.
  - `tests/corpus.rs`: recall 195/195 = 100 %, falso positivo 0/43, e `P-R037` falha fechado de propósito.
- `pnpm --filter @escritorio/hooks clippy:native` (`-D warnings`) → limpo.
- `node packages/hooks/scripts/redact-compare.mjs --build` → `redactText` **501/501**, `redactEvent` **29/29**,
  `RESULTADO: Rust e TS iguais`. `P-R037` falha fechado nos dois lados com o mesmo motivo. Rodei de novo depois do prettier: igual.
- Identificação:
  - `rules.json`: `catalog_version` **1.1.4**, sha256 do arquivo `a7c49f106e417834cf6fb9aa60a8b6e4e8cc5b8c4f3e25e40e12307d56b6482b`.
  - Forma canônica: sha256 `59cfe1372587df154624861aff755aa163ad50c4bc6a23942345411d8b7d4673`, com 73 723 bytes,
    igual no TS e no Rust.
  - **`REDACT_VERSION 1.1.4+59cfe1372587`**.

## Contratos publicados/alterados
- `docs/contratos/redact-regras.md`: changelog v1.1/1.1.4, §6.1 (passo 5.5, absorção), §6.2 (passada final), §6.3
  (base64 coberto em parte), §6.4 (cauda no JSON), §6.7 (novo), §8 (`1.1.4+59cfe1372587`, 323 casos) e §11 (riscos).
  Conferido contra o código e as medições desta retomada.
- `packages/core/redact/rules.json`: só `catalog_version` 1.1.3 → 1.1.4. Nenhuma regra mudou.

## Pendências, riscos e dependências de outras áreas
- **lead-seguranca:** revisar a ressalva 1, o descarte de casamento de regra sobre escalar na passada final. Se a decisão
  for falhar fechado também ali, o caso de fuzz `["$senha =",1,null]` passa a derrubar o evento.
- **lead-seguranca (fora do escopo, só registro):** segredo em **número** JSON (`{"password":12345678901234}`) nunca é
  mascarado, nem pelo walker nem pela passada final. A lacuna vem de antes desta tarefa e não é um dos 3 achados.
- **Diferença latente sem vetor:** registrar de novo o mesmo valor com outro tipo troca o tipo no TS e mantém o primeiro
  no Rust. Só o rótulo muda; o que é mascarado é igual (contrato §11).
- **Flakiness do `recheck` (lead-qa/seguranca, só registro):** na 2ª rodada, `rule:assignment_keyword@1` saiu
  `vulnerable/polynomial`, com o backend `pure` e a máquina carregada. A regex não muda desde `f94f955` (só
  `catalog_version` mudou). Na 1ª rodada e em 3 execuções isoladas, com a mesma semente, ela saiu `safe`. O veredito do
  fuzz do recheck depende do tempo de CPU disponível.
- **Diferença latente que já existia, sem vetor:** com `"AKIA"` × 1 MiB, o TS falha fechado (mais de 16 384 detecções,
  `MAX_SPANS_PER_PASS`) e o Rust mascara tudo. Já estava documentado no README do crate e também acontece no 1.1.3.
- **infra/O4:** os exes do hook não são reprodutíveis bit a bit. O `--build` do comparador recompilou o `redact-cli`, e o
  manifesto tem que sair do mesmo build que é empacotado.
- Nada foi commitado. O working tree tem mudanças de outras áreas (`tests/e2e`, `tests/perf`, `docs/seguranca`) que não
  são minhas.
