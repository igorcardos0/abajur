# Ingestão, leitura e reprocesso do histórico (SQLite)

| Versão | Data | Dono | Código |
|---|---|---|---|
| 1.0 (O1-DA-01.2) | 2026-10-28 | dados-pipelines (lead-dados) | `packages/db/src/{ingest,repos,reprocess}/**`, `packages/db/bench/{load-db,ingest,replay,pipelines-common}.ts` |

"Pipeline" neste produto é o caminho **evento normalizado → banco → leitura/replay**, dentro de um único processo com SQLite (ADR-005). Não há CDC, fila, Dagster nem warehouse externo: o `redact` já rodou antes (hook e ingestor), o modelo está em [`modelo.md`](modelo.md) e as métricas em [`metricas.md`](metricas.md)/[`qualidade.md`](qualidade.md).

**Padrão escolhido: lote por transação (batch incremental), sem streaming.** O ingestor do app (O2-BE-03) lê o spool com checkpoint, acumula eventos e chama `ingestBatch` por lote. Motivos: um só escritor local, RNF-02 pede ≤ 1 s do evento à tela (um lote de 500 fecha em 154 ms de mediana e 284 ms de p95, §9.1), e a idempotência por `event_id`/`dedup_key` torna seguro reenviar qualquer trecho do spool (backfill = reenviar). CDC/Kafka/streaming não se aplicam: não há banco de origem a observar nem consumidor externo.

## 1. Fluxo

```mermaid
flowchart LR
    H["hook nativo<br/>(spool JSONL)"] --> N["normalize<br/>(contracts)"]
    S["SDK (sessão hospedada)"] --> N
    T["transcript"] --> N
    A["app: user_action"] --> R
    N --> R["redact<br/>(core)"]
    R --> Q["buffer do ingestor<br/>≤ 500 eventos ou ≤ 200 ms"]
    Q -->|ingestBatch| W[("SQLite WAL<br/>events + event_payloads<br/>sessions · agents · projects")]
    W --> L["repos: timeline · replay · seek"]
    W --> M["refresh de agregados<br/>(sessões dirty)"]
    P["reprocessRedaction<br/>(REDACT_VERSION mudou)"] --> W
    D["deleteProject"] --> W
```

```mermaid
sequenceDiagram
    participant I as ingestor (worker)
    participant DB as ingestBatch
    participant S as SQLite (WAL)
    I->>DB: events[] (validados e mascarados)
    DB->>S: BEGIN IMMEDIATE (lock de escrita)
    DB->>S: PRAGMA data_version (cache ainda vale?)
    loop cada evento
        DB->>DB: resolve projeto / sessão / agente / redact (cache por handle)
        DB->>S: INSERT events ... ON CONFLICT DO NOTHING
        alt inserido
            DB->>S: INSERT event_payloads (+ user_actions)
            DB->>DB: acumula efeitos da sessão (min/max, status, first_prompt...)
        else duplicado
            DB->>S: SELECT 1 WHERE event_id (qual identidade colidiu?)
        end
    end
    DB->>S: por sessão tocada: UPDATE agents, DELETE snapshots tardios, UPDATE sessions (dirty), UPDATE projects
    DB->>S: COMMIT
    DB-->>I: IngestResult (received, inserted, duplicate_*, sessions_touched, ...)
```

## 2. Garantias de `ingestBatch`

| Garantia | Como | Provada por (`ingest-batch.test.ts`) |
|---|---|---|
| **Só evento mascarado (SR-129, SEC-041)** | o parâmetro é `readonly RedactedEvent[]` de `@escritorio/core`: um `NormalizedEvent` cru não compila. Em tempo de execução, `isRedacted` (registro do `core`) é conferido para o lote inteiro **antes** de abrir a transação; um evento sem marca dá `IngestError('NOT_REDACTED')` com o índice, sem escrever nada e sem conteúdo na mensagem. Testes e bancos usam `trustRedacted(e, 'fixture')`. | `hardening.test.ts`: `SR-129` |
| **Idempotência** | `INSERT ... ON CONFLICT DO NOTHING` nas duas únicas (`event_id`, `dedup_key`). O mesmo lote 2x, 5x ou em pedaços que se sobrepõem deixa o banco idêntico (digest de todas as tabelas). | `the same batch 2x and 5x ...`, `overlapping batches ...` |
| **Deduplicação entre origens (REC-07)** | `dedupKey(e)` do contrato: `PreToolUse` do hook e `tool_start` do SDK/transcript do mesmo `tool_use_id` valem um evento; `usage` por `message_id`; `agent_start` hook + `task_started` SDK; `session_start` do SDK repetido a cada turno. **O primeiro que chega vale**; o resto é contado (`duplicate_event_id` quando o mesmo evento foi reenviado, `duplicate_dedup_key` quando é outra origem do mesmo fato). | `deduplication across sources`, fixtures |
| **Atomicidade** | um lote = uma transação `BEGIN IMMEDIATE`. Qualquer erro desfaz o lote inteiro e vira `IngestError` com `index` do evento culpado; nunca fica transação aberta nem cache sujo. | `a poison event ... rolls the whole batch back` |
| **Sem efeito de duplicata** | contadores, `started_ms`/`last_event_ms`, agentes, `first_prompt`, `origin`, `status`, snapshots e `agg_state = 'dirty'` só mudam por evento **realmente inserido**. Um duplicado não cria agente, sessão nem projeto. | `a duplicate creates no agent, no session and no project` |
| **Independência da ordem de chegada** | os efeitos usam mín./máx. e regras por `ts`, não "o último que chegou" (os `CHECK`s `last_event_ms >= started_ms` e `last_ms >= first_ms` exigem). Embaralhar a chegada dá as mesmas linhas, a mesma ordem de leitura `(ts_ms, seq)` e a mesma sessão (exceto `seq` e, em empate de milissegundo, a ordem entre eles). | `a shuffled arrival ...`, `... tie on the millisecond` |
| **Reinício no meio (RNF-03)** | 5 sessões intercaladas, banco fechado e reaberto no meio, último lote reenviado, lote antigo reenviado depois: 0 perda, 0 duplicata, `integrity_check ok`, `foreign_key_check` vazio. | `RNF-03 (5 sessions, restart ...)` |
| **Crash no meio de um lote** | SQLite em WAL: o lote não confirmado some inteiro no recovery; os confirmados ficam. Com `synchronous = NORMAL`, uma queda de energia (não do processo) pode perder as **últimas transações confirmadas** — nunca corrompe. Por isso o spool só é descartado/avançado depois que o ingestor confia no lote (`checkpoint` do spool é do ingestor) e reenviar é seguro. | modelo.md §2 |
| **Escritor concorrente** | `BUSY` após o `busy_timeout` (5 s) vira `IngestError('BUSY')`, sem escrever nada: tente de novo com espera. WAL: leitores em outras conexões leem enquanto o ingestor escreve. | `SQLITE_BUSY ... typed BUSY`, `WAL: a reader ...`, bench com leitor |

