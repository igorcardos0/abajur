//! Start-up cost of the `redact` in the hook (contract §10 item 6, SR-005): the hook is ONE process per event, so
//! each measurement is a fresh process that parses the payload (not counted), then times `redact_event` — which
//! includes parsing the embedded catalog, the compile warm-up of the triggered rules and exclusion sets (crate default
//! policy) and the masking.
//!
//!   cargo run --release -j 4 -p escritorio-redact --example startup-cost -- [runs] [--sem-politica]   (default 20)
//!
//! Sets: the 37 real hook payloads of the spike (tests/fixtures/spike/payloads/hooks/*.json); the synthetic payload
//! of the hooks bench that triggers rules (`observe-rules` of packages/hooks/bench/hooks-bench.mjs, same strings);
//! and a 64 KiB `PostToolUse` (Read of a source file with a few synthetic secrets). Prints p50/p95 of the internal
//! time and of the whole process (wall), and a no-op process as the floor. Then the warm-up policy: `observe-rules` and
//! the 64 KiB payload with the warm-up off (everything compiles on demand in the scan), at most 4 threads (the default)
//! and at most 8, interleaved run by run (`--sem-politica` skips it). A serial warm-up is the same work as on demand,
//! only earlier, and lost in the measurements (report O1-BE-02b.2), so it is not a mode.

use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

/// `threads`: `None` = the crate default; `Some(n)` = `set_warm_up_threads(n)` (0/1 off, n = at most n threads
/// compiling at once, the scanning one included).
fn child(path: &Path, threads: Option<usize>) {
    if let Some(n) = threads {
        escritorio_redact::set_warm_up_threads(n);
    }
    let text = std::fs::read_to_string(path).unwrap_or_default();
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    let t = Instant::now();
    let r = escritorio_redact::redact_event(v, Duration::from_secs(5));
    let us = t.elapsed().as_micros();
    let s = escritorio_redact::stats();
    println!("{}", json!({ "us": us as u64, "ok": r.is_ok(), "compiled": s.compiled_rules }));
}

/// Child process without a console window (docs/techlead/tarefas/_regras-paralelo.md §4.1).
fn hidden(exe: &Path) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}

fn pct(v: &mut [u64], p: usize) -> u64 {
    v.sort_unstable();
    let i = (p * v.len()).div_ceil(100).saturating_sub(1);
    v.get(i).copied().unwrap_or(0)
}

#[derive(Default)]
struct Samples {
    internal: Vec<u64>,
    wall: Vec<u64>,
    compiled: Vec<u64>,
}

impl Samples {
    fn line(&mut self) -> String {
        format!(
            "redact interno p50 {} / p95 {} / máx {} µs · processo p50 {} / p95 {} µs · regras compiladas p50 {} / máx {}",
            pct(&mut self.internal, 50),
            pct(&mut self.internal, 95),
            self.internal.iter().max().copied().unwrap_or(0),
            pct(&mut self.wall, 50),
            pct(&mut self.wall, 95),
            pct(&mut self.compiled, 50),
            self.compiled.iter().max().copied().unwrap_or(0)
        )
    }
}

fn one(exe: &Path, file: &Path, threads: Option<usize>, into: &mut Samples) {
    let mut cmd = hidden(exe);
    cmd.arg("--one").arg(file);
    if let Some(n) = threads {
        cmd.arg(n.to_string());
    }
    let t = Instant::now();
    let out = cmd.output();
    let w = t.elapsed().as_micros() as u64;
    let Ok(out) = out else { return };
    let v: Value = serde_json::from_str(String::from_utf8_lossy(&out.stdout).trim()).unwrap_or(Value::Null);
    into.internal.push(v["us"].as_u64().unwrap_or(0));
    into.compiled.push(v["compiled"].as_u64().unwrap_or(0));
    into.wall.push(w);
}

fn run_set(exe: &Path, files: &[PathBuf], runs: usize) -> Samples {
    let mut s = Samples::default();
    for f in files {
        for _ in 0..runs {
            one(exe, f, None, &mut s);
        }
    }
    s
}

/// Warm-up policy: the same payload under each configuration, interleaved run by run (the machine noise hits all).
fn warm_up_policy(exe: &Path, label: &str, file: &Path, runs: usize) {
    let configs = [("desligado (tudo sob demanda na varredura)", 0), ("até 4 threads (padrão)", 4), ("até 8 threads", 8)];
    let mut samples: Vec<Samples> = configs.iter().map(|_| Samples::default()).collect();
    for _ in 0..runs {
        for ((_, n), s) in configs.iter().zip(samples.iter_mut()) {
            one(exe, file, Some(*n), s);
        }
    }
    for ((name, _), s) in configs.iter().zip(samples.iter_mut()) {
        println!("  {label} · aquecimento {name}: {}", s.line());
    }
}

