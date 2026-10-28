//! Corpus test (SR-068, SR-072): reads docs/seguranca/corpus-segredos.md as its §1 says (the block between the lines
//! that are ONLY `<!-- corpus:begin -->` / `<!-- corpus:end -->`, one `jsonl` fence, one case per non-empty line) plus
//! the regression cases of `packages/core/src/redact/__fixtures__/regressao.jsonl` (same fields: `entrada`,
//! `mascarar`, `preservar`; the TS `corpus.test.ts` measures the same union) and measures the 5 metrics through the
//! public API. Prints the metrics and the ids (never values) of the cases that failed.
//! Run: `cargo test --release -p escritorio-redact --test corpus -- --nocapture`.

use serde_json::Value;
use std::path::PathBuf;
use std::time::Duration;

const BUDGET: Duration = Duration::from_secs(10);
/// Identifier categories: 0 false positives allowed (SR-068).
const IDENTIFIER_CATEGORIES: [&str; 8] =
    ["commit_hash", "uuid_", "ulid", "sha256_arquivo", "integrity_sha512", "id_estrutural", "digest_imagem", "marcador_redact"];
const STRUCTURAL: [&str; 3] = ["session_id", "hook_event_name", "tool_name"];

struct Case {
    id: String,
    positive: bool,
    category: String,
    context: String,
    input: String,
    mask: Vec<String>,
    keep: Vec<String>,
}

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).ancestors().nth(5).map(PathBuf::from).unwrap_or_default()
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|s| s.as_str().map(str::to_owned)).collect()
}

fn case(v: &Value) -> Case {
    Case {
        id: v["id"].as_str().unwrap_or("?").to_owned(),
        positive: v["polaridade"] == "positivo",
        category: v["categoria"].as_str().unwrap_or("").to_owned(),
        context: v["contexto"].as_str().unwrap_or("").to_owned(),
        input: v["entrada"].as_str().unwrap_or("").to_owned(),
        mask: strings(&v["mascarar"]),
        keep: strings(&v["preservar"]),
    }
}

/// `regressao.jsonl`: one case per non-empty line.
fn regression() -> Vec<Case> {
    let path = root().join("packages/core/src/redact/__fixtures__/regressao.jsonl");
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("regressao.jsonl: {e}"));
    text.lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| case(&serde_json::from_str(l).unwrap_or_else(|e| panic!("linha da regressão inválida: {e}"))))
        .collect()
}

fn corpus() -> Vec<Case> {
    let md = std::fs::read_to_string(root().join("docs/seguranca/corpus-segredos.md")).unwrap_or_else(|e| panic!("corpus: {e}"));
    let mut inside = false;
    let mut block = String::new();
    for line in md.lines() {
        let l = line.trim_end_matches('\r');
        if l == "<!-- corpus:begin -->" {
            inside = true;
        } else if l == "<!-- corpus:end -->" {
            inside = false;
        } else if inside {
            block.push_str(l);
            block.push('\n');
        }
    }
    let start = block.find("```jsonl").map(|i| i + 8).unwrap_or_else(|| panic!("bloco jsonl ausente"));
    let end = block.rfind("```").unwrap_or(block.len());
    block[start..end]
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| case(&serde_json::from_str(l).unwrap_or_else(|e| panic!("linha do corpus inválida: {e}"))))
        .collect()
}

struct Metrics {
    pieces: usize,
    pieces_gone: usize,
    recall_fail: Vec<String>,
    negatives: usize,
    fp: Vec<String>,
    fp_identifier: Vec<String>,
    positives: usize,
    preserved: usize,
    preserve_fail: Vec<String>,
    idem_fail: Vec<String>,
    json_cases: usize,
    json_fail: Vec<String>,
    /// json cases whose event failed closed (checked as the fail-closed payload).
    json_closed: Vec<String>,
}

