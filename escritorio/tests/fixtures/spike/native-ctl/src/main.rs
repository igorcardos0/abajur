//! escritorio-hook-ctl (spike O0-BE-01.1).
//!
//! Subcommands:
//! - `ctl`: synchronous PreToolUse hook. Talks to the control server over an authenticated named pipe and prints
//!   only one of the 3 allowed outputs (nothing | additionalContext | deny with a fixed reason).
//! - `observe`: async hook. Appends one envelope line to the spool and prints nothing.
//! - `diag`: spike diagnostics: prints the pipe owner, DACL (SDDL) and server process image (never used by hooks).
//!
//! Invariants for `ctl` and `observe`: exit code is always 0, stderr is silent unless `--trace` is passed, stdout is
//! empty or one of the allowed JSON shapes. Any failure means silence.

#![cfg(windows)]

use std::ffi::OsString;
use std::io::{Read, Write};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_FILE_NOT_FOUND, ERROR_PIPE_BUSY, GetLastError, HANDLE, INVALID_HANDLE_VALUE,
    LocalFree,
};
use windows_sys::Win32::Security::Authorization::{
    ConvertSecurityDescriptorToStringSecurityDescriptorW, ConvertSidToStringSidW, GetSecurityInfo,
    SDDL_REVISION_1, SE_KERNEL_OBJECT,
};
use windows_sys::Win32::Security::Cryptography::{
    BCRYPT_HMAC_SHA256_ALG_HANDLE, BCRYPT_SHA256_ALG_HANDLE, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
    BCryptGenRandom, BCryptHash,
};
use windows_sys::Win32::Security::{
    DACL_SECURITY_INFORMATION, EqualSid, GetTokenInformation, OWNER_SECURITY_INFORMATION,
    PSECURITY_DESCRIPTOR, PSID, TOKEN_QUERY, TOKEN_USER, TokenUser,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FILE_GENERIC_READ, FILE_GENERIC_WRITE, OPEN_EXISTING, ReadFile,
    SECURITY_IDENTIFICATION, SECURITY_SQOS_PRESENT, WriteFile,
};
use windows_sys::Win32::System::Pipes::{GetNamedPipeServerProcessId, WaitNamedPipeW};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, QueryFullProcessImageNameW,
    WaitForSingleObject,
};

const DENY_REASON: &str = "Parado pelo usuário via Escritório.";
const MAGIC: &[u8; 4] = b"ESC1";
const T_HELLO: u8 = 1;
const T_CHALLENGE: u8 = 2;
const T_REQUEST: u8 = 3;
const T_RESPONSE: u8 = 4;
const CTX_SERVER: &[u8] = b"escritorio-ctl/v1/server";
const CTX_CLIENT: &[u8] = b"escritorio-ctl/v1/client";
const CTX_RESP: &[u8] = b"escritorio-ctl/v1/response";
const MAX_RESPONSE: usize = 16 * 1024;
const MAX_CONTEXT_CHARS: usize = 9_000;
const STDIN_FULL_PARSE_LIMIT: usize = 1024 * 1024;
const STDIN_EDGE: usize = 64 * 1024;
const OBSERVE_STDIN_LIMIT: usize = 64 * 1024 * 1024;
const OBSERVE_WATCHDOG_MS: u64 = 2_000;

static TRACE: AtomicBool = AtomicBool::new(false);
/// Absolute deadline (ms since process start) checked by the watchdog thread. u64::MAX = disarmed.
static DEADLINE_MS: AtomicU64 = AtomicU64::new(u64::MAX);
static START: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();

