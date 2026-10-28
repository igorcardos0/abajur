//! Public API behaviour: fail closed (SR-061), idempotence (SR-056), walker (SR-053), images (SR-063), known secrets
//! (SR-060), Unicode probes of the O0 proof, REDACT_VERSION (SR-067) and the 37 real hook payloads (structure kept,
//! JSON valid). Every secret-looking value here is synthetic (`EXEMPLOFALSO…`), never from the corpus.

use escritorio_redact::{FailReason, MAX_INPUT_BYTES, redact_event, redact_text};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::time::Duration;

const B: Duration = Duration::from_secs(10);

fn fake_gh() -> String {
    format!("ghp_EXEMPLOFALSO{}", "0123456789ABCDEFGHIJKLMN")
}

#[test]
fn version_and_source_constants() {
    let (catalog, hash) = escritorio_redact::REDACT_VERSION.split_once('+').unwrap_or(("", ""));
    assert_eq!(catalog, escritorio_redact::CATALOG_VERSION);
    assert_eq!(hash.len(), 12);
    assert!(hash.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
    assert!(escritorio_redact::RULES_SHA256.starts_with(hash));
    assert!(["core", "example", "env"].contains(&escritorio_redact::RULES_SOURCE));
    assert_eq!(MAX_INPUT_BYTES, 8 * 1024 * 1024);
}

#[test]
fn fail_closed_budget_zero_and_too_large() {
    let secret = format!("export GITHUB_TOKEN={}", fake_gh());
    let e = redact_text(&secret, Duration::ZERO).err();
    assert_eq!(e.map(|f| f.reason), Some(FailReason::BudgetExceeded));
    let e = redact_event(json!({ "cmd": secret }), Duration::ZERO).err();
    assert_eq!(e.map(|f| f.reason), Some(FailReason::BudgetExceeded));
    let big = "a".repeat(9 * 1024 * 1024);
    let e = redact_text(&big, B).err();
    assert_eq!(e, Some(escritorio_redact::RedactFailure { reason: FailReason::TooLarge, bytes: big.len() }));
    let e = redact_event(json!({ "content": big }), B).err();
    assert_eq!(e.map(|f| f.reason), Some(FailReason::TooLarge));
    // The fail-closed payload carries only metadata.
    let p = escritorio_redact::fail_closed_payload(&escritorio_redact::RedactFailure { reason: FailReason::TooLarge, bytes: 9 });
    assert_eq!(p, json!({ "redact_falhou": true, "motivo": "too_large", "tamanho": 9 }));
    assert_eq!(escritorio_redact::fail_closed_text(), "[REDACTED:falha_redact]");
}

#[test]
fn fail_closed_on_pathological_nesting() {
    let mut v = json!("fim");
    for _ in 0..100 {
        v = json!([v]);
    }
    // Nesting ≥ 64 (MAX_JSON_DEPTH of the contracts, same as the TS walker) fails closed as too_large.
    assert_eq!(redact_event(v, B).err().map(|f| f.reason), Some(FailReason::TooLarge));
}

#[test]
fn masks_keeps_context_and_is_idempotent() {
    let gh = fake_gh();
    let input = format!("export GITHUB_TOKEN={gh} && echo ok");
    let out = redact_text(&input, B).unwrap_or_default();
    assert_eq!(out, "export GITHUB_TOKEN=[REDACTED:github_pat] && echo ok");
    assert_eq!(redact_text(&out, B).ok(), Some(out.clone()));
    // A marker in the input is never matched again (N-032 shape, synthetic).
    let m = "API_TOKEN=[REDACTED:segredo] PASSWORD=[REDACTED:senha]";
    assert_eq!(redact_text(m, B).ok().as_deref(), Some(m));
    // Nothing to mask: the text comes back byte for byte.
    let plain = "cargo build --release && git commit -m \"ok\" # 0123456789abcdef0123456789abcdef01234567";
    assert_eq!(redact_text(plain, B).ok().as_deref(), Some(plain));
}

#[test]
fn every_encoding_of_a_detected_value_is_replaced() {
    // The value is detected raw (assignment) and also appears JSON-escaped and percent-encoded elsewhere.
    let pw = "EXEMPLO\"FALSO/senha 9";
    let escaped = serde_json::to_string(pw).unwrap_or_default();
    let pct: String = "EXEMPLO%22FALSO%2Fsenha%209".to_owned();
    let input = format!("PASSWORD='{pw}'\nlog {escaped}\nurl ?q={pct}");
    let out = redact_text(&input, B).unwrap_or_default();
    assert!(!out.contains("FALSO"), "{out}");
}

#[test]
fn walker_masks_keys_values_nested_json_and_keeps_structure() {
    let gh = fake_gh();
    let inner = json!({ "env": { "GITHUB_TOKEN": gh } }).to_string();
    let ev = json!({
        "session_id": "00000000-0000-4000-8000-000000000000",
        "hook_event_name": "PostToolUse",
        "tool_name": "Bash",
        "tool_input": { "command": format!("echo {gh}") },
        "tool_response": { "stdout": inner },
        "map": { gh.clone(): 1 },
        "n": 3, "ok": true, "nada": null
    });
    let out = redact_event(ev.clone(), B).unwrap_or_default();
    let text = out.to_string();
    assert!(!text.contains(&gh), "{text}");
    for k in ["session_id", "hook_event_name", "tool_name", "n", "ok", "nada"] {
        assert_eq!(out.get(k), ev.get(k), "{k}");
    }
    assert!(out["map"].get("[REDACTED:github_pat]").is_some());
    // Keys that pollute JS prototypes are dropped (same as the TS walker).
    let polluted = redact_event(json!({ "__proto__": { "x": 1 }, "constructor": "y", "ok": 1 }), B).unwrap_or_default();
    assert_eq!(polluted, json!({ "ok": 1 }));
    // The nested JSON string is still a JSON string after masking.
    let nested: Value = serde_json::from_str(out["tool_response"]["stdout"].as_str().unwrap_or("")).unwrap_or_default();
    assert_eq!(nested["env"]["GITHUB_TOKEN"], "[REDACTED:github_pat]");
    // Colliding masked keys keep both entries.
    let ev = json!({ "map": { gh.clone(): 1, format!("ghp_EXEMPLOFALSO{}", "Z".repeat(24)): 2 } });
    let out = redact_event(ev, B).unwrap_or_default();
    assert_eq!(out["map"].as_object().map(serde_json::Map::len), Some(2));
    assert_eq!(redact_event(out.clone(), B).ok(), Some(out));
}

#[test]
fn image_blocks_and_large_data_uris_are_omitted() {
    let data = "QUJD".repeat(50_000);
    let ev = json!({ "content": [ { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": data } } ] });
    let out = redact_event(ev, B).unwrap_or_default();
    assert_eq!(out["content"][0], json!({ "type": "image", "omitido": true, "mime": "image/png", "bytes": 150_000 }));
    let text = format!("<img src=\"data:image/png;base64,{}\"> fim", "QUJD".repeat(5000));
    assert_eq!(redact_text(&text, B).ok().as_deref(), Some("<img src=\"[IMAGEM_OMITIDA]\"> fim"));
    let small = "<img src=\"data:image/png;base64,iVBORw0KGgo=\">";
    assert_eq!(redact_text(small, B).ok().as_deref(), Some(small));
}

#[test]
fn known_secrets_in_every_encoding() {
    let secret = "EXEMPLOFALSO-chave-conhecida-x9";
    assert!(!escritorio_redact::register_known_secret("curto", "conhecido"));
    assert!(escritorio_redact::register_known_secret(secret, "conhecido"));
    let b64 = {
        // base64 of the secret, computed here by hand to avoid a dependency.
        const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut s = String::new();
        for c in secret.as_bytes().chunks(3) {
            let n = (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
            for k in 0..4 {
                if k <= c.len() {
                    s.push(char::from(T[((n >> (18 - 6 * k)) & 63) as usize]));
                } else {
                    s.push('=');
                }
            }
        }
        s
    };
    let text = format!("a {secret} b \"{}\" c {} d {b64}", secret.replace('-', "\\u002d"), secret.replace('-', "%2D"));
    let out = redact_text(&text, B).unwrap_or_default();
    escritorio_redact::clear_known_secrets();
    assert!(!out.contains("conhecida"), "{out}");
    assert!(!out.contains(&b64));
    assert!(out.contains("[REDACTED:conhecido]"));
}

#[test]
fn unicode_probes_of_the_o0_proof() {
    // The O0 probes (synthetic): no failure, idempotent, and the clear cases masked.
    let gh = fake_gh();
    let probes = [
        ("Authorization: Bearer EXEMPLO FALSO1234", None),
        ("Authorization: Bearer\u{a0}EXEMPLOFALSO1234abcd", Some("EXEMPLOFALSO1234abcd")),
        ("toKen: Xk9Qm2Zr7LpV4tB8nW3sYf6H", Some("Xk9Qm2Zr7LpV4tB8nW3sYf6H")),
        ("ſecret=EXEMPLOFALSO9999", Some("EXEMPLOFALSO9999")),
        ("AUTHORİZATION: Bearer EXEMPLOFALSO0000", None),
        ("PASSWORD=ＳｅｎｈａEXEMPLO", Some("ＳｅｎｈａEXEMPLO")),
        ("token=\u{1F600}\u{1F600}EXEMPLOFALSO\u{1F600}", None),
        ("\u{1b}[33mDB_PASSWORD=EXEMPLOFALSO\u{1b}[0m", Some("EXEMPLOFALSO")),
        ("\u{feff}api_key: EXEMPLOFALSO-bom", Some("EXEMPLOFALSO-bom")),
        ("linha\u{2028}PASSWORD=EXEMPLOFALSO2028\rfim", Some("EXEMPLOFALSO2028")),
        ("", None),
    ];
    for (p, gone) in probes {
        let out = redact_text(p, B).unwrap_or_else(|f| panic!("{p:?}: {f:?}"));
        assert_eq!(redact_text(&out, B).ok().as_ref(), Some(&out), "idempotente: {p:?}");
        if let Some(g) = gone {
            assert!(!out.contains(g), "{p:?} → {out:?}");
        }
    }
    let crlf = format!("{gh}\r\nfim");
    assert_eq!(redact_text(&crlf, B).ok().as_deref(), Some("[REDACTED:github_pat]\r\nfim"));
    let two = format!("a={gh};b=ghs_EXEMPLOFALSO{}", "2".repeat(24));
    assert!(!redact_text(&two, B).unwrap_or_default().contains("EXEMPLOFALSO"));
    let far = format!("{} {gh}", "x".repeat(5000));
    assert!(redact_text(&far, B).unwrap_or_default().ends_with(" [REDACTED:github_pat]"));
}

fn payloads() -> Vec<(String, Value)> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).ancestors().nth(5).map(PathBuf::from).unwrap_or_default().join("tests/fixtures/spike/payloads/hooks");
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir).unwrap_or_else(|e| panic!("{}: {e}", dir.display())).flatten() {
        let p = e.path();
        if p.extension().is_some_and(|x| x == "json") {
            let v: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap_or_default()).unwrap_or_default();
            out.push((p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), v));
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

#[test]
fn real_hook_payloads_keep_structure_and_stay_valid() {
    let list = payloads();
    assert_eq!(list.len(), 37);
    let mut changed = Vec::new();
    for (name, v) in list {
        let out = redact_event(v.clone(), B).unwrap_or_else(|f| panic!("{name}: {f:?}"));
        for k in ["session_id", "hook_event_name", "tool_name", "tool_use_id", "agent_id", "agent_type", "transcript_path", "cwd"] {
            assert_eq!(out.get(k), v.get(k), "{name}: campo {k}");
        }
        assert!(serde_json::from_str::<Value>(&out.to_string()).is_ok());
        assert_eq!(redact_event(out.clone(), B).ok().as_ref(), Some(&out), "{name}: idempotente");
        if out != v {
            changed.push(name);
        }
    }
    println!("payloads reais alterados pelo redact: {changed:?}");
}