### 2.1 O que cada evento inserido muda na sessão

| Coluna | Regra |
|---|---|
| `event_count` | `+ n` inseridos |
| `started_ms`, `last_event_ms`, `projects.last_event_ms` | `min` / `max` dos `ts` inseridos |
| `agents.first_ms`, `last_ms` | `min` / `max` por agente; `agents.agent_type` = primeiro valor que aparece (`COALESCE`); thread principal = `agent_id ''` |
| `sessions.first_prompt` | o `prompt` **mais antigo por `(ts, chegada)`** da thread principal cujo `payload.prompt` é texto não vazio, cortado em **200 caracteres** (pontos de código, sem partir par substituto). Um prompt que chega depois mas é mais antigo substitui (releitura das linhas do banco). Prompt de subagente, vazio ou não texto é ignorado. |
| `origin` | vira `hosted` se algum evento tem `source: 'sdk'` ou é `user_action create_session`; nunca volta a `external` |
| `status` (sessão hospedada) | **SR-049 / SEC-046:** numa sessão `hosted` (já era, ou virou neste lote) só eventos com `source` `sdk` ou `app` movem o `status`. Um `session_end` do spool que cite o `session_id` de uma sessão hospedada é gravado (a marca de "não confirmado" é o próprio `events.source`), mas não muda o estado. Vale em qualquer ordem dentro do lote ou entre lotes. |
| `status` | `session_start → active`, `session_end → ended`, `user_action stop_session` com `outcome applied → stopped`; nada mais muda o status (`idle`, `waiting_user`, `stopping` são do app, `setSessionLiveState`). Entre os eventos de status do lote vale o de maior `ts`; e só vale se não for **mais antigo** que o último evento que a sessão já tinha (um `session_start` atrasado não ressuscita uma sessão encerrada). |
| `agg_state` | `'dirty'` |
| `replay_snapshots` | apaga os da sessão com `anchor_ts_ms >` (menor `ts` inserido na sessão neste lote) — ver §3 |

Sessão e projeto novos nascem do primeiro evento: projeto por `projectKey(project_dir)` (id `UUIDv7`, gerador injetável), sessão `external`/`active`. A sessão fica no projeto do **primeiro** evento que a criou; um `project_dir` diferente depois é ignorado.

## 3. Snapshots do replay: semântica e invalidação

Decisão do techlead, registrada aqui e no código (`repos/snapshots.ts`):

- `ReplaySnapshot.seq` = `events.seq` do **último evento aplicado** ao `state`; `ts` é o instante desse evento.
- A **ordem canônica** de leitura continua `(ts_ms, seq)`. Retomar de um snapshot aplica os eventos com `(ts_ms, seq) > (âncora.ts_ms, âncora.seq)`, nessa ordem (`readEventsAfter`).
- No caso normal (eventos chegam em ordem de `ts`) isso é **idêntico** a `seq > snapshot.seq`.
- Evento tardio (transcript, por exemplo) com `ts_ms` menor que o `anchor_ts_ms` de um snapshot faria dele um prefixo errado. `ingestBatch` **apaga** esses snapshots (`anchor_ts_ms > ts_ms` do evento, na mesma transação). Evento em ordem, ou no mesmo milissegundo da âncora (ele ordena **depois** dela, `seq` maior), não apaga nada. Logo, **todo snapshot guardado é um prefixo válido da sessão em ordem canônica**; o app regrava os que foram apagados quando quiser.
- `saveSnapshot` aceita `expectedPrefixCount`: quantos eventos até a âncora o estado cobre. Se o banco já tem outro número (chegou evento tardio enquanto o estado era montado), responde `STALE_STATE`; a checagem e a escrita acontecem sob o lock de escrita, atômicas em relação ao ingestor.
- O `state` é um objeto JSON opaco, guardado comprimido (`enc 1`, sem o dicionário dos eventos). Estado de ~50 KB compacta para ~12 KB.
- Reprocesso (REC-23) também apaga os snapshots das sessões que mudaram (o estado pode conter o texto antigo).

