//! Configuração dos hooks: `escritorio-hook.json` ao lado do executável (gravado pelo instalador) + argumentos de teste.
//!
//! Formato (estrito; qualquer chave desconhecida, tipo errado, valor fora da faixa ou `schema_version` ≠ 1 → o arquivo
//! inteiro é ignorado e valem os padrões):
//! ```json
//! {"schema_version":1,"spool_dir":"C:\\Users\\…\\.abajur\\spool","key_file":"C:\\Users\\…\\.abajur\\control\\ctl.key",
//!  "pipe_name":"escritorio-ctl","allowed_server_images":["C:\\…\\Escritorio.exe"],
//!  "connect_ms":20,"handshake_ms":100,"max_wait_ms":570000}
//! ```
//! O app (USO-01) grava sempre `spool_dir` e `key_file` explícitos em `%USERPROFILE%\.abajur` (fora do AppData que o
//! MSIX do Claude Desktop virtualiza). **O esquema não muda** (nenhuma chave nova: um binário antigo recusaria o arquivo
//! inteiro). Todas as chaves além de `schema_version` são opcionais. Padrões: `spool_dir` =
//! `%LOCALAPPDATA%\Escritorio\spool`, `key_file` = `%LOCALAPPDATA%\Escritorio\ctl.key`, `pipe_name` = `escritorio-ctl`,
//! `allowed_server_images` = `[]` (o `ctl` não autentica ninguém), 20 / 100 / 570.000 ms. Os padrões de
//! `spool_dir`/`key_file` continuam derivados de `LOCALAPPDATA` de propósito: só valem para o build de teste e para um
//! config parcial (o binário de produção sem config válido sai em [`production_gate`] e nunca chega a usá-los).
//! `USERPROFILE` não é lido aqui (só em `diag`, no binário de produção).
//!
//! Argumentos (**só com a feature `test-args`**, para testes e bench; o instalador grava apenas
//! `observe|ctl --escritorio-hook=v1`): `--config <arquivo>`, `--spool-dir`, `--pipe`, `--key-file`, `--allow <imagem>`
//! (repetível; substitui a lista do arquivo), `--connect-ms`, `--handshake-ms`, `--max-wait-ms`, `--trace`. Argumento
//! desconhecido ou valor inválido = ignorado. O binário de produção não compila nenhum deles e, sem arquivo válido ao
//! lado do exe, sai em silêncio ([`production_gate`], SEC-020).

use std::io::Read;
use std::path::{Path, PathBuf};

use serde_json::Value;

pub const CONFIG_FILE_NAME: &str = "escritorio-hook.json";
pub const DEFAULT_PIPE_NAME: &str = "escritorio-ctl";
pub const DEFAULT_CONNECT_MS: u64 = 20;
pub const DEFAULT_HANDSHAKE_MS: u64 = 100;
/// Timeout do hook de controle (600 s) − 30 s (REC-04, decisão do techlead).
pub const DEFAULT_MAX_WAIT_MS: u64 = 570_000;
const MAX_CONFIG_BYTES: u64 = 64 * 1024;
const MAX_ALLOWED_IMAGES: usize = 16;
const PIPE_PREFIX: &str = r"\\.\pipe\";

const CONNECT_RANGE: std::ops::RangeInclusive<u64> = 0..=5_000;
const HANDSHAKE_RANGE: std::ops::RangeInclusive<u64> = 1..=60_000;
const MAX_WAIT_RANGE: std::ops::RangeInclusive<u64> = 0..=3_600_000;

/// De onde veio a configuração (só para `--trace`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// Nenhum arquivo: padrões.
    Defaults,
    /// Arquivo válido aplicado.
    File,
    /// Arquivo presente mas inválido: ignorado, padrões.
    FileIgnored,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    pub spool_dir: Option<PathBuf>,
    pub key_file: Option<PathBuf>,
    pub pipe_name: String,
    pub allowed_server_images: Vec<String>,
    pub connect_ms: u64,
    pub handshake_ms: u64,
    pub max_wait_ms: u64,
    pub source: Source,
}

impl Config {
    /// Padrões a partir de `LOCALAPPDATA` (única variável de ambiente lida aqui; SR-001).
    pub fn defaults() -> Self {
        let base = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .map(|p| p.join("Escritorio"));
        Config {
            spool_dir: base.as_ref().map(|b| b.join("spool")),
            key_file: base.as_ref().map(|b| b.join("ctl.key")),
            pipe_name: DEFAULT_PIPE_NAME.to_string(),
            allowed_server_images: Vec::new(),
            connect_ms: DEFAULT_CONNECT_MS,
            handshake_ms: DEFAULT_HANDSHAKE_MS,
            max_wait_ms: DEFAULT_MAX_WAIT_MS,
            source: Source::Defaults,
        }
    }

