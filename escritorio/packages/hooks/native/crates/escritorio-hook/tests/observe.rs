//! Integração do `escritorio-hook observe`: lança o exe compilado com spool, `LOCALAPPDATA` e `USERPROFILE` temporários
//! em `std::env::temp_dir()` (nunca `%LOCALAPPDATA%\Escritorio` real, `%USERPROFILE%\.abajur` real nem `~/.claude`). Em
//! série (trava global): o teste do watchdog mede prazo e o de concorrência ocupa a máquina.
//!
//! "Silencioso" (nos nomes dos testes) significa stdout vazio e código 0; desde o USO-01 toda falha também deixa uma
//! linha só com metadados em `<pai do spool>\diag\observe.jsonl` (`hook_common::diag`), conferida aqui.
#![cfg(windows)]

use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use hook_common::time::{is_iso_utc_ms, is_uuid_v7, utc_now};
use serde_json::Value;

const EXE: &str = env!("CARGO_BIN_EXE_escritorio-hook");
const CANARY: &str = "sk-ant-FAKE-0000-canario";
const SESSION: &str = "2420a440-4efe-4f52-ba7b-770525fb8b92";

static SERIAL: Mutex<()> = Mutex::new(());
static COUNTER: AtomicU32 = AtomicU32::new(0);

fn serial() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|e| e.into_inner())
}

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(5)
        .expect("repo root")
        .to_path_buf()
}

fn fixtures_dir() -> PathBuf {
    repo_root().join(r"tests\fixtures\spike\payloads\hooks")
}

fn payload(name: &str) -> Vec<u8> {
    std::fs::read(fixtures_dir().join(name)).expect("fixture")
}

struct Tmp(PathBuf);

impl Tmp {
    fn new(tag: &str) -> Tmp {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let n = COUNTER.fetch_add(1, Ordering::Relaxed);
        let p = std::env::temp_dir().join(format!(
            "escritorio-observe-test-{tag}-{}-{n}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&p).unwrap();
        Tmp(p)
    }
    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
    fn spool(&self) -> PathBuf {
        self.path("spool")
    }
}

impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Out {
    code: i32,
    stdout: Vec<u8>,
    stderr: String,
    ms: u128,
}

impl Out {
    fn ok(&self, code: &str) {
        assert_eq!(self.code, 0, "{}", self.stderr);
        assert!(
            self.stdout.is_empty(),
            "stdout must be empty ({})",
            self.stderr
        );
        assert!(
            self.stderr.contains(&format!(": {code} ")),
            "expected {code}, got {}",
            self.stderr
        );
    }
    fn trace_t(&self) -> u64 {
        let i = self.stderr.find(" t=").expect("t=") + 3;
        self.stderr[i..]
            .split("ms")
            .next()
            .unwrap()
            .parse()
            .unwrap()
    }
}

fn run_exe(exe: &str, args: &[String], input: &[u8], lad: &Path, env: &[(&str, &str)]) -> Out {
    let t0 = Instant::now();
    let mut cmd = Command::new(exe);
    cmd.args(args)
        .env("LOCALAPPDATA", lad)
        // Nunca o perfil real (o binário com test-args nem lê a variável; o de produção usaria para o diagnóstico).
        .env("USERPROFILE", lad.join("home"))
        .env_remove("CLAUDE_PROJECT_DIR")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in env {
        cmd.env(k, v);
    }
    let mut child = cmd.spawn().expect("spawn observe");
    let mut stdin = child.stdin.take().unwrap();
    let data = input.to_vec();
    let writer = std::thread::spawn(move || {
        let _ = stdin.write_all(&data);
    });
    let out = child.wait_with_output().unwrap();
    let ms = t0.elapsed().as_millis();
    let _ = writer.join();
    Out {
        code: out.status.code().unwrap_or(-1),
        stdout: out.stdout,
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        ms,
    }
}

fn args_for(t: &Tmp, spool: &Path) -> Vec<String> {
    vec![
        "observe".into(),
        "--escritorio-hook=v1".into(),
        "--config".into(),
        t.path("absent-config.json").to_string_lossy().into_owned(),
        "--spool-dir".into(),
        spool.to_string_lossy().into_owned(),
        "--trace".into(),
    ]
}

fn observe(t: &Tmp, input: &[u8], env: &[(&str, &str)]) -> Out {
    run_exe(EXE, &args_for(t, &t.spool()), input, &t.0, env)
}

fn files_under(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                out.extend(files_under(&p));
            } else {
                out.push(p);
            }
        }
    }
    out.sort();
    out
}

fn all_lines(spool: &Path) -> Vec<String> {
    let mut lines = Vec::new();
    for f in files_under(spool) {
        let text = std::fs::read_to_string(&f).unwrap();
        assert!(
            text.is_empty() || text.ends_with('\n'),
            "{f:?} without final newline"
        );
        lines.extend(text.lines().map(str::to_owned));
    }
    lines
}

const FULL_KEYS: [&str; 7] = [
    "schema_version",
    "event_id",
    "spool_ts",
    "source",
    "redact_version",
    "project_dir",
    "payload",
];

