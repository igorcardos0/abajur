//! Motor de mascaramento (`redact`) do hook nativo, dirigido pelo arquivo de regras compartilhado com o TypeScript
//! (docs/contratos/redact-regras.md, REC-06 do ADR-009). Puro: nenhum I/O em runtime; as regras entram no build
//! (`build.rs` valida o arquivo e o embute com `include_str!`).
//!
//! API pública consumida pelo `observe` (não mudar assinaturas): [`REDACT_VERSION`], [`RULES_SOURCE`], [`FailReason`],
//! [`RedactFailure`], [`redact_text`], [`redact_event`]. Extras: [`MAX_INPUT_BYTES`], [`CATALOG_VERSION`],
//! [`RULES_SHA256`], [`marker`], [`register_known_secret`] (SR-060), [`fail_closed_payload`], [`stats`].
//!
//! Falha fechada (SR-061): toda falha devolve `Err(RedactFailure)` e o chamador grava só metadados. O motor não tem
//! `unwrap`/`expect`/indexação que possa entrar em pânico (lints abaixo) porque o release usa `panic = "abort"`; o
//! `catch_unwind` só tem efeito nos builds com unwind (testes).
#![forbid(unsafe_code)]
#![cfg_attr(
    not(test),
    deny(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::indexing_slicing,
        clippy::string_slice,
        clippy::unreachable,
        clippy::todo,
        clippy::unimplemented
    )
)]

mod codec;
mod engine;
mod rules;
mod views;
mod walker;

#[cfg(test)]
#[allow(dead_code)]
mod schema;
#[cfg(test)]
mod sha256;
#[cfg(test)]
mod tests;

use serde_json::Value;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

mod meta {
    include!(concat!(env!("OUT_DIR"), "/meta.rs"));
}

/// `<catalog_version>+<sha256(forma canônica)[0..12]>` (SR-067), calculado no build a partir do arquivo de regras.
pub const REDACT_VERSION: &str = env!("ESCRITORIO_REDACT_VERSION");
/// De onde o arquivo de regras veio no build: `core` (packages/core/redact/rules.json), `example`
/// (packages/contracts/redact/rules.v0.example.json) ou `env` (variável `ESCRITORIO_REDACT_RULES`, só testes).
pub const RULES_SOURCE: &str = env!("ESCRITORIO_REDACT_RULES_SOURCE");
/// `catalog_version` do arquivo de regras embutido.
pub const CATALOG_VERSION: &str = meta::CATALOG_VERSION;
/// SHA-256 (hex) da forma canônica do arquivo de regras.
pub const RULES_SHA256: &str = meta::RULES_SHA256;
/// Entrada maior que isto (bytes; `fail_closed.max_input_bytes`) falha fechada com `TooLarge`.
pub const MAX_INPUT_BYTES: usize = meta::MAX_INPUT_BYTES;
/// O arquivo de regras validado, em forma canônica (o que o `REDACT_VERSION` resume). Regras não são segredo.
pub const RULES_JSON: &str = meta::RULES_JSON;
/// Texto que substitui `data:image/*` > 16 KiB dentro de texto (SR-063).
pub const IMAGE_OMITTED: &str = engine::IMAGE_OMITTED;
/// Comprimento mínimo (caracteres) de um segredo conhecido (SR-060).
pub const KNOWN_SECRET_MIN_CHARS: usize = 12;

/// Motivos de falha fechada (SR-061), com os nomes do arquivo de regras (`fail_closed.reasons`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FailReason {
    Exception,
    BudgetExceeded,
    TooLarge,
    InvalidSpoolLine,
}

impl FailReason {
    pub fn as_str(self) -> &'static str {
        match self {
            FailReason::Exception => "exception",
            FailReason::BudgetExceeded => "budget_exceeded",
            FailReason::TooLarge => "too_large",
            FailReason::InvalidSpoolLine => "invalid_spool_line",
        }
    }
}

/// Falha fechada: o chamador NUNCA grava o conteúdo original; grava só metadados (SR-005).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RedactFailure {
    pub reason: FailReason,
    /// Tamanho da entrada em bytes.
    pub bytes: usize,
}

static CATALOG: OnceLock<Option<rules::Catalog>> = OnceLock::new();
static KNOWN: Mutex<Vec<engine::Known>> = Mutex::new(Vec::new());
static FAIL_CLOSED: AtomicU64 = AtomicU64::new(0);

fn catalog() -> Option<&'static rules::Catalog> {
    CATALOG.get_or_init(|| rules::parse(meta::RULES_RUNTIME_JSON).ok()).as_ref()
}

/// `[REDACTED:<kind>]` (prefixo e sufixo do arquivo de regras).
pub fn marker(kind: &str) -> String {
    match catalog() {
        Some(c) => c.marker(kind),
        None => format!("[REDACTED:{kind}]"),
    }
}

/// Texto exibido no lugar de um conteúdo que falhou fechado: `[REDACTED:falha_redact]`.
pub fn fail_closed_text() -> String {
    marker(catalog().map_or("falha_redact", |c| c.fail_marker_type.as_str()))
}

