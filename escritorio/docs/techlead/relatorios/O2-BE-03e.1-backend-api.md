# Relatório O2-BE-03e.1 (backend-api): P-6, erro específico quando os executáveis dos hooks faltam

Status: CONCLUÍDO. Sem commit, sem `pnpm install`, nada em `~/.claude`.

## O que mudou
1. **Binário em dev** (`hooks-config/paths.ts`): sem `ESCRITORIO_HOOKS_BIN_DIR` e sem empacotar, a ordem é (1) `<appPath>/release/resources/hooks` (saída do `stage:hooks`) se tiver `manifest.json`, (2) `packages/hooks/native/target/release`. `binSource` ganhou `'staged'`. `resolveHooksLocation` segue pura: a checagem entra por `exists?` (sem ele, a pasta staged é ignorada); `runtime-electron.ts` passa `existsSync`. Empacotado: igual. Exporta `STAGED_HOOKS_SEGMENTS`.
2. **Contrato**: `HOOKS_BINARIES_MISSING` (412, "Programas dos hooks não encontrados") em `PROBLEM_CATALOG`.
3. **Erro específico** (`hooks-config.ts`, `problems.ts`): `preview('install')` e `install()` rodam `verifyManifest({ binDir, ignore: [escritorio-hook.json] })` antes de tudo. `manifest_missing`/`manifest_invalid` viram `errors[0].code = MANIFEST_MISSING`; `file_missing`/`not_listed` viram `EXECUTABLE_MISSING`. `hash_mismatch`/`size_mismatch` seguem `CONFLICT` (texto atual). `hooksProblem(error, { packaged })` mapeia `MANIFEST_MISSING` lançado pelo pacote para o mesmo problema (corrida). `detail` via `binariesMissingDetail(packaged)`: empacotado "…Reinstale o Abajur."; dev com os comandos (`build:native`, `make-manifest.mjs … <versão>`, `stage:hooks` opcional, `ESCRITORIO_HOOKS_BIN_DIR`). Sem caminho absoluto, < 1.000 caracteres, valida em `ProblemSchema`. Nova opção `HooksConfigOptions.packaged` (`runtime.ts` repassa `options.hooks.packaged`; `runtime-electron.ts` passa `app.isPackaged`). `status()` e `HooksIssue` intactos (`executable_missing`). `uninstall` não exige os executáveis. Com `skipManifest` (seam de teste) a checagem é pulada.
4. **Handlers**: nenhuma mudança necessária. `installHooks` já devolvia `preview`/`install` como vieram e o `preview` roda antes de `ctx.confirm`; agora há teste provando.
5. **Docs**: `docs/contratos/ipc.md` (changelog 1.2, tabela de erros, linha de `installHooks`, seção Configurações com o comportamento e a ordem de busca) e uma frase da §12.8 do `docs/infra/runbook.md`.

## Decisão: versão do contrato
`IPC_CONTRACT_VERSION` fica em `'1.2'`; entrou como bullet na entrada 1.2 do changelog. Justificativa: só acréscimo de código, a 1.2 é de hoje (2026-10-28) e não foi consumida fora do monorepo, e subir a versão exigiria mudar testes que fixam `'1.2'` e os adaptadores de `apps/web` (fora do escopo). Se o lead preferir 1.2.1, é troca de uma constante, uma linha no changelog e `ipc-v1-2.test.ts:35`.

## Arquivos alterados
`apps/desktop/src/main/hooks-config/{paths,hooks-config,problems,index}.ts`, `hooks-config.test.ts`; `apps/desktop/src/main/ipc/{runtime,runtime-electron}.ts`, `handlers.test.ts`; `packages/contracts/src/{ipc,ipc-v1-2.test}.ts`; `docs/contratos/ipc.md`; `docs/infra/runbook.md` (1 frase).

