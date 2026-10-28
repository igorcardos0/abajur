# Relatório O3-CORR-2.3 — backend-dados-cache

Autor: backend-dados-cache · Data: 2026-10-28 · Lead: lead-backend · Onda O3, ciclo 2 de correções
Briefing: `docs/techlead/tarefas/O3-CORR-2.3-backend-dados-cache.md`

STATUS: **concluído** (5 de 5 achados tratados; QA-122 e QA-214 com um desvio cada, explicados na seção 6).

## 1. O que foi feito

### QA-103 (ALTA) — instalador de `settings.json`: 4 arquivos de teste novos, nenhum código de produto

| Arquivo | Linhas | Ramos | Antes (QA) |
| --- | --- | --- | --- |
| `packages/hooks/src/installer.ts` | 99,45 % (181/182) | 98,50 % (132/134) | 89,6 % / 79,9 % |
| `packages/hooks/src/backup.ts` | 100 % (55/55) | 96,15 % (25/26) | 87,3 % / 65,4 % |
| `packages/hooks/src/mask.ts` | 100 % (38/38) | 100 % (26/26) | 89,5 % / 80,8 % |

Testes novos, um por motivo de recusa da verificação pós-escrita (cada um afirma o código, o motivo na mensagem e o estado final dos arquivos; o `fs` é injetado, só pastas temporárias):

- `installer.verify.test.ts`: "the file disappeared after the write" (o arquivo é apagado; o backup guarda os bytes anteriores), "the written file does not parse (SETTINGS_INVALID_JSON)" (o arquivo do outro escritor, quebrado, fica como está), "the written file is empty", "protected keys changed" (as entradas nossas são retiradas e o arquivo volta **byte a byte** ao original), "the rest of the file is not equal to the previous one", "our entries are not as expected"; mais: `hooks` de tipo errado com `withPath` (install e dryRun), `mkdir` da pasta do settings falhando (`WRITE_FAILED`), `escritorio-hook.json` ilegível (`HOOK_CONFIG_WRITE_FAILED`, `settings.json` intacto), backup órfão que não pode ser apagado na corrida, relógio padrão (`now` omitido) e `status` com arquivo ilegível/quebrado (`settings_invalido:SETTINGS_READ_FAILED` / `SETTINGS_INVALID_JSON`).
- `installer.rollback.test.ts`: os ramos de `restoreBackup`/`unlink` dentro de `transact` (`POST_WRITE_VERIFICATION_FAILED` com e sem backup, `ROLLBACK_FAILED` com e sem backup) e o `withPath` de erro que já tem caminho. Esses ramos só rodam quando os bytes lidos de volta **são** os que escrevemos (mesmo SHA-256) e mesmo assim quebram uma invariante, ou seja, quando o próprio merge está errado. O merge real nunca faz isso, então o teste troca só `mergeInstall` (`vi.mock('./merge.ts')`) por um que adultera o resultado; arquivos, backup, escrita atômica e verificação são os reais.
- `backup.errors.test.ts`: `BACKUP_FAILED` (mkdir, open, disco cheio no meio da escrita, 1001 nomes que já existem sem apagar arquivo alheio), `BACKUP_VERIFY_FAILED` com `unlink` falhando, poda que não consegue apagar, `pruneBackups`, `listBackups` (pasta ausente e erro de leitura), `restoreBackup` (relido diferente, relido ilegível, `rename` ocupado com `sleep`/`clock` injetados, falha persistente que deixa o atual intacto).
- `mask.test.ts`: array, chave sensível em qualquer caixa, `env` que não é objeto, `--flag valor` com valor não string, `args` que não é array, primitivos, entrada não modificada.
- Apoio: `packages/hooks/src/test-utils/install-fixture.ts` (ambiente temporário + `afterOurRenameFs`, `lyingReadBackFs`, `errno`).

Verificação por mutação (cópia temporária do módulo, apagada em seguida; cada mutação derruba o teste esperado): retirar a checagem de `protected keys`, retirar a de "file disappeared", retirar a comparação do `restoreBackup`, fazer o `createBackup` apagar arquivo alheio em `EEXIST`, deixar de mascarar chave sensível.

