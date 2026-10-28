STATUS: CONCLUIDO
Tarefa: O1-BE-02d.1 | Agente: backend-dados-cache | De: lead-backend #8 | Modelo: opus

# Paridade do redact Rust com o TS final (SEC-005, SEC-018, SEC-004b na 1.1.3)

## Resumo

O crate `escritorio-redact` dá a mesma saída do TS final em todas as entradas do comparador:

| Conjunto | Resultado |
|---|---|
| `redactText` | 495/495 |
| `redactEvent` | 26/26 |
| conformidade | 319/319 (só o `borda:surrogate_solto` fica fora) |
| corpus + regressão | recall 100 %, FP 0, idempotência 100 % |

O `REDACT_VERSION` foi conferido no disco: **`1.1.3+3a6a25388daa`**.

O desempenho não regrediu. Medido intercalado processo a processo, o p95 interno ficou igual ou melhor em todas as
condições.

O lead #9 republicou a SEC-004b três vezes durante a sessão (1.1.1 às 05:26, 1.1.2 às 05:49 e 1.1.3 às 06:10). Portei
as três e entrego a **1.1.3**, que está parada no disco desde 06:10; a última verificação foi às 06:32. Na ordem
obrigatória do briefing:

1. primeiro SEC-005, SEC-018, `jwt_long_payload`, `tests/conformance.rs` e medições;
2. sem o SEC-004 da 1.1.0;
3. só depois a SEC-004b publicada.

## O que foi feito

### Arquitetura
`one_pass` foi reescrito como porte da `pass` do TS (`src/engine.rs`):

- **um único conjunto aceito** em coordenadas do texto da passada (`Accepted`, `BTreeMap` sem sobreposição, O(log n)
  por operação);
- laço **regra-major**: prioridade → visões;
- passos na ordem do TS: marcadores → segredos conhecidos → regras × visões → continuação → base64 → propagação →
  saída.

O desenho antigo detectava por visão e resolvia por prioridade no `apply`. Ele não dava a cauda nem o `skip` do base64
de forma exata, porque um casamento descartado globalmente ainda bloqueava outros dentro da sua visão. Com o conjunto
único a semântica do TS sai sem truques, e a SEC-004b, que é toda sobre esse conjunto, entrou depois quase direto.

### SEC-005 (`src/views.rs`)
Porte de `findBase64Sequences`, `decodeBase64Chars`, `decodeUtf8Lossy` e `PROBE_BYTES = 768`:

- `skip` pelo conjunto aceito: sequência coberta não é decodificada nem contada;
- até a 64.ª, decodifica e reescaneia; depois, amostra de 768 bytes e `base64_nao_examinado`;
- `truncated` sem acerto também vira `base64_nao_examinado`;
- o tipo vem de `marker_types`, com reserva no `fail_closed.marker_type`.

Também alinhei ao TS três pontos em que o Rust divergia:

- decodificação com perda, que troca **cada byte** inválido por um U+FFFD não imprimível. O Rust exigia UTF-8 válido;
- alfabetos misturados decodificam, e o símbolo solto final é ignorado. O Rust recusava os dois casos;
- um nível só. O `levels` do arquivo continua validado, mas o TS não o usa.

O reescaneio segue o TS: primeiro os segredos conhecidos registrados, depois a primeira regra por prioridade cujo
casamento passe nos pós-filtros. A visão base64 roda também na passada final do `redact_event`, como no TS.

### SEC-018
Cauda `[A-Za-z0-9+/=_.~-]` para as regras de kind `jwt`/`header`:

- é aplicada **no aceite**, até a primeira posição coberta, então regras de prioridade menor que caiam na cauda são
  descartadas;
- não vale na passada final de JSON;
- a detecção guarda o valor casado, e a propagação reaplica a cauda.

`MAX_PROPAGATED_UNITS = 4096` é medido em **unidades UTF-16** (`propagatable`) e vale para propagar e coletar
qualquer valor.

A regra `jwt_long_payload` compila no crate `regex`. O custo dela, num processo novo, ficou na faixa de 4,1–11,1 ms
(a `jwt`, 6,3–13,2 ms; medido com um exemplo temporário, já removido). A mitigação foi um **pré-filtro de
comprimento mínimo**:

- `rules::min_match_len` calcula um limite inferior conservador do casamento, em code points; para a
  `jwt_long_payload` são 8 115;
- `Rule::may_match` = literal + `bytes ≥ min_len`, e é usado no motor, no reescaneio base64, no aquecimento e no
  `apply_single_rule`;
- o resultado não muda, porque bytes ≥ code points e construção desconhecida dá limite 0;
- o walker continua só com o literal (`hasLiteral` do TS);
- num payload com `Bearer` JWT comum, são 13 regras compiladas em vez de 14.

### SEC-004b, porte da 1.1.3
- `KEPT` = os `CLOSERS` mais o `@`. O `freePieces` exclui os pedaços feitos só de `KEPT`.
- Valor só de marcadores, no filtro `free`, antes dos pós-filtros: o casamento vira âncora de continuação e é
  descartado. Os marcadores não mudam de estado.
- Com pedaço livre, segue para o recorte. Senão, segue só se cada sobreposto for marcador ou trecho da mesma regra em
  outra visão.
- Recorte no `accept`: cada pedaço livre vira um trecho da mesma regra e do mesmo tipo, registrado como detecção crua.
- A cauda atravessa marcadores colados e para em pedaço só de `KEPT`.
- Na continuação, primeiro as âncoras e depois as detecções.

As versões 1.1.1 (marcador reivindicado) e 1.1.2 (`keep` e subtração de intervalos) foram portadas e depois
removidas, como manda a seção do pedido. O código final não tem estado "reivindicado" nem `keep`.

### Outros alinhamentos com o TS, necessários ao porte da `pass`
- **Segredos conhecidos** dentro da passada, com as codificações de `encodingsOf`: cru, JSON 1× e 2×, pct maiúsculo e
  minúsculo, base64 alinhado std/url quando ≥ 16. Saiu o pré-passo `replace_known`.
- **Valores do walker** (`extra`): só na 1.ª passada final e fora do reescaneio base64. A ordem é registrados e depois
  coletados.
- **Propagação** em todas as visões: na `raw`, por todas as codificações; nas outras, só o valor cru.
- **Continuação** no formato do TS:
  - CR opcional + LF logo após o valor;
  - recuo de 1–64;
  - `=` dentro do token e sem brancos no fim;
  - as duas listas de exclusão;
  - vale depois de qualquer detecção.
- A passada final do `redact_event` só aceita trecho dentro de **uma** string do JSON, sem cortar escape (`Layout`,
  porte de `jsonStringLayout`).
- `data:image` passa a ser omitido por **corpo** > 16 384 caracteres (antes contava a URI inteira).
- Visões com texto igual ao de uma anterior são descartadas.

### Testes
- **Novo `tests/conformance.rs`:**
  - lê a linha `meta` e falha com mensagem clara se `meta.redact_version` ≠ `REDACT_VERSION`;
  - confere a contagem de casos;
  - exige `redact_text(input) == output` em todos os casos, menos `borda:surrogate_solto`;
  - as mensagens trazem só ids.
- **`tests/corpus.rs`:** passa a rodar o corpus (135) + `regressao.jsonl` (40), como o `corpus.test.ts`.
- **Unitários novos em `src/tests.rs`:**
  - `base64_decoder_is_the_ts_port`;
  - `sec005_sequences_beyond_the_limit_are_masked_whole` (64/65/66, sequência coberta não conta, binário fica);
  - `sec005_blob_longer_than_the_window_is_masked_whole` (16 384 e 16 385 bytes);
  - `sec018_token_tail_and_where_it_stops` (após o limite, no marcador, no JWT de prioridade maior, `jwt_long_payload`);
  - `sec018_no_tail_in_the_final_json_pass`;
  - `propagation_limit_is_4096_utf16_units` (4 096/4 097 unidades com ASCII, `é` e astral, mais o motor com
    `collect`);
  - `sec004b_clip_marker_only_value_tail_and_continuation`;
  - `min_match_len_is_a_lower_bound`.
