# Pedidos da O2-BE-03c (lead-backend #6) — arquivos e contratos de outras áreas

Conforme `docs/techlead/tarefas/_regras-paralelo.md` §3: nada abaixo foi alterado por esta tarefa; o techlead roteia ao dono.
Detalhe de cada item nos relatórios `docs/techlead/relatorios/O2-BE-03c.{1,2,3}-*.md`.

## 1. lead-infra (O2-IN-04 / O4)

| # | O quê | Por quê | Proposta |
|---|---|---|---|
| 1.1 | **(bloqueante)** `alwaysBundle: [/^@escritorio\//]` na config `preload` do `tsdown.config.ts` | Hoje `dist/preload/index.cjs` tem `require("@escritorio/contracts")`; com sandbox esse `require` falha e nada é exposto (nem o `escritorioShell` do smoke). Testado numa config de rascunho: o bundle fica só com `require("electron")` | Copiar o `alwaysBundle` da config `main` |
| 1.2 | Entrada `ingest-worker`: `src/main/ingest/worker/entry.ts` → `dist/main/ingest-worker.mjs` | Ingestão, `redact` e banco num `worker_thread` (REC-02, SR-047). Sem o arquivo o runtime cai em `inline` (`[runtime] ingest_worker_missing`) | Uma linha em `entry` da config `main`, como o `control-server` |
| 1.3 | `drizzle-orm` no bundle do main | `@escritorio/db` usa Drizzle; `onlyBundle` só aceita `@escritorio/*` e `zod` | Acrescentar a `BUNDLED_PACKAGES` |
| 1.4 | Migrations no `dist` | `migrate.ts` lê `packages/db/src/migrations/*.sql` do disco | Copiar para `dist/main/migrations/` (o runtime usa esse caminho empacotado e `packages/db/src/migrations` sem empacotar) |
| 1.5 | Exes dos hooks em `<resources>\hooks` com `manifest.json` | O `hooks-config` procura ali no app empacotado | `extraResources` + `make-manifest.mjs` depois do `build:native` sem features (pedido O1-BE-02b §5) |
| 1.6 | `app.setAppUserModelId` | Notificação do Windows com nome e clique corretos | Na casca (`index.ts`/`window.ts`, dono infra) |
| 1.7 | Smoke com `userData` isolado (P-1 da O1-QA-00) | O smoke grava em `%APPDATA%\Escritorio` real, por isso não foi rodado | `ESCRITORIO_USER_DATA_DIR` só sem empacotar |
| 1.8 | `better-sqlite3` dentro de `worker_thread` no Electron 45 | Provado em Node 24 e no Electron 45 real pela frente .3 (app subiu e ingeriu); falta o teste da infra | Incluir no teste de `check:native` |
| 1.9 | Fichas de supply chain (SR-147) | Dependências novas do `apps/desktop`: `@escritorio/db`, `@escritorio/hooks` (`workspace:*`) e `better-sqlite3` (`catalog:`), adicionadas com a trava do pnpm | Recoletar |

## 2. Dono de `apps/desktop/src/main/control/**` (pedido ao techlead)

| # | O quê | Proposta |
|---|---|---|
| 2.1 | Trocar os tipos locais (`ControlNotice`, `USER_ACTION_REDACT_VERSION`, status) pelos de `@escritorio/contracts` v1.2 | Importar e apagar os `TODO(contrato)` |
| 2.2 | `queue_full` no domínio (100 por alvo, 1 000 no total) | Pedido O2-BE-03b §2.3; o código `QUEUE_FULL` já existe no contrato |
| 2.3 | Parada em lote da sessão | Com `CONTROL_LIMIT` de 30/min, `stopSession` externa numa sessão com mais de 29 agentes fica parcial (devolve `stopping`) |
| 2.4 | `truncated: true` → estado mais restritivo da sessão | `controle-pipe.md` v0.3 §5 (pedido O1-BE-02b §5) |
| 2.5 | `ctl.key` com rótulo de integridade `NO_READ_UP`; `utilityProcess` com integridade ≥ Medium e fora de AppContainer | `controle-pipe.md` v0.3 §4 (SEC-008) |
| 2.6 | 20 testes de `control/**` falham com o exe atual (`config-absent`: o binário de produção não aceita mais `--pipe`/`--key-file`, SEC-020) | Gerar `escritorio-hook.json` nos testes ou usar o build com `--features test-args` |

## 3. lead-dados (`packages/db`)
- Trocar o `MetricsV1` local (`metrics/types.ts`, `TODO(contrato)`) pelo `MetricsV1Schema` de `@escritorio/contracts` (camelCase na fronteira; o main converte hoje).
- Opcional: `event_count` e tipos ativos por sessão no repositório, para `SessionSummary.eventCount`/`activeAgentTypes` sem consulta extra (hoje calculados no worker).

## 4. lead-seguranca
- SR-047: o watchdog encerra um lote em 8 s, não 2 s (o banco espera até 5 s pelo lock). Decidir ou aceitar.
- SR-012: `ensureDataDirs` não aplica ACL à pasta `spool` (nem a `secrets`).
- SR-081: allowlist de hosts do `openExternal` (hoje: confirmação nativa sempre com a URL).
- L-07: texto das mensagens do usuário (hoje só o SHA-256 é guardado).
- SR-103: notificação "precisa de você" de sessões externas (hoje só sessões confirmadas notificam).

## 5. lead-backend #2 (`packages/core/redact`)
- Divergência Rust 1.0.2 × TS 1.0.3 (pedido O1-BE-02b §5): o ingestor remascara e grava a 1.0.3; a paridade fica com o crate.

## 6. Design
- Microcopy do `openExternal` e das recusas de pasta; nome do app ("Abajur" nos diálogos, "Escritório" na janela).
- Marcador explícito de "onda concluída" e "projeto entregue" no `status.md` (hoje heurística).

## 7. Frontend (O2-FE-02)
- `MessageStatus` ganhou `sent` e `cancelled` (pedido O2-BE-03a §2): o `Record` de tons em `apps/web/src/components/agent-panel/message-status.tsx` vai pedir os dois valores quando o tipo for estreitado.
- Métodos novos da v1.2 já cobertos pelo `handlers-v12.ts` do adaptador de fixtures.

## 8. lead-qa
- Remedir RNF-02 com a máquina livre (medido aqui com outras frentes rodando, ainda dentro da meta).
