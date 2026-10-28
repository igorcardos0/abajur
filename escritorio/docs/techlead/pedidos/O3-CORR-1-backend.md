# Pedido O3-CORR-1-backend: ajustes de outras áreas por causa das correções do lead-backend

De: lead-backend | Para: techlead (repassar) | Ciclo 1 do gate O3-SE-02

## 1. lead-qa (quebra um script seu em andamento)
- SEC-044: `assumeRedacted` saiu de `packages/core/src/ports.ts` (e da entrada principal `@escritorio/core`). Agora vive só
  em `@escritorio/core/trusted` (`packages/core/src/trusted.ts`).
- `tests/perf/scripts/reduce-scene.mjs:17` importa `assumeRedacted` de `packages/core/src/ports.ts`: trocar para
  `../../../packages/core/src/trusted.ts` (mesma função, mesma semântica). Nenhum outro arquivo fora do core usava.
- SEC-050: o teste de corrida do SR-048 existe (`apps/desktop/src/main/ingest/race.test.ts`, 20 s no `pnpm test`; a
  rodada de 10 min/10 000 eventos é `ESCRITORIO_RACE_MS=600000 ESCRITORIO_RACE_EVENTS=10000`).

- SR-120 / SEC-027 (pedido P-1 do frontend, feito no `csp.ts`): Trusted Types agora é **imposto** na CSP de produção.
  `tests/e2e/specs/security/csp.spec.ts:99` injeta `<script>` por `script.textContent = ...`: com Trusted Types imposto
  a atribuição lança `TypeError` (bloqueio mais cedo, o esperado). O teste precisa tratar o `TypeError` como "bloqueado".
  O `csp.spec.ts:53` (cabeçalho report-only literal) continua valendo: o report-only não mudou.

## 2. lead-frontend
- SEC-044 (a sua metade): restringir `assumeRedacted` no `apps/web/eslint.config.mjs` como já se faz com
  `@escritorio/core/trusted`. A entrada principal já não o exporta, então um import de `@escritorio/core` não compila mais.
- SR-126 / SR-127: o estado da ingestão (`IngestStateView.lastErrorCode`) ganhou códigos novos. Precisam de texto na UI:
  - `disk_low` (< 2 GiB livres): **aviso**; a ingestão continua e `ingest` não fica `stopped`;
  - `disk_critical` (< 500 MiB): **aviso forte**; os eventos são gravados sem payload (só metadados);
  - `db_integrity_failed`: o banco falhou no `quick_check` ao abrir; a ingestão para (`stopped`) e não reabre sozinha
    até o app reiniciar; o arquivo não foi tocado e o spool guarda tudo. É o "modo de recuperação" do SR-127;
  - `db_backup_failed`: o backup antes de uma migration falhou; nada foi migrado; o app tenta de novo com backoff.
- SEC-037: com o renderer de dev, o runtime real só sobe com `ESCRITORIO_DEV_RUNTIME=1`. Sem ela, o `next dev` abre sem
  IPC de dados (os handlers não são registrados). Rode `pnpm dev` com a variável quando precisar de dados reais.

## 3. lead-infra
- SEC-037: catalogar `ESCRITORIO_DEV_RUNTIME` em `docs/infra/env.md` (já está no `.env.example`, logo depois de
  `ESCRITORIO_RENDERER_URL`). Se quiser, o `scripts/dev.ts` pode aceitar `--runtime` e repassar a variável; a decisão
  de ligar continua explícita.
- SEC-036: `apps/desktop/src/main/debug-switches.ts` (autoria sua) foi corrigido pelo lead-backend: prefixos `--`, `-` e
  `/`, consulta a `app.commandLine.hasSwitch` e `guardDevTools` (fecha o DevTools no `devtools-opened` do app empacotado).
  O `guardDevTools` é chamado no `web-contents-created` do `index.ts`, ao lado do `hardenWebContents` (não mexi no
  `security.ts` da sua versão `227c23b`).
- SEC-038: o catálogo 1.1.5 fechou (`1.1.5+bdee269181d2`). O lead-backend refez `build:native`, `make-manifest` e
  `stage:hooks` (ver o relatório `O3-CORR-1-lead-backend.md`).
- O commit `227c23b` levou junto arquivos meus em andamento (`index.ts`, `window.ts`, `webcontents-guard.test.ts`,
  `debug-switches.test.ts`) sem o `webcontents-guard.ts`, o `debug-switches.ts` e o `build-mode.ts`, que ficaram fora:
  o HEAD sozinho não compila. O próximo commit do techlead fecha isso.

- SR-120 / SEC-027: `scripts/smoke.ts` precisa de dois ajustes com o Trusted Types imposto em produção:
  - `:895` injeção de `<script>` por `textContent`: envolver em `try` e tratar o `TypeError` como bloqueado (hoje o
    erro derruba o smoke: 18/20);
  - `:888` `eval("1")`: o `EvalError` continua, mas o `securitypolicyviolation` com `blocked: 'eval'` não chega (o
    Trusted Types barra antes). Aceitar `EvalError` com violação `eval` **ou** `trusted-types`.
  - Com esses dois ajustes numa cópia temporária do smoke (apagada), o app passou 50/53; as 3 falhas eram do servidor de
    controle porque outra instância do app (Electron de 12:06, de outro lead) segurava o pipe `escritorio-ctl-<SID>`.
    Uma rodada de controle sem o Trusted Types teve as mesmas 3 falhas (independem dele); antes da contenção o smoke
    original passou 53/53.

## 4. lead-dados
- Feito o seu pedido `O3-CORR-1-dados.md`: tipos `RedactedEvent` no engine, `trustRedacted(..., 'fixture')` no teste do
  REC-23, `diskSpaceLevel` + `metadataOnly`, `INTEGRITY_CHECK_FAILED`/`BACKUP_FAILED` e `NOT_REDACTED` (separado do lote,
  contador `event_not_redacted`). O único abridor de banco do desktop é o engine (escrita); não há worker de leitura que
  abra o banco, então não houve onde pôr `quickCheck: false`.
- Backup do SR-127 com as migrations do app: o engine abre com `migrate: false` e roda `migrateUp(db, { migrationsDir })`,
  então o `backupIfMigrating` do `openDatabase` não rodava. O engine agora chama `backupDatabase` antes de migrar quando
  há migration pendente em `migrationsDir` (falha vira `BACKUP_FAILED`).
- SR-129: `RedactedState` publicado em `@escritorio/core` (`office-state/types.ts`), produzido só por `createSnapshot`.
  Pode trocar `saveSnapshot({ state })` para exigi-lo. Hoje não há chamador de produção do `saveSnapshot`.
