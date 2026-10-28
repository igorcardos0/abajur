STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O2-BE-03c.3 (rodada 2) | Agente: backend-async-integracoes (modelo opus, sem subagentes) | Lead: lead-backend #6 | Data: 2026-10-28

Ressalva principal (achado de segurança, código da rodada 1, não corrigido por mim): **SR-065 não vale no modo worker
do ingestor**. O registro de segredos conhecidos do `@escritorio/core/redact` é por instância de módulo; o main registra a
chave, mas o `worker_thread` do ingestor tem a sua própria instância e nunca a conhece. Uma chave sem padrão reconhecível
(ex.: `zq` + 40 hex, num texto sem `KEY=`) que aparece na saída de uma ferramenta chega mascarada no modo inline e **em
claro no banco e no push `onEvents` no modo worker** (produção). Reprodução automatizada: `it.fails` em
`src/main/ipc/e2e/runtime.e2e.test.ts` ("worker ingestor: the registered key is masked..."), que passa a falhar quando o
ingestor ganhar o canal de segredos. Pedido 1 abaixo. Chaves `sk-ant-…` continuam mascaradas pelos padrões (canário verde).

## O que foi feito

### A. Chave da API (`src/main/secrets/**`) — implementa `ApiKeyStore`
- `createApiKeyStore({ dataDir, safeStorage, fs?, registry?, warn? })` sobre a API **assíncrona** do Electron 45
  (`isAsyncEncryptionAvailable` / `encryptStringAsync` / `decryptStringAsync`, conferida em `electron.d.ts` 45.0.0).
  `electron-compat.ts` prova em compilação que o `safeStorage` real satisfaz `SafeStorageLike`.
- Arquivo `<dataDir>\secrets\api-key.bin`, só o texto cifrado; escrita atômica (temp no mesmo diretório com `wx`, `fsync`,
  `rename` com novas tentativas em EPERM/EBUSY/EACCES; falha remove o temp e deixa a chave anterior).
- Sem criptografia (`false` ou exceção) → `ENCRYPTION_UNAVAILABLE`, nenhum arquivo criado, sem fallback.
- Arquivo que não decifra (KS-08) → `status` diz `configured: false`, `getApiKey` → `null`, sem travar; novo `set` substitui.
  `shouldReEncrypt` regrava o texto cifrado.
- Valida o formato com o próprio schema de entrada do contrato (`IPC_CONTRACT.setApiKey.input`), sem ecoar o valor.
- SR-065: `open()` (membro extra, chamado pelo runtime **antes** de `ingest.start()`) decifra e registra; `set` registra a
  nova e desregistra a anterior; `remove` apaga o arquivo e desregistra (SR-101). Operações serializadas (set/remove não se
  intercalam).
- SR-100/SR-102: diagnóstico só com códigos (`open_decrypt_failed`, `set_write_failed`…).

### B. Hooks no main (`src/main/hooks-config/**`) — implementa `HooksConfig`
- `createHooksConfig({ settingsPath, binDir, dataDir, appExePath, backupDir?, controlEnabled = true, warn? })`.
- `status` = `status()` + `verify()` do pacote **a cada chamada** (L-05). Estados: `ausente`→`not_installed`,
  `instalado_integro`→`installed`, `instalado_desatualizado`→`outdated`, `instalado_corrompido`→`broken`.
  Issues: `disableAllHooks`, `allowManagedHooksOnly`, `settings_invalido:*`→`settings_unreadable`, manifesto
  `file_missing`/`manifest_missing`→`executable_missing`, demais divergências→`executable_hash_mismatch`. `version` = versão
  do manifesto. Instalado mas com `allowed_server_images` sem o exe atual → `outdated` (reinstalar regrava o exe), aviso
  `control_image_mismatch`; em dev (`electron.exe`) o aviso `control_image_dev_electron` sai uma vez por instância.
- `preview` = `dryRun()` em linhas `+ PreToolUse (*)  escritorio-hook-ctl.exe ctl`: nome do exe, argumentos sem o marcador,
  sem nenhum caminho além do `settings.json`; segredos do bloco `env` do usuário nunca aparecem (teste).
