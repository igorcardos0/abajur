STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O1-BE-02b.2 (+ retomada O1-BE-02b.2b) | Agente: backend-dados-cache (opus)

Motor `redact` em Rust (`packages/hooks/native/crates/escritorio-redact`). A O1-BE-02b.2 entregou o motor, os testes, o
comparador e o bench, e o lead verificou isso em 2026-10-28. Este relatório cobre o fechamento (O1-BE-02b.2b):

- custo de partida das listas de exclusão;
- política do aquecimento decidida por medição;
- lint do comparador;
- adversariais;
- README.

**Ressalva principal:** a meta de p95 interno ≤ 10 ms foi atingida no `observe-rules` só no bloco intercalado da
medição final (8,8 ms), não no primeiro bloco da mesma rodada (12,5 ms). No PostToolUse 64 KiB, ela não foi atingida
(12,1 / 18,0 ms, máquina em uso). O piso do 64 KiB é a varredura que a semântica exige; ver §4.

## O que foi feito

### 1. Exclusões recortadas por balde de comprimento

Em `src/rules.rs`, `ExclusionList` passou a ter um `RegexSet` por balde: B ∈ {64, 256, 1024} e ∞ (os padrões
originais).

- **Recorte.** `clip_repetitions(padrão, B)` reescreve cada `{n,m}` com m > B para `{n, max(n, B)}`.
- **Escolha do conjunto.** Um candidato de L code points usa o menor conjunto **já montado** com B ≥ L. Se não houver
  nenhum, monta o do menor balde ≥ L. Qualquer B ≥ L dá a mesma resposta.
- **Prova de exatidão.** Num texto de L ≤ B code points (1 byte por code point na projeção), toda iteração de uma
  repetição cujo corpo não é anulável consome ≥ 1 byte. Um casamento nunca excede o texto, então nenhum caminho
  aceito itera mais de B vezes: o padrão recortado tem os mesmos casamentos. Com n > B, nenhuma das duas formas casa.
- **Corpo não anulável.** O recorte não depende do §5. Ele verifica o corpo de cada repetição, que precisa ser um
  literal, um escape de sintaxe ou `\xHH`/`\uHHHH`, uma classe, ou um grupo cujos ramos todos consomem. Se não for,
  a repetição fica intacta.
- **Construções não modeladas.** Nesses casos o padrão inteiro fica como está, sem pânico possível (sem indexação):
  - escape `\d`/`\b`;
  - flags inline;
  - classe aninhada ou com operação de conjunto;
  - `[]…]`;
  - `{`/`}`/`]` solto;
  - quantificador sem átomo;
  - grupos desbalanceados.
- **Fallback.** Um padrão que precisa de Unicode continua indo para os `Matcher` individuais, com o padrão original.
- **Escolha dos baldes.** Medi cada conjunto recortado. A lista de referência custa 0,9–1,2 ms nos baldes 32/64,
  1,35–1,56 ms no 128 e 3,5–4,0 ms no original. O custo é quase todo fixo, e 45 dos 49 candidatos do corpus e dos
  37 payloads reais têm ≤ 64 code points. Por isso usei poucos baldes, começando em 64: um evento com candidatos
  de 20 e 40 caracteres monta um único conjunto.

**Testes novos**, em `src/tests.rs`, rodando no `cargo test` normal:

- `clip_repetitions_rewrites_only_non_nullable_bounded_repetitions`:
  - 18 casos de reescrita: `\{` escapado, `[{}]` em classe, grupo vazio, ramo anulável, corpo `a?`, `^` como corpo,
    sufixo lazy, n > B…;
  - 12 construções não modeladas → `None`;
  - todo padrão das 27 exclusões do catálogo é reconhecido pelo recorte em todo balde;
  - o balde 64 não tem mais `1023`.
- `clipped_exclusions_equal_original`:
  - para as 2 listas, o conjunto original é igual aos padrões um a um;
  - para cada entrada e cada balde ≥ L, o conjunto recortado dá os mesmos índices (`RegexSet::matches`) que o
    original;
  - entradas:
    - os 78 vetores `match`/`no_match` das exclusões;
    - os 49 candidatos distintos que o motor gera ao mascarar o corpus e os 37 payloads reais (`redact_text` e
      `redact_event`, e de novo sobre a saída), coletados por um gravador `#[cfg(test)]` em `any_match`;
    - 8865 entradas de borda: cada vetor e 18 sementes, esticados até B−1, B e B+1 repetindo cada caractere no lugar;
  - as mensagens têm só comprimentos e ids, nunca valores.