fn now_ms() -> u64 {
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

fn trace(code: &str) {
    if TRACE.load(Ordering::Relaxed) {
        let mut pmc: windows_sys::Win32::System::ProcessStatus::PROCESS_MEMORY_COUNTERS =
            unsafe { std::mem::zeroed() };
        pmc.cb = std::mem::size_of_val(&pmc) as u32;
        let peak_kb = if unsafe {
            windows_sys::Win32::System::ProcessStatus::K32GetProcessMemoryInfo(
                GetCurrentProcess(),
                &mut pmc,
                pmc.cb,
            )
        } != 0
        {
            pmc.PeakWorkingSetSize / 1024
        } else {
            0
        };
        let _ = writeln!(
            std::io::stderr(),
            "escritorio-hook-ctl: {code} t={}ms peak_ws_kb={peak_kb}",
            now_ms()
        );
    }
}

/// Every exit path: silent, code 0.
fn silent(code: &str) -> ! {
    trace(code);
    let _ = std::io::stdout().flush();
    std::process::exit(0);
}

fn main() {
    let _ = START.set(Instant::now());
    std::panic::set_hook(Box::new(|_| silent("panic")));
    let args: Vec<String> = std::env::args().skip(1).collect();
    // SPIKE ONLY (experiment b, executable search order): a copy of this exe renamed to anything else (probe.exe,
    // node.exe) acts as a canary that records that it ran, its cwd and args. Not part of the production client.
    if let Some(stem) = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().into_owned()))
        && stem != "escritorio-hook-ctl"
    {
        let cwd = std::env::current_dir()
            .map(|p| p.display().to_string())
            .unwrap_or_default();
        let line = format!("canary {stem}.exe ran; cwd={cwd}; args={args:?}\n");
        let path = format!("{}\\canary-{stem}-exe.txt", spike_home());
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .append(true)
            .create(true)
            .open(path)
        {
            let _ = f.write_all(line.as_bytes());
        }
        std::process::exit(0);
    }
    if args.iter().any(|a| a == "--trace") {
        TRACE.store(true, Ordering::Relaxed);
    }
    match args.first().map(String::as_str) {
        Some("ctl") => ctl(&args[1..]),
        Some("observe") => observe(&args[1..]),
        Some("diag") => diag(&args[1..]),
        _ => silent("usage"),
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Arguments

struct Opts {
    pipe: String,
    key_file: String,
    allow: Vec<String>,
    connect_ms: u64,
    handshake_ms: u64,
    max_wait_ms: u64,
    spool_dir: Option<String>,
    no_redact_sim: bool,
}

fn spike_home() -> String {
    let base = std::env::var("LOCALAPPDATA").unwrap_or_default();
    format!("{base}\\Escritorio-spike")
}

fn parse_opts(args: &[String]) -> Opts {
    let mut o = Opts {
        pipe: r"\\.\pipe\escritorio-spike-ctl".to_string(),
        key_file: format!("{}\\ctl.key", spike_home()),
        allow: Vec::new(),
        connect_ms: 20,
        handshake_ms: 100,
        max_wait_ms: 590_000,
        spool_dir: None,
        no_redact_sim: false,
    };
    let mut i = 0;
    while i < args.len() {
        let next = args.get(i + 1).cloned().unwrap_or_default();
        match args[i].as_str() {
            "--pipe" => {
                // Accepts a bare name (escritorio-spike-ctl) or a full \\.\pipe\name path.
                o.pipe = if next.starts_with(r"\\") {
                    next
                } else {
                    format!(r"\\.\pipe\{next}")
                };
                i += 1;
            }
            "--key-file" => {
                o.key_file = next;
                i += 1;
            }
            "--allow" => {
                o.allow.push(next);
                i += 1;
            }
            "--connect-ms" => {
                o.connect_ms = next.parse().unwrap_or(o.connect_ms);
                i += 1;
            }
            "--handshake-ms" => {
                o.handshake_ms = next.parse().unwrap_or(o.handshake_ms);
                i += 1;
            }
            "--max-wait-ms" => {
                o.max_wait_ms = next.parse().unwrap_or(o.max_wait_ms);
                i += 1;
            }
            "--spool-dir" => {
                o.spool_dir = Some(next);
                i += 1;
            }
            "--no-redact-sim" => o.no_redact_sim = true,
            _ => {}
        }
        i += 1;
    }
    o
}

// ---------------------------------------------------------------------------------------------------------------------
// Watchdog: exits silently at the deadline or as soon as the parent process (Claude Code) is gone.

#[repr(C)]
struct ProcessBasicInformation {
    exit_status: i32,
    peb: *mut core::ffi::c_void,
    affinity: usize,
    base_priority: i32,
    unique_pid: usize,
    parent_pid: usize,
}

fn parent_handle() -> Option<HANDLE> {
    unsafe {
        let mut pbi: ProcessBasicInformation = std::mem::zeroed();
        let mut len = 0u32;
        let st = windows_sys::Wdk::System::Threading::NtQueryInformationProcess(
            GetCurrentProcess(),
            windows_sys::Wdk::System::Threading::ProcessBasicInformation,
            &mut pbi as *mut _ as *mut core::ffi::c_void,
            std::mem::size_of::<ProcessBasicInformation>() as u32,
            &mut len,
        );
        if st != 0 || pbi.parent_pid == 0 {
            return None;
        }
        let h = OpenProcess(PROCESS_SYNCHRONIZE, 0, pbi.parent_pid as u32);
        if h.is_null() { None } else { Some(h) }
    }
}

fn start_watchdog() {
    std::thread::spawn(|| {
        let parent = parent_handle();
        loop {
            let dl = DEADLINE_MS.load(Ordering::Relaxed);
            let now = now_ms();
            if now >= dl {
                silent("deadline");
            }
            let slice = (dl - now).min(25) as u32;
            match parent {
                // WAIT_OBJECT_0 = 0: parent exited.
                Some(h) => unsafe {
                    if WaitForSingleObject(h, slice) == 0 {
                        silent("parent-exited");
                    }
                },
                None => std::thread::sleep(Duration::from_millis(slice as u64)),
            }
        }
    });
}

fn arm(ms_from_now: u64) {
    DEADLINE_MS.store(now_ms().saturating_add(ms_from_now), Ordering::Relaxed);
}

// ---------------------------------------------------------------------------------------------------------------------
// Crypto (Windows CNG, no third-party crates)

fn random_bytes(buf: &mut [u8]) -> bool {
    unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            buf.as_mut_ptr(),
            buf.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        ) == 0
    }
}

