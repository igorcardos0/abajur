//! Montagem da linha do spool (`SpoolLineSchema` / `SpoolErrorLineSchema` de `packages/contracts/src/events.ts`) e
//! escolha do arquivo (`<spool>\<AAAA-MM-DD>\<sessão>.jsonl`, rotação `-r<N>` a partir de 64 MiB).

use std::path::{Component, Path, PathBuf};

use hook_common::fields::{Meta, json_string, meta_from_object, meta_from_scan};
use hook_common::stdin::Stdin;
use serde_json::Value;

/// Tamanho a partir do qual um arquivo do spool não recebe mais linhas (vai para `-r2`, `-r3`, …).
pub const ROTATE_BYTES: u64 = 64 * 1024 * 1024;
/// Último sufixo de rotação tentado; acima disso o evento é descartado em silêncio (`spool-rotate-exhausted`).
pub const MAX_ROTATION: u32 = 9_999;

/// Motivos de `payload_error` (contrato v1.1).
pub const INVALID_JSON: &str = "invalid_json";
pub const NOT_OBJECT: &str = "not_object";
pub const TOO_BIG: &str = "too_big";
pub const REDACT_FAILED: &str = "redact_failed";

/// O que vai no campo `payload`.
#[derive(Debug)]
pub enum Payload {
    /// Objeto mascarado, já serializado (uma linha).
    Full(String),
    /// `payload: null` + motivo + `meta` (campos estruturais válidos lidos antes da falha). Nunca o conteúdo.
    Error { code: &'static str, meta: Meta },
}

/// Resultado da leitura + `redact`: o payload e o texto do `session_id` que dá nome ao arquivo.
#[derive(Debug)]
pub struct Classified {
    pub payload: Payload,
    pub session: Option<String>,
}

/// Classifica o stdin e aplica o `redact` (injetado para os testes). Os campos estruturais válidos são retirados do
/// objeto **antes** do `redact` e recolocados depois (SR-064): o `redact` nunca os vê nem os altera.
pub fn classify<E>(
    st: &Stdin,
    edge: usize,
    redact: impl FnOnce(Value) -> Result<Value, E>,
) -> Classified {
    let error = |code, meta: Meta| Classified {
        session: meta.get("session_id").map(str::to_owned),
        payload: Payload::Error { code, meta },
    };
    let scan = || meta_from_scan(&st.head[..st.head.len().min(edge)], &st.tail);
    if st.truncated() {
        return error(TOO_BIG, scan());
    }
    let mut obj = match serde_json::from_slice::<Value>(&st.head) {
        Err(_) => return error(INVALID_JSON, scan()),
        Ok(Value::Object(o)) => o,
        Ok(_) => return error(NOT_OBJECT, Meta::default()),
    };
    let meta = meta_from_object(&obj);
    // Nome do arquivo: o `session_id` do payload, se for string (inválido → hash em `sanitize_session`).
    let session = match obj.get("session_id") {
        Some(Value::String(s)) => Some(s.clone()),
        _ => None,
    };
    for (name, _) in &meta.0 {
        obj.remove(*name);
    }
    let mut masked = match redact(Value::Object(obj)) {
        Ok(Value::Object(m)) => m,
        _ => {
            return Classified {
                session,
                payload: Payload::Error {
                    code: REDACT_FAILED,
                    meta,
                },
            };
        }
    };
    for (name, value) in &meta.0 {
        masked.insert((*name).to_string(), Value::String(value.clone()));
    }
    match serde_json::to_string(&Value::Object(masked)) {
        Ok(s) => Classified {
            session,
            payload: Payload::Full(s),
        },
        Err(_) => Classified {
            session,
            payload: Payload::Error {
                code: REDACT_FAILED,
                meta,
            },
        },
    }
}

/// Campos do envelope que não dependem do stdin.
pub struct Envelope<'a> {
    pub event_id: &'a str,
    pub spool_ts: &'a str,
    pub redact_version: &'a str,
    pub project_dir: Option<&'a str>,
}

/// Uma linha JSON terminada em `\n`, com as chaves na ordem do contrato: `schema_version`, `event_id`, `spool_ts`,
/// `source`, `redact_version`, `project_dir`, `payload` [, `payload_error`, `stdin_bytes`, `meta`].
pub fn build_line(env: &Envelope, payload: &Payload, stdin_bytes: u64) -> String {
    let body_len = match payload {
        Payload::Full(s) => s.len(),
        Payload::Error { .. } => 256,
    };
    let mut s = String::with_capacity(body_len + 256);
    s.push_str("{\"schema_version\":1,\"event_id\":");
    s.push_str(&json_string(env.event_id));
    s.push_str(",\"spool_ts\":");
    s.push_str(&json_string(env.spool_ts));
    s.push_str(",\"source\":\"hook\",\"redact_version\":");
    s.push_str(&json_string(env.redact_version));
    s.push_str(",\"project_dir\":");
    match env.project_dir {
        Some(p) => s.push_str(&json_string(p)),
        None => s.push_str("null"),
    }
    s.push_str(",\"payload\":");
    match payload {
        Payload::Full(p) => s.push_str(p),
        Payload::Error { code, meta } => {
            s.push_str("null,\"payload_error\":");
            s.push_str(&json_string(code));
            s.push_str(",\"stdin_bytes\":");
            s.push_str(&stdin_bytes.to_string());
            if !meta.is_empty() {
                s.push_str(",\"meta\":");
                s.push_str(&meta.to_json());
            }
        }
    }
    s.push_str("}\n");
    s
}

