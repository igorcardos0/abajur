//! O0-BE-01.3 — Rust side of the redact rules compatibility proof.
//!
//! Usage:
//!   redact-compat <rules.json> <probes.json>   -> JSON on stdout: canonical form + every match of every pattern
//!   redact-compat --compile <rules.json> [N]    -> one JSON line: time to parse the file and compile the catalog
//!                                                  (individual regexes and a RegexSet), N = catalog replication
//!
//! The Node comparator (compare.mjs) runs the same patterns with JS `RegExp` (flags `gu` + `i`) over the same inputs
//! and compares the matched substrings (whole match and every named group). Offsets are not compared: Rust works on
//! UTF-8 bytes and JS on UTF-16 code units.

use regex::{Regex, RegexBuilder, RegexSetBuilder};
use serde_json::{Map, Value};
use std::process::ExitCode;
use std::time::Instant;

struct Pattern {
    id: String,
    pattern: String,
    case_insensitive: bool,
    inputs: Vec<String>,
}

fn str_list(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_owned)).collect())
        .unwrap_or_default()
}

fn patterns(rules: &Value) -> Vec<Pattern> {
    let mut out = Vec::new();
    for r in rules["rules"].as_array().into_iter().flatten() {
        let tests = &r["tests"];
        let mut inputs: Vec<String> = tests["positive"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|p| p["input"].as_str().map(str::to_owned))
            .collect();
        inputs.extend(str_list(tests.get("negative")));
        out.push(Pattern {
            id: format!("rule:{}", r["id"].as_str().unwrap_or("?")),
            pattern: r["pattern"].as_str().unwrap_or("").to_owned(),
            case_insensitive: r["case_insensitive"].as_bool().unwrap_or(false),
            inputs,
        });
    }
    for (list, prefix) in [("identifier_exclusions", "identifier"), ("reference_exclusions", "reference")] {
        for e in rules[list].as_array().into_iter().flatten() {
            let mut inputs = str_list(e["tests"].get("match"));
            inputs.extend(str_list(e["tests"].get("no_match")));
            out.push(Pattern {
                id: format!("{}:{}", prefix, e["id"].as_str().unwrap_or("?")),
                pattern: e["pattern"].as_str().unwrap_or("").to_owned(),
                case_insensitive: false,
                inputs,
            });
        }
    }
    out
}

/// Size limit used for the RegexSet measurement (the crate default is 10 MiB).
const SET_SIZE_LIMIT: usize = 256 * 1024 * 1024;

fn compile(p: &str, ci: bool) -> Result<Regex, String> {
    RegexBuilder::new(p).case_insensitive(ci).build().map_err(|e| e.to_string())
}

fn matches(re: &Regex, input: &str) -> Value {
    let names: Vec<&str> = re.capture_names().flatten().collect();
    let mut list = Vec::new();
    for caps in re.captures_iter(input) {
        let mut groups = Map::new();
        for name in &names {
            let v = caps.name(name).map_or(Value::Null, |m| Value::String(m.as_str().to_owned()));
            groups.insert((*name).to_owned(), v);
        }
        let mut m = Map::new();
        m.insert("full".to_owned(), Value::String(caps.get(0).map_or("", |x| x.as_str()).to_owned()));
        m.insert("groups".to_owned(), Value::Object(groups));
        list.push(Value::Object(m));
    }
    Value::Array(list)
}