## Testes novos
- `hooks-config.test.ts` (+11): sem manifesto → `preview` e `install` dão `HOOKS_BINARIES_MISSING`/412/`MANIFEST_MISSING`, `settings.json` intacto, sem backup; manifesto corrompido; exe removido e exe não listado → `EXECUTABLE_MISSING`; hash errado → `CONFLICT` com texto de integridade; `uninstall` sem exes funciona; detail dev × empacotado × padrão, sem caminho, `ProblemSchema` ok; `hooksProblem` com `MANIFEST_MISSING`; paths: variável > staged > monorepo, `exists` injetado (vê o caminho do manifesto), sem `exists` fica puro, pastas temporárias reais.
- `handlers.test.ts` (+2): erro do `preview` chega ao renderer sem nenhum diálogo e sem chamar `install`; problema de `install()` volta com código e detail inalterados.
- `ipc-v1-2.test.ts` (+1): código no catálogo, `problem()`, `ProblemSchema`, caminho absoluto rejeitado.
- Não é bug de regressão: antes da mudança o código nem existia no catálogo, e o caso "sem manifesto" dava `CONFLICT` (descrito no briefing); não rodei sem a correção (stash arriscaria o trabalho dos outros dois subs).

## Verificação
| Comando | Resultado |
|---|---|
| `pnpm --filter @escritorio/contracts typecheck` | ok |
| `pnpm --filter @escritorio/contracts lint` | ok (0 warnings) |
| `pnpm --filter @escritorio/contracts exec vitest run --maxWorkers=4` | 9 arquivos, 552 testes ok |
| `pnpm --filter @escritorio/desktop typecheck` (src + scripts) | ok |
| eslint nos arquivos do escopo (`hooks-config/`, `runtime*.ts`, `handlers.test.ts`) | ok (0 warnings; um erro de `prefer-optional-chain` em `paths.ts` foi corrigido) |
| vitest `hooks-config` / `ipc/handlers.test.ts` | 30 / 49 ok |
| vitest do desktop inteiro (`--maxWorkers=4`) | 1594 ok, 8 falhas, 2 skipped (ver riscos) |
| `pnpm --filter @escritorio/desktop lint` (pacote todo) | 1 erro, em `ipc/e2e/hosted-session-end.e2e.test.ts:47` (arquivo da O2-BE-03e.2, não meu) |

## Riscos e pendências
- **8 falhas no desktop, fora do meu escopo**: `ingest/data-acl.test.ts`, `ingest/worker.test.ts` (2), `ipc/e2e/runtime.e2e.test.ts` (4) e `ipc/e2e/hosted-session-end.e2e.test.ts` (O2-BE-03e.2, em andamento). As seis primeiras usam o `escritorio-hook.exe` real e ingerem 0 eventos; `data-acl.test.ts` nem importa código meu. Os exes de `packages/hooks/native/target/release` foram refeitos às 06:42 (antes do meu trabalho); suspeita: build sem `test-args` (runbook §12.8, "Cuidado com o `target/release`"). Rodei de novo `data-acl` + `runtime.e2e` isolados com 2 workers e falharam igual. Sugiro `build:native:test` antes de reexecutá-los.
- `target/release` hoje **não tem `manifest.json`**: é exatamente o cenário do P-6; o `installHooks` em dev responde o erro novo até alguém rodar o `make-manifest`.
- **Frontend**: `apps/web` precisa de uma entrada de texto/ação para `HOOKS_BINARIES_MISSING` (hoje cairia no genérico); o `detail` já vem pronto em PT-BR. `apps/web/src/components/new-project/model.ts` tem mapa de códigos semelhante para outros erros.
- Quando o app roda em dev com a pasta staged, o `install` grava `escritorio-hook.json` nela; o `stage:hooks` recusa essa pasta se o manifesto listar o arquivo (`PER_MACHINE_CONFIG_LISTED`, runbook §12.8): comportamento já existente em `target/release`, agora também possível em `release/resources/hooks`.
- Sem variáveis de ambiente novas.