/// Confere uma linha contra `SpoolLineSchema`/`SpoolErrorLineSchema`: chaves exatas e na ordem, tipos e formatos.
fn check_line(line: &str) -> Value {
    let v: Value = serde_json::from_str(line).unwrap_or_else(|e| panic!("bad json {e}: {line}"));
    let o = v.as_object().expect("object");
    // Ordem: a primeira ocorrência de cada chave do envelope (o payload vem depois de todas).
    let mut last = 0;
    for k in FULL_KEYS {
        let i = line
            .find(&format!("\"{k}\":"))
            .unwrap_or_else(|| panic!("missing {k}"));
        assert!(i >= last, "key {k} out of order: {line}");
        last = i;
    }
    assert!(line.starts_with("{\"schema_version\":1,\"event_id\":\""));
    assert_eq!(o["schema_version"], 1);
    assert!(is_uuid_v7(o["event_id"].as_str().unwrap()));
    assert!(is_iso_utc_ms(o["spool_ts"].as_str().unwrap()));
    assert_eq!(o["source"], "hook");
    let rv = o["redact_version"].as_str().unwrap();
    assert_eq!(rv, escritorio_redact::REDACT_VERSION);
    assert!((1..=64).contains(&rv.len()));
    assert!(o["project_dir"].is_null() || o["project_dir"].as_str().is_some_and(|s| !s.is_empty()));
    if o["payload"].is_object() {
        assert_eq!(o.len(), 7, "extra envelope keys: {line}");
    } else {
        assert!(o["payload"].is_null());
        let mut keys: Vec<&str> = o.keys().map(String::as_str).collect();
        keys.sort();
        let with_meta = o.contains_key("meta");
        assert_eq!(o.len(), if with_meta { 10 } else { 9 }, "{line}");
        assert!(line.contains(",\"payload\":null,\"payload_error\":\""));
        assert!(matches!(
            o["payload_error"].as_str().unwrap(),
            "invalid_json" | "not_object" | "too_big" | "redact_failed"
        ));
        assert!(o["stdin_bytes"].is_u64());
        if with_meta {
            assert!(line.contains(",\"meta\":{"));
            let m = o["meta"].as_object().unwrap();
            for (k, v) in m {
                let s = v.as_str().unwrap();
                let ok = hook_common::fields::STRUCTURAL
                    .iter()
                    .any(|(n, valid)| n == k && valid(s));
                assert!(ok, "meta.{k} invalid");
            }
        }
    }
    v
}

/// Linhas do diagnóstico `<dir>\<file>`, conferidas uma a uma contra o §5 do USO-01: exatamente as 5 chaves, nesta
/// ordem, ≤ 512 bytes, `hook` = observe, código `[a-z0-9_-]` e a versão do binário. Prova que nada além de metadados
/// (payload, caminho, ambiente, argumento) entra na linha.
fn diag_lines(dir: &Path, file: &str) -> Vec<String> {
    let text = std::fs::read_to_string(dir.join(file)).unwrap_or_default();
    assert!(text.is_empty() || text.ends_with('\n'), "{file} without final newline");
    let mut codes = Vec::new();
    for l in text.lines() {
        assert!(l.len() < 512, "{l}");
        let v: Value = serde_json::from_str(l).unwrap_or_else(|e| panic!("bad diag line {e}: {l}"));
        let o = v.as_object().unwrap();
        assert_eq!(o.len(), 5, "{l}");
        let keys: Vec<&str> = o.keys().map(String::as_str).collect();
        let mut sorted = keys.clone();
        sorted.sort();
        assert_eq!(sorted, ["code", "hook", "schema_version", "ts", "version"]);
        assert!(l.starts_with("{\"schema_version\":1,\"ts\":\""), "{l}");
        assert!(l.contains("\",\"hook\":\"observe\",\"code\":\""), "{l}");
        assert!(is_iso_utc_ms(o["ts"].as_str().unwrap()));
        assert_eq!(o["version"], env!("CARGO_PKG_VERSION"));
        let code = o["code"].as_str().unwrap();
        assert!(
            code.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_'),
            "{l}"
        );
        codes.push(code.to_string());
    }
    codes
}

/// Junction `link` → `target` (sem janela).
fn junction(link: &Path, target: &Path) {
    use std::os::windows::process::CommandExt;
    let out = Command::new("cmd")
        .args(["/c", "mklink", "/J"])
        .arg(link)
        .arg(target)
        .creation_flags(0x0800_0000)
        .output()
        .expect("mklink");
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
}

/// Valida com o zod do contrato quando as dependências estão instaladas (node + packages/contracts/node_modules).
fn zod_validate(spool: &Path) -> Option<String> {
    let script = repo_root().join(r"packages\hooks\test-server\validate-spool.mjs");
    let out = Command::new("node").arg(script).arg(spool).output().ok()?;
    match out.status.code() {
        Some(0) => Some(String::from_utf8_lossy(&out.stdout).trim().to_string()),
        Some(3) => {
            eprintln!("zod indisponível: validação só pelo check_line");
            None
        }
        _ => panic!(
            "zod rejected lines: {}",
            String::from_utf8_lossy(&out.stdout)
        ),
    }
}

// ------------------------------------------------------------------------------------------------------------- formato

#[test]
fn all_real_payloads_produce_valid_lines_with_empty_stdout() {
    let _g = serial();
    let t = Tmp::new("real");
    let mut names: Vec<String> = std::fs::read_dir(fixtures_dir())
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".json"))
        .collect();
    names.sort();
    assert!(names.len() >= 37, "{}", names.len());
    let project = r"C:\Users\usuario\Projeto com espaço & acento";
    // Uma subpasta de spool por payload: cada linha fica associada ao seu stdin.
    for (i, n) in names.iter().enumerate() {
        let dir = t.spool().join(format!("p{i:02}"));
        run_exe(
            EXE,
            &args_for(&t, &dir),
            &payload(n),
            &t.0,
            &[("CLAUDE_PROJECT_DIR", project)],
        )
        .ok("observed");
    }
    let lines = all_lines(&t.spool());
    assert_eq!(lines.len(), names.len());
    let mut ids = HashSet::new();
    for line in &lines {
        let v = check_line(line);
        assert!(v["payload"].is_object(), "{line}");
        assert_eq!(v["project_dir"], project);
        assert!(ids.insert(v["event_id"].as_str().unwrap().to_string()));
    }
    // Campos estruturais intactos (SR-064) em relação ao stdin.
    for (i, n) in names.iter().enumerate() {
        let input: Value = serde_json::from_slice(&payload(n)).unwrap();
        let own = all_lines(&t.spool().join(format!("p{i:02}")));
        assert_eq!(own.len(), 1, "{n}");
        let v: Value = serde_json::from_str(&own[0]).unwrap();
        for (k, _) in hook_common::fields::STRUCTURAL {
            assert_eq!(v["payload"].get(k), input.get(k), "{n} {k}");
        }
    }
    if let Some(s) = zod_validate(&t.spool()) {
        eprintln!("evidence zod (37 reais): {s}");
    }
}

