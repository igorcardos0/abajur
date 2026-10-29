//! Ciclo de vida do processo de hook: toda saída é silenciosa e com código 0 (SR-002, SR-003, contrato do pipe §1).
//!
//! - [`init`] registra o nome do binário, liga `--trace` e instala o gancho de pânico (pânico → `silent("panic")`, sem a
//!   mensagem do pânico, que pode conter dados do payload);
//! - [`trace`] é o **único** ponto que escreve em stderr, e só com `--trace`: `<binário>: <código> t=<ms>ms peak_ws_kb=<kb>`;
//! - [`start_watchdog`] encerra o processo no prazo armado por [`arm`] e, se pedido, assim que o processo pai morrer;
//! - [`set_diag`] (USO-01, chamado logo depois do `config::load`) liga o diagnóstico: a partir daí [`silent`] e a
//!   saída do watchdog aplicam a política de [`crate::diag::outcome`] ao código (falha → uma linha só com metadados em
//!   `<pasta>\<hook>.jsonl`; sucesso → arquiva as falhas ativas). Antes de ligado, nada toca o disco (`usage`,
//!   `version`). Uma única vez por processo: um pânico durante a gravação, ou o watchdog disparando no meio dela, não
//!   grava de novo.

use std::io::Write;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{
    ERROR_INVALID_PARAMETER, FILETIME, GetLastError, HANDLE, WAIT_OBJECT_0,
};
use windows_sys::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_SYNCHRONIZE, TerminateProcess, WaitForSingleObject,
};

use crate::diag;
use crate::win::OwnedHandle;

static TRACE: AtomicBool = AtomicBool::new(false);
/// Diagnóstico ligado por [`set_diag`].
static DIAG: OnceLock<DiagState> = OnceLock::new();
/// O diagnóstico já foi acionado nesta execução (por [`silent`] ou pelo watchdog).
static DIAG_TAKEN: AtomicBool = AtomicBool::new(false);

struct DiagState {
    hook: diag::Hook,
    dirs: Vec<PathBuf>,
    version: &'static str,
}
static NAME: OnceLock<&'static str> = OnceLock::new();
static START: OnceLock<Instant> = OnceLock::new();
/// Prazo absoluto (ms desde o início do processo) vigiado pelo watchdog. `u64::MAX` = desarmado.
static DEADLINE_MS: AtomicU64 = AtomicU64::new(u64::MAX);

/// Primeira chamada de `main`: nome do binário para o `--trace`, flag `--trace` e gancho de pânico.
pub fn init(name: &'static str, args: &[String]) {
    START.get_or_init(Instant::now);
    let _ = NAME.set(name);
    if args.iter().any(|a| a == "--trace") {
        TRACE.store(true, Ordering::Relaxed);
    }
    std::panic::set_hook(Box::new(|_| silent("panic")));
}