- **`rules_compile_on_demand_only`:** contava `stats().compiled_rules` em volta da chamada e corria contra os outros
  testes, que compilam regras em paralelo; falhou uma vez. Agora confere a causa: nenhum `may_match` passa, o
  `warm_up_tasks` sai vazio e o texto volta igual.

## Arquivos
- alterado: `packages/hooks/native/crates/escritorio-redact/src/engine.rs` — porte da `pass` (conjunto único, regra-major, SEC-005/018/004b, `Layout`, propagação)
- alterado: `.../src/views.rs` — porte da visão base64 do TS
- alterado: `.../src/rules.rs` — `min_match_len`, `Rule::{min_len, tail, may_match}`, `View::Base64` sem `levels`
- alterado: `.../src/codec.rs` — sai o decodificador base64 estrito e o `printable_permille`, que não têm mais uso
- alterado: `.../src/lib.rs` — `Known.extra` e aquecimento com `may_match` (API pública intacta)
- alterado: `.../src/walker.rs` — valores coletados como `extra`, em ordem de coleta
- alterado: `.../src/tests.rs` — testes novos e ajustes
- criado: `.../tests/conformance.rs` — conformidade byte a byte com checagem de versão
- alterado: `.../tests/corpus.rs` — corpus + regressão
- alterado: `.../README.md` — semântica 1.1.3, como rodar a conformidade, custo, diferenças latentes
- não alterados: `scripts/redact-compare.mjs` (não precisou), `packages/core/**`, outros crates, `Cargo.lock`/deps

## Verificação (saídas reais)

### Linha de base (HEAD, antes de qualquer mudança; binários e fonte copiados para o scratchpad)
```
node packages/hooks/scripts/redact-compare.mjs   (TS 1.1.0 do momento)
redactText byte a byte: 442/456 iguais · divergentes: P-R015..P-R022 borda:sec004_marcador_depois borda:sec004_marcador_antes
  borda:sec005_apos_64 borda:sec005_blob_longo borda:sec018_jwt_grande borda:sec018_bearer_longo
redactEvent (JSON canônico): 21/22 iguais · divergentes: P-R017
```

### Final (TS 1.1.3)
```
node packages/hooks/scripts/redact-compare.mjs --build
rules.json no disco: catalog_version 1.1.3 · sha256 do arquivo 1425669a4b7ba7268e1a50cf147fbecede84bba5a3f491d117f7ed40992735df
forma canônica TS   sha256 3a6a2538…9124581 (73723 bytes) → REDACT_VERSION 1.1.3+3a6a25388daa
forma canônica Rust sha256 3a6a2538…9124581 (fonte core) → REDACT_VERSION 1.1.3+3a6a25388daa
entradas: 496 (corpus 135, regressão/conformidade 361) · eventos JSON: 26
redactText byte a byte: 495/495 iguais · divergentes: nenhum
redactEvent (JSON canônico): 26/26 iguais · divergentes: nenhum
RESULTADO: Rust e TS iguais.

computeRedactVersion(packages/core/redact/rules.json) = 1.1.3+3a6a25388daa
conformidade.jsonl linha meta = {"meta":true,"redact_version":"1.1.3+3a6a25388daa","casos":320}
```

### `pnpm --filter @escritorio/hooks test:native`
Tudo verde:

| Alvo | Resultado |
|---|---|
| `escritorio-hook` | 7 + 12 |
| `escritorio-hook-ctl` | 10 + 19 |
| `escritorio-redact` lib | 30 passed, 2 ignored |
| `api` | 10 |
| `canonical` | 1 |
| `conformance` | 1 |
| `corpus` | 2 |
| `hook-common` | 27 |