Seek = `getSnapshotAtOrBefore(sessão, t)` (1 busca no índice `idx_replay_snapshots_anchor`) + `readEventsAfter(afterTsMs: snap.ts, afterSeq: snap.seq, untilTsMs: t)`. Sem snapshot: `afterTsMs: -1, afterSeq: 0`. Testado: para 200 instantes (aleatórios e exatamente em tempos de eventos), `snapshot + delta` reproduz o mesmo conjunto de eventos que ler do começo, também depois de uma invalidação.

## 4. Leitura

| Função | Contrato |
|---|---|
| `readTimelinePage(db, {sessionId, from?, to?, kinds?, agentId?, cursor?, limit?, withPayload?})` | `{items, nextCursor}`, ordem `(ts_ms, seq)`, **keyset** `(ts_ms, seq) > (?, ?)`. `limit` 1..200 (padrão 50, acima de 200 vira 200). `from`/`to` inclusivos, ISO ou ms. `agentId: null` = thread principal; `kinds: []` = vazio. |
| `iterateTimeline(db, {...mesmos filtros, chunkSize?})` | generator; mesma sequência que paginar; não acumula páginas; valida os argumentos e a sessão **na chamada**, não no primeiro `next()`. |
| `countEvents`, `loadReplay(db, sessionId, {untilTs?, withPayload?, snapshots?})` | `loadReplay` = todos os eventos em ordem + índice dos snapshots (sem estado; o estado vem de `getSnapshotAtOrBefore`). |
| `withPayload: false` (timeline, iterate, replay, `readEventsAfter`) | não lê nem decodifica `event_payloads`; os eventos voltam com **`payload: {}`** (continuam válidos em `NormalizedEventSchema`). Decodificar 20 mil payloads custa ~0,8 s; use para telas que só precisam do esqueleto. |
| `listUserActions(db, {sessionId, cursor?, limit?})` | trilha RF-21: `eventId, ts, agentId, action, outcome, confirmation, contentSha256`. Nunca `payload` nem `target`. |

**Cursor.** String opaca `[A-Za-z0-9_-]{1,512}` (o `CursorSchema` do IPC): base64url de `<tag><a>.<b>`, a tag diz qual listagem a emitiu (um cursor de `listSessions` não vale na linha do tempo). Cursor malformado, forjado ou de outra listagem → `RepoError('INVALID_CURSOR')`. Eventos com o mesmo `ts_ms` não repetem nem pulam (teste com 50 eventos no mesmo milissegundo, páginas de 7). Um cursor sobrevive à ingestão em andamento: eventos novos mais adiante aparecem; um evento tardio que ordena **antes** do cursor não é entregue por aquela caminhada (uma nova lê tudo).

**Sessões.** `listSessions` ordena por `last_event_ms DESC, id` (índice, sem sort), `title = COALESCE(title, first_prompt)`. `activeAgents` = agentes da sessão com `agent_start` e **sem** `agent_end` no banco, e `0` se a sessão está `stopped`/`ended`. É respondido por duas buscas no índice único de `dedup_key` por agente (`agent|<sessão>|<agente>|agent_start` / `...|agent_end`, a chave do contrato), sem varrer `events`. A thread principal não conta; um agente que só aparece como `agent_id` de outros eventos (sem `agent_start`) também não. `registerSession` cria sessão e projeto de uma sessão hospedada antes do primeiro evento (idempotente); `setSessionLiveState` grava `status`/`needsAttention`/`title` sem tocar nos agregados.

**Planos.** `plans.test.ts` confere o `EXPLAIN QUERY PLAN` das consultas quentes (página, filtro por agente, seek, trilha, `listSessions`, lookups da ingestão) **antes e depois de `ANALYZE`** (o `close()` roda `PRAGMA optimize`): nenhuma varre `events`; só a trilha de `user_actions` muda de plano (depois do `ANALYZE` o planejador começa pela tabela pequena `user_actions`, o que é mais barato).

## 5. Reprocesso por `REDACT_VERSION` (REC-23)

`reprocessRedaction(db, { currentVersion, redact, batchSize?, onProgress?, shouldStop?, vacuum? })`. `packages/db` **não importa o core**: o app passa a função `redact({target, payload, redactVersion, currentVersion}) => {target, payload}` (`redactVersion` = a versão com que o conteúdo foi mascarado antes; `currentVersion` = a que se quer aplicar; o `payload` entregue é um objeto novo, pode ser alterado).

Algoritmo:

1. `countPendingRedaction(db, currentVersion)` soma, por versão antiga, `SELECT count(*) FROM events WHERE redact_ref = ?` (índice coberto; ~5 ms com 200 mil eventos, ~130 ms com 5 milhões; só para barra de progresso). `pendingRedactionByVersion(db, currentVersion)` devolve o mesmo por versão (`[{ version, events }]`, só as que ainda têm eventos) para o app mostrar "N eventos com regras antigas" e decidir quando reprocessar.
2. Para cada versão antiga, da mais velha à mais nova, lê lotes `WHERE redact_ref = :v AND seq > :after ORDER BY seq LIMIT :n` (`idx_events_redact`, sem sort). A consulta usa `INDEXED BY idx_events_redact`: sem isso, depois do `ANALYZE` o planejador passa a percorrer o `rowid` e filtrar (teste `the batch query uses idx_events_redact ... before and after ANALYZE`).
3. **Fora do lock**: decodifica o payload e chama `redact` evento a evento. **Em uma transação `IMMEDIATE` por lote**: `UPDATE events SET target, redact_ref` com *compare-and-set* em `redact_ref` (se outro processo apagou ou já reprocessou, conta `gone`), regrava o payload só se mudou, e para as sessões que **mudaram** de fato: `agg_state = 'dirty'`, apaga os `replay_snapshots` e, se mudou o prompt da thread principal, recalcula `first_prompt` (a partir do prompt mais antigo; autoritativo).
4. `secure_delete = ON` durante toda a execução (restaurado no fim, mesmo com erro). No fim: `wal_checkpoint(TRUNCATE)` com tentativas (leitor abre a porta do WAL); `vacuum: 'incremental' | 'full'` opcional.