### QA-121 (MEDIA) — `secrets/api-key-store.ts`: 99,42 % linhas · 93,02 % ramos (antes 88,4 % / 77,9 %)
`apps/desktop/src/main/secrets/api-key-store.errors.test.ts` (28 testes): `mkdir`/`writeFile`/`open`(fsync)/`rename` falhando (chave anterior preservada, arquivo temporário removido, `rm` falhando não esconde o erro), `rename` retentado (EBUSY/EACCES) com relógio falso e esgotado (9 tentativas), `safeStorage` indisponível, que lança, que devolve vazio ou não-bytes, arquivo vazio/grande demais/pasta no lugar do arquivo, leitura com EIO, arquivo que some entre `stat` e `read`, `stat` com EACCES/ENOENT/ENOTDIR, decifrado que não é chave (KS-08), `shouldReEncrypt` com falha de gravação e de cifra, `remove` com `rm` falhando (a chave continua registrada e o arquivo continua) e depois funcionando, registry que recusa/falha ao desregistrar. Valores fictícios óbvios (`FAKE-KEY-NOT-REAL-...`); nenhum aviso ou resultado contém a chave.

### QA-115 (MEDIA) — `window.test.ts` e `security.test.ts` (só testes)
- `window.test.ts` (7 → 24 testes): a tabela `webPreferences` inteira com `toEqual` (qualquer chave a mais, a menos ou invertida falha), em janela visível e oculta; cada preferência de segurança como **valor explícito** (`sandbox`, `contextIsolation`, `nodeIntegration*`, `webSecurity`, `allowRunningInsecureContent`, `webviewTag`, `experimentalFeatures`, `navigateOnDragDrop`); preload exato; `devTools` por modo (e só ele muda); o guard SR-079 (`webPreferencesViolations`) recusa montar a janela; registro em `factoryWindows`; URL carregada; falha de carga é registrada.
- `security.test.ts` (4 → 19 testes): `setPermissionRequestHandler` nega 17 permissões e `setPermissionCheckHandler` devolve `false` (produção e desenvolvimento), `setDevicePermissionHandler`/display-media, sessão endurecida uma vez e de forma independente; `webRequest` em produção deixa só `app://escritorio`, `data:` e `blob:app://escritorio/` e cancela 17 URLs (http, https, ws, wss, ftp, file, chrome-extension, filesystem, devtools, `app://evil`, credenciais, blob alheio, URL inválida), com o aviso; desenvolvimento adiciona só `http`/`ws` de `127.0.0.1:3417` e `devtools:`; troca de CSP só no dev server; `will-navigate`/`will-frame-navigate`/`will-redirect` ficam na origem; `window.open` negado para qualquer URL.
- **Prova de que falha**: mutações em cópia temporária de `window.ts`/`security.ts` (apagadas) derrubam o teste: `sandbox: false` (o guard e as tabelas falham), `contextIsolation: false`, `nodeIntegration: true`, `devTools` sempre ligado; `sandbox: false` **com o guard SR-079 removido** (só os testes novos pegam: "has exactly the hardened table", "sandbox is true...", "refuses to build"); permissão `callback(true)`, check `true`, rede nunca cancelada, `window.open` permitido.

