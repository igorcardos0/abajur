# Tarefa O2-BE-03e.1: P-6, erro específico quando os executáveis dos hooks faltam
Para: backend-api | De: lead-backend | Onda: 2 | Tipo: IMPLEMENTACAO
Leia antes: `docs/techlead/tarefas/O2-BE-03e._comum.md`.

## Contexto
No app sem empacotar (`pnpm dev`/`start`), `installHooks` confirmado no diálogo responde `CONFLICT` e a UI mostra o texto genérico "Algo mudou enquanto você agia…". Causa real, já investigada: `resolveHooksLocation` (`apps/desktop/src/main/hooks-config/paths.ts`) já aponta o binDir para `packages/hooks/native/target/release`, onde os dois `.exe` existem, **mas o `manifest.json` não** (ele só é criado por `node packages/hooks/scripts/make-manifest.mjs`). Resultado: `status().issues = ['executable_missing']` (vem de `manifest_missing`/`file_missing`) e o `install` do `@escritorio/hooks` lança `MANIFEST_MISSING`, que `problems.ts` mapeia para `CONFLICT` (grupo `INTEGRITY`). O `preview` (dryRun) não confere o manifesto, por isso o diálogo C5 aparece e só depois dá erro. Referência de como a infra gera os executáveis: `docs/infra/runbook.md` §12.8 (`build:native` → `make-manifest` → `stage:hooks`, que copia para `apps/desktop/release/resources/hooks/`).

## Objetivo
(a) Em dev, achar a pasta certa dos hooks (inclusive a do `stage:hooks`); (b) quando os executáveis/manifesto não estão no lugar, a UI recebe um erro **específico** `HOOKS_BINARIES_MISSING` com `detail` útil, **antes** do diálogo de confirmação e também se o `install` falhar por isso.

## Entregáveis
1. **Binário em dev** (`hooks-config/paths.ts` e quem o chama, `ipc/runtime-electron.ts`): sem `ESCRITORIO_HOOKS_BIN_DIR` e sem empacotar, a ordem passa a ser: (1) `<appPath>/release/resources/hooks` (saída do `stage:hooks`) **se existir e tiver `manifest.json`**; (2) `packages/hooks/native/target/release`. `binSource` ganha `'staged'`. `resolveHooksLocation` deve continuar pura: a checagem de existência entra por um parâmetro injetado (`exists?`), com o padrão `fs.existsSync` colocado em `runtime-electron.ts`. Empacotado: sem mudança.
2. **Código novo no contrato** (`packages/contracts/src/ipc.ts`): `HOOKS_BINARIES_MISSING` no `PROBLEM_CATALOG`, status **412**, título PT-BR curto (ex.: "Programas dos hooks não encontrados"). Compatível: só acréscimo; siga a convenção do changelog de `docs/contratos/ipc.md` (decida se vira 1.2.1/1.3 ou entrada na 1.2 e **justifique no relatório**; se mudar `IPC_CONTRACT_VERSION`, atualize os testes que fixam `'1.2'`). Atualize `docs/contratos/ipc.md` (changelog, tabela de erros, seção Configurações: onde o erro aparece e qual `errors[].code` vem) e o `ipc-v1-2.test.ts` ou teste novo cobrindo o código no catálogo/`problem()`.
3. **Erro específico** (`hooks-config/hooks-config.ts`, `problems.ts`):
   - `preview('install')` e `install()` fazem uma checagem prévia (`verifyManifest({ binDir })` do `@escritorio/hooks`): se o manifesto não existe, não é válido, ou algum arquivo listado/necessário (`escritorio-hook.exe`, `escritorio-hook-ctl.exe`) não existe (`manifest_missing`, `manifest_invalid`, `file_missing`, `not_listed` dos exes), devolve `problem('HOOKS_BINARIES_MISSING', ...)` com `errors: [{ path: 'hooks', code: 'MANIFEST_MISSING' | 'EXECUTABLE_MISSING', message }]`. `hash_mismatch`/`size_mismatch` continuam `CONFLICT` (integridade), com o texto atual.
   - `problems.ts`: `MANIFEST_MISSING` (e o que for equivalente a "arquivo ausente") passa a mapear para `HOOKS_BINARIES_MISSING`, para o caso de o `install` do pacote lançar mesmo assim.
   - `detail` em PT-BR, sem caminho absoluto (o schema rejeita), ≤ 1.000 caracteres, e diferente conforme o app esteja empacotado ou não (opção nova em `HooksConfigOptions`, ex.: `packaged?: boolean`, ligada em `runtime.ts`/`runtime-electron.ts` com `app.isPackaged`; o runtime recebe `options.hooks`, veja `ipc/runtime.ts`). Empacotado: "Os programas dos hooks não foram encontrados nesta instalação. Reinstale o Abajur." (use `APP_DISPLAY_NAME`). Em dev: diga os comandos exatos: `pnpm --filter @escritorio/hooks build:native`, depois `node packages/hooks/scripts/make-manifest.mjs packages/hooks/native/target/release <versão>` (ou `pnpm --filter @escritorio/desktop stage:hooks`), ou aponte `ESCRITORIO_HOOKS_BIN_DIR`.
   - `status()` continua devolvendo `issues: ['executable_missing']` (não mude `HooksIssue`).
