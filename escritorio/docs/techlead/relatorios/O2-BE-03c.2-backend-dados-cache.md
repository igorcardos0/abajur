STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O2-BE-03c.2 | Agente: backend-dados-cache | Rodada 1 (em paralelo com a .1) | Modelo: Opus (sem subagentes)

## O que foi feito

### A. Ingestor (`apps/desktop/src/main/ingest/**`)
- **`createIngestService(options)`** (`index.ts`) implementa `IngestService` e `DataQueries` sem mudar `ports.ts`.
  - Fachada no main e motor (`engine.ts`) num `worker_thread` (`worker/entry.ts`, o que o `tsdown.config.ts` já procura). Os dois lados conversam por `MessageChannel`, com zod estrito nos dois sentidos (`protocol.ts`).
  - `mode: 'inline'` roda o mesmo motor na thread de quem chama. Se o `workerPath` não existe, cai para inline e emite `worker_entry_missing`.
  - Nos testes, o worker carrega o `.ts` direto: o Node 24 tira os tipos e os imports `@escritorio/*` funcionam.
- **Watchdog**:
  - o worker manda batimento a cada 500 ms;
  - antes de cada trabalho limitado, declara `busy{job, ranges}` (lote, refresh, reprocesso, limpeza, consulta, delete);
  - estourou o limite do trabalho, ou ficou 10 s em silêncio fora de um trabalho: `terminate()` e reinício;
  - o reinício tem orçamento de 3 por minuto. Passou disso: `ingest: 'stopped'` e `lastErrorCode: 'worker_crashed'`, e as consultas respondem `HOST_UNAVAILABLE`.
- **Linha que trava o worker** (SR-047):
  - o trecho do spool do lote em curso ganha um *strike*;
  - com 1 strike, o próximo worker relê aquelas linhas uma por lote, para achar a culpada;
  - com 2 strikes, a linha vira evento só com metadados (`payload_error: redact_failed`), em falha fechada.
- **Spool**:
  - `ensureDataDirs` de `@escritorio/hooks` roda antes de tudo, no main e no worker;
  - layout `<dia>\<sessão>.jsonl`, `-r<N>.jsonl` e `unknown.jsonl`; arquivo só é lido se o caminho real for arquivo regular dentro do spool (link ou junção é recusado);
  - arquivos novos chegam por `fs.watch` recursivo e por varredura de reserva a cada 250 ms, em todas as pastas de dia.
- **Tail com checkpoint** (`line-tail.ts`, `checkpoint-store.ts`):
  - cada arquivo guarda o offset logo depois do último `\n` **confirmado no banco**, mais o `birthtime`;
  - `<dataDir>\ingest\checkpoints.json` é gravado de forma atômica (tmp + fsync + rename, com nova tentativa em EPERM/EBUSY) **depois do commit**;
  - linha parcial espera completar;
  - leitura em streaming, 1 MiB por passo;
  - acima de 8 MiB, a linha não fica em memória: guardo 64 KiB do começo e do fim e pulo até o `\n`;
  - checkpoint corrompido, offset fora de fronteira de linha ou `birthtime` diferente fazem o arquivo ser relido do zero. É seguro porque o banco é idempotente: o desenho é "pelo menos uma vez + idempotente".
- **Lote** (`pipeline.ts`):
  - `normalizeSpoolLine` faz a cópia segura sem `__proto__`/`constructor`/`prototype`;
  - depois vem `redactNormalizedEvent` e então `ingestBatch(db, eventos, { validate: true })`;
  - fecha em 500 eventos, 50 ms ou 16 MiB de texto, o que vier antes.