### QA-122 (MEDIA) — binário do hook fixado (P-323)
- `apps/desktop/src/testing/pin-hook.ts` (lógica pura, testável), `pinned-hook-global-setup.ts` (globalSetup do Vitest) e `vitest.config.ts` (`globalSetup`).
- Uma vez por execução: copia `escritorio-hook*.exe` de `packages/hooks/native/target/release` para `os.tmpdir()/escritorio-pinned-hook-*`; lê a origem, grava a cópia, **relê a cópia e confere o SHA-256**, relê a origem e confere de novo; se a origem mudou no meio (recompilação, linker segurando o arquivo) repete a rodada inteira (até 20 vezes, 250 ms), de modo que a pasta é um conjunto consistente. Exporta `ESCRITORIO_TEST_PINNED_HOOK_DIR` e apaga a pasta no teardown.
- `ingest/test-support.ts`: `pinnedHookBinDir()` (lê a variável; erro claro se o globalSetup não rodou, nunca cai na pasta viva) e `pinnedHookExe()` (erro com o motivo se o exe não pôde ser fixado; os testes falham com mensagem, não pulam). A constante `HOOK_EXE` foi **removida**.
- Trocados os usos em `ingest/data-acl.test.ts`, `ingest/worker.test.ts` e `ipc/e2e/runtime.e2e.test.ts`. `ingest/race.test.ts` não usa o exe (só `process.execPath` e o fixture de escrita): nada a trocar. `hooks-config/hooks-config.test.ts` não foi tocado.
- `src/testing/pin-hook.test.ts` (12 testes): cópia, hashes, recompilação depois da cópia não chega à cópia, origem que muda no meio (2 rodadas), arquivo preso (EBUSY), desistência com motivo, cópia que não confere, origem sem exe, helpers e a pasta real desta execução.
- **Achado importante do QA-122** (por que 7 testes ficavam vermelhos): o exe em `target/release` é o build de **produção**, que pelo SEC-020 não grava nada sem um `escritorio-hook.json` válido ao lado; só o build `test-args` dispensa o arquivo. Quem alterna entre `build:native` e `build:native:test` na mesma pasta troca o comportamento sob os testes. Ver desvio 1 (a pasta fixada leva um `escritorio-hook.json` mínimo de teste).
- Antes/depois: `worker.test.ts` com o exe de produção atual: 2 de 8 vermelhos (`events` nunca chegavam) → 8/8; `data-acl` e `runtime.e2e` idem (no conjunto: 17 arquivos, 211 testes, todos verdes).

### QA-214 (MEDIA) — `ingest` ficou `stopped` por 45 s sob carga

**(a) Causa provável, com evidência.** O watchdog do `WorkerIngestService` julga o worker pelo tempo desde a **última mensagem processada** (`hangTimeoutMs` 10 s, limite de lote 8 s, `ready` 120 s). Quando o próprio supervisor (a thread principal) fica parado por starvation de CPU ou tarefa síncrona longa, o timer do watchdog dispara **antes** de a fila do `MessagePort` ser entregue (o laço do Node faz timers antes do poll): o worker, saudável, parece mudo durante toda a parada. Resultado: `worker_hang` → `terminate()` → reinício; cada reinício consome o orçamento de 3 por minuto; esgotado, `stoppedForGood` → `stopped`/`worker_crashed`, **sem recuperação** até reiniciar o app (contrato `ipc.md`). Sob a suíte E2E pesada (e `electron.launch` passando de 60 s, sinal de CPU saturada) isso é plausível e explica um `stopped` que não aparece isolado.
Evidência reproduzível: (1) um script Node puro (worker com heartbeat de 100 ms, parada síncrona de 3 s no laço) mostra `tick sinceMsg=3102` **antes** de qualquer `msg` entregue; (2) `supervisor-stall.test.ts`, teste "EVIDENCE", com o perdão desligado (`stallMs: Infinity`, o comportamento de antes) mata um worker saudável com `worker_hang` + `worker_restarted` depois de 3,5 s de parada; (3) o mesmo cenário com o código novo não mata ninguém; (4) o worker real sobe em ~0,8 s isolado (log novo), longe dos prazos. Não há como provar em produção que foi esta a causa da ocorrência única de 11:37 (sem log do main daquela execução); é a única via do código que leva a `stopped` permanente por lentidão sem erro real. Descartei o `db_open_failed` (também `stopped`, mas com backoff 0,5 → 30 s e recuperação: o estado volta a `live` na tentativa seguinte) e o prazo de `init` (120 s, dez vezes o necessário).

