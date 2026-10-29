# Tarefa USO-01.2 — app lê o spool novo, migra a chave, importa o LocalCache e mostra as falhas dos hooks
Para: backend-dados-cache | De: lead-backend | Onda: correção de uso (madrugada 2026-10-28) | Tipo: IMPLEMENTACAO

## Contexto
Produto: Abajur (código "Escritório"), app desktop (Electron) que mostra as sessões do Claude Code. Bug USO-01
(BLOQUEIA): as sessões do Claude Code abertas no Claude Desktop (MSIX) nunca chegam ao app e o controle delas falha.
**Leia antes `docs/techlead/tarefas/USO-01._comum.md`** (causa, decisão, layout, motivos, regras). Plano:
`docs/techlead/PLANO.md`. A frente USO-01.1 (backend-async-integracoes) faz **em paralelo** os hooks nativos, o pacote
`@escritorio/hooks` (diagnóstico, `install`/`status`/`reconcileHookConfig` com `hooksDir`) e
`apps/desktop/src/main/hooks-config/**`; você faz o resto do app: ingestão, chave do controle, runtime, IPC e tela.

## Objetivo
O app usa `%USERPROFILE%\.abajur` para o spool e a chave (com ACL do SR-012 e recusa de reparse point), migra o que
está no caminho antigo, importa uma vez o spool do LocalCache dos pacotes MSIX, reconcilia a configuração dos hooks no
arranque e mostra na tela de Hooks quando eles não estão gravando, com o motivo.

## Entregáveis

### 1. Caminhos (novo `apps/desktop/src/main/hooks-data.ts`)
`resolveHooksDataPaths(env) → { hooksDir: string; packagesDir: string | undefined }`: `hooksDir` =
`resolveHooksDataDir({ env })` de `@escritorio/hooks`, normalizado (`path.win32.normalize`) e validado como caminho
absoluto local (sem UNC, sem `..`; use `isAbsoluteLocalPath` de `control/host/port-protocol.ts` ou `ingest/protocol.ts`);
`packagesDir` = `<LOCALAPPDATA>\Packages` quando `LOCALAPPDATA` é absoluto local, senão `undefined`. Lança um erro com
código (`hooks_dir_invalid`) quando não resolve. Pura (recebe o `env`). Testes.

### 2. Chave do controle (`control/key/ctl-key.ts`, `control/index.ts`)
- `loadOrCreateCtlKey({ dataDir, legacyDir?, … })`: `dataDir` passa a ser a pasta da chave (`hooksDirsOf(h).control`).
  Com `legacyDir` (= `%LOCALAPPDATA%\Escritorio`, onde ficavam `ctl.key` e `ctl.key.sealed`): se a pasta nova não tem
  chave utilizável (nem bruta de 32 bytes nem selada que abra), a chave vem da antiga (selada primeiro, depois bruta de
  32 bytes) e é gravada na nova pelo mesmo caminho seguro de hoje (`writeKeyFile`: DACL só do usuário + rótulo Medium
  NO_READ_UP lido de volta, e a cópia selada) → status novo **`migrated`** (acrescente ao union `CtlKeyStatus`; confira
  `control/api/control-api.ts`, que só trata `restored_from_sealed`). A pasta nova com chave = a antiga é ignorada. Os
  arquivos antigos **não são apagados** (rebaixar de versão continua funcionando). Nada de chave em log/erro.
- `prepareControl()` em `control/index.ts`: resolve `hooksDir` (item 1), `ensureHooksDirs({ hooksDir })` (de
  `@escritorio/hooks`) antes de tudo; `HOOKS_DIR_UNSAFE` → `ControlSetupError('hooks_dir_unsafe')`, outro erro →
  `ControlSetupError('hooks_dir_failed')`; chave em `dirs.control` com `legacyDir: dataDir`. O estado do servidor
  (`<dataDir>\control`, `<dataDir>\logs`) não muda de lugar.