- `install` chama o `install()` do pacote com `appExePath = process.execPath`, `controlEnabled: true`, backup em
  `<dataDir>\backups`; repara `broken`/`outdated`; `backupFileName` = só o nome. `uninstall` com backup.
- Erros `HooksInstallError` → problema RFC 9457 por grupo (`CONFLICT` para formato do settings, concorrência e manifesto;
  `INTERNAL_ERROR` para E/S), com `errors: [{ path: 'hooks', code: <código do pacote> }]`, sem caminho nem mensagem crua.
- Caminhos (`paths.ts`): `resolveSettingsPath({ env })`; **só não empacotado**, `ESCRITORIO_CLAUDE_SETTINGS_PATH` (absoluto,
  local) substitui; bin empacotado `<resourcesPath>\hooks`, sem empacotar `ESCRITORIO_HOOKS_BIN_DIR` ou
  `packages/hooks/native/target/release`.
- **`--escritorio-uninstall-hooks`** (`uninstall-mode.ts`, SR-023): mesma rotina de desinstalar da UI; saída de uma linha
  só com código (`[uninstall-hooks] OK removed=14`, `OK nothing_to_remove`, `FAILED SETTINGS_TRAILING_COMMA`); código 0
  (removido ou nada a remover) ou 1 (falha). Só o argumento exato; qualquer outro é ignorado.
  **Onde entra no `index.ts`**: depois da recusa de switches de depuração (SEC-011, de outro lead, preservada) e **antes**
  de `setPath('userData')` e do `requestSingleInstanceLock()`. Motivo: o desinstalador pode rodar com o app aberto; atrás
  do lock a segunda instância sairia sem remover nada (SR-087 ignora o argv do `second-instance`) e os hooks ficariam
  apontando para exes apagados (AI-05). A remoção é a transação read-merge-recheck-rename do pacote (SR-018), segura ao
  lado do app aberto. Não abre janela nem banco.

### C. Notificações (`src/main/notifications/**`) — implementa `Notifier`
- `templates.ts`: textos fixos de `notificacoes.md` §3/§8, palavra por palavra; variáveis só nome do projeto (último
  segmento da pasta, sem caracteres de controle/bidi/largura zero, até 60), rótulo do catálogo (`O Lead de Design`,
  `O UI`…; fora do catálogo = "Um visitante") e área; título e corpo passam por `redactText` (SR-103).
- Derivação (`notifier.ts`), dos eventos já mascarados:
  - `needs_you`: cartões do host (`notifyInteraction`; `ExitPlanMode` = plano); em sessão externa, hooks `Notification`
    (menos `auth_success`), `PermissionRequest` e `AskUserQuestion`, **só em sessão confirmada** (SR-103/LG-08: hospedada,
    conhecida pelo canal de controle ou com `user_action` do usuário); eventos de hook de sessão hospedada são ignorados.
  - `wave_done`: o cabeçalho "Onda N de M" do `status.md` avançou (relido depois de Write/Edit do arquivo e a cada `Stop`
    do principal; a primeira leitura é a base).
  - `delivered`: uma vez por sessão, no `Stop` do principal com o quadro na última onda, nenhum subagente ativo e ao menos
    um subagente encerrado desde a troca de onda.
  - `error`: 3 falhas seguidas do mesmo agente em até 2 min (`repeated`); hook `StopFailure` ou host encerrando com erro
    (`session`); cartão expirado e negado (`expired`).
- Antirrepetição: "precisa de você" da mesma sessão em 2 s = um; a mesma notificação em 60 s = uma; no máximo 6/min, o
  excedente vira um resumo no fim da janela (`Mais N avisos. Abra o Abajur para ver.`).
- Janela em foco → só o push `onNotification` (`systemSound: false`); fora de foco → `Notification` do Windows + push
  (`systemSound: true`; falha do toast → push com `false` e código). Clique → `focusWindow()` + `onOpenSession(sessionId)`
  (só o id interno, SR-087). Referência às notificações vivas mantida (o Windows perde o clique de notificação coletada).

