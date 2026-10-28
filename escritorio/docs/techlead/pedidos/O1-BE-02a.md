# Pedidos da O1-BE-02a (lead-backend #2)

Origem: fechamento da O1-BE-02a e correção dos achados SEC-003/004/005/006/009/017/018 da revisão de segurança
antecipada (`docs/seguranca/revisao-o3-antecipada.md`). Nada destes caminhos foi alterado por mim: cada pedido diz o
quê, por quê e a proposta. O techlead consolida e repassa.

## P1 — lead-backend #3 (Rust, `packages/hooks/native/crates/escritorio-redact`): paridade com o rules.json 1.1.0
- **O quê:** o `build.rs` já embute `packages/core/redact/rules.json`; agora ele está na **1.1.0**
  (`REDACT_VERSION = 1.1.0+5b6167a21da1`, sha256 do arquivo
  `8b7116a3568125968f92f70eb68aa0b00b148109605ff7cd3b9165af13d51ecd`). O arquivo traz 6 regras novas, que só pedem o
  mesmo motor, e o marcador `base64_nao_examinado`. Além disso, mudaram **três semânticas do motor**, que o Rust
  precisa reproduzir byte a byte:
  1. **SEC-004, marcador forjado:** um casamento cuja máscara se sobrepõe **só** a marcadores `[REDACTED:…]` que já
     estavam no texto não é mais descartado. Nesse caso:
     - mascara-se o pedaço antes do primeiro marcador;
     - um pedaço depois de um marcador só é mascarado quando começa com `[A-Za-z0-9_-]`;
     - um pedaço feito só de espaço, tab, CR, LF ou `,;.:)]}>'"` nunca é mascarado.

     O filtro "livre" das regras passa a aceitar a sobreposição com marcadores. No TS isso está em
     `engine.ts`, `clipAroundMarkers`, e substitui o `accepted.overlaps(...) → descarta` de `engine.rs:211/232`.
  2. **SEC-005, base64:**
     - as sequências depois da 64.ª (`max_sequences`) não são mais ignoradas: decodifica-se uma amostra de 768 bytes e,
       se ≥ 900‰ forem imprimíveis, a sequência inteira vira `[REDACTED:base64_nao_examinado]`;
     - uma sequência examinada que decodifica para mais de `max_decoded_bytes` (16 KiB) e não teve acerto na janela
       também é mascarada inteira como `base64_nao_examinado`.

     No TS: `views.ts`, `findBase64Sequences` (campos `examined` e `truncated`). Substitui `views.rs:357-362`.
  3. **SEC-018, cauda de token:** depois de aceita, a máscara de uma regra de kind `jwt` ou `header` se estende pelos
     caracteres seguintes do texto cru em `[A-Za-z0-9+/=_.~-]`, até a primeira posição já coberta. Isso não vale na
     passada final sobre o JSON serializado (`layout`). No TS: `SpanSet.extend` e `tailRules`.
     - A propagação procura o valor **casado**, sem a cauda, e reaplica a cauda nas outras ocorrências do valor.
     - Um valor com mais de 4 096 unidades (`MAX_PROPAGATED_LENGTH`) não é propagado. Isso vale para todos os
       valores, não só para os da cauda.
- **Vetores:** `packages/core/src/redact/__fixtures__/conformidade.jsonl` foi regenerado e tem 293 casos, entre eles
  `borda:sec004_*`, `borda:sec005_*` e `borda:sec018_*`. Também entraram 21 casos novos em `regressao.jsonl`, de
  P-R005 a P-R022 e de N-R004 a N-R006, para o `tests/corpus.rs`.
- **Por quê:** a REC-06 exige que o mesmo arquivo de regras dê o mesmo resultado no hook e no ingestor. Os três
  achados vazavam igual nos dois motores.

## P2 — lead-frontend (`apps/web`): fronteira de confiança e redução em lote
- **SEC-009:** troque `assumeRedacted` (entrada principal, mantida só por compatibilidade) por
  `trustRedacted(event, 'ipc' | 'store' | 'fixture')`, de `@escritorio/core/trusted`, em:
  - `src/lib/scene/store.ts:237` e `:278`;
  - `src/lib/fixtures/metrics.ts` e `snapshots.ts`;
  - os testes.

  Depois da migração, eu retiro `assumeRedacted` da entrada principal (O2). Proposta de lint para o web:
  `no-restricted-imports` de `@escritorio/core/trusted` fora de `lib/scene/store.ts` e `lib/fixtures/**`.
  - Atenção: o reducer e as métricas agora conferem a marca em tempo de execução. Um evento só com cast
    (`as RedactedEvent`) é reduzido **sem** `target` e com `payload` vazio.