- Testes em `ctl-key.test.ts` (com os fakes de `keySecurity`/`sealer` que o arquivo já usa): migração da selada, da
  bruta, nova já existente (antiga ignorada), nenhuma (cria), antigas intactas depois, status `migrated`, a chave
  migrada é igual à antiga, e nenhum texto com a chave em erro/inspect.

### 3. Ingestão (`ingest/**`; `ports.ts` já tem `hooksDir?` e `packagesDir?`, escritos pelo lead — leia os comentários)
- **Raízes do spool.** Sem `hooksDir`: uma raiz, `<dataDir>\spool`, chaves `AAAA-MM-DD/<nome>` (tudo como hoje: os
  testes existentes não mudam). Com `hooksDir`:
  1. principal `<hooksDir>\spool`, prefixo de chave `abajur/` (`abajur/AAAA-MM-DD/<nome>`), varrida a cada scan, com
     `fs.watch`, limpeza normal (SR-048);
  2. antiga `<dataDir>\spool`, **sem prefixo** (as chaves de sempre: os checkpoints que já existem continuam valendo e
     nada é lido duas vezes), varrida a cada scan, com `fs.watch` quando existe, limpeza normal;
  3. uma por pacote em `<packagesDir>\<pacote>\LocalCache\Local\Escritorio\spool` que exista como diretório real
     (nenhum componente de `LocalCache\Local\Escritorio\spool` é junction/link), descobertas no `start()`; prefixo
     `msix-<pacote>/` (só pacotes cujo nome casa `^[A-Za-z0-9._-]{1,100}$`), varridas no primeiro scan e depois a cada
     60 s, **sem** `fs.watch` e **sem limpeza** (nunca renomeia, apaga ou remove pasta ali: é armazenamento de outro app;
     os checkpoints impedem ler de novo: "importa uma vez").
  O tamanho máximo da chave é 256 (`QuarantineRangeSchema`); garanta. Cada arquivo continua passando por
  `verifyInside(<raiz>, arquivo)` e pelo mesmo pipeline/validação de linha de sempre (o conteúdo do LocalCache é tão
  pouco confiável quanto o spool).
- **Pasta dos hooks segura.** No `start` (engine inline) e no `doStart` do serviço em worker (no main, antes do spawn):
  `ensureHooksDirs({ hooksDir })`; `HOOKS_DIR_UNSAFE` (ou falha) → a raiz principal NÃO é usada (a antiga e as MSIX
  continuam), `warn('hooks_dir_unsafe' | 'hooks_dir_failed')`. No worker, isso quer dizer simplesmente não mandar
  `hooksDir` no `init` (sem ele, o engine lê só `<dataDir>\spool`, que é exatamente a raiz antiga).
- **ACL (SR-012).** `dataAclTargets(dataDir, hooksDir?)`: `[root: dataDir, hooks: hooksDir, spool: <hooksDir>\spool]`
  com `hooksDir`, `[root, spool: <dataDir>\spool]` sem. Papel novo `hooks` em `DataDirRole` (`secrets/data-acl.ts`).
- **Worker.** `MainToWorkerSchema.init` ganha `hooksDir?` e `packagesDir?` (`LocalPath`, opcionais, estritos); o
  `worker/entry.ts` repassa ao engine; teste do protocolo.
- **Testes** (pasta temporária, nunca o perfil real): sem `hooksDir` tudo como antes (rode a suíte inteira de
  `src/main/ingest`); com `hooksDir`: linhas da principal e da antiga entram, chaves com e sem prefixo no
  `checkpoints.json`, o mesmo nome de sessão nas duas raízes não colide; um checkpoint antigo (sem prefixo) apontando
  para metade do arquivo da raiz antiga faz ler só a outra metade; **LocalCache simulado**:
  `<tmp>\Packages\Claude_teste\LocalCache\Local\Escritorio\spool\<dia>\<sessão>.jsonl` com N linhas → N eventos, depois
  de reiniciar o serviço continua N (nada relido), e depois do prazo de limpeza (tuning curto) o arquivo continua lá,
  com o mesmo tamanho e nome; `…\Escritorio\spool` que é junction → ignorado; `hooksDir` que é junction → principal
  ignorada, `hooks_dir_unsafe`, a antiga continua lida; modo worker com `hooksDir`/`packagesDir` no `init`.