fn hmac_sha256(key: &[u8], parts: &[&[u8]]) -> Option<[u8; 32]> {
    let msg: Vec<u8> = parts.concat();
    let mut out = [0u8; 32];
    let st = unsafe {
        BCryptHash(
            BCRYPT_HMAC_SHA256_ALG_HANDLE,
            key.as_ptr(),
            key.len() as u32,
            msg.as_ptr(),
            msg.len() as u32,
            out.as_mut_ptr(),
            32,
        )
    };
    (st == 0).then_some(out)
}

fn sha256(data: &[u8]) -> Option<[u8; 32]> {
    let mut out = [0u8; 32];
    let st = unsafe {
        BCryptHash(
            BCRYPT_SHA256_ALG_HANDLE,
            std::ptr::null(),
            0,
            data.as_ptr(),
            data.len() as u32,
            out.as_mut_ptr(),
            32,
        )
    };
    (st == 0).then_some(out)
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut d = 0u8;
    for (x, y) in a.iter().zip(b) {
        d |= x ^ y;
    }
    std::hint::black_box(d) == 0
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

// ---------------------------------------------------------------------------------------------------------------------
// Win32 helpers

fn wide(s: &str) -> Vec<u16> {
    std::ffi::OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

struct OwnedHandle(HANDLE);
impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
            unsafe { CloseHandle(self.0) };
        }
    }
}

fn token_user_sid(process: HANDLE) -> Option<Vec<u8>> {
    unsafe {
        let mut tok: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(process, TOKEN_QUERY, &mut tok) == 0 {
            return None;
        }
        let tok = OwnedHandle(tok);
        let mut buf = vec![0u8; 256];
        let mut len = 0u32;
        if GetTokenInformation(
            tok.0,
            TokenUser,
            buf.as_mut_ptr() as *mut _,
            buf.len() as u32,
            &mut len,
        ) == 0
        {
            return None;
        }
        let tu = &*(buf.as_ptr() as *const TOKEN_USER);
        let sid = tu.User.Sid;
        // Copy the SID bytes: revision(1) subcount(1) authority(6) + 4*subcount.
        let sub = *(sid as *const u8).add(1) as usize;
        let n = 8 + 4 * sub;
        Some(std::slice::from_raw_parts(sid as *const u8, n).to_vec())
    }
}

fn sid_string(sid: PSID) -> String {
    unsafe {
        let mut s: windows_sys::core::PWSTR = std::ptr::null_mut();
        if ConvertSidToStringSidW(sid, &mut s) == 0 {
            return "?".into();
        }
        let r = pwstr_to_string(s);
        LocalFree(s as _);
        r
    }
}

