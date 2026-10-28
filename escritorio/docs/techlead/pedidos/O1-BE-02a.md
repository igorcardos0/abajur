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

## SEC-004b — lead-backend #8 (Rust, `escritorio-redact`): recorte sem isenção, reivindicação e cauda através do marcador
Origem:
- revisão do commit 5764dcb (achado MÉDIO), corrigida na O1-BE-02a-CORR-01 (1.1.1);
- revisão do commit 80f3b6d (achado **ALTO**: a reivindicação suprimia casamentos), corrigida na O1-BE-02a-CORR-02
  (**1.1.2**, esta versão).

Relatórios: `docs/techlead/relatorios/O1-BE-02a-CORR-0{1,2}-lead-backend.md`. Esta seção **substitui o item 1 da
P1**. **Porte a 1.1.2 diretamente; a 1.1.1 está superada.**

- **Identificação:** `rules.json` com `catalog_version` **1.1.2** (só essa linha mudou desde a 1.1.0; nenhuma regra
  mudou). `REDACT_VERSION = 1.1.2+97b495baa81a`. sha256 do arquivo em disco
  `335169e550fc2e302beea9f5ba1d47d604a29e818c67b907be8884150d4219f1`.
- **Princípio:** a passada é **função pura do texto**. Nada depende de qual passada ou chamada criou um marcador. O
  hook mascara e o ingestor mascara de novo, e SR-056 exige `redact(redact(x)) === redact(x)`. Na dúvida,
  mascara-se (decisão do techlead: segurança antes de preservação).

### Regra exata (posições em unidades UTF-16 do texto original da passada)
**Definições**
- `CLOSERS` = espaço, tab, CR, LF e `,` `;` `.` `:` `)` `]` `}` `>` `'` `"` (igual à 1.1.0).
- Marcador protegido: achado por `markerRe` no início da passada. Começa **livre** e pode ser **reivindicado**.
  - Os dois estados são "marcador": nunca são reescritos na saída e nunca crescem nem são substituídos (`grows`).
  - Um reivindicado guarda `keep = [k0, k1)`, que pode ser vazio (ver o item 1).
- `freePieces(a, b, M)`, com `M` = trechos que se sobrepõem a `[a, b)` em ordem de início:
  - `at = a`;
  - para cada `m`, o pedaço `[at, min(m.start, b))`, e depois `at = max(at, m.end)`;
  - por fim, o pedaço `[at, b)`.

  Ficam só os pedaços não vazios que **não** são feitos só de `CLOSERS`.

1. **Reivindicação (passo 4, no filtro `free`, antes dos pós-filtros).** Vale para cada casamento da regra `R` na
   visão `V`. O grupo de máscara mapeia para `r = [a, b)`; o casamento **inteiro** (`m.index` até
   `m.index + m[0].length`) mapeia para `w`.
   - Nenhum trecho aceito se sobrepõe a `r` → segue (pós-filtros e `accept`).
   - Seja `M` a lista dos sobrepostos. Se **todos** são marcadores, livres ou reivindicados:
     - se `freePieces(a, b, M)` é vazio:
       - os **livres** de `M` passam a reivindicados, com `keep = [b, w.end)` quando `w` mapeia e `w.end > b`, e
         sem `keep` no caso contrário. `markerClaimed` soma o número de livres;
       - guarda-se uma âncora `(V, fim do grupo na visão, R.marker_type)` para o passo 5, mesmo que nenhum marcador
         fosse livre;
       - o casamento é descartado. Ele não mascara nada, mas **não impede nenhum outro**;
     - senão, segue para os pós-filtros e o `accept`, que recorta (item 2).
   - Senão, segue só se cada sobreposto for um marcador ou um trecho da mesma regra em outra visão. Caso contrário,
     o casamento é descartado.
   - Só casamentos de regra reivindicam.
