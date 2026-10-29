//! Wrappers Win32 usados pelos hooks: handles, SIDs, processo servidor do pipe e caminho canônico.

use std::ffi::{OsStr, OsString};
use std::os::windows::ffi::{OsStrExt, OsStringExt};

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_INSUFFICIENT_BUFFER, GetLastError, HANDLE, INVALID_HANDLE_VALUE, LocalFree,
};
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSidToSidW, GetSecurityInfo, SE_FILE_OBJECT,
    SE_KERNEL_OBJECT,
};
use windows_sys::Win32::Security::{
    ACCESS_ALLOWED_ACE, ACE_HEADER, ACL, DACL_SECURITY_INFORMATION, EqualSid, GetAce,
    GetLengthSid, GetSidSubAuthority,
    GetSidSubAuthorityCount, GetTokenInformation, IsValidSid, OWNER_SECURITY_INFORMATION,
    PSECURITY_DESCRIPTOR, PSID, TOKEN_INFORMATION_CLASS, TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
    TOKEN_USER, TokenIntegrityLevel, TokenIsAppContainer, TokenUser,
};
use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};

/// RID do nível de integridade "médio" (`SECURITY_MANDATORY_MEDIUM_RID`, `winnt.h`). Abaixo disto (baixo, não
/// confiável) o processo não pode ser o servidor de controle (SEC-008).
pub const SECURITY_MANDATORY_MEDIUM_RID: u32 = 0x2000;
/// Tamanho máximo aceito para uma informação de token.
const MAX_TOKEN_INFO: u32 = 64 * 1024;
/// `ACE_HEADER.AceType` (`winnt.h`; o `windows-sys` só os expõe em `System::SystemServices`).
const ACCESS_ALLOWED_ACE_TYPE: u8 = 0;
const ACCESS_DENIED_ACE_TYPE: u8 = 1;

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

/// Uma informação do token `tok` (`GetTokenInformation`, duas chamadas), num buffer de `u64` (alinhado para qualquer
/// estrutura `TOKEN_*`).
///
/// # Safety
/// `tok` deve ser um handle de token válido com `TOKEN_QUERY`.
unsafe fn token_info(tok: HANDLE, class: TOKEN_INFORMATION_CLASS) -> Option<Vec<u64>> {
    // SAFETY: buffers dimensionados pela própria API; o chamador garante o handle.
    unsafe {
        let mut need = 0u32;
        if GetTokenInformation(tok, class, std::ptr::null_mut(), 0, &mut need) == 0
            && GetLastError() != ERROR_INSUFFICIENT_BUFFER
        {
            return None;
        }
        if need == 0 || need > MAX_TOKEN_INFO {
            return None;
        }
        let mut buf = vec![0u64; (need as usize).div_ceil(8)];
        let mut len = 0u32;
        if GetTokenInformation(
            tok,
            class,
            buf.as_mut_ptr() as *mut core::ffi::c_void,
            (buf.len() * 8) as u32,
            &mut len,
        ) == 0
        {
            return None;
        }
        Some(buf)
    }
}

/// SID do usuário (`TokenUser`) do token `tok`.
///
/// # Safety
/// `tok` deve ser um handle de token válido com `TOKEN_QUERY`.
unsafe fn token_user_sid_of(tok: HANDLE) -> Option<Sid> {
    // SAFETY: o buffer veio de `TokenUser` com o tamanho que a API pediu.
    unsafe {
        let buf = token_info(tok, TokenUser)?;
        let tu = &*(buf.as_ptr() as *const TOKEN_USER);
        copy_sid(tu.User.Sid)
    }
}

/// SID do usuário do token de `process` (`TokenUser`).
///
/// # Safety
/// `process` deve ser um handle de processo válido com `PROCESS_QUERY_LIMITED_INFORMATION` (ou o pseudo-handle atual).
unsafe fn token_user_sid(process: HANDLE) -> Option<Sid> {
    // SAFETY: handle garantido pelo chamador; o token é fechado por OwnedHandle.
    unsafe {
        let mut tok: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(process, TOKEN_QUERY, &mut tok) == 0 {
            return None;
        }
        let tok = OwnedHandle(tok);
        token_user_sid_of(tok.0)
    }
}

/// SID do usuário do processo atual.
pub fn current_user_sid() -> Option<Sid> {
    // SAFETY: pseudo-handle do processo atual.
    unsafe { token_user_sid(GetCurrentProcess()) }
}

