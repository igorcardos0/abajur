//! Campos estruturais do payload do hook (SR-064): extraídos e validados **antes** do `redact`, com os formatos do
//! contrato (`packages/contracts/src/events.ts`). Campo fora do formato é tratado como texto livre (não é extraído).
//! Payload acima do limite do parse completo: só o prefixo de nível 1 ([`meta_from_prefix`], SEC-007); nunca a cauda.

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

/// Limite do token cru de uma chave de nível 1 que vale a pena decodificar (os nomes estruturais têm ≤ 15 bytes;
/// sobra para escapes `\uHHHH`).
const MAX_KEY_TOKEN: usize = 64;
/// Limite do token cru de um valor estrutural (`agent_type` aceita ≤ 1.024 bytes decodificados).
const MAX_VALUE_TOKEN: usize = 4 * 1024;

fn skip_ws(buf: &[u8], mut i: usize) -> usize {
    while matches!(buf.get(i), Some(b' ' | b'\t' | b'\n' | b'\r')) {
        i += 1;
    }
    i
}

/// Token de string JSON começando em `buf[i] == b'"'`: `(token cru com as aspas, índice seguinte)`. `None` = cortado
/// antes das aspas de fecho.
fn string_token(buf: &[u8], i: usize) -> Option<(&[u8], usize)> {
    let mut j = i + 1;
    loop {
        match buf.get(j)? {
            b'\\' => j += 2,
            b'"' => return Some((&buf[i..=j], j + 1)),
            _ => j += 1,
        }
    }
}

/// Pula um valor JSON qualquer começando em `i` (string, número, literal, objeto ou array, acompanhando a
/// profundidade e as strings). Devolve o índice seguinte; `None` = cortado antes do fim do valor.
fn skip_value(buf: &[u8], i: usize) -> Option<usize> {
    match *buf.get(i)? {
        b'"' => string_token(buf, i).map(|(_, n)| n),
        b'{' | b'[' => {
            let mut depth = 0usize;
            let mut j = i;
            loop {
                match *buf.get(j)? {
                    b'"' => j = string_token(buf, j)?.1,
                    b'{' | b'[' => {
                        depth += 1;
                        j += 1;
                    }
                    b'}' | b']' => {
                        depth = depth.checked_sub(1)?;
                        j += 1;
                        if depth == 0 {
                            return Some(j);
                        }
                    }
                    _ => j += 1,
                }
            }
        }
        _ => {
            let mut j = i;
            while let Some(b) = buf.get(j) {
                if matches!(b, b',' | b'}' | b']' | b' ' | b'\t' | b'\n' | b'\r') {
                    return Some(j);
                }
                j += 1;
            }
            None
        }
    }
}

fn decode(token: &[u8]) -> Option<String> {
    serde_json::from_slice::<String>(token).ok()
}

/// Campos estruturais do **nível 1** de um prefixo de objeto JSON (SEC-007). Usado só quando o payload passou do limite
/// do parse completo: um tokenizador que acompanha strings (com escapes) e a profundidade de `{}`/`[]`, lendo apenas os
/// pares `"chave":"valor"` do próprio objeto e pulando qualquer outro valor. Nada dentro de `tool_input` (nem de qualquer
/// string, objeto ou array aninhado) é promovido, por maior que seja a entrada. Para no `}` de fecho ou no corte do
/// prefixo; o par em que o corte caiu é descartado (um `tool_use_id` depois de um `tool_input` enorme fica ausente, e o
/// servidor trata `truncated:true` como o estado mais restritivo). Chave repetida: vale a última completa, como no parse
/// inteiro do `serde_json`.
pub fn meta_from_prefix(buf: &[u8]) -> Meta {
    let mut found: [Option<String>; STRUCTURAL.len()] = Default::default();
    let mut i = skip_ws(buf, 0);
    if buf.get(i) != Some(&b'{') {
        return Meta::default();
    }
    i += 1;
    loop {
        i = skip_ws(buf, i);
        match buf.get(i) {
            Some(b',') => {
                i += 1;
                continue;
            }
            Some(b'"') => {}
            _ => break,
        }
        let Some((key_token, next)) = string_token(buf, i) else {
            break;
        };
        i = skip_ws(buf, next);
        if buf.get(i) != Some(&b':') {
            break;
        }
        i = skip_ws(buf, i + 1);
        let slot = if key_token.len() <= MAX_KEY_TOKEN {
            decode(key_token).and_then(|k| STRUCTURAL.iter().position(|(n, _)| *n == k))
        } else {
            None
        };
        match buf.get(i) {
            Some(b'"') => {
                let Some((val_token, next)) = string_token(buf, i) else {
                    break;
                };
                i = next;
                if let Some(idx) = slot {
                    let valid = STRUCTURAL[idx].1;
                    found[idx] = if val_token.len() <= MAX_VALUE_TOKEN {
                        decode(val_token).filter(|v| valid(v))
                    } else {
                        None
                    };
                }
            }
            Some(_) => {
                let Some(next) = skip_value(buf, i) else {
                    break;
                };
                i = next;
                if let Some(idx) = slot {
                    found[idx] = None;
                }
            }
            None => break,
        }
    }
    let mut m = Meta::default();
    for (idx, (name, _)) in STRUCTURAL.iter().enumerate() {
        if let Some(v) = found[idx].take() {
            m.0.push((name, v));
        }
    }
    m
}

