# Tarefa O2-BE-03c.3 — Chave da API, hooks no main, notificações, composição do runtime, E2E e medições
Para: backend-async-integracoes | De: lead-backend #6 | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: opus | Rodada 2 (depois da .1 e da .2)

## Contexto
Leia primeiro `docs/techlead/tarefas/O2-BE-03c._comum.md` (produto, regras, portas, escopos, verificação) e a
tarefa-mãe `docs/techlead/tarefas/O2-BE-03c-lead-backend.md`. A rodada 1 terminou e foi revisada pelo lead:
- `.1` (backend-api): contratos v1.2 (`packages/contracts`), handlers IPC (`src/main/ipc/register.ts`, `registerIpc(deps)`,
  `IpcDeps` em `ipc/types.ts`) e preload. Relatório: `docs/techlead/relatorios/O2-BE-03c.1-backend-api.md` (leia a seção
  "Pedidos", item 7, que é para você).
- `.2` (backend-dados-cache): `createIngestService` (`src/main/ingest/index.ts`) e `createTranscriptReader` /
  `createSessionDocuments` (`src/main/transcripts/index.ts`). Relatório:
  `docs/techlead/relatorios/O2-BE-03c.2-backend-dados-cache.md` (leia "Pedidos", item composição).
Você implementa as três portas que faltam e **liga tudo** no app real, prova ponta a ponta e mede.

O techlead acrescentou (pedido `docs/techlead/pedidos/O2-BE-03a.md` §3, host do SDK já aprovado; API em
`apps/desktop/src/session-host/README.md` e `src/main/session-host-bridge.ts`): chamar `initSessionHostBridge` no main
depois do `whenReady`, encaminhar `bridge.subscribe` ao ingestor e `await bridge.dispose()` no encerramento.
(A trava de 700 ms do cartão e os contratos novos do pedido já foram feitos pelo lead.)

## Objetivo
O main do app real sobe ingestor, transcripts, controle, host do SDK, chave, hooks, notificações e IPC, encerra limpo, e
um teste de integração sem janela prova: hook real → spool → ingestor → banco → IPC devolve sessão e linha do tempo.

## Entregáveis

### A. Chave da API (`src/main/secrets/**`) — implementa `secrets/ports.ts`
- `safeStorage` (SR-098; Electron 45: use a API assíncrona se existir na versão instalada, confira em
  `node_modules/electron/electron.d.ts`), arquivo cifrado em `<dataDir>\secrets\api-key.bin` com escrita atômica;
  `isEncryptionAvailable() === false` → `ENCRYPTION_UNAVAILABLE`. Troca atômica; `remove` apaga o arquivo e zera as
  referências em memória (SR-101). Valida o formato como o contrato (`setApiKey`).
- SR-065: registra a chave como segredo conhecido do `redact` (`registerKnownSecret` de `@escritorio/core/redact`) na
  abertura e no `set`; `unregisterKnownSecret` no `remove`/troca.
- SR-100: a chave nunca aparece em log, erro, problema ou retorno (exceto `getApiKey`, só para o host). Teste canário:
  chave falsa única gerada no teste; nada capturado de `console.*`, dos `Result` e do arquivo em texto claro a contém.
- Electron injetado (`SafeStorageLike`); testes com fake reversível, sem Electron.

### B. Hooks no main (`src/main/hooks-config/**`) — implementa `hooks-config/ports.ts` sobre `@escritorio/hooks`
- `status` = `status()` + `verify()` do pacote, mapeados para `HooksStatusView` (estados e `issues` do contrato); refaz a
  verificação de integridade a cada chamada (L-05). `preview` = `dryRun()` em linhas legíveis, mascaradas.
- `install`: `ensureDataDirs` → `writeHookConfig({ binDir, dataDir, appExePath })` com **`allowed_server_images` = o exe do
  app** (`process.execPath`; pedido O2-BE-03b §3) → `install({ settingsPath, backupDir, binDir, dataDir,
  controlEnabled: true })`. Sobre `broken`/`outdated` repara. `backupFileName` = só o nome do arquivo.
- `uninstall` com backup. Erros do pacote (`HooksInstallError`) → problemas por código, sem caminho.
- Caminhos: `settingsPath` = `resolveSettingsPath({ env })` do pacote; **só com o app não empacotado**,
  `ESCRITORIO_CLAUDE_SETTINGS_PATH` (absoluto) substitui (pedido O1-QA-00 P-7). `binDir`: empacotado
  `<resourcesPath>\hooks` (registre como pedido à infra/O4); sem empacotar, `ESCRITORIO_HOOKS_BIN_DIR` ou
  `packages/hooks/native/target/release`. Em dev o servidor do pipe é o `electron.exe`: o `status` avisa quando a imagem
  não corresponde.
