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
Origem: revisão de segurança automática do commit 5764dcb (achado MÉDIO), corrigida na O1-BE-02a-CORR-01
(lead-backend #9, relatório `docs/techlead/relatorios/O1-BE-02a-CORR-01-lead-backend.md`). **Substitui o item 1 da P1.**

- **Identificação:** `rules.json` com `catalog_version` **1.1.1** (só essa linha mudou; nenhuma regra mudou).
  `REDACT_VERSION = 1.1.1+dc51480e847e`. sha256 do arquivo em disco
  `22d5dbb645b00550c3d341f2bc8921c22d4ca19cf2d775badd2fc3effd7377bc`. O `build.rs` pega a versão sozinho.
- **Por que não "pela posição ou pela passada":** o hook mascara e o ingestor mascara de novo, e SR-056 exige
  `redact(redact(x)) === redact(x)`. Isso só vale se a passada for **função pura do texto**. Na segunda chamada, um
  marcador nosso é indistinguível de um forjado. Com a isenção presa à passada, `git clone
  https://x-access-token:ghs_…@github.example.test/o/r.git` dá `…:[REDACTED:senha]@github…` na 1.ª chamada e
  `…:[REDACTED:senha][REDACTED:segredo]` na 2.ª. Por isso a regra abaixo não depende da origem do marcador.

### Regra exata (todas as posições em unidades UTF-16 do texto original da passada)
Definições:
- `CLOSERS` = espaço, tab, CR, LF e `,` `;` `.` `:` `)` `]` `}` `>` `'` `"` (igual à 1.1.0).
- Um marcador protegido (achado por `markerRe` no início da passada) é **livre** até ser **reivindicado**. Marcadores
  reivindicados continuam com tipo vazio (nunca são reescritos na saída), mas passam a contar como um trecho aceito
  comum: bloqueiam qualquer casamento que se sobreponha a eles e nunca crescem nem são substituídos (`grows`).
- `freePieces(a, b, M)`, com `M` = trechos que se sobrepõem a `[a, b)` em ordem de início: `at = a`; para cada `m`,
  pedaço `[at, min(m.start, b))` e depois `at = max(at, m.end)`; por fim o pedaço `[at, b)`. Ficam só os pedaços
  não vazios que **não** são feitos só de `CLOSERS`.

1. **Reivindicação (passo 4, antes dos pós-filtros).** Para cada casamento de regra `R` na visão `V`, mapeado para
   `[a, b)` no original, quando algum trecho aceito se sobrepõe a ele:
   - seja `M` a lista dos trechos sobrepostos. Se **todos** são marcadores livres e `freePieces(a, b, M)` é vazio,
     todos os `M` passam a reivindicados (`markerClaimed += |M|`). Também se guarda uma **âncora**
     `(V, fim do grupo na visão, R.marker_type)` para o passo 5. O casamento é descartado, sem rodar os pós-filtros;
   - senão, segue a regra antiga: o casamento continua só se cada trecho sobreposto for um marcador livre, ou da
     mesma regra em outra visão. Um reivindicado nunca deixa continuar.
   - Só casamentos de regra (passo 4) reivindicam. Segredos conhecidos, propagação, continuação e base64 nunca
     reivindicam.
2. **Recorte (todo `accept`).** Se a máscara não entra e **todos** os trechos sobrepostos são marcadores livres,
   cada pedaço de `freePieces(span.start, span.end, M)` vira um trecho próprio, do mesmo tipo e da mesma regra, em
   ordem. Cada um soma 1 em `markerClipped` e é registrado como detecção na visão crua, sem cauda, quando a visão
   crua é o texto da passada. **Não existe mais** a isenção do pedaço que começa fora de `[A-Za-z0-9_-]` nem o
   tratamento especial do primeiro pedaço.
3. **Cauda através do marcador (regras `jwt`/`header`, fora da passada final de JSON).** A ordem é esta:
   - depois do `extend` da SEC-018, registra-se a detecção principal, como antes;
   - em seguida, com `pos` = fim da cauda, repete-se enquanto um marcador **livre** começar exatamente em `pos`:
     - `to` = `m.end` avançado sobre caracteres de cauda `[A-Za-z0-9+/=_.~-]`, parando na primeira posição já
       coberta;
     - `to == m.end` → `pos = m.end` e repete (marcadores colados);
     - `[m.end, to)` só de `CLOSERS` → o pedaço fica sem máscara; se um marcador livre começa em `to`, `pos = to` e
       repete, senão para;
     - senão `[m.end, to)` vira trecho (`markerClipped++`), registrado como detecção crua sem cauda, e `pos = to`.
4. **Continuação (passo 5).** Primeiro as âncoras, na ordem em que foram criadas; depois as detecções, como antes,
   com a lista crescendo durante a iteração. A lógica de cada uma não mudou.

### Vetores
- `packages/core/src/redact/__fixtures__/conformidade.jsonl`: **310 casos**, `meta.redact_version`
  `1.1.1+dc51480e847e`. Os 293 casos anteriores têm saída **idêntica** à da 1.1.0; entram 17 novos, `borda:sec004b_*`:
  - `pontuacao_depois`, `valor_comeca_no_marcador` e `dois_marcadores`: recorte em atribuição;
  - `url_meio`, `url_reivindicado` e `url_proprio`: `url_userinfo` e reivindicação;
  - `bearer_cauda`, `bearer_cauda_varios`, `bearer_ponto_final`, `bearer_ponto_entre`, `api_key_barra` e `cookie`:
    `header` e cauda;
  - `jwt_assinatura`: `jwt`;
  - `json` e `json_pem_escape`;
  - `continuacao` e `continuacao_docker`: âncora.
- `regressao.jsonl`: P-R023 a P-R029 (positivos, `marcador_forjado`) e N-R007 (negativo: o `@host/caminho` depois
  de `[REDACTED:senha]` fica). Para o `tests/corpus.rs`.
- Mudança visível no corpus: só o **P-041**. `"private_key": "[REDACTED:chave_privada]\n"` passa a
  `"[REDACTED:chave_privada][REDACTED:segredo]"`, porque o `\n` escapado deixou de ser isento. O caso continua
  com recall e preservação.
- Exemplos rápidos, com entrada → saída:
  - `password=A[REDACTED:x]!B` → `password=[REDACTED:segredo][REDACTED:x][REDACTED:segredo]`;
  - `Authorization: Bearer <≥8>[REDACTED:x].[REDACTED:y]B next` →
    `Authorization: Bearer [REDACTED:bearer][REDACTED:x].[REDACTED:y][REDACTED:bearer] next`;
  - `curl -u admin:[REDACTED:x]@host.example.test` → sem mudança (o `cli_user_password` reivindica);
  - `password=[REDACTED:x]\n    <token de continuação>` → o token vira `[REDACTED:segredo]`.

### Risco residual (vale para os dois motores)
Um marcador forjado que corta um token **antes** do mínimo da regra de formato (`ghp_` + 10 caracteres +
marcador + resto, `Bearer` com menos de 8 caracteres antes do marcador) faz a regra não casar. Nesse caso o token
só é pego por uma regra de contexto: atribuição, `Bearer` com palavra-chave ou entropia. Fechar isso exigiria uma
visão "sem marcadores", com risco alto de falso positivo nas saídas do próprio hook. Fica documentado.