2. **Recorte (todo `accept`).** Se a máscara não entra e **todos** os sobrepostos são marcadores, livres ou
   reivindicados:
   - calcula-se `P = freePieces(span.start, span.end, M)`;
   - de `P` subtraem-se os intervalos `keep` dos reivindicados de `M`, partindo os pedaços nas bordas;
   - descartam-se os resultados vazios ou feitos só de `CLOSERS`;
   - cada resultado restante vira um trecho próprio, do mesmo tipo e da mesma regra, em ordem. Cada um soma 1 em
     `markerClipped` e é registrado como detecção crua, sem cauda, quando a visão crua é o texto da passada.
3. **Cauda através do marcador (`jwt`/`header`, fora da passada final de JSON).** A ordem é esta:
   - depois do `extend` da SEC-018, registra-se a detecção principal;
   - em seguida, com `pos` = fim da cauda, repete-se enquanto um **marcador** (livre ou reivindicado; o `keep` não
     se aplica aqui) começar exatamente em `pos`:
     - `to` = `m.end` avançado sobre `[A-Za-z0-9+/=_.~-]`, parando na primeira posição coberta;
     - `to == m.end` → `pos = m.end` e repete;
     - `[m.end, to)` só de `CLOSERS` → o pedaço fica; se outro marcador começa em `to`, `pos = to` e repete, senão
       para;
     - senão `[m.end, to)` vira trecho (`markerClipped++`, detecção crua sem cauda) e `pos = to`.
4. **Continuação (passo 5).** Primeiro as âncoras, em ordem de criação; depois as detecções, com a lista crescendo
   durante a iteração.

**Mudanças em relação à 1.1.1:**
- no item 1, a reivindicação não descarta mais os casamentos sobre marcadores reivindicados (antes iam para
  "descarta");
- `keep` e a subtração no item 2 são novos;
- no item 3, a cauda cruza também os marcadores reivindicados.

### Vetores
- `packages/core/src/redact/__fixtures__/conformidade.jsonl`: **316 casos**, `meta.redact_version`
  `1.1.2+97b495baa81a`.
  - Mudaram de saída os casos `github_token:pos:1`, `borda:sec004_contexto_url` e `borda:sec004b_url_proprio`: o
    `@host/caminho` depois de `x-access-token:[REDACTED:senha]` vira `@[REDACTED:segredo]`.
  - Entraram 6 casos novos `borda:sec004b_aninhado_*`: `url`, `url_usuario`, `json`, `xml`, `header` e `token`.
  - Os 17 `sec004b_*` da 1.1.1 continuam.
- `regressao.jsonl`: P-R023 a P-R032, todos positivos (`marcador_forjado`). O N-R007 da 1.1.1 **saiu**: o host deixou
  de ser preservado.
- Diferença 1.1.1 → 1.1.2 sobre as 483 entradas de corpus, regressão e conformidade: **7 casos**. São os 3 vetores
  acima, o P-010 do corpus (mesmo formato `x-access-token`) e os 3 positivos novos.
- Exemplos rápidos, com entrada → saída:
  - `password=https://u:[REDACTED:x]@S` →
    `password=[REDACTED:segredo][REDACTED:x][REDACTED:segredo][REDACTED:segredo]`. Na 1.ª passada fica
    `…[REDACTED:x]@[REDACTED:segredo]`; na 2.ª, o `@` deixa de estar no `keep` de alguém e também é mascarado;
  - `git clone https://x-access-token:[REDACTED:senha]@github.example.test/o/r.git` →
    `git clone https://x-access-token:[REDACTED:senha]@[REDACTED:segredo]`;
  - `curl -u admin:[REDACTED:x]@host.example.test` e `git clone https://ci:<token>@github…` → o host fica, porque
    não há regra mais larga por cima.

### Risco residual (vale para os dois motores)
- Um marcador forjado que corta um token **antes** do mínimo da regra de formato (`ghp_` + 10 caracteres +
  marcador, ou `Bearer` com menos de 8 caracteres antes do marcador) faz a regra não casar. Nesse caso o token só é
  pego por contexto: atribuição, palavra-chave ou entropia.
- Ficam em claro só os `CLOSERS` e o `keep`, que é o delimitador final do casamento que reivindicou (`@`, aspa). Um
  segredo partido caractere a caractere entre marcadores forjados vaza no máximo esses caracteres.