fn pwstr_to_string(p: windows_sys::core::PWSTR) -> String {
    unsafe {
        let mut n = 0;
        while *p.add(n) != 0 {
            n += 1;
        }
        OsString::from_wide(std::slice::from_raw_parts(p, n))
            .to_string_lossy()
            .into_owned()
    }
}

fn process_image(pid: u32) -> Option<String> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let h = OwnedHandle(h);
        let mut buf = vec![0u16; 1024];
        let mut len = buf.len() as u32;
        if QueryFullProcessImageNameW(h.0, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len) == 0 {
            return None;
        }
        Some(
            OsString::from_wide(&buf[..len as usize])
                .to_string_lossy()
                .into_owned(),
        )
    }
}

fn process_sid(pid: u32) -> Option<Vec<u8>> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let h = OwnedHandle(h);
        token_user_sid(h.0)
    }
}

fn canon(p: &str) -> String {
    std::fs::canonicalize(p)
        .map(|x| x.to_string_lossy().to_lowercase())
        .unwrap_or_else(|_| p.to_lowercase())
}

/// Opens the pipe as a client. Identification-level impersonation only: the server cannot act as us.
fn open_pipe(name: &str, connect_ms: u64) -> Result<OwnedHandle, &'static str> {
    let w = wide(name);
    for attempt in 0..2 {
        let h = unsafe {
            CreateFileW(
                w.as_ptr(),
                FILE_GENERIC_READ | FILE_GENERIC_WRITE,
                0,
                std::ptr::null(),
                OPEN_EXISTING,
                SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION,
                std::ptr::null_mut(),
            )
        };
        if h != INVALID_HANDLE_VALUE {
            return Ok(OwnedHandle(h));
        }
        let err = unsafe { GetLastError() };
        if err == ERROR_FILE_NOT_FOUND {
            return Err("pipe-absent");
        }
        if err == ERROR_PIPE_BUSY && attempt == 0 {
            unsafe { WaitNamedPipeW(w.as_ptr(), connect_ms as u32) };
            continue;
        }
        return Err("pipe-open-failed");
    }
    Err("pipe-busy")
}

/// (1) owner of the pipe object == current user; returns owner SID string for diagnostics.
fn pipe_owner_matches(h: HANDLE, me: &[u8]) -> Result<String, &'static str> {
    unsafe {
        let mut owner: PSID = std::ptr::null_mut();
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        let rc = GetSecurityInfo(
            h,
            SE_KERNEL_OBJECT,
            OWNER_SECURITY_INFORMATION,
            &mut owner,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut sd,
        );
        if rc != 0 || owner.is_null() {
            return Err("owner-query-failed");
        }
        let ok = EqualSid(owner, me.as_ptr() as PSID) != 0;
        let s = sid_string(owner);
        LocalFree(sd as _);
        if ok { Ok(s) } else { Err("owner-mismatch") }
    }
}

fn server_pid(h: HANDLE) -> Option<u32> {
    let mut pid = 0u32;
    (unsafe { GetNamedPipeServerProcessId(h, &mut pid) } != 0 && pid != 0).then_some(pid)
}

fn write_all(h: HANDLE, data: &[u8]) -> bool {
    let mut off = 0;
    while off < data.len() {
        let mut n = 0u32;
        let ok = unsafe {
            WriteFile(
                h,
                data[off..].as_ptr(),
                (data.len() - off) as u32,
                &mut n,
                std::ptr::null_mut(),
            )
        };
        if ok == 0 || n == 0 {
            return false;
        }
        off += n as usize;
    }
    true
}

fn read_exact(h: HANDLE, buf: &mut [u8]) -> bool {
    let mut off = 0;
    while off < buf.len() {
        let mut n = 0u32;
        let ok = unsafe {
            ReadFile(
                h,
                buf[off..].as_mut_ptr(),
                (buf.len() - off) as u32,
                &mut n,
                std::ptr::null_mut(),
            )
        };
        if ok == 0 || n == 0 {
            return false;
        }
        off += n as usize;
    }
    true
}

// ---------------------------------------------------------------------------------------------------------------------
// stdin