### 4. Runtime e IPC (`ipc/runtime.ts`, `ipc/runtime-electron.ts`, `ipc/handlers-settings.ts`)
- `RuntimeOptions.hooksDir: string` (**obrigatório**) e `packagesDir?: string`; repasse ao `createIngestService` e ao
  `createHooksConfig({ …, hooksDir })` (a opção `hooksDir` é acrescentada pela frente USO-01.1 em `HooksConfigOptions`;
  se ainda não existir quando você chegar aí, escreva a chamada assim mesmo e diga no relatório).
- No passo 7, **antes** de `registerIpc`: `await` (com teto de 5 s, `withTimeout`) de `hooks.reconcile?.()`; resultado
  vira `warn('hooks:reconcile:<outcome>')` (só código); falha/teto vira `warn('hooks:reconcile_failed')`. Nunca
  impede o arranque.
- `runtime-electron.ts` (**edição mínima e cirúrgica**: outro lead-backend pode estar mexendo no fechamento da janela
  e pode tocar neste arquivo; releia-o imediatamente antes de editar e não reformate nada além das suas linhas):
  `resolveHooksDataPaths(process.env)` junto do `resolveControlDataDir`; falha → `warn('hooks_dir_invalid')`,
  `gate?.fail()` e `return`, como já é feito para `localappdata_invalid`; passe `hooksDir` e `packagesDir`.
- `handlers-settings.ts` `getHooksStatus`: inclua `failures` (só quando não vazio) na saída do contrato.
- Atualize todo chamador de `startRuntime` nos testes (`ipc/e2e/harness.ts`: `hooksDir` dentro do `root` do teste, por
  exemplo `<root>\profile\.abajur`; `ipc/runtime.test.ts`; outros) e cubra: o `reconcile` é chamado uma vez e antes da
  primeira resposta de `getHooksStatus`; `getHooksStatus` devolve `failures` e passa no schema do contrato.
- **Teste do "arranque depois da atualização" (pedido do techlead, USO-12):** no harness do e2e (`ipc/e2e/`), com o
  `createHooksConfig` real: `binDir` temporário com os exes fixados (`pinnedHookExe()`/`pinnedHookBinDir()` de
  `ingest/test-support.ts`) e manifesto gerado (`createManifest` de `@escritorio/hooks`); instale os hooks
  (`installHooks` pelo IPC com o diálogo do harness respondendo "Instalar", ou `install()` do pacote); confira que o
  `escritorio-hook.json` aponta para `<hooksDir>`; pare o runtime; apague o `escritorio-hook.json`; **arranque de novo**
  (novo `startRuntime` sobre as mesmas pastas); rode o `escritorio-hook.exe observe --escritorio-hook=v1` com um payload
  real e `USERPROFILE`/`LOCALAPPDATA` temporários (`windowsHide`) → o evento chega pelo spool `<hooksDir>\spool` e
  aparece no IPC (`getSessionTimeline` ou o push); o log do runtime tem `hooks:reconcile:rewritten`; o sha256 do
  `settings.json` não muda entre antes de apagar o config e depois do arranque. A reconciliação é implementada em
  paralelo pela USO-01.1: se ao terminar ela ainda não existir, deixe o teste pronto, diga no relatório e o lead roda.