/// O que o cliente do pipe precisa saber do processo servidor, tudo tirado de **um** handle de processo e de **um**
/// handle de token (SEC-019: nada de reabrir o PID entre um passo e outro).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcessInfo {
    /// Caminho da imagem (`QueryFullProcessImageNameW`, formato Win32).
    pub image: String,
    /// SID do usuário do token.
    pub sid: Sid,
    /// RID do rótulo de integridade do token (`TokenIntegrityLevel`): 0x1000 baixo, 0x2000 médio, 0x3000 alto…
    pub integrity_rid: u32,
    /// `TokenIsAppContainer`.
    pub app_container: bool,
}

/// # Safety
/// `h` deve ser um handle de processo válido com `PROCESS_QUERY_LIMITED_INFORMATION`.
unsafe fn query_image(h: HANDLE) -> Option<String> {
    // SAFETY: buffer com o tamanho informado à API.
    unsafe {
        let mut buf = vec![0u16; 32_768];
        let mut len = buf.len() as u32;
        if QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len) == 0 {
            return None;
        }
        Some(
            OsString::from_wide(&buf[..len as usize])
                .to_string_lossy()
                .into_owned(),
        )
    }
}

/// Abre o processo `pid` uma única vez e lê imagem, SID, nível de integridade e AppContainer do mesmo handle.
pub fn inspect_process(pid: u32) -> Option<ProcessInfo> {
    // SAFETY: handles fechados por OwnedHandle; cada buffer vem de `token_info` com o tamanho pedido pela API; o SID do
    // rótulo é validado por IsValidSid antes de ler as subautoridades.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let h = OwnedHandle(h);
        let image = query_image(h.0)?;
        let mut tok: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(h.0, TOKEN_QUERY, &mut tok) == 0 {
            return None;
        }
        let tok = OwnedHandle(tok);
        let sid = token_user_sid_of(tok.0)?;
        let label = token_info(tok.0, TokenIntegrityLevel)?;
        let tml = &*(label.as_ptr() as *const TOKEN_MANDATORY_LABEL);
        let lsid = tml.Label.Sid;
        if lsid.is_null() || IsValidSid(lsid) == 0 {
            return None;
        }
        let count = *GetSidSubAuthorityCount(lsid);
        if count == 0 {
            return None;
        }
        let integrity_rid = *GetSidSubAuthority(lsid, u32::from(count) - 1);
        let ac = token_info(tok.0, TokenIsAppContainer)?;
        let app_container = (*ac.as_ptr() as u32) != 0;
        Some(ProcessInfo {
            image,
            sid,
            integrity_rid,
            app_container,
        })
    }
}

/// SIDs com acesso permitido sem enfraquecer a chave: SYSTEM e BUILTIN\Administrators (os ACEs herdados do perfil).
fn privileged_sids() -> [Option<Sid>; 2] {
    [sid_from_string("S-1-5-18"), sid_from_string("S-1-5-32-544")]
}

/// Dono e DACL do arquivo aberto em `h` (SEC-021, SR-012): o dono tem de ser `me` e todo ACE de permissão tem de ser de
/// `me`, SYSTEM ou Administrators. DACL nula (todo mundo), ACE de permissão de outro SID ou ACE de tipo que não sabemos
/// ler (objeto, callback) → `Err("key-acl-weak")`; dono diferente → `Err("key-owner-mismatch")`.
pub fn file_security_ok(f: &std::fs::File, me: &[u8]) -> Result<(), &'static str> {
    use std::os::windows::io::AsRawHandle;
    let h = f.as_raw_handle() as HANDLE;
    let privileged = privileged_sids();
    let allowed = |sid: &[u8]| {
        sid_eq(sid, me)
            || privileged
                .iter()
                .flatten()
                .any(|p| sid_eq(sid, p))
    };
    // SAFETY: a API devolve um descritor alocado (liberado com LocalFree) com dono e DACL dentro dele; cada ACE é lido
    // por GetAce dentro de AceCount; o SID de um ACCESS_ALLOWED_ACE começa em SidStart e é copiado após IsValidSid.
    unsafe {
        let mut owner: PSID = std::ptr::null_mut();
        let mut dacl: *mut ACL = std::ptr::null_mut();
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        let rc = GetSecurityInfo(
            h,
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            &mut owner,
            std::ptr::null_mut(),
            &mut dacl,
            std::ptr::null_mut(),
            &mut sd,
        );
        if rc != 0 {
            return Err("key-security-query");
        }
        let result = (|| {
            let owner = copy_sid(owner).ok_or("key-security-query")?;
            if !sid_eq(&owner, me) {
                return Err("key-owner-mismatch");
            }
            if dacl.is_null() {
                return Err("key-acl-weak");
            }
            let count = (*dacl).AceCount;
            for i in 0..u32::from(count) {
                let mut ace: *mut core::ffi::c_void = std::ptr::null_mut();
                if GetAce(dacl, i, &mut ace) == 0 || ace.is_null() {
                    return Err("key-security-query");
                }
                let header = &*(ace as *const ACE_HEADER);
                match header.AceType {
                    ACCESS_DENIED_ACE_TYPE => {}
                    ACCESS_ALLOWED_ACE_TYPE => {
                        let a = &*(ace as *const ACCESS_ALLOWED_ACE);
                        let sid = copy_sid(std::ptr::addr_of!(a.SidStart) as PSID)
                            .ok_or("key-acl-weak")?;
                        if !allowed(&sid) {
                            return Err("key-acl-weak");
                        }
                    }
                    _ => return Err("key-acl-weak"),
                }
            }
            Ok(())
        })();
        if !sd.is_null() {
            LocalFree(sd as _);
        }
        result
    }
}

