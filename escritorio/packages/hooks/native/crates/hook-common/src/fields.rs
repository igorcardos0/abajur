//! Campos estruturais do payload do hook (SR-064): extraídos e validados **antes** do `redact`, com os formatos do
//! contrato (`packages/contracts/src/events.ts`). Campo fora do formato é tratado como texto livre (não é extraído).

use serde_json::{Map, Value};

use crate::crypto::{hex, sha256};

fn all_bytes(s: &str, f: impl Fn(u8) -> bool) -> bool {
    s.bytes().all(f)
}

fn id_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

/// `^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$`
pub fn valid_session_id(s: &str) -> bool {
    (8..=128).contains(&s.len()) && s.as_bytes()[0].is_ascii_alphanumeric() && all_bytes(s, id_byte)
}

/// `^[A-Z][A-Za-z]{1,63}$`
pub fn valid_hook_event_name(s: &str) -> bool {
    (2..=64).contains(&s.len())
        && s.as_bytes()[0].is_ascii_uppercase()
        && all_bytes(s, |b| b.is_ascii_alphabetic())
}

/// `^[A-Za-z0-9_.:-]{1,256}$` (TOOL_NAME_PATTERN do contrato)
pub fn valid_tool_name(s: &str) -> bool {
    (1..=256).contains(&s.len()) && all_bytes(s, |b| id_byte(b) || b == b'.' || b == b':')
}

/// `^[A-Za-z0-9_-]{1,64}$`
pub fn valid_agent_id(s: &str) -> bool {
    (1..=64).contains(&s.len()) && all_bytes(s, id_byte)
}

/// Qualquer string com até 256 unidades UTF-16 (`z.string().max(256)`; `""` = agente interno do `/compact`).
pub fn valid_agent_type(s: &str) -> bool {
    s.len() <= 1024 && s.encode_utf16().count() <= 256
}

/// `^[A-Za-z0-9_-]{1,128}$`
pub fn valid_tool_use_id(s: &str) -> bool {
    (1..=128).contains(&s.len()) && all_bytes(s, id_byte)
}

/// Validador de formato de um campo estrutural.
pub type Validator = fn(&str) -> bool;

/// Os campos estruturais na ordem do `SpoolSalvagedMetaSchema`, com o validador de cada um.
pub const STRUCTURAL: [(&str, Validator); 6] = [
    ("session_id", valid_session_id),
    ("hook_event_name", valid_hook_event_name),
    ("tool_name", valid_tool_name),
    ("agent_id", valid_agent_id),
    ("agent_type", valid_agent_type),
    ("tool_use_id", valid_tool_use_id),
];

