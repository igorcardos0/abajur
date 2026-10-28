//! Wrappers Win32 usados pelos hooks: handles, SIDs, processo servidor do pipe e caminho canônico.

use std::ffi::{OsStr, OsString};
use std::os::windows::ffi::{OsStrExt, OsStringExt};

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_INSUFFICIENT_BUFFER, GetLastError, HANDLE, INVALID_HANDLE_VALUE, LocalFree,
};
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSidToSidW, GetSecurityInfo, SE_KERNEL_OBJECT,
};
use windows_sys::Win32::Security::{
    EqualSid, GetLengthSid, GetTokenInformation, IsValidSid, OWNER_SECURITY_INFORMATION,
    PSECURITY_DESCRIPTOR, PSID, TOKEN_QUERY, TOKEN_USER, TokenUser,
};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};

/// String UTF-16 terminada em NUL para as APIs `W`.
pub fn wide(s: &str) -> Vec<u16> {
    OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

/// Handle fechado no `Drop` (nulo e `INVALID_HANDLE_VALUE` são ignorados).
pub struct OwnedHandle(pub HANDLE);

// SAFETY: um handle de kernel do Windows pode ser usado de qualquer thread; a estrutura tem dono único.
unsafe impl Send for OwnedHandle {}

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
            // SAFETY: o handle pertence a esta estrutura e é fechado uma única vez.
            unsafe { CloseHandle(self.0) };
        }
    }
}

/// SID em bytes (cópia própria, validada por `IsValidSid`).
pub type Sid = Vec<u8>;

/// Copia um SID apontado por `p` (válido durante a chamada).
///
/// # Safety
/// `p` deve ser nulo ou apontar para um SID legível.
unsafe fn copy_sid(p: PSID) -> Option<Sid> {
    // SAFETY: garantido pelo chamador; IsValidSid é checado antes de ler o tamanho.
    unsafe {
        if p.is_null() || IsValidSid(p) == 0 {
            return None;
        }
        let n = GetLengthSid(p) as usize;
        if n == 0 {
            return None;
        }
        Some(std::slice::from_raw_parts(p as *const u8, n).to_vec())
    }
}

/// SID do usuário do token de `process` (`TokenUser`).
///
/// # Safety
/// `process` deve ser um handle de processo válido com `PROCESS_QUERY_LIMITED_INFORMATION` (ou o pseudo-handle atual).
unsafe fn token_user_sid(process: HANDLE) -> Option<Sid> {
    // SAFETY: buffers dimensionados pela própria API (duas chamadas); buffer de u64 garante o alinhamento do TOKEN_USER.
    unsafe {
        let mut tok: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(process, TOKEN_QUERY, &mut tok) == 0 {
            return None;
        }
        let tok = OwnedHandle(tok);
        let mut need = 0u32;
        if GetTokenInformation(tok.0, TokenUser, std::ptr::null_mut(), 0, &mut need) == 0
            && GetLastError() != ERROR_INSUFFICIENT_BUFFER
        {
            return None;
        }
        if need == 0 || need > 64 * 1024 {
            return None;
        }
        let mut buf = vec![0u64; (need as usize).div_ceil(8)];
        let mut len = 0u32;
        if GetTokenInformation(
            tok.0,
            TokenUser,
            buf.as_mut_ptr() as *mut core::ffi::c_void,
            (buf.len() * 8) as u32,
            &mut len,
        ) == 0
        {
            return None;
        }
        let tu = &*(buf.as_ptr() as *const TOKEN_USER);
        copy_sid(tu.User.Sid)
    }
}

/// SID do usuário do processo atual.
pub fn current_user_sid() -> Option<Sid> {
    // SAFETY: pseudo-handle do processo atual.
    unsafe { token_user_sid(GetCurrentProcess()) }
}

/// Cabeçalho do SID coerente com o tamanho do buffer (revisão 1, ≤ 15 subautoridades, 8 + 4·n bytes), antes de
/// entregar o ponteiro a qualquer API.
fn sid_bytes_plausible(b: &[u8]) -> bool {
    b.len() >= 8 && b[0] == 1 && b[1] <= 15 && b.len() >= 8 + 4 * usize::from(b[1])
}

/// Igualdade de SIDs por `EqualSid` (os dois precisam ser válidos). Usada nos passos 2 e 4 do contrato do pipe.
pub fn sid_eq(a: &[u8], b: &[u8]) -> bool {
    if !sid_bytes_plausible(a) || !sid_bytes_plausible(b) {
        return false;
    }
    // SAFETY: os buffers contêm o SID inteiro (checado acima); IsValidSid antes de EqualSid; nada é escrito.
    unsafe {
        let pa = a.as_ptr() as PSID;
        let pb = b.as_ptr() as PSID;
        IsValidSid(pa) != 0
            && IsValidSid(pb) != 0
            && GetLengthSid(pa) as usize <= a.len()
            && GetLengthSid(pb) as usize <= b.len()
            && EqualSid(pa, pb) != 0
    }
}