fn read_stdin(limit: usize) -> (Vec<u8>, Vec<u8>, usize) {
    // Returns (head-or-full, tail, total). If total <= limit, head holds everything and tail is empty.
    let mut stdin = std::io::stdin().lock();
    let mut head = Vec::with_capacity(16 * 1024);
    let mut chunk = vec![0u8; 64 * 1024];
    let mut total = 0usize;
    let mut tail: std::collections::VecDeque<u8> = std::collections::VecDeque::new();
    loop {
        let n = match stdin.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        total += n;
        if head.len() < limit {
            let take = n.min(limit - head.len());
            head.extend_from_slice(&chunk[..take]);
            tail.extend(&chunk[take..n]);
        } else {
            tail.extend(&chunk[..n]);
        }
        while tail.len() > STDIN_EDGE {
            tail.pop_front();
        }
    }
    (head, tail.into_iter().collect(), total)
}

/// Minimal extraction of a top-level string field (`"key":"value"`) for oversized payloads.
fn scan_str(buf: &[u8], key: &str) -> Option<String> {
    let pat = format!("\"{key}\":\"");
    let s = String::from_utf8_lossy(buf);
    let i = s.find(&pat)? + pat.len();
    let rest = &s[i..];
    let mut out = String::new();
    let mut esc = false;
    for c in rest.chars() {
        if esc {
            out.push(c);
            esc = false;
        } else if c == '\\' {
            esc = true;
        } else if c == '"' {
            return Some(out);
        } else {
            out.push(c);
        }
        if out.len() > 256 {
            return None;
        }
    }
    None
}

// ---------------------------------------------------------------------------------------------------------------------
// ctl