/// Campos estruturais válidos encontrados (só os presentes e no formato), na ordem de [`STRUCTURAL`].
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Meta(pub Vec<(&'static str, String)>);

impl Meta {
    pub fn get(&self, name: &str) -> Option<&str> {
        self.0
            .iter()
            .find(|(k, _)| *k == name)
            .map(|(_, v)| v.as_str())
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Objeto JSON `{"session_id":…,…}` na ordem de [`STRUCTURAL`] (para o `meta` da linha de erro).
    pub fn to_json(&self) -> String {
        let mut s = String::from("{");
        for (i, (k, v)) in self.0.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            s.push('"');
            s.push_str(k);
            s.push_str("\":");
            s.push_str(&json_string(v));
        }
        s.push('}');
        s
    }
}

/// Literal JSON de uma string (escape do `serde_json`).
pub fn json_string(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".to_string())
}

/// Campos estruturais válidos de um payload já parseado.
pub fn meta_from_object(obj: &Map<String, Value>) -> Meta {
    let mut m = Meta::default();
    for (name, valid) in STRUCTURAL {
        if let Some(Value::String(v)) = obj.get(name)
            && valid(v)
        {
            m.0.push((name, v.clone()));
        }
    }
    m
}

/// Valor da string do primeiro (`last = false`) ou do último (`last = true`) `"<key>":"…"` sem espaços em `buf`.
/// Usado só quando o payload é grande demais para o parse completo. Recusa valores com escape (`\`) ou com mais de
/// 1.024 bytes; o formato de cada campo é validado depois por [`STRUCTURAL`].
pub fn scan_str(buf: &[u8], key: &str, last: bool) -> Option<String> {
    let pat = format!("\"{key}\":\"");
    let pat = pat.as_bytes();
    if buf.len() < pat.len() {
        return None;
    }
    let mut positions = buf
        .windows(pat.len())
        .enumerate()
        .filter(|(_, w)| *w == pat);
    let (i, _) = if last {
        positions.next_back()?
    } else {
        positions.next()?
    };
    let rest = &buf[i + pat.len()..];
    let end = rest.iter().take(1025).position(|&b| b == b'"')?;
    let raw = &rest[..end];
    if raw.contains(&b'\\') {
        return None;
    }
    String::from_utf8(raw.to_vec()).ok()
}

/// Campos estruturais por varredura da cabeça (primeira ocorrência: no payload real eles vêm antes de `tool_input`) e,
/// se faltar, da cauda (última ocorrência: `tool_use_id` vem depois de `tool_input`). Só valores no formato.
pub fn meta_from_scan(head: &[u8], tail: &[u8]) -> Meta {
    let mut m = Meta::default();
    for (name, valid) in STRUCTURAL {
        let v = scan_str(head, name, false)
            .filter(|v| valid(v))
            .or_else(|| scan_str(tail, name, true).filter(|v| valid(v)));
        if let Some(v) = v {
            m.0.push((name, v));
        }
    }
    m
}

/// Nome de arquivo do spool para uma sessão (SR-004): o próprio id se for `[A-Za-z0-9_-]{1,64}`, senão o SHA-256 em
/// hexadecimal (64 caracteres); sem sessão, `unknown`. O resultado nunca contém separador de caminho, `.` ou `:`.
pub fn sanitize_session(id: Option<&str>) -> String {
    match id {
        None => "unknown".to_string(),
        Some(s) if !s.is_empty() && s.len() <= 64 && all_bytes(s, id_byte) => s.to_string(),
        Some(s) => sha256(s.as_bytes())
            .map(|h| hex(&h))
            .unwrap_or_else(|| "unknown".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_match_contract() {
        assert!(valid_session_id("2420a440-4efe-4f52-ba7b-770525fb8b92"));
        assert!(!valid_session_id("short"));
        assert!(!valid_session_id("-starts-with-dash"));
        assert!(!valid_session_id(&"a".repeat(129)));
        assert!(valid_session_id(&"a".repeat(128)));
        assert!(!valid_session_id("..\\..\\x-aaaaaaa"));
        assert!(valid_hook_event_name("PreToolUse"));
        assert!(!valid_hook_event_name("preToolUse"));
        assert!(!valid_hook_event_name("P"));
        assert!(!valid_hook_event_name("Pre-Tool"));
        assert!(valid_tool_name("mcp__server__tool.x:y"));
        assert!(!valid_tool_name("Bash; rm"));
        assert!(!valid_tool_name(""));
        assert!(valid_agent_id("acf6f1dfcffb269d2"));
        assert!(!valid_agent_id(&"a".repeat(65)));
        assert!(valid_agent_type(""));
        assert!(valid_agent_type("spike-b"));
        assert!(valid_agent_type(&"é".repeat(256)));
        assert!(!valid_agent_type(&"é".repeat(257)));
        assert!(!valid_agent_type(&"😀".repeat(129))); // 258 unidades UTF-16
        assert!(valid_tool_use_id("toolu_013Qnu47KAfHUYemaWETS5TZ"));
        assert!(!valid_tool_use_id("toolu 1"));
    }

    #[test]
    fn meta_from_object_keeps_only_valid_fields_in_order() {
        let v: Value = serde_json::from_str(
            r#"{"tool_use_id":"toolu_1","agent_type":"x","session_id":"..\\x","hook_event_name":"PreToolUse","tool_name":7}"#,
        )
        .unwrap();
        let m = meta_from_object(v.as_object().unwrap());
        assert_eq!(
            m.0,
            vec![
                ("hook_event_name", "PreToolUse".to_string()),
                ("agent_type", "x".to_string()),
                ("tool_use_id", "toolu_1".to_string()),
            ]
        );
        assert_eq!(
            m.to_json(),
            r#"{"hook_event_name":"PreToolUse","agent_type":"x","tool_use_id":"toolu_1"}"#
        );
    }

    #[test]
    fn scan_finds_head_first_and_tail_last() {
        let head = br#"{"session_id":"2420a440-4efe-4f52-ba7b-770525fb8b92","hook_event_name":"PreToolUse","tool_input":{"x":"#;
        let tail =
            br#"aaa\"tool_use_id\":\"fake\"","tool_use_id":"inner"},"tool_use_id":"toolu_real"}"#;
        let m = meta_from_scan(head, tail);
        assert_eq!(
            m.get("session_id"),
            Some("2420a440-4efe-4f52-ba7b-770525fb8b92")
        );
        assert_eq!(m.get("hook_event_name"), Some("PreToolUse"));
        assert_eq!(m.get("tool_use_id"), Some("toolu_real"));
        assert_eq!(m.get("agent_id"), None);
        assert_eq!(scan_str(br#""a":"x\"y""#, "a", false), None);
        assert_eq!(scan_str(br#""a":"unterminated"#, "a", false), None);
    }

    #[test]
    fn sanitize_session_never_escapes_the_folder() {
        assert_eq!(sanitize_session(None), "unknown");
        assert_eq!(sanitize_session(Some("abc_DEF-1")), "abc_DEF-1");
        for evil in [
            "..\\..\\x",
            "../../x",
            "a/b",
            "c:x",
            "a\0b",
            "",
            ".",
            "..",
            &"a".repeat(300),
        ] {
            let s = sanitize_session(Some(evil));
            assert_eq!(s.len(), 64, "{evil:?}");
            assert!(s.bytes().all(|b| b.is_ascii_hexdigit()));
        }
    }
}