### D. Composição do runtime (`src/main/ipc/runtime.ts`, `runtime-electron.ts`, registro em `index.ts`)
- `startRuntime(options)` (sem Electron, testável): 1) `apiKey.open()` (SR-065 antes do primeiro evento); 2) ingestor
  (`onTargetEnded` → `getControlApi()?.targetEnded`); 3) transcripts (só leitura) + documentos; 4) notifier, alimentado por
  `ingest.onIngested` junto com `transcripts.observe`; 5) controle `user_action` → `ingest.submit([e], 'app')` (com
  re-anexo por poll de 2 s); 6) host do SDK: `initSessionHostBridge({ getApiKey, logger })`, `event` → `submit(…, 'sdk')`,
  `interaction` → `notifyInteraction` (com `agentId`), `interaction_resolved:expired` e `status ended+error`/`fatal` →
  notificação de erro; falha ao iniciar = `session_host_start_failed` e o app segue (`HOST_UNAVAILABLE`); 7) `registerIpc`
  com todas as dependências (`allowedOrigins: [target.origin]`, `settingsDir = userData`, `knownFolders`, `env`).
- `dispose()` único e idempotente: IPC, bridge (nega cartões, SR-095), transcripts, notifier, ingestor (`close()` com
  `PRAGMA optimize`), cada passo com teto de 15 s.
- `runtime-electron.ts` (único arquivo da composição que importa `electron`): `dataDir = resolveControlDataDir`, banco
  `<dataDir>\escritorio.db`, migrations `dist/migrations` (o que o `copy-migrations` da infra gera; sem build,
  `packages/db/src/migrations`), worker `dist/main/ingest-worker.mjs` (ausente → `inline` + aviso), `CLAUDE_CONFIG_DIR` ou
  `%USERPROFILE%\.claude`. Encerramento em `will-quit` (as janelas já fecharam: fechar a janela não espera nada) com
  `preventDefault`, `runtime.dispose()`, `app.quit()` de novo; teto de 20 s e então `app.exit(0)`. `focusWindow` não mostra
  a janela de teste (`ESCRITORIO_TEST_HIDE_WINDOW`).
- `index.ts`: `start()` devolve a janela; `registerRuntime({ target, window })` depois de `registerControl()`; modo de
  desinstalação (B). Nada mais mudou (o `refusedSwitches` de outro lead ficou como estava).

### E. E2E e medições (`src/main/ipc/e2e/**`)
- `harness.ts`: `startRuntime` real (ingestor em **worker**, transcripts, documentos, chave, hooks, notifier, IPC) com
  `ipcMain`/`dialog`/`shell`/`safeStorage`/janela falsos que simulam o `senderFrame` do frame principal do app; tudo numa
  pasta temporária. `runtime-child.fixture.ts`: o runtime num processo filho para o teste de kill.
- E2E: `escritorio-hook.exe observe` real (filho com `windowsHide`, `LOCALAPPDATA` temporário, env mínimo) com os 37
  payloads de `tests/fixtures/spike/payloads/hooks/*.json` → spool → worker → banco → IPC: `listSessions`, `getSession` e
  `getSessionTimeline` válidos por `resultSchema` do contrato; todo `onEvents` válido pelo schema do payload; os 37 eventos
  gravados foram empurrados exatamente uma vez; o mesmo `invoke` de outra origem e de outro `webContents` →
  `SENDER_REJECTED` (403), sem dado.
- Canário da chave no runtime montado (abaixo) e o achado SR-065 (acima).