fn ctl(args: &[String]) -> ! {
    let o = parse_opts(args);
    // Phase 1: read stdin (bounded) and build the minimal request.
    let (head, tail, total) = read_stdin(STDIN_FULL_PARSE_LIMIT);
    start_watchdog();
    let fields = [
        "hook_event_name",
        "session_id",
        "agent_id",
        "agent_type",
        "tool_name",
        "tool_use_id",
    ];
    let mut req = serde_json::Map::new();
    req.insert("v".into(), 1.into());
    let truncated = total > STDIN_FULL_PARSE_LIMIT;
    if !truncated {
        let Ok(v) = serde_json::from_slice::<serde_json::Value>(&head) else {
            silent("stdin-invalid")
        };
        for f in fields {
            req.insert(
                f.into(),
                v.get(f)
                    .filter(|x| x.is_string())
                    .cloned()
                    .unwrap_or(serde_json::Value::Null),
            );
        }
    } else {
        for f in fields {
            let val =
                scan_str(&head[..head.len().min(STDIN_EDGE)], f).or_else(|| scan_str(&tail, f));
            req.insert(
                f.into(),
                val.map(Into::into).unwrap_or(serde_json::Value::Null),
            );
        }
    }
    req.insert("truncated".into(), truncated.into());
    req.insert("stdin_bytes".into(), (total as u64).into());
    if req.get("hook_event_name").and_then(|v| v.as_str()) != Some("PreToolUse") {
        silent("not-pretooluse");
    }
    let req_json = serde_json::to_vec(&serde_json::Value::Object(req)).unwrap_or_default();

    // Phase 2: connect + authenticate the server before sending anything.
    arm(o.connect_ms + o.handshake_ms);
    let pipe = match open_pipe(&o.pipe, o.connect_ms) {
        Ok(h) => h,
        Err(e) => silent(e),
    };
    let me = unsafe { token_user_sid(GetCurrentProcess()) }.unwrap_or_else(|| silent("self-sid"));
    if let Err(e) = pipe_owner_matches(pipe.0, &me) {
        silent(e);
    }
    let pid = server_pid(pipe.0).unwrap_or_else(|| silent("server-pid"));
    let image = process_image(pid).unwrap_or_else(|| silent("server-image"));
    let image_c = canon(&image);
    if !o.allow.iter().any(|a| canon(a) == image_c) {
        silent("server-image-not-allowed");
    }
    match process_sid(pid) {
        Some(s) if s == me => {}
        _ => silent("server-token-sid-mismatch"),
    }
    let key = match std::fs::read(&o.key_file) {
        Ok(k) if k.len() == 32 => k,
        _ => silent("key-unreadable"),
    };
    let mut nc = [0u8; 32];
    if !random_bytes(&mut nc) {
        silent("rng");
    }
    let mut hello = Vec::with_capacity(37);
    hello.extend_from_slice(MAGIC);
    hello.push(T_HELLO);
    hello.extend_from_slice(&nc);
    if !write_all(pipe.0, &hello) {
        silent("hello-write");
    }
    let mut ch = [0u8; 69];
    if !read_exact(pipe.0, &mut ch) || &ch[..4] != MAGIC || ch[4] != T_CHALLENGE {
        silent("challenge-read");
    }
    let ns = &ch[5..37];
    let mac_s = &ch[37..69];
    let expect = hmac_sha256(&key, &[CTX_SERVER, &nc, ns]).unwrap_or_else(|| silent("hmac"));
    if !ct_eq(&expect, mac_s) {
        silent("server-hmac-mismatch");
    }
    let mac_c = hmac_sha256(&key, &[CTX_CLIENT, ns, &nc]).unwrap_or_else(|| silent("hmac"));
    let mut msg = Vec::with_capacity(41 + req_json.len());
    msg.extend_from_slice(MAGIC);
    msg.push(T_REQUEST);
    msg.extend_from_slice(&mac_c);
    msg.extend_from_slice(&(req_json.len() as u32).to_le_bytes());
    msg.extend_from_slice(&req_json);
    if !write_all(pipe.0, &msg) {
        silent("request-write");
    }

    // Phase 3: wait for the decision (a held response = pause), bounded by max_wait_ms.
    arm(o.max_wait_ms);
    let mut hdr = [0u8; 41];
    if !read_exact(pipe.0, &mut hdr) || &hdr[..4] != MAGIC || hdr[4] != T_RESPONSE {
        silent("response-read");
    }
    let mac_r = &hdr[5..37];
    let len = u32::from_le_bytes([hdr[37], hdr[38], hdr[39], hdr[40]]) as usize;
    if len > MAX_RESPONSE {
        silent("response-too-big");
    }
    let mut body = vec![0u8; len];
    if !read_exact(pipe.0, &mut body) {
        silent("response-body");
    }
    let expect_r = hmac_sha256(&key, &[CTX_RESP, &nc, ns, &body]).unwrap_or_else(|| silent("hmac"));
    if !ct_eq(&expect_r, mac_r) {
        silent("response-hmac-mismatch");
    }
    DEADLINE_MS.store(u64::MAX, Ordering::Relaxed);
    let Ok(resp) = serde_json::from_slice::<serde_json::Value>(&body) else {
        silent("response-invalid")
    };
    // Strict allowlist of response shapes. Anything else (allow, ask, updatedInput, ...) is dropped.
    let obj = resp
        .as_object()
        .unwrap_or_else(|| silent("response-not-object"));
    let action = obj.get("action").and_then(|a| a.as_str()).unwrap_or("");
    let allowed_keys: &[&str] = match action {
        "none" | "deny" => &["action"],
        "message" => &["action", "text"],
        _ => silent("response-unknown-action"),
    };
    if obj.keys().any(|k| !allowed_keys.contains(&k.as_str())) {
        silent("response-extra-keys");
    }
    // The client builds the output itself (fixed key order); only the message text comes from the server.
    let s = match action {
        "none" => silent("action-none"),
        "deny" => {
            let reason = serde_json::to_string(DENY_REASON).unwrap_or_else(|_| silent("serialize"));
            format!(
                r#"{{"hookSpecificOutput":{{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":{reason}}}}}"#
            )
        }
        _ => {
            let text = obj
                .get("text")
                .and_then(|t| t.as_str())
                .unwrap_or_else(|| silent("message-no-text"));
            let clean: String = text
                .chars()
                .filter(|c| *c == '\n' || *c == '\t' || !c.is_control())
                .collect();
            if clean.is_empty() || clean.chars().count() > MAX_CONTEXT_CHARS {
                silent("message-size");
            }
            let ctx = serde_json::to_string(&clean).unwrap_or_else(|_| silent("serialize"));
            format!(
                r#"{{"hookSpecificOutput":{{"hookEventName":"PreToolUse","additionalContext":{ctx}}}}}"#
            )
        }
    };
    let mut so = std::io::stdout().lock();
    let _ = so.write_all(s.as_bytes());
    let _ = so.flush();
    trace(&format!("emitted-{action}"));
    std::process::exit(0);
}

// ---------------------------------------------------------------------------------------------------------------------
// observe

