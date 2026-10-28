//! `escritorio-hook-ctl.exe ctl` — hook síncrono de controle, registrado só em `PreToolUse` (REC-03).
//!
//! Fala com o servidor de controle do app por named pipe (`docs/contratos/controle-pipe.md` v0.1): autentica o servidor
//! na ordem do §4 (abertura com `SECURITY_IDENTIFICATION`, dono do pipe, imagem do processo na allowlist, SID do token,
//! desafio HMAC mútuo), envia só os metadados do §5 e imprime uma das três formas do §1, montadas pelo próprio cliente.
//!
//! Invariantes: código 0 sempre; stdout vazio em qualquer falha; stderr só com `--trace`; nunca `allow`, `ask`,
//! `updatedInput`, `updatedPermissions`, `continue` ou `systemMessage`. Sem servidor, sai em silêncio (`pipe-absent`).
#![cfg(windows)]

mod protocol;

use std::io::{Read, Write};

use hook_common::win::{self, OwnedHandle};
use hook_common::{config, crypto, run, stdin};
use windows_sys::Win32::Foundation::{
    ERROR_FILE_NOT_FOUND, ERROR_PIPE_BUSY, GENERIC_READ, GENERIC_WRITE, GetLastError, HANDLE,
    INVALID_HANDLE_VALUE,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FILE_TYPE_PIPE, GetFileType, OPEN_EXISTING, ReadFile, SECURITY_IDENTIFICATION,
    SECURITY_SQOS_PRESENT, WriteFile,
};
use windows_sys::Win32::System::Pipes::{GetNamedPipeServerProcessId, WaitNamedPipeW};

use crate::protocol::{
    CHALLENGE_LEN, CTX_CLIENT, CTX_RESP, CTX_SERVER, Decision, MAGIC, MAX_RESPONSE,
    RESPONSE_HEADER_LEN, STDIN_EDGE, STDIN_FULL_PARSE_LIMIT, T_CHALLENGE, T_RESPONSE,
};

const NAME: &str = "escritorio-hook-ctl";
/// Prazo para o Claude Code entregar o stdin inteiro.
const STDIN_MS: u64 = 2_000;
const KEY_LEN: usize = 32;

fn main() {
    let args = hook_common::args();
    run::init(NAME, &args);
    match args.first().map(String::as_str) {
        Some("ctl") => ctl(&args[1..]),
        _ => run::silent("usage"),
    }
}

fn ctl(args: &[String]) -> ! {
    // Fase 1: stdin limitado → requisição mínima. O watchdog já vigia o pai e o prazo de leitura.
    run::arm(STDIN_MS);
    run::start_watchdog(true);
    let cfg = config::load(args);
    if cfg.source == config::Source::FileIgnored {
        run::trace("config-ignored");
    }
    let input = stdin::read_stdin(STDIN_FULL_PARSE_LIMIT, STDIN_EDGE);
    let req = protocol::build_request(&input).unwrap_or_else(|code| run::silent(code));
    drop(input);
    if req.hook_event_name.as_deref() != Some("PreToolUse") {
        run::silent("not-pretooluse");
    }

    // Fase 2: conectar e autenticar o servidor antes de enviar a requisição (contrato §4).
    run::arm(cfg.connect_ms.saturating_add(cfg.handshake_ms));
    let me = win::current_user_sid().unwrap_or_else(|| run::silent("self-sid"));
    let me_str = win::sid_string(&me).unwrap_or_else(|| run::silent("self-sid"));
    let pipe_name = cfg
        .pipe_path(&me_str)
        .unwrap_or_else(|| run::silent("pipe-name-invalid"));
    let pipe = open_pipe(&pipe_name, cfg.connect_ms).unwrap_or_else(|code| run::silent(code));
    if let Err(code) = authenticate_server(&pipe, &me, &cfg.allowed_server_images) {
        run::silent(code);
    }
    let key = read_key(cfg.key_file.as_deref()).unwrap_or_else(|| run::silent("key-unreadable"));
    let mut nc = [0u8; 32];
    if !crypto::random_bytes(&mut nc) {
        run::silent("rng");
    }
    if !write_all(pipe.0, &protocol::hello(&nc)) {
        run::silent("hello-write");
    }
    let mut ch = [0u8; CHALLENGE_LEN];
    if !read_exact(pipe.0, &mut ch) || &ch[..4] != MAGIC || ch[4] != T_CHALLENGE {
        run::silent("challenge-read");
    }
    let ns: [u8; 32] = ch[5..37]
        .try_into()
        .unwrap_or_else(|_| run::silent("challenge-read"));
    let expect =
        crypto::hmac_sha256(&key, &[CTX_SERVER, &nc, &ns]).unwrap_or_else(|| run::silent("hmac"));
    if !crypto::ct_eq(&expect, &ch[37..69]) {
        run::silent("server-hmac-mismatch");
    }
    let mac_c =
        crypto::hmac_sha256(&key, &[CTX_CLIENT, &ns, &nc]).unwrap_or_else(|| run::silent("hmac"));
    if !write_all(pipe.0, &protocol::request_message(&mac_c, &req.json)) {
        run::silent("request-write");
    }

    // Fase 3: esperar a decisão (resposta segurada = pausa), no máximo `max_wait_ms` (REC-04).
    run::arm(cfg.max_wait_ms);
    let mut hdr = [0u8; RESPONSE_HEADER_LEN];
    if !read_exact(pipe.0, &mut hdr) || &hdr[..4] != MAGIC || hdr[4] != T_RESPONSE {
        run::silent("response-read");
    }
    let len = u32::from_le_bytes([hdr[37], hdr[38], hdr[39], hdr[40]]) as usize;
    if len > MAX_RESPONSE {
        run::silent("response-too-big");
    }
    let mut body = vec![0u8; len];
    if !read_exact(pipe.0, &mut body) {
        run::silent("response-body");
    }
    let expect_r = crypto::hmac_sha256(&key, &[CTX_RESP, &nc, &ns, &body])
        .unwrap_or_else(|| run::silent("hmac"));
    if !crypto::ct_eq(&expect_r, &hdr[5..37]) {
        run::silent("response-hmac-mismatch");
    }
    drop(pipe);
    let decision = protocol::decide(&body).unwrap_or_else(|code| run::silent(code));
    let (out, code) = match &decision {
        Decision::None => run::silent("action-none"),
        Decision::Deny => (protocol::render(&decision), "emitted-deny"),
        Decision::Message(_) => (protocol::render(&decision), "emitted-message"),
    };
    // A partir daqui o prazo não corta mais a escrita do stdout (o pai morto ainda encerra).
    run::disarm();
    if let Some(s) = out {
        let mut so = std::io::stdout().lock();
        let _ = so.write_all(s.as_bytes());
        let _ = so.flush();
    }
    run::silent(code);
}

