# Relatório USO-01.2: o app lê o spool novo, migra a chave, importa o LocalCache e mostra as falhas dos hooks

- Subagente: backend-dados-cache. Lead: lead-backend. Tipo: IMPLEMENTACAO. Modelo: opus (Claude Opus 5.5). Data: 2026-10-28.
- Sem commit, sem `pnpm install`, sem build, Electron, smoke ou E2E do Playwright. Não toquei em `packages/hooks/**`,
  `apps/desktop/src/main/hooks-config/**`, `packages/contracts/src/ipc.ts`, `ipc/test-support.ts` nem em `docs/**`
  (fora este relatório).

## 1. O que foi feito

### 1.1 Caminhos: `apps/desktop/src/main/hooks-data.ts` (novo)
`resolveHooksDataPaths(env) → { hooksDir, packagesDir }`. É pura (lê só o `env` que recebe).
- `hooksDir` vem de `resolveHooksDataDir({ env })`, normalizado com `path.win32.normalize` e validado com o
  `isAbsoluteLocalPath` de `control/host/port-protocol.ts`. Usei esse e não o de `ingest/protocol.ts`, que puxa
  `@escritorio/db` pela lista de queries.
- Um `..` no perfil é recusado como foi escrito, porque o `joinPath` do pacote o resolveria em silêncio.
- `packagesDir` é `<LOCALAPPDATA>\Packages` quando LOCALAPPDATA é absoluto e local; senão é `undefined`.
- Quando não resolve, lança `HooksDataPathError` com `code: 'hooks_dir_invalid'` e sem caminho na mensagem.

### 1.2 Chave do controle
- `ctl-key.ts`:
  - novo status `migrated` em `CtlKeyStatus`;
  - opção `legacyDir?`. Quando a pasta nova não tem chave utilizável (nem bruta de 32 bytes, nem selada que abra), o
    app lê a chave antiga, primeiro a selada e depois a bruta de 32 bytes, e a grava pelo `writeKeyFile` de sempre
    (DACL só do usuário e rótulo Medium NO_READ_UP lido de volta), junto com a cópia selada.
  - A pasta antiga só é lida: nunca é gravada nem apagada. Se for a mesma pasta da chave (sem diferenciar
    maiúsculas), ela é ignorada. Se a leitura da antiga falhar, uma chave nova é criada.
- `control/index.ts` `prepareControl()`:
  - `resolveHooksDataPaths`, depois `ensureHooksDirs({ hooksDir })`, antes de tudo;
  - erros: `ControlSetupError('hooks_dir_invalid' | 'hooks_dir_unsafe' | 'hooks_dir_failed')`;
  - a chave vai para `dirs.control` com `legacyDir: dataDir`;
  - `<dataDir>\control` e `<dataDir>\logs` continuam onde estavam.
- `control-api.ts`: só um comentário. `migrated` é a mesma chave, então não gera aviso ao usuário. O union cresce sozinho.

### 1.3 Ingestão
- **`ingest/spool-roots.ts` (novo).** Define o tipo `SpoolRoot { kind: 'main' | 'legacy' | 'import', dir, prefix }`, as
  funções `mainRoot` (`abajur/`) e `legacyRoot` (`''`) e a descoberta `discoverImportRoots(packagesDir)`.
  - A descoberta é síncrona, só lê e roda uma vez no `start`.
  - Nome do pacote: casa `^[A-Za-z0-9._-]{1,100}$` (nunca `.` ou `..`).
  - Cada componente `LocalCache`, `Local`, `Escritorio` e `spool` precisa ser um diretório real, verificado com
    `lstat`. Um link faz o pacote ser ignorado e contado em `linked`.
  - Teto de 64 raízes. Prefixo `msix-<pacote>/`.
