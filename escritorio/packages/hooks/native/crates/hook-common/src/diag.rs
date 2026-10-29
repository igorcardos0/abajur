//! Diagnóstico dos hooks (USO-01): o hook nunca mais falha em silêncio para o app.
//!
//! Cada execução que falha acrescenta **uma** linha, só com metadados, a `<pasta>\<hook>.jsonl`:
//! ```json
//! {"schema_version":1,"ts":"2026-10-28T21:00:01.123Z","hook":"observe","code":"spool-reparse","version":"0.1.0"}
//! ```
//! (chaves nesta ordem, ≤ [`MAX_LINE_BYTES`] bytes com o `\n`; nunca payload, caminho, ambiente ou argumento). Ao passar
//! de [`ROTATE_BYTES`] o arquivo ativo vira `<hook>.1.jsonl` (substitui). Quando o hook volta a funcionar, o ativo é
//! renomeado para `<hook>.resolved.jsonl` (substitui) e o `.1` é apagado. O app lê `<hook>.1.jsonl` + `<hook>.jsonl`
//! (`@escritorio/hooks`, `hook-diag.ts`) e mostra "hooks não estão gravando", com o motivo.
//!
//! Pastas ([`dirs`]): a primária é `<pai de spool_dir>\diag` (com o config do app, `%USERPROFILE%\.abajur\diag`). O
//! binário de produção usa antes dela a do perfil, `%USERPROFILE%\.abajur\diag` (variável `USERPROFILE`, lida só aqui),
//! que é a que o app lê: sem config válido ela é a única; com um config antigo (spool no AppData) a primária fica só de
//! reserva, porque dentro do MSIX ela seria criada na cópia privada do pacote. O binário com `test-args` usa só a
//! primária e nunca lê `USERPROFILE` (os testes ficam isolados na pasta temporária de cada um).
//!
//! Custo no caminho feliz: [`clear`] faz 2 consultas de atributo por pasta (`GetFileAttributesW`, nenhum handle) e só
//! mexe em disco quando existe um arquivo ativo.

use std::io::Write;
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};

use crate::config::{Config, Source};
use crate::{fields, time, win};

/// Nome da pasta de diagnóstico, ao lado da pasta do spool.
pub const DIAG_DIR_NAME: &str = "diag";
/// `%USERPROFILE%\<isto>\diag`: pasta de reserva do binário de produção (`HOOKS_DIR_NAME` de `hooks-dirs.ts`).
pub const PROFILE_DIR_NAME: &str = ".abajur";
pub const SCHEMA_VERSION: u32 = 1;
/// O arquivo ativo é rodado ao chegar a este tamanho (`HOOK_DIAG_ROTATE_BYTES` de `hook-diag.ts`).
pub const ROTATE_BYTES: u64 = 256 * 1024;
/// Tamanho máximo de uma linha, com o `\n`.
pub const MAX_LINE_BYTES: usize = 512;
/// `USERPROFILE` maior que isto (unidades UTF-16) é ignorado.
const MAX_ENV_PATH_UNITS: usize = 32_767;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
/// Código gravado quando o código recebido não é um token válido (nunca acontece com os códigos fixos dos hooks).
const UNKNOWN_CODE: &str = "unknown";

/// Qual hook escreve.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hook {
    Observe,
    Ctl,
}

impl Hook {
    pub const fn name(self) -> &'static str {
        match self {
            Hook::Observe => "observe",
            Hook::Ctl => "ctl",
        }
    }
    /// `<hook>.jsonl`: falhas ativas.
    pub fn active_file(self) -> String {
        format!("{}.jsonl", self.name())
    }
    /// `<hook>.1.jsonl`: o ativo rodado ao chegar a [`ROTATE_BYTES`].
    pub fn rotated_file(self) -> String {
        format!("{}.1.jsonl", self.name())
    }
    /// `<hook>.resolved.jsonl`: o ativo arquivado quando o hook voltou a funcionar.
    pub fn resolved_file(self) -> String {
        format!("{}.resolved.jsonl", self.name())
    }
}