Propriedades:

- **Retomável sem cursor persistido.** O que já foi reprocessado tem a versão atual, então "pendente" é só o filtro. Matar o processo entre lotes não perde nada; `shouldStop()` (checado antes de cada lote) pausa de propósito. Testado: pausa após 5 lotes, "processo novo" reabre o arquivo, termina; o banco final tem o mesmo digest da execução única.
- **Idempotente.** Sem pendência não faz nada (nem chama `redact`); rodar de novo não muda nenhum byte do banco lógico.
- **Falha de um evento não derruba o lote nem grava versão sem máscara.** Se `redact` lança erro, devolve algo que não é `{target: string|null, payload: objeto}`, ou o payload não decodifica, **o evento é pulado** (`failed++`, listado em `failures` por `eventId` e código — `REDACT_THREW`, `INVALID_OUTPUT`, `PAYLOAD_UNREADABLE` —, nunca com conteúdo nem a mensagem do erro) e **mantém a versão e o conteúdo antigos**; os demais eventos do lote são gravados. Ele continua pendente: a execução seguinte tenta de novo. Só erro do **banco** (disco cheio, I/O) desfaz o lote em andamento e lança a exceção; os lotes anteriores ficam.
- Uma máscara maior que o alvo (`[REDACTED:...]` mais longa que o texto) é cortada em 1000 caracteres para não violar `ck_events_target`.
- Roda em worker/segundo plano: é síncrona, mas segura o lock de escrita só durante cada lote (500 eventos por padrão), então o ingestor espera no máximo um lote.

**O que garante "o texto antigo não está mais nos bytes do arquivo".** Atualizar uma linha com `secure_delete = ON` zera a célula antiga; páginas liberadas são zeradas; o `-wal` é truncado no fim. O teste grava um marcador (`SEGREDO-XYZ`) em `target`, em payload pequeno (JSON puro, sem compressão), em prompt e em snapshot, confirma por varredura binária que ele está no `.db`/`-wal` antes e prova que sumiu dos dois depois.

**Limites e residual aceito (SQLite).**
1. `secure_delete` só zera o que é apagado **depois** de ligado. Páginas que **já** estavam livres, ou espaço sobrado numa página por uma divisão/fusão de B-tree feita quando a opção estava desligada, guardam bytes antigos. Por isso a conexão de ingestão liga `secure_delete = FAST` na primeira escrita (`FAST` zera onde o SQLite já está regravando a página, sem I/O extra): sem isso, a página-raiz de `events`/`event_payloads` que vira nó interno ao crescer guarda os primeiros eventos em claro para sempre (encontrado pelo teste de varredura). Bancos criados por versões sem isso, ou por outra ferramenta, podem ter resíduo; **`vacuum: 'full'` reescreve o arquivo e elimina todo resíduo** (custa ~10 s por GB e espaço livre ≈ o tamanho do banco).
2. Cópias fora do banco (backup, `VACUUM INTO`, transcript do próprio Claude Code — REC-24d) não são alcançadas.
3. A prova por varredura binária só enxerga **texto em claro**: `target`, `first_prompt`, nomes de projeto, payloads com menos de 128 bytes (JSON puro, `enc 0`). Payload comprimido (`enc 1/2`) não aparece numa busca de texto, nem antes nem depois; ele é apagado pelo mesmo mecanismo (páginas zeradas, WAL truncado), mas a ausência não é demonstrável por essa varredura.

## 6. Apagar projeto (REC-15)

`deleteProject(db, projectId, { vacuum?: 'none'|'incremental'|'full', batchSize?, onProgress? }) → DeleteStats`. **Não pede confirmação** (o app faz: `nativeConfirmation: 'always'`).

Passos: `secure_delete = ON` na conexão (restaurado); `wal_checkpoint(TRUNCATE)` e medição do arquivo; por sessão, `DELETE FROM events WHERE seq IN (SELECT seq FROM events WHERE session_ref = ? LIMIT n)` em transações curtas (5000 por padrão; `event_payloads` e `user_actions` caem por cascata) e depois a linha da sessão (cascata: agentes, snapshots, `session_aggregates`, `agent_*`, `tasks`, `waves`); a linha do projeto; `incremental_vacuum` (ou `VACUUM` completo com `temp_store = FILE` temporário, para não copiar o banco para a RAM); `wal_checkpoint(TRUNCATE)`. Devolve sessões e eventos apagados, `fileBytesBefore/After`, `bytesFreed`, `walTruncated`. Limpa os caches de ingestão do handle (e os outros handles percebem pelo `data_version`).

