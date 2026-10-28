# Modelo de dados do Escritório (SQLite)

| Versão | Data | Dono | Código |
|---|---|---|---|
| 1.1 (`schema_migrations` versão 2, `0001_init` + `0002_audit_append_only`) | 2026-10-28 | dados-modelagem (lead-dados) | `packages/db/src/{client,migrate,backup,disk,mapping,payload-codec,payload-dictionary,project-key}.ts`, `schema/*.ts`, `migrations/0001_init/{up,down}.sql`, `migrations/0002_audit_append_only/{up,down}.sql` |

## Changelog
- **1.1 (2026-10-28, O3-CORR-1, SEC-040/041/045/046)**: `trusted_schema = OFF` em toda conexão (SR-124); `ingestBatch` só aceita `RedactedEvent` verificado, com falha fechada `NOT_REDACTED` (SR-129); teto de 1 MiB por payload, níveis de disco e modo só metadados (SR-126); `quick_check` na abertura e backup verificado (máx. 3) antes de migration, removidos por "apagar projeto" (SR-127, SR-125); trilha `user_actions` só de inserção, migration `0002_audit_append_only` (SR-128); em sessão hospedada só eventos `sdk`/`app` mudam o status (SR-049).
- **1.0 (2026-10-28, O1-DA-01.1)**: modelo inicial. 15 tabelas, 1 migration reversível, mapeamento `NormalizedEvent <-> linhas`, codec de payload com dicionário. Mudanças em relação ao rascunho da seção 4.2 do briefing comum estão em [Desvios do rascunho](#desvios-do-rascunho-do-comum-42).

O banco é **SQLite local** (better-sqlite3 13.0.3, SQLite 3.53.4, Drizzle ORM 0.45.4), não Postgres/Prisma: vale o ADR-005 e o ADR-009 (REC-06/07/15/23).
O DDL em `up.sql` é a fonte da verdade (tem `STRICT`, `WITHOUT ROWID` e os `CHECK`, que o Drizzle 0.45 não expressa); `schema/*.ts` o espelha e um teste prova a igualdade.

## 1. Visão geral

```mermaid
erDiagram
    redact_versions ||--o{ events : "redact_ref (sem cascata)"
    projects ||--o{ sessions : "project_ref (cascata)"
    sessions ||--o{ agents : "session_ref (cascata)"
    sessions ||--o{ events : "session_ref (cascata)"
    agents ||--o{ events : "agent_ref (cascata)"
    events ||--o| event_payloads : "seq (cascata)"
    events ||--o| user_actions : "seq (cascata)"
    sessions ||--o{ replay_snapshots : "session_ref (cascata)"
    sessions ||--o| session_aggregates : "session_ref (cascata)"
    sessions ||--o{ agent_metrics : "session_ref (cascata)"
    agents ||--o| agent_metrics : "agent_ref (cascata)"
    agents ||--o{ agent_tool_stats : "agent_ref (cascata)"
    agents ||--o{ agent_model_tokens : "agent_ref (cascata)"
    agents ||--o{ agent_files : "agent_ref (cascata)"
    sessions ||--o{ tasks : "session_ref (cascata)"
    sessions ||--o{ waves : "session_ref (cascata)"

    redact_versions {
        integer id PK
        text version UK
    }
    projects {
        integer id PK
        text project_id UK
        text dir_key UK
        text dir
        text name
        integer created_ms
        integer last_event_ms
    }
    sessions {
        integer id PK
        text session_id UK
        integer project_ref FK
        text origin
        text status
        integer needs_attention
        text title
        text first_prompt
        integer started_ms
        integer last_event_ms
        integer event_count
        text agg_state
        integer created_ms
    }
    agents {
        integer id PK
        integer session_ref FK
        text agent_id
        text agent_type
        integer first_ms
        integer last_ms
    }
    events {
        integer seq PK
        text event_id UK
        text dedup_key UK
        integer session_ref FK
        integer agent_ref FK
        text kind
        text source
        integer ts_ms
        text hook_event_name
        text tool_use_id
        text message_id
        text tool
        text target
        integer duration_ms
        text spawned_agent_id
        text parent_agent_id
        integer is_interrupt
        integer tok_input
        integer tok_output
        integer tok_cache_creation
        integer tok_cache_read
        text model
        integer schema_version
        integer redact_ref FK
    }
    event_payloads {
        integer seq PK
        integer enc
        blob data
    }
    user_actions {
        integer seq PK
        text action
        text outcome
        text confirmation
        text content_sha256
    }
    replay_snapshots {
        integer session_ref PK
        integer anchor_seq PK
        integer anchor_ts_ms
        text event_id
        integer state_version
        integer enc
        blob state
        integer created_ms
    }
    session_aggregates {
        integer session_ref PK
        integer metrics_version
        integer through_seq
        integer events
    }
    agent_metrics {
        integer agent_ref PK
        integer session_ref FK
        text role
        integer parent_ref
        integer start_ms
        integer end_ms
    }
    agent_tool_stats {
        integer agent_ref PK
        text tool PK
    }
    agent_model_tokens {
        integer agent_ref PK
        text model PK
    }
    agent_files {
        integer agent_ref PK
        text kind PK
        text path PK
    }
    tasks {
        integer id PK
        integer session_ref FK
        text tool_use_id
        integer caller_agent_ref
        integer executor_agent_ref
    }
    waves {
        integer session_ref PK
        integer idx PK
        text wave_id
    }
```

(O ERD mostra só as colunas que identificam a tabela; as colunas completas estão na seção 5.)

**Quem escreve o quê.** A ingestão (dados-pipelines) escreve `redact_versions`, `projects`, `sessions`, `agents`, `events`, `event_payloads`, `user_actions` e marca `sessions.agg_state = 'dirty'`; os snapshots são gravados pelo serviço de replay. As tabelas de agregado (`session_aggregates`, `agent_metrics`, `agent_tool_stats`, `agent_model_tokens`, `agent_files`, `tasks`, `waves`) são **saída do refresh** (dados-warehouse-qualidade), reconstruídas por sessão (`DELETE` + `INSERT` numa transação), nunca pela ingestão.

## 2. PRAGMAs e por quê

Aplicados por `openDatabase` (`client.ts`); cada valor é verificado em `client.test.ts` contra um arquivo real.

| PRAGMA | Valor | Por quê |
|---|---|---|
| `auto_vacuum` | `INCREMENTAL` (2), **só em arquivo novo** e antes da primeira tabela | Permite devolver páginas livres (apagar projeto) sem reescrever o arquivo. Num banco que já existe sem isso, não muda (só um `VACUUM` completo muda): o teste `does not change auto_vacuum of an existing database` documenta. |
| `journal_mode` | `WAL` | Leitores (UI, replay) não bloqueiam o escritor (ingestão) e vice-versa; é o que permite um handle por thread. Em arquivo, se o SQLite não aceitar WAL (unidade de rede) a abertura falha com `WAL_UNAVAILABLE`. |
| `synchronous` | `NORMAL` | Em WAL, um desligamento no meio perde no máximo as últimas transações, nunca corrompe. A ingestão tem o spool como fonte de reprocesso. `FULL` custaria um `fsync` por commit sem ganho de integridade. |
| `foreign_keys` | `ON` | O SQLite desliga por padrão **em cada conexão**. Sem isso, nenhuma `ON DELETE CASCADE` funciona. |
| `trusted_schema` | `OFF` | SR-124 / DB-09: triggers e views de um arquivo trocado por um preparado não podem chamar funções SQL não marcadas como seguras (`fts3_tokenizer` etc.). Vale também no handle somente leitura. Verificado por `PRAGMA trusted_schema = 0` em `hardening.test.ts`. O pacote também nunca chama `loadExtension` nem `sql.raw` (teste de varredura dos fontes). |
| `busy_timeout` | 5000 ms | Escritores concorrentes (ingestor, refresh, apagar projeto) esperam o lock em vez de falhar. |
| `cache_size` | -65536 (64 MiB) | Cabe a árvore quente (índices por sessão) de um banco de vários GB. Por handle. |
| `temp_store` | `MEMORY` | Ordenações temporárias (`USE TEMP B-TREE`) não tocam o disco. |
| `journal_size_limit` | 64 MiB | O `-wal` volta a no máximo 64 MiB depois de um checkpoint. |
| `wal_autocheckpoint` | 1000 páginas (padrão) | Medido: a ingestão sustenta ~9 mil eventos/s com o padrão; não há o que ajustar. |
| `mmap_size` | **não habilitado** | Leitura de 20 mil eventos já leva 73 a 150 ms de SQL; `mmap` não traria ganho que justifique o risco de erro de E/S derrubar o processo. |
| `query_only` | `ON` (handle somente leitura) | Defesa em profundidade: o handle de leitura nunca escreve. |
| `PRAGMA optimize` | no `close()` (com `analysis_limit = 1000`) | Mantém `sqlite_stat1` atual com custo limitado. **Muda planos** (ver D-17): os testes verificam os planos antes e depois de `ANALYZE`. |

`secure_delete` **não** fica ligado de forma permanente (custo em toda escrita); quem apaga projeto liga por conexão (REC-15, seção 8).
**Na abertura** (`openDatabase`, handle de escrita em arquivo): `PRAGMA quick_check` antes de qualquer escrita; se falhar, `DatabaseOpenError('INTEGRITY_CHECK_FAILED')` e o arquivo não é tocado (o app entra em modo de recuperação; opção `quickCheck: false` para workers). Com migration pendente num banco que já existe, antes dela é feito `VACUUM INTO` verificado em `<db>.bak-v<versão>-<data>` (`backup.ts`, no máximo 3; falha = `BACKUP_FAILED` e nada é migrado). Custo do `quick_check`: cerca de 1 s por GB.  
O caminho do arquivo chega por parâmetro; quem resolve `%LOCALAPPDATA%\Escritorio\escritorio.db` é o app. `nativeBinding` é repassado ao better-sqlite3 (runbook 11.6).
**Threads:** um handle por thread. O worker de ingestão e o `utilityProcess` do controle abrem o próprio com o mesmo caminho.

## 3. Tipos e convenções

- Todas as tabelas `STRICT` (o SQLite recusa texto numa coluna `INTEGER` e vice-versa). Quatro tabelas pequenas, de chave composta, são `WITHOUT ROWID` (sem o índice extra da PK).
- `snake_case`. Chave interna `INTEGER PRIMARY KEY` (rowid, 1 a 8 bytes); id público (`project_id`, `session_id`, `event_id`) em `TEXT UNIQUE`. Os eventos referenciam sessão e agente por inteiro; a API traduz.
- Instantes: `INTEGER` em milissegundos UTC (`*_ms`). Volta como ISO 8601 com milissegundos e `Z`. Precisão menor que 1 ms não é guardada.
- "Indisponível" é `NULL`, nunca `0` (tokens, durações). Contagens medidas valem `0`.
- Booleano: `INTEGER 0/1` com `CHECK`. `jsonb` não existe aqui; JSON só em colunas de exibição `*_json` que **nunca** são filtradas (todas com `CHECK (json_valid(...))`).
- Nomes de constraints (`ck_*`, `uq_*`) aparecem na mensagem de erro; os testes se apoiam neles.

## 4. Ciclo de vida de um evento

1. **Ingestão** (`packages/db/src/ingest`). O evento chega validado e já mascarado (`redact` no hook e de novo no ingestor). `toEventRow(event, ctx)` produz a linha de `events`, o payload e, se for `user_action`, a linha de `user_actions`. Antes: resolve `redact_versions` (interning), `projects` (por `projectKey`), `sessions`, `agents` (por `(session_ref, agent_id)`; `agent_id = ''` é a thread principal). `INSERT ... ON CONFLICT DO NOTHING` descarta, sem erro, o que já existe por `event_id` **ou** `dedup_key` (o primeiro que chega vale); o descarte é contado. Depois do lote: `sessions.event_count`, `started_ms`/`last_event_ms` (mín./máx.), `agents.first_ms`/`last_ms`, `agent_type` (primeiro evento que o traz) e `agg_state = 'dirty'`.
2. **Leitura.** Timeline paginada por *keyset* em `(ts_ms, seq)`; carga completa de uma sessão para o replay; snapshots + delta para o seek. `fromEventRow` reconstrói o `NormalizedEvent`.
3. **Agregado.** O refresh pega as sessões `dirty` (ou com `metrics_version` antigo), lê `events` por `idx_events_session_ts` (e o payload quando a métrica precisa), recalcula **tudo** da sessão e grava as tabelas de agregado, `agg_state = 'fresh'`. A consulta de projeto usa só `sessions`, `session_aggregates`, `agent_metrics`, `tasks`, `waves`; nunca `events`.
4. **Reprocesso (REC-23).** Quando `REDACT_VERSION` muda, os eventos com `redact_ref <> atual` são relidos em lotes por `(redact_ref, seq)`, remascarados, regravados (`event_payloads`, `target`, `redact_ref`) e as sessões afetadas ficam `dirty`. Retomável: o cursor é o último `seq` do lote.
5. **Apagar.** Por projeto ou sessão: lotes de `DELETE ... LIMIT` em `events` (cascata para payload e `user_actions`), depois `DELETE FROM sessions`/`projects` (cascata para o resto), com `secure_delete`, checkpoint `TRUNCATE` e `VACUUM` (seção 8).

**Snapshots de replay.** `anchor_seq`, `anchor_ts_ms` e `event_id` identificam o último evento incluído, na ordem canônica `(ts_ms, seq)`. Um snapshot só vale enquanto não entra, depois, um evento que ordene **antes** do âncora (transcript atrasado). Regra para a ingestão: ao inserir um evento com `ts_ms` menor que o `anchor_ts_ms` de snapshots da sessão, apagar esses snapshots (`DELETE ... WHERE session_ref = ? AND anchor_ts_ms > ?`).

## 5. Entidades

Volumes de 12 meses partem do PLANO §11: ~5 milhões de eventos (2 mil a 20 mil por execução do `/techlead`), logo da ordem de **600 sessões** (250 a 2.500), ~15 agentes por sessão, ~40 tarefas por sessão. Tamanhos de `events` e payload vêm de medição (seção 7).
Classificação LGPD: **pessoal** = pode identificar uma pessoa; **sensível** = pode conter dado sensível do art. 5º II; **nenhum** = identificador técnico ou métrica. O conteúdo é do próprio usuário e fica só no disco dele; ainda assim `target`, `payload`, `first_prompt`, `title`, `dir` e `path` podem trazer dado pessoal de terceiros que esteja no código ou nos prompts, por isso são tratados como pessoal (e `payload`/`first_prompt` como potencialmente sensível).

### 5.1 `redact_versions`
**Propósito:** interning de `redact_version` (string longa repetida em milhões de eventos). **Chaves:** PK `id`; `UNIQUE (version)`. **Constraints:** `ck_redact_versions_version` (1 a 64 caracteres). **Índices:** o `UNIQUE` serve ao `INSERT OR IGNORE` + `SELECT id` da ingestão e à consulta (f) (`SELECT id FROM redact_versions WHERE id <> ?`). **Volume:** <20 linhas. **Retenção:** permanente (um `events.redact_ref` a referencia; sem cascata, apagar uma versão em uso falha). **LGPD:** `version` nenhum.

### 5.2 `projects`
**Propósito:** a pasta onde a sessão rodou. **Chaves:** PK `id`; `UNIQUE (project_id)` (UUIDv7 do IPC); `UNIQUE (dir_key)` (caminho normalizado, `''` = sem pasta). **Constraints:** `ck_projects_project_id` (36 caracteres hex e `-`), `ck_projects_dir` (`(dir_key = '') = (dir IS NULL)`), `ck_projects_dir_len`, `ck_projects_name` (1 a 256), `ck_projects_times`. **Índices:** só os `UNIQUE`; `projectKey` → `SELECT id FROM projects WHERE dir_key = ?` na ingestão e `project_id` no IPC. Sem índice por `last_event_ms`: poucas dezenas de projetos, `listProjects` ordena em memória. **Volume:** dezenas. **Retenção:** até "apagar projeto" (cascata em tudo). **LGPD:** `project_id` nenhum; `dir_key` e `dir` **pessoal** (o caminho do Windows contém o nome do usuário); `name` **pessoal** (nome de pasta). Tratamento: só local; não sai nos logs nem em exportações sem máscara; apagar projeto remove.

### 5.3 `sessions`
**Propósito:** uma sessão do Claude Code (externa ou hospedada). **Chaves:** PK `id`; `UNIQUE (session_id)`; FK `project_ref → projects ON DELETE CASCADE`. **Constraints:** `ck_sessions_session_id` (padrão `^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$`), `ck_sessions_origin`, `ck_sessions_status` (6 valores do IPC), `ck_sessions_needs_attention`, `ck_sessions_title` (≤256), `ck_sessions_first_prompt` (≤200), `ck_sessions_times` (`last_event_ms >= started_ms`), `ck_sessions_event_count`, `ck_sessions_agg_state`.
**Índices:**

| Índice | Consulta que justifica |
|---|---|
| `UNIQUE (session_id)` | Toda chamada IPC que nomeia uma sessão traduz `sessionId` → `id` (`sessionByPublicId`). |
| `idx_sessions_project_last (project_ref, last_event_ms DESC)` | `listSessions({ projectId })`, mais novas primeiro; também é o índice da FK `project_ref` (cascata de apagar projeto) e do join da métrica de projeto (`sessions s JOIN agent_metrics`). |
| `idx_sessions_last (last_event_ms DESC)` | `listSessions()` sem filtro (e com `status`, que filtra poucas centenas de linhas) e a página seguinte por cursor `(last_event_ms, id)`. |

Não há índice por `status` nem por `agg_state = 'dirty'`: a tabela tem centenas de linhas (~1 MB), varrê-la custa microssegundos.
**Volume:** ~600 linhas em 12 meses. **Retenção:** até apagar. **LGPD:** `session_id` nenhum; `title` **pessoal** (definido pelo usuário); `first_prompt` **pessoal/potencialmente sensível** (primeiro prompt, ≤200 caracteres, já mascarado); demais nenhum.

### 5.4 `agents`
**Propósito:** uma execução de agente na sessão (o mesmo `agent_type` pode ter várias). `agent_id = ''` é a thread principal. **Chaves:** PK `id`; `uq_agents_session_agent UNIQUE (session_ref, agent_id)`; FK `session_ref → sessions CASCADE`. **Constraints:** `ck_agents_agent_id` (`''` ou `^[A-Za-z0-9_-]{1,64}$`; o `''` nunca colide com o padrão do contrato), `ck_agents_agent_type` (≤256; `NULL` = ainda não visto, `''` = agente interno do `/compact`), `ck_agents_times`. **Índices:** o `UNIQUE` (cobre `session_ref` à esquerda) serve ao upsert da ingestão e à cascata. **Volume:** ~10 mil. **Retenção:** com a sessão. **LGPD:** nenhum (`agent_type` é nome de agente do catálogo ou de agentes do usuário, sem dado pessoal).

### 5.5 `events`
**Propósito:** o log de eventos, só colunas quentes e estreitas; o payload cru vai para `event_payloads`.
**Chaves:** PK `seq` (ordem de ingestão, único por instalação, sem `AUTOINCREMENT`, D-09); `UNIQUE (event_id)`; `UNIQUE (dedup_key)` (várias linhas `NULL`); FKs `session_ref → sessions CASCADE`, `agent_ref → agents CASCADE`, `redact_ref → redact_versions` (sem cascata).
**Constraints** (um teste por regra em `constraints.test.ts`): `ck_events_event_id` (36), `ck_events_dedup_key` (1 a 512 e **diferente de** `'event|' || event_id`), `ck_events_kind` (15 valores do contrato), `ck_events_source` (4), `ck_events_user_action_source` (`(kind = 'user_action') = (source = 'app')`: só o app gera ação do usuário, e tudo que vem do app é ação do usuário; SR-006/049), `ck_events_ts`, `ck_events_duration` (≥0), `ck_events_target` (≤1000), `ck_events_interrupt` (só `tool_error` pode ter), `ck_events_tokens_together` (as 4 colunas de token são todas nulas ou todas preenchidas), `ck_events_tokens_range` (≥0), `ck_events_usage_only` (tokens e `model` só em `kind = 'usage'`), `ck_events_model`, `ck_events_schema_version`.
**Índices:**

| Índice | Consulta que justifica (endpoint/tela) | Plano medido |
|---|---|---|
| `UNIQUE (event_id)` (`sqlite_autoindex_events_1`) | Idempotência da ingestão; busca do evento por id (h) | `SEARCH ... COVERING INDEX ... (event_id=?)` |
| `UNIQUE (dedup_key)` (`sqlite_autoindex_events_2`) | REC-07: o mesmo `tool_use_id` vindo do hook, do SDK e do transcript; busca por chave (h) | `SEARCH ... COVERING INDEX ... (dedup_key=?)` |
| `idx_events_session_ts (session_ref, ts_ms, seq)` | `getSessionTimeline` (a)/(c)/(d), replay, refresh dos agregados, apagar em lotes (i); índice da FK `session_ref` | `SEARCH ... (session_ref=? AND ts_ms>?)`, sem `TEMP B-TREE` |
| `idx_events_agent_ts (agent_ref, ts_ms, seq)` | `getSessionTimeline({ agentId })` (b), linha do tempo do agente; índice da FK `agent_ref` | `SEARCH ... (agent_ref=? AND ts_ms>?)` |
| `idx_events_redact (redact_ref, seq)` | Reprocesso por `REDACT_VERSION` (f); índice da FK `redact_ref` | `SEARCH ... COVERING INDEX ... (redact_ref=? AND seq>?)` |

O `seq` é a última coluna dos índices por `(ts_ms, seq)` de propósito (D-10): o `ORDER BY ts_ms, seq` sai do índice e o cursor `(ts_ms, seq) > (?, ?)` é uma faixa.
Não há índice por `kind` (D-12), por `tool_use_id` (a ligação início/fim é feita pelo refresh em memória, ordenada por tempo) nem por `message_id` (a deduplicação passa por `dedup_key`).
**Volume:** 5 milhões (1 milhão em ~2,4 meses). Tamanho medido: ~270 B por linha + ~215 B de índices (seção 7). **Retenção:** sem expurgo automático (RF-05); apagar projeto/sessão. Reprocesso reescreve `redact_ref`/`target` no lugar.
**LGPD:** `event_id`, `dedup_key`, `kind`, `source`, `ts_ms`, `hook_event_name`, `tool_use_id`, `message_id`, `tool`, `duration_ms`, `spawned_agent_id`, `parent_agent_id`, `is_interrupt`, `tok_*`, `model`, `schema_version`, `redact_ref`: **nenhum**. `target` (arquivo, comando, padrão, URL, pergunta): **pessoal/potencialmente sensível** (caminho com nome do usuário, nome de cliente num caminho, segredo em linha de comando). Tratamento: mascarado antes de entrar; `redact_ref` diz com que regras; reprocesso quando as regras mudam; `target` não é indexado (nenhuma consulta filtra por ele).

### 5.6 `event_payloads`
**Propósito:** payload cru (mascarado) do evento, comprimido, separado para a tabela quente continuar estreita. **Chaves:** PK `seq` (também FK → `events ON DELETE CASCADE`; é a própria chave da linha, sem índice extra). **Constraints:** `ck_event_payloads_enc` (0, 1 ou 2). **`enc`:** 0 = JSON puro; 1 = deflate nível 1; 2 = deflate nível 1 com dicionário v1 (`payload-dictionary.ts`, 7.652 bytes). **Teto (SR-126):** payload acima de 1 MiB de JSON é gravado como `{_truncated: true, original_bytes, head}` (os 4096 primeiros caracteres do texto já mascarado). Disco abaixo de 500 MiB (`diskSpaceLevel`, `disk.ts`; aviso abaixo de 2 GiB): o chamador passa `metadataOnly: true` e grava `{_metadata_only: true, original_bytes}`, sem `first_prompt`. O `payload-codec.ts` grava 0 abaixo de 128 bytes de JSON ou quando comprimir não encolhe; senão grava 2. **Índices:** nenhum além da PK; só é lida por `seq`, junto de `events` (`SEARCH p USING INTEGER PRIMARY KEY`). **Volume:** 5 milhões de linhas, ~320 B cada medidos (de ~930 B de JSON): ~1,6 GB. **Retenção:** com o evento. **LGPD:** `data` **pessoal/potencialmente sensível** (prompts, saída de ferramentas, conteúdo de arquivos lidos), já mascarado. A compressão **não** é criptografia: o arquivo `.db` protege-se com a ACL do diretório do usuário (e BitLocker, a critério dele).

### 5.7 `user_actions`
**Propósito:** trilha de auditoria das ações do usuário no app (RF-21), uma linha por evento `kind = 'user_action'`. **Chaves:** PK `seq` (FK → `events CASCADE`). **Constraints:** `ck_user_actions_action` (16 ações), `ck_user_actions_outcome` (7), `ck_user_actions_confirmation` (3), `ck_user_actions_sha256` (64 hex minúsculos). **Só inserção (SR-128, `0002_audit_append_only`):** `trg_user_actions_no_update` recusa todo `UPDATE`; `trg_user_actions_no_direct_delete` recusa `DELETE` da linha enquanto o evento pai existe. A única saída das linhas é apagar o evento (cascata de "apagar projeto"), e nenhum código do pacote altera ou apaga a trilha direto (teste de varredura). **Índices:** só a PK. A contagem por `action`/`outcome` (M-16) é feita pelo refresh juntando `events` da sessão por `idx_events_session_ts` a `user_actions` por rowid; a trilha detalhada vem de `getSessionTimeline({ kinds: ['user_action'] })`. **Volume:** dezenas a centenas por ano. **Retenção:** com o evento. **LGPD:** `content_sha256` **pessoal derivado** (hash do conteúdo de uma mensagem; não reversível, mas confirma um texto conhecido); demais nenhum.

### 5.8 `replay_snapshots`
**Propósito:** estado do replay num instante, para o seek (snapshot + delta). **Chaves:** PK `(session_ref, anchor_seq)`; FK `session_ref → sessions CASCADE`. **Constraints:** `ck_replay_snapshots_event_id`, `_state_version` (≥1), `_enc` (0 a 2), `_times`. **Índices:** `idx_replay_snapshots_anchor (session_ref, anchor_ts_ms, anchor_seq)` para "último snapshot com `anchor_ts_ms <= t`" (e) (0,02 ms); a PK serve ao upsert/delete por âncora. **Volume:** um snapshot a cada ~500 a 2.000 eventos, estado de dezenas de KB comprimido: ~5 a 10 mil linhas, ~100 a 300 MB (dependente do `packages/core`; medir quando o estado existir). **Retenção:** com a sessão; invalidado por evento atrasado (seção 4). **LGPD:** `state` **pessoal derivado** (posições, nomes de agentes, textos curtos do estado); o `event_id` nenhum.

### 5.9 `session_aggregates`
**Propósito:** métricas da sessão (metricas.md §M-02, M-05, M-08, M-12, M-16 e totais). **Chaves:** PK `session_ref` (FK → `sessions CASCADE`). **Constraints:** `_version` (≥1), `_seq`, `_active`, `_counts` (≥0), `_json` (`json_valid` das 6 colunas `*_json`), `_ratio` (0 a 1 ou `NULL`), `_tokens` (4 colunas nulas juntas ou preenchidas juntas; `NULL` = nenhum agente com tokens, e a soma de um projeto sem tokens também dá `NULL`). **Índices:** a PK. A métrica de projeto junta `sessions` (por `idx_sessions_project_last`) e esta tabela por PK. **Volume:** ~600 linhas. **Retenção:** reconstruída; apagada com a sessão. **LGPD:** `*_json` (comandos em `slowest_tools_json`, `reverifications_json`): **pessoal/potencialmente sensível** (vêm de `target`); demais nenhum.

### 5.10 `agent_metrics`
**Propósito:** métricas por agente (M-01, M-05..M-11, M-13). **Chaves:** PK `agent_ref` (FK → `agents CASCADE`); `session_ref` FK → `sessions CASCADE`; `parent_ref` (id de `agents`) **sem FK**. **Constraints:** `_role`, `_flags` (0/1), `_open` (`(open = 1) = (end_ms IS NULL)` e aberto não tem `duration_ms`: a coluna guarda só a duração **fechada**; o parcial de um agente aberto, `as_of − start_ms` (`metricas.md` 1.1, P-8), é calculado na leitura), `_counts` (≥0), `_tokens` e `_tokens_sub` (grupos de 4 nulos ou preenchidos). Durações derivadas **não** têm `CHECK` de sinal (um relógio fora de ordem não pode impedir o refresh). **Índices:** `idx_agent_metrics_session (session_ref)`: métricas da sessão e da projeto (`sessions s JOIN agent_metrics m ON m.session_ref = s.id WHERE s.project_ref = ?`, plano `SEARCH m USING INDEX idx_agent_metrics_session`). **Volume:** ~10 mil linhas, ~300 B. **Retenção/LGPD:** com a sessão; `area`, `role` nenhum; nada pessoal.

### 5.11 `agent_tool_stats`, `agent_model_tokens`, `agent_files`
**Propósito:** `by_tool` (M-07), tokens por modelo (M-05) e arquivos escritos/de correção (M-07, M-13). **Chaves:** PK composta `(agent_ref, tool)`, `(agent_ref, model)`, `(agent_ref, kind, path)`; FK `agent_ref → agents CASCADE`; `WITHOUT ROWID` (a PK é o armazenamento). **Constraints:** contagens ≥0; `kind IN ('written','correction')`. **Índices:** só a PK (o prefixo `agent_ref` serve à cascata e à leitura por agente). **Volume:** ~100 mil, ~100 mil e ~100 mil linhas (arquivos distintos por agente). **Retenção:** com a sessão. **LGPD:** `path` **pessoal/potencialmente sensível** (caminho de arquivo, guardado na forma de comparação da convenção 9, minúscula e com `/`); `tool`, `model` nenhum.

### 5.12 `tasks`
**Propósito:** uma delegação (chamada de `Agent`/`Task`), derivada pelo refresh (metricas.md §2.2). **Chaves:** PK `id`; `uq_tasks_session_tool_use UNIQUE (session_ref, tool_use_id)`; FK `session_ref → sessions CASCADE`; `caller_agent_ref` e `executor_agent_ref` (ids de `agents`) **sem FK** (D-11). **Constraints:** `_level`, `_status`, `_description` (≤200), `_wave_number` (≥0). **Índices:** o `UNIQUE` já serve "tarefas da sessão" (prefixo `session_ref`) e à cascata; o `idx(session_ref)` do rascunho foi **removido** por redundante. **Volume:** ~25 mil. **Retenção:** com a sessão. **LGPD:** `description` **pessoal/potencialmente sensível** (texto da delegação, mascarado); `task_id`, `subagent_type` nenhum.

### 5.13 `waves`
**Propósito:** onda de tarefas `lead` (M-04). **Chaves:** PK `(session_ref, idx)` (`WITHOUT ROWID`); FK `session_ref → sessions CASCADE`; `critical_lead_ref` sem FK. **Constraints:** `idx ≥ 1`, `tasks ≥ 0`, `json_valid` de `leads_json` e `critical_path_json`. **Índices:** a PK. **Volume:** ~2.500. **Retenção:** com a sessão. **LGPD:** nenhum.

## 6. Mapeamento `NormalizedEvent <-> linhas` (`mapping.ts`)

| Campo do evento | Coluna | Observação |
|---|---|---|
| `session_id` | `sessions.session_id` (via `session_ref`) | `fromEventRow` recebe `refs.session_id` |
| `project_dir` | `projects.dir` (via a sessão) | volta com a grafia do primeiro evento do projeto |
| `agent_id` (ausente) | `agents.agent_id = ''` | `agentColumnOf` / `agentIdOfColumn` |
| `agent_type` | `agents.agent_type` | o evento reconstruído usa o do agente |
| `ts` | `ts_ms = Date.parse(ts)` | volta como `toISOString()` (`...sssZ`) |
| `usage.*` | `tok_input`, `tok_output`, `tok_cache_creation`, `tok_cache_read`, `model` | só `kind = 'usage'`; `toEventRow` lança `USAGE_ON_NON_USAGE_EVENT` fora disso |
| `payload.is_interrupt` | `is_interrupt` | só `tool_error`; `true`→1, `false`→0, ausente→`NULL` |
| `dedupKey(e)` | `dedup_key` | `NULL` quando for `event|<event_id>` (`dedupKeyColumn`) |
| `redact_version` | `redact_versions.version` (via `redact_ref`) | |
| `payload` | `event_payloads` (`encodePayload`) | |
| `action`, `outcome`, `confirmation`, `content_sha256` | `user_actions` | |

Diferenças da ida-e-volta, medidas nas 3 fixtures (teste `mapping.test.ts`, 100 % dos eventos validam em `NormalizedEventSchema`):

| Fixture | Eventos no arquivo | Duplicados descartados | Gravados | Voltam diferentes do original | Motivo |
|---|---|---|---|---|---|
| `landing-pequena` | 1.182 | 54 | 1.128 | 314 | `agent_type` preenchido pelo agente (o evento original não o trazia) |
| `com-erro-e-correcao` | 1.623 | 77 | 1.546 | 440 | idem |
| `produto-medio` | 4.445 | 150 | 4.295 | 1.293 | idem |

Os descartes (54, 77, 150) batem com a nota de `metricas.md` §7. Sem banco (só `toEventRow` → `fromEventRow` com o `agent_type` do próprio evento), **0 de 7.250** eventos diferem.

## 7. Crescimento, tamanho em disco e medições

**Método.** `tests/fixtures/events/*.jsonl` carregados por `mapping.ts` + `payload-codec.ts` num arquivo em disco (WAL, `checkpoint TRUNCATE`); tamanho por tabela e índice via `dbstat`. Volume: as 3 fixtures repetidas com ids trocados (`cloneSession`) até **195.132 eventos gravados** (203.000 oferecidos).

| Parte | Bytes por evento | 1 M eventos | 5 M eventos |
|---|---|---|---|
| `event_payloads` (dicionário v1) | 318,6 | 319 MB | 1,59 GB |
| `events` (tabela) | 273,2 | 273 MB | 1,37 GB |
| índice `dedup_key` | 102,5 | 103 MB | 0,51 GB |
| índice `event_id` | 49,7 | 50 MB | 0,25 GB |
| `idx_events_agent_ts` | 24,8 | 25 MB | 0,12 GB |
| `idx_events_session_ts` | 23,7 | 24 MB | 0,12 GB |
| `idx_events_redact` | 14,5 | 15 MB | 0,07 GB |
| resto (sessões, agentes, ...) | ~1 | | |
| **Total** | **809,6** (arquivo / eventos) | **0,81 GB** | **4,05 GB** |

Com as 3 fixtures uma vez (6.969 eventos) o arquivo tem 5,69 MB: 816 B por evento (páginas das tabelas pequenas pesam mais).
**Comparação com o PLANO (2 a 5 GB para 5 milhões): dentro da faixa, perto do topo.** O número é otimista no payload: o dicionário foi montado com as próprias fixtures, e nos payloads reais de hooks do spike (hold-out) o dicionário encolhe ~25 % em relação ao deflate simples, não os ~45 % das fixtures. Estimativa conservadora com payload de ~410 B: **~900 B por evento, ~4,5 GB com 5 milhões**. O WAL soma no máximo 64 MiB (`journal_size_limit`).

**Compressão de payload (medida).**

| Estratégia | Bytes por payload (médio, 905 B de JSON) | Decodificar + `JSON.parse` |
|---|---|---|
| JSON puro | 905 | 3,8 µs |
| deflate nível 1 | 514 | 19,0 µs |
| deflate + dicionário 2 KB | 315 | 11,1 µs |
| deflate + dicionário 4 KB | 295 | 12,2 µs |
| deflate + dicionário **8 KB (escolhido, v1: 7.652 B)** | 289 | 13,4 µs |
| deflate + dicionário 24 KB | 286 | 27,4 µs |

O dicionário de 24 KB comprimia o mesmo e decodificava ~2× mais devagar; ficou o de 8 KB. Em payloads reais do spike (44 amostras, hold-out) o ganho do dicionário sobre o deflate simples é de ~25 % para qualquer tamanho entre 2,5 e 24 KB. Nível 1 em vez de 6 porque a diferença de tamanho é de ~1 % e a compressão custa ~110 µs por evento (500 eventos/s ocupam 5 % de um núcleo). O limite de 128 bytes para comprimir vem da medição: payloads reais do spike e das fixtures ficam todos acima de 250 bytes.

**Throughput de escrita.** 195 mil eventos (mapeamento + deflate + 3 inserts por evento, uma transação por sessão) em 22 s: **~8.900 eventos/s** num único thread, contra 500 exigidos (RNF-07).

**Estratégia de crescimento.** Uma única tabela `events`, sem particionamento (o SQLite não tem; o equivalente é apagar por sessão/projeto). Custo marginal por evento é constante: inserções com `seq` crescente e `event_id` UUIDv7 (ordenado no tempo) anexam ao fim das árvores, sem divisão de páginas. A leitura por sessão toca só o intervalo `(session_ref, ts_ms)` daquela sessão, então o tempo não depende do tamanho total. Sem expurgo automático (decisão do usuário, RF-05). O que **cresce com o total** e deve ser vigiado: `pendingCount` (contar eventos por versão de redact: 5,2 ms com 200 mil; ~130 ms com 5 milhões; use só para barra de progresso) e o `VACUUM` completo (reescreve o arquivo inteiro; some a ~1 GB/10 s).

### 7.1 Consultas quentes: índice e plano

Volume: ~203 mil eventos, sessão grande de 21.475 eventos; mediana de 15 execuções, cache quente. `EXPLAIN QUERY PLAN` idêntico antes e depois de `ANALYZE`, **exceto** a forma literal de (f) (ver abaixo). Nenhum plano contém `SCAN events`.

| Consulta | Índice | Plano | Tempo |
|---|---|---|---|
| (a) página da timeline, 1ª página | `idx_events_session_ts` | `SEARCH events USING INDEX idx_events_session_ts (session_ref=?)` | 0,36 ms (200 linhas) |
| (a) página seguinte por cursor `(ts_ms, seq) > (?, ?)` | idem | `... (session_ref=? AND ts_ms>?)` | 0,44 ms |
| (a) com `from`/`to` | idem | `... (session_ref=? AND ts_ms>? AND ts_ms<?)` | 0,37 ms |
| (b) filtrando agente (`WHERE agent_ref = ?`, o agente implica a sessão) | `idx_events_agent_ts` | `... (agent_ref=? AND ts_ms>?)` | 0,31 ms |
| (b') agente **e** sessão no `WHERE` | `idx_events_agent_ts` | idem (o planejador escolhe o agente) | 0,27 ms |
| (c) `kind IN (...)` raro (`user_action`, `permission_request`) | `idx_events_session_ts` + filtro | `... (session_ref=? AND ts_ms>?)` | 3,3 ms, varrendo a sessão de 21 mil eventos |
| (c) `kind IN (...)` comum | idem | idem | 0,41 ms |
| (d) carga de 21.475 eventos da sessão (`events` ⨝ `event_payloads` ⟕ `user_actions`) | `idx_events_session_ts` + rowid | `SEARCH e USING INDEX idx_events_session_ts (session_ref=?)`, `SEARCH p USING INTEGER PRIMARY KEY`, `SEARCH u ... LEFT-JOIN` | SQL 73 a 150 ms; decodificar payloads + `fromEventRow` 0,4 a 0,9 s; total ≤ ~1,1 s (RNF-05: ≤ 2 s) |
| (e) último snapshot com `anchor_ts_ms <= t` | `idx_replay_snapshots_anchor` | `SEARCH replay_snapshots USING INDEX idx_replay_snapshots_anchor (session_ref=? AND anchor_ts_ms<?)` | 0,02 ms |
| (f) pendentes, **por versão** (recomendada) `redact_ref = ? AND seq > ? ORDER BY seq LIMIT 500` | `idx_events_redact` | `SEARCH events USING COVERING INDEX idx_events_redact (redact_ref=? AND seq>?)` | 0,19 ms |
| (f') `redact_ref IN (subconsulta) AND seq > ? ORDER BY redact_ref, seq` | idem | idem + `LIST SUBQUERY`, sem ordenação | 0,19 ms |
| (f'') forma literal do briefing: `... ORDER BY seq` | idem | idem **+ `USE TEMP B-TREE FOR ORDER BY`**; após `ANALYZE` vira `SEARCH events USING INTEGER PRIMARY KEY (rowid>?)` com filtro de Bloom | 0,28 ms com metade dos eventos pendentes |
| (g) `listSessions` de um projeto | `idx_sessions_project_last` | `SEARCH sessions USING INDEX idx_sessions_project_last (project_ref=?)` | 0,03 ms |
| (g) `listSessions` global (+ `status`) e 2ª página | `idx_sessions_last` | `SCAN sessions USING INDEX idx_sessions_last` / `SEARCH ... (last_event_ms<?)` | 0,1 a 0,17 ms (`SCAN` de `sessions`, ~600 linhas, sem ordenar) |
| (h) evento por `event_id` | `UNIQUE (event_id)` | `SEARCH events USING COVERING INDEX sqlite_autoindex_events_1 (event_id=?)` | 0,01 ms |
| (h) evento por `dedup_key` | `UNIQUE (dedup_key)` | `... sqlite_autoindex_events_2 (dedup_key=?)` | 0,01 ms |
| `sessions` por `session_id` público | `UNIQUE (session_id)` | `SEARCH sessions USING COVERING INDEX sqlite_autoindex_sessions_1 (session_id=?)` | <0,01 ms |
| métricas de um projeto (`sessions` ⨝ `agent_metrics`) | `idx_sessions_project_last`, `idx_agent_metrics_session` | `SEARCH m USING INDEX idx_agent_metrics_session (session_ref=?)` | n/d (tabelas de agregado vazias aqui) |
| (i) apagar em lotes: `DELETE FROM events WHERE seq IN (SELECT seq FROM events WHERE session_ref = ? LIMIT 5000)` | `idx_events_session_ts` | `SEARCH events USING COVERING INDEX idx_events_session_ts (session_ref=?)` + `SEARCH event_payloads/user_actions USING INTEGER PRIMARY KEY` | |
| (i) cascata `DELETE FROM sessions WHERE id = ?` (sessão de 1.546 eventos) | índices das FKs | prova indireta: o teste `every foreign key column is the leftmost column of an index` falha se uma FK não tiver índice | 16 a 37 ms |
| (i) cascata, sessão de 21.475 eventos | idem | idem | 372 a 456 ms; 90 a 229 ms com `secure_delete` ligado (medido em banco menor) |

**Decisões sobre cada índice** (nenhum especulativo: `indexes.test.ts › every secondary index of the hot tables is used` falha se sobrar um sem consulta):
- `idx_events_session_ts`: mantido, é o principal. `seq` explícito na lista (o rowid já seria a última coluna implícita); ver D-10.
- `idx_events_agent_ts`: mantido; sem ele (b) leria a sessão inteira (21 mil linhas, ~5 ms) e a cascata agente → eventos varreria `events`.
- `idx_events_redact`: mantido; custa 14,5 B por evento e torna o reprocesso linear em vez de rodar `SCAN events` por lote.
- **Rejeitado:** `idx_events_session_kind (session_ref, kind, ts_ms)` para (c): ganharia ~3 ms numa sessão de 21 mil eventos e custaria ~25 B por evento (~125 MB com 5 milhões). Sem índice por `status`/`agg_state` em `sessions`.
- **Remover do rascunho:** `tasks idx(session_ref)` (o `UNIQUE (session_ref, tool_use_id)` já cobre).

**Recomendação para dados-pipelines sobre (f).** A forma literal do briefing (`IN (subconsulta)` + `ORDER BY seq`) não varre `events`, mas hoje exige ordenar todos os pendentes (com 5 milhões pendentes, é tudo) a cada lote, e **o plano muda depois do `ANALYZE`** (que o `PRAGMA optimize` do `close()` dispara). Use um laço por versão antiga: `SELECT seq FROM events WHERE redact_ref = :v AND seq > :after ORDER BY seq LIMIT 500` (plano estável, sem ordenação, antes e depois de `ANALYZE`; testado). O cursor é só o último `seq`.

**Cursor da timeline.** `(ts_ms, seq) > (?, ?)` com `ORDER BY ts_ms, seq` usa o índice e não pula nem repete linhas com o mesmo `ts_ms` (teste `keyset pagination ... share a timestamp`). Para `listSessions` use `ORDER BY last_event_ms DESC, id` (ASC no desempate): é o que o índice entrega sem ordenar.

## 8. Retenção, exclusão e LGPD

- **Retenção:** nenhuma automática (RF-05; decisão do usuário). Tudo fica até o usuário apagar.
- **Direito de exclusão = "Apagar projeto"** (ou sessão), com confirmação nativa (REC-13), em ordem: (1) `PRAGMA secure_delete = ON` na conexão que apaga (zera o conteúdo das páginas liberadas); (2) `DELETE FROM events WHERE seq IN (SELECT seq FROM events WHERE session_ref = ? LIMIT 5000)` repetido até acabar (mantém transações curtas e o WAL pequeno); (3) `DELETE FROM sessions`/`projects` (a cascata leva agentes, agregados, snapshots, tarefas, ondas); (4) `PRAGMA wal_checkpoint(TRUNCATE)` (o conteúdo antigo também está no `-wal`); (5) `VACUUM` (reescreve o arquivo; `incremental_vacuum` só devolve páginas e não reescreve as que ficaram parcialmente cheias). O evento `user_action` `delete_project` não pode ficar numa sessão que a própria exclusão apaga (a trilha do projeto apagado some com ele): onde registrá-lo é decisão da ingestão (dados-pipelines).
- **Dados pessoais no banco:** `dir`/`dir_key`/`name` do projeto, `title`, `first_prompt`, `target`, `payload`, `path`, `description`, `*_json`, `content_sha256` (ver cada entidade). Tratamento: mascaramento antes de gravar (`redact_version` por evento, REC-06/23); só local; nenhuma exportação fora do store mascarado (REC-24b); sem coluna de e-mail, nome ou documento.
- **Backups automáticos (SR-127).** Antes de uma migration num banco existente, `openDatabase` copia o arquivo (`VACUUM INTO`, só páginas vivas) para `<db>.bak-v<versão>-<data>`, verifica a cópia com `quick_check` e mantém as 3 mais novas. Elas têm o conteúdo dos projetos: `deleteProject` e `reprocessRedaction` (quando muda algo) as removem (SR-125, DB-08), o que também vale para os projetos que o usuário ainda não apagou (a próxima migration refaz a cópia).
- **Backup.** Com o app **fechado**: copiar `escritorio.db` (e, se existirem, `-wal` e `-shm`; com o app fechado o WAL já foi incorporado e removido). Com o app **aberto**: nunca copiar o arquivo; usar `db.sqlite.backup(destino)` (API de backup online do better-sqlite3) ou `VACUUM INTO 'destino.db'` (cópia compacta e consistente, sem tocar no original; exige espaço livre ≈ o tamanho do banco). O backup tem o mesmo conteúdo pessoal do original: o destino é escolha e responsabilidade do usuário.

## 9. Migrations

- Pastas `src/migrations/NNNN_nome/{up,down}.sql`; executor em `migrate.ts`: `migrateUp(db, { to? })`, `migrateDown(db, { to })`, `listMigrations`, `currentVersion`, `loadMigrationFiles`. Tabela `schema_migrations(version, name, checksum, applied_ms)`.
- **Transação por migration** (`BEGIN IMMEDIATE`) junto da linha de `schema_migrations`: falha desfaz tudo (testado para `up` e `down`). Duas conexões que migram ao mesmo tempo: a segunda espera o lock, vê a versão aplicada e não faz nada.
- **Checksum:** SHA-256 do `up.sql` com `\r\n` normalizado para `\n` (um checkout com CRLF no Windows não pode quebrar o banco do usuário). Migration aplicada e editada = `CHECKSUM_MISMATCH`; banco com versão que esta build não conhece (app mais antigo abrindo banco mais novo) = `UNKNOWN_APPLIED_VERSION`; número menor que a mais nova aplicada e nunca aplicado = `OUT_OF_ORDER`.
- **Reversibilidade:** `up -> down(0) -> up` gera o mesmo `sqlite_master`; cada `down` de uma sequência de 3 versões restaura exatamente o esquema da anterior (`migrate.test.ts`).
- **Numeração:** `0001_init` modelagem; `0002_audit_append_only` (SR-128, só dois triggers; `down` os remove); `0003_session_status_ms` (coluna `sessions.status_ms`, `ts` do último status posto por fonte confiável sdk/app; a sessão hospedada compara com ela, não com `last_event_ms`); a próxima é `0004_*`. Ninguém edita uma migration aplicada.
- **Limites do SQLite que valem para quem escrever migration:** `PRAGMA foreign_keys` não muda dentro de transação (use `PRAGMA defer_foreign_keys = ON` para reconstruir tabela); `CREATE INDEX` bloqueia escritores enquanto monta (segundos para milhões de linhas; não existe `CONCURRENTLY`); `ALTER TABLE ADD COLUMN` com `NULL` ou *default* constante é instantâneo, sem reescrever; `DROP COLUMN` reescreve a tabela inteira.
- **Plano zero downtime para mudar `events`** (não implementado; roteiro): `ADD COLUMN` nula é a única mudança in-place. Mudança estrutural (tipo de coluna, p. ex. `dedup_key` para BLOB de hash, D-05) em 5 milhões de linhas: (1) migration `expand`: criar `events_v2` com o formato novo e os mesmos índices; (2) o ingestor passa a escrever nas duas (ou só na nova, com a leitura caindo para a antiga por `seq` menor que o corte); (3) copiar em lotes de 50 mil por `seq` (`INSERT INTO events_v2 SELECT ... WHERE seq > ? ORDER BY seq LIMIT ...`), fora da migration, idempotente, retomável, com checkpoint; (4) migration `swap` curta: `ALTER TABLE events RENAME TO events_old; ALTER TABLE events_v2 RENAME TO events;` em transação; (5) release seguinte: `DROP TABLE events_old` e `VACUUM`. `event_payloads` e `user_actions` apontam para `seq`, que a cópia preserva, então não mudam. Como o app é local e abre o banco sozinho, "sem downtime" aqui significa: o app abre e opera durante a cópia em segundo plano.

## 10. Decisões

| # | Decisão | Alternativas descartadas e por quê |
|---|---|---|
| D-01 | SQLite `STRICT` em todas as tabelas | Sem `STRICT`: o SQLite aceitaria texto em coluna inteira e `NULL`-por-engano passaria. Postgres/Prisma: ADR-005. |
| D-02 | Chave interna `INTEGER` (rowid); id público em `TEXT UNIQUE` | UUID como PK: 36 bytes em cada FK e em cada índice de `events` (+30 B por evento) e inserções fora de ordem. O id público continua o do contrato. |
| D-03 | Instantes `INTEGER` em ms (`*_ms`) | ISO 8601 em `TEXT`: 24 bytes contra 4 a 6, comparação por texto, conversão a cada leitura. O contrato só exige ms; sub-ms é descartado de propósito. |
| D-04 | `kind` e `source` em `TEXT` com `CHECK` | Inteiro com tabela de referência: economiza ~10 B por evento (~50 MB com 5 milhões, ~1 %), mas esconde o valor em toda consulta e exige `JOIN` ou mapa em cada leitura. `TEXT` + `CHECK` é legível no `sqlite3` e a diferença não muda a faixa do PLANO. Reabrir se o tamanho real passar de 5 GB. |
| D-05 | `dedup_key TEXT UNIQUE`, `NULL` quando seria `event\|<event_id>` | (1) Indexar sempre: dobra o índice de identidade onde só existe `event_id`. (2) **Hash de 16 bytes (`BLOB`)** no lugar do texto: **mede −143 B por evento (−18 %: 809 → 666 B; ~0,7 GB a menos com 5 milhões)**, com colisão desprezível (2^-128), ao custo de a chave não ser legível e de mudar o tipo que os subs já assumem. Não adotado em `0001` para não quebrar a ingestão em paralelo e porque 4,05 GB está dentro da faixa; é a primeira alavanca se a medição real passar de 4,5 GB, e o plano de troca está na seção 9. Variantes medidas (apenas tabela `events` + índices, bytes/evento): atual 488,5; sem `seq` nos índices 475,4; hash 345,5; hash + `event_id` BLOB 302,5; as três 289,3. |
| D-06 | Payload em `event_payloads`, comprimido, `enc` 0/1/2 com dicionário estático v1 | Payload na própria linha de `events`: leitura de colunas quentes passa a puxar ~900 B por linha. Sem compressão: +0,6 GB por milhão de eventos. Dicionário de 24 KB: mesmo tamanho, 2× mais lento. Nível 6: ~1 % menor, bem mais lento. |
| D-07 | `agents.agent_id = ''` para a thread principal | `NULL`: `UNIQUE (session_ref, agent_id)` permite várias linhas com `NULL`, quebrando a unicidade da thread principal. `'main'`: pode colidir com um `agent_id` real. `''` nunca colide com `^[A-Za-z0-9_-]{1,64}$`. |
| D-08 | Agregados materializados por sessão, refresh recalcula a sessão inteira | Consulta ao vivo em `events`: um `GROUP BY kind` simples sobre 195 mil eventos leva ~110 ms, ~0,56 s por milhão, antes de decodificar payload para tarefas e lacunas; a métrica de projeto (≤300 ms com 1 milhão, RNF-07) não cabe. Agregado incremental: dá número errado com evento fora de ordem (caso de borda 2 de `metricas.md`). |
| D-09 | `seq` sem `AUTOINCREMENT` | `AUTOINCREMENT` cria `sqlite_sequence` e uma escrita a mais por linha, só para garantir que o número nunca se repita depois de apagar o último evento. Quem guarda `seq` (cursor de reprocesso, snapshots) o guarda junto da sessão que o apagar leva consigo, e evento novo nasce com a versão atual do `redact`. |
| D-10 | `seq` explícito em `idx_events_session_ts` e `idx_events_agent_ts` | Omitir (o rowid já é a última coluna): −13 B por evento, plano idêntico (medido). Mantido explícito porque o rascunho e os repos o descrevem assim e a leitura do DDL fica autoexplicativa; trocar custa um `DROP/CREATE INDEX`. |
| D-11 | `parent_ref`, `caller_agent_ref`, `executor_agent_ref`, `critical_lead_ref` sem FK | FK para `agents` obrigaria um índice em cada uma; sem índice, cada agente apagado pela cascata da sessão varre `tasks`/`waves`. As tabelas são reconstruídas por sessão e apagadas com ela, então a integridade vem da cascata de `sessions`. |
| D-12 | Sem índice por `kind` | `(session_ref, kind, ts_ms)` ganha ~3 ms em sessão de 21 mil eventos e custa ~25 B por evento (~125 MB com 5 milhões). |
| D-13 | Executor de migrations próprio, checksum do `up.sql` normalizado para LF | `drizzle-kit`/migrator: não tem `down`. Checksum sem normalizar: `core.autocrlf` no Windows mudaria o hash. |
| D-14 | `STRICT`, `WITHOUT ROWID` e `CHECK` só no DDL; o Drizzle descreve o resto | Drizzle 0.45 não expressa `STRICT` nem `WITHOUT ROWID`; duplicar os `CHECK` em TypeScript não protege nada (o banco já recusa). O teste de equivalência cobre tabelas, colunas, tipos, `NOT NULL`, *default*, PK, `UNIQUE`, FK/`ON DELETE` e índices (ordem e `DESC`). |
| D-15 | `CHECK` de coerência entre colunas: `(kind = 'user_action') = (source = 'app')`, tokens só em `usage`, grupos de tokens todos-ou-nenhum, `dedup_key <> 'event\|'\|\|event_id` | Validar só na ingestão: um bug na ingestão gravaria lixo que as métricas somariam. O custo por `INSERT` é desprezível (8.900 eventos/s medidos com tudo ligado). |
| D-16 | `redact_versions` com interning | String de até 64 caracteres em cada evento: +30 B por evento. |
| D-17 | `PRAGMA optimize` no `close()`; consultas escritas para planos estáveis | Não rodar `ANALYZE`: o planejador sem estatística escolhe pior entre `idx_events_agent_ts` e `idx_events_session_ts`. Rodar sem testar: planos mudam (visto em (f)). Os testes de plano rodam antes e depois de `ANALYZE`. |
| D-18 | `mmap_size` não habilitado | SQL de 20 mil eventos já leva 73 a 150 ms; sem ganho medido que compense o risco. |
| D-19 | `metrics_version` é `INTEGER` (≥1), não o texto "1.0" de `metricas.md` | Comparar versões antigas com `<` na consulta de "agregados a recalcular". O warehouse mapeia o 1.0 do documento para 1. |
| D-20 | `0001_init` já inclui todas as tabelas de agregado, `tasks`, `waves` e snapshots | Criar as tabelas de agregado só na 0002: bloquearia o warehouse por esperar a modelagem. |
| D-21 | Valores de `origin` e `status` sem *default* | A ingestão sabe a origem (externa por hook, hospedada pelo SDK); *default* mascararia um erro dela. |

## Desvios do rascunho do comum §4.2

Registrados em destaque no relatório da tarefa; resumo:
1. `tasks`: **removido** o `idx (session_ref)` (redundante com o `UNIQUE (session_ref, tool_use_id)`).
2. `tasks.caller_agent_ref`, `executor_agent_ref`, `waves.critical_lead_ref`: `INTEGER` **sem FK** (o rascunho dizia "ON DELETE CASCADE a partir de sessions/agents"; as FKs que cascateiam são as de `session_ref`/`agent_ref`). Ver D-11.
3. `event_payloads.enc`/`replay_snapshots.enc`: aceitam 0, 1 e **2** (deflate com dicionário v1).
4. `session_aggregates.metrics_version`: `INTEGER ≥ 1` (D-19).
5. **`CHECK`s novos que podem recusar escrita** (para ingestão e warehouse): `(kind='user_action') = (source='app')`; `last_event_ms >= started_ms` em `sessions` e `last_ms >= first_ms` em `agents` (a ingestão usa mín./máx., nunca "o último que chegou"); `dedup_key <> 'event|'||event_id`; tokens e `model` só em `kind = 'usage'`; `agent_metrics`: aberto ⇔ `end_ms IS NULL` e aberto sem `duration_ms`; `sessions.first_prompt ≤ 200`, `title ≤ 256`, `tasks.description ≤ 200`; `projects`: `dir_key = ''` ⇔ `dir IS NULL`.
6. `agent_files.path`: deve guardar a forma `normalizePath` (convenção 9; exportada por `project-key.ts`), porque a unicidade da PK depende dela.
7. `fromEventRow` recebe um quinto argumento `refs` (`session_id`, `project_dir`, `redact_version`), além de `(row, payload, userAction, agent)`: sem ele não há de onde tirar esses três campos.
8. `WITHOUT ROWID` em `agent_tool_stats`, `agent_model_tokens`, `agent_files`, `waves`.

## Evidência e como reproduzir
`pnpm --filter @escritorio/db test` roda os testes de migrations, schema == banco, constraints e cascatas, mapping (3 fixtures), codec, `project-key`, PRAGMAs em arquivo temporário e planos de consulta (com ~56 mil eventos para ficar rápido; as medições deste documento foram feitas com ~200 mil por script avulso que usa as mesmas consultas de `src/evidence-queries.ts`). Dicionário de payload: montado a partir das formas distintas de payload das fixtures e das amostras do spike, mantendo as formas mais frequentes até 8 KB; o resultado está congelado em `payload-dictionary.ts` e seu SHA-256 fixado em `payload-codec.test.ts`.