/// O que um código de saída significa para o diagnóstico.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// O hook não fez o seu trabalho por um problema que o app (ou o usuário) pode corrigir: grava uma linha.
    Failure,
    /// O hook fez o seu trabalho: arquiva as falhas ativas.
    Success,
    /// Nem um nem outro (uso errado, servidor ausente, prazo do ctl…): não toca em disco.
    Neutral,
}

/// Saídas do `ctl` que completaram o handshake com o servidor.
pub const CTL_SUCCESS: [&str; 3] = ["action-none", "emitted-deny", "emitted-message"];
/// Saídas do `ctl` que são falha (configuração, chave, servidor recusado, falhas internas).
pub const CTL_FAILURE: [&str; 18] = [
    "config-absent",
    "config-ignored",
    "pipe-name-invalid",
    "self-sid",
    "key-unreadable",
    "key-owner-mismatch",
    "key-acl-weak",
    "key-security-query",
    "owner-mismatch",
    "server-image-not-allowed",
    "server-token-sid-mismatch",
    "server-appcontainer",
    "server-integrity-low",
    "server-hmac-mismatch",
    "response-hmac-mismatch",
    "rng",
    "hmac",
    "panic",
];

/// Política pura: **observe** — `Success` para todo código que começa com `observed`, `Neutral` para `usage`, `Failure`
/// para todo o resto (`config-*`, `spool-*`, `rng`, `panic`, `deadline`…). **ctl** — [`CTL_SUCCESS`], [`CTL_FAILURE`] e
/// `Neutral` para todo o resto (`pipe-absent`, `pipe-busy`, `deadline`, `parent-exited`, leituras do pipe…).
pub fn outcome(hook: Hook, code: &str) -> Outcome {
    match hook {
        Hook::Observe if code.starts_with("observed") => Outcome::Success,
        Hook::Observe if code == "usage" => Outcome::Neutral,
        Hook::Observe => Outcome::Failure,
        Hook::Ctl if CTL_SUCCESS.contains(&code) => Outcome::Success,
        Hook::Ctl if CTL_FAILURE.contains(&code) => Outcome::Failure,
        Hook::Ctl => Outcome::Neutral,
    }
}

/// `<pai de spool_dir>\diag`. `None` sem `spool_dir`, com caminho relativo ou sem pai (`C:\`).
pub fn primary_dir(spool_dir: Option<&Path>) -> Option<PathBuf> {
    let spool = spool_dir.filter(|p| p.is_absolute())?;
    Some(spool.parent()?.join(DIAG_DIR_NAME))
}

/// `<USERPROFILE>\.abajur\diag` a partir do valor da variável: absoluto, sem NUL e com até 32 767 unidades UTF-16.
pub fn profile_dir(userprofile: Option<std::ffi::OsString>) -> Option<PathBuf> {
    use std::os::windows::ffi::OsStrExt;
    let raw = userprofile?;
    let units: Vec<u16> = raw.encode_wide().collect();
    if units.is_empty() || units.len() > MAX_ENV_PATH_UNITS || units.contains(&0) {
        return None;
    }
    let p = PathBuf::from(raw);
    p.is_absolute()
        .then(|| p.join(PROFILE_DIR_NAME).join(DIAG_DIR_NAME))
}

fn same_dir(a: &Path, b: &Path) -> bool {
    let norm = |p: &Path| {
        p.to_string_lossy()
            .trim_end_matches(['\\', '/'])
            .replace('/', "\\")
            .to_lowercase()
    };
    norm(a) == norm(b)
}