- **SEC-006:** `store.ts:237` e `:278` aplicam `reduceOffice` evento a evento, e cada chamada copia o mapa de
  agentes e o de sessões. Use `reduceMany(state, events.slice(a, b))`, que roda como um lote transitório e é linear.
  Exemplo: 4 000 agentes levam 20–170 ms em lote, contra O(n²) evento a evento. O resultado é idêntico, com teste de
  equivalência em `packages/core/src/office-state/cardinality.test.ts`.
- **Novo campo:** `AgentView.phrase` (`{ scene, panel }`) já traz `balloonFor(balloon, 28/60)`. O
  `lib/scene/project.ts` pode ler `core.phrase` em vez de chamar `balloonFor` de novo.

## P3 — techlead / dono de `packages/contracts`
- **SEC-009 no IPC:** `packages/contracts/src/ipc.ts:446` e `:747` tipam o evento como `NormalizedEvent` cru. A
  proposta é marcar a saída do schema de evento do IPC como `RedactedEvent` no lado do renderer, via
  `trustRedacted(..., 'ipc')` no ponto único de recepção. Assim, o tipo do canal deixa explícito que o main mascarou.
- **Formato v0 → v1 (`docs/contratos/redact-regras.md`):** é preciso registrar no contrato:
  - o marcador `base64_nao_examinado`;
  - as três semânticas acima;
  - a nova regra de teste do ReDoS: recheck 4.5.0, backend `pure`, 3 sementes (20261028, 1, 42), conforme SEC-017.

  O `max_sequences` do contrato muda de "teto" para "quantas sequências são reescaneadas"; acima dele, mascara-se.

## SEC-004b — lead-backend #8 (Rust, `escritorio-redact`): recorte sem isenção, valor só de marcadores e cauda através do marcador
Origem:

| Revisão do commit | Achado | Correção | Versão |
|---|---|---|---|
| 5764dcb | MÉDIO | O1-BE-02a-CORR-01 | 1.1.1 |
| 80f3b6d | ALTO: a reivindicação suprimia casamentos | CORR-02 | 1.1.2 |
| 443923f | MÉDIO: o `keep` mapeado de visões que tiram caracteres | CORR-03 | **1.1.3** |

Relatórios: `docs/techlead/relatorios/O1-BE-02a-CORR-0{1,2,3}-lead-backend.md`. Esta seção **substitui o item 1 da
P1**. **Porte a 1.1.3 diretamente**; as versões 1.1.1 e 1.1.2 estão superadas, e o `keep` e o estado
"reivindicado" **não existem mais**.

- **Identificação:**
  - `rules.json`: `catalog_version` **1.1.3**. Só essa linha mudou desde a 1.1.0; nenhuma regra mudou.
  - `REDACT_VERSION = 1.1.3+3a6a25388daa`.
  - sha256 do arquivo em disco: `1425669a4b7ba7268e1a50cf147fbecede84bba5a3f491d117f7ed40992735df`.
- **Princípio:** a passada é **função pura do texto**. Nada depende de qual passada, chamada ou visão criou ou achou
  um marcador. Fora os marcadores, nenhum contexto é preservado dentro de um valor recortado. Na dúvida, mascara-se.

### Regra exata (posições em unidades UTF-16 do texto original da passada)
**Definições**
- `KEPT` = espaço, tab, CR, LF e `,` `;` `.` `:` `)` `]` `}` `>` `'` `"` `@`. É o conjunto `CLOSERS` da 1.1.0
  **mais o `@`**.
- **Marcador protegido:** achado por `markerRe` no início da passada. Nunca é reescrito na saída e nunca cresce nem é
  substituído (`grows`). Ele tem um estado só.
- `freePieces(a, b, M)`, com `M` = trechos que se sobrepõem a `[a, b)` em ordem de início:
  - `at = a`;
  - para cada `m`, o pedaço `[at, min(m.start, b))`, e depois `at = max(at, m.end)`;
  - por fim, o pedaço `[at, b)`.

  Ficam só os pedaços não vazios que **não** são feitos só de `KEPT`.