- **Retomável**: se parar no meio (queda, `onProgress` que lança), o projeto continua lá e chamar de novo termina.
- **Pare a ingestão do projeto antes**: eventos que chegam durante a operação recriam o projeto (com outro `project_id`).
- Testado: apaga todas as linhas de todas as tabelas do projeto, preserva o outro projeto (digest de suas linhas idêntico), o arquivo encolhe, `foreign_key_check` e `integrity_check` limpos, o marcador `SEGREDO-XYZ` (em `target`, payload, `first_prompt`, `dir` do projeto, `tool_use_id` e no estado de um snapshot) não aparece em nenhum byte do `.db` nem do `-wal`; um `DELETE` comum (controle do teste) deixa o texto no arquivo.
- Recomendação ao app: usar **`vacuum: 'full'`** no fluxo destrutivo do usuário (cumpre o REC-15 ao pé da letra e elimina resíduo anterior); `incremental` é o padrão rápido.
- **`user_action delete_project`**: quem emite é o **app**. Esta função não emite nada, porque o evento não pode ficar numa sessão que a própria exclusão apaga (a trilha do projeto apagado some com ele). Se o app quiser registrar o fato, o evento vai para uma sessão que **sobrevive** (a sessão de outro projeto ou um registro fora de `events`); a sessão do evento, se for do projeto apagado, é apagada junto. Nada a fazer aqui além de documentar.

## 7. Como o main deve chamar

```ts
// Worker de ingestão: UM handle por thread (o handle não atravessa threads).
const db = openDatabase({ path });          // WAL, synchronous NORMAL, migrações
const options = { validate: false };        // o evento já foi validado e mascarado antes
// Disco: const { level } = diskSpaceLevel(path); 'low' avisa a UI; 'critical' => { ...options, metadataOnly: true } e notifica (SR-126)

function flush(batch: readonly RedactedEvent[]): void {   // SR-129: o tipo é de @escritorio/core; evento cru não compila
  try {
    const r = ingestBatch(db, batch, options);
    // r.inserted_event_ids = o que é novo (transmita só estes para a UI);
    // r.session_ids_touched = sessões para notificar / atualizar agregados.
    // só agora avance o checkpoint do spool.
  } catch (e) {
    if (!(e instanceof IngestError)) throw e;
    switch (e.code) {
      case 'BUSY': /* esperar e repetir o mesmo lote (nada foi escrito) */ break;
      case 'REJECTED_EVENT': /* evento envenenado: bisseccione por e.index, ponha o culpado em quarentena */ break;
      case 'NOT_REDACTED': /* bug do chamador: evento sem passar pelo redact. Nada foi escrito; não repita o lote */ break;
      case 'INVALID_EVENT': /* só com validate: true; mesmo tratamento */ break;
      default: /* FAILED: pare, alerte (disco cheio, I/O), não avance o checkpoint */
    }
  }
}
```

- **Tamanho do lote:** **500 eventos ou 200 ms** (o que ocorrer primeiro). Medido (§9): 100 a 1000 eventos por lote rendem quase o mesmo por segundo de CPU; 500 fecha em 154 ms de mediana (p95 284 ms; pior lote isolado 1100,8 ms na máquina compartilhada), deixa folga para RNF-02 (≤ 1 s do evento à tela) na grande maioria dos lotes e limita o tempo que o lock fica tomado (o refresh, `deleteProject` e o reprocesso esperam esse tempo).
- **Back-pressure:** buffer limitado (ex. 10 mil eventos); se encher, pare de ler o spool (ele é a fonte de verdade).
- **Reenvio/backfill:** reenviar qualquer trecho do spool é seguro (idempotente). Um backfill é só repetir `ingestBatch` em lotes de 500 na ordem do spool; um único escritor, sem limite de concorrência a configurar.
- **Leitura:** abra outro handle (`readonly: true`) na thread que serve a UI; WAL deixa ler enquanto o ingestor escreve (testado e medido no bench).
- **Mapeamento de erros para o IPC:** `RepoError` tem `SESSION_NOT_FOUND`, `PROJECT_NOT_FOUND`, `INVALID_CURSOR`, `INVALID_ARGUMENT`, `BUSY`, ...; o main traduz para o `Problem` do `ipc.ts` (`SESSION_NOT_FOUND`, `VALIDATION_FAILED`, ...). Mensagens de erro trazem ids e nomes de campo, nunca conteúdo (SR-061).
- **LGPD:** a ingestão não copia nada além das colunas do modelo; não há log de conteúdo; `first_prompt` (≤ 200 caracteres), `target`, `payload` e `dir` são dado pessoal potencial (modelo.md §5) e só saem do banco por `readTimelinePage`/`loadReplay`, que o main mascara de novo antes do renderer (IP-08).

### Runbook curto

| Tarefa | Como |
|---|---|
| Reprocessar quando `REDACT_VERSION` mudar | no boot, `countPendingRedaction(db, REDACT_VERSION)`; se > 0, worker de segundo plano com `reprocessRedaction({ currentVersion: REDACT_VERSION, redact, shouldStop })`; no fim recomende ao usuário `vacuum: 'full'` se houver banco antigo. Falhas: `stats.failures` (ids), corrigir a regra e rodar de novo. |
| Backfill / reingestão | reenviar o spool em lotes de 500; idempotente. Para reconstruir só agregados, `markSessionsDirty` (metrics) e refresh. |
| Pausar | `shouldStop()` no reprocesso; no ingestor, parar de chamar `flush` (o spool acumula). |
| Apagar projeto | parar a ingestão do projeto; confirmar no diálogo nativo; `deleteProject(..., { vacuum: 'full' })`; emitir o `user_action delete_project` por fora da sessão apagada. |
| Backup seguro com o app aberto | `db.sqlite.backup(destino)` ou `VACUUM INTO` (modelo.md §8). |

## 8. Decisões