/// Milissegundos desde [`init`].
pub fn now_ms() -> u64 {
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

pub fn trace_enabled() -> bool {
    TRACE.load(Ordering::Relaxed)
}

fn peak_working_set_kb() -> usize {
    // SAFETY: estrutura POD zerada e tamanho correto; o pseudo-handle do processo atual não precisa ser fechado.
    unsafe {
        let mut pmc: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
        pmc.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
        if K32GetProcessMemoryInfo(GetCurrentProcess(), &mut pmc, pmc.cb) != 0 {
            pmc.PeakWorkingSetSize / 1024
        } else {
            0
        }
    }
}

/// Diagnóstico só com `--trace`: código fixo (contrato §7) + tempo + memória de pico. Nunca recebe dados do payload,
/// do ambiente ou dos argumentos.
pub fn trace(code: &str) {
    if trace_enabled() {
        let name = NAME.get().copied().unwrap_or("escritorio-hook");
        let _ = writeln!(
            std::io::stderr(),
            "{name}: {code} t={}ms peak_ws_kb={}",
            now_ms(),
            peak_working_set_kb()
        );
    }
}

/// Liga o diagnóstico (USO-01): `dirs` vem de [`diag::dirs`] e `version` é o `CARGO_PKG_VERSION` do binário. Só a
/// primeira chamada vale.
pub fn set_diag(hook: diag::Hook, dirs: Vec<PathBuf>, version: &'static str) {
    let _ = DIAG.set(DiagState {
        hook,
        dirs,
        version,
    });
}

/// Aplica a política do diagnóstico ao código de saída, uma vez por processo. Nunca escreve em stdout/stderr.
fn diag_report(code: &str) {
    let Some(d) = DIAG.get() else { return };
    if DIAG_TAKEN.swap(true, Ordering::AcqRel) {
        return;
    }
    diag::report(d.hook, &d.dirs, code, d.version);
}

/// Saída normal do fluxo principal: registra o código (com `--trace`), aplica o diagnóstico e sai com 0. stdout nunca
/// recebe nada aqui.
pub fn silent(code: &str) -> ! {
    trace(code);
    diag_report(code);
    let _ = std::io::stdout().flush();
    std::process::exit(0);
}

/// Saída do watchdog: `TerminateProcess` em vez de `ExitProcess`, para não depender de travas que a thread principal
/// possa estar segurando (heap, loader, stdin) no momento do corte. O diagnóstico é aplicado antes (prazo do observe =
/// falha; prazo e pai morto do ctl = neutros), a não ser que a thread principal já o tenha acionado.
fn terminate(code: &str) -> ! {
    trace(code);
    diag_report(code);
    // SAFETY: encerra o próprio processo com código 0.
    unsafe {
        TerminateProcess(GetCurrentProcess(), 0);
    }
    std::process::exit(0);
}

/// Arma o prazo para `ms` a partir de agora (substitui o anterior).
pub fn arm(ms: u64) {
    DEADLINE_MS.store(now_ms().saturating_add(ms), Ordering::Relaxed);
}

/// Desarma o prazo (o watchdog continua vigiando o pai, se pedido).
pub fn disarm() {
    DEADLINE_MS.store(u64::MAX, Ordering::Relaxed);
}

#[repr(C)]
struct ProcessBasicInformation {
    exit_status: i32,
    peb: *mut core::ffi::c_void,
    affinity: usize,
    base_priority: i32,
    unique_pid: usize,
    parent_pid: usize,
}

fn creation_time(h: HANDLE) -> Option<u64> {
    // SAFETY: FILETIMEs zerados preenchidos pela API; `h` tem PROCESS_QUERY_LIMITED_INFORMATION.
    unsafe {
        let mut c: FILETIME = std::mem::zeroed();
        let mut e: FILETIME = std::mem::zeroed();
        let mut k: FILETIME = std::mem::zeroed();
        let mut u: FILETIME = std::mem::zeroed();
        if GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u) == 0 {
            return None;
        }
        Some((u64::from(c.dwHighDateTime) << 32) | u64::from(c.dwLowDateTime))
    }
}

/// Pai do processo atual. `Err(())` = o pai já morreu (PID inexistente ou reutilizado por um processo mais novo que nós);
/// `Ok(None)` = não deu para saber (sem vigilância do pai).
fn parent_process() -> Result<Option<OwnedHandle>, ()> {
    // SAFETY: estrutura zerada do tamanho exato pedido por ProcessBasicInformation; handles fechados por OwnedHandle.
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
            return Ok(None);
        }
        let h = OpenProcess(
            PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
            0,
            pbi.parent_pid as u32,
        );
        if h.is_null() {
            // ERROR_INVALID_PARAMETER = não existe processo com esse PID: o pai já morreu. Outro erro (acesso negado):
            // segue sem vigiar o pai (o prazo continua valendo).
            return if GetLastError() == ERROR_INVALID_PARAMETER {
                Err(())
            } else {
                Ok(None)
            };
        }
        let parent = OwnedHandle(h);
        // PID reutilizado: um processo criado depois de nós não pode ser o nosso pai.
        if let (Some(p), Some(me)) = (creation_time(parent.0), creation_time(GetCurrentProcess()))
            && p > me
        {
            return Err(());
        }
        Ok(Some(parent))
    }
}

/// Inicia a thread do watchdog. Ela sai (código 0, stdout vazio) quando o prazo de [`arm`] passa e, com
/// `watch_parent`, assim que o processo pai termina (contrato do pipe §6: o cliente some junto com o Claude Code).
pub fn start_watchdog(watch_parent: bool) {
    let parent = if watch_parent {
        match parent_process() {
            Ok(p) => p,
            Err(()) => terminate("parent-exited"),
        }
    } else {
        None
    };
    std::thread::spawn(move || {
        loop {
            let dl = DEADLINE_MS.load(Ordering::Relaxed);
            let now = now_ms();
            if now >= dl {
                terminate("deadline");
            }
            let slice = (dl - now).min(25) as u32;
            match &parent {
                // SAFETY: handle válido com SYNCHRONIZE, mantido vivo pela thread.
                Some(h) => unsafe {
                    if WaitForSingleObject(h.0, slice) == WAIT_OBJECT_0 {
                        terminate("parent-exited");
                    }
                },
                None => std::thread::sleep(Duration::from_millis(u64::from(slice))),
            }
        }
    });
}