- Modo **`--escritorio-uninstall-hooks`** (SR-023): sem janela e sem abrir o banco, a mesma rotina de desinstalar, código
  de saída 0 (sucesso ou nada a remover) ou 1 (falha), saída só com códigos. Decida e documente onde ele entra no
  `index.ts` (antes do lock de instância única ou não, conforme o SR-023).
- **Testes só com pastas temporárias** (settings, backups, bin com exes copiados e `manifest.json` gerado por
  `createManifest`, ou `skipManifest` onde couber). Nunca o `~/.claude` real; um teste prova que o caminho real nunca é
  usado quando a variável de teste está definida.

### C. Notificações (`src/main/notifications/**`) — implementa `notifications/ports.ts`
- Derivação dos eventos mascarados (RF-19): TechLead precisa de você (pergunta, permissão, plano; e `Notification` do
  hook), onda concluída, erro/bloqueio, projeto entregue. Textos **fixos** de `docs/design/ux/notificacoes.md` e
  `microcopy.md`, preenchidos só com nome do projeto, nome de exibição e área do agente (SR-103); nunca conteúdo de
  ferramenta. Antirrepetição (a mesma notificação não dispara em rajada).
- Janela em foco → só o push `onNotification` (a UI mostra o toast); fora de foco → `Notification` do Windows e o push.
  Clique → foca/restaura a janela e emite `onOpenSession` (SR-087: só o id interno da sessão).
- `systemSound` informado. Electron injetado (`NotificationLike`); testes sem Electron.

### D. Composição do runtime (`src/main/ipc/runtime.ts` e o registro em `src/main/index.ts`)
`startRuntime(…)` monta e liga, depois do `whenReady` e da janela criada (capture o retorno de `createMainWindow`):
1. `dataDir` = `resolveControlDataDir(process.env)` (`control/index.ts`); banco `<dataDir>\escritorio.db`;
   `migrationsDir`: empacotado `dist/main/migrations` (pedido à infra), sem empacotar `packages/db/src/migrations`
   (confira o caminho real); `workerPath` `dist/main/ingest-worker.mjs`, com `mode: 'inline'` + aviso se não existir.
2. `ingest.start()`; `onTargetEnded` → `getControlApi()?.targetEnded(…)`; `ingest.onIngested` → `transcripts.observe` e
   `notifier.observe`; `createTranscriptReader({ claudeConfigDir: CLAUDE_CONFIG_DIR ou %USERPROFILE%\.claude, dataDir,
   submit: ingest.submit })` (**em produção só lê**); `createSessionDocuments({ queries: ingest.queries })`.
3. Controle (já registrado em `index.ts` por `registerControl`): `getControlApi()?.onEvent` → `user_action` →
   `ingest.submit([evento], 'app')`.
4. Host do SDK: `initSessionHostBridge({ getApiKey: apiKey.getApiKey, logger })`; `bridge.subscribe`: `event` →
   `ingest.submit([evento], 'sdk')`; `interaction` → `notifier.notifyInteraction`. Falha ao iniciar = host indisponível
   (o IPC devolve `HOST_UNAVAILABLE`), o app segue.
5. `registerIpc({...})` com todas as dependências (veja `IpcDeps`), `allowedOrigins` do `RendererTarget`
   (`src/main/env.ts`), `settingsDir` = `app.getPath('userData')`.
6. Encerramento: fechar a janela não espera nada; depois, uma única rotina idempotente (`before-quit`/`will-quit` com
   `preventDefault` e teto de tempo) faz `registration.dispose()`, `bridge.dispose()`, `transcripts.stop()`,
   `ingest.stop()` (o `close()` do banco, com `PRAGMA optimize`, fica fora do caminho crítico de fechar a janela) e então
   `app.exit()`/`app.quit()`.
7. Tudo que pode falhar vira código em `console.warn('[runtime] <código>')`, sem dado, e o app segue com o que subiu.
No `index.ts`, mexa só no necessário para registrar o runtime e o modo `--escritorio-uninstall-hooks`; preserve o que
outros leads acrescentaram (ex.: `refusedSwitches`).