    /// Nome completo do pipe (contrato §3): `\\.\pipe\<pipe_name>-<SID>`; `pipe_name` começando com `\\` é usado
    /// literalmente (testes). Só pipes locais (`\\.\pipe\…`) são aceitos: nunca `\\servidor\pipe\…` (SMB).
    pub fn pipe_path(&self, user_sid: &str) -> Option<String> {
        let full = if self.pipe_name.starts_with(r"\\") {
            self.pipe_name.clone()
        } else {
            format!("{PIPE_PREFIX}{}-{user_sid}", self.pipe_name)
        };
        let ok = full.len() > PIPE_PREFIX.len()
            && full.len() <= 256
            && full[..PIPE_PREFIX.len()].eq_ignore_ascii_case(PIPE_PREFIX)
            && !full[PIPE_PREFIX.len()..].contains(['\\', '/']);
        ok.then_some(full)
    }
}

fn valid_pipe_name(s: &str) -> bool {
    if s.starts_with(r"\\") {
        return s.len() <= 256;
    }
    (1..=128).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

fn abs_path(v: &Value) -> Option<PathBuf> {
    let s = v.as_str()?;
    if s.is_empty() || s.len() > 32_767 || s.contains('\0') {
        return None;
    }
    let p = PathBuf::from(s);
    p.is_absolute().then_some(p)
}

fn ranged(v: &Value, range: std::ops::RangeInclusive<u64>) -> Option<u64> {
    v.as_u64().filter(|n| range.contains(n))
}

/// Aplica o conteúdo do arquivo de configuração sobre `base`. `None` = arquivo inválido (ignorar inteiro).
pub fn parse_file(bytes: &[u8], base: &Config) -> Option<Config> {
    let v: Value = serde_json::from_slice(bytes).ok()?;
    let obj = v.as_object()?;
    if obj.get("schema_version")?.as_u64()? != 1 {
        return None;
    }
    let mut c = base.clone();
    for (k, v) in obj {
        match k.as_str() {
            "schema_version" => {}
            "spool_dir" => c.spool_dir = Some(abs_path(v)?),
            "key_file" => c.key_file = Some(abs_path(v)?),
            "pipe_name" => {
                let s = v.as_str()?;
                if !valid_pipe_name(s) {
                    return None;
                }
                c.pipe_name = s.to_string();
            }
            "allowed_server_images" => {
                let arr = v.as_array()?;
                if arr.len() > MAX_ALLOWED_IMAGES {
                    return None;
                }
                let mut out = Vec::with_capacity(arr.len());
                for item in arr {
                    out.push(abs_path(item)?.to_string_lossy().into_owned());
                }
                c.allowed_server_images = out;
            }
            "connect_ms" => c.connect_ms = ranged(v, CONNECT_RANGE)?,
            "handshake_ms" => c.handshake_ms = ranged(v, HANDSHAKE_RANGE)?,
            "max_wait_ms" => c.max_wait_ms = ranged(v, MAX_WAIT_RANGE)?,
            _ => return None,
        }
    }
    c.source = Source::File;
    Some(c)
}

fn read_limited(path: &Path) -> Option<Vec<u8>> {
    let f = std::fs::File::open(path).ok()?;
    let mut buf = Vec::new();
    f.take(MAX_CONFIG_BYTES + 1).read_to_end(&mut buf).ok()?;
    (buf.len() as u64 <= MAX_CONFIG_BYTES).then_some(buf)
}

#[cfg(any(feature = "test-args", test))]
fn value_of(args: &[String], i: usize) -> Option<&str> {
    args.get(i + 1).map(String::as_str)
}

#[cfg(any(feature = "test-args", test))]
fn parse_ms(s: Option<&str>, range: std::ops::RangeInclusive<u64>) -> Option<u64> {
    s?.parse::<u64>().ok().filter(|n| range.contains(n))
}

/// Configuração efetiva: padrões → arquivo ao lado do exe → (só com a feature `test-args`) `--config` e os demais
/// argumentos. No binário de produção (sem a feature) os argumentos não existem (SEC-020, SR-008).
pub fn load(args: &[String]) -> Config {
    let defaults = Config::defaults();
    #[cfg(feature = "test-args")]
    let explicit = args
        .iter()
        .position(|a| a == "--config")
        .and_then(|i| value_of(args, i))
        .map(PathBuf::from);
    #[cfg(not(feature = "test-args"))]
    let explicit: Option<PathBuf> = None;
    let file = explicit.or_else(|| {
        std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.join(CONFIG_FILE_NAME)))
    });
    #[cfg_attr(not(feature = "test-args"), allow(unused_mut))]
    let mut c = match file.as_deref().and_then(read_limited) {
        None => defaults,
        Some(bytes) => parse_file(&bytes, &defaults).unwrap_or(Config {
            source: Source::FileIgnored,
            ..defaults
        }),
    };
    #[cfg(feature = "test-args")]
    apply_args(&mut c, args);
    #[cfg(not(feature = "test-args"))]
    let _ = args;
    c
}