| # | Decisão | Alternativas descartadas |
|---|---|---|
| P-01 | Lote por transação, sem streaming/CDC | CDC/Kafka/Dagster: não há origem OLTP nem consumidor externo (ADR-005). Um evento por transação: cada commit em WAL grava e (a cada ~4 MB) sincroniza; o lote amortiza isso. |
| P-02 | "O primeiro que chega vale"; duplicata é contada, não é erro | `UPSERT` mesclando: mudaria o evento já exibido e quebraria a idempotência do digest. |
| P-03 | Efeitos de sessão só de evento inserido, com mín./máx. | Contador por evento recebido: duplicata inflaria `event_count`. "Último que chegou": viola os `CHECK`s de tempo. |
| P-04 | `status` só por três tipos de evento e só se não for mais antigo que a sessão | Qualquer evento "reativa": uma linha atrasada do transcript reabriria sessão encerrada. |
| P-05 | `first_prompt` = prompt mais antigo da thread principal (recalcula só se um mais antigo chega depois) | "Primeiro a chegar": a ordem de chegada mudaria o título. |
| P-06 | Snapshot = prefixo canônico `(ts_ms, seq)`, invalidado por evento tardio; `seq` = último evento aplicado (decisão do techlead) | `seq > snapshot.seq` puro: errado com evento tardio; cada snapshot guardaria `ts` e viraria fonte de verdade duplicada. |
| P-07 | Caches (redact, projeto, sessão, agente) por handle, validados por `PRAGMA data_version` sob o lock de escrita e limpos em erro e em `deleteProject` | Sem cache: 4 buscas por evento. Cache sem validação: outra conexão que apaga um projeto gera `FOREIGN KEY` ou grava na sessão errada (reuso de `rowid`). |
| P-08 | A conexão de ingestão liga `secure_delete = FAST` | `ON` permanente: custo em toda escrita. Desligado: resíduo em claro nas páginas-raiz (achado do teste de varredura). |
| P-09 | Reprocesso: pula o evento que falha, nunca grava versão nova sem máscara; `INDEXED BY idx_events_redact`; máscara cortada em 1000 | Abortar tudo por um evento: bloqueia o REC-23 por um dado ruim. Gravar a versão nova mesmo assim: viola a garantia. |
| P-10 | `activeAgents` pelos dois `dedup_key` de cada agente | Varrer `agent_start`/`agent_end` em `events` por sessão (sem índice por `kind`): milhares de linhas por sessão em cada listagem. Coluna nova em `agents` (migration): mais escrita por evento. |
| P-11 | `withPayload: false` devolve `payload: {}` | Omitir o campo: o evento deixaria de validar em `NormalizedEventSchema`. |
| P-12 | `deleteProject` não emite `user_action`; o app emite fora da sessão apagada | Emitir dentro: o evento seria apagado junto. |
| P-13 | Cursor opaco base64url de `<tag><a>.<b>` com tag por listagem | Cursor com o SQL ou ids: vazaria estrutura; sem tag: cursor de outra listagem funcionaria "por acaso". |
| P-14 | `dedup_key` e `event_id` ficam `TEXT` (D-05, decisão do lead) | Hash de 16 bytes: −143 B/evento; reabrir só se o banco real passar de ~4,5 GB (roteiro em modelo.md §9). |

## 9. Resultados do bench

Reproduzir (no diretório `packages/db`; Node 24, sem dependências novas; arquivos em `bench/out/`, ignorado pelo git; JSON de cada execução em `bench/out/*.json`):

```
pnpm --filter @escritorio/db bench:load      # = node bench/load-db.ts --events 1000000 --out bench/out/bench-1m.db
pnpm --filter @escritorio/db bench:ingest    # = node bench/ingest.ts   (215.830 eventos oferecidos, 208.555 distintos; 5 repetições por linha)
pnpm --filter @escritorio/db bench:replay    # = node bench/replay.ts   (5 repetições, 1000 seeks)
```

**Origem dos números.** Copiados, sem arredondar para melhor, de `packages/db/bench/out/logs/{load,ingest,replay}.txt`, `bench/out/{ingest,replay}.json` e `bench/out/bench-1m.db.meta.json` (execução de 2026-10-28; `load` até 01:47, `replay` até 01:49, `ingest` terminou às 02:15). Nesta rodada de documentação os benches **não foram repetidos**. Mediana e pior caso são sobre as 5 repetições de cada linha; "pior" = o pior valor entre as repetições (o menor, quando maior é melhor).

**Máquina e versões** (iguais nos três logs): Intel Core i5-13420H (12 threads), 15,7 GiB de RAM, Windows 11 (`Windows_NT 10.0.26300 x64`), Node v24.22.0, SQLite 3.53.4, better-sqlite3 13.0.3, drizzle-orm 0.45.4, schema v1; disco com ~241 GiB livres (tipo do disco não registrado pelo bench). **A máquina estava compartilhada**: outras frentes (testes, builds, outros benches) usavam CPU e disco durante as medições. Os tempos são, portanto, mais pessimistas e mais ruidosos que numa máquina quieta (a dispersão aparece nos "piores" abaixo); o `ev/CPU-s` (`threadCpuUsage`) é o número menos sensível à disputa.

### 9.1 Ingestão sustentada (`bench:ingest`, RNF-07 e RNF-03)

Comando: `node bench/ingest.ts` (padrão: `--events 200000 --reps 5 --batches 100,500,1000`, mais a fase com leitor). Carga: 5 sessões de um projeto intercaladas (round-robin), banco em **arquivo** novo a cada repetição, WAL, `synchronous = NORMAL`; **215.830 eventos oferecidos, 208.555 distintos esperados** (7.275 repetições entre origens descartadas pela `dedupKey`), 5 repetições por linha.

