//! `escritorio-hook.exe observe` — hook assíncrono de observação, registrado em todos os eventos.
//!
//! Lê o payload do stdin (até 8 MiB), extrai os campos estruturais (SR-064), aplica o `redact` (SR-005) e acrescenta
//! **uma** linha ao spool `<spool_dir>\<AAAA-MM-DD>\<sessão>.jsonl` com um único `write_all` seguido de
//! `FlushFileBuffers` (SR-004). Qualquer falha = sai em silêncio (stdout vazio, código 0) e, desde o USO-01, deixa uma
//! linha só com metadados no diagnóstico (`hook_common::diag`); a primeira linha gravada depois arquiva as falhas.
//!
//! Invariantes (SR-002, SR-003): 0 bytes em stdout, código de saída 0 em todos os caminhos (inclusive pânico e watchdog
//! de 2 s), stderr só com `--trace` (só códigos). `version` (fora dos hooks, para o instalador) é o único caminho que
//! escreve em stdout.
#![cfg(windows)]

mod spool;

use std::io::Write;
use std::path::Path;
use std::time::Duration;

use hook_common::{config, diag, fields, run, stdin, time, win};

use crate::spool::{Envelope, Payload};

const NAME: &str = "escritorio-hook";
/// `fail_closed.max_input_bytes` do arquivo de regras (8 MiB no catálogo atual), exportado pelo `escritorio-redact`.
const MAX_INPUT_BYTES: usize = escritorio_redact::MAX_INPUT_BYTES;
/// SR-003: o processo some em ≤ 2 s em qualquer caso.
const WATCHDOG_MS: u64 = 2_000;
/// Orçamento do `redact` dentro dos 2 s.
const REDACT_BUDGET: Duration = Duration::from_millis(1_500);

fn main() {
    let args = hook_common::args();
    run::init(NAME, &args);
    match args.first().map(String::as_str) {
        Some("observe") => observe(&args[1..]),
        Some("version") => version(),
        _ => run::silent("usage"),
    }
}

/// `{"name":…,"version":…,"redact_version":…,"rules_source":…}` em stdout (diagnóstico do instalador; nunca em hook).
fn version() -> ! {
    let line = format!(
        "{{\"name\":{},\"version\":{},\"redact_version\":{},\"rules_source\":{}}}\n",
        fields::json_string(NAME),
        fields::json_string(env!("CARGO_PKG_VERSION")),
        fields::json_string(escritorio_redact::REDACT_VERSION),
        fields::json_string(escritorio_redact::RULES_SOURCE),
    );
    let mut out = std::io::stdout().lock();
    let _ = out.write_all(line.as_bytes());
    let _ = out.flush();
    std::process::exit(0);
}

fn observe(args: &[String]) -> ! {
    run::arm(WATCHDOG_MS);
    // O pai (Claude Code) pode terminar logo depois de um `SessionEnd`: o evento ainda deve ser gravado, então o
    // watchdog do `observe` vigia só o prazo.
    run::start_watchdog(false);
    let cfg = config::load(args);
    // USO-01: o diagnóstico liga antes do portão, para o `config-absent` também ser gravado (pasta de reserva
    // `%USERPROFILE%\.abajur\diag` no binário de produção; ver `hook_common::diag`).
    run::set_diag(
        diag::Hook::Observe,
        diag::dirs(&cfg),
        env!("CARGO_PKG_VERSION"),
    );
    // SEC-020: em produção, sem `escritorio-hook.json` válido ao lado do exe, nada é gravado (nem em LOCALAPPDATA).
    if let Some(code) = config::production_gate(&cfg) {
        run::silent(code);
    }
    if cfg.source == config::Source::FileIgnored {
        run::trace("config-ignored");
    }
    let input = stdin::read_stdin(MAX_INPUT_BYTES, 0);
    let stamp = time::utc_now();
    let event_id = time::uuid_v7(stamp.unix_ms).unwrap_or_else(|| run::silent("rng"));
    let project_dir = hook_common::project_dir();

    let classified = spool::classify(&input, |v| {
        escritorio_redact::redact_event(v, REDACT_BUDGET)
    });
    let line = spool::build_line(
        &Envelope {
            event_id: &event_id,
            spool_ts: &stamp.iso,
            redact_version: escritorio_redact::REDACT_VERSION,
            project_dir: project_dir.as_deref(),
        },
        &classified.payload,
        input.total,
    );
    drop(input);

    let Some(spool_dir) = cfg.spool_dir else {
        run::silent("spool-dir-unset")
    };
    let name = fields::sanitize_session(classified.session.as_deref());
    if let Err(code) = append(&spool_dir, &stamp.date, &name, line.as_bytes()) {
        run::silent(code);
    }
    run::silent(match classified.payload {
        Payload::Full(_) => "observed",
        Payload::Error { code, .. } => match code {
            spool::INVALID_JSON => "observed-invalid_json",
            spool::NOT_OBJECT => "observed-not_object",
            spool::TOO_BIG => "observed-too_big",
            _ => "observed-redact_failed",
        },
    })
}

/// Acrescenta a linha ao arquivo do dia: `create_dir_all`, escolha com rotação, verificação de caminho, um único
/// `write_all` em modo append (`FILE_APPEND_DATA`: a linha inteira vai para o fim do arquivo) e `sync_data`
/// (`FlushFileBuffers`).
///
/// SEC-016: nenhum reparse point abaixo de `spool_dir` é seguido. A pasta do dia não pode ser junction/symlink
/// (`symlink_metadata`, antes de criar qualquer arquivo) e, depois de aberto, o caminho final do handle
/// (`GetFinalPathNameByHandleW`) tem de ser exatamente `<spool_dir canônico>\<data>\<arquivo>`: uma junction ou um
/// symlink de arquivo levariam a outro lugar e a linha não é gravada (`spool-reparse`). O próprio `spool_dir` pode
/// ser um link (o instalador decide onde ele fica): os dois lados são resolvidos antes de comparar.
fn append(spool_dir: &Path, date: &str, name: &str, line: &[u8]) -> Result<(), &'static str> {
    if !spool_dir.is_absolute() {
        return Err("spool-dir-invalid");
    }
    let day = spool_dir.join(date);
    std::fs::create_dir_all(&day).map_err(|_| "spool-dir")?;
    if std::fs::symlink_metadata(&day)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(true)
    {
        return Err("spool-reparse");
    }
    let path =
        spool::choose_file(&day, name, spool::ROTATE_BYTES).ok_or("spool-rotate-exhausted")?;
    if !spool::inside(spool_dir, &path) {
        return Err("spool-path");
    }
    let expected = std::fs::canonicalize(spool_dir)
        .map_err(|_| "spool-dir")?
        .join(date)
        .join(path.file_name().ok_or("spool-path")?);
    let mut f = std::fs::OpenOptions::new()
        .append(true)
        .create(true)
        .open(&path)
        .map_err(|_| "spool-open")?;
    let actual = win::final_path(&f).ok_or("spool-path")?;
    if actual.to_lowercase() != expected.to_string_lossy().to_lowercase() {
        return Err("spool-reparse");
    }
    f.write_all(line).map_err(|_| "spool-write")?;
    f.sync_data().map_err(|_| "spool-sync")?;
    Ok(())
}
