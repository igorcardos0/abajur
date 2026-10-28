# Tarefa O2-BE-03c.2 — Ingestor do spool, consultas ao banco, leitor de transcripts e documentos da sessão
Para: backend-dados-cache | De: lead-backend #6 | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: opus | Rodada 1 (em paralelo com a .1)

## Contexto
Leia primeiro `docs/techlead/tarefas/O2-BE-03c._comum.md` (produto, regras, portas, escopos, verificação) e a
tarefa-mãe `docs/techlead/tarefas/O2-BE-03c-lead-backend.md`. Os hooks nativos gravam cada evento numa linha do spool
(`%LOCALAPPDATA%\Escritorio\spool`); você leva essas linhas ao banco sem perder nem duplicar nada, mesmo com o app morto
no meio, e serve as leituras que o IPC (frente .1, em paralelo) expõe ao renderer. Não há NestJS, Prisma nem Redis aqui:
é Node 24 dentro do Electron 45, com `@escritorio/db` (better-sqlite3 **síncrono**, Drizzle).

## Objetivo
Implementar `IngestService`/`DataQueries` (`apps/desktop/src/main/ingest/ports.ts`) e `TranscriptReader`/
`SessionDocuments` (`apps/desktop/src/main/transcripts/ports.ts`) com RNF-02 e RNF-03 medidos.

## Entregáveis

### A. Ingestor (`apps/desktop/src/main/ingest/**`)
`createIngestService(options: IngestServiceOptions): IngestService` em `ingest/index.ts` (as portas já existem; não
mude assinaturas).
1. **Processo**: o banco, o `redact` e a ingestão rodam num `worker_thread` (REC-02, SR-047), entrada
   `ingest/worker/entry.ts` (a infra vai gerar `dist/main/ingest-worker.mjs`, pedido já registrado). Fachada no main +
   motor no worker, conversando por `MessagePort` com mensagens validadas por zod nos dois sentidos (SR-078). O mesmo
   motor roda em `mode: 'inline'` (testes e fallback quando o `workerPath` não existe; aviso `worker_entry_missing`).
   Watchdog: batimento do worker; travou ou caiu → reinicia (no máximo N vezes por minuto) e, passando o limite,
   `ingest: 'stopped'` com `lastErrorCode: 'worker_crashed'`. Nos testes o worker pode carregar o `.ts` direto (Node 24
   tira os tipos); confira que funciona com os imports de `@escritorio/*`.
2. **Spool** (layout real em `packages/hooks/native/crates/escritorio-hook/src/spool.rs` e `docs/contratos/eventos.md`):
   `<dataDir>\spool\<AAAA-MM-DD>\<sha256 da sessão>.jsonl`, rotação `<nome>-r<N>.jsonl` (N = 2, 3, …) a partir de 64 MiB,
   e `unknown.jsonl`. **Antes de tudo**, crie `<dataDir>\spool` (lição do MSIX; veja `ensureDataDirs` em
   `@escritorio/hooks`, que já aplica a ACL do SR-012, e use-o se servir). Descubra arquivos novos com `fs.watch` + varredura
   periódica de reserva (curta o bastante para RNF-02), em todas as pastas de dia ainda não consumidas.
3. **Tail com checkpoint**: por arquivo, o deslocamento em bytes da última linha completa (`\n`) **já confirmada no
   banco**; persistido com escrita atômica (tmp + fsync + rename) em `<dataDir>\ingest\checkpoints.json` **só depois** do
   commit do `ingestBatch`. Linha parcial no fim espera completar. Leitura em streaming com teto de 8 MiB por linha
   (SR-041): acima disso, conte, registre um evento só com metadados se o contrato permitir, e pule até o próximo `\n`,
   sem carregar o arquivo inteiro. Reenvio é seguro (idempotência por `event_id`/`dedupKey` no banco): o desenho é
   "pelo menos uma vez + idempotente".
4. **Lote**: `JSON` seguro (cópia sem `__proto__`, `packages/contracts/src/json.ts`) → `normalizeSpoolLine`
   (`@escritorio/contracts`) → `redactNormalizedEvent` (`@escritorio/core/redact`, defesa em profundidade; o hook já
   mascarou) → `ingestBatch(db, eventos, { validate: true })`. Fecha o lote em 500 eventos ou ~50–100 ms, o que vier
   antes. Erros de linha são contados por código (nunca o conteúdo); linhas inválidas não travam o arquivo.