| Fase | Eventos/s médios (mediana \| pior) | Eventos por CPU-s (mediana) | p5 das janelas de 1 s (mediana \| pior) | p95 de latência do lote, ms (mediana \| pior) | Lote mais lento (pior), ms | WAL máx., MiB | RNF-07 | RNF-03 |
|---|---|---|---|---|---|---|---|---|
| lote 100 | 2685 \| 2240 | 3657 | 2190 \| 1495 | 113,8 \| 150,9 | 459,2 | 4,9 | PASS | PASS |
| lote 500 | 3031 \| 2193 | 3993 | 2345 \| 985 | 284,2 \| 524,2 | 1100,8 | 6,2 | PASS | PASS |
| lote 1000 | 3403 \| 2576 | 4150 | 2775 \| 1000 | 389,8 \| 647,3 | 1050,5 | 7,9 | PASS | PASS |
| lote 500 + leitor | 3326 \| 2766 | 4079 | 1995 \| 1945 | 274,5 \| 282,7 | 368,9 | 16,1 | PASS | PASS |

Lidos de `ingest.json` (mediana \| pior das 5 repetições) para completar a tabela: latência **mediana (p50) do lote** 21,3 \| 22,7 ms (lote 100), **154,5 \| 185,3 ms (lote 500)**, 279,4 \| 345,3 ms (lote 1000), 133,4 \| 167,0 ms (500 + leitor); pior janela isolada de 1 s: 1225 (lote 100), **500** (lote 500), 860 (lote 1000) e 1495 (500 + leitor) eventos/s; duração de uma repetição (mediana): 77,7 s (lote 100), 68,8 s (lote 500), 61,3 s (lote 1000), 62,7 s (500 + leitor); banco final de 163,0 MiB em todas.

- **Veredito RNF-07 (>= 500 eventos/s sustentados): PASS.** O critério do bench exige que a **menor** média e o **menor** p5 entre as repetições fiquem >= 500: o pior caso medido foi **2.193 eventos/s de média** (lote 500) e **985 eventos/s de p5** (lote 500), 4,4 e 2,0 vezes o exigido, mesmo com a máquina compartilhada. Ressalva honesta: uma única janela de 1 s chegou a **500 eventos/s** (lote 500, repetição mais lenta), exatamente no limite; nenhuma janela ficou abaixo.
- **Veredito RNF-03 (0 perda, 0 duplicata): PASS.** Em todas as 20 execuções: `inserted = expected = 208.555`, `lost = 0`, `integrity_check = ok`.
- **Leitor concorrente em WAL: PASS.** Outra conexão, em outra thread, leu as linhas do tempo das 5 sessões (páginas de 200) durante toda a ingestão, sem nenhum `SQLITE_BUSY` (`errors = 0` nas 5 repetições):

| Repetição | Páginas lidas | Eventos lidos | Latência da página p50 (ms) | p95 (ms) | máx. (ms) | Erros |
|---|---|---|---|---|---|---|
| 1 | 3363 | 667894 | 17,97 | 61,36 | 155,5 | 0 |
| 2 | 4910 | 976401 | 9,38 | 37,60 | 176,7 | 0 |
| 3 | 5776 | 1146392 | 5,79 | 19,28 | 65,5 | 0 |
| 4 | 4865 | 965915 | 6,44 | 20,26 | 74,4 | 0 |
| 5 | 5234 | 1041789 | 9,44 | 25,77 | 116,3 | 0 |

  A fase "+ leitor" não é mais lenta que a sem leitor (mediana 3326 contra 3031 eventos/s); a diferença entre fases está dentro do ruído da máquina compartilhada e **não** deve ser lida como "o leitor acelera a escrita".
- **Tamanho do lote.** Entre 100 e 1000 eventos por lote, a CPU por evento muda pouco (3657 a 4150 eventos por CPU-s, +13 %), mas a latência do lote cresce quase linearmente (p50 de 21 para 279 ms). A recomendação de §7 (500 eventos ou 200 ms) mantém o p95 do lote em 284 ms (pior 524 ms), com folga para RNF-02 na maioria dos lotes; o **pior lote isolado de 500 foi 1100,8 ms** (e de 1000, 1050,5 ms), medido com a máquina disputada, ou seja, acima de 1 s. RNF-02 (<= 1 s do evento à tela) não é medido ponta a ponta aqui (falta o canal até a UI), e esse pior lote é um risco a revalidar em máquina quieta (§10 item 10).

### 9.2 Abrir 20 mil eventos e seek (`bench:replay`, RNF-05)

Comando: `node bench/replay.ts` (5 repetições, 1.000 seeks por repetição; "frio" = conexão reaberta antes de cada medida). Sessão: **20.934 eventos** (`produto-medio`, `--scale 5`), **41 snapshots** (a cada 500 eventos, estado opaco de ~50 KB, 0,5 MiB guardados comprimidos), arquivo de 16,7 MiB. Delta do seek: mediana de 252 eventos, no máximo 499.

