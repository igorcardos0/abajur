# Tarefa USO-01.1 — hooks nativos e pacote @escritorio/hooks: pasta .abajur, diagnóstico e reconciliação
Para: backend-async-integracoes | De: lead-backend | Onda: correção de uso (madrugada 2026-10-28) | Tipo: IMPLEMENTACAO

## Contexto
Produto: Abajur (código "Escritório"), app desktop que mostra as sessões do Claude Code. Bug USO-01 (BLOQUEIA): as
sessões do Claude Code abertas no Claude Desktop (MSIX) nunca chegam ao app, e o controle delas falha. **Leia antes
`docs/techlead/tarefas/USO-01._comum.md`** (causa, decisão, layout, formato do diagnóstico, regras). Plano:
`docs/techlead/PLANO.md`. A frente USO-01.2 (backend-dados-cache) faz em paralelo o lado do app (ingestão, chave,
runtime, IPC e tela); você faz o lado dos hooks e da configuração deles.

## Objetivo
Os hooks gravam em `%USERPROFILE%\.abajur` (pelo `escritorio-hook.json` que o app escreve), nunca mais falham em
silêncio (arquivo de diagnóstico, só metadados), e o app consegue ler essas falhas e recolocar a configuração no lugar
sozinho quando os hooks já estão instalados.

## Entregáveis

### A. Rust (`packages/hooks/native/**`)
1. `crates/hook-common/src/diag.rs` (novo, `pub mod diag` em `lib.rs`), conforme o §5 do comum:
   - `enum Hook { Observe, Ctl }` (nomes `observe`/`ctl`), `enum Outcome { Failure, Success, Neutral }`;
   - política pura `outcome(hook, code)`: **observe** — `Success` para todo código que começa com `observed`; `Neutral`
     para `usage`; `Failure` para todo o resto (inclui `config-absent`, `config-ignored`, `spool-*`, `rng`, `panic`,
     `deadline`). **ctl** — `Success` = `action-none`, `emitted-deny`, `emitted-message`; `Failure` = `config-absent`,
     `config-ignored`, `pipe-name-invalid`, `self-sid`, `key-unreadable`, `key-owner-mismatch`, `key-acl-weak`,
     `key-security-query`, `owner-mismatch`, `server-image-not-allowed`, `server-token-sid-mismatch`,
     `server-appcontainer`, `server-integrity-low`, `server-hmac-mismatch`, `response-hmac-mismatch`, `rng`, `hmac`,
     `panic`; `Neutral` = todo o resto (`pipe-absent`, `pipe-busy`, `deadline`, `parent-exited`, leituras do pipe…).
   - pastas: `primary = <pai de spool_dir>\diag`. Build **com** `test-args`: só `primary` (nunca lê `USERPROFILE`).
     Build de produção: com config válido (`Source::File`) → `[primary, perfil]`; sem config ou config ignorado →
     `[perfil]`, onde `perfil = %USERPROFILE%\.abajur\diag` (variável absoluta, sem NUL, ≤ 32 767). Sem duplicar quando
     são a mesma pasta.
   - gravar falha: tenta cada pasta em ordem até uma dar certo: `create_dir_all`; a pasta tem de ser diretório e não
     reparse point (`symlink_metadata`); se `<hook>.jsonl` tem ≥ 256 KiB, renomeia para `<hook>.1.jsonl` (substitui);
     abre em append+create; o caminho final do handle (`win::final_path`) tem de ser `canonicalize(pasta)\<hook>.jsonl`
     (minúsculas, como no spool); um único `write_all` da linha; sem `sync_data`. Qualquer falha = tenta a próxima.
   - limpar no sucesso: para cada pasta, se `<hook>.jsonl` ou `<hook>.1.jsonl` existe (só aí confere que a pasta não é
     reparse point): renomeia `<hook>.jsonl` → `<hook>.resolved.jsonl` (substitui) e apaga `<hook>.1.jsonl`. Ignora erro.
   - linha exatamente no formato do §5 (`fields::json_string`; `ts` de `time::utc_now().iso`; `version` =
     `CARGO_PKG_VERSION` do binário).
2. `crates/hook-common/src/run.rs`: o diagnóstico é configurado depois do `config::load` (ex.: `run::set_diag(hook,
   dirs)`) e acionado por **`silent(code)`** e pelo **`terminate(code)`** do watchdog (prazo/pai morto), com a política
   acima. Antes de configurado, nada (o `usage`/`version` não tocam disco). **Invariantes que não mudam:** stdout vazio
   (exceto `version`), código de saída 0 em todos os caminhos, stderr só com `--trace` e com **uma** linha por execução
   (o teste `environment_canary_never_reaches_spool_or_stderr` conta as linhas). Nada de dado do payload/ambiente/args na
   linha do diagnóstico.