#[test]
fn failure_inputs_give_metadata_only_lines() {
    let _g = serial();
    let t = Tmp::new("fail");
    observe(&t, b"", &[]).ok("observed-invalid_json");
    observe(&t, b"not json", &[]).ok("observed-invalid_json");
    observe(&t, b"\xff\xfe\x00{", &[]).ok("observed-invalid_json");
    observe(&t, b"[1,2,3]", &[]).ok("observed-not_object");
    observe(&t, b"\"PreToolUse\"", &[]).ok("observed-not_object");
    // 9 MiB (> 8 MiB): só metadados, com os campos estruturais do nível 1 do prefixo (SEC-007): os crus dentro de
    // tool_response não são promovidos e o tool_use_id depois do corte fica ausente.
    let mut big = format!(
        r#"{{"session_id":"{SESSION}","hook_event_name":"PostToolUse","tool_name":"Read","tool_response":{{"agent_id":"forjado","content":"\"tool_use_id\":\"forjado\" "#
    );
    big.push_str(&"y".repeat(9 * 1024 * 1024));
    big.push_str(r#""},"tool_use_id":"toolu_big"}"#);
    let o = observe(&t, big.as_bytes(), &[]);
    o.ok("observed-too_big");
    let lines = all_lines(&t.spool());
    assert_eq!(lines.len(), 6);
    for l in &lines {
        let v = check_line(l);
        assert!(v["payload"].is_null());
        assert!(!l.contains("yyyy") && !l.contains("not json"));
    }
    let big_line = lines.iter().find(|l| l.contains("too_big")).unwrap();
    let v: Value = serde_json::from_str(big_line).unwrap();
    assert_eq!(v["stdin_bytes"].as_u64().unwrap(), big.len() as u64);
    assert_eq!(v["meta"]["session_id"], SESSION);
    assert_eq!(v["meta"]["tool_name"], "Read");
    assert!(v["meta"].get("tool_use_id").is_none(), "{v}");
    assert!(v["meta"].get("agent_id").is_none(), "{v}");
    assert!(!big_line.contains("forjado"));
    let empty = lines
        .iter()
        .find(|l| l.contains("\"stdin_bytes\":0"))
        .expect("empty stdin line");
    assert!(empty.contains("invalid_json"));
    // A linha do 9 MiB foi para o arquivo da sessão; as sem sessão, para unknown.jsonl.
    let names: Vec<String> = files_under(&t.spool())
        .iter()
        .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
        .collect();
    assert!(
        names.contains(&format!("{SESSION}.jsonl")) && names.contains(&"unknown.jsonl".into()),
        "{names:?}"
    );
    if let Some(s) = zod_validate(&t.spool()) {
        eprintln!("evidence zod (falhas): {s}");
    }
}

#[test]
fn malicious_session_ids_stay_inside_the_spool() {
    let _g = serial();
    let t = Tmp::new("evil");
    let base: Value = serde_json::from_slice(&payload("PostToolUse.sub-b-bash.json")).unwrap();
    let evil = [
        "..\\..\\x".to_string(),
        "../../x".into(),
        "a/b".into(),
        "C:x".into(),
        "a\0b".into(),
        "\\\\?\\C:\\Windows\\x".into(),
        "a".repeat(300),
    ];
    for s in &evil {
        let mut v = base.clone();
        v["session_id"] = Value::String(s.clone());
        observe(&t, v.to_string().as_bytes(), &[]).ok("observed");
    }
    // Nada fora de spool\<data>\ ; cada nome é o SHA-256 (64 hex) + .jsonl.
    let all = files_under(&t.0);
    assert_eq!(all.len(), evil.len(), "{all:?}");
    let day = t.spool().join(utc_now().date);
    for f in &all {
        assert_eq!(f.parent().unwrap(), day, "{f:?}");
        let stem = f.file_stem().unwrap().to_string_lossy();
        assert_eq!(stem.len(), 64);
        assert!(stem.bytes().all(|b| b.is_ascii_hexdigit()));
    }
    for l in all_lines(&t.spool()) {
        check_line(&l);
    }
}

// ------------------------------------------------------------------------------------------------------------- falhas

#[test]
fn spool_without_permission_is_silent() {
    let _g = serial();
    let t = Tmp::new("deny");
    let spool = t.spool();
    std::fs::create_dir_all(spool.join(utc_now().date)).unwrap();
    let me = hook_common::win::current_user_sid().unwrap();
    let sid = format!("*{}", hook_common::win::sid_string(&me).unwrap());
    let icacls = |args: &[&str]| {
        let st = Command::new("icacls")
            .args(args)
            .stdout(Stdio::null())
            .status()
            .unwrap();
        assert!(st.success(), "icacls {args:?}");
    };
    let spool_s = spool.to_string_lossy().into_owned();
    icacls(&[&spool_s, "/deny", &format!("{sid}:(OI)(CI)(W)")]);
    struct Undo(String, String);
    impl Drop for Undo {
        fn drop(&mut self) {
            let _ = Command::new("icacls")
                .args([&self.0, "/remove:d", &self.1])
                .stdout(Stdio::null())
                .status();
        }
    }
    let _undo = Undo(spool_s, sid);
    let o = observe(
        &t,
        &payload("PreToolUse.main-bash.json"),
        &[("ESCRITORIO_CANARIO", CANARY)],
    );
    // Com o deny herdado, o Windows recusa já o create_dir_all da pasta do dia (acesso negado) ou o open.
    assert_eq!((o.code, o.stdout.len()), (0, 0));
    assert!(
        o.stderr.contains(": spool-dir ") || o.stderr.contains(": spool-open "),
        "{}",
        o.stderr
    );
    eprintln!("evidence EACCES: {}", o.stderr.trim());
    assert!(!o.stderr.contains(CANARY));
    // Pasta do dia ainda não criada + sem permissão de criar subpasta.
    let other = t.path("spool2");
    std::fs::create_dir_all(&other).unwrap();
    let other_s = other.to_string_lossy().into_owned();
    icacls(&[&other_s, "/deny", &format!("{}:(OI)(CI)(W)", _undo.1)]);
    let _undo2 = Undo(other_s, _undo.1.clone());
    let o = run_exe(
        EXE,
        &args_for(&t, &other),
        &payload("PreToolUse.main-bash.json"),
        &t.0,
        &[],
    );
    o.ok("spool-dir");
    drop(_undo2);
    drop(_undo);
    assert!(all_lines(&spool).is_empty());
    assert!(all_lines(&other).is_empty());
    // USO-01: cada falha deixou sua linha no diagnóstico (`<pai do spool>\diag`), sem o canário do ambiente.
    let codes = diag_lines(&t.path("diag"), "observe.jsonl");
    assert_eq!(codes.len(), 2, "{codes:?}");
    assert!(matches!(codes[0].as_str(), "spool-dir" | "spool-open"), "{codes:?}");
    assert_eq!(codes[1], "spool-dir");
    let raw = std::fs::read_to_string(t.path(r"diag\observe.jsonl")).unwrap();
    // Nenhum caminho (nem uma barra invertida) e nenhum valor do ambiente.
    assert!(!raw.contains(CANARY) && !raw.contains('\\'), "{raw}");
}

#[test]
fn unwritable_targets_are_silent() {
    use std::os::windows::fs::OpenOptionsExt;
    let _g = serial();
    let t = Tmp::new("ro");
    // 1) "disco cheio" simulado: spool_dir aponta para um ARQUIVO (create_dir_all falha).
    let not_dir = t.path("spool-is-a-file");
    std::fs::write(&not_dir, b"x").unwrap();
    run_exe(
        EXE,
        &args_for(&t, &not_dir),
        &payload("PreToolUse.main-bash.json"),
        &t.0,
        &[],
    )
    .ok("spool-dir");
    // 2) arquivo da sessão somente leitura (open append falha).
    let day = t.spool().join(utc_now().date);
    std::fs::create_dir_all(&day).unwrap();
    let target = day.join(format!("{SESSION}.jsonl"));
    std::fs::write(&target, b"").unwrap();
    let mut perm = std::fs::metadata(&target).unwrap().permissions();
    perm.set_readonly(true);
    std::fs::set_permissions(&target, perm.clone()).unwrap();
    observe(&t, &payload("PreToolUse.main-bash.json"), &[]).ok("spool-open");
    #[allow(clippy::permissions_set_readonly_false)]
    // Windows: só tira o atributo somente leitura.
    perm.set_readonly(false);
    std::fs::set_permissions(&target, perm).unwrap();
    // 3) arquivo travado por outro processo sem compartilhamento (antivírus/backup): falha imediata, sem esperar.
    let lock = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(&target)
        .unwrap();
    let o = observe(&t, &payload("PreToolUse.main-bash.json"), &[]);
    o.ok("spool-open");
    assert!(o.trace_t() < 500, "t={}", o.trace_t());
    drop(lock);
    assert_eq!(std::fs::metadata(&target).unwrap().len(), 0);
    // 4) unidade inexistente: a pasta do diagnóstico (Q:\nao\existe\diag) também não existe; nada é gravado e o
    // binário de teste não procura outra pasta (só a de `<pai do spool>`).
    run_exe(
        EXE,
        &args_for(&t, Path::new(r"Q:\nao\existe\spool")),
        b"{}",
        &t.0,
        &[],
    )
    .code
    .eq(&0)
    .then_some(())
    .unwrap();
    // USO-01: as três falhas acima (todas com o spool em `t.0`) estão no diagnóstico, na ordem.
    assert_eq!(
        diag_lines(&t.path("diag"), "observe.jsonl"),
        ["spool-dir", "spool-open", "spool-open"]
    );
    assert!(!t.path(r"home").exists(), "the test binary never uses USERPROFILE");
}

#[test]
fn stdin_that_never_closes_hits_the_2s_watchdog() {
    let _g = serial();
    let t = Tmp::new("hang");
    let t0 = Instant::now();
    let mut child = Command::new(EXE)
        .args(args_for(&t, &t.spool()))
        .env("LOCALAPPDATA", &t.0)
        .env("USERPROFILE", t.path("home"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let _ = stdin.write_all(br#"{"session_id":"#);
    let _ = stdin.flush();
    // stdin fica aberto: o hook nunca recebe EOF.
    let out = child.wait_with_output().unwrap();
    let wall = t0.elapsed().as_millis();
    drop(stdin);
    let o = Out {
        code: out.status.code().unwrap_or(-1),
        stdout: out.stdout,
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        ms: wall,
    };
    o.ok("deadline");
    eprintln!("evidence watchdog: t={}ms wall={}ms", o.trace_t(), o.ms);
    assert!((2000..2100).contains(&o.trace_t()));
    assert!(o.ms < 2600);
    assert!(all_lines(&t.spool()).is_empty());
    // USO-01: o prazo do observe é falha (o evento se perdeu) e o watchdog a grava antes de encerrar.
    assert_eq!(diag_lines(&t.path("diag"), "observe.jsonl"), ["deadline"]);
}

// ------------------------------------------------------------------------------------------------------- concorrência

#[test]
fn twenty_processes_times_fifty_events_without_corruption() {
    let _g = serial();
    let t = Tmp::new("conc");
    let base: Value = serde_json::from_slice(&payload("PostToolUse.sub-b-bash.json")).unwrap();
    let t0 = Instant::now();
    let handles: Vec<_> = (0..20)
        .map(|w| {
            let args = args_for(&t, &t.spool());
            let lad = t.0.clone();
            let base = base.clone();
            std::thread::spawn(move || {
                let mut bad = 0;
                for i in 0..50 {
                    let mut v = base.clone();
                    v["session_id"] = Value::String("concurrency-session".into());
                    v["tool_use_id"] = Value::String(format!("toolu_w{w}_i{i}"));
                    let o = run_exe(EXE, &args, v.to_string().as_bytes(), &lad, &[]);
                    if o.code != 0 || !o.stdout.is_empty() || !o.stderr.contains(": observed ") {
                        bad += 1;
                    }
                }
                bad
            })
        })
        .collect();
    let bad: i32 = handles.into_iter().map(|h| h.join().unwrap()).sum();
    let elapsed = t0.elapsed().as_millis();
    assert_eq!(bad, 0);
    let files = files_under(&t.spool());
    assert_eq!(files.len(), 1, "{files:?}");
    let lines = all_lines(&t.spool());
    let mut ids = HashSet::new();
    let mut tools = HashSet::new();
    for l in &lines {
        let v = check_line(l);
        assert!(ids.insert(v["event_id"].as_str().unwrap().to_string()));
        tools.insert(v["payload"]["tool_use_id"].as_str().unwrap().to_string());
    }
    assert_eq!(lines.len(), 1000);
    assert_eq!(ids.len(), 1000);
    assert_eq!(tools.len(), 1000);
    eprintln!(
        "evidence concurrency: 20x50 in {elapsed} ms -> {} lines, 0 corrupted, {} distinct event_id",
        lines.len(),
        ids.len()
    );
    if let Some(s) = zod_validate(&t.spool()) {
        eprintln!("evidence zod (1000 concorrentes): {s}");
    }
}

// ------------------------------------------------------------------------------------------------------------- SR-001

#[test]
fn environment_canary_never_reaches_spool_or_stderr() {
    let _g = serial();
    let t = Tmp::new("canary");
    let env = [
        ("ESCRITORIO_CANARIO", CANARY),
        ("ANTHROPIC_API_KEY", CANARY),
    ];
    let not_dir = t.path("file-not-dir");
    std::fs::write(&not_dir, b"x").unwrap();
    let mut big = format!(r#"{{"session_id":"{SESSION}","x":""#);
    big.push_str(&"z".repeat(9 * 1024 * 1024));
    big.push_str("\"}");
    let mut stderr = String::new();
    // 1 sucesso, 2 stdin inválido, 3 "disco cheio" (spool_dir é arquivo), 4 grande demais, 5 stdin vazio, 6 não objeto.
    let outs = [
        observe(&t, &payload("PreToolUse.sub-b-bash.json"), &env),
        observe(&t, b"{oops", &env),
        run_exe(
            EXE,
            &args_for(&t, &not_dir),
            &payload("PreToolUse.main-bash.json"),
            &t.0,
            &env,
        ),
        observe(&t, big.as_bytes(), &env),
        observe(&t, b"", &env),
        observe(&t, b"[]", &env),
    ];
    for o in &outs {
        assert_eq!(o.code, 0);
        assert!(o.stdout.is_empty());
        stderr.push_str(&o.stderr);
    }
    assert_eq!(stderr.lines().count(), 6, "{stderr}");
    assert!(!stderr.contains(CANARY) && !stderr.contains("sk-ant"));
    let mut spool_bytes = 0;
    for f in files_under(&t.0) {
        let b = std::fs::read(&f).unwrap();
        spool_bytes += b.len();
        assert!(!String::from_utf8_lossy(&b).contains(CANARY), "{f:?}");
    }
    assert!(spool_bytes > 0);
    // USO-01: a falha 3 foi gravada no diagnóstico e o sucesso 4 a arquivou; a linha só tem metadados.
    let diag = t.path("diag");
    assert!(!diag.join("observe.jsonl").exists());
    assert_eq!(diag_lines(&diag, "observe.resolved.jsonl"), ["spool-dir"]);
    let raw = std::fs::read_to_string(diag.join("observe.resolved.jsonl")).unwrap();
    for needle in [CANARY, "sk-ant", "\\", SESSION, "PreToolUse", "--spool-dir", "zzz"] {
        assert!(!raw.contains(needle), "{needle} in {raw}");
    }
}

// ------------------------------------------------------------------------------------------------- reparse points (SEC-016)

#[test]
fn spool_day_folder_that_is_a_junction_is_refused() {
    let _g = serial();
    let t = Tmp::new("junction");
    let outside = t.path("outside");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::create_dir_all(t.spool()).unwrap();
    let day = t.spool().join(utc_now().date);
    junction(&day, &outside);
    observe(&t, &payload("PreToolUse.main-bash.json"), &[]).ok("spool-reparse");
    assert!(
        std::fs::read_dir(&outside).unwrap().next().is_none(),
        "nothing may be written through the junction"
    );
    // USO-01: a recusa não é mais silenciosa para o app.
    let diag = t.path("diag");
    assert_eq!(diag_lines(&diag, "observe.jsonl"), ["spool-reparse"]);
    // A junction removida (rmdir não segue), a pasta real do dia volta a funcionar e o diagnóstico é arquivado.
    std::fs::remove_dir(&day).unwrap();
    observe(&t, &payload("PreToolUse.main-bash.json"), &[]).ok("observed");
    assert_eq!(all_lines(&t.spool()).len(), 1);
    assert!(!diag.join("observe.jsonl").exists());
    assert_eq!(diag_lines(&diag, "observe.resolved.jsonl"), ["spool-reparse"]);
}

// ------------------------------------------------------------------------------------------------ diagnóstico (USO-01)

/// (a) O que o MSIX do Claude Desktop faz com o spool no AppData, simulado com uma junction: a pasta do dia de
/// `<tmp>\AppData\Local\Escritorio\spool` leva a `<tmp>\Packages\Claude_x\LocalCache\Local\Escritorio\spool\<dia>`.
/// Antes do USO-01 a linha sumia sem rastro; agora: `spool-reparse`, nada no destino e uma linha no diagnóstico ao lado
/// do spool. (b) O mesmo hook com o layout novo (`<perfil>\.abajur\spool`) grava e arquiva o diagnóstico daquela pasta.
#[test]
fn virtualised_appdata_spool_is_refused_and_recorded_then_abajur_layout_works() {
    let _g = serial();
    let t = Tmp::new("msix-sim");
    let lad = t.path(r"AppData\Local");
    let home = t.path("home");
    let old_spool = lad.join(r"Escritorio\spool");
    let date = utc_now().date;
    let private = t.path(r"Packages\Claude_x\LocalCache\Local\Escritorio\spool").join(&date);
    std::fs::create_dir_all(&private).unwrap();
    std::fs::create_dir_all(&old_spool).unwrap();
    junction(&old_spool.join(&date), &private);
    let env_home = home.to_string_lossy().into_owned();
    let env = [("USERPROFILE", env_home.as_str())];
    let input = payload("PostToolUse.sub-b-bash.json");
    let o = run_exe(EXE, &args_for(&t, &old_spool), &input, &lad, &env);
    o.ok("spool-reparse");
    assert!(files_under(&t.path("Packages")).is_empty(), "nothing in the package copy");
    let old_diag = lad.join(r"Escritorio\diag");
    assert_eq!(diag_lines(&old_diag, "observe.jsonl"), ["spool-reparse"]);

    // (b) Layout novo. Um diagnóstico ativo nessa pasta (o que um hook de produção sem config teria deixado) é
    // arquivado pela primeira linha gravada; o da pasta antiga fica como está (o app não lê mais de lá).
    let new_spool = home.join(r".abajur\spool");
    let new_diag = home.join(r".abajur\diag");
    std::fs::create_dir_all(&new_diag).unwrap();
    let stale = "{\"schema_version\":1,\"ts\":\"2026-10-28T21:00:01.123Z\",\"hook\":\"observe\",\"code\":\"config-absent\",\"version\":\"0.1.0\"}\n";
    std::fs::write(new_diag.join("observe.jsonl"), stale).unwrap();
    let o = run_exe(EXE, &args_for(&t, &new_spool), &input, &lad, &env);
    o.ok("observed");
    assert_eq!(all_lines(&new_spool).len(), 1);
    assert!(!new_diag.join("observe.jsonl").exists());
    assert_eq!(diag_lines(&new_diag, "observe.resolved.jsonl"), ["config-absent"]);
    assert_eq!(diag_lines(&old_diag, "observe.jsonl"), ["spool-reparse"]);
}

/// (c) falha → falha → sucesso: 2 linhas e depois tudo arquivado.
#[test]
fn failures_accumulate_until_the_next_success() {
    let _g = serial();
    let t = Tmp::new("cycle");
    std::fs::write(t.spool(), b"spool is a file").unwrap();
    let input = payload("PreToolUse.main-bash.json");
    observe(&t, &input, &[]).ok("spool-dir");
    observe(&t, &input, &[]).ok("spool-dir");
    let diag = t.path("diag");
    assert_eq!(diag_lines(&diag, "observe.jsonl"), ["spool-dir", "spool-dir"]);
    assert!(!diag.join("observe.resolved.jsonl").exists());
    std::fs::remove_file(t.spool()).unwrap();
    observe(&t, &input, &[]).ok("observed");
    assert!(!diag.join("observe.jsonl").exists());
    assert_eq!(diag_lines(&diag, "observe.resolved.jsonl"), ["spool-dir", "spool-dir"]);
    // Mais um sucesso não muda nada.
    observe(&t, &input, &[]).ok("observed");
    assert_eq!(diag_lines(&diag, "observe.resolved.jsonl").len(), 2);
    assert_eq!(all_lines(&t.spool()).len(), 2);
}

/// (d) Uma pasta `diag` que é junction nunca é usada: nada é gravado através dela (nem arquivado), e o hook continua
/// com stdout vazio e código 0.
#[test]
fn diag_folder_that_is_a_junction_is_never_used() {
    let _g = serial();
    let t = Tmp::new("diag-junction");
    let outside = t.path("outside");
    std::fs::create_dir_all(&outside).unwrap();
    junction(&t.path("diag"), &outside);
    std::fs::write(t.spool(), b"spool is a file").unwrap();
    let input = payload("PreToolUse.main-bash.json");
    observe(&t, &input, &[]).ok("spool-dir");
    assert!(std::fs::read_dir(&outside).unwrap().next().is_none());
    // Um ativo plantado do outro lado da junction não é arquivado por um sucesso.
    let planted = "{\"schema_version\":1,\"ts\":\"2026-10-28T21:00:01.123Z\",\"hook\":\"observe\",\"code\":\"spool-dir\",\"version\":\"0.1.0\"}\n";
    std::fs::write(outside.join("observe.jsonl"), planted).unwrap();
    std::fs::remove_file(t.spool()).unwrap();
    observe(&t, &input, &[]).ok("observed");
    assert_eq!(std::fs::read_to_string(outside.join("observe.jsonl")).unwrap(), planted);
    assert!(!outside.join("observe.resolved.jsonl").exists());
    std::fs::remove_dir(t.path("diag")).unwrap();
}

#[cfg(windows)]
#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetCurrentPackageFullName(len: *mut u32, name: *mut u16) -> i32;
    fn GetCurrentPackageFamilyName(len: *mut u32, name: *mut u16) -> i32;
}

/// `APPMODEL_ERROR_NO_PACKAGE`: o processo não está empacotado.
const APPMODEL_ERROR_NO_PACKAGE: i32 = 15_700;

fn package_name(f: unsafe extern "system" fn(*mut u32, *mut u16) -> i32) -> Result<String, i32> {
    let mut buf = vec![0u16; 256];
    let mut len = buf.len() as u32;
    // SAFETY: buffer de `len` unidades; a API escreve o nome terminado em NUL e devolve o tamanho em `len`.
    let rc = unsafe { f(&mut len, buf.as_mut_ptr()) };
    if rc != 0 {
        return Err(rc);
    }
    let n = (len as usize).saturating_sub(1).min(buf.len());
    Ok(String::from_utf16_lossy(&buf[..n]))
}

/// Teste OPCIONAL e real da virtualização do MSIX (só com `ESCRITORIO_MSIX_PROBE=1` e `--ignored`): num processo
/// empacotado, ou que herdou a virtualização do Claude Desktop (sem identidade de pacote: `GetCurrentPackageFullName`
/// = 15700), o spool em `%LOCALAPPDATA%\<pasta nova>` vai para a cópia privada do pacote; em
/// `%USERPROFILE%\.abajur-msix-probe-<pid>` ele fica no perfil real. Fora disso, os dois gravam no lugar pedido. Usa só
/// pastas com o PID no nome, montadas aqui, e remove só elas.
#[test]
#[ignore = "real MSIX probe: set ESCRITORIO_MSIX_PROBE=1 and pass --ignored"]
fn msix_virtualisation_probe() {
    if std::env::var("ESCRITORIO_MSIX_PROBE").as_deref() != Ok("1") {
        eprintln!("msix probe skipped (ESCRITORIO_MSIX_PROBE != 1)");
        return;
    }
    let _g = serial();
    let t = Tmp::new("msix-probe");
    let pid = std::process::id();
    let real_lad = PathBuf::from(std::env::var_os("LOCALAPPDATA").expect("LOCALAPPDATA"));
    let real_home = PathBuf::from(std::env::var_os("USERPROFILE").expect("USERPROFILE"));
    assert!(real_lad.is_absolute() && real_home.is_absolute());
    let lad_name = format!("escritorio-msix-probe-{pid}");
    let lad_root = real_lad.join(&lad_name);
    let home_root = real_home.join(format!(".abajur-msix-probe-{pid}"));
    assert!(!lad_root.exists() && !home_root.exists(), "probe folders already exist");
    let packaged = package_name(GetCurrentPackageFullName);
    let family = package_name(GetCurrentPackageFamilyName);
    eprintln!("evidence msix: full={packaged:?} family={family:?}");
    if let Err(rc) = &packaged {
        assert_eq!(*rc, APPMODEL_ERROR_NO_PACKAGE, "unexpected GetCurrentPackageFullName error");
    }
    let input = payload("PostToolUse.sub-b-bash.json");
    // Ambiente do hook temporário; só o --spool-dir aponta para as pastas reais da sonda.
    let lad_spool = lad_root.join("spool");
    let home_spool = home_root.join("spool");
    let a = run_exe(EXE, &args_for(&t, &lad_spool), &input, &t.0, &[]);
    let b = run_exe(EXE, &args_for(&t, &home_spool), &input, &t.0, &[]);
    // A cópia privada: a da família do pacote, ou (sem identidade de pacote, mas com a virtualização herdada) a de
    // qualquer pacote onde a pasta da sonda apareceu.
    let packages = real_lad.join("Packages");
    let privates: Vec<PathBuf> = match &family {
        Ok(f) => vec![packages.join(f).join(r"LocalCache\Local").join(&lad_name)],
        Err(_) => std::fs::read_dir(&packages)
            .map(|rd| {
                rd.flatten()
                    .map(|e| e.path().join(r"LocalCache\Local").join(&lad_name))
                    .filter(|p| p.exists())
                    .collect()
            })
            .unwrap_or_default(),
    };
    let private_files: Vec<PathBuf> = privates.iter().flat_map(|p| files_under(p)).collect();
    let final_of = |spool: &Path| {
        files_under(spool)
            .first()
            .and_then(|p| std::fs::File::open(p).ok())
            .and_then(|f| hook_common::win::final_path(&f))
            .map(|p| p.replace(&*real_home.to_string_lossy(), "%USERPROFILE%"))
    };
    let final_lad = final_of(&lad_spool);
    let final_home = final_of(&home_spool);
    eprintln!(
        "evidence msix: appdata -> {} | profile -> {} | package copies: {} with {} file(s)",
        a.stderr.trim(),
        b.stderr.trim(),
        privates.len(),
        private_files.len(),
    );
    eprintln!("evidence msix: final path of the appdata spool file: {final_lad:?}");
    eprintln!("evidence msix: final path of the profile spool file: {final_home:?}");
    let lad_diag = diag_lines(&lad_root.join("diag"), "observe.jsonl");
    eprintln!("evidence msix: appdata diag lines: {lad_diag:?}");
    let home_lines = all_lines(&home_spool).len();
    // Limpeza antes das asserções: só as pastas da sonda (caminhos literais montados acima).
    let _ = std::fs::remove_dir_all(&lad_root);
    for p in &privates {
        let _ = std::fs::remove_dir_all(p);
    }
    let _ = std::fs::remove_dir_all(&home_root);
    assert_eq!((a.code, a.stdout.len(), b.code, b.stdout.len()), (0, 0, 0, 0));
    // O perfil nunca é virtualizado: é a razão do `.abajur` (USO-01).
    b.ok("observed");
    assert_eq!(home_lines, 1);
    let home_final = final_home.unwrap_or_default().to_lowercase();
    assert!(
        home_final.contains(r"\.abajur-msix-probe-") && !home_final.contains(r"\packages\"),
        "{home_final}"
    );
    let virtualised = !private_files.is_empty();
    if packaged.is_ok() {
        assert!(virtualised, "a packaged process should have its AppData virtualised");
    }
    if virtualised {
        // Pasta NOVA no AppData: o `spool_dir` inteiro já nasce na cópia privada, então a checagem SEC-016 (que compara
        // com o `spool_dir` canônico, também virtualizado) não vê diferença e o hook diz `observed` com a linha fora do
        // alcance do app. Com a pasta real já existente (o caso do USO-01) a mesma escrita dá `spool-reparse`.
        eprintln!(
            "evidence msix: appdata write virtualised (package identity: {}), hook said: {}",
            packaged.is_ok(),
            a.stderr.trim()
        );
    } else {
        a.ok("observed");
    }
}

// ------------------------------------------------------------------------------------------------------------- rotação

#[test]
fn rotation_moves_to_r2_then_r3_at_64_mib() {
    let _g = serial();
    let t = Tmp::new("rot");
    let session = "rotation-session-0001";
    let day = t.spool().join(utc_now().date);
    std::fs::create_dir_all(&day).unwrap();
    let full = 64 * 1024 * 1024;
    let first = day.join(format!("{session}.jsonl"));
    // 64 MiB sem escrever dados (set_len: o NTFS só ajusta o fim do arquivo).
    std::fs::File::create(&first)
        .unwrap()
        .set_len(full)
        .unwrap();
    let mut v: Value = serde_json::from_slice(&payload("PostToolUse.sub-b-bash.json")).unwrap();
    v["session_id"] = Value::String(session.into());
    observe(&t, v.to_string().as_bytes(), &[]).ok("observed");
    let r2 = day.join(format!("{session}-r2.jsonl"));
    assert_eq!(std::fs::metadata(&first).unwrap().len(), full);
    let l2 = std::fs::read_to_string(&r2).expect("r2");
    assert_eq!(l2.lines().count(), 1);
    check_line(l2.trim_end());
    // Mais uma linha cabe no -r2; com o -r2 também cheio, vai para o -r3.
    observe(&t, v.to_string().as_bytes(), &[]).ok("observed");
    assert_eq!(std::fs::read_to_string(&r2).unwrap().lines().count(), 2);
    std::fs::OpenOptions::new()
        .write(true)
        .open(&r2)
        .unwrap()
        .set_len(full)
        .unwrap();
    observe(&t, v.to_string().as_bytes(), &[]).ok("observed");
    let r3 = day.join(format!("{session}-r3.jsonl"));
    assert_eq!(std::fs::read_to_string(&r3).unwrap().lines().count(), 1);
    // Um arquivo de 64 MiB − 1 byte ainda recebe a linha (o limite é "≥ 64 MiB").
    let s2 = "rotation-session-0002";
    let f2 = day.join(format!("{s2}.jsonl"));
    std::fs::File::create(&f2)
        .unwrap()
        .set_len(full - 1)
        .unwrap();
    v["session_id"] = Value::String(s2.into());
    observe(&t, v.to_string().as_bytes(), &[]).ok("observed");
    assert!(std::fs::metadata(&f2).unwrap().len() > full);
    assert!(!day.join(format!("{s2}-r2.jsonl")).exists());
}

// ------------------------------------------------------------------------------------------------- invocação de produção

#[test]
fn production_invocation_reads_config_next_to_exe() {
    let _g = serial();
    let t = Tmp::new("prod");
    let bin = t.path("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let exe = bin.join("escritorio-hook.exe");
    std::fs::copy(EXE, &exe).unwrap();
    let exe_s = exe.to_string_lossy().into_owned();
    let cfg = serde_json::json!({
        "schema_version": 1,
        "spool_dir": t.spool().to_string_lossy(),
        "key_file": t.path("ctl.key").to_string_lossy(),
        "pipe_name": "escritorio-ctl",
        "allowed_server_images": [],
        "connect_ms": 20, "handshake_ms": 100, "max_wait_ms": 570000
    });
    std::fs::write(bin.join("escritorio-hook.json"), cfg.to_string()).unwrap();
    let args = ["observe".to_string(), "--escritorio-hook=v1".to_string()];
    let o = run_exe(
        &exe_s,
        &args,
        &payload("PreToolUse.main-bash.json"),
        &t.0,
        &[],
    );
    assert_eq!((o.code, o.stdout.len(), o.stderr.as_str()), (0, 0, ""));
    assert_eq!(all_lines(&t.spool()).len(), 1);
    // Arquivo inválido (chave desconhecida) → ignorado → padrão %LOCALAPPDATA%\Escritorio\spool (aqui, temporário).
    let mut bad = cfg.clone();
    bad["unknown"] = serde_json::json!(1);
    std::fs::write(bin.join("escritorio-hook.json"), bad.to_string()).unwrap();
    let o = run_exe(
        &exe_s,
        &args,
        &payload("PreToolUse.main-bash.json"),
        &t.0,
        &[],
    );
    assert_eq!((o.code, o.stdout.len()), (0, 0));
    assert_eq!(all_lines(&t.spool()).len(), 1);
    assert_eq!(all_lines(&t.0.join(r"Escritorio\spool")).len(), 1);
}

#[test]
fn version_and_usage() {
    let _g = serial();
    let t = Tmp::new("ver");
    let o = run_exe(EXE, &["version".into()], b"", &t.0, &[]);
    assert_eq!(o.code, 0);
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert_eq!(v["name"], "escritorio-hook");
    assert_eq!(v["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(v["redact_version"], escritorio_redact::REDACT_VERSION);
    assert_eq!(v["rules_source"], escritorio_redact::RULES_SOURCE);
    assert_eq!(v.as_object().unwrap().len(), 4);
    for args in [vec![], vec!["ctl".to_string()], vec!["--trace".to_string()]] {
        let o = run_exe(EXE, &args, b"{}", &t.0, &[]);
        assert_eq!(o.code, 0);
        assert!(o.stdout.is_empty());
    }
    assert!(files_under(&t.0).is_empty());
}