### E. Integração ponta a ponta e medições (`src/main/ipc/e2e/**`)
1. **E2E sem Electron visível** (critério da tarefa-mãe): `escritorio-hook.exe observe` real (filho com `windowsHide`,
   `LOCALAPPDATA` temporário, payloads de `tests/fixtures/spike/payloads/hooks/*.json`) grava no spool; o ingestor
   (modo worker) leva ao banco; o **IPC real** (`registerIpc` com `ipcMain`/janela falsos que simulam o `senderFrame` do
   app) devolve `listSessions`, `getSession` e `getSessionTimeline` válidos pelo contrato, e o push `onEvents` chega.
   Inclua o caso negativo: o mesmo `invoke` com sender de outra origem é rejeitado.
2. **RNF-02** ponta a ponta: do `append` no spool ao push `onEvents` no `webContents` falso: p95 ≤ 1 s, p99 ≤ 2 s
   (números reais, relógio, sem sleep fixo).
3. **RNF-03** no runtime: 5 sessões simultâneas, o runtime é parado à força no meio (sem `stop()`) e reaberto; eventos no
   banco = eventos gravados, 0 duplicados. (O nível do ingestor já foi provado na .2; aqui é o runtime montado.)
4. **RNF-11** (o que cabe ao main): com o app fechado (nenhum ingestor rodando), o hook grava e sai com código 0; na
   abertura seguinte tudo é ingerido.
5. Canário da chave no runtime montado: defina a chave pelo IPC (confirmação falsa aceita) e confira que ela não aparece
   em log, push, resposta, nem no banco/spool.

## Critérios de aceite
- [ ] As três portas implementadas, com testes; canário da chave verde.
- [ ] `--escritorio-uninstall-hooks` testado contra settings temporário (sem janela, código de saída correto).
- [ ] E2E da seção E verde, com o exe real e o worker real; RNF-02, RNF-03 e RNF-11 com números no relatório.
- [ ] O app de desenvolvimento sobe com o runtime: rode o smoke da infra **só se** ele abrir a janela oculta
      (`pnpm --filter @escritorio/desktop smoke`, confira em `scripts/smoke.ts`); se não houver como abrir oculto,
      registre "pendente: janela de testes" e não abra.
- [ ] `pnpm --filter @escritorio/desktop typecheck`, `lint` e
      `exec vitest run src/main --maxWorkers=4` verdes (falhas de `session-host/**` ou `control/**` alheias: registre).

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/{secrets,hooks-config,notifications}/**` (menos os `ports.ts`),
  `apps/desktop/src/main/ipc/runtime*.ts`, `apps/desktop/src/main/ipc/e2e/**`, `apps/desktop/src/main/index.ts`
  (só o registro), seu relatório.
- Não pode alterar: o resto (lista em `_comum.md` §4), incluindo o código da rodada 1 (`ipc/**` fora dos seus arquivos,
  `ingest/**`, `transcripts/**`, `preload/**`, `packages/contracts/**`). Achou bug neles? **Não corrija**: descreva no
  relatório (arquivo, linha, reprodução) e contorne só se for possível sem tocar no arquivo; o lead corrige.

## Entradas
- Portas `src/main/*/ports.ts`; `src/main/ipc/types.ts` (`IpcDeps`), `ipc/register.ts`; `src/main/ingest/index.ts`;
  `src/main/transcripts/index.ts`; `src/main/control/index.ts`; `src/main/session-host-bridge.ts`;
  `src/session-host/README.md`; `src/main/index.ts`, `window.ts`, `env.ts`.
- `packages/hooks/src/index.ts` (+ `installer.ts`, `hook-config.ts`, `paths.ts`, `manifest.ts`, `data-dirs.ts`);
  `packages/core/src/redact/index.ts`.
- Pedidos: `docs/techlead/pedidos/O2-BE-03a.md` §3, `O2-BE-03b.md` §3 e §4, `O1-QA-00.md` P-7.
- UX: `docs/design/ux/notificacoes.md`, `microcopy.md`, `configuracoes.md`.
- Threat model §4.8, §4.9, §4.15 e §5.1 (SR-007 a SR-023, SR-065, SR-087, SR-095, SR-098 a SR-103).

## Restrições
Nada em `~/.claude` nem no `%LOCALAPPDATA%\Escritorio`/`%APPDATA%\Escritorio` reais nos testes. Filhos com
`windowsHide: true`. Sem janela visível. Vitest `--maxWorkers=4`; testes de carga de poucos segundos. Sem `pnpm install`.

## Fora de escopo
Mudanças em contratos, IPC, ingestor, transcripts, controle e host (pedidos ao lead); build/empacotamento (infra).

## Entrega
Relatório em `docs/techlead/relatorios/O2-BE-03c.3-backend-async-integracoes.md` (PROTOCOLO §6) e resumo ao lead.