### 2. Política do aquecimento, decidida por dados

Em `src/lib.rs`:

- **Modos.** O aquecimento em série saiu: é o mesmo trabalho do sob demanda, só que antes, e perdeu em todas as
  medições (§4). O modo "escopado" com `thread::scope` também saiu: perdeu para as threads destacadas.
- **Política final.**
  - `warm_up_tasks` estima o trabalho: as regras acionadas pelo pré-filtro de literais mais o conjunto do primeiro
    balde de cada lista de exclusão que elas usam.
  - `warm_up_width` decide quantas threads compensam. Mais uma thread entra enquanto `trabalho > 250·k·(k+1)` unidades
    de `compile_cost` (≈ µs). O 250 vem da medida do lead: 5 threads vazias custam 1,0–1,3 ms.
  - O teto é **4**, a thread da varredura incluída. Até k−1 threads **destacadas** compilam o mais caro primeiro, e a
    varredura começa na hora.
  - Os `OnceLock` fazem a varredura esperar só pela regex que um worker ainda está montando, ou montá-la ela mesma se
    nenhum worker a pegou. A varredura e o resultado não mudam.
  - Pouco trabalho, como uma regra barata (a maioria dos eventos reais), fica 100 % sob demanda.
  - O catálogo é `'static`, e o texto do evento **não** vai para as threads: elas recebem só referências a regras e
    listas.
  - Uma thread que não pode ser criada deixa a parte dela para a varredura. Um worker ainda montando um conjunto que
    nenhum candidato pediu morre com o processo.
- **Bench.** `#[doc(hidden)] set_warm_up_threads(n)` existe só para o bench: 0/1 desligam e n é o teto. O hook usa o
  padrão e não lê variável de ambiente.
- **`warm_up(texto)`** (`#[doc(hidden)]`) agora espera o aquecimento terminar antes de devolver o tempo.
- **`examples/startup-cost.rs`** ganhou a seção "política do aquecimento": `observe-rules` e 64 KiB com o aquecimento
  desligado, até 4 threads (padrão) e até 8, intercalados processo a processo (`--sem-politica` pula). O filho aceita
  `--one <arquivo> [threads]`.
- **Removidos:** `Exclusion::warm` (morto) e o `MAX_COMPILE_THREADS = 8` fixo.

### 3. Lint, adversariais e README

- **Lint.** `packages/hooks/scripts/redact-compare.mjs` não tem mais `console.*`: usa `out()`/`err()` sobre
  `process.stdout.write`/`process.stderr.write`, como `bench/hooks-bench.mjs`. A regra não foi desligada. A saída e o
  código de saída não mudaram.
- **Adversariais.** Os `--ignored` rodaram uma vez (§3 da verificação).
- **README do crate.** Cobre a estratégia por balde com a prova em uma frase, a política do aquecimento com a tabela
  medida, como rodar testes, corpus, adversariais, clippy, `startup-cost` e `redact-compare`, e o
  `ESCRITORIO_REDACT_RULES` só em build e teste.

## Arquivos

- alterado: `packages/hooks/native/crates/escritorio-redact/src/rules.rs`:
  - `ExclusionList` por balde (`EXCLUSION_BUCKETS`, `exclusion_bucket`, `bucket_patterns`, `set`, `warm`, reuso do
    menor conjunto montado);
  - `clip_repetitions`;
  - gravador de candidatos e `Projection::as_bytes`, só `#[cfg(test)]`;
  - `Exclusion::warm` removido;
  - doc do módulo.
- alterado: `packages/hooks/native/crates/escritorio-redact/src/lib.rs`: aquecimento em threads destacadas
  (`warm_up_tasks`, `warm_up_width`, `Task::run`, `precompile` com catálogo `'static`), teto padrão 4,
  `set_warm_up_threads` e `warm_up` que espera.
