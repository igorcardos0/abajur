# USO-01.1 — hooks nativos e `@escritorio/hooks`: pasta `.abajur`, diagnóstico e reconciliação

**De:** backend-async-integracoes · **Para:** lead-backend · **Data:** 2026-10-28 · **Modelo:** opus (Claude Opus 5.5), sem
subagentes · **Tipo:** IMPLEMENTACAO · **Status:** pronto para revisão (nada commitado)

## Resumo

- Os hooks nunca mais descartam em silêncio: toda falha grava uma linha só com metadados em `<pai do spool_dir>\diag\<hook>.jsonl`
  (com o config do app, `%USERPROFILE%\.abajur\diag`). O sucesso seguinte arquiva o arquivo em `<hook>.resolved.jsonl`. O
  formato e a política seguem o §5 do comum.
- O `escritorio-hook.json` passa a apontar para `%USERPROFILE%\.abajur` (`spool\` e `control\ctl.key`). O esquema do arquivo
  não muda.
- `@escritorio/hooks` ganhou o leitor do diagnóstico (`readHookFailures`, `archiveHookFailures`), o `hooksDir` obrigatório em
  `install`/`status`/`buildHookConfig`/`writeHookConfig` e o `reconcileHookConfig` com os 6 outcomes. O `settings.json` nunca
  é tocado: o sha256 é conferido antes e depois em todos os testes.
- O desktop (`hooks-config/**`) ganhou `failures`, `hooks_dir_unsafe`, a regra do USO-12 (config ausente, inválido ou com as
  pastas antigas = `outdated`, nunca "executável"), `reconcile()` e o log `<dataDir>\logs\hooks.jsonl`, só com códigos.
- O teste da atualização simulada roda o **exe real** (pin) e prova as 3 variantes. O caminho virtualizado simulado prova:
  `spool-reparse`, uma linha no diagnóstico e nada no destino.
- **Medição real do MSIX** (teste opcional): no Bash desta sessão a virtualização vale **sem** identidade de pacote
  (`GetCurrentPackageFullName` = 15700). Com uma pasta **nova** no AppData o hook diz `observed` e a linha vai para o
  LocalCache. No `.abajur`, a linha fica no perfil real. Detalhes no §Evidências.

## Arquivos

### Rust (`packages/hooks/native/**`)
| Arquivo | O quê |
|---|---|
| `crates/hook-common/src/diag.rs` (novo) | `Hook`, `Outcome`, `outcome()`, `CTL_SUCCESS`/`CTL_FAILURE`, `primary_dir`, `profile_dir`, `dirs_for` (puro), `dirs(cfg)`, `line()`, `record_failure`, `clear`, `report`, mais 10 testes unitários |
| `crates/hook-common/src/run.rs` | `set_diag(hook, dirs, version)`; `silent()` e `terminate()` (watchdog) chamam o diagnóstico uma vez por processo (`DIAG_TAKEN`) |
| `crates/hook-common/src/win.rs` | `attributes(path)` (`GetFileAttributesW`, sem handle), usado no caminho feliz |
| `crates/hook-common/src/lib.rs` | `pub mod diag`; comentário do SR-001 (o `USERPROFILE` é lido só no binário de produção e só para o diagnóstico) |
| `crates/hook-common/src/config.rs` | só documentação: o esquema não mudou, o exemplo usa `.abajur` e os padrões de `LOCALAPPDATA` continuam de propósito |
| `crates/escritorio-hook/src/main.rs`, `crates/escritorio-hook-ctl/src/main.rs` | `run::set_diag(...)` logo depois do `config::load` e antes do `production_gate`; o resto do fluxo e a SEC-016 ficaram iguais |
| `crates/escritorio-hook/tests/observe.rs` | `USERPROFILE` temporário em todo processo; `diag_lines()` (parse estrito da linha); testes (a) a (f) e o teste opcional `msix_virtualisation_probe` |
| `crates/escritorio-hook-ctl/tests/ctl.rs` | `USERPROFILE` temporário (inclusive no filho do teste do pai morto, com `windowsHide`); 2 testes novos |

### TypeScript (`packages/hooks/src/**`)
| Arquivo | O quê |
|---|---|
| `hook-diag.ts` (novo) | `HOOK_DIAG_HOOKS`, nomes dos arquivos, `HOOK_DIAG_ROTATE_BYTES` (256 KiB), `HOOK_DIAG_READ_LIMIT`, `HOOK_FAILURE_REASONS` local, `hookFailureReason`, `readHookFailures`, `archiveHookFailures`, `realHookDiagFs` |
| `hook-config.ts` | `hooksDir` no lugar de `dataDir`; `expectedHookPaths`; `inspectHookConfigPaths` → `current`, `missing`, `invalid` ou `stale_paths` |
| `installer.ts` | `hooksDir` obrigatório em `InstallOptions` e `StatusOptions`; `install` chama `ensureHooksDirs`, `ensureDataDirs`, config, merge e depois `archiveHookFailures`; `status` usa `inspectHooksDirs` (`spool_ausente`, `hooks_dir_unsafe`, `hooksDirsOk`) e devolve `hookConfig`; `reconcileHookConfig` e os tipos `HooksReconcileOutcome`, `ReconcileOptions`, `ReconcileResult`, `HookConfigPreviousState` |
| `data-dirs.ts` | só o comentário do topo (a lição do MSIX estava errada) |
| `index.ts`, `index.test.ts` | exports novos |
| `test-utils/env.ts`, `test-utils/install-fixture.ts` | `hooksDir` = `<root>\home\.abajur` |
| `hook-diag.test.ts`, `hooks-dirs.test.ts`, `installer.uso01.test.ts` (novos) | ver "Testes" |
| `installer.test.ts`, `installer.verify.test.ts`, `control-config.test.ts`, `data-dirs-and-config.test.ts`, `scenarios.test.ts`, `backup.test.ts` | ajustados ao layout novo |

### Desktop (`apps/desktop/src/main/hooks-config/**`; `ports.ts` não foi tocado)
| Arquivo | O quê |
|---|---|
| `hooks-config.ts` | `HooksConfigOptions.hooksDir?` (sem ele vale `dataDir`); `status`: `failures`, `hooks_dir_unsafe`, regra do USO-12, `warnOnce('hook_failure:<hook>:<code>')`, `hook_config_<estado>`; `install` passa `hooksDir`; `reconcile()` |
| `hooks-log.ts` (novo) | `appendHooksLog`: `<dataDir>\logs\hooks.jsonl`, só códigos, teto de 1 MiB com uma rotação (`hooks.1.jsonl`), nunca lança |
| `hooks-config.test.ts` | fixture com `hooksDir`; o teste de install confere as pastas e o `spool_dir` novos |
| `hooks-config.uso01.test.ts` (novo) | itens 1 a 4 do briefing e o log |
| `hooks-config.update.test.ts` (novo) | atualização simulada com o exe real (USO-12), 3 variantes |

### Documentação
- `docs/contratos/eventos.md` → 1.3.2: pasta do spool, linha SEC-016, seção nova "Diagnóstico dos hooks (USO-01)" com o §5,
  a tabela do §4 e o limite conhecido medido.
- `docs/contratos/controle-pipe.md` → v0.4: §2 (o config aponta para `.abajur`; reconciliação), §4 (local da chave), §7 (os
  códigos vão para o diagnóstico conforme a política) e §8 item 2 (a lição do MSIX foi corrigida, com a medição).
- `packages/hooks/README.md` e `packages/hooks/native/README.md`: API, pastas, diagnóstico, reconciliação e testes.

## Comandos e resultados

`Test-Path $env:USERPROFILE\.abajur` foi rodado antes e depois de cada rodada: sempre `False`. Também não sobrou
`%LOCALAPPDATA%\escritorio-msix-probe-*`, `LocalCache\Local\escritorio-msix-probe-*` nem `%USERPROFILE%\.abajur-msix-probe-*`
(conferido por PowerShell e por Bash).

| Comando | Resultado |
|---|---|
| `pnpm --filter @escritorio/hooks test:native` | **142 passaram, 3 ignorados** (`#[ignore]`: o probe MSIX e os 2 de tempo do redact). Por suíte: observe 15 + 1 ignorado; ctl 21; hook-common 37; escritorio-hook unit 7; ctl unit 10; redact 38 + 2 ignorados, 10, 1, 1, 2 |
| `pnpm --filter @escritorio/hooks clippy:native` | sem avisos (`-D warnings`) |
| `cargo clippy --release -j 4 --workspace -- -D warnings` (sem `test-args`, o feature set de produção) | sem avisos |
| `rustfmt --edition 2024 --check` | o workspace **não** está formatado pelo rustfmt (há diferenças anteriores em `win.rs`, `spool.rs`, testes e redact), então não rodei o `cargo fmt`. Formatei só o `diag.rs`, que é novo, e o trecho novo do `run.rs` |
| `ESCRITORIO_MSIX_PROBE=1 cargo test … --test observe -- --ignored msix_virtualisation_probe --nocapture` | rodou no PowerShell e no Bash (ver Evidências) |
| `pnpm --filter @escritorio/hooks test -- --maxWorkers=4` | **354 testes em 23 arquivos, todos passaram** (antes eram 315 em 20) |
| `pnpm --filter @escritorio/hooks typecheck` / `lint` | ok / ok (`--max-warnings 0`) |
| `pnpm --filter @escritorio/desktop exec vitest run src/main/hooks-config --maxWorkers=4` | **53 testes em 3 arquivos, todos passaram** (36 em `hooks-config.test.ts`, 14 em `uso01`, 3 em `update`) |
| `pnpm --filter @escritorio/desktop typecheck` | `tsc --noEmit` (src) ok. **`tsc -p scripts` falha num ponto só**, fora do meu escopo: `scripts/smoke-installed.ts(785,22)` chama `install` sem `hooksDir` (ver Pendências) |
| `pnpm --filter @escritorio/desktop exec eslint src/main/hooks-config --max-warnings 0` | ok |
| `pnpm exec prettier --write <arquivos TS/MD que mudei>` | ok (`docs/**` está no `.prettierignore`) |

## Critérios de aceite

- [x] `test:native` passa: 142 testes, 3 ignorados de propósito.
- [x] `clippy:native` sem avisos.
- [x] `test` (354), `typecheck` e `lint` do `@escritorio/hooks`.
- [x] `vitest run src/main/hooks-config` (53). O `typecheck` do desktop passa em `src`; o único erro é em
      `scripts/smoke-installed.ts:785` e vem da assinatura nova, que é obrigatória pelo briefing. O arquivo não é meu.
- [x] Caminho virtualizado simulado (`virtualised_appdata_spool_is_refused_and_recorded_then_abajur_layout_works`):
      `spool-reparse`, nada em `<tmp>\Packages\…`, uma linha `spool-reparse` em `<tmp>\AppData\Local\Escritorio\diag\observe.jsonl`.
      Depois, `--spool-dir <tmp>\home\.abajur\spool` → `observed` e o diagnóstico ativo daquela pasta vai para `resolved`.
- [x] Atualização simulada com o exe real, 3 variantes: só o config apagado; config apagado com o manifesto de build de volta;
      config antigo com as pastas em `<dataDir>`. Em todas: o hook para de gravar em `<hooksDir>\spool`, `reconcile()` devolve
      `rewritten`, o sha256 do `settings.json` fica igual, sai uma linha no `hooks.jsonl` e um `warn` `reconcile:rewritten`, e o
      hook volta a gravar.
- [x] Nenhuma execução criou o `%USERPROFILE%\.abajur` real.
- [x] Canário: `environment_canary_never_reaches_spool_or_stderr` confere que a linha arquivada não tem o canário, `sk-ant`,
      `\`, a sessão, o evento nem os argumentos. `diag_lines()` (observe) e `diag_codes()` (ctl) exigem as 5 chaves exatas em
      todos os testes, e o unitário `line_format_order_and_size` troca qualquer código fora de `[a-z0-9_-]` por `unknown`.
- [x] stdout vazio e saída 0 em todos os testes de integração. O stderr continua com uma linha por execução: o teste de
      contagem de linhas passa.

## Evidências

Teste opcional `msix_virtualisation_probe` (rodado uma vez em cada shell desta sessão):

- **PowerShell** (`cargo` → teste → hook): `full=Err(15700)`, sem virtualização. Os dois caminhos deram `observed`, nenhuma
  cópia no LocalCache, e o caminho final do arquivo ficou no `%USERPROFILE%\AppData\Local\escritorio-msix-probe-<pid>\…` real.
- **Bash** (o mesmo comando):
  ```
  evidence msix: full=Err(15700) family=Err(15700)
  evidence msix: appdata -> escritorio-hook: observed t=4ms … | profile -> escritorio-hook: observed t=4ms … | package copies: 1 with 1 file(s)
  evidence msix: final path of the appdata spool file: Some("\\?\%USERPROFILE%\AppData\Local\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\escritorio-msix-probe-1644\spool\2026-10-29\2420a440-….jsonl")
  evidence msix: final path of the profile spool file: Some("\\?\%USERPROFILE%\.abajur-msix-probe-1644\spool\2026-10-29\2420a440-….jsonl")
  evidence msix: appdata write virtualised (package identity: false), hook said: escritorio-hook: observed …
  ```

O que isso mostra:
1. A virtualização é herdada **sem** identidade de pacote, então `GetCurrentPackageFullName` não serve para detectá-la. O teste
   detecta pela cópia que aparece no LocalCache.
2. Com uma pasta **nova** no AppData, o `spool_dir` canônico também cai na cópia privada. A SEC-016 não vê diferença e o hook
   grava (`observed`) onde o app não lê, sem deixar diagnóstico. O `spool-reparse` do USO-01 só aparece quando a pasta real já
   existe. Este limite está documentado em `eventos.md` e no §8 do `controle-pipe.md`.
3. No `.abajur` o arquivo fica no perfil real: a decisão do techlead se confirma.
4. Shells diferentes da mesma sessão têm contextos diferentes (PowerShell sem virtualização, Bash com). Vale para qualquer
   conclusão futura sobre o MSIX.

## Desvios (decisões minhas)

1. **`.1` sem arquivo ativo:** no sucesso (Rust e TS), quando só existe `<hook>.1.jsonl`, ele vira o `resolved`. O briefing
   não cobria esse caso, e assim o histórico não se perde.
2. **Config `invalid` = `outdated`** no desktop, como `missing` e `stale_paths`: os hooks o ignoram e o "Atualizar" (ou o
   reconcile) o regrava. O `broken` fica só para config válido com as pastas certas e hash diferente. Nesse caso `issues` vem
   vazio, como o briefing pede (a divergência do config nunca vira `executable_*`). A tela fica sem um motivo específico.
3. **`StatusResult.hookConfig`** (campo novo do pacote, além do `hooksDirsOk` pedido): é o que o desktop usa para o
   `outdated`. Assim o config não é lido de novo lá.
4. **`reconcileHookConfig` não chama `ensureDataDirs`:** o config só depende de `<hooksDir>`. O `dataDir` continua nas opções
   (as mesmas do `install`) e é validado.
5. **Reasons por hook:** um código do outro hook (por exemplo `spool-reparse` no `ctl.jsonl`) vira `internal`, e uma linha cujo
   `hook` não bate com o arquivo é ignorada.
6. **Igualdade de `HOOK_FAILURE_REASONS`:** fica no próprio `@escritorio/hooks`, em `hook-diag.test.ts`, que lê
   `packages/contracts/src/ipc.ts` como texto e compara as duas listas na mesma ordem. Nenhuma dependência nova.
7. **Testes do desktop em arquivos novos** (`hooks-config.uso01.test.ts`, `hooks-config.update.test.ts`) em vez de tudo dentro
   de `hooks-config.test.ts`. Os existentes foram ajustados no lugar.
8. **Arquivo de diagnóstico que é link:** o leitor TS o ignora (lstat), além de recusar a pasta reparse point; o Rust recusa
   gravar num `<hook>.jsonl` que é link.
9. **Versões dos contratos:** subi `eventos.md` para 1.3.2 e `controle-pipe.md` para v0.4 (só documentação). O lead decide os
   rótulos.
10. **Linha do `warn` do config:** `hook_config_missing`, `hook_config_invalid` ou `hook_config_stale_paths` (uma vez cada),
    além dos códigos pedidos.

## Riscos

- **Binário de produção:** não foi compilado nem rodado ponta a ponta. O `build:native` é do lead. Os caminhos só dele
  (`[primária, perfil]`, `config-absent` gravado no perfil, `USERPROFILE` lido) estão cobertos pelos unitários do `dirs_for` e
  pelo clippy sem `test-args`. Depois do `build:native`, sugiro rodar o `hooks-config.update.test.ts` com o pin de produção:
  ele foi escrito para passar com os dois sabores.
- **Linha parcial:** se o Claude Code matar o hook no meio do `write_all` do diagnóstico, fica uma linha parcial. O leitor a
  ignora, mas a próxima linha, colada a ela, também se perde (uma falha a menos na contagem). Não há `sync_data`, como o
  briefing pede.
- **Watchdog:** o `terminate` agora grava o diagnóstico antes do `TerminateProcess`, com alocações na thread do watchdog. O
  teste de prazo (2.000 a 2.100 ms, menos de 2.600 ms no relógio) passou. Num disco travado o encerramento pode atrasar pelo
  tempo de uma escrita pequena.
- **Caminho feliz:** com o config novo (primária = perfil) são 2 `GetFileAttributesW` por sucesso. Com um config antigo
  (primária ≠ perfil) são 4, até o reconcile reescrever o config. Não medi bench (máquina ocupada).
- **Limite conhecido (Evidências, item 2):** um config que aponte para uma pasta nova do AppData grava sem diagnóstico. O
  reconcile no arranque remove esse caso.
- **`deadline` do observe** vira `internal`: com a máquina muito carregada, a tela pode mostrar "interno".

## Pendências e pedidos

1. **`apps/desktop/scripts/smoke-installed.ts:785`** (fora do meu escopo; outro lead está editando o arquivo agora): o
   `installHooks({...})` precisa de `hooksDir`, por exemplo `hooksDir: path.join(tmp, 'home', '.abajur')` (o script já põe
   `USERPROFILE = <tmp>\home`). Sem isso, o `tsc -p scripts` do desktop falha e o smoke quebra em runtime (`INVALID_ARGUMENT`).
2. **Runtime (frente USO-01.2 / lead):** passar `hooksDir: resolveHooksDataDir({ env })` ao `createHooksConfig` e chamar
   `hooks.reconcile?.()` uma vez no arranque, antes do IPC responder. Os dois já estão prontos deste lado.
3. **Lead:** `build:native`, `make-manifest` e `stage:hooks` no fim. O `target/release` hoje tem o build `test-args` deixado pelo
   `test:native`.
4. Nenhum pedido de schema ao lead-dados. Nenhuma credencial nova e nenhuma variável de ambiente nova no app (os hooks de
   produção passam a ler `USERPROFILE`, só para a pasta de reserva do diagnóstico).
