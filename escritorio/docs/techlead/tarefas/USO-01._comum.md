# USO-01: comum às duas frentes (lead-backend, 2026-10-28)

Leia isto inteiro antes do seu briefing (`USO-01.1-…` ou `USO-01.2-…`). As duas frentes rodam **em paralelo**.

## 1. O bug (BLOQUEIA o uso)

Fonte: `docs/qa/bugs-uso-2026-10-28.md` (USO-01) e `docs/qa/evidencias/uso-2026-10-28/BUG-01-spool-real-x-virtual.txt`.

- O Claude Desktop é um pacote **MSIX**. Os processos filhos dele (Claude Code e, portanto, os hooks) veem o `AppData`
  **virtualizado**: todo arquivo que eles criam abaixo de `%LOCALAPPDATA%` vai parar em
  `%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\…`, invisível ao app, **mesmo quando a pasta real já
  existe** (a regra do spike, "criar a pasta antes", valia só para pastas). Um arquivo que existe nessa cópia privada
  também **encobre** o real (por isso o hook de controle lê um `ctl.key` velho).
- O `escritorio-hook observe` cria o arquivo do dia (cai no LocalCache), a checagem SEC-016 (`GetFinalPathNameByHandleW`
  ≠ `canonicalize(spool_dir)\data\arquivo`) falha e a linha é descartada **em silêncio** (`spool-reparse`). Ficam
  arquivos de 0 byte no LocalCache.
- **Fato medido agora (lead):** esta sessão do time roda DENTRO do contexto do pacote. Um arquivo criado por um shell
  nosso em `%LOCALAPPDATA%\<pasta nova>\…` aparece em `Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\<pasta nova>\…`.
  `%TEMP%` (`…\AppData\Local\Temp`) **não** é virtualizado, nem `%USERPROFILE%\.<pasta>`. Consequências para vocês:
  - testes só em pastas de `os.tmpdir()` / `std::env::temp_dir()` (reais);
  - nada de criar pastas no `%LOCALAPPDATA%` real: elas seriam virtualizadas e confundiriam qualquer conclusão;
  - dá para **reproduzir a virtualização de verdade** a partir daqui (ver o teste opcional da frente 1).

## 2. A decisão do techlead (não rediscutir)

Spool, `ctl.key` e o que mais o hook precisar saem do AppData e vão para **`%USERPROFILE%\.abajur\`**, que o MSIX não
virtualiza, com a ACL do SR-012 (só o usuário) e checagem de reparse point. O banco e o resto dos dados do app ficam em
`%LOCALAPPDATA%\Escritorio` (só o app os lê). O hook nunca mais descarta em silêncio. O app mostra "hooks não estão
gravando", com o motivo, na tela de Hooks, e importa uma vez o spool que ficou no LocalCache dos pacotes.

## 3. Layout novo (já existe no código: `packages/hooks/src/hooks-dirs.ts`, escrito pelo lead)

```
%USERPROFILE%\.abajur\                 hooksDir   (resolveHooksDataDir({ env }) = <perfil>\.abajur)
  spool\<AAAA-MM-DD>\<sessão>.jsonl    spool_dir  (formato de sempre, docs/contratos/eventos.md)
  control\ctl.key  (+ ctl.key.sealed)  key_file   (o app cria e mantém; o hook de controle lê)
  diag\<hook>.jsonl                    diagnóstico dos hooks, só metadados (§5)
%LOCALAPPDATA%\Escritorio\             dataDir    (banco, ingest\, control\ do servidor, logs\, backups\, audit\…)
  spool\                               spool ANTIGO: continua lido (e limpo) até esvaziar