/// Produção (sem a feature `test-args`): sem `escritorio-hook.json` válido ao lado do exe o hook não faz nada — nem
/// cai nos padrões de `LOCALAPPDATA` (SEC-020). Devolve o código de saída silenciosa, ou `None` para seguir.
/// Com a feature, sempre `None` (testes e bench passam tudo por argumento).
pub fn production_gate(c: &Config) -> Option<&'static str> {
    if cfg!(feature = "test-args") {
        return None;
    }
    match c.source {
        Source::Defaults => Some("config-absent"),
        Source::FileIgnored => Some("config-ignored"),
        Source::File => None,
    }
}

/// Sobrescreve com os argumentos de teste (só com a feature `test-args`).
#[cfg(any(feature = "test-args", test))]
pub fn apply_args(c: &mut Config, args: &[String]) {
    let mut allow: Vec<String> = Vec::new();
    let mut i = 0;
    while i < args.len() {
        let v = value_of(args, i);
        let consumed = match args[i].as_str() {
            "--spool-dir" => {
                if let Some(p) = v
                    .map(|s| Value::String(s.into()))
                    .as_ref()
                    .and_then(abs_path)
                {
                    c.spool_dir = Some(p);
                }
                true
            }
            "--key-file" => {
                if let Some(p) = v
                    .map(|s| Value::String(s.into()))
                    .as_ref()
                    .and_then(abs_path)
                {
                    c.key_file = Some(p);
                }
                true
            }
            "--pipe" => {
                if let Some(s) = v.filter(|s| valid_pipe_name(s)) {
                    c.pipe_name = s.to_string();
                }
                true
            }
            "--allow" => {
                if let Some(p) = v
                    .map(|s| Value::String(s.into()))
                    .as_ref()
                    .and_then(abs_path)
                    && allow.len() < MAX_ALLOWED_IMAGES
                {
                    allow.push(p.to_string_lossy().into_owned());
                }
                true
            }
            "--connect-ms" => {
                if let Some(n) = parse_ms(v, CONNECT_RANGE) {
                    c.connect_ms = n;
                }
                true
            }
            "--handshake-ms" => {
                if let Some(n) = parse_ms(v, HANDSHAKE_RANGE) {
                    c.handshake_ms = n;
                }
                true
            }
            "--max-wait-ms" => {
                if let Some(n) = parse_ms(v, MAX_WAIT_RANGE) {
                    c.max_wait_ms = n;
                }
                true
            }
            "--config" => true,
            _ => false,
        };
        i += if consumed { 2 } else { 1 };
    }
    if !allow.is_empty() {
        c.allowed_server_images = allow;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> Config {
        Config {
            spool_dir: Some(PathBuf::from(r"C:\base\spool")),
            key_file: Some(PathBuf::from(r"C:\base\ctl.key")),
            pipe_name: DEFAULT_PIPE_NAME.into(),
            allowed_server_images: vec![],
            connect_ms: 20,
            handshake_ms: 100,
            max_wait_ms: 570_000,
            source: Source::Defaults,
        }
    }

    const INSTALLER: &str = r#"{"schema_version":1,"spool_dir":"C:\\Users\\x\\AppData\\Local\\Escritorio\\spool","key_file":"C:\\Users\\x\\AppData\\Local\\Escritorio\\ctl.key","pipe_name":"escritorio-ctl","allowed_server_images":["C:\\Users\\x\\AppData\\Local\\Programs\\Escritorio\\Escritorio.exe"],"connect_ms":20,"handshake_ms":100,"max_wait_ms":570000}"#;

    #[test]
    fn installer_format_is_accepted() {
        let c = parse_file(INSTALLER.as_bytes(), &base()).expect("valid");
        assert_eq!(c.source, Source::File);
        assert_eq!(
            c.spool_dir.as_deref(),
            Some(Path::new(r"C:\Users\x\AppData\Local\Escritorio\spool"))
        );
        assert_eq!(c.allowed_server_images.len(), 1);
        assert_eq!(c.max_wait_ms, 570_000);
    }

    #[test]
    fn partial_file_keeps_defaults() {
        let c = parse_file(br#"{"schema_version":1,"max_wait_ms":1000}"#, &base()).unwrap();
        assert_eq!(c.max_wait_ms, 1000);
        assert_eq!(c.spool_dir, base().spool_dir);
    }

    #[test]
    fn strict_file_is_ignored_entirely() {
        let bad = [
            &br#"{"schema_version":1,"spool_dir":"C:\\x","extra":1}"#[..],
            br#"{"schema_version":2}"#,
            br#"{"spool_dir":"C:\\x"}"#,
            br#"{"schema_version":"1"}"#,
            br#"{"schema_version":1,"spool_dir":"relative\\spool"}"#,
            br#"{"schema_version":1,"spool_dir":""}"#,
            br#"{"schema_version":1,"connect_ms":-1}"#,
            br#"{"schema_version":1,"connect_ms":1.5}"#,
            br#"{"schema_version":1,"max_wait_ms":99999999999}"#,
            br#"{"schema_version":1,"handshake_ms":0}"#,
            br#"{"schema_version":1,"pipe_name":"a/b"}"#,
            br#"{"schema_version":1,"pipe_name":""}"#,
            br#"{"schema_version":1,"allowed_server_images":"C:\\x.exe"}"#,
            br#"{"schema_version":1,"allowed_server_images":[1]}"#,
            br#"[1]"#,
            b"not json",
            b"",
        ];
        for b in bad {
            assert!(
                parse_file(b, &base()).is_none(),
                "{}",
                String::from_utf8_lossy(b)
            );
        }
    }

    #[test]
    fn args_override_and_unknown_are_ignored() {
        let mut c = base();
        let args: Vec<String> = [
            "--escritorio-hook=v1",
            "--spool-dir",
            r"D:\t\spool",
            "--allow",
            r"C:\a.exe",
            "--allow",
            r"C:\b.exe",
            "--max-wait-ms",
            "300",
            "--connect-ms",
            "not-a-number",
            "--pipe",
            r"\\.\pipe\test-1",
            "--whatever",
            "--trace",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        apply_args(&mut c, &args);
        assert_eq!(c.spool_dir.as_deref(), Some(Path::new(r"D:\t\spool")));
        assert_eq!(c.allowed_server_images, vec![r"C:\a.exe", r"C:\b.exe"]);
        assert_eq!(c.max_wait_ms, 300);
        assert_eq!(c.connect_ms, 20);
        assert_eq!(c.pipe_name, r"\\.\pipe\test-1");
    }

    #[test]
    fn production_gate_requires_a_valid_file_unless_test_args() {
        let mut c = base();
        let expect = |src: Source, code: Option<&'static str>| {
            if cfg!(feature = "test-args") { None } else { code }.map(|_| src)
        };
        c.source = Source::Defaults;
        assert_eq!(
            production_gate(&c),
            expect(Source::Defaults, Some("config-absent")).map(|_| "config-absent")
        );
        c.source = Source::FileIgnored;
        assert_eq!(
            production_gate(&c),
            expect(Source::FileIgnored, Some("config-ignored")).map(|_| "config-ignored")
        );
        c.source = Source::File;
        assert_eq!(production_gate(&c), None);
    }

    #[test]
    fn relative_spool_dir_argument_is_ignored() {
        let mut c = base();
        apply_args(&mut c, &["--spool-dir".into(), "rel".into()]);
        assert_eq!(c.spool_dir, base().spool_dir);
    }

    #[test]
    fn pipe_path_rules() {
        let mut c = base();
        assert_eq!(
            c.pipe_path("S-1-5-21-1-2-3-1001").as_deref(),
            Some(r"\\.\pipe\escritorio-ctl-S-1-5-21-1-2-3-1001")
        );
        c.pipe_name = r"\\.\pipe\literal-x".into();
        assert_eq!(c.pipe_path("S").as_deref(), Some(r"\\.\pipe\literal-x"));
        c.pipe_name = r"\\server\pipe\x".into();
        assert_eq!(c.pipe_path("S"), None);
        c.pipe_name = r"\\.\pipe\a\b".into();
        assert_eq!(c.pipe_path("S"), None);
        c.pipe_name = r"\\.\C:\file".into();
        assert_eq!(c.pipe_path("S"), None);
    }
}