fn run(rules_path: &str, probes_path: &str) -> Result<Value, String> {
    let text = std::fs::read_to_string(rules_path).map_err(|e| format!("read rules: {e}"))?;
    let rules: Value = serde_json::from_str(&text).map_err(|e| format!("parse rules: {e}"))?;
    let probes_text = std::fs::read_to_string(probes_path).map_err(|e| format!("read probes: {e}"))?;
    let probes: Vec<String> = serde_json::from_str::<Value>(&probes_text)
        .map_err(|e| format!("parse probes: {e}"))
        .map(|v| str_list(Some(&v)))?;

    let mut results = Vec::new();
    for p in patterns(&rules) {
        let mut entry = Map::new();
        entry.insert("id".to_owned(), Value::String(p.id.clone()));
        match compile(&p.pattern, p.case_insensitive) {
            Err(e) => {
                entry.insert("error".to_owned(), Value::String(e));
            }
            Ok(re) => {
                let vectors: Vec<Value> = p.inputs.iter().map(|i| matches(&re, i)).collect();
                let probe_results: Vec<Value> = probes.iter().map(|i| matches(&re, i)).collect();
                entry.insert("vectors".to_owned(), Value::Array(vectors));
                entry.insert("probes".to_owned(), Value::Array(probe_results));
            }
        }
        results.push(Value::Object(entry));
    }
    let mut out = Map::new();
    // serde_json without `preserve_order` keeps object keys in a BTreeMap: sorted, compact => canonical form.
    out.insert("canonical".to_owned(), Value::String(serde_json::to_string(&rules).map_err(|e| e.to_string())?));
    out.insert("results".to_owned(), Value::Array(results));
    Ok(Value::Object(out))
}

/// Cost of starting the hook with the catalog: parse + compile every rule (individually and as a RegexSet).
fn compile_cost(rules_path: &str, replicate: usize) -> Result<Value, String> {
    let t0 = Instant::now();
    let text = std::fs::read_to_string(rules_path).map_err(|e| format!("read rules: {e}"))?;
    let rules: Value = serde_json::from_str(&text).map_err(|e| format!("parse rules: {e}"))?;
    let parsed_us = t0.elapsed().as_micros();
    let list: Vec<(String, bool)> = rules["rules"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|r| (r["pattern"].as_str().unwrap_or("").to_owned(), r["case_insensitive"].as_bool().unwrap_or(false)))
        .collect();
    let all: Vec<(String, bool)> = (0..replicate).flat_map(|_| list.iter().cloned()).collect();

    let t1 = Instant::now();
    let mut compiled = Vec::with_capacity(all.len());
    let mut per_pattern = Vec::with_capacity(list.len());
    for (i, (p, ci)) in all.iter().enumerate() {
        let tp = Instant::now();
        compiled.push(compile(p, *ci)?);
        if i < list.len() {
            per_pattern.push(Value::from(tp.elapsed().as_micros() as u64));
        }
    }
    let individual_us = t1.elapsed().as_micros();

    // A RegexSet takes one case-insensitivity setting: prefix `(?i)` per pattern here (the file keeps it a field).
    let t2 = Instant::now();
    let set_patterns: Vec<String> =
        all.iter().map(|(p, ci)| if *ci { format!("(?i:{p})") } else { p.clone() }).collect();
    // The default size limit (10 MiB) is not enough for the whole catalog in one set: raised here and reported.
    let set = RegexSetBuilder::new(&set_patterns)
        .size_limit(SET_SIZE_LIMIT)
        .build()
        .map_err(|e| e.to_string())?;
    let set_us = t2.elapsed().as_micros();

    let mut m = Map::new();
    m.insert("patterns".to_owned(), Value::from(all.len()));
    m.insert("parse_us".to_owned(), Value::from(parsed_us as u64));
    m.insert("compile_individual_us".to_owned(), Value::from(individual_us as u64));
    m.insert("compile_set_us".to_owned(), Value::from(set_us as u64));
    m.insert("total_us".to_owned(), Value::from(t0.elapsed().as_micros() as u64));
    m.insert("set_len".to_owned(), Value::from(set.len()));
    m.insert("per_pattern_us".to_owned(), Value::Array(per_pattern));
    Ok(Value::Object(m))
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.as_slice() {
        [flag, rules] if flag == "--compile" => compile_cost(rules, 1),
        [flag, rules, n] if flag == "--compile" => compile_cost(rules, n.parse().unwrap_or(1)),
        [rules, probes] => run(rules, probes),
        _ => Err("usage: redact-compat <rules.json> <probes.json> | --compile <rules.json> [N]".to_owned()),
    };
    match result {
        Ok(v) => {
            println!("{v}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("redact-compat: {e}");
            ExitCode::FAILURE
        }
    }
}
