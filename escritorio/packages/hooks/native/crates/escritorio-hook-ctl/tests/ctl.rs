//! Integração do `escritorio-hook-ctl ctl` contra o servidor de teste `packages/hooks/test-server/ctl-test-server.mjs`
//! (`node` do PATH). Pipe, chave e `LOCALAPPDATA` temporários em `std::env::temp_dir()`; nada em `~/.claude` nem em
//! `%LOCALAPPDATA%\Escritorio` real. Os testes rodam em série (trava global) porque medem prazos.
#![cfg(windows)]

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const EXE: &str = env!("CARGO_BIN_EXE_escritorio-hook-ctl");
const DENY: &str = r#"{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Parado pelo usuário no Abajur. Não tente de novo: encerre o turno e espere ele retomar."}}"#;

static SERIAL: Mutex<()> = Mutex::new(());
static COUNTER: AtomicU32 = AtomicU32::new(0);

fn serial() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|e| e.into_inner())
}

fn repo_root() -> PathBuf {
    // crates/escritorio-hook-ctl → native → hooks → packages → raiz
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(5)
        .expect("repo root")
        .to_path_buf()
}

fn server_script() -> PathBuf {
    repo_root().join(r"packages\hooks\test-server\ctl-test-server.mjs")
}

fn payload(name: &str) -> Vec<u8> {
    std::fs::read(
        repo_root()
            .join(r"tests\fixtures\spike\payloads\hooks")
            .join(name),
    )
    .expect("fixture")
}

/// Caminho real do `node.exe` (a allowlist do cliente compara a imagem canônica do servidor).
fn node_exe() -> &'static str {
    static NODE: OnceLock<String> = OnceLock::new();
    NODE.get_or_init(|| {
        let out = Command::new("node")
            .args(["-p", "process.execPath"])
            .output()
            .expect("node no PATH");
        String::from_utf8(out.stdout).unwrap().trim().to_string()
    })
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
            "escritorio-ctl-test-{tag}-{}-{n}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&p).unwrap();
        Tmp(p)
    }
    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
    fn s(&self, name: &str) -> String {
        self.path(name).to_string_lossy().into_owned()
    }
    fn pipe(&self) -> String {
        format!(
            r"\\.\pipe\escritorio-test-{}",
            self.0.file_name().unwrap().to_string_lossy()
        )
    }
}

impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Chave de 32 bytes no arquivo que o cliente lê (para servidores em --key-mode random, que não criam o arquivo).
fn write_key(t: &Tmp) {
    let k: Vec<u8> = (0..32u8)
        .map(|i| i.wrapping_mul(37).wrapping_add(11))
        .collect();
    std::fs::write(t.path("ctl.key"), k).unwrap();
}

struct Server {
    child: Child,
    log: PathBuf,
}

