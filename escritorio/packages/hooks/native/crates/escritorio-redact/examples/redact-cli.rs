//! Comparator binary (O1-BE-02b.2, contract §9 item 5): reads JSONL from stdin and writes JSONL to stdout.
//!
//! Input line:  `{"id": "P-001", "mode": "text", "input": "<string>"}` or `{"id": …, "mode": "event", "input": <JSON>}`
//! Output line: `{"id": …, "mode": …, "output": <string | JSON>}` or `{"id": …, "mode": …, "error": "<reason>"}`
//!
//! `redact-cli --info` prints `{"redact_version", "catalog_version", "rules_sha256", "rules_source"}`.
//! Budget per entry: 10 s (the comparator measures equality, not speed). Used by packages/hooks/scripts/redact-compare.mjs.

use serde_json::{Map, Value, json};
use std::io::{BufRead, Write};
use std::time::Duration;

const BUDGET: Duration = Duration::from_secs(10);

fn main() {
    if std::env::args().any(|a| a == "--info") {
        println!(
            "{}",
            json!({
                "redact_version": escritorio_redact::REDACT_VERSION,
                "catalog_version": escritorio_redact::CATALOG_VERSION,
                "rules_sha256": escritorio_redact::RULES_SHA256,
                "rules_source": escritorio_redact::RULES_SOURCE,
            })
        );
        return;
    }
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = std::io::BufWriter::new(stdout.lock());
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let mut res = Map::new();
        match serde_json::from_str::<Value>(&line) {
            Ok(entry) => {
                let id = entry.get("id").cloned().unwrap_or(Value::Null);
                let mode = entry.get("mode").and_then(Value::as_str).unwrap_or("text").to_owned();
                let input = entry.get("input").cloned().unwrap_or(Value::Null);
                res.insert("id".to_owned(), id);
                res.insert("mode".to_owned(), Value::String(mode.clone()));
                let result = if mode == "event" {
                    escritorio_redact::redact_event(input, BUDGET)
                } else {
                    escritorio_redact::redact_text(input.as_str().unwrap_or(""), BUDGET).map(Value::String)
                };
                match result {
                    Ok(v) => res.insert("output".to_owned(), v),
                    Err(f) => res.insert("error".to_owned(), Value::String(f.reason.as_str().to_owned())),
                };
            }
            Err(_) => {
                res.insert("error".to_owned(), Value::String("invalid_input_line".to_owned()));
            }
        }
        if writeln!(out, "{}", Value::Object(res)).is_err() {
            break;
        }
    }
    let _ = out.flush();
}