fn uuid_v7() -> Option<String> {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis() as u64;
    let mut r = [0u8; 10];
    if !random_bytes(&mut r) {
        return None;
    }
    let mut b = [0u8; 16];
    b[..6].copy_from_slice(&ms.to_be_bytes()[2..]);
    b[6] = 0x70 | (r[0] & 0x0f);
    b[7] = r[1];
    b[8] = 0x80 | (r[2] & 0x3f);
    b[9..].copy_from_slice(&r[3..10]);
    let h = hex(&b);
    Some(format!(
        "{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..]
    ))
}

fn civil(days: i64) -> (i64, u32, u32) {
    // Howard Hinnant's days_from_civil inverse.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn utc_now() -> (String, String) {
    let d = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let secs = d.as_secs() as i64;
    let (y, m, day) = civil(secs.div_euclid(86_400));
    let sod = secs.rem_euclid(86_400);
    let date = format!("{y:04}-{m:02}-{day:02}");
    let ts = format!(
        "{date}T{:02}:{:02}:{:02}.{:03}Z",
        sod / 3600,
        (sod / 60) % 60,
        sod % 60,
        d.subsec_millis()
    );
    (date, ts)
}

fn sanitize_session(id: &str) -> String {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if ok {
        id.to_string()
    } else {
        sha256(id.as_bytes())
            .map(|h| hex(&h))
            .unwrap_or_else(|| "invalid".into())
    }
}

/// ~40 representative patterns, only to measure the start-up + scan cost of a future `redact` (spike, not real rules).
const REDACT_SIM: &[&str] = &[
    r"sk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_\-]{20,}",
    r"sk-[A-Za-z0-9]{20,}",
    r"sk-proj-[A-Za-z0-9_\-]{20,}",
    r"gh[pousr]_[A-Za-z0-9]{36,}",
    r"github_pat_[A-Za-z0-9_]{22,}",
    r"glpat-[A-Za-z0-9_\-]{20,}",
    r"xox[abprs]-[A-Za-z0-9\-]{10,}",
    r"AKIA[0-9A-Z]{16}",
    r"ASIA[0-9A-Z]{16}",
    r"(?i)aws_secret_access_key\s*[:=]\s*\S+",
    r"AIza[0-9A-Za-z_\-]{35}",
    r"ya29\.[0-9A-Za-z_\-]+",
    r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----",
    r"-----BEGIN CERTIFICATE-----",
    r"eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}",
    r"(?i)bearer\s+[A-Za-z0-9._~+/\-]{16,}=*",
    r"(?i)basic\s+[A-Za-z0-9+/]{16,}=*",
    r"(?i)(?:password|passwd|pwd)\s*[:=]\s*\S+",
    r"(?i)(?:secret|token|api[_-]?key|apikey|access[_-]?key)\s*[:=]\s*\S+",
    r"(?i)client[_-]?secret\s*[:=]\s*\S+",
    r"(?i)authorization\s*:\s*\S+",
    r"(?i)x-api-key\s*:\s*\S+",
    r"(?i)(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp)://[^\s:@/]+:[^\s@/]+@",
    r"https?://[^\s:@/]+:[^\s@/]+@",
    r"sk_live_[0-9A-Za-z]{24,}",
    r"rk_live_[0-9A-Za-z]{24,}",
    r"pk_live_[0-9A-Za-z]{24,}",
    r"whsec_[0-9A-Za-z]{24,}",
    r"SG\.[A-Za-z0-9_\-]{22}\.[A-Za-z0-9_\-]{43}",
    r"key-[0-9a-f]{32}",
    r"npm_[A-Za-z0-9]{36}",
    r"pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_\-]{50,}",
    r"dop_v1_[a-f0-9]{64}",
    r"hf_[A-Za-z0-9]{34,}",
    r"(?i)DefaultEndpointsProtocol=https;AccountName=[^;]+;AccountKey=[^;]+",
    r"(?i)SharedAccessSignature=[^;\s]+",
    r"AccountKey=[A-Za-z0-9+/=]{40,}",
    r"[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}",
    r"\b[0-9]{4}[ -]?[0-9]{4}[ -]?[0-9]{4}[ -]?[0-9]{4}\b",
    r"(?i)\b(?:export|set)\s+[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*\s*=\s*\S+",
];

fn redact_sim(text: &str) -> usize {
    let mut hits = 0;
    for p in REDACT_SIM {
        if let Ok(re) = regex::Regex::new(p) {
            hits += re.find_iter(text).count();
        }
    }
    hits
}

