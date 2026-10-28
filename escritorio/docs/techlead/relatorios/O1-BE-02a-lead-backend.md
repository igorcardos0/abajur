# Relatório O1-BE-02a — Núcleo de domínio (`packages/core`)
Lead: lead-backend (instância #2) | Para: techlead | Data: 2026-10-28 | STATUS: **CONCLUIDO_COM_RESSALVAS**

> **Ressalvas:**
> 1. O `rules.json` saiu da 1.0.4 para a **1.1.0** por causa dos achados SEC-003/005/018 da revisão antecipada. O Rust
>    (lead #3) precisa reproduzir **3 semânticas novas do motor**: pedido P1 em `docs/techlead/pedidos/O1-BE-02a.md`.
> 2. O `apps/web` ainda usa `assumeRedacted` e um laço de `reduceOffice`. Deixei os dois compatíveis e abri o pedido P2.
> 3. O bench de SR-062 continua abaixo da meta em dois números do motor, ambos medidos com a máquina ocupada: p95 do
>    `redactEvent` ≤ 8 KiB e MB/s em JSON muito escapado.

## Identificação final do catálogo (não muda mais depois deste relatório)

| Item | Valor |
|---|---|
| Arquivo | `packages/core/redact/rules.json`: 42 regras, `format_version` 1, `catalog_version` **1.1.0** |
| **sha256 do arquivo em disco** (`sha256sum`) | **`8b7116a3568125968f92f70eb68aa0b00b148109605ff7cd3b9165af13d51ecd`** |
| sha256 da forma canônica JCS | `5b6167a21da19d79d88ed884bbc00475fdc90a8d7effc16acd1df4bdd403a723` |
| `REDACT_VERSION` | **`1.1.0+5b6167a21da1`** |
| Vetores TS × Rust | `packages/core/src/redact/__fixtures__/conformidade.jsonl`, 293 casos, `meta.redact_version` = `1.1.0+5b6167a21da1` |

Histórico da 1.0.0 à 1.0.4 (sha, motivo e horário de cada versão): `O1-BE-02a.2-backend-dados-cache.md`.
**1.0.4 → 1.1.0** (este relatório):
- 6 regras novas: `assignment_next_line`, `xml_element`, `xml_add_key_value`, `markdown_table_cell`,
  `sql_password_literal` e `jwt_long_payload`;
- o marcador `base64_nao_examinado`.

Nenhuma regra existente mudou.

## O que foi feito

### 1. Fechamento do redact TS (subagente)
`backend-dados-cache`, **modelo opus**, em primeiro plano, briefing `docs/techlead/tarefas/O1-BE-02a.2r-backend-dados-cache.md`.
Fechou a 1.0.4 (SEC-017):
- `entropy_near_keyword` passou a aceitar até 3 palavras de até 9 caracteres;
- o recheck dá `safe`;
- o recheck roda com backend `pure`, porque o JAR do recheck está corrompido;
- o gate de tempo usa o CPU da thread;
- o relatório tem a paridade com o Rust.

Revisei a entrega e ela foi superada pela 1.1.0 abaixo. O relatório dele continua valendo para a história e para a
paridade-base.

### 2. `balloonFor` ligado ao `deriveAgentView`
- `AgentView.phrase = { scene: balloonFor(balloon, 28), panel: balloonFor(balloon, 60) }`, com o tipo `AgentPhrase`
  exportado (`office-state/derive.ts`, `types.ts`).
- `office-state/secrets.test.ts`: os **120 positivos** (corpus + regressão) passam pelo caminho do hook
  (`redactNormalizedEvent` → `NormalizedEventSchema`). São 1 680 eventos de 14 kinds, com o segredo em `target` e
  `payload`. O resultado é reduzido e derivado em 13 instantes.
  - **0 ocorrências de qualquer trecho secreto** no estado, no snapshot, nas `SessionView`/`AgentView` e nas frases.
    São 9,9 M caracteres inspecionados.
  - Há um controle negativo: sem redact, vaza. Também há um teste de `phrase` igual a `balloonFor`.
  - Achado de projeto, já documentado no teste: o `balloonFor` não detecta segredos. Com `target` cru, ele mostra o
    basename (Read/Write) ou um token do comando. A garantia vem do `target` mascarado, que é o único que o reducer
    recebe; desde o SEC-009 isso é imposto em tempo de execução.

### 3. Achados da revisão O3 antecipada no meu escopo (corrigidos por mim, CORRECAO)

| Achado | Correção | Teste que reproduz |
|---|---|---|
| **SEC-003** (YAML, XML, SQL, Markdown e CRLF em claro) | 5 regras novas, com prefixo literal e quantificadores limitados. O valor do YAML não pode terminar em `:`, para não pegar chave aninhada | `redact/security-review.test.ts` (10 formas, senhas de 8 a 19 caracteres, estrutura do YAML preservada) + P-R005..P-R014 e N-R004..N-R006 em `regressao.jsonl` |
| **SEC-004** (marcador forjado) | Se a máscara se sobrepõe **só** a marcadores, mascaram-se os pedaços livres: sempre o anterior ao marcador, e o posterior quando começa com `[A-Za-z0-9_-]`. O `@host/...` depois de um userinfo mascarado continua visível | `security-review.test.ts` + P-R015..P-R017 |
| **SEC-005** (base64 desiste depois de 64 ou de 16 KiB) | Acima de `max_sequences`, uma sequência imprimível vira `[REDACTED:base64_nao_examinado]`. Um blob de mais de 16 KiB sem acerto também é mascarado inteiro. Hashes e binários continuam intactos | `security-review.test.ts` (10, 64, 70, 200 e 1 000 blobs; blob longo) + P-R018..P-R020 |
| **SEC-006** (reducer superlinear) | Lote transitório (`office-state/transient.ts`), usado por `reduceMany`, `reduceAll`, `buildSeekIndex` e `seek`. Índice de lote por sessão (nome, heap de instâncias livres, quem está sentado e quem espera permissão). `Set` para as listas distintas e para as folhas do dedup. O formato JSON do estado não mudou | `office-state/cardinality.test.ts`: orçamentos, crescimento, equivalência com o caminho copy-on-write nas 3 fixtures e em 6 streams, property de 400 streams aleatórios (semente 20261028), entrada não mutada, checkpoints intactos. Bench em `office-state.bench.ts` |
| **SEC-009** (`RedactedEvent` forjável) | `src/redacted.ts`: `WeakSet` privada. Só `redactNormalizedEvent` (evento congelado) e `trustRedacted` (`@escritorio/core/trusted`, cópia congelada) registram eventos. O reducer e as métricas passam todo evento por `verifiedEvent`, e um evento não verificado perde `target` e `payload`. O lint do core proíbe cast para `RedactedEvent` e o uso de `assumeRedacted`/`trustRedacted` em código de produção | `src/redacted.test.ts` (cast não verifica, estado/visões/métricas sem o texto, controle, congelamento, entrada principal sem registrador) |
| **SEC-017** (recheck) | 1.0.4 (subagente), e o teste passou a usar **3 sementes** (20261028, 1, 42) | `redos.test.ts`: **207/207 safe** |
| **SEC-018** (JWT > 8 KiB, Bearer > 1 024) | Regra `jwt_long_payload` e **cauda de token** nas regras de kind `jwt`/`header`: a máscara se estende sobre `[A-Za-z0-9+/=_.~-]`. A propagação procura o valor casado e reaplica a cauda. Um valor de mais de 4 096 unidades não é propagado | `security-review.test.ts` + P-R021/P-R022 |

Antes da correção, com a PoC de cardinalidade (`seguranca-codigo/poc/reducer-cardinality.mjs`, sessão anterior):
- 4 000 agentes levavam 13–39 s;
- 16 000 Read, 2,4–5,2 s;
- 4 000 sessões, 3,5–7,1 s.

Depois:
- 4 000 agentes: **20–85 ms**;
- 16 000 Read: **36–101 ms**;
- 4 000 sessões: **14–45 ms**;
- 4 000 execuções do mesmo agente: **38–71 ms**;
- 4 000 agentes esperando permissão + avisos: **34–155 ms**;
- 4 000 colisões de dedup: **0,7–1,4 ms**.

Os orçamentos do achado são 500, 300, 500 e 200 ms. As faixas mostram a variação entre a execução isolada e a
execução com a suíte em paralelo.

Outras correções que a revisão pediu de mim:
- `SpanSet` com mapa de dono por posição, porque `overlapping`/`extend` eram lineares na lista;
- `test:coverage` deixa o ReDoS para o `test` e pula os testes de orçamento de tempo, porque eles não fazem sentido
  sob a instrumentação V8 (`vitest.config.ts`, `CORE_COVERAGE_RUN`).

## Verificação (comandos rodados por mim, Vitest `--maxWorkers=4`)

| Comando | Resultado |
|---|---|
| `pnpm --filter @escritorio/core lint` | exit 0 (`--max-warnings 0`) |
| `pnpm --filter @escritorio/core typecheck` | exit 0 |
| `pnpm --filter @escritorio/core test -- --maxWorkers=4` | **21 arquivos, 731/731**, 538 s (o recheck com 3 sementes leva ~7 min) |
| `pnpm --filter @escritorio/core test:coverage -- --maxWorkers=4` | 20 arquivos, 686 passam e 1 é pulado de propósito. Total: Stmts 98,13 %, Branch 90,98 %, Funcs 98,69 %, Lines 99,06 %. **office-state: 98,57 / 92,88 / 99,35 / 99,29**, acima do limiar de 90 %. redact: 97,44 / 87,71 / 97,65 / 98,79 |
| `pnpm --filter @escritorio/core bench -- --maxWorkers=4` | exit 0 (números abaixo) |

**Corpus (SR-068), `corpus.test.ts`** sobre 135 casos do corpus + 28 da regressão (120 positivos, 43 negativos):

| Métrica | Valor |
|---|---|
| Recall por trecho | **170/170 (100 %)**, sendo **146/146 do corpus**, com P-065 (continuação) e P-094 (base64) mascarados, e 24/24 da regressão |
| Falso positivo | **0/43**; identificadores: 0 |
| Preservação | 100 % |
| Idempotência | 100 % |
| JSON válido | 100 % |

**Property:** 0 vazamentos em todos os tipos, exceto `token_opaco_perto_de_palavra_chave`, com 66 em 10 862 (0,61 %).
Isso fica dentro do `maxLeakRate` do complemento de entropia, cuja meta de recall é ≥ 99 %.

**Fuzz:** 200 000 mutações em 21 s, sem falha fechada. 1, 4 e 8 MiB levam 126, 429 e 1 763 ms; 9 MiB falha fechado.

**ReDoS (SR-071):**
- recheck: **207/207 safe** (69 regex × 3 sementes);
- adversarial de 1 MiB por regra: pior 27,5 ms CPU (`stripe_key`), ≤ 50 ms;
- denso: pior 62,5 ms (`assignment_double_quoted` / `entropy_near_keyword`);
- engine completo: **156 ms** na suíte cheia e 93 ms isolado, ≤ 200 ms.

**Bench SR-062** (máquina compartilhada):

| Medida | Valor | Meta | |
|---|---|---|---|
| `redactEvent` ≤ 8 KiB | p95 1,64 ms | ≤ 1 ms | **ressalva** |
| 1 MiB de texto comum | 19,4 MB/s | ≥ 20 | **ressalva** |
| 1 MiB de JSON de fixture | 5,6 MB/s | ≥ 20 | **ressalva** |
| Pior caso adversarial de 1 MiB | 101 ms | ≤ 200 ms | ok |
| Eventos de 4 KiB | 2 339/s | ≥ 2 000 | ok |

A causa está no motor (pré-filtro, `url_userinfo`, base64), não no catálogo. O subagente já tinha medido o mesmo com
a 1.0.4: p95 de 1,25 ms. Sugiro uma tarefa curta de otimização, medida com a máquina livre.

**office-state** (21 664 eventos, i5-13420H):

| Medida | Valor |
|---|---|
| `reduceAll` | p50 165 ms / p95 201 ms. Antes: 109–251 ms, o mesmo nível |
| `buildSeekIndex` | p50 116 ms |
| **seek** | **p50 1,19 ms / p95 3,29 ms** (RNF-05: ≤ 200 ms; antes, p95 ~8 ms) |
| `deriveSessionView` | p95 0,75 ms |
| Cardinalidade (4 000 agentes / 16 000 Read / 4 000 sessões) | p95 54 / 143 / 56 ms |

**Consumidores:** `apps/web` roda `src/lib/scene`, `src/lib/fixtures` e `src/components/metrics` com 146/149 passando.
As 2 falhas são de `settings.test.ts`, sem relação com o core: hooks e som, trabalho em andamento de outro lead. O
`tsc` do web não roda hoje por erro de sintaxe em `hosted-script.ts` e `source-rules.test.ts`, que também são de
outro lead.

## Modelos dos subagentes
- `backend-dados-cache`: **opus** (retomada O1-BE-02a.2r; crítico de segurança e algoritmo).
- Nas sessões anteriores desta tarefa: `backend-api` (reducer, O1-BE-02a.1) e `backend-async-integracoes` (balão e
  métricas, O1-BE-02a.3), conforme os relatórios deles.
- Revisão e correções: eu, no meu próprio modelo.

## Arquivos (todos em `packages/core/**`, exceto os de `docs/techlead`)
- **Novos:**
  - `src/redacted.ts`, `src/trusted.ts`, `src/redacted.test.ts`;
  - `src/office-state/transient.ts`, `cardinality.test.ts`, `secrets.test.ts`;
  - `src/redact/security-review.test.ts`.
- **Alterados:**
  - raiz do pacote: `redact/rules.json`, `package.json` (export `./trusted`), `eslint.config.mjs`, `vitest.config.ts`;
  - `src/`: `ports.ts`, `index.ts`, `metrics/index.ts`;
  - `src/office-state/`: `reducer.ts`, `dedup.ts`, `snapshot.ts`, `derive.ts`, `types.ts`, `index.ts`,
    `office-state.bench.ts`, `README.md`;
  - `src/redact/`: `engine.ts`, `views.ts`, `index.ts`, `README.md`, `conformance.test.ts`, `redos.test.ts`,
    `rules.test.ts`, `fuzz.test.ts`, `__fixtures__/conformidade.jsonl`, `__fixtures__/regressao.jsonl`.
- **Docs:**
  - `docs/techlead/tarefas/O1-BE-02a.2r-backend-dados-cache.md`;
  - `docs/techlead/pedidos/O1-BE-02a.md`;
  - este relatório.

## Pedidos (`docs/techlead/pedidos/O1-BE-02a.md`)
- **P1, lead-backend #3 (Rust):** embutir a 1.1.0 e reproduzir:
  - o recorte em volta de marcador (SEC-004);
  - o base64 não examinado (SEC-005);
  - a cauda de token em `jwt`/`header` e a propagação até 4 096 (SEC-018).

  Conferência: 293 vetores e os 21 casos novos de regressão.
- **P2, lead-frontend:** migrar para `trustRedacted` (`@escritorio/core/trusted`) e para `reduceMany` em
  `store.ts:237/278`, e usar `AgentView.phrase`. Depois disso, retiro `assumeRedacted` da entrada principal.
- **P3, contratos:** marcar o evento do IPC como `RedactedEvent`. Formato v1 do `redact-regras.md`: o marcador novo,
  as 3 semânticas e a regra do recheck com 3 sementes.

## Riscos e pendências
- Até o Rust implementar a P1, hook e ingestor divergem nos casos SEC-004/005/018. O ingestor (TS) mascara mais, então
  a falha é para o lado seguro, mas os segredos desses casos chegam ao spool em claro.
- `assumeRedacted` continua na entrada principal: é uma fronteira nomeada, mas qualquer código pode chamá-la. O cast,
  que era o vetor do SEC-009, já não engana o reducer nem as métricas.
- O `reduceOffice` evento a evento (o laço do web) continua O(A+S) por evento; o lote resolve isso (P2).
- SEC-004: um segredo partido caractere a caractere entre marcadores forjados vaza só os caracteres de pontuação de
  fechamento. Considero o risco aceitável e deixei documentado.
- O `redos.test.ts` leva ~7 min por causa das 3 sementes no backend `pure`. O JAR corrompido do recheck fica para o
  lead-infra decidir se reinstala.