- **Linhas ruins**:
  - erro de linha vira contador por código (o primeiro de cada código vai para `warn`) e entra em `ingest\quarantine.jsonl` só com metadados (arquivo, offsets, código, nunca conteúdo);
  - linha >8 MiB vira a linha só com metadados do contrato (`too_big`), montada com o envelope e os ids salvos do começo e do fim;
  - JSON quebrado seguido de um envelope inteiro (escritor morto no meio da linha, HK-04) tem o envelope recuperado;
  - evento envenenado (`REJECTED_EVENT`) é separado pelo `index` e o resto do lote é gravado.
- **`submit`** (`sdk`, `app`, `transcript`):
  - cópia segura e `NormalizedEventSchema` estrito;
  - cada origem só aceita a sua combinação de `source`/`kind`; `app` recebe o `project_dir` da sessão já conhecida;
  - o evento é mascarado de novo e entra no mesmo lote;
  - no modo worker, cada `submit` tem número de sequência e o worker confirma (`ack`) depois do commit. A fachada reenvia o que não foi confirmado quando o worker reinicia.
- **Depois do commit**:
  - `onIngested` só com os `inserted_event_ids`, já mascarados e na forma do contrato;
  - `onTargetEnded` para cada `agent_end` com `agent_id` e para cada `session_end` (`agentId: null`) realmente novos.
- **Estado**:
  - `catching_up` até a primeira varredura completa sem atraso, `live` depois, `stopped` em falha;
  - `pendingEvents` = bytes não lidos ÷ tamanho médio de linha observado, mais o buffer;
  - `lastEventAt` vem do banco na abertura;
  - disco cheio ou I/O: o checkpoint não anda, o estado vai para `stopped` com `disk_full`/`io_error`, há backoff de 0,5 s a 30 s e nada se perde;
  - `BUSY`: backoff sem `stopped`.
- **Trabalhos em ocioso**:
  - `refreshDirtyAggregates({limit:1})` no máximo 1 vez por segundo, só sem lote em andamento;
  - leituras de métricas com `refresh: 'none'`. Uma sessão nunca materializada é atualizada uma vez, sozinha (`NOT_COMPUTED` → refresh daquela sessão);
  - reprocesso (REC-23): `countPendingRedaction > 0` na abertura leva a `reprocessRedaction` em fatias de 1 lote (`shouldStop`), retomável. Ele para sozinho se só sobrarem eventos cujo `redact` falha (`reprocess_stalled`).
- **Limpeza do spool** (SR-048):
  - só arquivos com checkpoint = tamanho, sem linha em voo, ociosos há ≥ 10 min ou de dia anterior, depois do commit e do checkpoint gravado, com caminho real dentro do spool;
  - o arquivo é **renomeado** para `<nome>.c<hex>.jsonl` e só é apagado 5 s depois, se não cresceu. Um hook que abriu o arquivo antes do rename escreve num arquivo que ainda leio; um hook que abre depois cria um arquivo novo, lido do zero;
  - pastas de dia vazias de dias anteriores são removidas.
- **Consultas** (`queries.ts`):
  - todas rodam no worker, com zod também na entrada, `Result` e problemas RFC 9457 de texto fixo;
  - mapeamento de `RepoError`: `SESSION_NOT_FOUND`; `PROJECT_NOT_FOUND` → `NOT_FOUND`; `INVALID_CURSOR`/`INVALID_ARGUMENT` → `VALIDATION_FAILED`; `BUSY` → `HOST_UNAVAILABLE`; o resto → `INTERNAL_ERROR`, com código em `warn`;
  - `SessionRow.eventCount` vem da coluna `sessions.event_count`. `activeAgentTypes` sai de 2 statements por página (até 200 sessões), com a mesma definição de `activeAgents` do banco (dois lookups UNIQUE de `dedup_key` por agente, P-10). No máximo 33 tipos, sem repetição e sem `''`. **Não precisou mudar o `packages/db`**;
  - `getLastAssistantMessage`: o subagente usa o seu `agent_end`, o main usa o último `stop`;
  - `deleteProject` primeiro grava o que já estava lido e depois chama `deleteProject(..., {vacuum:'full'})`, serializado com a ingestão porque roda na mesma thread;
  - método extra `getAgentTaskId` (ID da tarefa do subagente, tirado de `listTasks`, pela regra das métricas).