3. `crates/escritorio-hook/src/main.rs` e `crates/escritorio-hook-ctl/src/main.rs`: configurar o diagnóstico logo após
   `config::load` e **antes** do `production_gate` (para o `config-absent` ser gravado). O resto do fluxo fica igual;
   a checagem SEC-016 do spool continua exatamente como está (o `spool_dir` pode ser link; abaixo dele, não).
4. `crates/hook-common/src/config.rs` e `lib.rs`: **o esquema do `escritorio-hook.json` não muda** (nenhuma chave nova:
   um binário antigo recusaria o arquivo inteiro). Os padrões de `spool_dir`/`key_file` continuam derivados de
   `LOCALAPPDATA` (só valem para o build de teste e para config parcial; o instalador sempre grava caminhos
   explícitos): documente isso, documente que `USERPROFILE` passa a ser lido só no binário de produção e só para o
   diagnóstico sem config, e atualize o comentário de SR-001 em `lib.rs`.
5. Testes (todos com `USERPROFILE` e `LOCALAPPDATA` apontando para a pasta temporária do teste, além de `--spool-dir`):
   - unitários em `diag.rs`: política (cada código das duas listas), pastas por build/fonte, formato e ordem das chaves,
     tamanho ≤ 512, rotação em 256 KiB, limpeza (resolved + remoção do `.1`), pasta que é junction recusada;
   - `tests/observe.rs`: (a) **caminho virtualizado simulado**: `spool_dir = <tmp>\AppData\Local\Escritorio\spool` cuja
     pasta do dia é uma junction para `<tmp>\Packages\Claude_x\LocalCache\Local\Escritorio\spool\<dia>` → saída
     `spool-reparse`, nada gravado no destino da junction, **e** 1 linha `spool-reparse` em
     `<tmp>\AppData\Local\Escritorio\diag\observe.jsonl`; (b) o mesmo hook com o layout novo
     (`--spool-dir <tmp>\home\.abajur\spool`) → `observed`, e o diagnóstico ativo daquela pasta é arquivado em
     `observe.resolved.jsonl`; (c) falha → falha → sucesso: 2 linhas e depois arquivado; (d) pasta `diag` que é junction:
     nada gravado nela, saída continua silenciosa e 0; (e) o teste de junction existente passa a conferir o diagnóstico;
     (f) os testes de falha existentes (`spool_without_permission_is_silent`, `unwritable_targets_are_silent`) conferem a
     linha correspondente; o nome "silent" agora significa só "stdout vazio e código 0".
   - `tests/ctl.rs`: chave errada (`server-hmac-mismatch`) grava em `<diag>\ctl.jsonl`; um handshake completo depois
     (`action-none`) arquiva; `pipe-absent` não grava nada.
   - teste **opcional e real** de virtualização, `#[ignore]` e só com `ESCRITORIO_MSIX_PROBE=1`: descobre se o processo
     está empacotado (`GetCurrentPackageFullName`; `APPMODEL_ERROR_NO_PACKAGE` = 15700 = não empacotado); empacotado →
     `--spool-dir %LOCALAPPDATA%\escritorio-msix-probe-<pid>\spool` dá `spool-reparse` e o arquivo aparece em
     `%LOCALAPPDATA%\Packages\<família>\LocalCache\Local\escritorio-msix-probe-<pid>\…`; e
     `--spool-dir %USERPROFILE%\.abajur-msix-probe-<pid>\spool` dá `observed`. Remove as duas pastas no fim (use caminho
     literal montado no teste; nunca apague nada que o teste não criou). Não empacotado → as duas dão `observed`.
     Você pode rodá-lo uma vez (esta sessão é empacotada) e colar a saída no relatório.
6. `cargo clippy` limpo (`pnpm --filter @escritorio/hooks clippy:native`) e `cargo fmt --check` se o crate usa.
   Cuidado: literais Rust com `\uXXXX` não devem passar pela ferramenta Edit dentro de `r#"…"#`.