### 5. Contrato e tela (`packages/contracts`, `apps/web`)
- `packages/contracts/src/ipc.test.ts` (ou um `ipc-uso01.test.ts` novo): `HooksStatusSchema` aceita sem `failures`,
  com 0, 1 e 2 itens válidos; recusa 3 itens, `reason` desconhecido, `count` 0, campo extra, `since` sem `Z`; aceita a
  issue `hooks_dir_unsafe`. **Não altere** `ipc.ts` (é do lead e outro lead mexe nele agora).
- `apps/web/src/lib/i18n/texts.hooks.ts` (novo, dono: lead-backend USO-01; mesmo cabeçalho/voz dos outros
  `texts.*.ts`) registrado em `app-messages.ts` (`APP_MESSAGES` e `APP_MESSAGE_PARTS.hooks`). Textos em PT-BR, sem
  caminho absoluto, `{app}` para o nome:
  - `config.hooks.issue.hooks_dir_unsafe`: "A pasta .abajur da sua pasta de usuário, onde os hooks gravam, é um atalho
    para outro lugar. Por segurança o {app} não a usa. Apague esse atalho e repare os hooks."
  - `config.hooks.failure.title.observe`: "Os hooks não estão gravando os eventos das sessões."
  - `config.hooks.failure.title.ctl`: "O controle das sessões externas (pausar, parar, mensagens) não está funcionando."
  - `config.hooks.failure.when`: "Desde {desde} · {n, plural, one {# falha} other {# falhas}} · última {ultima}"
  - um texto por motivo, `config.hooks.failure.reason.<reason>` (os 9 de `HOOK_FAILURE_REASONS`), dizendo o que
    aconteceu e o que fazer, por exemplo: `config_missing` "A configuração dos hooks não está no lugar. Isso acontece
    depois de atualizar o {app}; ele a refaz sozinho ao abrir. Se o aviso continuar, clique em Atualizar hooks.";
    `spool_redirected` "O Windows desviou a gravação dos eventos para outra pasta (o Claude Desktop faz isso com a pasta
    AppData) e o hook recusou por segurança. Atualize os hooks para gravar na pasta .abajur."; `key_mismatch` "A chave
    do controle que o hook leu não é a do {app}. Atualize os hooks."; os demais no mesmo tom (curtos, sem jargão).
- `apps/web/src/components/settings/hooks-section.tsx`: `issueText` cobre `hooks_dir_unsafe`; quando
  `data.failures` tem itens, um `Banner tone="danger"` por item, logo abaixo do status (título por hook, motivo, linha
  `when` com `formatDayTime` de `@/lib/format` e o `count`). Sem mudar o resto da seção. Testes no estilo de
  `settings.test.tsx` (fixture com `failures`; sem `failures` a seção fica igual).
- Não toque em `docs/design/**` (microcopy do design), em `texts.control.ts`/`texts.shell.ts`/`texts.data.ts` (o
  lead-frontend está mexendo) nem em outros componentes.

### 6. Isolamento dos smokes (scripts da infra; mudança mínima)
`apps/desktop/scripts/lib/smoke-sandbox.ts` (`sandboxEnv` passa `USERPROFILE` = `<root>\home`, criado) e
`apps/desktop/scripts/smoke-installed.ts` (`isolatedEnv` passa `USERPROFILE` = `<tmp>\home`, criado), mais o teste
`src/main/smoke-sandbox.test.ts`: sem isso um smoke futuro criaria o `.abajur` e a chave no perfil real. Não rode os
smokes.