fn synthetic(dir: &Path, root: &Path) -> (PathBuf, PathBuf) {
    // Same generator as hooks-bench.mjs (observe-rules): repeated alphabets, nothing that looks like a real secret.
    let alnum = |n: usize| -> String { (0..n).map(|i| char::from(b"Ab3Xk9Qz7Lm2Np5Rt8Vw4Yc6"[i % 24])).collect() };
    let upper = |n: usize| -> String { (0..n).map(|i| char::from(b"QWERTY2345ZXCV67"[i % 16])).collect() };
    let real = std::fs::read_to_string(root.join("tests/fixtures/spike/payloads/hooks/PreToolUse.main-bash.json")).unwrap_or_default();
    let mut p: Value = serde_json::from_str(&real).unwrap_or(json!({}));
    let command = [
        format!("export GITHUB_TOKEN=ghp_{}", alnum(36)),
        format!("aws configure set aws_access_key_id AKIA{}", upper(16)),
        format!("curl -H \"Authorization: Bearer {}\" https://example.invalid", alnum(40)),
        format!("ANTHROPIC_API_KEY=sk-ant-api03-{}", alnum(80)),
        format!("postgres://app:{}@db.example.invalid:5432/x", alnum(20)),
    ]
    .join(" && ");
    p["tool_input"] = json!({ "command": command, "description": "bench: payload que aciona regras de redact" });
    let rules = dir.join("observe-rules.json");
    let _ = std::fs::write(&rules, p.to_string());
    // 64 KiB Read of "source code" with a token, a password and a JWT-shaped string (all synthetic).
    let mut body = String::new();
    let mut i = 0;
    while body.len() < 64 * 1024 - 512 {
        body.push_str(&format!("    let value_{i} = compute(\"item {i}\", {i}) // tokens processed: {i}\n"));
        i += 1;
    }
    body.push_str(&format!("const TOKEN = \"ghp_{}\";\nDB_PASSWORD={}\n", alnum(36), alnum(18)));
    let mut big: Value = serde_json::from_str(&real).unwrap_or(json!({}));
    big["hook_event_name"] = json!("PostToolUse");
    big["tool_name"] = json!("Read");
    big["tool_input"] = json!({ "file_path": "src/lib.rs" });
    big["tool_response"] = json!({ "type": "text", "file": { "filePath": "src/lib.rs", "content": body } });
    let big_path = dir.join("posttooluse-64k.json");
    let _ = std::fs::write(&big_path, big.to_string());
    (rules, big_path)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("--one") {
        child(Path::new(args.get(2).map_or("", String::as_str)), args.get(3).and_then(|n| n.parse().ok()));
        return;
    }
    if args.get(1).map(String::as_str) == Some("--noop") {
        println!("{{\"us\":0,\"compiled\":0}}");
        return;
    }
    let runs: usize = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(20);
    let exe = std::env::current_exe().unwrap_or_default();
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).ancestors().nth(5).map(PathBuf::from).unwrap_or_default();
    let dir = root.join("tests/fixtures/spike/payloads/hooks");
    let mut real: Vec<PathBuf> = std::fs::read_dir(&dir)
        .map(|rd| rd.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect())
        .unwrap_or_default();
    real.sort();
    let tmp = std::env::temp_dir().join(format!("escritorio-redact-startup-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&tmp);
    let (rules, big) = synthetic(&tmp, &root);

    println!(
        "redact {} ({}) · {} payloads reais × {runs} processos novos",
        escritorio_redact::REDACT_VERSION,
        escritorio_redact::RULES_SOURCE,
        real.len()
    );
    let mut noop = Vec::new();
    for _ in 0..runs.max(10) {
        let t = Instant::now();
        let _ = hidden(&exe).arg("--noop").output();
        noop.push(t.elapsed().as_micros() as u64);
    }
    println!("processo vazio (piso do SO): parede p50 {} / p95 {} µs", pct(&mut noop, 50), pct(&mut noop, 95));
    for (label, files) in
        [("37 payloads reais", real.clone()), ("payload observe-rules do bench", vec![rules.clone()]), ("PostToolUse 64 KiB", vec![big.clone()])]
    {
        println!("{label}: {}", run_set(&exe, &files, runs).line());
    }
    if !args.iter().any(|a| a == "--sem-politica") {
        println!("política do aquecimento ({runs} processos por configuração, intercalados):");
        warm_up_policy(&exe, "observe-rules", &rules, runs);
        warm_up_policy(&exe, "PostToolUse 64 KiB", &big, runs);
    }
    let _ = std::fs::remove_dir_all(&tmp);
}