- alterado: `packages/hooks/native/crates/escritorio-redact/src/tests.rs`: 2 testes do recorte e os helpers de corpus,
  payloads e bordas.
- alterado: `packages/hooks/native/crates/escritorio-redact/examples/startup-cost.rs`: modo de política do aquecimento
  e struct `Samples`.
- alterado: `packages/hooks/native/crates/escritorio-redact/README.md`: custo de partida, mapa e como rodar.
- alterado: `packages/hooks/scripts/redact-compare.mjs`: sem `console.*`.
- criado: `docs/techlead/relatorios/O1-BE-02b.2-backend-dados-cache.md`: este relatório.
- Nada fora do escopo:
  - `Cargo.toml`/`Cargo.lock` intocados e nenhuma dependência nova;
  - assinaturas públicas iguais;
  - `packages/hooks/src/**`, `packages/core/**`, `tests/fixtures/**` e `~/.claude` intocados.
- Os arquivos de apoio da medição (driver A/B em Node com `windowsHide`, cópia do crate do HEAD, binário intermediário)
  ficaram só no scratchpad. Nenhum exemplo temporário ficou no crate.

## Verificação (evidência)

Todos os comandos rodaram em `packages/hooks/native` (`-j 4`), salvo indicação.

**Atenção: o `rules.json` mudou durante a sessão.** Às 02:57, o `packages/core/redact/rules.json` passou de 1.0.3 para
**1.0.4**, por outra instância. O sha256 do arquivo passou a `bc5212fa…6092774`. O que mudou:

- uma repetição de `entropy_near_keyword` (`{1,12}` → `{1,9}`);
- um vetor novo;
- as exclusões ficaram iguais.

Tudo abaixo foi rodado de novo com a 1.0.4.

### 1. `cargo test --release -j 4 -p escritorio-redact -- --nocapture` → verde

36 testes passaram e 2 ficaram ignorados. Eram 34; os 2 novos são os do recorte.

```
unittests: ok. 23 passed; 0 failed; 2 ignored
  recorte das exclusões: 78 vetores, 49 candidatos do motor (corpus + 37 payloads), 8865 entradas de borda;
  30150 comparações por balde, 0 divergências; candidatos por balde ["64", "256", "1024", "∞"] = [45, 2, 2, 0]
tests\api.rs: ok. 10 passed · tests\canonical.rs: ok. 1 passed · tests\corpus.rs: ok. 2 passed
catálogo: 1.0.4 (core) · REDACT_VERSION 1.0.4+a4ffd20dd1c2
1. recall por trecho: 146/146 = 100.00 % (meta ≥ 99 %) · falharam: []
2. falso positivo: 0/37 = 0.00 % (meta ≤ 3 %) · em identificadores: 0 (meta 0) · casos: []
3. preservação: 98/98 = 100.00 % (meta ≥ 95 %) · falharam: []
4. idempotência: 135/135 (meta 100 %) · falharam: []
5. redact_event nos contextos json/json_escapado: 20/20 válidos, sem trecho, campos estruturais intactos (meta 100 %) · falharam: []
```

Na primeira rodada, `canonical_form_equals_typescript` falhou uma vez por corrida com a troca do arquivo: o binário
tinha sido compilado com a 1.0.3, e o TS leu a 1.0.4. Ao rodar de novo, o build.rs recompilou e o teste passou.

### 2. `cargo clippy --release -j 4 -p escritorio-redact --all-targets -- -D warnings` → limpo (exit 0)

### 3. `cargo test --release -j 4 -p escritorio-redact -- --ignored --test-threads=1 --nocapture` → 2 passaram

Rodou com a CPU da máquina em 63 %.

```
adversarial por regra: 810 entradas de 1 MiB · conjunto SR-071 pior caso 8.9908ms (aws_access_key_id / literal[2]×N)
  · conjunto com casamentos reais pior caso 111.1232ms (api_key_header / literal[6]=×N)
motor completo, 197 entradas adversariais de 1 MiB · pior caso 166.8938ms ("x-auth-token="×N)
test result: ok. 2 passed; 0 failed
```

O SR-071 (≤ 50 ms por regra) e o SR-062 (≤ 200 ms) foram cumpridos.

### 4. `cargo test --release -j 4 --workspace` → verde (exit 0)