4. **Handlers** (`ipc/handlers-settings.ts`): garanta que o erro do `preview` chega ao renderer **sem abrir o diálogo C5** e que `installHooks` devolve o problema de `hooks.install()` como veio (confira se algum mapeamento troca o código).
5. **Testes**: `hooks-config.test.ts` (binDir só com os exes, sem manifesto → `preview` e `install` dão `HOOKS_BINARIES_MISSING`, `errors[0].code = 'MANIFEST_MISSING'`; binDir sem um exe → `EXECUTABLE_MISSING`; hash errado continua `CONFLICT`; detail de dev × empacotado, sem caminho absoluto, e valida contra `ProblemSchema`), `paths` (ordem staged → monorepo → variável; `exists` injetado), `handlers.test.ts` (preview com erro não abre o diálogo). Tudo com pastas e `settings.json` temporários.

## Critérios de aceite
- [ ] Em dev com `target/release` sem `manifest.json`: `installHooks` → `{ ok:false, error:{ code:'HOOKS_BINARIES_MISSING', status:412, detail com comandos } }`, e nenhum diálogo é aberto.
- [ ] Com `apps/desktop/release/resources/hooks/` presente (com `manifest.json`), o binDir de dev é essa pasta; sem ela, volta ao `target/release`.
- [ ] `@escritorio/contracts` e `@escritorio/desktop`: `lint`, `typecheck`, `test` passam (`--maxWorkers=4`) nos arquivos do escopo.
- [ ] `docs/contratos/ipc.md` atualizado.

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/hooks-config/**`, `apps/desktop/src/main/ipc/{handlers-settings.ts,handlers.test.ts,runtime.ts,runtime-electron.ts,runtime.test.ts,errors.ts,types.ts}` (só o que os itens 3 e 4 exigirem), `packages/contracts/src/ipc.ts`, `packages/contracts/src/ipc-v1-2.test.ts` (ou teste novo em `packages/contracts/src/`), `docs/contratos/ipc.md` (changelog, tabela de erros e seção Configurações), `docs/infra/runbook.md` só uma frase da §12.8 que descreve a ordem de busca em dev.
- Não pode alterar: `packages/hooks/**`, `apps/web/**`, `apps/desktop/scripts/**`, `apps/desktop/src/session-host/**`, `apps/desktop/src/main/ingest/**`, `packages/contracts/src/{metrics-v1*,normalize*,events*}`, `apps/desktop/src/main/ipc/mappers*`, `docs/contratos/eventos.md`, `docs/dados/**`.

## Restrições
- Nunca coloque caminho absoluto em `detail`/`message` (SR-021/SR-102). Nada de `~/.claude`. O código novo é estável, SCREAMING_SNAKE_CASE.
- O texto genérico de `CONFLICT` deve continuar existindo para os outros casos.
- Outro sub edita uma frase na seção "Métricas v1" do mesmo `ipc.md`: faça edições pontuais, nunca reescreva o arquivo inteiro.

## Fora de escopo
- Gerar o manifesto automaticamente em dev; copiar binários no build do desktop; textos do renderer (o frontend mapeia o código novo depois: avise no relatório que `apps/web` precisa de uma entrada para `HOOKS_BINARIES_MISSING`).