/// Payload que substitui o original numa falha fechada: `{"redact_falhou": true, "motivo": …, "tamanho": …}`.
pub fn fail_closed_payload(failure: &RedactFailure) -> Value {
    let mut m = serde_json::Map::new();
    m.insert("redact_falhou".to_owned(), Value::Bool(true));
    m.insert("motivo".to_owned(), Value::String(failure.reason.as_str().to_owned()));
    m.insert("tamanho".to_owned(), Value::from(failure.bytes));
    Value::Object(m)
}

/// Registra um segredo exato conhecido em runtime (SR-060: chave de API, token do servidor de controle). Fica só em
/// memória, nunca é logado nem serializado; é mascarado cru, JSON-escapado 1×/2×, percent-encoded e em base64.
/// `kind` fora da lista fechada vira `conhecido`. Devolve `false` (e não registra) com menos de
/// [`KNOWN_SECRET_MIN_CHARS`] caracteres.
pub fn register_known_secret(value: &str, kind: &str) -> bool {
    if value.chars().count() < KNOWN_SECRET_MIN_CHARS {
        return false;
    }
    let kind = match catalog() {
        Some(c) if c.marker_types.iter().any(|t| t == kind) => kind.to_owned(),
        _ => "conhecido".to_owned(),
    };
    let mut known = KNOWN.lock().unwrap_or_else(PoisonError::into_inner);
    if !known.iter().any(|k| k.value == value) {
        known.push(engine::Known { value: value.to_owned(), kind });
        // Longest first: a secret that contains another is masked whole.
        known.sort_by_key(|k| std::cmp::Reverse(k.value.len()));
    }
    true
}

/// Esquece todos os segredos conhecidos (ex.: o usuário trocou a chave; SR-065 reregistra).
pub fn clear_known_secrets() {
    KNOWN.lock().unwrap_or_else(PoisonError::into_inner).clear();
}

/// Contadores de diagnóstico (só ids e números, nunca valores).
#[derive(Debug, Clone, Default)]
pub struct RedactStats {
    /// Eventos em que a passada final mudou algo que o walker deixou passar.
    pub walker_misses: u64,
    /// Falhas fechadas devolvidas.
    pub fail_closed: u64,
    /// Regras já compiladas neste processo (compilação sob demanda).
    pub compiled_rules: usize,
    /// (id da regra, casamentos aceitos).
    pub rule_hits: Vec<(String, u64)>,
}

pub fn stats() -> RedactStats {
    let Some(c) = catalog() else { return RedactStats::default() };
    RedactStats {
        walker_misses: walker::WALKER_MISSES.load(Ordering::Relaxed),
        fail_closed: FAIL_CLOSED.load(Ordering::Relaxed),
        compiled_rules: c.rules.iter().filter(|r| r.is_compiled()).count(),
        rule_hits: c.rules.iter().map(|r| (r.id.clone(), r.hits.load(Ordering::Relaxed))).collect(),
    }
}

fn failure(reason: FailReason, bytes: usize) -> RedactFailure {
    FAIL_CLOSED.fetch_add(1, Ordering::Relaxed);
    RedactFailure { reason, bytes }
}

/// Runs `f` with the catalog, the known secrets and the deadline; maps every failure to a fail-closed result.
/// Max threads of the compile warm-up.
const MAX_COMPILE_THREADS: usize = 8;

/// Estimated compile cost of a pattern: the sum of the upper bounds of its `{n,m}` (the NFA grows with them, contract
/// §10) plus its length. Only orders the work queue (most expensive first).
fn compile_cost(pattern: &str) -> usize {
    let mut cost = pattern.len();
    for part in pattern.split('{').skip(1) {
        let inner = part.split('}').next().unwrap_or("");
        let max = inner.rsplit(',').next().unwrap_or("");
        cost = cost.saturating_add(max.parse::<usize>().unwrap_or(0));
    }
    cost
}