```
conformidade 1.1.3+3a6a25388daa: 319/319 iguais byte a byte · fora (não representável): ["borda:surrogate_solto"] · divergentes: []
catálogo: 1.1.3 (core) · REDACT_VERSION 1.1.3+3a6a25388daa · casos: corpus 135 + regressão 40
1. recall por trecho: 190/190 = 100.00 %
2. falso positivo: 0/43 = 0.00 % · em identificadores: 0
3. preservação: 131/132 = 99.24 % (meta ≥ 95 %) · falharam: ["P-010 (github_outros)"]
4. idempotência: 175/175
5. redact_event json/json_escapado: 26/26
```
O P-010 é a mudança deliberada da 1.1.3, citada no pedido ("mais o P-010"). O host depois de `x-access-token:[marcador]`
deixou de ser preservado ("na dúvida, mascara-se"), e o TS dá a mesma saída. Recall, FP e idempotência estão nos
100 % / 0 pedidos.

### `pnpm --filter @escritorio/hooks clippy:native`
Limpo, `-D warnings`, `--all-targets`.

### Adversariais `--ignored --test-threads=1`
O limite é SR-071 ≤ 50 ms por regra; o conjunto pesado e o motor inteiro têm ≤ 200 ms. Depois e antes ficaram na
mesma faixa:

| Rodada | SR-071 por regra (pior) | Pesado por regra (pior) | Motor inteiro (pior) |
|---|---|---|---|
| depois, final 1.1.3 | 8,8 ms | 76,7 ms | 112,9 ms |
| depois, intercalada | 9,4 / 10,8 ms | 94,5 / 56,5 ms | 109,8 / 142,9 ms |
| antes (linha de base, mesmo laço) | 13,9 / 8,9 ms | 164,4 / 61,1 ms | 143,5 / 100,1 ms |

- Uma rodada intermediária (código 1.1.2, máquina carregada) teve 1 falha de tempo no teste por regra.
- Nas outras 5 rodadas do código novo passou tudo; numa delas o motor inteiro marcou 198,8 ms.
- A linha de base marca o mesmo tanto, porque o pior caso é o mesmo `x-*-token=`×N com milhares de casamentos reais
  de 1 KiB. É ruído de carga sobre um limite apertado, não regressão.

## Desempenho: linha de base × depois, na mesma sessão

A linha de base são os binários do HEAD copiados para o scratchpad antes da primeira mudança. O "depois" é o código
final (1.1.3, salvo onde indicado).

### 1. Intercalado processo a processo (o mais confiável)
Mede o `startup-cost --one`, 80 processos por célula, alternando antes/depois a cada processo. Interno em ms,
p50 / p95; "regras" = compiladas.

| Payload | Depois | Antes | Regras (depois × antes) |
|---|---|---|---|
| `observe-rules` | 5,96 / 6,77 | 5,93 / 8,24 | 18 × 18 |
| PostToolUse 64 KiB | 8,56 / 9,65 | 8,34 / 11,15 | 12 × 12 |
| `Bearer` JWT | 9,74 / 11,74 | 10,19 / 12,30 | **13 × 14** |

Na rodada anterior (1.1.2), em interno p50 / p95 depois × antes:

| Payload | Depois | Antes |
|---|---|---|
| `observe-rules` | 5,84 / 9,28 | 5,70 / 11,94 |
| 64 KiB | 8,48 / 14,01 | 8,57 / 13,44 (p95 +4 %) |
| JWT | 9,49 / 14,13 | 10,17 / 18,26 |

### 2. Hook real intercalado, N=300
O `escritorio-hook observe --trace` alterna antes/depois por iteração. O piso de parede foi p50 20,5 / p95 25,9 ms
depois e 20,3 / 25,6 ms antes.

| Condição | Interno p50 / p95 (ms), depois × antes | Parede p95 (ms), depois × antes |
|---|---|---|
| observe-real | 2 / 3 × 2 / 3 | 26,8 × 27,7 |
| observe-rules | 7 / 8 × 7 / 9 | 33,2 × 34,2 |
| JWT | 11 / 13 × 11 / 14 | 37,9 × 42,0 |

### 3. `bench:native` oficial (N=300, sequencial; o ruído entre execuções domina)