## Arquivos
- criado: `apps/desktop/src/main/secrets/api-key-store.ts` — `ApiKeyStore` sobre `safeStorage` assíncrono
- criado: `apps/desktop/src/main/secrets/index.ts`, `secrets/electron-compat.ts` — entrada pública e prova de tipos
- criado: `apps/desktop/src/main/secrets/api-key-store.test.ts` — 12 testes (canário, KS-02, KS-08, SR-065 com o redact real)
- criado: `apps/desktop/src/main/hooks-config/hooks-config.ts` — `HooksConfig` sobre `@escritorio/hooks`
- criado: `apps/desktop/src/main/hooks-config/paths.ts` — caminhos (variável de teste só sem empacotar)
- criado: `apps/desktop/src/main/hooks-config/problems.ts` — `HooksInstallError` → RFC 9457
- criado: `apps/desktop/src/main/hooks-config/uninstall-mode.ts` — `--escritorio-uninstall-hooks`
- criado: `apps/desktop/src/main/hooks-config/index.ts`, `uninstall-child.fixture.ts` (filho do teste do modo)
- criado: `apps/desktop/src/main/hooks-config/hooks-config.test.ts` — 18 testes (pastas temporárias, exes copiados, `createManifest`)
- criado: `apps/desktop/src/main/notifications/templates.ts`, `notifier.ts`, `index.ts` — `Notifier`
- criado: `apps/desktop/src/main/notifications/notifier.test.ts` — 14 testes (LG-02, LG-08, LG-09, foco, clique, onda, entrega)
- criado: `apps/desktop/src/main/ipc/runtime.ts` — `startRuntime` (composição sem Electron)
- criado: `apps/desktop/src/main/ipc/runtime-electron.ts` — adaptador de produção e encerramento
- criado: `apps/desktop/src/main/ipc/runtime.test.ts` — 5 testes de ligação (controle, host, `targetEnded`, falhas, dispose)
- criado: `apps/desktop/src/main/ipc/e2e/harness.ts`, `e2e/runtime-child.fixture.ts`, `e2e/runtime.e2e.test.ts` — E2E e medições
- alterado: `apps/desktop/src/main/index.ts` — só o registro do runtime e do modo de desinstalação
- criado: este relatório
- artefato regenerado: `apps/desktop/dist/main/*` (`tsdown`), para a checagem com o Electron real
- não alterados: `*/ports.ts`, `ingest/**`, `transcripts/**`, `ipc/**` da rodada 1, `preload/**`, `control/**`,
  `session-host/**`, `packages/**`, `package.json`, `~/.claude`, `%LOCALAPPDATA%\Escritorio`/`%APPDATA%\Escritorio` reais

## Verificação (evidência)
Máquina: i5-13420H (12 threads), 16 GB, Windows 11, Node 24.22.0, Electron 45.0.0; outras frentes usando a CPU (carga média
medida em 51 % durante as medições).
- `pnpm --filter @escritorio/desktop typecheck` → saída 0 (`tsc --noEmit && tsc --noEmit -p scripts`).
- `pnpm --filter @escritorio/desktop lint` → saída 0 (`eslint . --max-warnings 0`). `prettier --check` nos meus arquivos → ok.
- `pnpm --filter @escritorio/desktop exec vitest run src/main/secrets src/main/hooks-config src/main/notifications src/main/ipc --maxWorkers=4`
  → **15 arquivos, 184 passaram + 1 falha esperada (`it.fails` do achado SR-065)**, 28,6 s.
- `pnpm --filter @escritorio/desktop exec vitest run src/main --maxWorkers=4` → 56 arquivos: 52 ok, 1 pulado, **3 falham, todos
  em `control/**`** (20 testes: `control.integration.test.ts`, `pipe-server.exe.test.ts`, `pipe-acl.test.ts`); 761 passaram.
  Falham do mesmo jeito rodando `vitest run src/main/control` sozinho: o `escritorio-hook-ctl.exe` atual responde
  `config-absent` (procura `escritorio-hook.json` ao lado do exe em `target/release`). Alheio a esta frente (pedido 6).
- `pnpm --filter @escritorio/desktop exec tsdown` → saída 0 (`failOnWarn`), gera `dist/main/index.mjs` (283 KB) e
  `dist/main/ingest-worker.mjs`.