/// Arquivo do dia para a sessão `name` (já saneada): `<name>.jsonl` se tiver < 64 MiB, senão o primeiro
/// `<name>-r<N>.jsonl` (N = 2, 3, …) com < 64 MiB. Arquivo ausente conta como vazio.
pub fn choose_file(day: &Path, name: &str, limit: u64) -> Option<PathBuf> {
    let size = |p: &Path| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    let first = day.join(format!("{name}.jsonl"));
    if size(&first) < limit {
        return Some(first);
    }
    (2..=MAX_ROTATION)
        .map(|n| day.join(format!("{name}-r{n}.jsonl")))
        .find(|p| size(p) < limit)
}

/// `path` = `spool\<um componente>\<um componente>`, sem `..`/`.`/prefixo extra (comparação por componentes).
pub fn inside(spool: &Path, path: &Path) -> bool {
    let base: Vec<Component> = spool.components().collect();
    let full: Vec<Component> = path.components().collect();
    full.len() == base.len() + 2
        && full[..base.len()] == base[..]
        && full[base.len()..]
            .iter()
            .all(|c| matches!(c, Component::Normal(_)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use hook_common::fields::STRUCTURAL;
    use hook_common::stdin::read_from;

    fn st(bytes: &[u8]) -> Stdin {
        read_from(bytes, 1024 * 1024, 64 * 1024)
    }

    fn env() -> Envelope<'static> {
        Envelope {
            event_id: "019a0000-0000-7000-8000-000000000000",
            spool_ts: "2026-10-27T20:55:54.744Z",
            redact_version: "0.0.0+stub",
            project_dir: Some("C:\\proj \"x\""),
        }
    }

    fn mask_all(v: Value) -> Value {
        match v {
            Value::String(_) => Value::String("[REDACTED:x]".into()),
            Value::Array(a) => Value::Array(a.into_iter().map(mask_all).collect()),
            Value::Object(o) => {
                Value::Object(o.into_iter().map(|(k, v)| (k, mask_all(v))).collect())
            }
            x => x,
        }
    }

    #[test]
    fn structural_fields_bypass_the_redact() {
        let input = br#"{"session_id":"2420a440-4efe-4f52-ba7b-770525fb8b92","hook_event_name":"PreToolUse","tool_name":"Bash","agent_id":"acf6f1dfcffb269d2","agent_type":"spike-b","tool_use_id":"toolu_013Q","cwd":"C:\\x","tool_input":{"command":"echo"}}"#;
        let seen = std::cell::RefCell::new(None);
        let c = classify(&st(input), 64 * 1024, |v: Value| -> Result<Value, ()> {
            *seen.borrow_mut() = Some(v.clone());
            Ok(mask_all(v))
        });
        let given = seen.into_inner().unwrap();
        for (k, _) in STRUCTURAL {
            assert!(given.get(k).is_none(), "{k} reached the redact");
        }
        let Payload::Full(p) = c.payload else {
            panic!("expected full")
        };
        let v: Value = serde_json::from_str(&p).unwrap();
        assert_eq!(v["session_id"], "2420a440-4efe-4f52-ba7b-770525fb8b92");
        assert_eq!(v["hook_event_name"], "PreToolUse");
        assert_eq!(v["agent_type"], "spike-b");
        assert_eq!(v["tool_use_id"], "toolu_013Q");
        assert_eq!(v["cwd"], "[REDACTED:x]");
        assert_eq!(v["tool_input"]["command"], "[REDACTED:x]");
        assert_eq!(
            c.session.as_deref(),
            Some("2420a440-4efe-4f52-ba7b-770525fb8b92")
        );
    }

    #[test]
    fn invalid_structural_value_goes_through_the_redact() {
        let input = br#"{"session_id":"..\\..\\evil","hook_event_name":"PreToolUse"}"#;
        let c = classify(&st(input), 64 * 1024, |v: Value| -> Result<Value, ()> {
            Ok(mask_all(v))
        });
        let Payload::Full(p) = c.payload else {
            panic!()
        };
        let v: Value = serde_json::from_str(&p).unwrap();
        assert_eq!(v["session_id"], "[REDACTED:x]");
        assert_eq!(c.session.as_deref(), Some("..\\..\\evil"));
    }

    #[test]
    fn redact_failure_writes_metadata_only() {
        let input = br#"{"session_id":"2420a440-4efe-4f52-ba7b-770525fb8b92","hook_event_name":"PostToolUse","tool_response":"sk-ant-FAKE-secret"}"#;
        let c = classify(&st(input), 64 * 1024, |_v: Value| -> Result<Value, ()> {
            Err(())
        });
        let line = build_line(&env(), &c.payload, input.len() as u64);
        assert!(!line.contains("sk-ant"), "{line}");
        assert!(line.contains(r#""payload":null,"payload_error":"redact_failed","stdin_bytes":"#));
        assert!(line.contains(
            r#""meta":{"session_id":"2420a440-4efe-4f52-ba7b-770525fb8b92","hook_event_name":"PostToolUse"}"#
        ));
        // Redact que devolve algo que não é objeto também é falha fechada.
        let c = classify(&st(input), 64 * 1024, |_v: Value| -> Result<Value, ()> {
            Ok(Value::Null)
        });
        assert!(matches!(
            c.payload,
            Payload::Error {
                code: REDACT_FAILED,
                ..
            }
        ));
    }

    #[test]
    fn error_classes() {
        let ok = |v: Value| -> Result<Value, ()> { Ok(v) };
        for (input, code) in [
            (&b""[..], INVALID_JSON),
            (b"not json", INVALID_JSON),
            (b"{\"a\":", INVALID_JSON),
            (b"\xff\xfe{}", INVALID_JSON),
            (b"[1,2]", NOT_OBJECT),
            (b"\"str\"", NOT_OBJECT),
            (b"42", NOT_OBJECT),
            (b"null", NOT_OBJECT),
        ] {
            let c = classify(&st(input), 64 * 1024, ok);
            match c.payload {
                Payload::Error { code: got, .. } => assert_eq!(got, code, "{input:?}"),
                Payload::Full(_) => panic!("{input:?}"),
            }
        }
        let big = read_from(&vec![b' '; 2000][..], 1000, 100);
        assert!(matches!(
            classify(&big, 64, ok).payload,
            Payload::Error { code: TOO_BIG, .. }
        ));
    }

    #[test]
    fn invalid_json_salvages_valid_meta_by_scan() {
        let input = br#"{"session_id":"2420a440-4efe-4f52-ba7b-770525fb8b92","hook_event_name":"PreToolUse","tool_input":{"x":"#;
        let c = classify(&st(input), 64 * 1024, |v: Value| -> Result<Value, ()> {
            Ok(v)
        });
        let Payload::Error { code, meta } = &c.payload else {
            panic!()
        };
        assert_eq!(*code, INVALID_JSON);
        assert_eq!(meta.get("hook_event_name"), Some("PreToolUse"));
        assert_eq!(
            c.session.as_deref(),
            Some("2420a440-4efe-4f52-ba7b-770525fb8b92")
        );
    }

    #[test]
    fn line_key_order_and_escaping() {
        let line = build_line(&env(), &Payload::Full("{\"a\":1}".into()), 7);
        assert_eq!(
            line,
            "{\"schema_version\":1,\"event_id\":\"019a0000-0000-7000-8000-000000000000\",\"spool_ts\":\"2026-10-27T20:55:54.744Z\",\"source\":\"hook\",\"redact_version\":\"0.0.0+stub\",\"project_dir\":\"C:\\\\proj \\\"x\\\"\",\"payload\":{\"a\":1}}\n"
        );
        let err = build_line(
            &Envelope {
                project_dir: None,
                ..env()
            },
            &Payload::Error {
                code: INVALID_JSON,
                meta: Meta::default(),
            },
            12,
        );
        assert!(err.ends_with(
            ",\"project_dir\":null,\"payload\":null,\"payload_error\":\"invalid_json\",\"stdin_bytes\":12}\n"
        ));
        assert_eq!(err.matches('\n').count(), 1);
    }

    #[test]
    fn inside_rejects_escapes() {
        let spool = Path::new(r"C:\t\spool");
        assert!(inside(spool, Path::new(r"C:\t\spool\2026-10-27\abc.jsonl")));
        assert!(!inside(spool, Path::new(r"C:\t\spool\..\x.jsonl")));
        assert!(!inside(
            spool,
            Path::new(r"C:\t\spool\2026-10-27\a\b.jsonl")
        ));
        assert!(!inside(
            spool,
            Path::new(r"C:\t\other\2026-10-27\abc.jsonl")
        ));
        assert!(!inside(spool, Path::new(r"C:\t\spool\2026-10-27")));
    }
}