### B. TypeScript `@escritorio/hooks` (`packages/hooks/src/**`)
1. `hook-diag.ts` (novo) com o leitor do §5: `HOOK_DIAG_HOOKS`, nomes dos arquivos, `HOOK_DIAG_ROTATE_BYTES` (256 KiB,
   igual ao Rust), `hookFailureReason(hook, code): HookFailureReason` (tabela do §4; tipo `HookFailureReason` de
   `@escritorio/contracts`... **atenção:** `@escritorio/hooks` não depende de contracts hoje; não adicione dependência:
   declare o union localmente e escreva um teste que compara com a lista `HOOK_FAILURE_REASONS` lendo o arquivo de
   contratos como texto, ou deixe a checagem de igualdade para o teste do desktop — escolha e diga no relatório),
   `readHookFailures({ diagDir, fs?, lstat? }) → Promise<readonly HookFailureSummary[]>` (`{ hook, reason, code, since,
   lastAt, count }`, observe antes de ctl, só hooks com ≥ 1 linha válida; lê no máximo 256 KiB + 4 KiB de cada arquivo,
   pelo fim; parse estrito da linha; pasta ausente = `[]`; pasta reparse point = `[]`; nunca lança por conteúdo ruim) e
   `archiveHookFailures({ diagDir, fs? })` (mesma operação do "limpar no sucesso" do Rust).
2. `hook-config.ts`: `buildHookConfig`/`writeHookConfig` recebem **`hooksDir`** (obrigatório) no lugar de `dataDir`:
   `spool_dir = hooksDirsOf(hooksDir).spool`, `key_file = hooksDirsOf(hooksDir).keyFile`. Mesmo esquema de arquivo.
3. `installer.ts`:
   - `InstallOptions.hooksDir` e `StatusOptions.hooksDir` **obrigatórios**. `install`: depois do passo 1 (manifesto),
     `ensureHooksDirs({ hooksDir })` e `ensureDataDirs({ dataDir })`, depois a config, o manifesto e o merge, como hoje;
     depois do merge com sucesso, `archiveHookFailures` da pasta `diag` (a causa foi corrigida pelo usuário).
   - `status`: `spool_ausente` passa a olhar `inspectHooksDirs(hooksDir).spoolExists`; nova razão inativa
     `hooks_dir_unsafe` quando `inspectHooksDirs(...).unsafe`. `dataDirsOk` continua sendo o `dataDir`; acrescente
     `hooksDirsOk` ao `StatusResult`.
   - **`reconcileHookConfig(options)`** (novo; mesmas opções do `install` menos `backupDir`/`now`): devolve
     `{ outcome }` com o union `HooksReconcileOutcome` de `apps/desktop/src/main/hooks-config/ports.ts` (declare-o no
     pacote com os mesmos valores). Regras: lê o `settings.json` (ilegível → `settings_unreadable`); sem nenhuma entrada
     nossa → `not_installed`; config atual válido com `spool_dir` e `key_file` iguais aos esperados (comparação sem
     maiúsculas, `win32.normalize`) → `up_to_date` (lista de imagens diferente NÃO conta: isso continua sendo
     "desatualizado" na tela, ação do usuário); senão confere os binários contra o manifesto (ignorando o config) →
     falhou = `binaries_unverified`; `ensureHooksDirs` → `HOOKS_DIR_UNSAFE` = `hooks_dir_unsafe`; grava o config como o
     `install` grava (mesma rotina `writeControlConfig`: arquivo + entrada do manifesto + verificação; com
     `skipManifest` só o arquivo) → `rewritten`, e arquiva o diagnóstico. **Nunca** escreve no `settings.json`, nunca
     cria backup. Erro inesperado: propaga (o desktop converte).
4. `data-dirs.ts`: só o necessário (o `probeFolder` já foi exportado pelo lead); atualize o comentário do topo (a
   lição do MSIX estava errada; o spool novo é `hooks-dirs.ts`).
5. `index.ts`: exporte o que for novo.
6. Testes: `hooks-dirs.ts` (escrito pelo lead: escreva os testes dele, inclusive junction real na raiz e numa
   subpasta, `lstat` falso para os casos sem Windows), `hook-diag.ts` (linhas válidas/ inválidas, rotação, arquivamento,
   pasta junction), `hook-config` (caminhos novos), `installer` (install com `hooksDir`, status, `hooks_dir_unsafe`,
   arquivamento) e `reconcileHookConfig` (cada outcome; prova de que o `settings.json` não muda: sha256 antes/depois).
   Os testes existentes que esperam `<dataDir>\spool`/`ctl.key` em `<dataDir>` mudam para o layout novo.