**RNF-02** (do `appendFileSync` no spool ao `webContents.send('escritorio:onEvents')` do IPC real, relógio
`performance.now()`, sem sleep fixo; 5 sessões × 25 ev/s × 4 s = 500 eventos + 30 pelo exe real, cujo fim de processo é o
instante do append, limite superior). Metas p95 ≤ 1 000 ms e p99 ≤ 2 000 ms.

| Execução | Contexto | n | p50 | p95 | p99 | máx. |
|---|---|---|---|---|---|---|
| 1 | só o E2E | 500 | 72 | 88 | 97 | 114 |
| 2 | suíte `src/main` inteira em paralelo | 500 | 90 | 202 | 313 | 337 |
| 3 | suíte `src/main` inteira | 500 | 80 | 118 | 212 | 215 |
| 4 | suíte `src/main` inteira | 500 | 77 | 143 | 248 | 301 |
| 5 | minhas pastas | 500 | 75 | 99 | 108 | 114 |
| 6 | só o E2E | 500 | 79 | 140 | 196 | 200 |
| 7 | só o E2E, CPU disputada | 500 | 229 | **927** | 995 | 1 054 |
| 8 | só o RNF-02 | 500 | 76 | 102 | 111 | 122 |
| 9 | só o RNF-02 | 500 | 80 | 110 | 133 | 139 |
| 10 | só o RNF-02, CPU disputada | 500 | 115 | 593 | 699 | 723 |
| 1–10 | exe real (limite superior) | 30 cada | 46–74 | 74–100 | 83–109 | 83–109 |

Todas as 10 dentro da meta; fora das duas com CPU disputada, p95 entre 88 e 202 ms (folga de 5 a 11×). Sob disputa de CPU (execuções 7 e 10) o p95 chegou a 927 ms: a
cauda acompanha a carga (o worker perde fatia de CPU e a varredura de reserva de 250 ms entra). Recomendo que o lead-qa
remeça numa janela sem outras frentes.

**RNF-03** no runtime montado (filho `runtime-child.fixture.ts` com o runtime inteiro em modo worker; 5 sessões
intercaladas, metade final rotacionada `-r2`; `TerminateProcess` sem `dispose()`; reaberto no mesmo diretório):

| Execução | Gravadas | Kill após gravar | Empurradas antes do kill | Banco após kill | Banco após reabrir | Distintos |
|---|---|---|---|---|---|---|
| 1 | 600 | 215 | 210 | 210 | 600 | 600 |
| 2 | 600 | 215 | 200 | 200 | 600 | 600 |
| 3 | 600 | 215 | 210 | 210 | 600 | 600 |
| 4 | 600 | 210 | 205 | 205 | 600 | 600 |
| 5 | 600 | 215 | 210 | 210 | 600 | 600 |
| 6 | 600 | 205 | 203 | 203 | 600 | 600 |
| 7 | 600 | 345 | 270 | 270 | 600 | 600 |

0 perdas, 0 duplicados; `listSessions` pelo IPC soma `eventCount` = 600.

**RNF-11** (o que cabe ao main): (a) app nunca aberto (sem `%LOCALAPPDATA%\Escritorio`): o hook sai 0 e sem stdout (e cria
o spool); (b) app aberto uma vez e fechado: 97 execuções do exe real (37 fixtures + 60 sintéticas) com nenhum ingestor
rodando → **97 × código 0**, duração do hook p50 30–44 ms, p95 37–108 ms, máx. 41–162 ms (7 execuções); na abertura seguinte
os **98 eventos** do spool (97 + o de (a)) entram no banco em 196–241 ms, 0 duplicados.

