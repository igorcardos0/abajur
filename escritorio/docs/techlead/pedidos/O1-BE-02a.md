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
