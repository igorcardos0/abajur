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
/// De onde o arquivo de regras veio no build: `core` (packages/core/redact/rules.json, o único aceito em produção) ou
/// `env` (variável `ESCRITORIO_REDACT_RULES`, só com a feature `test-rules`; SEC-029).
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
        known.push(engine::Known { value: value.to_owned(), kind, extra: false });
        // Longest first (code points, ties in registration order: the stable sort is the `sortedKnown` of the TS), so
        // both engines search the same order and label a union the same way. Coverage does not depend on it (1.1.4:
        // a value span is absorbed by whatever overlaps it).
        known.sort_by_key(|k| std::cmp::Reverse(k.value.chars().count()));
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

/// Cap on the threads compiling at the same time during the warm-up (the scanning thread included): 0 = no warm-up
/// (every rule compiles on demand, in the scan). Bench only ([`set_warm_up_threads`]); the default comes from
/// `examples/startup-cost.rs` (4 ≈ 8 there, and 4 leaves CPU to the rest of the machine).
static WARM_UP_THREADS: AtomicUsize = AtomicUsize::new(DEFAULT_WARM_UP_THREADS);
const DEFAULT_WARM_UP_THREADS: usize = 4;
/// Measured cost of creating one warm-up thread, in [`compile_cost`] units (≈ µs): 1.0–1.3 ms for 5 threads.
const THREAD_SPAWN_COST: usize = 250;
/// Measured cost of the first-bucket exclusion sets (candidates ≤ 64 code points), in [`compile_cost`] units.
const REFERENCE_SET_COST: usize = 1000;
const IDENTIFIER_SET_COST: usize = 400;

/// Estimated compile cost of a pattern: the sum of the upper bounds of its `{n,m}` (the NFA grows with them, contract
/// §10) plus its length; ≈ µs of compile time within 2×.
fn compile_cost(pattern: &str) -> usize {
    let mut cost = pattern.len();
    for part in pattern.split('{').skip(1) {
        let inner = part.split('}').next().unwrap_or("");
        let max = inner.rsplit(',').next().unwrap_or("");
        cost = cost.saturating_add(max.parse::<usize>().unwrap_or(0));
    }
    cost
}

/// How many threads should compile at once (the scanning thread included) for `work` units: one more thread pays
/// off while the time it saves, `work / (k(k+1))`, exceeds the cost of creating it.
fn warm_up_width(work: usize, cap: usize) -> usize {
    let mut k = 1usize;
    while k < cap && work > THREAD_SPAWN_COST.saturating_mul(k).saturating_mul(k + 1) {
        k += 1;
    }
    k
}

enum Task {
    Rule(&'static rules::Rule),
    Exclusions(&'static rules::ExclusionList),
}

impl Task {
    fn run(&self) {
        match self {
            Task::Rule(r) => {
                let _ = r.regex();
            }
            Task::Exclusions(e) => e.warm(),
        }
    }
}

/// What the input will need: the rules whose literal occurs in it (raw or lower-cased: the same pre-filter the scan
/// uses), not yet compiled, plus the first-bucket set of each exclusion list one of them uses; most expensive first.
fn warm_up_tasks(cat: &'static rules::Catalog, text: &str) -> Vec<(usize, Task)> {
    let lower = text.to_lowercase();
    let triggered: Vec<&'static rules::Rule> =
        cat.rules.iter().filter(|r| !r.is_compiled() && r.may_match(text, &lower)).collect();
    if triggered.is_empty() {
        return Vec::new();
    }
    let mut todo: Vec<(usize, Task)> = triggered.iter().map(|r| (compile_cost(&r.pattern), Task::Rule(r))).collect();
    if triggered.iter().any(|r| r.reference_exclusions) {
        todo.push((REFERENCE_SET_COST, Task::Exclusions(&cat.reference_exclusions)));
    }
    if triggered.iter().any(|r| r.identifier_exclusions || r.entropy_filter) {
        todo.push((IDENTIFIER_SET_COST, Task::Exclusions(&cat.identifier_exclusions)));
    }
    todo.sort_by_key(|(c, _)| std::cmp::Reverse(*c));
    todo
}

/// Compile warm-up (the hook is one process per event, so every regex it needs is compiled in that process): when the
/// estimated work pays for it ([`warm_up_width`]), up to `WARM_UP_THREADS − 1` detached threads compile the tasks of
/// [`warm_up_tasks`], most expensive first, while this thread goes straight to the scan. The results go to the
/// `OnceLock`s: the scan blocks on a regex only while a worker is still building it, or builds it itself if no worker
/// took it yet, so the scan and its results are unchanged. Little work (most real events: one cheap rule) stays on
/// demand. The catalog is `'static`; a thread that cannot be spawned just leaves its share to the scan; a worker still
/// running when the process exits (a set no candidate needed) is simply dropped.
fn precompile(cat: &'static rules::Catalog, text: &str) {
    let cap = WARM_UP_THREADS.load(Ordering::Relaxed);
    if cap < 2 {
        return;
    }
    let todo = warm_up_tasks(cat, text);
    let work = todo.iter().fold(0usize, |a, (c, _)| a.saturating_add(*c));
    let cpus = std::thread::available_parallelism().map_or(1, std::num::NonZeroUsize::get);
    let workers = warm_up_width(work, cap.min(cpus)).saturating_sub(1).min(todo.len());
    if workers == 0 {
        return;
    }
    let queue = std::sync::Arc::new((todo, AtomicUsize::new(0)));
    for _ in 0..workers {
        let q = std::sync::Arc::clone(&queue);
        let spawned = std::thread::Builder::new().spawn(move || {
            while let Some((_, task)) = q.0.get(q.1.fetch_add(1, Ordering::Relaxed)) {
                task.run();
            }
        });
        if spawned.is_err() {
            break;
        }
    }
}

/// Runs `f` with the catalog, the known secrets and the deadline; maps every failure to a fail-closed result.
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
        .map(|k| engine::Known { value: k.value.clone(), kind: k.kind.clone(), extra: false })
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

/// Política do aquecimento (bench de partida, `examples/startup-cost.rs`): no máximo `threads` threads compilando ao
/// mesmo tempo, a da varredura incluída; 0 ou 1 = sem aquecimento (tudo sob demanda). Nunca é lida de variável de
/// ambiente; o hook usa o padrão.
#[doc(hidden)]
pub fn set_warm_up_threads(threads: usize) {
    WARM_UP_THREADS.store(threads, Ordering::Relaxed);
}

/// Aquece o que o texto aciona com a política atual e espera terminar; devolve o tempo gasto (bench de partida).
#[doc(hidden)]
pub fn warm_up(text: &str) -> Duration {
    let t = Instant::now();
    if let Some(cat) = catalog() {
        let todo = warm_up_tasks(cat, text);
        precompile(cat, text);
        // Blocks on what the workers are building and builds the rest here.
        for (_, task) in &todo {
            task.run();
        }
    }
    t.elapsed()
}