5. **Outras origens** (`submit(eventos, origem)`): `sdk` (host do SDK, já normalizado e mascarado), `app` (`user_action`
   do controle: preencha `project_dir` nulo pela sessão já conhecida; `redact_version` constante do controle) e
   `transcript` (eventos `usage`). Valide com o schema do contrato, mascare de novo e entre no mesmo lote.
6. **Depois do commit**: `onIngested` com os eventos realmente novos (`inserted_event_ids` do resultado), já mascarados,
   na forma do contrato; `onTargetEnded` para cada `agent_end` com `agent_id` (SubagentStop) e `session_end`
   (`agentId: null`) persistidos (pedido O2-BE-03b §4: o controle encerra a fila e as paradas desses alvos).
7. **Estado**: `catching_up` enquanto houver atraso na abertura, `live` depois, `stopped` em falha; `pendingEvents`
   (estimativa honesta: linhas ou bytes restantes) e `lastEventAt`. Disco cheio/I/O no banco: não avança checkpoint,
   `stopped` com `disk_full`/`io_error`, nova tentativa com backoff, sem perder linha.
8. **Agregados em ocioso**: `refreshDirtyAggregates(db, { limit: 1 })` só sem lote em andamento; as leituras de
   métricas usam `refresh: 'none'` (relatório `O1-DA-01-lead-dados.md`, ressalva 1).
9. **Reprocessamento** (REC-23): na abertura, se `countPendingRedaction(db, REDACT_VERSION) > 0`, roda
   `reprocessRedaction({ currentVersion: REDACT_VERSION, redact })` em fatias, em ocioso, retomável; o adaptador usa as
   funções de `@escritorio/core/redact`.
10. **Limpeza do spool** (SR-048): apague só arquivos cujo checkpoint = tamanho, ociosos há ≥ 10 min (ou de dia anterior),
    depois do commit, e só dentro de `<dataDir>\spool`.
11. **Consultas** (`DataQueries`): todas no worker (o banco é síncrono), com `Result` e problemas RFC 9457
    (`SESSION_NOT_FOUND`, `NOT_FOUND`, `VALIDATION_FAILED` de cursor inválido, `INTERNAL_ERROR`); mapeie `RepoError`
    por código. `SessionRow.eventCount`/`activeAgentTypes`: calcule sem custo absurdo numa página de 200 (se exigir
    mudança no `packages/db`, escreva o pedido e entregue o melhor possível hoje). `getLastAssistantMessage`: do
    `agent_end` do agente (principal: o último `stop`). `getProjectDeletionInfo` e `deleteProject` (o `deleteProject` do
    banco já faz `secure_delete`, checkpoint `TRUNCATE` e `VACUUM`; serialize com a ingestão).
12. **Fim** (`stop()`): para o tail e os jobs, termina o lote corrente, persiste o checkpoint e fecha o banco
    (`close()` faz `PRAGMA optimize`, então a composição chama fora do caminho crítico de fechar a janela).
13. Banco: `<dataDir>\escritorio.db` por padrão da composição; `migrationsDir` opcional (sem ele, use o padrão do
    `packages/db`). Confira em `docs/dados/ingestao.md` o uso recomendado (lotes, WAL, leitor concorrente).

