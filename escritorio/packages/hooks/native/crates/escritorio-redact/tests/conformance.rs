//! Conformance with the TS engine (REC-06, contract §9 item 5): `packages/core/src/redact/__fixtures__/conformidade.jsonl`
//! holds synthetic inputs and the exact `redactText` output of `packages/core/src/redact` (regenerated there with
//! `REDACT_WRITE_CONFORMANCE=1`). The first line is `{"meta":true,"redact_version":…,"casos":N}`: the vectors must
//! be of the SAME rules file as this build (else the failure says so, instead of hundreds of byte diffs), and
//! `redact_text(input)` must equal `output` byte for byte in every case. `borda:surrogate_solto` (a lone surrogate)
//! cannot be a Rust `String`: serde_json refuses the line, and the hook fails closed on such a payload — it is the
//! only case allowed to be skipped. Failure messages carry ids only, never values.
//!
//! Run: `cargo test -j 4 --release -p escritorio-redact --test conformance -- --nocapture`.

use serde_json::Value;
use std::path::PathBuf;
use std::time::Duration;

const BUDGET: Duration = Duration::from_secs(10);
/// The only vector a Rust `String` cannot represent.
const UNREPRESENTABLE: &[&str] = &["borda:surrogate_solto"];

fn vectors_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(5)
        .map(PathBuf::from)
        .unwrap_or_default()
        .join("packages/core/src/redact/__fixtures__/conformidade.jsonl")
}

#[test]
fn conformance_vectors_equal_the_ts_engine_byte_for_byte() {
    let path = vectors_path();
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("vetores de conformidade ausentes ({e})"));
    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let meta: Value = lines
        .next()
        .and_then(|l| serde_json::from_str(l).ok())
        .unwrap_or_else(|| panic!("conformidade.jsonl: primeira linha não é JSON"));
    assert_eq!(meta["meta"], Value::Bool(true), "conformidade.jsonl: primeira linha deve ser a linha meta");
    let version = meta["redact_version"].as_str().unwrap_or("");
    assert_eq!(
        version,
        escritorio_redact::REDACT_VERSION,
        "vetores de outra versão das regras: conformidade.jsonl é {version}, este build é {} \
         (regenere os vetores no packages/core ou recompile com o rules.json certo)",
        escritorio_redact::REDACT_VERSION
    );
    let declared = meta["casos"].as_u64().unwrap_or(0);
    let mut total = 0u64;
    let mut skipped: Vec<String> = Vec::new();
    let mut differ: Vec<String> = Vec::new();
    for (n, line) in lines.enumerate() {
        total += 1;
        let Ok(case) = serde_json::from_str::<Value>(line) else {
            // Only a lone surrogate makes a valid JSONL line unreadable by serde_json; its id comes from the raw line.
            let id = line.split("\"id\":\"").nth(1).and_then(|r| r.split('"').next()).unwrap_or("?").to_owned();
            assert!(UNREPRESENTABLE.contains(&id.as_str()), "linha {} ({id}) ilegível", n + 2);
            skipped.push(id);
            continue;
        };
        let id = case["id"].as_str().unwrap_or("?").to_owned();
        let (Some(input), Some(expected)) = (case["input"].as_str(), case["output"].as_str()) else {
            panic!("{id}: sem input/output");
        };
        match escritorio_redact::redact_text(input, BUDGET) {
            Ok(out) if out == expected => {}
            Ok(_) => differ.push(id),
            Err(f) => differ.push(format!("{id} (falha fechada {})", f.reason.as_str())),
        }
    }
    println!(
        "conformidade {}: {}/{} iguais byte a byte · fora (não representável): {:?} · divergentes: {:?}",
        escritorio_redact::REDACT_VERSION,
        total - skipped.len() as u64 - differ.len() as u64,
        total - skipped.len() as u64,
        skipped,
        differ
    );
    assert_eq!(total, declared, "a linha meta declara {declared} casos e o arquivo tem {total}");
    assert!(differ.is_empty(), "{} vetor(es) divergem do TS: {differ:?}", differ.len());
}