- **`stop()`**: para o tail e os trabalhos, termina o lote, persiste o checkpoint e fecha o banco (`close()` roda `PRAGMA optimize`). O worker tem 15 s; depois disso, `terminate()`.

### B. Transcripts e documentos (`apps/desktop/src/main/transcripts/**`)
- **`path-policy.ts`** (SR-044/045):
  - a etapa **léxica** não faz nenhuma chamada ao fs. Recusa UNC, `//`, `\\?\`, `\\.\`, ADS `:`, NUL, `..`/`.`, segmento terminado em ponto ou espaço, nomes reservados (`NUL`…), caminho fora da raiz e extensão errada;
  - a etapa de **fs** faz `lstat` em cada componente a partir da raiz (sem link nem junção), exige arquivo regular e confere o caminho real dentro do caminho real da raiz.
- **`createTranscriptReader`**:
  - recebe dos eventos ingeridos os `transcript_path`/`agent_transcript_path`, que confirmei preservados depois do normalizador e do `redact`. Os arquivos de subagente também são derivados pelo `agent_id`;
  - só segue `.jsonl` dentro de `<claudeConfigDir>\projects\`;
  - tail com checkpoint próprio (`<dataDir>\transcripts\checkpoints.json`), teto de 8 MiB por linha e de 512 MiB por arquivo;
  - **allowlist** (SR-046): de cada linha `assistant` monta um objeto novo, só com `sessionId`, `agentId`, `timestamp`, `message.id`, `model` e os 4 contadores de tokens, e passa por `normalizeTranscriptLine`. `api-request-blob`, `attachment` e o texto das mensagens nunca entram;
  - o pai vem de `agent-<id>.meta.json` (`parentAgentId`; sem ele, o pai é o main). O arquivo do subagente só é lido depois do meta, ou 5 s depois do fim, ou 60 s depois de visto;
  - linha com `sessionId` de outra sessão é recusada; a identidade do arquivo vale mais que o `agentId` da linha;
  - os eventos são mascarados e entregues com `submit(…, 'transcript')`. Linha sem `message.id` é descartada, para manter a idempotência;
  - para de seguir arquivo de sessão ou agente encerrado e ocioso há 30 s, e qualquer arquivo parado há 2 h.
- **`createSessionDocuments`**:
  - lê só `<projectDir>\docs\techlead\status.md` e `relatorios\*.md`, com `projectDir` absoluto e local;
  - lê no máximo 1 MiB (UTF-8 com substituição, sem partir sequência no corte), aplica `redactText` e devolve no máximo 64 KiB (`capText` não parte marcador `[REDACTED:…]` nem par substituto), com `truncated`;
  - `wave` só quando uma das 10 primeiras linhas não vazias começa por "Onda N de M" (marcadores markdown permitidos), com 1 ≤ N ≤ M;
  - relatório do agente: primeiro `<taskId>-<agent_type>.md`, depois o `*-<agent_type>.md` mais recente com mtime ≥ início do agente (folga de 2 s), e por fim `last_assistant_message` mascarado;
  - `relativePath` é sempre relativo. Agente desconhecido dá `AGENT_NOT_FOUND`.

## Arquivos
- criado: `apps/desktop/src/main/ingest/index.ts` — `createIngestService` (entrada pública)
- criado: `apps/desktop/src/main/ingest/service.ts` — fachadas inline e worker, watchdog, reinício, ack de `submit`
- criado: `apps/desktop/src/main/ingest/engine.ts` — motor: spool, lotes, estado, trabalhos em ocioso, limpeza, consultas
- criado: `apps/desktop/src/main/ingest/worker/entry.ts` — entrada do worker (gera `dist/main/ingest-worker.mjs`)
- criado: `apps/desktop/src/main/ingest/protocol.ts` — mensagens zod main ↔ worker
- criado: `apps/desktop/src/main/ingest/queries.ts` — `DataQueries` sobre o banco, problemas RFC 9457
- criado: `apps/desktop/src/main/ingest/pipeline.ts` — linha → evento, só metadados, validação de `submit`
- criado: `apps/desktop/src/main/ingest/line-tail.ts` — leitor de linhas em streaming com teto
- criado: `apps/desktop/src/main/ingest/checkpoint-store.ts` — checkpoint atômico (spool e transcripts)
- criado: `apps/desktop/src/main/ingest/spool-files.ts` — layout e segurança dos caminhos do spool
- criado: `apps/desktop/src/main/ingest/constants.ts` — limites, com a origem de cada um
- criado: `apps/desktop/src/main/ingest/test-support.ts`, `child-ingest.fixture.ts` — apoio aos testes (pastas temporárias, filho do teste de kill)
- criado: `apps/desktop/src/main/ingest/{units,engine,worker}.test.ts` — testes
- criado: `apps/desktop/src/main/transcripts/{index,reader,documents,path-policy,text-cap}.ts` — leitor de transcripts e documentos da sessão
- criado: `apps/desktop/src/main/transcripts/transcripts.test.ts` — testes
- não alterados: `ingest/ports.ts`, `transcripts/ports.ts`, `packages/**`, `src/main/index.ts`, `ipc/**`
- criado: este relatório

## Verificação (evidência)
- `pnpm --filter @escritorio/desktop exec vitest run src/main/ingest src/main/transcripts --maxWorkers=4` → **4 arquivos, 52 testes passando, 39,6 s** (rodado 3 vezes, todas verdes).
- `tsc --noEmit` (desktop) e `tsc --noEmit -p scripts` → **0 erros em `src/main/ingest/**` e `src/main/transcripts/**`**.
  - `pnpm --filter @escritorio/desktop typecheck` falha **só** em `src/main/ipc/handlers.test.ts(27)`, que não acha `./mappers.test-fixtures.ts`. É da frente .1, em andamento.
- `eslint src/main/ingest src/main/transcripts --max-warnings 0` → **limpo**.
  - O `pnpm --filter @escritorio/desktop lint` acusa 12 erros só em `src/main/ipc/{handlers.test,register.test,test-support}.ts` (frente .1).
- `npx tsdown` (desktop) → gera `dist/main/ingest-worker.mjs` (476 KB, `failOnWarn` passou).
  - Smoke: `WorkerIngestService` com esse bundle e `migrationsDir = packages/db/src/migrations` ingere 2 linhas e devolve `listSessions` com `eventCount = 2`.
- **Exe real**:
  - os 39 payloads de `tests/fixtures/spike/payloads/hooks/*.json` passam por `escritorio-hook.exe observe` (filho com `windowsHide: true`, `LOCALAPPDATA` e `CLAUDE_PROJECT_DIR` apontando para pasta temporária, env mínimo);
  - os 39 eventos chegam ao banco pelo worker;
  - `listSessions` traz a sessão `2420a440…` com `eventCount > 10`; `getSessionTimeline` contém `agent_end`; `getSessionContext.projectDir` é a pasta temporária.
- **RNF-03**, 5 sessões intercaladas gravando no spool, em 4 cenários:

  | Cenário | Linhas gravadas | Banco | Duplicados | `onIngested` repetido |
  |---|---|---|---|---|
  | `terminate()` do worker 2× no meio, reinício automático | 600 | 600 | 0 (`count(DISTINCT event_id)` = 600) | 0 |
  | o mesmo, com rotação `-r2` | 600 | 600 | 0 | 0 |
  | processo filho inteiro morto com `SIGKILL` (`TerminateProcess`) aos 250 eventos e relançado | 500 | 500 | 0 | — |
  | o mesmo, com `-r2` | 500 | 500 | 0 | — |

- **RNF-02** (do `append` no spool até o `onIngested`, worker real, relógio `performance.now()`, sem sleep fixo):
  - máquina: i5-13420H (12 threads), 16 GB, Windows 11, Node 24.22.0, com outras frentes usando a máquina;
  - carga: 5 sessões × 25 eventos/s × 4 s = 500 eventos;
  - 30 eventos pelo exe real usam o fim do processo do hook como instante do append (limite superior).

  | Execução | Origem | n | p50 | p95 | p99 | máx. |
  |---|---|---|---|---|---|---|
  | 1 | append direto | 500 | 69 ms | **91 ms** | **115 ms** | 149 ms |
  | 1 | exe real | 30 | 71 ms | 103 ms | 124 ms | — |
  | 2 | append direto | 500 | 69 ms | **100 ms** | **127 ms** | 141 ms |
  | 2 | exe real | 30 | 68 ms | 82 ms | 140 ms | — |

  Metas: p95 ≤ 1 s e p99 ≤ 2 s → **atendidas com folga de cerca de 10×**.
- **Linhas e checkpoint**:
  - linha > 8 MiB vira evento só com metadados `too_big`, sem o conteúdo, e a linha seguinte entra;
  - JSON inválido conta `line_invalid_json` e entra na quarentena sem conteúdo;
  - `__proto__` não aparece no payload e não polui `({})`;
  - checkpoint corrompido: relê tudo, 10 linhas no banco, 0 duplicadas, 0 `onIngested`;
  - linha parcial espera o `\n`.
- **Disco cheio simulado** (`PRAGMA max_page_count`, `SQLITE_FULL` de verdade): estado `stopped/disk_full` e checkpoint parado. Ao liberar, as 21 linhas entram e o estado volta a `live` sem erro.
- **`onTargetEnded`**: chamado uma vez para o SubagentStop (`agent01`) e uma para o SessionEnd (`null`). Relendo o spool inteiro (4 duplicados), não é chamado de novo.
- **Limpeza**: arquivo consumido é renomeado e apagado. Uma escrita nova com o mesmo nome é lida do zero (2/2 eventos) e o dia fica vazio.
- **Reprocesso**: um evento gravado com `redact_version` antiga e uma chave `sk-ant-…` sai com a versão atual e sem a chave.
- **Watchdog**: um lote preso pelo lock de escrita de outra conexão (`BEGIN EXCLUSIVE`) é morto (`worker_job_timeout_batch`). Passado o orçamento, o estado fica `stopped/worker_crashed` e as consultas respondem `HOST_UNAVAILABLE`. A linha com 2 strikes é gravada em falha fechada, sem o conteúdo.
- **SR-044**: 16 caminhos maliciosos são recusados sem nenhuma chamada a `lstat`/`realpath` (spy). Junção dentro de `projects` dá `link_or_junction`; o symlink de arquivo é testado quando o SO permite criá-lo.
- **SR-045**: UNC, `//`, relativo e `..` dão `not_allowed`; junção `docs\techlead` → fora dá `not_allowed`; um `status.md` de 50 MB devolve ≤ 64 KiB com `truncated: true`.
- **SR-046/IG-09**: transcript de fixture com um canário `sk-ant-api03-…` no texto de uma mensagem e numa linha `api-request-blob`. Depois da leitura, a busca de bytes no `.db` e no `-wal` dá **0 ocorrências**.
  - 4 eventos `usage`, com o pai `a5759d5ef3dbec82f` tirado do `meta.json`;
  - um `transcript_path` forjado fora de `projects` dá `transcript_path_outside_root`.
- Nenhuma pasta temporária `escritorio-ingest*`/`rnf0*`/`hook*`/`transcripts*` ficou para trás. Não li nem escrevi em `~/.claude` nem no `%LOCALAPPDATA%\Escritorio` real.

## Desvios do briefing
1. **Watchdog do lote em 8 s, não 2 s (SR-047)**.
   - O `busy_timeout` do banco é 5 s, e 2 s mataria uma espera legítima pelo lock de escrita.
   - O `terminate()` só completa quando o worker sai do código nativo: numa espera do SQLite, isso leva até 5 s.
   - Os limites estão em `constants.ts` e são configuráveis nos testes. **Peço decisão do lead-seguranca.**
2. **Relatório do agente**: o ID da tarefa vem de `listTasks` das métricas (tarefa cujo `executor` é o agente), não do prompt do `agent_start`.
   - O `SubagentStart` do hook não traz prompt; o prompt está no `PreToolUse` do `Agent`, que é o que as métricas já leem.
   - O `SessionDocumentsOptions.queries` (Pick sem esse método) usa o `getAgentTaskId` só quando o objeto o tem; sem ele, cai no "mais recente com mtime ≥ início".
3. **`activeAgentTypes`** exclui `agent_type` vazio (agente interno, ex.: resumidor do /compact).
4. **`now` das opções** só vale em `inline`: uma função não atravessa o MessagePort.
5. **`ensureDataDirs` não aplica ACL**, ao contrário do que diz o briefing: o próprio arquivo diz que a ACL do SR-012 é "tarefa da O2". Uso a função como está (cria e testa as pastas).
6. **Checkpoint dos transcripts** é gravado 2 s depois do `submit`, não depois do commit, porque a porta `submit` não devolve confirmação.
   - Queda nesse intervalo: só releitura, deduplicada por `message.id`.
   - Queda entre a gravação do checkpoint e o commit (cerca de 100 ms): pode perder o `usage` daquelas linhas. O risco é baixo e está registrado.

## Pendências e riscos
- **Pedido ao lead-backend #6 (porta)**: acrescentar `getAgentTaskId?(input:{sessionId, agentId}): Promise<Result<string|null>>` opcional a `DataQueries` e ao `Pick` de `SessionDocumentsOptions.queries`. Hoje funciona por duck typing com `ingest.queries`.
- **Pedido à composição (.3)**:
  - passar `migrationsDir: resolveMigrationsDir(app.getAppPath())`, porque o `DEFAULT_MIGRATIONS_DIR` empacotado aponta para `dist/main/migrations/` (vazio), e passar `workerPath = dist/main/ingest-worker.mjs`;
  - ligar `ingest.onIngested → transcriptReader.observe` e `transcriptReader.submit → ingest.submit`;
  - `createSessionDocuments({ queries: ingest.queries })`;
  - `ingest.stop()` fora do caminho crítico de fechar a janela.
- **Pedido ao lead-infra**: validar o worker dentro do Electron 45. O `better-sqlite3` compilado para o ABI do Electron no `worker_thread` do main não foi testado: os testes rodam em Node 24, e o `rebuild:native` deixa o binário no ABI correto?
- **Pedido ao lead-seguranca / dono de `packages/hooks`**: ACL do SR-012 na pasta `spool` (`ensureDataDirs` não aplica). Pedir também a decisão sobre o desvio 1.
- **Pedido à frente .1**: `SessionRow` sai com `eventCount` e `activeAgentTypes` (até 33, sem `''`). O contrato v1.2 deve aceitar lista vazia.
- **Riscos**:
  - a quarentena de lote que trava o worker fica só em memória: com o app inteiro morto, a mesma linha é tentada de novo, uma vez;
  - eventos de `submit` (SDK/app) ainda no buffer se perdem se o **processo** inteiro cai. No reinício só do worker, são reenviados;
  - o hook grava `redact_version` 1.0.2 e o TS está em 1.0.3. O ingestor remascara e grava a 1.0.3 (RX-30), mas a divergência entre os dois redacts continua (lead #2/#3).
