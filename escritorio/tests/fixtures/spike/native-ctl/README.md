# escritorio-hook-ctl (protótipo do spike O0-BE-01.1)

Cliente nativo dos hooks do Escritório. **Protótipo descartável**: a versão de produção vai para `packages/hooks/native/` (O1).
Contrato do canal: `docs/contratos/controle-pipe.md`. Resultados: `docs/techlead/spike-o0-be-01.md`.

| Subcomando | Hook                  | O que faz                                                                                                                                                                                       |
| ---------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ctl`      | `PreToolUse` síncrono | Autentica o servidor do named pipe (dono = SID do usuário, imagem do processo na allowlist, token com o mesmo SID, HMAC mútuo) e imprime só `""`, `additionalContext` ou `deny` com motivo fixo |
| `observe`  | todos, `async: true`  | Acrescenta uma linha (envelope `schema_version: 1`) ao spool; stdout vazio; watchdog de 2 s                                                                                                     |
| `diag`     | (nunca em hook)       | Mostra dono, DACL (SDDL) e processo servidor do pipe                                                                                                                                            |

Saída sempre com código 0; stderr só com `--trace` (usado nos testes e no bench). **Só no spike:** uma cópia do exe com outro nome
(`probe.exe`, `node.exe`) vira canário do experimento (b) e apenas registra que rodou.

## Build reprodutível

Toolchain confirmado em 2026-10-27: Rust **1.99.1** (`58cf8f9c3 2026-10-13`), host `x86_64-pc-windows-msvc`, LLVM 23.1.1.
O `rustc` acha sozinho o `link.exe` do VS BuildTools 18
(`C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\VC\Tools\MSVC\14.51.36231\bin\HostX64\x64\link.exe`), sem `cl`
no PATH e sem Developer Prompt. O `/usr/bin/link` do Git Bash não interfere. Target GNU não é necessário.

```powershell
# Diretório de build fora do repositório (o Prettier da raiz checaria os .json de target/)
$env:CARGO_TARGET_DIR = "$env:LOCALAPPDATA\Escritorio-spike\target"
cargo build --release --locked      # nesta pasta; rust-toolchain.toml fixa 1.99.1 (o rustup instala se faltar)
# saída: $env:CARGO_TARGET_DIR\release\escritorio-hook-ctl.exe  (1.167.360 bytes)
```

- `rust-toolchain.toml`: `channel = "1.99.1"`, `targets = ["x86_64-pc-windows-msvc"]`, `profile = "minimal"`.
- Perfil release: `opt-level = 3`, `lto = "fat"`, `codegen-units = 1`, `panic = "abort"`, `strip = "symbols"`, `debug = false`,
  `incremental = false`.
- `.cargo/config.toml`: `-C link-arg=/Brepro` (PE sem timestamp). Com ele, dois `cargo clean && cargo build --release --locked`
  seguidos geram o **mesmo SHA-256**; sem ele, não (evidência em `tests/fixtures/spike/hooks/evidencias/toolchain-build.txt`).
  Para builds idênticos entre máquinas falta `--remap-path-prefix` (caminhos do registro do cargo e do projeto ficam no binário).
- `Cargo.lock` versionado; `--locked` falha se o lock não bater com o manifesto.

## Dependências (todas publicadas há mais de 72 h em 2026-10-27)

| Crate            | Versão  | Publicada em | Por quê                                                                                            |
| ---------------- | ------- | ------------ | -------------------------------------------------------------------------------------------------- |
| `windows-sys`    | 0.61.2  | 2025-10-06   | Bindings oficiais da Microsoft: pipe, segurança, token, CNG (HMAC-SHA256, SHA-256, RNG)            |
| `windows-link`   | 0.2.1   | 2025-10-06   | transitiva de `windows-sys`                                                                        |
| `serde_json`     | 1.0.154 | 2026-10-11   | parse do stdin e da resposta (sem `serde_derive`: `default-features = false`, `std`)               |
| `serde_core`     | 1.0.229 | 2026-07-18   | transitiva                                                                                         |
| `itoa`           | 1.0.18  | 2026-03-20   | transitiva                                                                                         |
| `zmij`           | 1.0.23  | 2026-07-13   | transitiva (formatação de floats do serde_json)                                                    |
| `memchr`         | 2.8.3   | 2026-07-08   | transitiva                                                                                         |
| `regex`          | 1.13.1  | 2026-07-15   | **só para simular o custo de partida do `redact`** (~40 regex); a O1 decide o motor real (REC-24c) |
| `regex-automata` | 0.4.18  | 2026-08-04   | transitiva                                                                                         |
| `regex-syntax`   | 0.8.11  | 2026-06-09   | transitiva                                                                                         |
| `aho-corasick`   | 1.1.5   | 2026-08-03   | transitiva                                                                                         |

Criptografia e aleatoriedade vêm do CNG do Windows (`BCryptHash` com os pseudo-handles `BCRYPT_HMAC_SHA256_ALG_HANDLE` e
`BCRYPT_SHA256_ALG_HANDLE`, `BCryptGenRandom` com `BCRYPT_USE_SYSTEM_PREFERRED_RNG`): nenhum crate de criptografia.
Datas consultadas na API do crates.io: `tests/fixtures/spike/hooks/evidencias/crates-dates.txt`.