impl Server {
    fn log(&self) -> String {
        std::fs::read_to_string(&self.log).unwrap_or_default()
    }
    fn wait_log(&self, needle: &str, timeout: Duration) -> bool {
        let t0 = Instant::now();
        while t0.elapsed() < timeout {
            if self.log().contains(needle) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        false
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        // Árvore inteira: com um launcher (`low-cmd.exe /c node …`) o `node` é neto e `kill()` só mataria o cmd.
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill")
            .args(["/T", "/F", "/PID", &self.child.id().to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn start_server(t: &Tmp, extra: &[&str]) -> Server {
    start_server_with(t, extra, None)
}

/// Sem janela (regras §4.1).
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// `launcher` = executável que roda o `node` (ex.: uma cópia do `cmd.exe` rotulada com integridade baixa:
/// `low-cmd.exe /c node …`, para que o servidor herde o rótulo).
fn start_server_with(t: &Tmp, extra: &[&str], launcher: Option<&Path>) -> Server {
    let ready = t.path(&format!(
        "ready-{}",
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let log = t.path(&format!(
        "server-{}.log",
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let pipe = t.pipe();
    let key = t.s("ctl.key");
    let mut args: Vec<String> = vec![
        server_script().to_string_lossy().into_owned(),
        "--pipe".into(),
        pipe,
        "--key-file".into(),
        key,
        "--quiet".into(),
        "--log".into(),
        log.to_string_lossy().into_owned(),
        "--ready-file".into(),
        ready.to_string_lossy().into_owned(),
    ];
    args.extend(extra.iter().map(|s| s.to_string()));
    let mut cmd = match launcher {
        Some(l) => {
            use std::os::windows::process::CommandExt;
            let mut c = Command::new(l);
            c.arg("/c").arg("node").creation_flags(CREATE_NO_WINDOW);
            c
        }
        None => Command::new("node"),
    };
    let child = cmd
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn node");
    let t0 = Instant::now();
    while !ready.exists() {
        assert!(
            t0.elapsed() < Duration::from_secs(15),
            "server did not start"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    Server { child, log }
}

struct Out {
    code: i32,
    stdout: String,
    stderr: String,
    ms: u128,
}

impl Out {
    /// `t=<ms>` registrado pelo próprio cliente no `--trace`.
    fn trace_t(&self) -> u64 {
        let i = self.stderr.find(" t=").expect("t=") + 3;
        self.stderr[i..]
            .split("ms")
            .next()
            .unwrap()
            .parse()
            .unwrap()
    }
    fn silent(&self, code: &str) {
        assert_eq!(self.code, 0, "{}", self.stderr);
        assert_eq!(self.stdout, "", "stdout must be empty ({})", self.stderr);
        assert!(
            self.stderr.contains(&format!(": {code} ")),
            "expected {code}, got {}",
            self.stderr
        );
    }
}

fn client_args(t: &Tmp) -> Vec<String> {
    vec![
        "ctl".into(),
        "--escritorio-hook=v1".into(),
        "--config".into(),
        t.s("absent-config.json"),
        "--pipe".into(),
        t.pipe(),
        "--key-file".into(),
        t.s("ctl.key"),
        "--allow".into(),
        node_exe().into(),
        "--trace".into(),
    ]
}

fn run(exe: &str, args: &[String], input: &[u8], lad: &Tmp) -> Out {
    let t0 = Instant::now();
    let mut child = Command::new(exe)
        .args(args)
        .env("LOCALAPPDATA", &lad.0)
        // Nunca o perfil real (o binário com test-args nem lê a variável; o de produção usaria para o diagnóstico).
        .env("USERPROFILE", lad.path("home"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn ctl");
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
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        ms,
    }
}

fn ctl(t: &Tmp, extra: &[&str], input: &[u8]) -> Out {
    let mut args = client_args(t);
    args.extend(extra.iter().map(|s| s.to_string()));
    run(EXE, &args, input, t)
}

// ---------------------------------------------------------------------------------------------------------------- positivos

#[test]
fn pass_gives_empty_stdout() {
    let _g = serial();
    let t = Tmp::new("pass");
    let s = start_server(&t, &["--mode", "pass"]);
    ctl(&t, &[], &payload("PreToolUse.sub-b-bash.json")).silent("action-none");
    assert!(s.log().contains(r#""status":"none""#));
}

#[test]
fn message_for_target_has_exact_contract_shape() {
    let _g = serial();
    let t = Tmp::new("msg");
    let _s = start_server(
        &t,
        &[
            "--mode",
            "message",
            "--target",
            "spike-b",
            "--text",
            "ZEBRA-42 \"aspas\" \u{7}fim",
        ],
    );
    let o = ctl(&t, &[], &payload("PreToolUse.sub-b-bash.json"));
    assert_eq!(o.code, 0);
    assert_eq!(
        o.stdout,
        r#"{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"ZEBRA-42 \"aspas\" fim"}}"#
    );
    assert!(o.stderr.contains("emitted-message"));
}

#[test]
fn deny_for_target_has_exact_contract_shape() {
    let _g = serial();
    let t = Tmp::new("deny");
    let _s = start_server(&t, &["--mode", "deny", "--target", "acf6f1dfcffb269d2"]);
    let o = ctl(&t, &[], &payload("PreToolUse.sub-b-bash.json"));
    assert_eq!(o.code, 0);
    assert_eq!(o.stdout, DENY);
    assert!(o.stderr.contains("emitted-deny"));
}

#[test]
fn message_for_another_target_is_not_delivered() {
    let _g = serial();
    let t = Tmp::new("other");
    let _s = start_server(&t, &["--mode", "message", "--target", "main"]);
    ctl(&t, &[], &payload("PreToolUse.sub-b-bash.json")).silent("action-none");
    // O mesmo servidor entrega ao main.
    let o = ctl(&t, &[], &payload("PreToolUse.main-bash.json"));
    assert!(o.stdout.contains("additionalContext"), "{}", o.stderr);
}

#[test]
fn non_pretooluse_exits_without_connecting() {
    let _g = serial();
    let t = Tmp::new("notpre");
    let s = start_server(&t, &["--mode", "deny"]);
    for p in [
        "PostToolUse.sub-b-bash.json",
        "PermissionRequest.main-bash.json",
        "SessionStart.startup.json",
    ] {
        ctl(&t, &[], &payload(p)).silent("not-pretooluse");
    }
    std::thread::sleep(Duration::from_millis(100));
    let log = s.log();
    assert_eq!(log.lines().count(), 1, "server saw a connection: {log}");
    assert!(log.contains("listening"));
}

#[test]
fn oversized_stdin_sends_metadata_only_and_deny_is_delivered() {
    let _g = serial();
    let t = Tmp::new("big");
    let s = start_server(&t, &["--mode", "deny", "--target", "spike-b"]);
    // 2 MiB em tool_input; tool_use_id fica depois de tool_input, como no payload real.
    let mut p = String::from(
        r#"{"session_id":"2420a440-4efe-4f52-ba7b-770525fb8b92","agent_id":"acf6f1dfcffb269d2","agent_type":"spike-b","hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":""#,
    );
    p.push_str(&"x".repeat(2 * 1024 * 1024));
    p.push_str(r#""},"tool_use_id":"toolu_013Qnu47KAfHUYemaWETS5TZ"}"#);
    let o = ctl(&t, &[], p.as_bytes());
    assert_eq!(o.stdout, DENY, "{}", o.stderr);
    let log = s.log();
    assert!(log.contains(r#""truncated":true"#), "{log}");
    assert!(
        log.contains(&format!(r#""stdin_bytes":{}"#, p.len())),
        "{log}"
    );
}

#[test]
fn invalid_stdin_is_silent() {
    let _g = serial();
    let t = Tmp::new("inv");
    for input in [&b""[..], b"not json", b"[1,2]"] {
        ctl(&t, &[], input).silent("stdin-invalid");
    }
}

// ---------------------------------------------------------------------------------------------------------------- negativos

#[test]
fn neg_server_with_wrong_key() {
    let _g = serial();
    let t = Tmp::new("wrongkey");
    // Chave certa no arquivo; o servidor usa outra (aleatória, só em memória).
    write_key(&t);
    let s = start_server(&t, &["--mode", "deny", "--key-mode", "random"]);
    ctl(&t, &[], &payload("PreToolUse.main-bash.json")).silent("server-hmac-mismatch");
    // O cliente não mandou a requisição: o servidor nunca viu metadados.
    assert!(!s.log().contains("hook_event_name"), "{}", s.log());
}

#[test]
fn neg_server_image_not_in_allowlist() {
    let _g = serial();
    let t = Tmp::new("img");
    let s = start_server(&t, &["--mode", "deny"]);
    let mut args = client_args(&t);
    let i = args.iter().position(|a| a == "--allow").unwrap();
    args[i + 1] = r"C:\Windows\System32\cmd.exe".into();
    run(EXE, &args, &payload("PreToolUse.main-bash.json"), &t).silent("server-image-not-allowed");
    // Sem allowlist nenhuma (padrão do arquivo de configuração): ninguém é autenticado.
    args.drain(i..i + 2);
    run(EXE, &args, &payload("PreToolUse.main-bash.json"), &t).silent("server-image-not-allowed");
    assert!(!s.log().contains("hook_event_name"));
}

/// `icacls` sem janela; falha o teste se o comando falhar.
fn icacls(args: &[&str]) {
    use std::os::windows::process::CommandExt;
    let out = Command::new("icacls")
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .expect("icacls");
    assert!(
        out.status.success(),
        "icacls {args:?}: {}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn neg_server_with_low_integrity_is_refused() {
    // SEC-008: o servidor roda com a imagem permitida (node) e o mesmo SID, mas com rótulo de integridade baixo
    // (herdado de um cmd.exe rotulado Low; CreateProcess usa min(pai, arquivo)). A pasta temporária recebe o rótulo
    // Low para o servidor conseguir gravar o ready-file e o log.
    let _g = serial();
    let t = Tmp::new("lowil");
    write_key(&t);
    let low_cmd = t.path("low-cmd.exe");
    std::fs::copy(r"C:\Windows\System32\cmd.exe", &low_cmd).expect("copy cmd.exe");
    icacls(&[&t.0.to_string_lossy(), "/setintegritylevel", "(OI)(CI)Low"]);
    icacls(&[&low_cmd.to_string_lossy(), "/setintegritylevel", "Low"]);
    let s = start_server_with(&t, &["--mode", "deny"], Some(&low_cmd));
    let o = ctl(&t, &[], &payload("PreToolUse.main-bash.json"));
    o.silent("server-integrity-low");
    assert!(!s.log().contains("hook_event_name"), "{}", s.log());
    // O mesmo servidor com integridade normal é aceito (prova de que só o rótulo mudou).
    drop(s);
    let t2 = Tmp::new("medil");
    write_key(&t2);
    let s2 = start_server(&t2, &["--mode", "deny"]);
    assert_eq!(ctl(&t2, &[], &payload("PreToolUse.main-bash.json")).stdout, DENY);
    drop(s2);
}

#[test]
fn neg_key_readable_by_everyone_is_refused() {
    // SEC-021: chave com um ACE de permissão para Everyone (S-1-1-0) → `key-acl-weak`, antes do HELLO.
    let _g = serial();
    let t = Tmp::new("keyacl");
    write_key(&t);
    icacls(&[&t.s("ctl.key"), "/grant", "*S-1-1-0:R"]);
    let s = start_server(&t, &["--mode", "deny"]);
    ctl(&t, &[], &payload("PreToolUse.main-bash.json")).silent("key-acl-weak");
    assert!(!s.log().contains("hook_event_name"), "{}", s.log());
    // Removido o ACE, a mesma chave volta a ser aceita.
    icacls(&[&t.s("ctl.key"), "/remove:g", "*S-1-1-0"]);
    assert_eq!(ctl(&t, &[], &payload("PreToolUse.main-bash.json")).stdout, DENY);
}

#[test]
fn neg_impostor_holding_the_connection_hits_the_handshake_deadline() {
    let _g = serial();
    let t = Tmp::new("hold");
    write_key(&t);
    let _s = start_server(&t, &["--mode", "hold", "--key-mode", "random"]);
    let o = ctl(&t, &[], &payload("PreToolUse.main-bash.json"));
    o.silent("deadline");
    let inner = o.trace_t();
    eprintln!(
        "evidence hold: client gave up at t={inner}ms, wall={}ms",
        o.ms
    );
    assert!(
        (100..600).contains(&inner),
        "deadline at t={inner}ms (connect 20 + handshake 100)"
    );
}

#[test]
fn neg_forbidden_response_shapes_are_dropped() {
    let _g = serial();
    for (mode, code) in [
        ("evil", "response-unknown-action"),
        ("evil-allow", "response-unknown-action"),
        ("evil-extra", "response-extra-keys"),
        ("evil-huge", "response-too-big"),
        ("evil-badmac", "response-hmac-mismatch"),
    ] {
        let t = Tmp::new(mode);
        let _s = start_server(&t, &["--mode", mode]);
        let o = ctl(&t, &[], &payload("PreToolUse.main-bash.json"));
        o.silent(code);
        assert!(!o.stdout.contains("allow") && !o.stdout.contains("updatedInput"));
    }
}

#[test]
fn neg_pipe_absent_is_silent_and_fast() {
    let _g = serial();
    let t = Tmp::new("absent");
    let o = ctl(&t, &[], &payload("PreToolUse.main-bash.json"));
    o.silent("pipe-absent");
    eprintln!("evidence pipe-absent: t={}ms wall={}ms", o.trace_t(), o.ms);
    assert!(o.trace_t() < 50, "t={}", o.trace_t());
}

#[test]
fn usage_without_subcommand_is_silent() {
    let _g = serial();
    let t = Tmp::new("usage");
    let o = run(EXE, &[], b"{}", &t);
    assert_eq!((o.code, o.stdout.as_str(), o.stderr.as_str()), (0, "", ""));
    let o = run(EXE, &["observe".into(), "--trace".into()], b"{}", &t);
    o.silent("usage");
}

// ---------------------------------------------------------------------------------------------------------------- pausa

#[test]
fn pause_holds_every_connection_of_the_target_until_it_ends() {
    let _g = serial();
    let t = Tmp::new("pause");
    let _s = start_server(&t, &["--mode", "pause", "--pause-ms", "1500"]);
    let t0 = Instant::now();
    let input = payload("PreToolUse.main-bash.json");
    let first = {
        let args = client_args(&t);
        let input = input.clone();
        let lad = Tmp::new("pause-lad");
        std::thread::spawn(move || run(EXE, &args, &input, &lad))
    };
    std::thread::sleep(Duration::from_millis(400));
    // Segunda chamada em paralelo (o modelo pode emitir duas ferramentas juntas): também fica segura.
    let second = ctl(&t, &[], &input);
    let first = first.join().unwrap();
    let total = t0.elapsed().as_millis();
    eprintln!(
        "evidence pause 1500ms: first={}ms second={}ms (started +400ms) total={total}ms",
        first.ms, second.ms
    );
    first.silent("action-none");
    second.silent("action-none");
    assert!(first.ms >= 1400, "first released at {} ms", first.ms);
    assert!(
        second.ms >= 900,
        "second released at {} ms (started 400 ms later)",
        second.ms
    );
    assert!(total < 3000, "total {total} ms");
}

#[test]
fn pause_is_bounded_by_max_wait() {
    let _g = serial();
    let t = Tmp::new("maxwait");
    let _s = start_server(&t, &["--mode", "pause", "--pause-ms", "5000"]);
    let o = ctl(
        &t,
        &["--max-wait-ms", "300"],
        &payload("PreToolUse.main-bash.json"),
    );
    o.silent("deadline");
    let inner = o.trace_t();
    eprintln!("evidence max-wait 300ms: client gave up at t={inner}ms");
    assert!((300..800).contains(&inner), "gave up at t={inner}ms");
}

#[test]
fn parent_death_ends_the_client() {
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject,
    };

    let _g = serial();
    let t = Tmp::new("parent");
    let s = start_server(&t, &["--mode", "pause", "--pause-ms", "60000"]);
    let spec = serde_json::json!({
        "exe": EXE,
        "args": client_args(&t),
        "payload": repo_root()
            .join(r"tests\fixtures\spike\payloads\hooks\PreToolUse.main-bash.json")
            .to_string_lossy(),
        "lad": t.0.to_string_lossy(),
        "home": t.path("home").to_string_lossy(),
    });
    let script = "const s=JSON.parse(process.argv[process.argv.length-1]);\
        const c=require('child_process').spawn(s.exe,s.args,{stdio:['pipe','ignore','ignore'],windowsHide:true,env:{...process.env,LOCALAPPDATA:s.lad,USERPROFILE:s.home}});\
        c.stdin.end(require('fs').readFileSync(s.payload));\
        process.stdout.write(c.pid+'\\n');setInterval(()=>{},1000);";
    let mut parent = Command::new("node")
        .args(["-e", script, &spec.to_string()])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut line = String::new();
    BufReader::new(parent.stdout.take().unwrap())
        .read_line(&mut line)
        .unwrap();
    let pid: u32 = line.trim().parse().unwrap();
    assert!(s.wait_log("pausing", Duration::from_secs(5)), "{}", s.log());
    // SAFETY: handle do processo cliente (só SYNCHRONIZE), fechado no fim.
    let h = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
    assert!(!h.is_null());
    // Cliente ainda vivo durante a pausa.
    assert_ne!(unsafe { WaitForSingleObject(h, 200) }, WAIT_OBJECT_0);
    let t0 = Instant::now();
    parent.kill().unwrap();
    let _ = parent.wait();
    let r = unsafe { WaitForSingleObject(h, 3000) };
    let gone = t0.elapsed().as_millis();
    unsafe { CloseHandle(h) };
    eprintln!("evidence parent death: client gone {gone}ms after the parent was killed");
    assert_eq!(r, WAIT_OBJECT_0, "client still alive");
    assert!(gone < 500, "client exited {gone} ms after the parent");
    assert!(
        s.wait_log("client-closed", Duration::from_secs(2)),
        "{}",
        s.log()
    );
}

// ---------------------------------------------------------------------------------------------- diagnóstico (USO-01)

/// Linhas de `<diag>\ctl.jsonl` (ou outro arquivo): 5 chaves na ordem do §5, `hook` = ctl, só metadados.
fn diag_codes(file: &Path) -> Vec<String> {
    let text = std::fs::read_to_string(file).unwrap_or_default();
    let mut codes = Vec::new();
    for l in text.lines() {
        assert!(l.len() < 512, "{l}");
        assert!(l.starts_with("{\"schema_version\":1,\"ts\":\""), "{l}");
        assert!(l.contains("\",\"hook\":\"ctl\",\"code\":\""), "{l}");
        assert!(!l.contains('\\'), "a path in {l}");
        let v: serde_json::Value = serde_json::from_str(l).unwrap();
        assert_eq!(v.as_object().unwrap().len(), 5, "{l}");
        assert_eq!(v["version"], env!("CARGO_PKG_VERSION"));
        codes.push(v["code"].as_str().unwrap().to_string());
    }
    codes
}

#[test]
fn diag_records_a_wrong_key_archives_on_handshake_and_ignores_pipe_absent() {
    let _g = serial();
    let t = Tmp::new("diag");
    let spool = t.s("spool");
    let extra = ["--spool-dir", spool.as_str()];
    let diag = t.path("diag");
    let input = payload("PreToolUse.main-bash.json");
    // Servidor ausente (o app fechado) não é falha: nada gravado.
    ctl(&t, &extra, &input).silent("pipe-absent");
    assert!(!diag.exists());
    // Chave errada: falha gravada em <pai do spool>\diag\ctl.jsonl.
    write_key(&t);
    let s = start_server(&t, &["--mode", "pass", "--key-mode", "random"]);
    ctl(&t, &extra, &input).silent("server-hmac-mismatch");
    ctl(&t, &extra, &input).silent("server-hmac-mismatch");
    drop(s);
    assert_eq!(
        diag_codes(&diag.join("ctl.jsonl")),
        ["server-hmac-mismatch", "server-hmac-mismatch"]
    );
    // Servidor com a chave certa: o handshake completo (action-none) arquiva.
    let _s = start_server(&t, &["--mode", "pass"]);
    ctl(&t, &extra, &input).silent("action-none");
    assert!(!diag.join("ctl.jsonl").exists());
    assert_eq!(
        diag_codes(&diag.join("ctl.resolved.jsonl")),
        ["server-hmac-mismatch", "server-hmac-mismatch"]
    );
    // O observe não tem nada aqui; o binário de teste nunca usa USERPROFILE.
    assert!(!diag.join("observe.jsonl").exists());
    assert!(!t.path("home").exists());
}

#[test]
fn diag_default_folder_follows_the_default_spool_and_deadline_is_neutral() {
    let _g = serial();
    let t = Tmp::new("diagdef");
    write_key(&t);
    // Sem --spool-dir: o padrão de teste é %LOCALAPPDATA%\Escritorio\spool → diag em %LOCALAPPDATA%\Escritorio\diag.
    let _s = start_server(&t, &["--mode", "hold", "--key-mode", "random"]);
    ctl(&t, &[], &payload("PreToolUse.main-bash.json")).silent("deadline");
    assert!(!t.path(r"Escritorio\diag").exists(), "deadline of the ctl is neutral");
    drop(_s);
    let mut args = client_args(&t);
    let i = args.iter().position(|a| a == "--allow").unwrap();
    args[i + 1] = r"C:\Windows\System32\cmd.exe".into();
    let _s2 = start_server(&t, &["--mode", "deny"]);
    run(EXE, &args, &payload("PreToolUse.main-bash.json"), &t).silent("server-image-not-allowed");
    assert_eq!(
        diag_codes(&t.path(r"Escritorio\diag\ctl.jsonl")),
        ["server-image-not-allowed"]
    );
}

// ------------------------------------------------------------------------------------------- invocação de produção (config)

#[test]
fn production_invocation_reads_config_next_to_exe() {
    let _g = serial();
    let t = Tmp::new("prod");
    let bin = t.path("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let exe = bin.join("escritorio-hook-ctl.exe");
    std::fs::copy(EXE, &exe).unwrap();
    let _s = start_server(&t, &["--mode", "deny"]);
    let cfg = serde_json::json!({
        "schema_version": 1,
        "spool_dir": t.s("spool"),
        "key_file": t.s("ctl.key"),
        "pipe_name": t.pipe(),
        "allowed_server_images": [node_exe()],
        "connect_ms": 20,
        "handshake_ms": 100,
        "max_wait_ms": 570000
    });
    std::fs::write(bin.join("escritorio-hook.json"), cfg.to_string()).unwrap();
    let exe_s = exe.to_string_lossy().into_owned();
    // Exatamente o que o instalador grava no settings.json.
    let args = ["ctl".to_string(), "--escritorio-hook=v1".to_string()];
    let o = run(&exe_s, &args, &payload("PreToolUse.main-bash.json"), &t);
    assert_eq!(
        (o.code, o.stdout.as_str(), o.stderr.as_str()),
        (0, DENY, "")
    );

    // Chave desconhecida → arquivo inteiro ignorado → padrões (pipe escritorio-ctl-<SID>, allowlist vazia).
    let mut bad = cfg.clone();
    bad["extra"] = serde_json::json!(true);
    std::fs::write(bin.join("escritorio-hook.json"), bad.to_string()).unwrap();
    let args = [
        "ctl".to_string(),
        "--escritorio-hook=v1".to_string(),
        "--trace".to_string(),
    ];
    let o = run(&exe_s, &args, &payload("PreToolUse.main-bash.json"), &t);
    assert_eq!(o.code, 0);
    assert_eq!(o.stdout, "");
    assert!(o.stderr.contains("config-ignored"), "{}", o.stderr);
}
