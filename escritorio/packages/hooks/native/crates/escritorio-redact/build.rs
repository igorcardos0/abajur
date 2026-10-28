//! Build of the `redact` engine (O1-BE-02b.2): finds the shared rules file, validates it strictly (same schema as the
//! zod `RedactRulesFileSchema` + regex subset + "compiles and never matches empty"), computes the canonical form and
//! `REDACT_VERSION`, and copies the validated file to `OUT_DIR` for `include_str!`. An invalid file FAILS the build.
//!
//! Lookup order (docs/techlead/tarefas/O1-BE-02b.2-backend-dados-cache.md, deliverable 1):
//! 1. `ESCRITORIO_REDACT_RULES` (absolute path; only with the `test-rules` feature, SEC-029);
//! 2. `packages/core/redact/rules.json` (production, source `core`);
//! 3. (no fallback: a missing production catalog fails the build, SEC-029)

#[path = "src/schema.rs"]
mod schema;
#[path = "src/sha256.rs"]
mod sha256;

use std::path::{Path, PathBuf};

fn fail(msg: &str) -> ! {
    // A build script that panics fails the build with the message: that is the intent here.
    panic!("escritorio-redact: {msg}");
}

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap_or_else(|_| fail("sem CARGO_MANIFEST_DIR")));
    // crates/escritorio-redact -> crates -> native -> hooks -> packages -> <repo root>
    let root = manifest.ancestors().nth(5).map(Path::to_path_buf).unwrap_or_else(|| fail("raiz do repo não encontrada"));
    let core = root.join("packages").join("core").join("redact").join("rules.json");

    println!("cargo::rerun-if-env-changed=ESCRITORIO_REDACT_RULES");
    println!("cargo::rerun-if-changed={}", core.display());
    println!("cargo::rerun-if-changed=src/schema.rs");
    println!("cargo::rerun-if-changed=src/sha256.rs");
    println!("cargo::rustc-check-cfg=cfg(redact_catalog_v0)");

    // SEC-029 (SR-138, SR-067): o catálogo de produção é obrigatório; não há mais o exemplo v0 como reserva. A variável
    // `ESCRITORIO_REDACT_RULES` só vale com a feature `test-rules` (CARGO_FEATURE_TEST_RULES); fora dela é ignorada com
    // aviso, para um ambiente de build não conseguir trocar as regras do binário.
    let test_rules = std::env::var_os("CARGO_FEATURE_TEST_RULES").is_some();
    let (path, source) = match std::env::var_os("ESCRITORIO_REDACT_RULES").filter(|p| !p.is_empty()) {
        Some(p) if test_rules => {
            let p = PathBuf::from(p);
            if !p.is_absolute() {
                fail("ESCRITORIO_REDACT_RULES precisa ser um caminho absoluto");
            }
            println!("cargo::rerun-if-changed={}", p.display());
            (p, "env")
        }
        Some(_) => {
            println!("cargo::warning=ESCRITORIO_REDACT_RULES ignorada: só vale com a feature `test-rules` (SEC-029)");
            (core, "core")
        }
        None => (core, "core"),
    };
    if !path.is_file() {
        fail(&format!(
            "arquivo de regras ausente: {} (o catálogo de produção packages/core/redact/rules.json é obrigatório; SEC-029)",
            path.display()
        ));
    }

    let text = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| fail(&format!("não consegui ler {}: {e}", path.display())));
    let value: serde_json::Value = serde_json::from_str(&text)
        .unwrap_or_else(|e| fail(&format!("{} não é JSON válido: {e}", path.display())));

    let mut issues = schema::validate(&value);
    if issues.is_empty() {
        issues = schema::compile_issues(&value);
    }
    if !issues.is_empty() {
        for i in &issues {
            println!("cargo::warning=regras inválidas: {i}");
        }
        fail(&format!("arquivo de regras inválido ({} problema(s)): {}\n{}", issues.len(), path.display(), issues.join("\n")));
    }

    // Canonical form (contract §8): serde_json without `preserve_order` keeps objects in a BTreeMap (keys sorted by
    // byte = UTF-16 order for ASCII keys), compact, integers only, strings escaped like JSON.stringify.
    let canonical = serde_json::to_string(&value).unwrap_or_else(|e| fail(&format!("forma canônica: {e}")));
    let sha = sha256::sha256_hex(canonical.as_bytes());
    let catalog = value.get("catalog_version").and_then(|v| v.as_str()).unwrap_or_else(|| fail("catalog_version"));
    let version = format!("{catalog}+{}", sha.get(..12).unwrap_or_else(|| fail("sha256")));
    let max_input = value
        .get("fail_closed")
        .and_then(|f| f.get("max_input_bytes"))
        .and_then(serde_json::Value::as_u64)
        .unwrap_or_else(|| fail("fail_closed.max_input_bytes"));

    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap_or_else(|_| fail("sem OUT_DIR")));
    std::fs::write(out.join("rules.json"), &canonical).unwrap_or_else(|e| fail(&format!("gravar rules.json: {e}")));
    // Runtime copy: the same file without the test vectors and descriptions (half the bytes to parse at start-up;
    // the engine never reads them). The version always hashes the full canonical form above.
    let mut runtime = value.clone();
    for list in ["rules", "identifier_exclusions", "reference_exclusions"] {
        if let Some(items) = runtime.get_mut(list).and_then(serde_json::Value::as_array_mut) {
            for item in items.iter_mut().filter_map(serde_json::Value::as_object_mut) {
                item.remove("tests");
                item.remove("description");
            }
        }
    }
    let runtime = serde_json::to_string(&runtime).unwrap_or_else(|e| fail(&format!("cópia de runtime: {e}")));
    std::fs::write(out.join("rules.runtime.json"), runtime).unwrap_or_else(|e| fail(&format!("gravar rules.runtime.json: {e}")));
    let meta = format!(
        "/// Bytes of the validated rules file in canonical form (what `REDACT_VERSION` hashes).\n\
         pub const RULES_JSON: &str = include_str!(concat!(env!(\"OUT_DIR\"), \"/rules.json\"));\n\
         /// The same rules without `tests` and `description` (what the engine parses at start-up).\n\
         pub const RULES_RUNTIME_JSON: &str = include_str!(concat!(env!(\"OUT_DIR\"), \"/rules.runtime.json\"));\n\
         /// `catalog_version` of the rules file.\n\
         pub const CATALOG_VERSION: &str = {catalog:?};\n\
         /// SHA-256 (hex) of the canonical form.\n\
         pub const RULES_SHA256: &str = {sha:?};\n\
         /// `fail_closed.max_input_bytes`: larger inputs fail closed with `TooLarge` (SR-061).\n\
         pub const MAX_INPUT_BYTES: usize = {max_input};\n"
    );
    std::fs::write(out.join("meta.rs"), meta).unwrap_or_else(|e| fail(&format!("gravar meta.rs: {e}")));

    if catalog.starts_with("0.") {
        println!("cargo::rustc-cfg=redact_catalog_v0");
    }
    println!("cargo::rustc-env=ESCRITORIO_REDACT_VERSION={version}");
    println!("cargo::rustc-env=ESCRITORIO_REDACT_RULES_SOURCE={source}");
}
