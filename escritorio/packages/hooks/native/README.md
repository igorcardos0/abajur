# Hooks nativos do Escritório (`packages/hooks/native`)

Dois executáveis Windows, chamados pelo Claude Code como hooks `type: "command"` em exec form:

| Executável                | Subcomando | Hook                            | O que faz                                                                                                                     |
| ------------------------- | ---------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `escritorio-hook.exe`     | `observe`  | todos os eventos, `async: true` | lê o payload (≤ 8 MiB), extrai os campos estruturais (SR-064), aplica o `redact` (SR-005) e acrescenta **uma** linha ao spool |
| `escritorio-hook-ctl.exe` | `ctl`      | só `PreToolUse`, síncrono       | autentica o servidor de controle do app por named pipe e imprime só vazio, `additionalContext` ou `deny`                      |

Contratos: `docs/contratos/controle-pipe.md` v0.1 (pipe) e `docs/contratos/eventos.md` § "Envelope do spool"
(`AnySpoolLineSchema` de `packages/contracts/src/events.ts`). Origem: protótipo do spike O0-BE-01
(`tests/fixtures/spike/native-ctl`).

## Invariantes (os dois binários)

- Código de saída **sempre 0**, inclusive em pânico (gancho → saída silenciosa) e no watchdog.
- **stdout vazio** em todo caminho de falha. O `observe` nunca escreve em stdout; o `ctl` só escreve uma das três formas do
  contrato §1, montadas por ele (nunca eco do servidor). Único outro caminho com stdout: `escritorio-hook.exe version`, que não é
  hook.
- stderr só com `--trace` (nunca no `settings.json`): uma linha `<binário>: <código> t=<ms>ms peak_ws_kb=<kb>`, sem dados do
  payload, do ambiente ou dos argumentos.
- Variáveis de ambiente lidas: `LOCALAPPDATA` (padrões de caminho), `CLAUDE_PROJECT_DIR` (`project_dir` da linha) e, **só no
  binário de produção**, `USERPROFILE` (pasta de reserva do diagnóstico, `%USERPROFILE%\.abajur\diag`; USO-01). Nenhum valor
  delas vai para o diagnóstico (SR-001).
- **Nunca falha em silêncio para o app (USO-01):** toda falha deixa uma linha só com metadados no diagnóstico
  (`hook_common::diag`, seção "Diagnóstico" abaixo). "Silencioso" agora quer dizer só "stdout vazio e código 0".

## Crates