fn measure() -> Metrics {
    let mut cases = corpus();
    assert_eq!(cases.len(), 135, "o corpus tem 135 casos (98 positivos, 37 negativos)");
    let reg = regression();
    assert!(!reg.is_empty(), "regressao.jsonl vazio");
    let reg_len = reg.len();
    cases.extend(reg);
    let mut m = Metrics {
        pieces: 0,
        pieces_gone: 0,
        recall_fail: vec![],
        negatives: 0,
        fp: vec![],
        fp_identifier: vec![],
        positives: 0,
        preserved: 0,
        preserve_fail: vec![],
        idem_fail: vec![],
        json_cases: 0,
        json_fail: vec![],
        json_closed: vec![],
    };
    for c in &cases {
        let out = escritorio_redact::redact_text(&c.input, BUDGET).unwrap_or_else(|f| panic!("{}: falha fechada {f:?}", c.id));
        if c.positive {
            m.positives += 1;
            let mut all_gone = true;
            for piece in &c.mask {
                m.pieces += 1;
                if out.contains(piece.as_str()) {
                    all_gone = false;
                } else {
                    m.pieces_gone += 1;
                }
            }
            if !all_gone {
                m.recall_fail.push(format!("{} ({})", c.id, c.category));
            }
            if c.keep.iter().all(|p| out.contains(p.as_str())) {
                m.preserved += 1;
            } else {
                m.preserve_fail.push(format!("{} ({})", c.id, c.category));
            }
        } else {
            m.negatives += 1;
            if !out.contains(c.input.as_str()) {
                m.fp.push(format!("{} ({})", c.id, c.category));
                if IDENTIFIER_CATEGORIES.iter().any(|p| c.category.starts_with(p)) {
                    m.fp_identifier.push(c.id.clone());
                }
            }
        }
        let again = escritorio_redact::redact_text(&out, BUDGET).unwrap_or_default();
        if again != out {
            m.idem_fail.push(c.id.clone());
        }
        if c.context == "json" || c.context == "json_escapado" {
            m.json_cases += 1;
            let input: Value = serde_json::from_str(&c.input).unwrap_or_else(|e| panic!("{}: entrada não é JSON: {e}", c.id));
            // A fail closed event is what the hook writes (`fail_closed_payload`), the same object the TS
            // `redactEvent` returns: it is checked like any other output (no snippet, valid JSON, structural fields),
            // as the TS corpus test does (CORR-04: P-R037 fails closed on purpose).
            let ev = match escritorio_redact::redact_event(input.clone(), BUDGET) {
                Ok(ev) => ev,
                Err(f) => {
                    m.json_closed.push(c.id.clone());
                    escritorio_redact::fail_closed_payload(&f)
                }
            };
            let text = serde_json::to_string(&ev).unwrap_or_default();
            if c.mask.iter().any(|p| text.contains(p.as_str())) {
                m.json_fail.push(format!("{}: trecho no evento", c.id));
            }
            if serde_json::from_str::<Value>(&text).is_err() {
                m.json_fail.push(format!("{}: JSON inválido", c.id));
            }
            for k in STRUCTURAL {
                if input.get(k).is_some() && input.get(k) != ev.get(k) {
                    m.json_fail.push(format!("{}: campo {k} alterado", c.id));
                }
            }
            let ev2 = escritorio_redact::redact_event(ev.clone(), BUDGET).ok();
            if ev2.as_ref() != Some(&ev) {
                m.json_fail.push(format!("{}: redact_event não idempotente", c.id));
            }
        }
    }
    let pct = |a: usize, b: usize| if b == 0 { 100.0 } else { 100.0 * a as f64 / b as f64 };
    println!(
        "catálogo: {} ({}) · REDACT_VERSION {} · casos: corpus 135 + regressão {reg_len}",
        escritorio_redact::CATALOG_VERSION,
        escritorio_redact::RULES_SOURCE,
        escritorio_redact::REDACT_VERSION
    );
    println!("1. recall por trecho: {}/{} = {:.2} % (meta ≥ 99 %) · falharam: {:?}", m.pieces_gone, m.pieces, pct(m.pieces_gone, m.pieces), m.recall_fail);
    println!(
        "2. falso positivo: {}/{} = {:.2} % (meta ≤ 3 %) · em identificadores: {} (meta 0) · casos: {:?}",
        m.fp.len(),
        m.negatives,
        pct(m.fp.len(), m.negatives),
        m.fp_identifier.len(),
        m.fp
    );
    println!("3. preservação: {}/{} = {:.2} % (meta ≥ 95 %) · falharam: {:?}", m.preserved, m.positives, pct(m.preserved, m.positives), m.preserve_fail);
    println!("4. idempotência: {}/{} (meta 100 %) · falharam: {:?}", cases.len() - m.idem_fail.len(), cases.len(), m.idem_fail);
    println!(
        "5. redact_event nos contextos json/json_escapado: {}/{} válidos, sem trecho, campos estruturais intactos (meta 100 %) · falharam: {:?}",
        m.json_cases - m.json_fail.len().min(m.json_cases),
        m.json_cases,
        m.json_fail
    );
    println!("   falha fechada (payload de falha, sem trecho): {:?}", m.json_closed);
    m
}

#[test]
fn corpus_metrics_fp_preservation_idempotence_json() {
    let m = measure();
    assert!(m.fp.len() * 100 <= 3 * m.negatives, "falso positivo acima de 3 %");
    assert!(m.fp_identifier.is_empty(), "falso positivo em identificador");
    assert!(m.preserved * 100 >= 95 * m.positives, "preservação abaixo de 95 %");
    assert!(m.idem_fail.is_empty(), "idempotência abaixo de 100 %");
    assert!(m.json_fail.is_empty(), "redact_event: JSON inválido, trecho vazado ou campo estrutural alterado");
}

/// Recall ≥ 99 % needs the production catalog: with the v0 example (no Stripe/Google/GitLab…) this test is ignored
/// and the real metric is printed by the test above.
#[test]
#[cfg_attr(redact_catalog_v0, ignore = "catálogo v0 de exemplo: recall < 99 % por falta de regras (ver relatório)")]
fn corpus_recall_at_least_99() {
    let m = measure();
    assert!(m.pieces_gone * 100 >= 99 * m.pieces, "recall por trecho abaixo de 99 %: {:?}", m.recall_fail);
}