**Canário da chave no runtime montado**: chave falsa única `sk-ant-api03-CANARIO-<48 hex>` definida pelo IPC
(`setApiKey`, confirmação falsa aceita) → resposta `{ outcome: 'saved', configured: true }`; `getApiKey()` do main devolve a
chave; uma sessão imprime a chave (`ANTHROPIC_API_KEY=<chave>` num `PostToolUse` pelo exe real) → spool → worker → banco →
push. Busca da chave (UTF-8 e UTF-16LE): logs/códigos do runtime e do IPC **0**, pushes **0**, respostas **0**, textos dos
diálogos **0**, spool **0**, `escritorio.db` e `-wal` **0**, pasta de dados inteira (inclusive `secrets\api-key.bin`) **0**,
`userData` **0**. `removeApiKey` → arquivo apagado e `getApiKey() === null`. Testes do store: mesmo canário contra
`console.*` (espiado), `Result`s e arquivo em claro → 0.

**Electron real (em vez do smoke)**: o `smoke` da infra abre a janela oculta, mas grava o perfil em `%APPDATA%\Escritorio`
real (o `userData` não é isolável, pedido O1-QA-00 P-1) — por isso **não o rodei**. Em troca, um script de rascunho
(`…\scratchpad\electron-boot-check.mts`, fora do repo) lançou o Electron 45 com o `dist` novo, janela oculta, o preload do
QA `tests/e2e/helpers/isolate-user-data.cjs` (`userData` temporário) e `LOCALAPPDATA`, `CLAUDE_CONFIG_DIR`,
`ESCRITORIO_CLAUDE_SETTINGS_PATH` e `ESCRITORIO_HOOKS_BIN_DIR` temporários:
- `electron . --escritorio-uninstall-hooks` com 14 entradas instaladas → **código 0** em 384 ms, stdout
  `[uninstall-hooks] OK removed=14`, `settings.json` igual ao anterior, backup criado, nenhum banco aberto; com
  `settings.json` inválido → **código 1**, stderr `[uninstall-hooks] FAILED SETTINGS_TRAILING_COMMA`;
- boot normal: banco criado em 419 ms, 36 handlers `escritorio:*` registrados, janela `visible: false`, utilityProcess
  `escritorio-control` no ar; um hook real durante a execução chegou ao banco (worker do ingestor no Electron com o
  `better-sqlite3` instalado); `app.quit()` → saída **0 em 124 ms**, sem `-wal` sobrando (fechamento limpo); log do main só
  com `[runtime] hooks:control_image_dev_electron` (esperado em dev) e `[control] server down (exit_0)` no encerramento.
- Nenhuma pasta temporária minha ficou para trás; não li nem escrevi em `~/.claude` nem nos `%LOCALAPPDATA%`/`%APPDATA%`
  reais do Escritório.

## Desvios do briefing
1. `install`: não chamo `ensureDataDirs` nem `writeHookConfig` antes do `install()` do pacote, porque ele já faz os dois, na
   ordem certa (manifesto → pastas → `escritorio-hook.json` + entrada no manifesto → merge). Chamar `writeHookConfig` por
   fora deixaria o manifesto diferente do arquivo se o `install` falhasse depois.
2. Migrations: uso `dist/migrations` (`resolveMigrationsDir`, o que o `copy-migrations` da infra gera e o smoke confere), não
   `dist/main/migrations` como dizia o briefing; sem build, `packages/db/src/migrations` (caminho real conferido).
3. Smoke da infra não rodado (grava em `%APPDATA%\Escritorio` real); substituído pela checagem do Electron real isolado acima.
   Pendente para o techlead/infra: "smoke com userData isolado".
4. Membros além das portas (nas implementações; as portas não foram tocadas): `ApiKeyStoreImpl.open()`,
   `NotifierImpl.notifyInteraction({ …, agentId? })`, `notifyHostProblem()` e `idle()`. Pedido 2.
5. SR-103 aplicado ao pé da letra para sessões externas: "precisa de você" só em sessão confirmada. Hoje o controle só
   conhece alvos com pausa/parada/fila, então uma sessão externa sem ação do usuário **não** notifica pelo hook
   `Notification` (o briefing pedia incluí-lo). A opção `externalNeedsYou: 'all'` existe; decisão pedida (pedido 3).
6. `wave_done` e `delivered` são heurísticas sobre o `status.md` e os `Stop`s (não há marcador explícito no protocolo do
   TechLead). Pedido 4.