| Crate                        | Conteúdo                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crates/hook-common`         | `run` (init, `trace`, `silent`, watchdog com prazo e pai morto via `NtQueryInformationProcess`), `win` (`OwnedHandle`, SIDs, dono do objeto, imagem e token do processo, `canon`, `attributes`), `crypto` (CNG: RNG, SHA-256, HMAC-SHA256, `ct_eq`), `stdin` (cabeça + cauda), `fields` (formatos SR-064, `scan_str`, `sanitize_session`), `time` (UTC, UUIDv7), `config`, `diag` (USO-01: política, pastas, linha, rotação e arquivamento do diagnóstico) |
| `crates/escritorio-hook`     | `observe` (`src/main.rs`) e a montagem da linha/rotação (`src/spool.rs`)                                                                                                                                                                                                                                                                                                                                                                                   |
| `crates/escritorio-hook-ctl` | `ctl` (`src/main.rs`: pipe, autenticação, prazos) e as partes puras do protocolo (`src/protocol.rs`)                                                                                                                                                                                                                                                                                                                                                       |
| `crates/escritorio-redact`   | motor de mascaramento (backend-dados-cache; consumido pelo `observe` via `redact_event`, `REDACT_VERSION`, `MAX_INPUT_BYTES`)                                                                                                                                                                                                                                                                                                                              |

## Configuração

`escritorio-hook.json` **na mesma pasta do executável** (`current_exe()`), gravado pelo instalador:

```json
{
  "schema_version": 1,
  "spool_dir": "C:\\Users\\usuario\\.abajur\\spool",
  "key_file": "C:\\Users\\usuario\\.abajur\\control\\ctl.key",
  "pipe_name": "escritorio-ctl",
  "allowed_server_images": [
    "C:\\Users\\usuario\\AppData\\Local\\Programs\\Escritorio\\Escritorio.exe"
  ],
  "connect_ms": 20,
  "handshake_ms": 100,
  "max_wait_ms": 570000
}
```

- JSON **estrito**: chave desconhecida, tipo errado, `schema_version` ≠ 1 ou ausente, caminho relativo/vazio, `pipe_name` fora de
  `[A-Za-z0-9_.-]{1,128}` (ou `\\…` literal), mais de 16 imagens, prazo fora da faixa (`connect_ms` 0–5.000,
  `handshake_ms` 1–60.000, `max_wait_ms` 0–3.600.000), arquivo > 64 KiB ou JSON inválido → **o arquivo inteiro é ignorado** e
  valem os padrões (`--trace` mostra `config-ignored`). Nunca pânico. As chaves além de `schema_version` são opcionais.
- Padrões sem arquivo: `spool_dir` = `%LOCALAPPDATA%\Escritorio\spool`, `key_file` = `%LOCALAPPDATA%\Escritorio\ctl.key`,
  `pipe_name` = `escritorio-ctl`, `allowed_server_images` = `[]` (o `ctl` nunca autentica ninguém), 20 / 100 / 570.000 ms.
- Nome do pipe: `\\.\pipe\<pipe_name>-<SID do usuário>` (SID do token do próprio processo). `pipe_name` começando com `\\` é
  usado literalmente (testes). Em qualquer caso o nome final tem de ser `\\.\pipe\<um componente>`: nunca um pipe remoto
  (`\\servidor\pipe\…`, que faria autenticação SMB) nem um arquivo.
- **USO-01:** o app grava `spool_dir`/`key_file` explícitos em `%USERPROFILE%\.abajur` (o esquema do arquivo **não mudou**:
  uma chave nova faria um binário antigo ignorar o arquivo inteiro). Os padrões de `LOCALAPPDATA` continuam de propósito: só
  valem para o build de teste e para um config parcial. Motivo: o MSIX do Claude Desktop virtualiza os **arquivos** que o hook
  cria abaixo de `%LOCALAPPDATA%` (mesmo com a pasta real já existente; a lição do spike, (b), valia só para pastas). O
  `observe` faz `create_dir_all(<spool_dir>\<data>)`; o app cria `%USERPROFILE%\.abajur\{spool,control,diag}` antes de
  registrar os hooks e regrava o config no arranque se ele sumir (a atualização do app o apaga). O hook não decide nada sobre
  o pacote.

### Argumentos (só com a feature `test-args`: testes e bench)

O instalador grava apenas `["observe","--escritorio-hook=v1"]` e `["ctl","--escritorio-hook=v1"]`. **O binário de produção
não compila nenhum argumento de configuração** (SEC-020, SR-008): ele só lê o `escritorio-hook.json` ao lado do exe e, sem
arquivo (`config-absent`) ou com arquivo inválido (`config-ignored`), sai em silêncio: nunca cai nos padrões de `LOCALAPPDATA`.

Com `--features escritorio-hook/test-args,escritorio-hook-ctl/test-args` (o que `pnpm test:native`, `clippy:native` e
`bench:native` fazem; os testes de integração `tests/observe.rs` e `tests/ctl.rs` têm `required-features = ["test-args"]`
e não existem sem ela): `--config <arquivo>` (substitui o arquivo ao lado do exe; ausente = padrões), `--spool-dir <abs>`,
`--pipe <nome|\\.\pipe\…>`, `--key-file <abs>`, `--allow <imagem>` (repetível; **substitui** a lista do arquivo),
`--connect-ms`, `--handshake-ms`, `--max-wait-ms`, `--trace`. Argumento desconhecido (como `--escritorio-hook=v1`) ou valor
inválido = ignorado.

Os dois builds saem em `target/release/` (o cargo refaz os exes ao trocar as features): gere o `manifest.json` de produção
(`scripts/make-manifest.mjs`) **logo depois** de `pnpm build:native`, nunca depois de um `test:native`/`bench:native`.

### Autenticação do servidor e da chave (`ctl`, SEC-008/019/021)

O processo servidor do pipe é aberto **uma vez** (`win::inspect_process`): do mesmo handle saem imagem (allowlist),
SID do token (= o do usuário), `TokenIsAppContainer` (recusado) e nível de integridade (`< Medium` recusado:
`server-integrity-low`); o PID do servidor é reconferido depois (`server-pid-changed`). Antes do HELLO o cliente confere o
dono e a DACL de `ctl.key`: dono ≠ usuário → `key-owner-mismatch`; ACE de permissão para qualquer SID além do usuário,
SYSTEM e Administrators, DACL nula ou ACE de tipo desconhecido → `key-acl-weak`.

### Spool sem reparse points (`observe`, SEC-016)

A pasta do dia não pode ser junction/symlink e o caminho final do handle (`GetFinalPathNameByHandleW`) tem de ser exatamente
`<spool_dir canônico>\<data>\<arquivo>`; caso contrário nada é gravado (`spool-reparse`). O próprio `spool_dir` pode ser um
link (resolvido dos dois lados). Payload acima de 8 MiB: só os pares de **nível 1** do prefixo viram `meta` (SEC-007);
a cauda não é lida.

## Diagnóstico (`hook_common::diag`, USO-01)

- **Quando:** `run::set_diag(hook, diag::dirs(&cfg), CARGO_PKG_VERSION)` logo depois do `config::load` e **antes** do
  `production_gate` (o `config-absent` também é gravado). Daí em diante `run::silent(code)` e a saída do watchdog
  (`deadline`, `parent-exited`) aplicam a política uma vez por processo (um pânico no meio da gravação não grava de novo).
  `usage` e `version` nunca tocam o disco.
- **Política:** observe — sucesso = `observed*`, neutro = `usage`, falha = todo o resto; ctl — sucesso = `action-none`,
  `emitted-deny`, `emitted-message`; falha = `config-absent`, `config-ignored`, `pipe-name-invalid`, `self-sid`, `key-*`,
  `owner-mismatch`, `server-image-not-allowed`, `server-token-sid-mismatch`, `server-appcontainer`, `server-integrity-low`,
  `server-hmac-mismatch`, `response-hmac-mismatch`, `rng`, `hmac`, `panic`; neutro = todo o resto (`pipe-absent`,
  `pipe-busy`, `deadline`, `parent-exited`, leituras do pipe…).
- **Pastas:** primária `<pai do spool_dir>\diag`. Produção: com config válido `[%USERPROFILE%\.abajur\diag, primária]`
  (a do perfil primeiro, porque é a que o app lê; com o config do app as duas são a mesma), sem config ou config
  ignorado só a do perfil (sem duplicar a mesma pasta). Build `test-args`: só a primária, nunca lê `USERPROFILE`.
- **Falha:** `create_dir_all`; a pasta tem de ser diretório e não reparse point; `<hook>.jsonl` ≥ 256 KiB vira
  `<hook>.1.jsonl`; append + caminho final do handle = `canonicalize(pasta)\<hook>.jsonl` (como no spool); um `write_all`,
  sem `sync_data`. Qualquer falha = próxima pasta. Linha (≤ 512 bytes, chaves nesta ordem):
  `{"schema_version":1,"ts":"…Z","hook":"observe","code":"spool-reparse","version":"0.1.0"}`.
- **Sucesso:** por pasta, 2 consultas de atributo (`GetFileAttributesW`, nenhum handle); só se `<hook>.jsonl` ou
  `<hook>.1.jsonl` existe: confere a pasta, renomeia o ativo para `<hook>.resolved.jsonl` e apaga o `.1` (sem ativo, o `.1`
  vira o `resolved`). É todo o custo acrescentado ao caminho feliz.
- O app lê com `readHookFailures` (`packages/hooks/src/hook-diag.ts`); contrato em `docs/contratos/eventos.md`.

## O que o instalador grava no `settings.json`

```json
{"type":"command","command":"<binDir>\\escritorio-hook.exe","args":["observe","--escritorio-hook=v1"],"async":true,"timeout":10,"onFailure":"continue"}
{"type":"command","command":"<binDir>\\escritorio-hook-ctl.exe","args":["ctl","--escritorio-hook=v1"],"timeout":600,"onFailure":"continue"}
```

O primeiro em todos os eventos; o segundo só em `PreToolUse` com `"matcher":"*"`, sem `if` (SR-007, SR-009, REC-03/04).
`escritorio-hook.exe version` → `{"name":"escritorio-hook","version":"0.1.0","redact_version":"…","rules_source":"core|example"}`
(para o instalador/diagnóstico; nunca registrado como hook).

## `observe`: spool, envelope e rotação

1. Watchdog de 2 s (SR-003; só prazo: o evento ainda é gravado se o Claude Code acabou de sair, como no `SessionEnd`).
2. stdin até `escritorio_redact::MAX_INPUT_BYTES` (8 MiB); acima → linha só com metadados `too_big`.
3. Parse (`serde_json`): não é JSON (inclusive stdin vazio, UTF-8 inválido) → `invalid_json`; JSON que não é objeto → `not_object`.
4. Campos estruturais no formato do contrato (`session_id` `[A-Za-z0-9][A-Za-z0-9_-]{7,127}`, `hook_event_name`
   `[A-Z][A-Za-z]{1,63}`, `tool_name` `[A-Za-z0-9_.:-]{1,256}`, `agent_id` `[A-Za-z0-9_-]{1,64}`, `agent_type` ≤ 256 unidades
   UTF-16, `tool_use_id` `[A-Za-z0-9_-]{1,128}`) são **retirados do objeto antes do `redact`** e recolocados depois; campo fora do
   formato fica no payload e passa pelo `redact` como texto livre (SR-064). Para `too_big`/`invalid_json`, o `meta` vem de uma
   varredura da cabeça (primeira ocorrência) e da cauda (última ocorrência) de 64 KiB, sem valores com escape.
5. `redact_event(payload, 1.500 ms)`; `Err` ou resultado que não é objeto → `redact_failed` (só metadados, SR-005/SR-061).
6. Linha (uma só, `\n` no fim), chaves nesta ordem: `schema_version`, `event_id` (UUIDv7 minúsculo, CNG), `spool_ts`
   (`AAAA-MM-DDTHH:MM:SS.mmmZ`, o mesmo instante do UUID), `source` (`"hook"`), `redact_version`, `project_dir`
   (`CLAUDE_PROJECT_DIR` de 1–4.096 unidades UTF-16, senão `null`), `payload` [, `payload_error`, `stdin_bytes`, `meta`].
   Valores serializados pelo `serde_json` (o payload sai com as chaves em ordem alfabética: o `serde_json` do workspace não usa
   `preserve_order`). Exemplo de linha de erro:
   `{"schema_version":1,"event_id":"019a…","spool_ts":"…Z","source":"hook","redact_version":"1.0.0+…","project_dir":null,"payload":null,"payload_error":"invalid_json","stdin_bytes":7}`
7. Arquivo: `<spool_dir>\<AAAA-MM-DD UTC>\<sessão>.jsonl`. Sessão = `session_id` do payload se for `[A-Za-z0-9_-]{1,64}`; outro
   texto → SHA-256 hexadecimal (64 caracteres); sem `session_id` → `unknown.jsonl`. O caminho final é conferido por componentes
   (`spool_dir\<1>\<1>`, sem `..`).
8. **Rotação**: se o arquivo alvo tem ≥ 64 MiB, a linha vai para `<sessão>-r2.jsonl`, `-r3`, … (primeiro N com < 64 MiB, até
   `-r9999`). A pasta diária é a rotação por data. O ingestor (O2) faz tail de `*.jsonl` de cada pasta; como cada linha traz o
   `session_id` no payload/`meta`, uma sessão cujo id termine em `-r2` e caia no mesmo nome de arquivo que a rotação de outra não
   mistura nada no resultado.
9. Escrita: `OpenOptions::append(true).create(true)` (`FILE_APPEND_DATA`: cada `WriteFile` vai inteiro para o fim do arquivo),
   **um** `write_all` da linha inteira, depois `sync_data` (`FlushFileBuffers`). Falha em `create_dir_all`, `open`, escrita ou
   fsync = stdout vazio e código 0 (código de trace `spool-dir`, `spool-open`, `spool-write`, `spool-sync`) e uma linha no
   diagnóstico.

## `ctl`: protocolo

Segue `docs/contratos/controle-pipe.md` §4–§6: stdin ≤ 1 MiB com parse completo (acima: varredura de 64 KiB de cabeça e cauda,
`truncated: true`); `hook_event_name` ≠ `PreToolUse` → sai antes de conectar; prazo de leitura do stdin 2 s; abertura com
`SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION` (`ERROR_PIPE_BUSY` → `WaitNamedPipeW(connect_ms)` uma vez) e `GetFileType` =
pipe; dono do pipe = meu SID (`EqualSid`); `GetNamedPipeServerProcessId` → imagem canônica na allowlist; SID do token do
servidor = meu SID; chave de exatamente 32 bytes; `HELLO` → `CHALLENGE` (HMAC do servidor conferido em tempo constante antes de
qualquer envio da requisição) → `REQUEST` → `RESPONSE` (≤ 16 KiB, HMAC amarrado a `nc`/`ns`/corpo). Prazos: conexão +
autenticação `connect_ms + handshake_ms`; espera da decisão `max_wait_ms` (570 s = timeout 600 s − 30 s); pai morto → sai.

Requisição: só `v`, `hook_event_name`, `session_id`, `agent_id`, `agent_type`, `tool_name`, `tool_use_id`, `truncated`,
`stdin_bytes`, cada campo validado pelo formato acima (fora do formato → `null`). Resposta aceita: `{"action":"none"}`,
`{"action":"deny"}`, `{"action":"message","text":…}` e nada mais; `text` sem controles C0/C1 (exceto `\n`, `\t`), vazio ou com
mais de 9.000 unidades UTF-16 → vazio. `deny` sai com o motivo constante `Parado pelo usuário via Escritório.`.

## Códigos de diagnóstico (`--trace`)

- `ctl` (contrato §7): `not-pretooluse`, `stdin-invalid`, `pipe-name-invalid`, `pipe-absent`, `pipe-busy`, `pipe-open-failed`,
  `self-sid`, `owner-query-failed`, `owner-mismatch`, `server-pid`, `server-image`, `server-image-not-allowed`,
  `server-token-sid-mismatch`, `key-unreadable`, `rng`, `hmac`, `hello-write`, `challenge-read`, `server-hmac-mismatch`,
  `request-write`, `response-read`, `response-too-big`, `response-body`, `response-hmac-mismatch`, `response-invalid`,
  `response-not-object`, `response-unknown-action`, `response-extra-keys`, `message-no-text`, `message-size`, `deadline`,
  `parent-exited`, `action-none`, `emitted-deny`, `emitted-message`, `panic`, `usage`, `config-ignored`.
- `observe`: `observed`, `observed-invalid_json`, `observed-not_object`, `observed-too_big`, `observed-redact_failed`,
  `spool-dir-unset`, `spool-dir-invalid`, `spool-dir`, `spool-rotate-exhausted`, `spool-path`, `spool-open`, `spool-write`,
  `spool-sync`, `rng`, `deadline`, `panic`, `usage`, `config-ignored`.

## Build reprodutível

Toolchain: Rust **1.99.1** (`58cf8f9c3 2026-10-13`), host `x86_64-pc-windows-msvc`, `link.exe` do VS BuildTools 18 achado pelo
`rustc` sem Developer Prompt. `rust-toolchain.toml` fixa o canal; `.cargo/config.toml` passa `-C link-arg=/Brepro` (PE sem
timestamp); perfil release `opt-level=3`, `lto="fat"`, `codegen-units=1`, `panic="abort"`, `strip="symbols"`, `debug=false`,
`incremental=false`.

```powershell
cd packages\hooks\native
cargo build --release --locked        # target\release\escritorio-hook.exe e escritorio-hook-ctl.exe
```

`--remap-path-prefix` **não** foi adotado: com `strip = "symbols"` e `panic = "abort"`, os dois builds limpos abaixo (um deles
num `CARGO_TARGET_DIR` diferente) deram o mesmo SHA-256; builds idênticos **entre máquinas** (outro caminho do repositório ou do
registro do cargo) ainda não foram provados.

Evidência (2026-10-28, `CARGO_TARGET_DIR` temporário apagado antes de cada build, `cargo build --release --locked`, com o
`escritorio-redact` no estado daquele dia — `REDACT_VERSION` `1.0.0+38130c6ff0e5`, `RULES_SOURCE` `core`; mudar as regras ou o
motor muda o hash do `escritorio-hook.exe`):

```text
build A:  bb83b88be91a0224bdeb905da6b57fe9d1bc8547a103251878f9e11906792752  escritorio-hook.exe      1.797.632 bytes
          265b35eaeb839df92014fa99a78ccb856f015f2decbaa1266a87dad0089edbe9  escritorio-hook-ctl.exe    251.392 bytes