/// Passo 1: abre como cliente com `SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION` (o servidor só identifica, nunca
/// se passa pelo cliente). `ERROR_PIPE_BUSY` → `WaitNamedPipeW(connect_ms)` e uma nova tentativa.
fn open_pipe(name: &str, connect_ms: u64) -> Result<OwnedHandle, &'static str> {
    let w = win::wide(name);
    for attempt in 0..2 {
        // SAFETY: nome UTF-16 terminado em NUL; sem SECURITY_ATTRIBUTES nem template.
        let h = unsafe {
            CreateFileW(
                w.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                0,
                std::ptr::null(),
                OPEN_EXISTING,
                SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION,
                std::ptr::null_mut(),
            )
        };
        if h != INVALID_HANDLE_VALUE {
            let h = OwnedHandle(h);
            // SAFETY: handle válido.
            if unsafe { GetFileType(h.0) } != FILE_TYPE_PIPE {
                return Err("pipe-open-failed");
            }
            return Ok(h);
        }
        // SAFETY: leitura do último erro da thread.
        match unsafe { GetLastError() } {
            ERROR_FILE_NOT_FOUND => return Err("pipe-absent"),
            ERROR_PIPE_BUSY if attempt == 0 => {
                // SAFETY: nome válido; o prazo total ainda é limitado pelo watchdog.
                unsafe { WaitNamedPipeW(w.as_ptr(), connect_ms.min(u64::from(u32::MAX)) as u32) };
            }
            ERROR_PIPE_BUSY => return Err("pipe-busy"),
            _ => return Err("pipe-open-failed"),
        }
    }
    Err("pipe-busy")
}

/// Passos 2 a 4 do contrato §4: dono do pipe = meu SID; PID do servidor → imagem canônica na allowlist; SID do token
/// do servidor = meu SID.
fn authenticate_server(
    pipe: &OwnedHandle,
    me: &[u8],
    allow: &[String],
) -> Result<(), &'static str> {
    let owner = win::object_owner_sid(pipe).ok_or("owner-query-failed")?;
    if !win::sid_eq(&owner, me) {
        return Err("owner-mismatch");
    }
    let mut pid = 0u32;
    // SAFETY: handle de pipe válido; saída em `pid`.
    if unsafe { GetNamedPipeServerProcessId(pipe.0, &mut pid) } == 0 || pid == 0 {
        return Err("server-pid");
    }
    let image = win::process_image(pid).ok_or("server-image")?;
    let image = win::canon(&image);
    if !allow.iter().any(|a| win::canon(a) == image) {
        return Err("server-image-not-allowed");
    }
    match win::process_sid(pid) {
        Some(sid) if win::sid_eq(&sid, me) => Ok(()),
        _ => Err("server-token-sid-mismatch"),
    }
}

/// Chave de 32 bytes exatos (arquivo com mais ou menos bytes = recusado).
fn read_key(path: Option<&std::path::Path>) -> Option<Vec<u8>> {
    let f = std::fs::File::open(path?).ok()?;
    let mut key = Vec::with_capacity(KEY_LEN + 1);
    f.take(KEY_LEN as u64 + 1).read_to_end(&mut key).ok()?;
    (key.len() == KEY_LEN).then_some(key)
}

fn write_all(h: HANDLE, data: &[u8]) -> bool {
    let mut off = 0;
    while off < data.len() {
        let mut n = 0u32;
        let chunk = (data.len() - off).min(u32::MAX as usize) as u32;
        // SAFETY: buffer válido de `chunk` bytes; I/O síncrono.
        let ok = unsafe { WriteFile(h, data[off..].as_ptr(), chunk, &mut n, std::ptr::null_mut()) };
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
        let chunk = (buf.len() - off).min(u32::MAX as usize) as u32;
        // SAFETY: buffer válido de `chunk` bytes; I/O síncrono.
        let ok = unsafe {
            ReadFile(
                h,
                buf[off..].as_mut_ptr(),
                chunk,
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