/// Compile warm-up (O1-BE-02b.1 bench finding): the hook is one process per event, so every rule it needs is compiled
/// in that process. Before scanning, the rules whose literal occurs in the input (raw or lower-cased; the same
/// pre-filter the scan uses) and the exclusion lists are compiled in parallel, most expensive first, on up to
/// [`MAX_COMPILE_THREADS`] scoped threads; anything a decoded view reveals later still compiles on demand. Results go
/// to the per-rule `OnceLock`, so the scan is unchanged. If a thread cannot be spawned the work is done inline.
fn precompile(cat: &rules::Catalog, text: &str) {
    let lower = text.to_lowercase();
    let mut todo: Vec<(usize, Task<'_>)> = cat
        .rules
        .iter()
        .filter(|r| !r.is_compiled() && r.triggered(text, &lower))
        .map(|r| (compile_cost(&r.pattern), Task::Rule(r)))
        .collect();
    if todo.is_empty() {
        return;
    }
    let needs_id = todo.iter().any(|(_, t)| matches!(t, Task::Rule(r) if r.identifier_exclusions || r.entropy_filter));
    let needs_ref = todo.iter().any(|(_, t)| matches!(t, Task::Rule(r) if r.reference_exclusions));
    if needs_id {
        todo.push((1, Task::Exclusions(&cat.identifier_exclusions)));
    }
    if needs_ref {
        todo.push((1, Task::Exclusions(&cat.reference_exclusions)));
    }
    todo.sort_by_key(|(c, _)| std::cmp::Reverse(*c));
    let threads = std::thread::available_parallelism().map_or(1, std::num::NonZeroUsize::get).min(MAX_COMPILE_THREADS);
    let next = AtomicUsize::new(0);
    let work = || {
        while let Some((_, task)) = todo.get(next.fetch_add(1, Ordering::Relaxed)) {
            match task {
                Task::Rule(r) => {
                    let _ = r.regex();
                }
                Task::Exclusions(e) => e.warm(),
            }
        }
    };
    if threads < 2 || todo.len() < 2 {
        work();
        return;
    }
    std::thread::scope(|s| {
        for _ in 1..threads.min(todo.len()) {
            if std::thread::Builder::new().spawn_scoped(s, work).is_err() {
                break;
            }
        }
        work();
    });
}

enum Task<'a> {
    Rule(&'a rules::Rule),
    Exclusions(&'a rules::ExclusionList),
}

fn run<T>(
    text: &str,
    bytes: usize,
    budget: Duration,
    f: impl FnOnce(&engine::Ctx<'_>) -> Result<T, engine::Fail>,
) -> Result<T, RedactFailure> {
    let start = Instant::now();
    if bytes > MAX_INPUT_BYTES {
        return Err(failure(FailReason::TooLarge, bytes));
    }
    let Some(cat) = catalog() else { return Err(failure(FailReason::Exception, bytes)) };
    if !budget.is_zero() {
        precompile(cat, text);
    }
    // Snapshot: the lock is not held while masking.
    let known: Vec<engine::Known> = KNOWN
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .iter()
        .map(|k| engine::Known { value: k.value.clone(), kind: k.kind.clone() })
        .collect();
    let ctx = engine::Ctx { cat, known: &known, deadline: start.checked_add(budget), raw_only: false, collect: None };
    match catch_unwind(AssertUnwindSafe(|| f(&ctx))) {
        Ok(Ok(v)) => Ok(v),
        Ok(Err(engine::Fail::Budget)) => Err(failure(FailReason::BudgetExceeded, bytes)),
        Ok(Err(engine::Fail::TooLarge)) => Err(failure(FailReason::TooLarge, bytes)),
        Ok(Err(engine::Fail::Exception)) | Err(_) => Err(failure(FailReason::Exception, bytes)),
    }
}

/// Mascara um texto. `budget` limita o tempo total; estourar = `BudgetExceeded`.
pub fn redact_text(input: &str, budget: Duration) -> Result<String, RedactFailure> {
    run(input, input.len(), budget, |ctx| engine::redact(ctx, input))
}

/// Mascara um evento inteiro (chaves e valores, JSON aninhado em strings até profundidade 3, passada final).
pub fn redact_event(input: Value, budget: Duration) -> Result<Value, RedactFailure> {
    let serialized = match serde_json::to_string(&input) {
        Ok(s) => s,
        Err(_) => return Err(failure(FailReason::Exception, 0)),
    };
    run(&serialized, serialized.len(), budget, |ctx| walker::redact_event(ctx, input))
}

/// Aplica UMA regra sozinha (semântica de `applyRule` do `redact-rules.test.ts`): saída e trechos mascarados.
/// Para os testes de vetores e o comparador; não é o caminho do hook.
#[doc(hidden)]
pub fn apply_single_rule(rule_id: &str, input: &str) -> Option<(String, Vec<String>)> {
    let cat = catalog()?;
    let idx = cat.rules.iter().position(|r| r.id == rule_id)?;
    engine::apply_single_rule(cat, idx, input).ok()
}

/// Ids das regras, na ordem do arquivo (diagnóstico e bench).
#[doc(hidden)]
pub fn rule_ids() -> Vec<String> {
    catalog().map(|c| c.rules.iter().map(|r| r.id.clone()).collect()).unwrap_or_default()
}

/// Compila (se ainda não compilada) a regra `id`; `false` se não existe ou não compila (bench de partida).
#[doc(hidden)]
pub fn compile_rule(id: &str) -> bool {
    catalog().and_then(|c| c.rules.iter().find(|r| r.id == id)).is_some_and(|r| r.regex().is_some())
}

/// Aquece (compila em paralelo) as regras que o texto aciona e devolve o tempo gasto (bench de partida).
#[doc(hidden)]
pub fn warm_up(text: &str) -> Duration {
    let t = Instant::now();
    if let Some(cat) = catalog() {
        precompile(cat, text);
    }
    t.elapsed()
}