fn pwstr_to_string(p: *const u16) -> String {
    // SAFETY: `p` aponta para uma string terminada em NUL alocada pela API.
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

/// `S-1-5-21-…` de um SID.
pub fn sid_string(sid: &[u8]) -> Option<String> {
    if !sid_bytes_plausible(sid) {
        return None;
    }
    // SAFETY: SID validado; a string devolvida pela API é liberada com LocalFree.
    unsafe {
        let p = sid.as_ptr() as PSID;
        if IsValidSid(p) == 0 {
            return None;
        }
        let mut s: windows_sys::core::PWSTR = std::ptr::null_mut();
        if ConvertSidToStringSidW(p, &mut s) == 0 || s.is_null() {
            return None;
        }
        let r = pwstr_to_string(s);
        LocalFree(s as _);
        Some(r)
    }
}

/// SID a partir de `S-1-…` (usado nos testes de comparação de SID).
pub fn sid_from_string(s: &str) -> Option<Sid> {
    let w = wide(s);
    // SAFETY: a API aloca o SID; copiamos e liberamos com LocalFree.
    unsafe {
        let mut p: PSID = std::ptr::null_mut();
        if ConvertStringSidToSidW(w.as_ptr(), &mut p) == 0 {
            return None;
        }
        let r = copy_sid(p);
        LocalFree(p as _);
        r
    }
}

/// Dono (owner) do objeto de kernel do handle (`GetSecurityInfo`, `OWNER_SECURITY_INFORMATION`).
pub fn object_owner_sid(h: &OwnedHandle) -> Option<Sid> {
    // SAFETY: a API devolve um descritor alocado (liberado com LocalFree) e um ponteiro de dono dentro dele.
    unsafe {
        let mut owner: PSID = std::ptr::null_mut();
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        let rc = GetSecurityInfo(
            h.0,
            SE_KERNEL_OBJECT,
            OWNER_SECURITY_INFORMATION,
            &mut owner,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut sd,
        );
        if rc != 0 {
            return None;
        }
        let r = copy_sid(owner);
        if !sd.is_null() {
            LocalFree(sd as _);
        }
        r
    }
}

/// Caminho da imagem (`QueryFullProcessImageNameW`, formato Win32) do processo `pid`.
pub fn process_image(pid: u32) -> Option<String> {
    // SAFETY: handle fechado por OwnedHandle; buffer com o tamanho informado à API.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let h = OwnedHandle(h);
        let mut buf = vec![0u16; 32_768];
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

/// SID do usuário do token do processo `pid`.
pub fn process_sid(pid: u32) -> Option<Sid> {
    // SAFETY: handle fechado por OwnedHandle.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let h = OwnedHandle(h);
        token_user_sid(h.0)
    }
}

/// Caminho canônico para comparação com a allowlist: `canonicalize` (resolve links, como o alias do fnm) e minúsculas.
/// Se o caminho não existir, compara o texto em minúsculas (nunca casa com uma imagem real canonizada).
pub fn canon(p: &str) -> String {
    std::fs::canonicalize(p)
        .map(|x| x.to_string_lossy().to_lowercase())
        .unwrap_or_else(|_| p.to_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_sid_roundtrips_through_string() {
        let me = current_user_sid().expect("sid");
        let s = sid_string(&me).expect("string");
        assert!(s.starts_with("S-1-"));
        let back = sid_from_string(&s).expect("parse");
        assert!(sid_eq(&me, &back));
    }

    #[test]
    fn distinct_sids_are_not_equal() {
        // Contrato §4 passos 2 e 4 ("SID diferente"): o dono do pipe / token do servidor de outra conta é recusado.
        let me = current_user_sid().expect("sid");
        let system = sid_from_string("S-1-5-18").expect("system");
        let admins = sid_from_string("S-1-5-32-544").expect("admins");
        let other_user = sid_from_string("S-1-5-21-1-2-3-1001").expect("other");
        assert!(!sid_eq(&me, &system));
        assert!(!sid_eq(&me, &admins));
        assert!(!sid_eq(&me, &other_user));
        assert!(!sid_eq(&system, &admins));
        assert!(sid_eq(&system, &system.clone()));
    }

    #[test]
    fn invalid_sid_bytes_never_compare_equal() {
        let me = current_user_sid().expect("sid");
        assert!(!sid_eq(&[], &[]));
        assert!(!sid_eq(&[0u8; 4], &me));
        let mut bad = me.clone();
        bad[0] = 9; // revisão inválida
        assert!(!sid_eq(&bad, &me));
        assert!(!sid_eq(&me[..me.len() - 1], &me));
    }
}