**(b) Correção** (`ingest/service.ts`, `constants.ts`): o tick do watchdog mede o atraso do **próprio** tick; se passou de `SUPERVISOR_STALL_MS` (2 s, tick normal de `WATCHDOG_EVERY_MS` 250 ms), perdoa a parada: renova `lastMessageAt`, renova `busySince` do job declarado, soma a parada ao crédito do prazo de `ready`, registra `warn('supervisor_stalled')` e não mata nada. Um hang real continua sendo pego (teste com worker mudo: `worker_hang` + `worker_restarted`, e o reiniciado é o real); um start que nunca termina continua morrendo no prazo de `ready` (descontada a parada). A política de orçamento (3 por minuto, `stopped`/`worker_crashed` definitivo) **não foi alterada**: está no contrato (`ipc.md`, `ipc.ts`) e o `worker.test.ts` exige. Teste novo `ingest/supervisor-stall.test.ts` (8 testes, worker real; a parada é um bloqueio síncrono real da thread, sem relógio falso: o relógio falso não reproduz a ordem timer-antes-da-porta).

**(c) Log de partida** sem dados: `[ingest] worker_ready +Nms`, uma vez por spawn (reinícios inclusos), por `options.info` (novo, opcional, padrão `console.warn('[ingest] ...')` porque o lint só permite `warn`/`error`). Fora do canal `warn(code)` de propósito, para não virar `[runtime] ingest:...` inesperado no smoke.

**Códigos novos de `lastErrorCode`: nenhum.** Novo código de `warn` (não é `lastErrorCode`, não vai ao contrato IPC): `supervisor_stalled`. Observação para o lead: o smoke (`scripts/lib/smoke-log.ts`, fora do meu escopo) conta qualquer `[runtime] ingest:<código>` fora de `EXPECTED_RUNTIME_CODES` como inesperado; se quiser que uma parada do supervisor durante o smoke não reprove, `supervisor_stalled` entra nessa lista (ou fica como está: o smoke acusar "a máquina estava sufocada" é informação útil).

## 2. Arquivos

Criados:
- `packages/hooks/src/installer.verify.test.ts`, `installer.rollback.test.ts`, `backup.errors.test.ts`, `mask.test.ts`, `test-utils/install-fixture.ts`
- `apps/desktop/src/main/secrets/api-key-store.errors.test.ts`
- `apps/desktop/src/main/ingest/supervisor-stall.test.ts`
- `apps/desktop/src/testing/pin-hook.ts`, `pin-hook.test.ts`, `pinned-hook-global-setup.ts`

Alterados:
- `apps/desktop/vitest.config.ts` (globalSetup)
- `apps/desktop/src/main/window.test.ts`, `security.test.ts` (só testes)
- `apps/desktop/src/main/ingest/test-support.ts` (`pinnedHookBinDir`, `pinnedHookExe`; `HOOK_EXE` removida), `data-acl.test.ts`, `worker.test.ts` (só o uso do exe)
- `apps/desktop/src/main/ipc/e2e/runtime.e2e.test.ts` (só o uso do exe)
- `apps/desktop/src/main/ingest/service.ts`, `constants.ts`, `ports.ts` (QA-214)

Não alterados (escopo respeitado): código de produto de `packages/hooks/src`, `window.ts`, `security.ts`, `hooks-config/**`, `schema.prisma`/`packages/db`, `docs/**` (exceto este relatório), `~/.claude`, `settings.json` real. O instalador só rodou contra pastas temporárias. Arquivos normalizados para LF (o repositório usa `eol=lf`).

## 3. Verificação (comandos e resultados)

| Comando | Resultado |
| --- | --- |
| `pnpm --filter @escritorio/hooks` → `tsc --noEmit` | limpo |
| `pnpm --filter @escritorio/hooks` → `eslint . --max-warnings 0` | limpo |
| `packages/hooks`: `vitest run --maxWorkers=2` | 20 arquivos, **315 testes** passando |
| `apps/desktop`: `tsc --noEmit` e `tsc --noEmit -p scripts` | limpos |
| `apps/desktop`: `eslint src/main/ingest src/main/secrets src/main/window.test.ts src/main/security.test.ts src/testing src/main/ipc/e2e vitest.config.ts --max-warnings 0` | limpo. O `eslint .` do pacote inteiro acusa 10 erros em `src/session-host/worker/scripted-sdk(.test).ts` (outra frente, não corrigi) |
| `apps/desktop`: `vitest run src/main/ingest src/main/secrets src/main/window.test.ts src/main/security.test.ts src/main/ipc/e2e src/testing --maxWorkers=2` | 17 arquivos, **211 testes** passando (127 s) |
| Cobertura V8 com config fora do repositório (provider por caminho absoluto, `scratchpad/cov23`) | tabela da seção 1 |