### C. Desktop, configuração dos hooks (`apps/desktop/src/main/hooks-config/**`, exceto `ports.ts`)
1. `HooksConfigOptions.hooksDir?: string` (`%USERPROFILE%\.abajur`; o runtime sempre passa; ausente = `dataDir`, só
   para testes unitários antigos). Passe-o a `install`, `status`, `reconcileHookConfig`.
2. `status()`: além do que já faz, `failures` = `readHookFailures({ diagDir })` mapeado para `HookFailureView` (sem o
   `code` cru; o `code` vai só para o `warnOnce`, como `hook_failure:<hook>:<code>`); `issues` ganha `hooks_dir_unsafe`;
   com estado `installed` e o config apontando para pastas diferentes das esperadas (ou ausente), o estado vira
   `outdated` (como já é feito para a imagem), para a tela oferecer "Atualizar".
3. `reconcile()`: chama `reconcileHookConfig`, devolve `{ ok: true, data: { outcome } }`, `warn('reconcile:<outcome>')`
   uma vez; erro vira `{ ok: false, error: hooksProblem(...) }`; nunca rejeita. **Log sem conteúdo (pedido do
   techlead, USO-12):** além do `warn`, quando o outcome não é `not_installed`/`up_to_date`, acrescente uma linha em
   `<dataDir>\logs\hooks.jsonl` (append, teto 1 MiB com uma rotação `hooks.1.jsonl`, nunca lança) só com códigos:
   `{"ts":"…","event":"hooks_config_reconcile","outcome":"rewritten","previous":"missing|invalid|stale_paths"}` (o
   `previous` vem do resultado de `reconcileHookConfig`, que pode devolver `{ outcome, previous? }`; a porta continua
   devolvendo só `{ outcome }`). Nenhum caminho, conteúdo do config ou do settings.
4. **USO-12 (o NSIS apaga `resources\hooks\escritorio-hook.json` ao atualizar por cima):** o mapeamento de status não
   pode chamar de "executável" um problema do config. Uma divergência do manifesto cujo arquivo é
   `escritorio-hook.json` (ausente, hash ou tamanho diferentes) não vira `executable_missing`/`executable_hash_mismatch`;
   config ausente ou com pastas antigas = estado `outdated` (ação "Atualizar"), não `broken`. Config com hash diferente
   do manifesto mas pastas certas continua `broken` (integridade).
5. Testes em `hooks-config.test.ts` (ajuste os existentes ao layout novo e cubra os itens 1-4) e um teste novo que
   **simula a atualização com o hook real** (pedido do techlead): copie os exes fixados pelo pin (`pinnedHookExe()` /
   `pinnedHookBinDir()` de `src/main/ingest/test-support.ts`; o pin NÃO copia o `manifest.json`) para um `binDir`
   temporário e gere lá o manifesto com `createManifest` de `@escritorio/hooks`; `install()`
   num `settings.json` temporário (com `dataDir` e `hooksDir` temporários); rode `escritorio-hook.exe observe
   --escritorio-hook=v1` com um payload real (`tests/fixtures/spike/payloads/hooks/*.json`) e `USERPROFILE`/`LOCALAPPDATA`
   temporários, `windowsHide` → linha em `<hooksDir>\spool\<dia>`; apague o `escritorio-hook.json` (variante 1: só ele,
   como o QA fez; variante 2: também o manifesto volta ao original sem a entrada do config, como a atualização faz) →
   rode o hook → nenhuma linha nova em `<hooksDir>\spool`; `reconcile()` → `rewritten`, sha256 do `settings.json`
   igual antes/depois, linha no `hooks.jsonl`, `warn` com `reconcile:rewritten`; rode o hook → linha nova em
   `<hooksDir>\spool`. Variante 3 (migração do USO-01): config antigo com `spool_dir`/`key_file` em `<dataDir>` →
   `reconcile()` reescreve para `<hooksDir>` e o hook passa a gravar lá. O teste vale para os dois sabores do exe
   (produção: `config-absent`; teste: cai no padrão de `LOCALAPPDATA`), porque só olha `<hooksDir>\spool`.

