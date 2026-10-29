//! Código compartilhado dos hooks nativos do Escritório (`escritorio-hook observe` e `escritorio-hook-ctl ctl`).
//!
//! - [`run`]: ciclo de vida do processo (saída silenciosa com código 0, `--trace`, watchdog com prazo e pai morto);
//! - [`win`]: wrappers Win32 (handles, SIDs, imagem e token de processo, caminho canônico);
//! - [`crypto`]: CNG do Windows (RNG, SHA-256, HMAC-SHA256, comparação em tempo constante);
//! - [`stdin`]: leitura limitada do stdin (cabeça + cauda);
//! - [`fields`]: validação dos campos estruturais (SR-064) e varredura de campos em payload grande;
//! - [`time`]: horário UTC, data do spool e UUIDv7;
//! - [`config`]: `escritorio-hook.json` ao lado do executável + argumentos de teste;
//! - [`diag`]: diagnóstico dos hooks (USO-01): falhas gravadas só com metadados em `<pasta>\diag\<hook>.jsonl`.
//!
//! Regra do crate: nada escreve em stdout/stderr fora de [`run::trace`]; nenhuma função lê variáveis de ambiente além de
//! `LOCALAPPDATA` (em [`config`], só para os padrões de `spool_dir`/`key_file`), `CLAUDE_PROJECT_DIR` (em
//! [`project_dir`]) e `USERPROFILE` (em [`diag::dirs`], **só no binário de produção** e só para a pasta de reserva do
//! diagnóstico, `%USERPROFILE%\.abajur\diag`; o binário com `test-args` nunca a lê) (SR-001). Nenhum valor dessas
//! variáveis vai para o diagnóstico.
#![cfg(windows)]

pub mod config;
pub mod crypto;
pub mod diag;
pub mod fields;
pub mod run;
pub mod stdin;
pub mod time;
pub mod win;

/// `CLAUDE_PROJECT_DIR` do ambiente do hook, se for uma string de 1 a 4.096 unidades UTF-16 (limite do
/// `SpoolLineSchema.project_dir`). Valor vazio, grande demais ou com UTF-16 inválido → `None`.
pub fn project_dir() -> Option<String> {
    let raw = std::env::var_os("CLAUDE_PROJECT_DIR")?;
    let s = raw.into_string().ok()?;
    let units = s.encode_utf16().count();
    (1..=4096).contains(&units).then_some(s)
}

/// Converte os argumentos do processo sem pânico (argumento com UTF-16 inválido vira texto com U+FFFD).
pub fn args() -> Vec<String> {
    std::env::args_os()
        .skip(1)
        .map(|a| a.to_string_lossy().into_owned())
        .collect()
}