/// Chaves de nível 1 de um objeto JSON **completo**, na ordem do texto e com repetições (SEC-023: o parse normal
/// resolve chave repetida em silêncio, ficando com a última; aqui o chamador vê a repetição). `None` = o texto não é
/// um único objeto bem formado.
pub fn level_one_keys(buf: &[u8]) -> Option<Vec<String>> {
    let mut keys = Vec::new();
    let mut i = skip_ws(buf, 0);
    if buf.get(i) != Some(&b'{') {
        return None;
    }
    i = skip_ws(buf, i + 1);
    if buf.get(i) == Some(&b'}') {
        return (skip_ws(buf, i + 1) == buf.len()).then_some(keys);
    }
    loop {
        i = skip_ws(buf, i);
        if buf.get(i) != Some(&b'"') {
            return None;
        }
        let (k, next) = string_token(buf, i)?;
        keys.push(decode(k)?);
        i = skip_ws(buf, next);
        if buf.get(i) != Some(&b':') {
            return None;
        }
        i = skip_value(buf, skip_ws(buf, i + 1))?;
        i = skip_ws(buf, i);
        match buf.get(i) {
            Some(b',') => i += 1,
            Some(b'}') => return (skip_ws(buf, i + 1) == buf.len()).then_some(keys),
            _ => return None,
        }
    }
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
    fn prefix_reads_only_level_one_pairs() {
        // SEC-007: chaves cruas dentro de tool_input (string ou objeto) nunca são promovidas.
        let mut p = String::from(
            r#"{"session_id":"2420a440-4efe-4f52-ba7b-770525fb8b92","agent_id":"acf6f1dfcffb269d2","hook_event_name":"PreToolUse","tool_input":{"command":"x \"agent_id\":\"forjado\" ","agent_id":"forjado2","nested":[{"tool_use_id":"forjado3"}],"n":1,"b":true},"tool_name":"Bash","tool_response":""#,
        );
        p.push_str(&"y".repeat(10_000));
        let m = meta_from_prefix(p.as_bytes());
        assert_eq!(
            m.get("session_id"),
            Some("2420a440-4efe-4f52-ba7b-770525fb8b92")
        );
        assert_eq!(m.get("agent_id"), Some("acf6f1dfcffb269d2"));
        assert_eq!(m.get("hook_event_name"), Some("PreToolUse"));
        assert_eq!(m.get("tool_name"), Some("Bash"));
        assert_eq!(m.get("tool_use_id"), None);
        // Corte no meio de um valor estrutural: o par é descartado.
        let cut = br#"{"hook_event_name":"PreToolUse","tool_use_id":"toolu_0"#;
        assert_eq!(meta_from_prefix(cut).get("tool_use_id"), None);
        assert_eq!(
            meta_from_prefix(cut).get("hook_event_name"),
            Some("PreToolUse")
        );
        // Chave repetida: vale a última completa (como serde_json); valor não string anula.
        assert_eq!(
            meta_from_prefix(br#"{"tool_name":"A","tool_name":"B"}"#).get("tool_name"),
            Some("B")
        );
        assert_eq!(
            meta_from_prefix(br#"{"tool_name":"A","tool_name":7}"#).get("tool_name"),
            None
        );
        // Escapes na chave e no valor são decodificados; formato inválido é descartado.
        assert_eq!(
            meta_from_prefix(br#"{"tool_\u006eame":"Re\u0061d"}"#).get("tool_name"),
            Some("Read")
        );
        assert_eq!(
            meta_from_prefix(br#"{"agent_id":"a b"}"#).get("agent_id"),
            None
        );
        // Não é objeto, vazio ou cortado logo no início: nada.
        assert!(meta_from_prefix(br#"[{"agent_id":"x"}]"#).is_empty());
        assert!(meta_from_prefix(b"").is_empty());
        assert!(meta_from_prefix(b"  {").is_empty());
        // A ordem da saída é a de STRUCTURAL, não a do texto.
        let m = meta_from_prefix(
            br#"{"tool_use_id":"t1","session_id":"2420a440-4efe-4f52-ba7b-770525fb8b92"}"#,
        );
        assert_eq!(m.0[0].0, "session_id");
    }

    #[test]
    fn level_one_keys_sees_repetitions_and_rejects_malformed() {
        assert_eq!(
            level_one_keys(br#"{"action":"deny","action":"allow"}"#).unwrap(),
            vec!["action", "action"]
        );
        assert_eq!(
            level_one_keys(br#" { "a" : {"a":1,"a":2} , "b":[1,{"a":3}], "c":"}" , "d":null } "#).unwrap(),
            vec!["a", "b", "c", "d"]
        );
        assert_eq!(level_one_keys(b"{}").unwrap(), Vec::<String>::new());
        for bad in [
            &b"{"[..],
            br#"{"a":1"#,
            br#"{"a":1}x"#,
            br#"[{"a":1}]"#,
            br#"{"a"}"#,
            br#"{a:1}"#,
            b"",
        ] {
            assert!(level_one_keys(bad).is_none(), "{}", String::from_utf8_lossy(bad));
        }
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