- **`spool-files.ts`:** `keyOf` e `listSpoolFiles` ganharam o parâmetro `prefix` (padrão `''`).
- **`engine.ts`:**
  - **Raízes.** `EngineConfig.hooksDir?/packagesDir?`. No `start`, `ensureHooksDirs`; quando falha, a raiz principal
    fica de fora e conta `hooks_dir_unsafe` ou `hooks_dir_failed`. As raízes ficam `[principal?, antiga, ...MSIX]`.
  - **Watch.** Um `fs.watch` por raiz principal ou antiga, nunca na MSIX.
  - **Scan.** As raízes MSIX entram no primeiro scan e depois a cada `importScanEveryMs`: tuning novo, padrão 60 s, em
    `IMPORT_SCAN_EVERY_MS`.
  - **Poda.** Um arquivo sumido só é esquecido nas raízes varridas naquele scan. Uma raiz MSIX não varrida mantém os
    seus arquivos.
  - **Arquivos.** Todo arquivo passa por `verifyInside(<sua raiz>, arquivo)` e pelo mesmo pipeline. Uma chave acima de
    256 caracteres é descartada com `spool_key_too_long`. Isso não acontece com os nomes permitidos: o pior caso tem
    cerca de 200 caracteres.
  - **Limpeza (SR-048).** Roda só nas raízes principal e antiga. `toTomb`, `deleteTomb` e o `rmdir` das pastas de dias
    passados ignoram a MSIX e usam a pasta da própria raiz.
  - **`dataAclTargets(dataDir, hooksDir?)`:** com `hooksDir`, `[root, hooks, spool: <hooksDir>\spool]`; sem, igual a
    antes. O guard só recebe o `hooksDir` depois que ele passou no `ensureHooksDirs` (o icacls não pode seguir uma
    junction).
  - `hooksDirFailureCode(error)` foi exportado para o serviço usar.
- **`service.ts`:**
  - inline: repassa `hooksDir` e `packagesDir` ao engine;
  - worker, no `doStart` (no main, antes do spawn): roda `ensureHooksDirs` e só manda `hooksDir` no `init` se ele
    passou; senão emite `warn(hooks_dir_unsafe | hooks_dir_failed)`. `packagesDir` vai sempre que existe. O guard SR-012
    roda com o `hooksDir` verificado.
- **`protocol.ts`:** `init.hooksDir?` e `init.packagesDir?`, os dois `LocalPath` estritos.
- **`worker/entry.ts`:** repassa ao engine.
- **`secrets/data-acl.ts`:** papel novo `hooks` em `DataDirRole`.
- `ports.ts`: não mexi (os comentários do lead já descrevem o comportamento implementado).

### 1.4 Runtime e IPC
- **`runtime.ts`:**
  - `RuntimeOptions.hooksDir: string` (obrigatório) e `packagesDir?: string`, repassados ao `createIngestService` e
    ao `createHooksConfig({ …, hooksDir })`;
  - seam de teste `hooksConfig?: HooksConfig`;
  - no passo 7, antes do `registerIpc`, `reconcileHooks`: um `await` com teto de 5 s
    (`HOOKS_RECONCILE_LIMIT_MS`, pelo `withTimeout`). Gera um único código: `hooks:reconcile:<outcome>` ou
    `hooks:reconcile_failed` (problema, rejeição, exceção síncrona ou teto). Nunca impede o arranque.
  - Uma porta sem `reconcile` não é chamada.
- **`runtime-electron.ts`:** três trechos mínimos.
  - o import;
  - `resolveHooksDataPaths(process.env)` logo depois do `resolveControlDataDir`, com `warn('hooks_dir_invalid')`,
    `gate?.fail()` e `return` na falha;
  - `hooksDir` e `packagesDir` no `startRuntime`.

  Reli o arquivo antes de editar. Outro lead mexeu nele depois (close-guard, USO-03); conferi pelo diff e as duas
  mudanças convivem. Não rodei o prettier nesse arquivo: ele já estava formatado.
- **`handlers-settings.ts` `getHooksStatus`:** inclui `failures`, campo a campo, só quando não está vazio.
- **`ipc/e2e/harness.ts`:** `hooksDir = <root>\profile\.abajur` (pode ser sobrescrito por `overrides.hooksDir`) e
  `Harness.hooksDir`. Era o único chamador de `startRuntime` fora do `runtime-electron`.

### 1.5 Contrato e tela
- `packages/contracts/src/ipc-uso01.test.ts` (novo). Não mexi em `ipc.ts`.
- `apps/web/src/lib/i18n/texts.hooks.ts` (novo, com o cabeçalho e a voz dos outros arquivos de textos):
  - a issue `hooks_dir_unsafe`;
  - os 2 títulos;
  - o `when` com plural;
  - os 9 motivos. `config_missing`, `spool_redirected` e `key_mismatch` usam o texto do briefing.
  - Nenhum texto tem caminho absoluto. O arquivo está registrado em `app-messages.ts` (`APP_MESSAGES` e
    `APP_MESSAGE_PARTS.hooks`).
- `hooks-section.tsx`:
  - `issueText` cobre `hooks_dir_unsafe`;
  - um `Banner tone="danger"` por item de `failures`, logo abaixo do `role="status"`, com título por hook, motivo e a
    linha `when` (`formatDayTime`, `count`);
  - o "agora" vem de `useNow()` dentro do banner, porque a regra `react-hooks/purity` proíbe `Date.now()` no render.
  - O resto da seção não mudou.