## Critérios de aceite (verificáveis)
- [ ] `pnpm --filter @escritorio/desktop exec vitest run src/main/ingest src/main/control src/main/ipc src/main/secrets src/main/smoke-sandbox.test.ts --maxWorkers=4` passa (diga quantos testes; os que usam o hook real precisam do exe em `packages/hooks/native/target/release`: se faltar, diga).
- [ ] `pnpm --filter @escritorio/desktop typecheck` e `lint` passam (erros vindos de `hooks-config/**` da outra frente, se houver, listados).
- [ ] `pnpm --filter @escritorio/contracts test` e `pnpm --filter @escritorio/web exec vitest run src/components/settings src/lib/i18n --maxWorkers=4` passam; `pnpm --filter @escritorio/web exec tsc --noEmit` sem erro nos seus arquivos (erros de arquivos do lead-frontend em andamento: liste e ignore).
- [ ] O LocalCache simulado é importado uma vez e nunca alterado.
- [ ] Nenhum teste criou `%USERPROFILE%\.abajur` real (confira antes e depois e diga no relatório).

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/ingest/**` (em `ports.ts` só comentário), `apps/desktop/src/main/control/key/**`,
  `apps/desktop/src/main/control/index.ts`, `apps/desktop/src/main/control/api/control-api.ts` (só o status novo),
  `apps/desktop/src/main/hooks-data.ts` (+ teste), `apps/desktop/src/main/secrets/data-acl.ts`,
  `apps/desktop/src/main/secrets/index.ts`, `apps/desktop/src/main/ipc/runtime.ts`, `apps/desktop/src/main/ipc/runtime-electron.ts`
  (mínimo), `apps/desktop/src/main/ipc/handlers-settings.ts`, `apps/desktop/src/main/ipc/e2e/**`,
  `apps/desktop/src/main/ipc/*.test.ts`, `apps/desktop/src/main/smoke-sandbox.test.ts`,
  `apps/desktop/scripts/lib/smoke-sandbox.ts`, `apps/desktop/scripts/smoke-installed.ts`,
  `packages/contracts/src/*.test.ts`, `apps/web/src/lib/i18n/texts.hooks.ts`, `apps/web/src/lib/i18n/app-messages.ts`,
  `apps/web/src/components/settings/hooks-section.tsx`, testes de `apps/web/src/components/settings/`.
- Não pode alterar: `packages/hooks/**` e `apps/desktop/src/main/hooks-config/**` (frente USO-01.1),
  `packages/contracts/src/ipc.ts`, `apps/desktop/src/main/ipc/test-support.ts` (o lead já ajustou; se precisar de mais,
  diga), a lista de proibidos do comum §6, `tests/e2e/**`, `docs/**` (exceto o seu relatório).

## Entradas
- `docs/techlead/tarefas/USO-01._comum.md` — leia primeiro.
- `apps/desktop/src/main/ingest/{engine,service,spool-files,checkpoint-store,protocol,ports,test-support}.ts` e testes.
- `apps/desktop/src/main/control/{index.ts,key/ctl-key.ts,key/ctl-key.test.ts}`, `secrets/data-acl.ts`.
- `apps/desktop/src/main/ipc/{runtime,runtime-electron,handlers-settings,register}.ts`, `ipc/e2e/harness.ts`.
- `packages/hooks/src/hooks-dirs.ts` (API do comum §3), `packages/contracts/src/ipc.ts` (`HooksStatusSchema`).
- `apps/web/src/components/settings/hooks-section.tsx`, `apps/web/src/lib/i18n/{app-messages,texts.control}.ts`.

## Restrições
- O engine é síncrono e cooperativo (passos curtos); a descoberta das raízes MSIX é uma vez no `start`; não faça
  varredura dos pacotes a cada scan.
- Entrega pelo menos uma vez + idempotente continua (o banco descarta repetidos); nenhuma raiz pode fazer um evento
  ser perdido ou o checkpoint andar antes do commit.
- Modelo: opus. Nada de commit. Nada de Electron, smoke, E2E, build de web ou de desktop.

## Fora de escopo
- Hooks nativos, `@escritorio/hooks`, `hooks-config/**`, documentação de contrato (frente USO-01.1 e lead).

## Entrega
Relatório completo em `docs/techlead/relatorios/USO-01.2-backend-dados-cache.md` e resumo no formato do protocolo
(seção 6, subagente → lead).