### D. Documentação (contratos são do lead-backend; você escreve, o lead revisa)
- `docs/contratos/eventos.md`: tabela "Arquivos do spool" → pasta `%USERPROFILE%\.abajur\spool\<AAAA-MM-DD>\` (USO-01;
  o app ainda lê `%LOCALAPPDATA%\Escritorio\spool` e o LocalCache dos pacotes, frente USO-01.2) e uma seção nova
  "Diagnóstico dos hooks (USO-01)" com o §5 do comum e a tabela do §4.
- `docs/contratos/controle-pipe.md`: local da chave (`%USERPROFILE%\.abajur\control\ctl.key`), §7 (os códigos agora
  são gravados no diagnóstico conforme a política), §8 item 2 (corrigir a lição do MSIX: arquivos novos em pasta real
  do AppData TAMBÉM são virtualizados; por isso `.abajur`).
- `packages/hooks/README.md` e `packages/hooks/native/README.md`: o que mudou.

## Critérios de aceite (verificáveis)
- [ ] `pnpm --filter @escritorio/hooks test:native` passa (todas as suítes; diga quantos testes).
- [ ] `pnpm --filter @escritorio/hooks clippy:native` sem avisos.
- [ ] `pnpm --filter @escritorio/hooks test -- --maxWorkers=4`, `typecheck` e `lint` passam.
- [ ] `pnpm --filter @escritorio/desktop exec vitest run src/main/hooks-config --maxWorkers=4` e o `typecheck` do
      desktop passam (o desktop pode ter erro de tipo vindo da frente USO-01.2 em `ipc/runtime.ts`/`ingest/**`: não é
      seu; diga qual).
- [ ] O teste do caminho virtualizado simulado prova: `spool-reparse` + linha no diagnóstico + nada no destino.
- [ ] O teste de atualização simulada (USO-12) prova as 3 variantes com o exe real, sem tocar no `settings.json`.
- [ ] Nenhuma execução de teste criou `%USERPROFILE%\.abajur` real (confira antes/depois e diga no relatório).
- [ ] Nenhuma linha de diagnóstico contém payload, caminho, variável de ambiente ou argumento (teste com canário).
- [ ] stdout vazio e saída 0 continuam valendo em todos os testes de integração.

## Escopo de arquivos
- Pode criar/alterar: `packages/hooks/**` (inclusive `hooks-dirs.ts` do lead, sem mudar assinaturas),
  `apps/desktop/src/main/hooks-config/**` exceto `ports.ts`, `docs/contratos/eventos.md`, `docs/contratos/controle-pipe.md`.
- Não pode alterar: `apps/desktop/src/main/hooks-config/ports.ts`, `packages/contracts/**`, `apps/desktop/src/main/**`
  fora de `hooks-config/`, `apps/web/**`, `tests/**`, a lista de arquivos proibidos do comum §6.

## Entradas
- `docs/techlead/tarefas/USO-01._comum.md` — leia primeiro.
- `packages/hooks/native/crates/escritorio-hook/src/main.rs` (`append`, SEC-016), `hook-common/src/{run,config,win}.rs`,
  `escritorio-hook-ctl/src/main.rs`, `tests/observe.rs`, `tests/ctl.rs`, `test-server/ctl-test-server.mjs`.
- `packages/hooks/src/{installer,hook-config,data-dirs,hooks-dirs,paths,fs-ops,errors}.ts` e seus testes.
- `apps/desktop/src/main/hooks-config/{hooks-config,ports,problems}.ts` e `hooks-config.test.ts`.

## Restrições
- Rust 2024 do `rust-toolchain.toml`; `windows-sys` já presente (para `GetCurrentPackageFullName` veja se a feature
  `Win32_Storage_Packaging_Appx` existe na versão instalada; se exigir mudar `Cargo.toml`/`Cargo.lock`, só com
  `--locked` funcionando offline; se não der, use `#[link]` manual ou deixe o teste opcional detectar pelo caminho).
- Orçamento do caminho feliz: o observe continua ≤ 50 ms p95 e o ctl ≤ 10 ms p95 acima do piso; o que você acrescenta
  é no máximo 2 consultas de atributo no sucesso. Não meça bench agora (máquina ocupada); só diga o que mudou no caminho.
- Modelo: opus. Nada de commit.

## Fora de escopo
- Ingestão, chave do controle, runtime, IPC, contrato, web (frente USO-01.2).
- Instalador NSIS, scripts de smoke, `stage:hooks`, `build:native` de produção e `make-manifest` (o lead faz no fim).

## Entrega
Relatório completo em `docs/techlead/relatorios/USO-01.1-backend-async-integracoes.md` e resumo no formato do protocolo
(seção 6, subagente → lead), com: arquivos, comandos e resultados, contagem de testes, desvios e riscos.