| Crate | Testes |
|---|---|
| escritorio-hook | 7 + 11 (`observe`) |
| escritorio-hook-ctl | 9 + 17 |
| escritorio-redact | 23 + 10 + 1 + 2 |
| hook-common | 23 |

### 5. `node packages/hooks/scripts/redact-compare.mjs --build` (na raiz) → "Rust e TS iguais", exit 0

```
rules.json no disco: catalog_version 1.0.4 · sha256 do arquivo bc5212fa2e7c6766ca17a8a8fbfab1a1214904bf0dd6aaf8f8f246daf6092774
forma canônica TS   sha256 a4ffd20dd1c24a78f714f2412cfb791f138c06b42180e5739a05e543a0b12aa1 (50238 bytes) → REDACT_VERSION 1.0.4+a4ffd20dd1c2
forma canônica Rust sha256 a4ffd20dd1c24a78f714f2412cfb791f138c06b42180e5739a05e543a0b12aa1 (fonte core) → REDACT_VERSION 1.0.4+a4ffd20dd1c2
entradas: 400 (corpus 135, regressão/conformidade 265) · eventos JSON: 21
fora da comparação (surrogate solto, não representável em String Rust → o hook falha fechado): borda:surrogate_solto
redactText byte a byte: 399/399 iguais · divergentes: nenhum
redactEvent (JSON canônico): 21/21 iguais · divergentes: nenhum
RESULTADO: Rust e TS iguais.
```

A forma canônica é a da 1.0.4 (`a4ffd20dd1c2…`). A verificação do lead foi com a 1.0.3 (`98720e4c0e21…`), que não
está mais no disco.

### 6. `pnpm --filter @escritorio/hooks lint` / `typecheck` / `test -- --maxWorkers=4` (na raiz) → verdes

- `lint`: `eslint . --max-warnings 0`, exit 0. Antes eram 13 erros `no-console`.
- `typecheck`: `tsc --noEmit`, exit 0.
- `test`: 15 arquivos, 248 testes passaram.

### 7. `cargo run --release -j 4 -p escritorio-redact --example startup-cost -- 40` → números reais

A máquina estava em uso: CPU 19 % no início e 43 % no fim; processo vazio p50 19 ms.

```
redact 1.0.4+a4ffd20dd1c2 (core) · 37 payloads reais × 40 processos novos
processo vazio (piso do SO): parede p50 19313 / p95 26347 µs
37 payloads reais: redact interno p50 1256 / p95 4068 / máx 10698 µs · processo p50 22626 / p95 31634 µs · regras compiladas p50 1 / máx 8
payload observe-rules do bench: redact interno p50 6945 / p95 12542 / máx 17884 µs · processo p50 34674 / p95 54925 µs · regras compiladas p50 14 / máx 14
PostToolUse 64 KiB: redact interno p50 11746 / p95 17996 / máx 24872 µs · processo p50 45544 / p95 61296 µs · regras compiladas p50 8 / máx 8
política do aquecimento (40 processos por configuração, intercalados):
  observe-rules · aquecimento desligado (tudo sob demanda na varredura): redact interno p50 10296 / p95 16211 / máx 18651 µs
  observe-rules · aquecimento até 4 threads (padrão): redact interno p50 5635 / p95 8773 / máx 12483 µs
  observe-rules · aquecimento até 8 threads: redact interno p50 5598 / p95 7134 / máx 9500 µs
  PostToolUse 64 KiB · aquecimento desligado (tudo sob demanda na varredura): redact interno p50 13381 / p95 19409 / máx 24427 µs
  PostToolUse 64 KiB · aquecimento até 4 threads (padrão): redact interno p50 8069 / p95 12119 / máx 14378 µs
  PostToolUse 64 KiB · aquecimento até 8 threads: redact interno p50 9619 / p95 14387 / máx 22395 µs
```

As colunas de processo e de regras compiladas da seção de política foram omitidas aqui; elas estão na saída do bench.

## Medições de apoio às decisões

### Antes e depois

Os números de antes são da verificação do lead (20 processos, mesma máquina, outra hora):

| Payload | p50 | p95 |
|---|---|---|
| 37 reais | 1,3 ms | 7,1 ms |
| `observe-rules` | 8,5 ms | 12,3 ms |
| 64 KiB | 9,8 ms | 12,5 ms |