7. SR-023 cita códigos 0/1/2; segui o briefing (0 e 1). Se o lead quiser, 2 = "settings.json inválido, nada alterado".
8. Resumo com 1 item: "Mais 1 aviso." (o modelo só tem o plural).
9. `electronSupport` fixo em `'supported'` (Electron 45 está na janela de suporte hoje); a tabela de fim de suporte é da
   infra/segurança (SR-089).
10. A contagem de fixtures de hooks é 37, não 39 como diz o relatório .2 (só documentação; o pipeline não perde nada).

## Pedidos a outras áreas
1. **Frente .2 / lead (ingestor, bloqueante para SR-065 em produção)**: canal de segredos conhecidos para o worker. Proposta:
   membro opcional `IngestService.setKnownSecrets?(values: readonly string[]): void` e mensagem
   `{ t: 'known_secrets', values }` em `ingest/protocol.ts`, aplicada pelo worker com `clearKnownSecrets` +
   `registerKnownSecret` antes do próximo lote e reenviada a cada reinício do worker; o runtime chama a partir do registro do
   `ApiKeyStore` (já é injetável, `registry`). Considerar reprocessar (REC-23) quando a chave muda. O `it.fails` vira teste
   normal quando entrar.
2. **Lead (portas)**: acrescentar opcionais `ApiKeyStore.open?()`, `agentId?: string | null` no input de
   `Notifier.notifyInteraction` e `Notifier.notifyHostProblem?(…)`. Contrato (`HooksStatusSchema.issues`): falta uma issue
   para "imagem do servidor de controle não confere" (hoje vira `outdated` + código no log).
3. **lead-seguranca / design**: decidir SR-103 para sessões externas. Proposta: considerar confirmada a sessão cujo hook de
   controle autenticou no pipe (o controle precisa expor as sessões vistas, ex. `ControlStateView.seenSessions` — pedido ao
   dono de `control/**`). Também: ACL restrita da pasta `secrets` (SR-098 depende do SR-012, que ninguém aplica ainda).
4. **Design / techlead**: um marcador explícito para "onda concluída" e "projeto entregue" no `status.md` (ex. "Onda 2 de 4 —
   concluída", "Entregue") para trocar as heurísticas; texto singular do resumo.
5. **lead-infra**: (a) empacotar os exes + `manifest.json` em `<resourcesPath>\hooks` (O4); (b) `app.setAppUserModelId(...)`
   no main (toasts do Windows em dev e em instalações sem atalho); (c) smoke com `userData` isolado (P-1); (d) continua
   pendente o `alwaysBundle` do preload (pedido 1 da .1): o `dist/preload/index.cjs` gerado agora ainda tem
   `require("@escritorio/contracts")`, então o renderer real não recebe `window.escritorio`; (e) confirmar o worker do
   ingestor dentro do asar empacotado.
6. **Dono de `control/**` (lead #4) / hooks (lead #3)**: 20 testes de `control/**` falham com o `escritorio-hook-ctl.exe`
   atual (`config-absent`): os testes precisam escrever `escritorio-hook.json` ao lado do exe que usam.
7. **lead-qa**: remedir RNF-02 com a máquina livre (a cauda sob CPU disputada chegou a 927 ms).

## Pendências e riscos
- SR-065 no worker (acima): até o pedido 1, uma chave sem padrão impressa por uma sessão vai em claro para o banco e para a
  UI. Contorno possível sem tocar no ingestor: `ingestMode: 'inline'` quando há chave (custa o isolamento do REC-02); não
  apliquei, decisão do lead.
- O token do servidor de controle também deveria ser segredo conhecido (SR-065) — é do `control/**`.
- Notificações do Windows não foram vistas na tela (sem janela visível nesta rodada); a lógica e o adaptador estão testados
  com fakes e o `Notification` real só é criado fora de foco.
- Heurísticas de `wave_done`/`delivered` podem errar até haver marcador (pedido 4).