/// Regra das pastas, sem ler ambiente: com `test_args` só a primária; no binário de produção, com config válido
/// (`Source::File`) `[perfil, primária]`, sem config ou com config ignorado `[perfil]`. Sem duplicar a mesma pasta.
///
/// No binário de produção a pasta do perfil vem **antes** (correção do lead, USO-01): é a única que o app lê. Com um
/// config antigo (spool no `%LOCALAPPDATA%`), a primária fica no AppData: dentro do MSIX uma pasta nova ali é criada na
/// cópia privada do pacote e o caminho final do arquivo bate com o canônico (medido), então a gravação "dá certo" num
/// lugar que o app nunca vê e a reserva nunca seria tentada. Com o config do app as duas são a mesma pasta.
pub fn dirs_for(
    test_args: bool,
    source: Source,
    spool_dir: Option<&Path>,
    profile: impl FnOnce() -> Option<PathBuf>,
) -> Vec<PathBuf> {
    let primary = primary_dir(spool_dir);
    if test_args {
        return primary.into_iter().collect();
    }
    let mut out: Vec<PathBuf> = profile().into_iter().collect();
    if source == Source::File
        && let Some(p) = primary
        && !out.iter().any(|d| same_dir(d, &p))
    {
        out.push(p);
    }
    out
}

/// Pastas do diagnóstico para a configuração efetiva (ver [`dirs_for`]). Só o binário de produção lê `USERPROFILE`.
pub fn dirs(cfg: &Config) -> Vec<PathBuf> {
    dirs_for(
        cfg!(feature = "test-args"),
        cfg.source,
        cfg.spool_dir.as_deref(),
        || profile_dir(std::env::var_os("USERPROFILE")),
    )
}

fn valid_code(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
}

fn valid_version(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+'))
}

/// A linha do §5, com o `\n`. Código fora de `[a-z0-9_-]{1,64}` vira `unknown`; `ts` fora do formato ISO UTC com ms ou
/// versão inválida = `None` (nada é gravado).
pub fn line(hook: Hook, code: &str, ts: &str, version: &str) -> Option<String> {
    if !time::is_iso_utc_ms(ts) || !valid_version(version) {
        return None;
    }
    let code = if valid_code(code) { code } else { UNKNOWN_CODE };
    let l = format!(
        "{{\"schema_version\":{SCHEMA_VERSION},\"ts\":{},\"hook\":{},\"code\":{},\"version\":{}}}\n",
        fields::json_string(ts),
        fields::json_string(hook.name()),
        fields::json_string(code),
        fields::json_string(version),
    );
    (l.len() <= MAX_LINE_BYTES).then_some(l)
}

/// A pasta existe, é diretório e não é reparse point (junction, symlink ou outro link do sistema de arquivos).
fn real_dir(dir: &Path) -> bool {
    std::fs::symlink_metadata(dir)
        .map(|m| {
            m.is_dir()
                && !m.file_type().is_symlink()
                && m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
        })
        .unwrap_or(false)
}

fn write_in(dir: &Path, hook: Hook, line: &[u8]) -> Result<(), ()> {
    std::fs::create_dir_all(dir).map_err(|_| ())?;
    if !real_dir(dir) {
        return Err(());
    }
    let active = dir.join(hook.active_file());
    if let Ok(m) = std::fs::symlink_metadata(&active) {
        if m.file_type().is_symlink() || m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(());
        }
        if m.len() >= ROTATE_BYTES {
            std::fs::rename(&active, dir.join(hook.rotated_file())).map_err(|_| ())?;
        }
    }
    let expected = std::fs::canonicalize(dir)
        .map_err(|_| ())?
        .join(hook.active_file());
    let mut f = std::fs::OpenOptions::new()
        .append(true)
        .create(true)
        .open(&active)
        .map_err(|_| ())?;
    // Como no spool (SEC-016): o caminho final do handle tem de ser a própria pasta (o MSIX ou um link mandariam o
    // arquivo para outro lugar, invisível ao app).
    let actual = win::final_path(&f).ok_or(())?;
    if actual.to_lowercase() != expected.to_string_lossy().to_lowercase() {
        return Err(());
    }
    f.write_all(line).map_err(|_| ())
}