### B. Transcripts e documentos (`apps/desktop/src/main/transcripts/**`)
1. `createTranscriptReader(options: TranscriptReaderOptions): TranscriptReader` (spike `docs/techlead/spike-o0-be-01.md`
   §(h)): dos eventos ingeridos, pegue `transcript_path`/`agent_transcript_path` (confira onde ficam depois do
   normalizador e do `redact`); leia só se o caminho real ficar dentro de `<claudeConfigDir>\projects\`, for `.jsonl`
   regular e não escapar por link/junção (SR-044). Tail com checkpoint próprio (`<dataDir>\transcripts\checkpoints.json`),
   streaming e teto por linha. Extraia **só** a allowlist (SR-046): uso de tokens por mensagem (`assistant.message.usage`,
   com `message.id` para deduplicar) e o pai do subagente (`agent-<id>.meta.json` → `parentAgentId`), via
   `normalizeTranscriptLine` (`@escritorio/contracts`). Nunca ingira `api-request-blob`, `attachment` e afins. Mascare
   tudo (SR-050) e entregue por `submit(…, 'transcript')`. Pare de seguir arquivos de sessões encerradas e ociosas.
   **Em produção ele só lê** a pasta real do Claude Code; **nos testes, só pastas temporárias** que imitam o layout.
2. `createSessionDocuments(options: SessionDocumentsOptions): SessionDocuments` (SR-045, SR-050): só
   `<projectDir>\docs\techlead\status.md` e `<projectDir>\docs\techlead\relatorios\*.md`, com `projectDir` absoluto e
   local (sem UNC), caminho real dentro de `projectDir` (sem escape por link/junção), arquivo regular; lê no máximo 1 MiB,
   aplica `redactText`, devolve no máximo 64 KiB (corte sem partir um marcador `[REDACTED:…]` nem um par substituto)
   com `truncated`. `wave` só a partir de um padrão estrito "Onda N de M" no começo (senão `null`). Relatório do agente:
   arquivo `<ID>-<agente>.md` casado pelo `agent_type` e pelo ID da tarefa no prompt do `agent_start` (ou o mais recente
   com esse agente e mtime ≥ início do agente); sem arquivo → `last_assistant_message`. `relativePath` sempre relativo.

## Critérios de aceite
- [ ] Teste com o **exe real** `packages/hooks/native/target/release/escritorio-hook.exe observe` (filho com
      `windowsHide: true` e `LOCALAPPDATA` apontando para uma pasta temporária; payloads de
      `tests/fixtures/spike/payloads/hooks/*.json`): as linhas chegam ao banco e saem por `DataQueries`
      (`listSessions`, `getSessionTimeline`).
- [ ] **RNF-03**: 5 sessões simultâneas gravando no spool; o ingestor é morto no meio (worker `terminate()` e, num
      segundo teste, o processo inteiro com `SIGKILL`/`taskkill /F` num filho Node) e reiniciado; no fim, eventos no banco
      = eventos gravados, 0 duplicados, com e sem rotação `-r2`.
- [ ] **RNF-02** no nível do ingestor: do `append` no spool ao `onIngested`, p95 ≤ 1 s e p99 ≤ 2 s (reporte os números e
      a máquina; sem sleep fixo no teste, use o relógio).
- [ ] `onTargetEnded` chamado para SubagentStop e SessionEnd, uma vez por evento novo (não em duplicado).
- [ ] Linha > 8 MiB, JSON inválido, `__proto__`, disco cheio simulado e checkpoint corrompido testados (nada perdido além
      do que o contrato manda descartar; nada trava).
- [ ] SR-044 e SR-045 testados com tentativa de escape (`..`, link simbólico/junção, UNC, caminho absoluto forjado).
- [ ] `pnpm --filter @escritorio/desktop typecheck`, `lint` e
      `exec vitest run src/main/ingest src/main/transcripts --maxWorkers=4` verdes.

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/ingest/**` e `apps/desktop/src/main/transcripts/**` (menos os `ports.ts`),
  seu relatório.
- Não pode alterar: o resto (lista em `_comum.md` §4), incluindo `packages/db/**` (mudança no banco vira pedido ao
  lead-dados no relatório), `src/main/index.ts` e `src/main/ipc/**`.

## Entradas
- Portas: `src/main/ingest/ports.ts`, `src/main/transcripts/ports.ts`.
- `packages/db/src/index.ts` e `docs/dados/ingestao.md`, `metricas.md`, `qualidade.md`; relatório `O1-DA-01-lead-dados.md`.
- `packages/contracts/src/events.ts`, `normalize.ts`, `json.ts`; `docs/contratos/eventos.md`.
- `packages/core/src/redact/index.ts` (API do redact).
- `packages/hooks/src/data-dirs.ts`; o crate `packages/hooks/native/crates/escritorio-hook` (layout do spool) e
  `hook-common/src/config.rs` (o exe lê `LOCALAPPDATA` para achar o spool; sem `escritorio-hook.json` ao lado dele).
- Threat model §4.1, §4.3, §4.4 e §5.1 (SR-004, SR-041 a SR-052, SR-061, SR-063, SR-064, SR-067).
- Pedido O2-BE-03b §4 (`targetEnded`).

## Restrições
- Nenhuma escrita fora de `dataDir` e de pastas temporárias de teste. Nada em `~/.claude`.
- Logs só com códigos e contagens. Filhos com `windowsHide: true`. Vitest `--maxWorkers=4`; testes de carga curtos o
  bastante para não disputar CPU (alguns segundos cada).

## Fora de escopo
IPC, preload e contratos (frente .1); composição em `index.ts`, notificações, chave e hooks (frente .3).

## Entrega
Relatório em `docs/techlead/relatorios/O2-BE-03c.2-backend-dados-cache.md` (PROTOCOLO §6) e resumo ao lead.