Medidas aproveitadas da execução: latência hook→onEvents (exe real) p95 121 ms, p99 133 ms; `worker_ready` isolado ≈ 0,8 s.

Cobertura das linhas/ramos que restaram sem execução (todas defensivas, inalcançáveis sem quebrar uma invariante):
- `installer.ts:241` (braço não-`HooksInstallError` ao falhar o parse da releitura: `parseSnapshot` só lança `HooksInstallError`), `:621` e `:633` (`throw error` de `getStatus` para erro que não começa com `SETTINGS_`: `readSnapshot`/`parseSnapshot` só lançam códigos `SETTINGS_*`).
- `backup.ts:120` (`name !== undefined`, guarda de `noUncheckedIndexedAccess`).
- `api-key-store.ts:99,101,103,289,306,359,392` (`errnoOf` para valor que não é objeto, e os códigos `open_failed`/`get_failed`, que só existem para erro fora de `StoreFailure`; todo caminho do código lança `StoreFailure`).
Não apaguei nenhuma.

## 4. Mapa de chaves de cache, conta do pool, planos de consulta
Não se aplicam a este briefing (sem Redis, sem Prisma; SQLite em worker). Nenhum plano `EXPLAIN` novo; nenhuma consulta foi alterada.

## 5. Pedidos ao lead-dados (schema/índice)
Nenhum.

## 6. Desvios

1. **`escritorio-hook.json` da pasta fixada (QA-122).** O briefing pede copiar o `escritorio-hook.json` da origem. Não copio: um `escritorio-hook.json` instalado (o instalador em desenvolvimento escreve em `target/release`) carrega o `spool_dir` **real** do usuário, e um teste passaria a gravar no spool real. Além disso hoje a origem **não tem** esse arquivo, e sem ele o exe de produção não grava nada (SEC-020), que era a causa real dos testes vermelhos. O globalSetup escreve um `escritorio-hook.json` mínimo de teste (`{"schema_version":1}`, sem caminhos: o spool continua sendo o `LOCALAPPDATA` de cada teste), que serve aos dois sabores do exe (produção e `test-args`). Vale como decisão do lead se preferir copiar o da origem quando existir.
2. **`race.test.ts`** não usa o exe; nada a trocar (o briefing o listava).
3. **QA-214: política de orçamento mantida.** Não troquei "parada definitiva" por "novo reinício depois do backoff": o contrato IPC e o `worker.test.ts` fixam o `stopped`/`worker_crashed` definitivo. A correção ataca a causa (falso positivo do supervisor parado) em vez de afrouxar a política. Se o lead quiser a recuperação automática, é decisão de contrato.
4. `HOOK_EXE` foi removida de `test-support.ts` (não mantive alias, pois apontaria de novo para a pasta viva). Nenhum outro arquivo a importava.

## 7. Pendências e notas para o lead
- `hooks-config/hooks-config.test.ts:26` ainda usa `REAL_BIN = packages/hooks/native/target/release` (outra frente): trocar por `pinnedHookBinDir()` quando for a vez dela. Observação: a pasta fixada leva só os executáveis e o `escritorio-hook.json` de teste (sem `manifest.json`); se aquele teste precisar do manifesto, ele já monta o seu em pasta temporária (copia os exes).
- O `eslint .` completo do `apps/desktop` tem erros em `session-host/worker/scripted-sdk*.ts` (não é meu).
- `supervisor_stalled` (código de `warn`, não de `lastErrorCode`): ver nota sobre o smoke na seção 1.
- Não foi possível provar em produção a ocorrência única do QA-214; se voltar, o log `[ingest] worker_ready +Nms` e o aviso `supervisor_stalled` dirão se a partida foi lenta ou a thread principal ficou parada.
- Subagentes: nenhum usado (trabalho feito direto, modelo sonnet).