| Execução | floor p95 | observe-real p95 | observe-rules p95 (int.p95) | ctl-up p95−piso | ctl-down p95−piso |
|---|---|---|---|---|---|
| depois, final | 27,81 | 30,51 | 40,02 (11) | 3,95 | 1,06 |
| antes, logo em seguida | 22,12 | 25,07 | 31,48 (7) | 1,88 | 0,23 |
| antes (par limpo das 09:15) | — | 32,82 | 40,91 (13) | 4,84 | 2,08 |
| depois (par limpo das 09:15) | — | 32,95 | 41,02 (11) | 3,64 | 0,21 |

Todas as metas foram atendidas: ctl ≤ 10 ms e observe p95 ≤ 50 ms. No primeiro par da tabela o piso do "depois"
também subiu 5,7 ms, o que é carga da máquina; o intercalado (2) mostra igualdade.

### 4. `startup-cost -- 40` final (comando do README)
- Piso: p50 18,1 / p95 24,0 ms.
- 37 reais: p50 1,34 / p95 4,91 ms.
- observe-rules: 5,72 / 6,51 ms.
- 64 KiB: 8,37 / 9,07 ms.

Referência do lead #3: 1,7 / 6,2; 7,9 / 12,0; 9,1 / 12,8. O resultado está igual ou abaixo dela.

A política de aquecimento continua com até 4 threads (padrão). Em interno p50 / p95:

| Payload | Até 4 threads (padrão) | Aquecimento desligado |
|---|---|---|
| observe-rules | 6,06 / 11,49 ms | 13,03 / 20,65 ms |
| 64 KiB | 8,33 / 8,86 ms | 13,12 / 16,02 ms |

Pares sequenciais de 40 (código 1.1.1), alternados antes, depois, antes, depois. Interno em ms, p50 / p95:

| Payload | Antes 1 | Depois 1 | Antes 2 | Depois 2 |
|---|---|---|---|---|
| observe-rules | 5,97 / 9,72 | 5,41 / 5,77 | 5,66 / 7,99 | 5,62 / 8,68 |
| 64 KiB | 8,04 / 14,60 | 7,94 / 8,40 | 8,28 / 14,45 | 9,22 / 12,65 |

**Conclusão:** nenhuma regressão > 10 % no p95 interno nas medições intercaladas. A passada continua linear: cada
posição entra no máximo uma vez numa cauda ou num recorte, e o conjunto tem operações O(log n).

## Desvios do briefing
- **Escopo além das 3 semânticas.** Para a paridade sair por construção, portei outros pontos da `pass` do TS:
  segredos conhecidos na passada, codificações do `encodingsOf`, continuação, `Layout`, base64 na passada final,
  limiar de `data:image` e deduplicação de visões. Os 442 vetores que já passavam continuam passando, e o total chega
  a 495/495.
- **SEC-004b portada três vezes** (1.1.1, 1.1.2, 1.1.3), porque o lead #9 republicou a seção durante a sessão. Entrego
  a 1.1.3, a única que a seção manda portar.
- **Teste reescrito:** `rules_compile_on_demand_only` tinha corrida com testes paralelos e agora prova a causa, em vez
  de contar.
- Não foi preciso mexer no `scripts/redact-compare.mjs`.

## Pendências e riscos
- **Hashes do manifesto:** o binário do hook mudou, então o lead #8 precisa regenerá-los.
- **Diferenças latentes Rust × TS** que nenhum vetor, corpus ou evento do comparador exercita hoje. Estão
  documentadas no README e são candidatas a uma tarefa própria, com vetores novos:
  - `clean` e `percent_decode` partem do texto da passada, enquanto o TS encadeia `raw → json → clean → percent`;
  - o Rust tem a variante `form` (`+` vira espaço);
  - o NFKC do Rust compõe entre code points;
  - o TS tem um teto de 16 384 detecções por passada (`MAX_SPANS_PER_PASS`), e o Rust não;
  - os segredos conhecidos seguem outra ordem.
- **Tempo dos adversariais:** o motor inteiro chega perto do limite de 200 ms com a máquina carregada, nos dois
  binários. Teve 1 falha de tempo em 6 rodadas.
- **Vetores novos:** se o TS mudar de novo, o `tests/conformance.rs` falha na hora com a diferença de
  `REDACT_VERSION`, e o comparador aponta os ids.