Como o ruído da máquina varia de 2 a 3 vezes entre horas, comparei também **na mesma rodada**. Exportei o crate do HEAD
para o scratchpad (`git archive`), compilei com `ESCRITORIO_REDACT_RULES` apontando para o mesmo `rules.json` e
intercalei os processos (driver Node com `windowsHide`). Redact interno p50 / p95 em ms; "4 thr" e "8 thr" são o
binário novo com teto de 4 e de 8 threads:

| Rodada (CPU) | Payload | HEAD | novo desligado | novo série | 2 thr | 4 thr | 8 thr |
|---|---|---|---|---|---|---|---|
| A (23→66 %, n=40, escopado) | observe-rules | 10,4 / 18,0 | 12,8 / 21,0 | 13,0 / 22,3 | — | 6,6 / 12,3 | 7,0 / 10,3 |
| A | 64 KiB | 17,0 / 26,0 | 15,8 / 23,5 | 16,8 / 24,9 | — | 13,6 / 18,4 | 12,4 / 18,8 |
| B (22→28 %, n=12, escopado) | observe-rules | 8,3 / 11,4 | — | 11,6 / 15,7 | 8,9 / 10,4 | 5,9 / 8,5 | 5,9 / 8,2 |
| B | 64 KiB | 10,8 / 13,7 | — | 12,0 / 23,7 | 8,9 / 17,2 | 7,5 / 10,0 | 8,5 / 10,1 |
| B | 37 reais (n=444) | 1,6 / 9,3 | — | 1,7 / 10,2 | 1,7 / 7,1 | 1,6 / 6,6 | 1,6 / 6,0 |
| C (34→12 %, n=12, destacado) | observe-rules | 8,9 / 17,9 | 11,7 / 19,2 | — | — | **5,2 / 9,5** | 5,5 / 8,0 |
| C | 64 KiB | 12,7 / 26,9 | 14,2 / 21,9 | — | — | 8,8 / 17,5 | 7,0 / 15,9 |
| C | 37 reais (n=444) | 1,7 / 8,7 | 1,6 / 7,7 | — | — | **1,7 / 5,4** | 1,7 / 5,3 |

Na mesma rodada C, o binário com `thread::scope` deu, nos tetos 4 e 8:

- `observe-rules`: 6,4 / 13,4 e 5,9 / 10,5;
- 37 reais: 1,6 / 5,7 e 1,6 / 5,6.

Por isso fiquei com as threads destacadas. Os 64 KiB empataram dentro do ruído: 8,1 / 15,4 e 8,2 / 17,3.

Conclusões:

- o paralelo ganha nesta máquina com 12 lógicos, ao contrário da expectativa do briefing;
- desligado e em série perdem sempre;
- 4 ≈ 8, e o padrão ficou em 4 para deixar CPU ao resto da máquina, com o limiar por custo de `warm_up_width`;
- a versão nova bate o HEAD em `observe-rules`, em torno de −3 ms no p50, e nos reais no p95, em torno de −3 ms.

### Onde está o tempo agora

Medido com um exemplo de diagnóstico temporário, já removido, num processo novo:

- **`observe-rules`** (1012 code points, 14 regras):
  - parse do catálogo: 0,26–0,45 ms;
  - aquecimento com 8 threads: 3,2–4,3 ms;
  - aquecimento em série: 6,2–9,9 ms;
  - varredura depois do aquecimento: 2,3–3,2 ms, que inclui os conjuntos de exclusão sob demanda.
- **Conjuntos de exclusão, compilação isolada:**

  | Conjunto | 32 | 64 | 128 | original |
  |---|---|---|---|---|
  | referência | 0,87–0,91 ms | 1,02–1,16 ms | 1,35–1,56 ms | 3,5–4,0 ms |
  | identificador | — | 0,39 ms | — | 0,64–0,69 ms |

- **64 KiB** (68 623 code points, 8 regras):
  - varredura com tudo já compilado, no mesmo processo: **2,9 ms** (mínimo de 7);
  - segunda chamada num processo novo: 5,2–5,8 ms sob carga;
  - `redact_text` do conteúdo de 64 KB: 1,9 ms com segredos (2 passadas até o ponto fixo) e 1,0 ms sem segredo
    (1 passada).

  O piso do 64 KiB é, portanto, a varredura que a semântica exige: o walker até o ponto fixo, mais a passada final.