**Regras**
1. **Valor só de marcadores (passo 4, no filtro `free`, antes dos pós-filtros).** Para cada casamento da regra `R`
   na visão `V`, com o grupo de máscara mapeado para `[a, b)` no original:
   - nenhum trecho aceito se sobrepõe → segue, como antes;
   - **todos** os sobrepostos `M` são marcadores e `freePieces(a, b, M)` é vazio → `markerClaimed += |M|`. Guarda-se
     a âncora `(V, fim do grupo na visão, R.marker_type)` para o passo 5 e o casamento é descartado. Ele não muda
     o estado de nenhum marcador;
   - todos são marcadores, com pedaço livre → segue para os pós-filtros e o `accept`, que recorta (regra 2);
   - senão, segue só se cada sobreposto for um marcador ou um trecho da mesma regra em outra visão. Caso contrário,
     o casamento é descartado.
2. **Recorte (todo `accept`).** Se a máscara não entra e **todos** os sobrepostos são marcadores, cada pedaço de
   `freePieces(span.start, span.end, M)` vira um trecho próprio, do mesmo tipo e da mesma regra, em ordem:
   - cada pedaço soma 1 em `markerClipped`;
   - cada pedaço é registrado como detecção crua, sem cauda, quando a visão crua é o texto da passada;
   - não há outra isenção.
3. **Cauda através do marcador** (`jwt`/`header`, fora da passada final de JSON). Primeiro vem o `extend` da
   SEC-018 e o registro da detecção principal. Depois, com `pos` = fim da cauda, repete-se enquanto um marcador
   começar exatamente em `pos`:
   - `to` = `m.end` avançado sobre `[A-Za-z0-9+/=_.~-]`, parando na primeira posição coberta;
   - `to == m.end` → `pos = m.end` e repete;
   - `[m.end, to)` só de `KEPT` (na prática, `.`) → fica; se outro marcador começa em `to`, `pos = to` e repete,
     senão para;
   - senão `[m.end, to)` vira trecho (`markerClipped++`, detecção crua sem cauda) e `pos = to`.
4. **Continuação (passo 5).** Primeiro as âncoras, em ordem de criação; depois as detecções, com a lista crescendo
   durante a iteração.

**Diferenças em relação à 1.1.2:**
- saíram o `keep`, a subtração de intervalos e o estado "reivindicado";
- o `@` entrou em `KEPT`;
- o filtro `free` não recebe mais o casamento inteiro.

### Vetores
- `packages/core/src/redact/__fixtures__/conformidade.jsonl`: **320 casos**, com `meta.redact_version`
  `1.1.3+3a6a25388daa`.
- Entraram 4 casos novos: `borda:sec004b_sem_keep_percent`, `_sem_keep_nfkc`, `_sem_keep_zero_width` e
  `_arroba_sozinho`.
- Mudaram em relação à 1.1.2 os casos `x-access-token`: `github_token:pos:1`, `borda:sec004_contexto_url` e
  `borda:sec004b_url_proprio`. Eles passam de `@[REDACTED:segredo]` para `[REDACTED:segredo]`.
- Mudaram também os `borda:sec004b_aninhado_*` (`url`, `url_usuario`, `json`, `xml`), que agora têm um marcador a
  menos.
- `regressao.jsonl`: P-R023 a P-R034, todos positivos. P-R033 é a visão percent; P-R034 é o NFKC `＠`.
- Diferença 1.1.2 → 1.1.3 sobre 495 entradas: 17 casos, todos de SEC-004b, mais o P-010.
- Exemplos rápidos, com entrada → saída:
  - `password=https://u:[REDACTED:x]@S` → `password=[REDACTED:segredo][REDACTED:x][REDACTED:segredo]`;
  - `{"secret":"postgres://u:[REDACTED:x]%40S"}` → `{"secret":"[REDACTED:segredo][REDACTED:x][REDACTED:segredo]"}`;
  - `password=[REDACTED:x]@[REDACTED:y]` → sem mudança (o `@` sozinho fica);
  - `git clone https://x-access-token:[REDACTED:senha]@github.example.test/o/r.git` →
    `git clone https://x-access-token:[REDACTED:senha][REDACTED:segredo]`;
  - `curl -u admin:[REDACTED:x]@host.example.test` e `git clone https://ci:<token>@github…` → o host fica, porque
    não há regra mais larga por cima.

### Risco residual (vale para os dois motores)
- Um marcador forjado que corta um token **antes** do mínimo da regra de formato faz a regra não casar. Nesse caso
  o token só é pego por contexto.
- Ficam em claro só os pedaços feitos de `KEPT`. Um segredo partido caractere a caractere entre marcadores forjados
  vaza no máximo esses caracteres.
- Parâmetros de formatação ANSI com `;` (`ESC[38;5;196m`) na borda de um valor ficam fora do casamento, com ou sem
  marcador. Isso é formatação, não SEC-004b.