### 1.6 Isolamento dos smokes
- `scripts/lib/smoke-sandbox.ts`: `SmokeSandbox.home` (`<root>\home`, criado) e `sandboxEnv` com `USERPROFILE`.
- `scripts/smoke-installed.ts`, `isolatedEnv`: descarta o `USERPROFILE` herdado (em qualquer caixa) e põe
  `<tmp>\home`, que é criado junto das outras pastas.
- `src/main/smoke-sandbox.test.ts`: confere as chaves do env, que `home` existe sem `.abajur` e que
  `resolveHooksDataPaths(sandboxEnv)` cai dentro do sandbox.

## 2. Comandos e resultados

| Comando | Resultado |
|---|---|
| `Test-Path $env:USERPROFILE\.abajur` antes e depois de cada rodada (4 rodadas) | `False` em todas: o `.abajur` real nunca foi criado |
| `pnpm --filter @escritorio/desktop exec vitest run src/main/ingest src/main/control src/main/ipc src/main/secrets src/main/smoke-sandbox.test.ts src/main/hooks-data.test.ts --maxWorkers=4` | **1032 passaram, 2 falharam, 2 pulados** (1036 testes, 70 arquivos). As 2 falhas são de `ipc/folders.test.ts` (`otherSettings` do USO-06, de outro lead-backend; não toquei em `folders.ts`). Pulados: 1 de antes e o meu USO-12 (§4). Os testes com o hook real rodaram com o exe fixado de `target/release`. |
| `pnpm --filter @escritorio/desktop typecheck` | Falha só em arquivos ou chamadas da USO-01.1: `hooks-config/hooks-config.ts(279,38)` e `(359,33)` (`StatusOptions`/`InstallOptions` em andamento) e `ipc/runtime.ts(486,11)` (`hooksDir` ainda não existe em `HooksConfigOptions`; escrevi a chamada contra a assinatura do briefing, §4). Nenhum outro erro. |
| `eslint --max-warnings 0` nos arquivos alterados do desktop (`ingest/**`, `control/key`, `control/index`, `control-api`, `hooks-data*`, `secrets/data-acl`, `ipc/runtime*`, `handlers-settings`, `ipc/e2e/**`, `smoke-sandbox*`, `scripts/*`) | 0 problemas |
| `eslint --max-warnings 0` nos arquivos web e no teste do contrato | 0 problemas |
| `pnpm exec prettier --write` nos meus arquivos (menos `runtime-electron.ts` e `smoke-installed.ts`, que o `--check` já aprovava) | ok |
| `pnpm --filter @escritorio/contracts test` | **591 passaram, 1 falhou** (592). A falha é de antes da minha tarefa e de outra frente: `ipc.test.ts > no method returns the API key (SR-100)` pega `"key"` em `inspectProjectFolder.otherSettings` (USO-06). O meu `ipc-uso01.test.ts` passa (8/8). |
| `pnpm --filter @escritorio/web exec vitest run src/components/settings src/lib/i18n --maxWorkers=4` | **55/55** (5 arquivos), com os 4 novos e `app-messages.test.ts` (sem chave duplicada) |
| `pnpm --filter @escritorio/web exec tsc --noEmit` | sem erro (exit 0) |