build B:  bb83b88be91a0224bdeb905da6b57fe9d1bc8547a103251878f9e11906792752  escritorio-hook.exe
          265b35eaeb839df92014fa99a78ccb856f015f2decbaa1266a87dad0089edbe9  escritorio-hook-ctl.exe
target\release do workspace: os mesmos dois hashes
```

## Dependências (todas publicadas há mais de 72 h em 2026-10-27; datas em `tests/fixtures/spike/hooks/evidencias/crates-dates.txt`)

| Crate                                            | Versão                            | Publicada                                         | Quem usa                                                       |
| ------------------------------------------------ | --------------------------------- | ------------------------------------------------- | -------------------------------------------------------------- |
| `windows-sys`                                    | 0.61.2                            | 2025-10-06                                        | os 3 crates deste briefing: pipe, segurança, token, CNG        |
| `windows-link`                                   | 0.2.1                             | 2025-10-06                                        | transitiva                                                     |
| `serde_json` (`default-features = false`, `std`) | 1.0.154                           | 2026-10-11                                        | parse do stdin, da config e da resposta; serialização da linha |
| `serde_core` / `itoa` / `zmij` / `memchr`        | 1.0.229 / 1.0.18 / 1.0.23 / 2.8.3 | 2026-07-18 / 2026-03-20 / 2026-07-13 / 2026-07-08 | transitivas do `serde_json`                                    |
| `regex`, `unicode-normalization` e transitivas   | ver `Cargo.toml` do workspace     |                                                   | só o `escritorio-redact`                                       |

O `escritorio-hook-ctl.exe` não depende do `escritorio-redact` nem de `regex`. Nenhuma dependência nova entrou nesta tarefa
(`Cargo.lock` inalterado por ela). HMAC-SHA256, SHA-256 e RNG vêm do CNG do Windows (`BCryptHash` com os pseudo-handles de
algoritmo, `BCryptGenRandom` com `BCRYPT_USE_SYSTEM_PREFERRED_RNG`).

## Testes

```powershell
cd packages\hooks\native
cargo test --release                                       # unitários + integração
cargo clippy --release -p hook-common -p escritorio-hook -p escritorio-hook-ctl --all-targets -- -D warnings
```

- Unitários: `hook-common` (config estrita, SIDs distintos, CNG, stdin, formatos, UUIDv7), `escritorio-hook/src/spool.rs`
  (campos estruturais fora do `redact`, falha fechada, ordem das chaves, rotação/caminho), `escritorio-hook-ctl/src/protocol.rs`
  (requisição mínima, 22 respostas proibidas, limites de texto, as 3 formas de saída).
- Integração (`crates/*/tests/*.rs`): lançam o exe compilado; os do `ctl` sobem `node packages/hooks/test-server/ctl-test-server.mjs`
  (`node` do PATH) com pipe, chave e `LOCALAPPDATA` temporários e esperam o `--ready-file`. Os do `observe` validam as linhas com
  o zod do contrato via `node packages/hooks/test-server/validate-spool.mjs <pasta>` quando `packages/contracts/node_modules`
  existe (código 3 = schema indisponível: a validação fica só no `check_line` em Rust). Nada toca `~/.claude`,
  `%LOCALAPPDATA%\Escritorio` real, `%USERPROFILE%\.abajur` real ou o `settings.json`: todo processo lançado recebe
  `LOCALAPPDATA` **e** `USERPROFILE` temporários.
- Diagnóstico (USO-01): unitários em `hook-common/src/diag.rs` (política de cada código, pastas por build/fonte, formato e
  ordem das chaves, ≤ 512 bytes, rotação em 256 KiB, arquivamento, junction recusada); integração em `tests/observe.rs`
  (caminho virtualizado simulado com junction → `spool-reparse` + linha no diagnóstico + nada no destino; layout `.abajur`;
  falha → falha → sucesso; pasta `diag` junction; canário) e `tests/ctl.rs` (chave errada grava, handshake arquiva,
  `pipe-absent` e `deadline` não gravam).
- Teste **opcional e real** da virtualização (`msix_virtualisation_probe`, `#[ignore]`): `ESCRITORIO_MSIX_PROBE=1 cargo test
--release -p escritorio-hook --features escritorio-hook/test-args --test observe -- --ignored msix --nocapture`. Usa e apaga
  só `%LOCALAPPDATA%\escritorio-msix-probe-<pid>` (e a cópia dela no LocalCache) e `%USERPROFILE%\.abajur-msix-probe-<pid>`.

## Servidor de teste e bench

- `packages/hooks/test-server/ctl-test-server.mjs` (Node 24, sem dependências; só testes): `--pipe`, `--key-file`,
  `--key-mode file|random`, `--mode pass|message|pause|deny|hold|evil|evil-allow|evil-extra|evil-huge|evil-badmac`, `--target`,
  `--text`, `--pause-ms`, `--once`, `--log`, `--quiet`, `--ready-file`. A pausa segura **todas** as conexões do alvo durante a
  janela (até 64 por sessão). Log só com metadados (SR-033).
- `pnpm --filter @escritorio/hooks bench:native` (= `node bench/hooks-bench.mjs [--n 300] [--warmup 5] [--bin-dir …] [--no-trace]`):
  piso (`escritorio-hook-ctl.exe` sem argumentos), `observe` com payload real e com payload que aciona regras, `ctl` com servidor
  de pé e fora do ar, intercalados; imprime p50/p95/p99/máx, total − piso e o tempo interno, e grava `bench/results/*.jsonl`
  (gitignored). Precisa do build release.