/// Caminho final do arquivo aberto em `h` (`GetFinalPathNameByHandleW`, normalizado, com letra de unidade:
/// `\\?\C:\…`), com toda junction, symlink e ponto de montagem do caminho já resolvidos (SEC-016).
pub fn final_path(f: &std::fs::File) -> Option<String> {
    use std::os::windows::io::AsRawHandle;
    let h = f.as_raw_handle() as HANDLE;
    // SAFETY: buffer com o tamanho informado; a API devolve o tamanho necessário quando não cabe.
    unsafe {
        let mut buf = vec![0u16; 32_768];
        let n = GetFinalPathNameByHandleW(h, buf.as_mut_ptr(), buf.len() as u32, 0);
        if n == 0 || n as usize >= buf.len() {
            return None;
        }
        Some(
            OsString::from_wide(&buf[..n as usize])
                .to_string_lossy()
                .into_owned(),
        )
    }
}

/// Atributos do arquivo ou pasta em `p` sem abrir nada (`GetFileAttributesW`; um link não é seguido: os atributos são
/// os do próprio link). `None` = não existe ou não deu para consultar. Usado no caminho feliz do diagnóstico (USO-01):
/// uma consulta de atributo por arquivo, nenhum handle.
pub fn attributes(p: &std::path::Path) -> Option<u32> {
    use windows_sys::Win32::Storage::FileSystem::{GetFileAttributesW, INVALID_FILE_ATTRIBUTES};
    let w: Vec<u16> = p
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    if w[..w.len() - 1].contains(&0) {
        return None;
    }
    // SAFETY: caminho UTF-16 terminado em NUL, sem NUL no meio.
    let a = unsafe { GetFileAttributesW(w.as_ptr()) };
    (a != INVALID_FILE_ATTRIBUTES).then_some(a)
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
    fn current_process_inspection_is_medium_and_not_app_container() {
        let me = current_user_sid().expect("sid");
        let info = inspect_process(std::process::id()).expect("inspect self");
        assert!(sid_eq(&info.sid, &me));
        assert!(info.integrity_rid >= SECURITY_MANDATORY_MEDIUM_RID, "{:#x}", info.integrity_rid);
        assert!(!info.app_container);
        assert!(info.image.to_lowercase().ends_with(".exe"), "{}", info.image);
        assert!(inspect_process(0).is_none());
    }

    #[test]
    fn file_security_accepts_own_temp_file_and_final_path_resolves() {
        let me = current_user_sid().expect("sid");
        let p = std::env::temp_dir().join(format!("escritorio-win-test-{}.key", std::process::id()));
        std::fs::write(&p, [7u8; 32]).unwrap();
        let f = std::fs::File::open(&p).unwrap();
        assert_eq!(file_security_ok(&f, &me), Ok(()));
        let other = sid_from_string("S-1-5-21-1-2-3-1001").unwrap();
        assert_eq!(
            file_security_ok(&f, &other),
            Err("key-owner-mismatch")
        );
        let fp = final_path(&f).expect("final path");
        let canon = std::fs::canonicalize(&p).unwrap().to_string_lossy().into_owned();
        assert_eq!(fp.to_lowercase(), canon.to_lowercase());
        drop(f);
        let _ = std::fs::remove_file(&p);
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