/// Grava `line` na primeira pasta de `dirs` que aceitar: `create_dir_all`, diretório real, rotação em
/// [`ROTATE_BYTES`], append, caminho final conferido, um único `write_all` (sem `sync_data`). Qualquer falha = tenta a
/// próxima. Devolve o índice da pasta usada.
pub fn record_failure(dirs: &[PathBuf], hook: Hook, line: &str) -> Option<usize> {
    dirs.iter()
        .position(|d| write_in(d, hook, line.as_bytes()).is_ok())
}

/// O hook voltou a funcionar: em cada pasta onde `<hook>.jsonl` ou `<hook>.1.jsonl` existe (e só então conferindo
/// que a pasta não é reparse point), renomeia o ativo para `<hook>.resolved.jsonl` (substitui) e apaga o `.1`; sem
/// ativo, o `.1` é que vira o `resolved`. Erros ignorados.
pub fn clear(dirs: &[PathBuf], hook: Hook) {
    for dir in dirs {
        let active = dir.join(hook.active_file());
        let rotated = dir.join(hook.rotated_file());
        let has_active = win::attributes(&active).is_some();
        let has_rotated = win::attributes(&rotated).is_some();
        if !has_active && !has_rotated {
            continue;
        }
        if !real_dir(dir) {
            continue;
        }
        let resolved = dir.join(hook.resolved_file());
        if has_active {
            let _ = std::fs::rename(&active, &resolved);
            if has_rotated {
                let _ = std::fs::remove_file(&rotated);
            }
        } else {
            let _ = std::fs::rename(&rotated, &resolved);
        }
    }
}