- **Pré-filtro de literais** (186 literais sobre 68 KB): 45–135 µs com a CPU livre. Ele não é o gargalo; com carga
  chegou a 650–740 µs, por contenção. Descartei o índice de pares de bytes que prototipei.
- **Recorte das regras pelo tamanho do texto** (item opcional do briefing): não feito. O aquecimento precisa compilar
  para o maior texto do evento, o JSON inteiro: 1 KB no `observe-rules` e 68 KB no 64 KiB. Com isso, os `{1,512}`/
  `{8,1024}` que dominam não seriam recortados, e o ganho seria quase nulo.

## Desvios do briefing

- **Catálogo 1.0.4 em vez de 1.0.3.** Outra instância trocou o arquivo durante a sessão. Tudo foi verificado de novo
  com a 1.0.4: o sha canônico é `a4ffd20dd1c2…`, não mais `98720e4c0e21…`. O compare continua 399/399 e 21/21.
- **Baldes {64, 256, 1024, ∞}** em vez de {32, …, 4096, ∞}. O custo de cada conjunto é quase todo fixo (~1 ms) e 45
  de 49 candidatos têm ≤ 64 code points; com baldes finos, um evento montaria 2–3 conjuntos. Acrescentei o reuso do
  menor conjunto já montado com B ≥ L, que é exato.
- **Aquecimento.** O briefing pedia as configurações desligado × série × paralelo. Medi as três (e 2, 4 e 8 threads).
  O modo série saiu, porque perdeu. O paralelo virou threads **destacadas**, com largura por custo e teto 4, depois de
  ganhar do `thread::scope` na mesma rodada. O `startup-cost` final mede desligado × 4 × 8; os números da série estão
  na tabela A/B acima.
- **Meta p95 ≤ 10 ms.**
  - `observe-rules`: 8,8 ms no bloco intercalado e 9,5 na rodada C, mas 12,5 no primeiro bloco da rodada final.
  - 64 KiB: não atingida (12,1 / 18,0 ms). O piso medido é de 2,9 ms quente, ou 4–5 ms num processo novo, de
    varredura, mais a compilação de 8 regras, numa máquina com processo vazio a 19–27 ms.
- **rustfmt.** O crate nunca foi formatado: ele é escrito em ~120 colunas. Não rodei `cargo fmt`, para não reformatar
  arquivos fora da mudança.

## Pendências e riscos

- **64 KiB acima de 10 ms de p95 sob carga.** Opções para a O2, nenhuma sem custo:
  1. **DFAs serializados no build.** Pede `regex-automata` direto, dependência nova proibida agora. Zera a compilação.
  2. **Regras sem caixa compiladas como sensíveis sobre uma projeção minúscula.** `assignment_keyword` mediu 1038 →
     623 µs. Exige reescrever classes com caixa e uma prova como `projection_equals_unicode_regex`.
  3. **Varredura.** Evitar repassar no `redact_event` as strings que o walker já verificou. É mudança de semântica de
     motor e precisa do par TS.
- **Ruído de medição.** O p95 varia de 2 a 3 vezes entre rodadas, com CPU de 12 a 66 % e o usuário usando a máquina.
  Recomendo que o lead meça de novo com a máquina ociosa, `startup-cost -- 40`.
- **Threads destacadas.**
  - Um worker ainda montando um conjunto de exclusão que nenhum candidato pediu continua até o fim do processo. É
    inofensivo, mas no hook ele disputa CPU com a gravação do spool por até ~1 ms.
  - As threads não recebem nenhum texto do evento, só referências ao catálogo estático.
- **Recorte.** Só se aplica aos conjuntos `RegexSet`. O fallback Unicode usa os padrões originais. Um catálogo futuro
  com uma construção que o lexer não modela simplesmente não é recortado. O teste
  `clip_repetitions_rewrites_only_non_nullable_bounded_repetitions` falha se isso acontecer com alguma exclusão, para
  ninguém perder o ganho sem saber.