| Medida (ms) | Mediana | Pior |
|---|---|---|
| `loadReplay`, com payload, frio | 870,2 | 1060,1 |
| `loadReplay`, com payload, quente | 885,4 | 991,1 |
| `loadReplay`, `withPayload: false`, frio | 125,1 | 136,9 |
| `loadReplay`, `withPayload: false`, quente | 125,9 | 134,9 |
| `iterateTimeline` (todos os eventos), frio | 992,1 | 1034,4 |
| `iterateTimeline` (todos os eventos), quente | 983,7 | 1032,5 |
| seek, o primeiro numa conexão fria | 18,6 | 19,4 |
| seek p50, frio | 10,4 | 10,6 |
| seek p95, frio | 42,0 | 43,6 |
| seek p99, frio | 67,5 | 72,4 |
| seek máx., frio | 99,8 | 116,9 |
| seek p50, quente | 10,1 | 10,8 |
| seek p95, quente | 41,8 | 44,1 |
| seek p99, quente | 63,5 | 74,1 |
| seek máx., quente | 100,0 | 108,4 |

- **RNF-05, abrir 20 mil eventos <= 2 s: PASS.** Frio e com payload: mediana 870 ms, pior 1060 ms (53 % do orçamento).
- **RNF-05, seek <= 200 ms: PASS.** Frio: pior seek individual entre 5 x 1.000 = **116,9 ms**; pior p99 = 72,4 ms.
- Sem payload a abertura leva 125 ms (mediana): decodificar os payloads responde por ~86 % do custo da abertura com payload.

### 9.3 Banco de 1 milhão de eventos (`bench:load`)

Comando: `node bench/load-db.ts --events 1000000 --out bench/out/bench-1m.db` (padrão: `--scenario produto-medio`, sem semente, lotes de 500, `ingestBatch` por lote).

| Eventos | Sessões | Projetos | Tempo (s) | Eventos/s | Tamanho | Bytes/evento | Repetições descartadas | Digest do conteúdo |
|---|---|---|---|---|---|---|---|---|
| 1.000.000 | 48 | 1 | 487,7 | 2050 | 783,3 MiB | 821 (821,32) | 34.869 | `3a6dc5fbb51f46e5` |

Base replicada: 21.664 eventos gerados, 20.934 distintos, copiados em 48 sessões distintas; o tempo total do comando foi 8 min 35 s (inclui gerar a base e escrever o arquivo). Vazão parcial: 2216, 2257, 2218, 2018 e 2050 eventos/s ao fim de 10, 20, 30, 40 e 48 sessões (queda de ~8 % com o banco crescendo). Gravados exatamente 1.000.000, WAL de 0 MiB ao final.

- **Bytes por evento: 821,3**, contra 809,6 medidos pela modelagem em 195 mil eventos (`modelo.md` §7): +1,4 %. Extrapolação linear: **5 milhões = ~3,8 GiB (~4,1 GB)**, dentro da faixa de 2 a 5 GB do PLANO e abaixo da estimativa conservadora de ~4,5 GB; o gatilho para reabrir o D-05 (hash de `dedup_key`) continua sendo passar de ~4,5 GB.
- O arquivo `bench-1m.db` hoje mede 830.038.016 bytes (791,6 MiB) e foi modificado às 01:49, depois do fim do `load` (01:47): a diferença de ~8 MiB provavelmente vem das tabelas de agregado preenchidas por outra frente (`bench:metrics`, que atualiza as sessões `dirty`); isso não foi verificado nesta rodada. Os 783,3 MiB e os 821 B/evento acima são os do `load`, antes disso.

## 10. Limites conhecidos

1. **Um escritor por vez.** Dois ingestores, o refresh de agregados, o reprocesso e `deleteProject` disputam o lock de escrita (esperam o `busy_timeout`, 5 s, depois `BUSY`). O app deve ter **um** ingestor.
2. **Sessão pertence ao projeto do primeiro evento.** Uma sessão que começa sem `project_dir` e ganha um depois continua em "(sem projeto)".
3. **Evento envenenado trava o lote.** `ingestBatch` desfaz o lote todo e aponta o `index`; quem chama precisa isolar o evento (o ingestor valida antes, então só um `CHECK` do banco chega aqui).
4. **Decodificar payload é o custo da abertura do replay** (~86 % dos 870 ms medidos para 20.934 eventos: 870 contra 125 ms sem payload, §9.2). `withPayload: false` leva ~0,12 s. Se o reducer precisar de payload só de alguns tipos, leia o esqueleto e peça os payloads por `kinds`.
5. **A compressão com dicionário é ~37 % da CPU da ingestão** (perfil: `zlib` ~4 s de 13 s para 42 mil eventos). Sobra folga (3,7 a 4,2 mil eventos por segundo de CPU, mediana por linha do §9.1, contra 500 exigidos); se for preciso mais, é a primeira alavanca (nível/dicionário do codec, ou compressão fora da thread de escrita).
6. **Resíduo anterior ao `secure_delete = FAST`** só sai com `VACUUM` completo (§5).
7. **`activeAgents`** não conta agente cujo `agent_start` nunca foi observado (só aparece em eventos de outros) e vale 0 em sessão `stopped`/`ended`.
8. **A trilha de ações (`listUserActions`)** varre o intervalo da sessão em `events` (kind não é indexado, modelo.md D-12) ou a tabela `user_actions`: milissegundos por sessão.
9. **Eventos de uma sessão em dois processos** (hook externo e sessão hospedada do mesmo `session_id`) convergem pela mesma `dedupKey`, mas a `origin` vira `hosted` se qualquer um vier do SDK.
10. **Bench em máquina compartilhada.** Os resultados do §9 foram medidos com outras frentes usando CPU e disco; o pior lote de 500 eventos (1100,8 ms) passou de 1 s e deve ser revalidado em máquina quieta antes de se afirmar RNF-02 ponta a ponta. Os números de tempo oscilam com a carga de outros processos; por isso `bench:ingest` também reporta eventos por segundo de CPU (`threadCpuUsage`), que não depende da disputa pelo processador.