```

API pronta em `@escritorio/hooks` (não mude as assinaturas; pode corrigir bug interno avisando no relatório):
`HOOKS_DIR_NAME`, `HOOKS_SPOOL_DIR_NAME`, `HOOKS_CONTROL_DIR_NAME`, `HOOKS_DIAG_DIR_NAME`, `HOOKS_KEY_FILE_NAME`,
`hooksDirsOf(hooksDir) → { root, spool, control, diag, keyFile }`, `resolveHooksDataDir({ env })`,
`ensureHooksDirs({ hooksDir, fs?, lstat? })` (cria raiz + 3 pastas, recusa junction/symlink com `HOOKS_DIR_UNSAFE`,
outros erros `DATA_DIRS_FAILED`, sonda de escrita no spool), `inspectHooksDirs(hooksDir, { lstat? })` (só leitura:
`{ ok, unsafe, rootExists, spoolExists, controlExists, diagExists }`), `resolveProfileHome({ env })`.
Novo código de erro: `HOOKS_DIR_UNSAFE` (já mapeado em `apps/desktop/src/main/hooks-config/problems.ts`).

Portas já escritas pelo lead (não mude assinaturas; pode melhorar comentário):
- `packages/contracts/src/ipc.ts`: `HOOK_FAILURE_REASONS`, `HookFailureSchema`, `HooksStatusSchema.failures` (opcional,
  ≤ 2 itens) e a issue `hooks_dir_unsafe`. A versão do contrato continua `1.4` (de propósito).
- `apps/desktop/src/main/hooks-config/ports.ts`: `HookFailureView`, `HooksStatusView.failures?`, issue
  `hooks_dir_unsafe`, `HooksReconcileOutcome`, `HooksConfig.reconcile?()`.
- `apps/desktop/src/main/ingest/ports.ts`: `IngestServiceOptions.hooksDir?` e `.packagesDir?` (leia os comentários).
- `apps/desktop/src/main/ipc/test-support.ts`: o `fakeHooks()` já tem `reconcile`.

## 4. Motivos (contrato) e códigos crus dos hooks

| `reason` (contrato) | hook | códigos crus (`run::silent(code)`) |
|---|---|---|
| `config_missing` | observe, ctl | `config-absent` |
| `config_invalid` | observe, ctl | `config-ignored`, `spool-dir-unset`, `pipe-name-invalid` |
| `spool_redirected` | observe | `spool-reparse`, `spool-path` |
| `spool_unwritable` | observe | `spool-dir`, `spool-dir-invalid`, `spool-open`, `spool-write`, `spool-sync` |
| `spool_full` | observe | `spool-rotate-exhausted` |
| `key_mismatch` | ctl | `server-hmac-mismatch`, `response-hmac-mismatch` |
| `key_unreadable` | ctl | `key-unreadable`, `key-owner-mismatch`, `key-acl-weak`, `key-security-query` |
| `server_refused` | ctl | `server-image-not-allowed`, `owner-mismatch`, `server-token-sid-mismatch`, `server-appcontainer`, `server-integrity-low` |
| `internal` | os dois | qualquer outro código gravado (`rng`, `hmac`, `self-sid`, `panic`, `deadline`, …) |

## 5. O arquivo de diagnóstico (contrato novo entre hook e app; a frente 1 implementa os dois lados)

- Pasta: `<pai de spool_dir>\diag` (com o config novo = `%USERPROFILE%\.abajur\diag`). Sem config válido, só no binário
  de produção: `%USERPROFILE%\.abajur\diag` (variável `USERPROFILE`). O binário `test-args` **nunca** lê `USERPROFILE`:
  usa só a pasta derivada do `spool_dir` efetivo (isolamento dos testes).
- Arquivos por hook (`observe`, `ctl`): `<hook>.jsonl` (falhas ativas), `<hook>.1.jsonl` (rodado ao passar de 256 KiB),
  `<hook>.resolved.jsonl` (arquivado quando o hook volta a funcionar ou quando o app reescreve a configuração).
- Linha (uma por execução que falhou; chaves nesta ordem; ≤ 512 bytes; nunca payload, caminho, ambiente ou argumento):
  `{"schema_version":1,"ts":"2026-10-28T21:00:01.123Z","hook":"observe","code":"spool-reparse","version":"0.1.0"}`
- Sucesso do hook (observe: linha gravada; ctl: handshake completo) → se `<hook>.jsonl` ou `<hook>.1.jsonl` existe,
  renomeia o primeiro para `<hook>.resolved.jsonl` (substitui) e apaga o `.1`. Custo no caminho feliz: 2 consultas de
  atributo (sem abrir nada).
- O app lê `<hook>.1.jsonl` + `<hook>.jsonl`: `count` = linhas válidas, `since` = menor `ts`, `lastAt` = maior `ts`,
  `reason` = mapa (§4) do `code` da última linha. Linha inválida é ignorada. Pasta que é reparse point = não lê.

## 6. Regras (valem para as duas frentes)

- **Proibido tocar:** o `~/.claude` real; os hooks reais e o app instalado (`%LOCALAPPDATA%\Programs\Abajur\**`, inclusive
  o `escritorio-hook.json` de lá); o `%USERPROFILE%\.abajur` REAL (hoje ele **não existe**: confira com
  `Test-Path $env:USERPROFILE\.abajur` antes e depois de cada rodada de testes; se aparecer, pare e descubra quem criou).
  Todo processo de teste que lance um hook ou o app recebe `USERPROFILE` e `LOCALAPPDATA` temporários.
- **Arquivos de outra frente em andamento (outro lead-backend):** `apps/desktop/src/session-host/worker/interactions.ts`,
  `apps/desktop/src/main/ipc/folders.ts`, `apps/desktop/src/main/ipc/handlers-hosted.ts`, `apps/desktop/src/main/index.ts`,
  `apps/desktop/src/main/window.ts`, `apps/desktop/src/main/control/api/electron-transport.ts`. Não toque. O lead-frontend
  também está mexendo em `apps/web/**` (por exemplo `texts.control.ts`): só os arquivos web listados no seu briefing.
- `docs/techlead/tarefas/_regras-paralelo.md` vale (trava do pnpm, `windowsHide`, `-j 4`, `--maxWorkers=4`, sem commit).
  Não rode `pnpm install`/`add` (nada novo é necessário). Não rode build de web nem de desktop, smoke, E2E nem Electron.
- Rode prettier nos arquivos que você mudou (`pnpm exec prettier --write <arquivos>` na raiz) e o eslint do pacote.
- Testes Rust de integração precisam de `--features escritorio-hook/test-args,escritorio-hook-ctl/test-args`
  (`pnpm --filter @escritorio/hooks test:native`); sem a feature eles são pulados em silêncio.
- Os testes do desktop que usam o hook real copiam `packages/hooks/native/target/release` (pin) e funcionam com o build
  `test-args` (o `test:native` deixa esse build lá). O build de produção (`build:native`), o `make-manifest` e o
  `stage:hooks` ficam para o lead, no fim.
- Código e comentários em inglês, como o resto do código; relatório em português.
- Relatório no formato do PROTOCOLO §6 (subagente → lead), com o modelo usado.