### Testes novos
| Arquivo | Testes | O que cobre |
|---|---|---|
| `src/main/hooks-data.test.ts` | 5 | caminho normalizado, HOMEDRIVE+HOMEPATH, `packagesDir` ausente/relativo/UNC/`..`, `hooks_dir_invalid` sem caminho na mensagem (inclusive `..` e `\\?\`) |
| `control/key/ctl-key.test.ts` (bloco novo) | 8 | migração da selada (status `migrated`, chave igual, bruta+selada na nova, ACL só do usuário + rótulo lido de volta, antigas intactas byte a byte, próxima carga `loaded`); selada vence bruta diferente; migração da bruta com e sem sealer; nova com chave ignora a antiga (inclusive só a bruta: `resealed`); nenhuma chave cria; antiga inutilizável cria e fica intacta; `legacyDir` igual à pasta da chave; chave ausente de inspect, JSON, String, console e erro, e falha de icacls na migração sem resto na pasta nova |
| `ingest/roots.test.ts` | 14 | principal + antiga entram e o mesmo nome de sessão não colide (chaves `abajur/…` e sem prefixo); sem `hooksDir` tudo como antes; checkpoint antigo na metade do arquivo lê só a outra metade; `hooksDir` junction (e `spool` junction): `hooks_dir_unsafe`, a antiga continua lida, o SR-012 não segue a junction; ordem `[root, hooks, spool]` do guard; **LocalCache simulado**: N linhas → N eventos, o reinício não relê nada (`batches/inserted/duplicates = 0`), e depois da limpeza (que comprovadamente rodou, apagando um arquivo antigo) o arquivo MSIX continua com o mesmo nome, tamanho e mtime, e a pasta do dia também; nova varredura a cada `importScanEveryMs`; sem `packagesDir` não importa; junction em `…\Escritorio\spool` e em `LocalCache\Local` ignorada (`import_spool_linked`); descoberta (nomes, teto da chave); **modo worker** com `hooksDir`/`packagesDir` no `init` (as 3 raízes entram) e com `hooksDir` junction (não vai no `init`, só a antiga); schema do `init` |
| `ipc/runtime.test.ts` (+6) | 6 | o runtime lê `<hooksDir>\spool` e a antiga; `reconcile` chamado 1 vez e antes da primeira resposta de `getHooksStatus` (ordem registrada) com `hooks:reconcile:rewritten` no log; rejeição ou problema viram `hooks:reconcile_failed` (sem dado no log); reconcile que nunca responde segura no máximo cerca de 5 s; porta sem `reconcile`; `getHooksStatus` com `failures` passa no `resultSchema` do contrato e `failures: []` some da saída |
| `ipc/e2e/hooks-after-update.e2e.test.ts` | 2 (1 pulado) | USO-12 completo (§4) |
| `packages/contracts/src/ipc-uso01.test.ts` | 8 | sem `failures`, 0, 1 e 2 itens; recusa 3 itens, `reason` desconhecido, `count` 0, negativo, fracionário e acima do teto, campo extra, campo faltando, hook desconhecido, `since`/`lastAt` sem `Z`; aceita `hooks_dir_unsafe`; saída do `getHooksStatus`; versão `1.4` |
| `apps/web/src/components/settings/settings.uso01.test.tsx` | 4 | um banner `danger` por hook abaixo do status (título, motivo, `37 falhas`/`1 falha`); os 9 motivos têm texto e nenhum caminho absoluto; issue `hooks_dir_unsafe`; sem `failures` (ausente ou vazio) nenhum banner |
| `src/main/smoke-sandbox.test.ts` | (asserções novas nos 2 testes que já existiam) | `USERPROFILE` no env, `home` criado e sem `.abajur`, `resolveHooksDataPaths` dentro do sandbox |

## 3. Mapa de raízes e chaves (o "cache" desta tarefa: o checkpoint)

| Raiz | Pasta | Prefixo da chave | Varredura | `fs.watch` | Limpeza (SR-048) |
|---|---|---|---|---|---|
| principal | `<hooksDir>\spool` | `abajur/` | todo scan (250 ms) | sim | sim |
| antiga | `<dataDir>\spool` | nenhum (as chaves de sempre) | todo scan | sim, quando existe | sim |
| MSIX | `<packagesDir>\<pacote>\LocalCache\Local\Escritorio\spool` | `msix-<pacote>/` | 1º scan e depois a cada 60 s | não | **nunca** (nada é renomeado, apagado ou removido) |

- A garantia continua a mesma: pelo menos uma vez, idempotente, e o checkpoint só anda depois do commit, em todas as
  raízes.
- O arquivo de checkpoints é um só. O prefixo separa as chaves, que têm no máximo cerca de 200 caracteres, abaixo do
  teto de 256 do `QuarantineRangeSchema`.
- Pool e conta de conexões: não se aplica (SQLite local, um handle no worker).

## 4. Desvios, dependências e pendências

1. **`HooksConfigOptions.hooksDir` e `reconcile` reais (USO-01.1) ainda não existem.** Escrevi a chamada
   `createHooksConfig({ …, hooksDir })` contra a assinatura do briefing. Até a outra frente entregar, sobra o erro
   `runtime.ts(486,11)` no typecheck, que não afeta a execução dos testes.
   - O e2e USO-12 (`ipc/e2e/hooks-after-update.e2e.test.ts`) está pronto e roda com `it.runIf(RECONCILE_READY)`.
     `RECONCILE_READY` detecta `reconcile` no `createHooksConfig` real, sem I/O. Hoje ele é reportado como **pulado**,
     visível na contagem.
   - **O lead precisa rodar esse teste depois da USO-01.1, com o build `test-args` do hook em `target/release`.**
     O teste espera que `escritorio-hook.json` tenha `spool_dir = <hooksDir>\spool` e `key_file =
     <hooksDir>\control\ctl.key`, que o hook leia o config ao lado do exe com `observe --escritorio-hook=v1`, e que o
     reconcile devolva `rewritten` quando o config sumiu.
2. **Seam de teste em `RuntimeOptions.hooksConfig?`.** Acrescentei esse campo para os testes do runtime usarem o
   `fakeHooks()`. O harness não tinha como injetar a porta. Não muda a produção.
3. **O `ensureHooksDirs` roda duas vezes no modo worker** (no main antes do spawn e de novo no engine do worker). É
   idempotente e custa uma sonda de escrita a mais por arranque. Mantive como defesa em profundidade.
4. **O controle depende agora do `.abajur`.** Se `%USERPROFILE%\.abajur` for uma junction (ou não puder ser criado), o
   controle fica `server: 'down'` com `hooks_dir_unsafe` (ou `hooks_dir_failed`). Esse é o comportamento pedido. A tela
   de Hooks mostra a issue quando a frente USO-01.1 passar a reportar `hooks_dir_unsafe` no `status`.
5. **Pedidos ao lead-dados:** nenhum (sem schema, índice ou tabela).

## 5. Riscos

- **Junction trocada com o app aberto.** Se a raiz principal virar junction com o app aberto, ninguém a recusa até o
  próximo arranque. O `ensureHooksDirs` roda só no `start`, e um arquivo novo passa pelo `verifyInside` contra o
  realpath da raiz, que seguiria a junction.
  - Mitigação possível: um `lstat` barato da raiz e do `spool` a cada scan.
  - Não fiz, porque o briefing pede a checagem no `start`. O atacante seria o próprio usuário.
- **Descoberta MSIX no worker.** Ela faz `readdir` de `%LOCALAPPDATA%\Packages` (centenas de entradas) e até 4
  `lstat` por pacote, uma vez, na thread do worker. São milissegundos, mas nunca foram medidos numa máquina com muitos
  pacotes.
- **Checkpoints MSIX ficam para sempre.** As posições dos arquivos importados ficam no checkpoint enquanto o arquivo
  existir, porque nunca limpamos ali. Isso é o que garante o "importa uma vez".
  - Se o usuário apagar o pacote, a poda remove as chaves no scan seguinte.
  - Se o app abrir sem `packagesDir`, as chaves antigas ficam no arquivo, mas não causam efeito.
- **Rebaixar de versão.** Os `ctl.key` antigos não são apagados, então uma versão anterior volta a usar a chave antiga.
  Como é a mesma chave migrada, as duas ficam iguais, a não ser que uma versão nova crie uma chave sem nada para migrar.
- **Smokes.** `isolatedEnv` agora troca o `USERPROFILE` também do instalador e do desinstalador NSIS. Isso não foi
  validado rodando o smoke, que está proibido nesta tarefa.
  - Sugestão ao lead de infra: acrescentar `%USERPROFILE%\.abajur` ao `realLocations` do `smoke-sandbox.ts`, para o
    smoke provar que o `.abajur` real não foi tocado.

## 6. Arquivos

Novos:
- `apps/desktop/src/main/hooks-data.ts`, `hooks-data.test.ts`
- `apps/desktop/src/main/ingest/spool-roots.ts`, `roots.test.ts`
- `apps/desktop/src/main/ipc/e2e/hooks-after-update.e2e.test.ts`
- `packages/contracts/src/ipc-uso01.test.ts`
- `apps/web/src/lib/i18n/texts.hooks.ts`, `apps/web/src/components/settings/settings.uso01.test.tsx`

Alterados:
- `apps/desktop/src/main/control/key/ctl-key.ts` e `ctl-key.test.ts`, `control/index.ts`, `control/api/control-api.ts`
  (só comentário);
- `ingest/{engine,service,protocol,spool-files,constants}.ts`, `ingest/worker/entry.ts`;
- `secrets/data-acl.ts`;
- `ipc/{runtime,runtime-electron,handlers-settings}.ts`, `ipc/runtime.test.ts`, `ipc/e2e/harness.ts`;
- `src/main/smoke-sandbox.test.ts`, `scripts/lib/smoke-sandbox.ts`, `scripts/smoke-installed.ts`;
- `apps/web/src/lib/i18n/app-messages.ts`, `apps/web/src/components/settings/hooks-section.tsx`.