fn observe(args: &[String]) -> ! {
    let o = parse_opts(args);
    arm(OBSERVE_WATCHDOG_MS);
    start_watchdog();
    let (head, _tail, total) = read_stdin(OBSERVE_STDIN_LIMIT);
    let (date, ts) = utc_now();
    let event_id = uuid_v7().unwrap_or_else(|| silent("uuid"));
    let project_dir = std::env::var("CLAUDE_PROJECT_DIR").ok();
    let text = String::from_utf8_lossy(&head);
    let parsed = if total <= OBSERVE_STDIN_LIMIT {
        serde_json::from_str::<serde_json::Value>(&text).ok()
    } else {
        None
    };
    let session = parsed
        .as_ref()
        .and_then(|v| v.get("session_id"))
        .and_then(|s| s.as_str())
        .unwrap_or("unknown")
        .to_string();
    if !o.no_redact_sim {
        std::hint::black_box(redact_sim(&text));
    }
    // Envelope in the contract's key order; only string values go through serde_json for escaping.
    let js = |s: &str| serde_json::to_string(s).unwrap_or_else(|_| "null".into());
    let pd = project_dir
        .as_deref()
        .map(js)
        .unwrap_or_else(|| "null".into());
    let prefix = format!(
        r#"{{"schema_version":1,"event_id":{},"spool_ts":{},"source":"hook","redact_version":"none","project_dir":{pd}"#,
        js(&event_id),
        js(&ts)
    );
    let line = match parsed {
        // Payload = exact stdin text; JSON whitespace newlines are flattened so the line stays one line.
        Some(_) => format!(
            "{prefix},\"payload\":{}}}\n",
            text.trim().replace(['\r', '\n'], " ")
        ),
        None => {
            let err = if total > OBSERVE_STDIN_LIMIT {
                "too_big"
            } else {
                "invalid_json"
            };
            format!(
                "{prefix},\"payload\":null,\"payload_error\":\"{err}\",\"stdin_bytes\":{total}}}\n"
            )
        }
    };
    let base = o
        .spool_dir
        .unwrap_or_else(|| format!("{}\\spool", spike_home()));
    let dir = format!("{base}\\{date}");
    if std::fs::create_dir_all(&dir).is_err() {
        silent("spool-dir");
    }
    let path = format!("{dir}\\{}.jsonl", sanitize_session(&session));
    match std::fs::OpenOptions::new()
        .append(true)
        .create(true)
        .open(&path)
    {
        Ok(mut f) => {
            // One WriteFile with FILE_APPEND_DATA: the whole line lands at the end of the file.
            let _ = f.write_all(line.as_bytes());
        }
        Err(_) => silent("spool-open"),
    }
    silent("observed");
}

// ---------------------------------------------------------------------------------------------------------------------
// diag (spike only)

fn diag(args: &[String]) -> ! {
    let o = parse_opts(args);
    let pipe = match open_pipe(&o.pipe, 1000) {
        Ok(h) => h,
        Err(e) => {
            println!("open: {e}");
            std::process::exit(0)
        }
    };
    unsafe {
        let mut owner: PSID = std::ptr::null_mut();
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        let rc = GetSecurityInfo(
            pipe.0,
            SE_KERNEL_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            &mut owner,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut sd,
        );
        if rc == 0 {
            let mut s: windows_sys::core::PWSTR = std::ptr::null_mut();
            if ConvertSecurityDescriptorToStringSecurityDescriptorW(
                sd,
                SDDL_REVISION_1,
                OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
                &mut s,
                std::ptr::null_mut(),
            ) != 0
            {
                println!("sddl: {}", pwstr_to_string(s));
                LocalFree(s as _);
            }
            println!("owner: {}", sid_string(owner));
            LocalFree(sd as _);
        } else {
            println!("GetSecurityInfo rc={rc}");
        }
        let me = token_user_sid(GetCurrentProcess()).unwrap_or_default();
        println!("me: {}", sid_string(me.as_ptr() as PSID));
    }
    match server_pid(pipe.0) {
        Some(pid) => println!("server_pid: {pid}\nserver_image: {:?}", process_image(pid)),
        None => println!("server_pid: ?"),
    }
    std::process::exit(0);
}