/// Aplica a política ao código de saída: falha → [`record_failure`]; sucesso → [`clear`]; neutro → nada.
pub fn report(hook: Hook, dirs: &[PathBuf], code: &str, version: &str) {
    if dirs.is_empty() {
        return;
    }
    match outcome(hook, code) {
        Outcome::Failure => {
            if let Some(l) = line(hook, code, &time::utc_now().iso, version) {
                let _ = record_failure(dirs, hook, &l);
            }
        }
        Outcome::Success => clear(dirs, hook),
        Outcome::Neutral => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsString;
    use std::sync::atomic::{AtomicU32, Ordering};

    static N: AtomicU32 = AtomicU32::new(0);

    struct Tmp(PathBuf);
    impl Tmp {
        fn new(tag: &str) -> Tmp {
            let p = std::env::temp_dir().join(format!(
                "escritorio-diag-unit-{tag}-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = std::fs::remove_dir_all(&p);
            std::fs::create_dir_all(&p).unwrap();
            Tmp(p)
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn junction(link: &Path, target: &Path) {
        use std::os::windows::process::CommandExt;
        let out = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .creation_flags(0x0800_0000)
            .output()
            .expect("mklink");
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stdout)
        );
    }

    const TS: &str = "2026-10-28T21:00:01.123Z";

    #[test]
    fn observe_policy() {
        for c in [
            "observed",
            "observed-invalid_json",
            "observed-not_object",
            "observed-too_big",
            "observed-redact_failed",
        ] {
            assert_eq!(outcome(Hook::Observe, c), Outcome::Success, "{c}");
        }
        assert_eq!(outcome(Hook::Observe, "usage"), Outcome::Neutral);
        for c in [
            "config-absent",
            "config-ignored",
            "spool-dir-unset",
            "spool-dir",
            "spool-dir-invalid",
            "spool-reparse",
            "spool-path",
            "spool-open",
            "spool-write",
            "spool-sync",
            "spool-rotate-exhausted",
            "rng",
            "panic",
            "deadline",
        ] {
            assert_eq!(outcome(Hook::Observe, c), Outcome::Failure, "{c}");
        }
    }

    #[test]
    fn ctl_policy() {
        for c in CTL_SUCCESS {
            assert_eq!(outcome(Hook::Ctl, c), Outcome::Success, "{c}");
        }
        for c in CTL_FAILURE {
            assert_eq!(outcome(Hook::Ctl, c), Outcome::Failure, "{c}");
        }
        for c in [
            "pipe-absent",
            "pipe-busy",
            "pipe-open-failed",
            "deadline",
            "parent-exited",
            "usage",
            "stdin-invalid",
            "not-pretooluse",
            "hello-write",
            "challenge-read",
            "request-write",
            "response-read",
            "response-body",
            "response-too-big",
            "response-unknown-action",
            "response-extra-keys",
            "owner-query-failed",
            "server-pid",
            "server-process",
            "server-pid-changed",
            "observed",
        ] {
            assert_eq!(outcome(Hook::Ctl, c), Outcome::Neutral, "{c}");
        }
    }

    #[test]
    fn dirs_by_build_and_source() {
        let spool = PathBuf::from(r"C:\Users\x\AppData\Local\Escritorio\spool");
        let primary = PathBuf::from(r"C:\Users\x\AppData\Local\Escritorio\diag");
        let profile = PathBuf::from(r"C:\Users\x\.abajur\diag");
        let never = || -> Option<PathBuf> { panic!("test-args must never read the profile") };
        for src in [Source::File, Source::Defaults, Source::FileIgnored] {
            assert_eq!(
                dirs_for(true, src, Some(&spool), never),
                vec![primary.clone()]
            );
        }
        assert!(dirs_for(true, Source::File, None, never).is_empty());
        // Produção com config antigo: a do perfil (a que o app lê) primeiro, a derivada do spool como reserva.
        assert_eq!(
            dirs_for(false, Source::File, Some(&spool), || Some(profile.clone())),
            vec![profile.clone(), primary.clone()]
        );
        for src in [Source::Defaults, Source::FileIgnored] {
            assert_eq!(
                dirs_for(false, src, Some(&spool), || Some(profile.clone())),
                vec![profile.clone()]
            );
        }
        // Config do app (USO-01): a primária É a do perfil (maiúsculas e barra final não contam): uma pasta só, a do
        // perfil (que vem primeiro).
        let new_spool = PathBuf::from(r"C:\Users\x\.abajur\spool");
        let same = dirs_for(false, Source::File, Some(&new_spool), || {
            Some(PathBuf::from(r"c:\users\X\.ABAJUR\diag\"))
        });
        assert_eq!(same.len(), 1, "{same:?}");
        assert!(same_dir(&same[0], &profile), "{same:?}");
        assert_eq!(
            dirs_for(false, Source::File, Some(&spool), || None),
            vec![primary.clone()]
        );
        assert!(dirs_for(false, Source::Defaults, Some(&spool), || None).is_empty());
        assert_eq!(primary_dir(Some(Path::new(r"C:\"))), None);
        assert_eq!(primary_dir(Some(Path::new(r"rel\spool"))), None);
        assert_eq!(
            primary_dir(Some(Path::new(r"D:\a\spool\"))),
            Some(PathBuf::from(r"D:\a\diag"))
        );
    }

    #[test]
    fn profile_variable_rules() {
        assert_eq!(
            profile_dir(Some(OsString::from(r"C:\Users\x"))),
            Some(PathBuf::from(r"C:\Users\x\.abajur\diag"))
        );
        assert_eq!(profile_dir(None), None);
        assert_eq!(profile_dir(Some(OsString::from(""))), None);
        assert_eq!(profile_dir(Some(OsString::from(r"Users\x"))), None);
        assert_eq!(profile_dir(Some(OsString::from("C:\\a\0b"))), None);
        let long = format!(r"C:\{}", "a".repeat(MAX_ENV_PATH_UNITS));
        assert_eq!(profile_dir(Some(OsString::from(long))), None);
    }

    #[test]
    fn line_format_order_and_size() {
        let l = line(Hook::Observe, "spool-reparse", TS, "0.1.0").unwrap();
        assert_eq!(
            l,
            "{\"schema_version\":1,\"ts\":\"2026-10-28T21:00:01.123Z\",\"hook\":\"observe\",\"code\":\"spool-reparse\",\"version\":\"0.1.0\"}\n"
        );
        let v: serde_json::Value = serde_json::from_str(l.trim_end()).unwrap();
        let keys: Vec<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(keys.len(), 5);
        let mut last = 0;
        for k in ["schema_version", "ts", "hook", "code", "version"] {
            let i = l.find(&format!("\"{k}\":")).unwrap();
            assert!(i >= last, "{k}");
            last = i;
        }
        let ctl = line(Hook::Ctl, "server-hmac-mismatch", TS, "0.1.0").unwrap();
        assert!(ctl.contains("\"hook\":\"ctl\""));
        // Pior caso: código e versão de 64 bytes cabem em 512.
        let big = line(Hook::Observe, &"a".repeat(64), TS, &"9".repeat(64)).unwrap();
        assert!(big.len() <= MAX_LINE_BYTES, "{}", big.len());
        // Nada vindo de fora entra na linha: código estranho vira `unknown`.
        let too_long = "a".repeat(65);
        for bad in [
            r"C:\Users\x",
            "sk-ant-FAKE \"x\"",
            "",
            too_long.as_str(),
            "ÁÉ",
        ] {
            let l = line(Hook::Observe, bad, TS, "0.1.0").unwrap();
            assert!(l.contains("\"code\":\"unknown\""), "{l}");
        }
        assert!(line(Hook::Observe, "x", "not-a-time", "0.1.0").is_none());
        assert!(line(Hook::Observe, "x", TS, "1 2").is_none());
        assert!(line(Hook::Observe, "x", TS, "").is_none());
    }

    fn lines_of(p: &Path) -> Vec<String> {
        std::fs::read_to_string(p)
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    #[test]
    fn record_then_clear_archives() {
        let t = Tmp::new("cycle");
        let dir = t.0.join("diag");
        let dirs = vec![dir.clone()];
        let l = line(Hook::Observe, "spool-reparse", TS, "0.1.0").unwrap();
        assert_eq!(record_failure(&dirs, Hook::Observe, &l), Some(0));
        assert_eq!(record_failure(&dirs, Hook::Observe, &l), Some(0));
        assert_eq!(lines_of(&dir.join("observe.jsonl")).len(), 2);
        // O ctl não mexe nos arquivos do observe.
        clear(&dirs, Hook::Ctl);
        assert!(dir.join("observe.jsonl").exists());
        clear(&dirs, Hook::Observe);
        assert!(!dir.join("observe.jsonl").exists());
        assert_eq!(lines_of(&dir.join("observe.resolved.jsonl")).len(), 2);
        // Novo ciclo substitui o resolved.
        record_failure(&dirs, Hook::Observe, &l).unwrap();
        clear(&dirs, Hook::Observe);
        assert_eq!(lines_of(&dir.join("observe.resolved.jsonl")).len(), 1);
        // Sem arquivo ativo, limpar não cria nada.
        clear(&dirs, Hook::Observe);
        let names: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["observe.resolved.jsonl".to_string()]);
    }

    #[test]
    fn rotation_at_256_kib_and_cleanup_of_the_rotated_file() {
        let t = Tmp::new("rot");
        let dir = t.0.join("diag");
        std::fs::create_dir_all(&dir).unwrap();
        let active = dir.join("ctl.jsonl");
        let rotated = dir.join("ctl.1.jsonl");
        let l = line(Hook::Ctl, "key-unreadable", TS, "0.1.0").unwrap();
        // 1 byte abaixo do limite: ainda recebe a linha.
        std::fs::File::create(&active)
            .unwrap()
            .set_len(ROTATE_BYTES - 1)
            .unwrap();
        record_failure(std::slice::from_ref(&dir), Hook::Ctl, &l).unwrap();
        assert!(!rotated.exists());
        assert_eq!(
            std::fs::metadata(&active).unwrap().len(),
            ROTATE_BYTES - 1 + l.len() as u64
        );
        // Chegou ao limite: vira .1 (substitui um .1 antigo) e o ativo recomeça.
        std::fs::write(&rotated, b"old").unwrap();
        record_failure(std::slice::from_ref(&dir), Hook::Ctl, &l).unwrap();
        assert_eq!(
            std::fs::metadata(&rotated).unwrap().len(),
            ROTATE_BYTES - 1 + l.len() as u64
        );
        assert_eq!(std::fs::read_to_string(&active).unwrap(), l);
        clear(std::slice::from_ref(&dir), Hook::Ctl);
        assert!(!active.exists() && !rotated.exists());
        assert_eq!(
            std::fs::read_to_string(dir.join("ctl.resolved.jsonl")).unwrap(),
            l
        );
        // Só o .1 (o ativo sumiu): ele é que vira o resolved.
        std::fs::write(&rotated, &l).unwrap();
        clear(std::slice::from_ref(&dir), Hook::Ctl);
        assert!(!rotated.exists());
        assert_eq!(
            std::fs::read_to_string(dir.join("ctl.resolved.jsonl")).unwrap(),
            l
        );
    }

    #[test]
    fn junction_folder_is_refused_and_the_next_one_is_used() {
        let t = Tmp::new("junction");
        let outside = t.0.join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        let link = t.0.join("diag");
        junction(&link, &outside);
        let fallback = t.0.join("fallback");
        let l = line(Hook::Observe, "spool-reparse", TS, "0.1.0").unwrap();
        assert_eq!(
            record_failure(std::slice::from_ref(&link), Hook::Observe, &l),
            None
        );
        assert!(std::fs::read_dir(&outside).unwrap().next().is_none());
        assert_eq!(
            record_failure(&[link.clone(), fallback.clone()], Hook::Observe, &l),
            Some(1)
        );
        assert_eq!(lines_of(&fallback.join("observe.jsonl")).len(), 1);
        // Limpar através da junction também não mexe no destino.
        std::fs::write(outside.join("observe.jsonl"), &l).unwrap();
        clear(std::slice::from_ref(&link), Hook::Observe);
        assert!(outside.join("observe.jsonl").exists());
        assert!(!outside.join("observe.resolved.jsonl").exists());
        std::fs::remove_dir(&link).unwrap();
    }

    #[test]
    fn a_folder_that_cannot_be_created_falls_through() {
        let t = Tmp::new("file");
        let not_dir = t.0.join("is-a-file");
        std::fs::write(&not_dir, b"x").unwrap();
        let l = line(Hook::Ctl, "rng", TS, "0.1.0").unwrap();
        assert_eq!(record_failure(&[not_dir.join("diag")], Hook::Ctl, &l), None);
        assert_eq!(
            record_failure(&[not_dir.join("diag"), t.0.join("ok")], Hook::Ctl, &l),
            Some(1)
        );
        assert_eq!(record_failure(&[], Hook::Ctl, &l), None);
    }

    #[test]
    fn report_applies_the_policy() {
        let t = Tmp::new("report");
        let dir = t.0.join("diag");
        let dirs = vec![dir.clone()];
        report(Hook::Ctl, &dirs, "pipe-absent", "0.1.0");
        assert!(!dir.exists(), "a neutral code touches nothing");
        report(Hook::Ctl, &dirs, "server-hmac-mismatch", "0.1.0");
        let ls = lines_of(&dir.join("ctl.jsonl"));
        assert_eq!(ls.len(), 1);
        assert!(ls[0].contains("\"code\":\"server-hmac-mismatch\""));
        report(Hook::Ctl, &dirs, "action-none", "0.1.0");
        assert!(!dir.join("ctl.jsonl").exists());
        assert!(dir.join("ctl.resolved.jsonl").exists());
        report(Hook::Observe, &[], "spool-dir", "0.1.0");
    }
}
