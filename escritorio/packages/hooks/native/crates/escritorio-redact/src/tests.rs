//! Unit tests of the internals: SHA-256, strict schema + regex subset (twin of redact-rules.test.ts), rule vectors of
//! the embedded file, exclusions, views and offset maps, entropy, `nao_localizado`, adversarial inputs (SR-071).
//! Timing assertions only run in optimized builds (`cargo test --release`).

use crate::{codec, engine, schema, sha256, views};
use serde_json::Value;
use std::time::{Duration, Instant};

fn cat() -> &'static crate::rules::Catalog {
    crate::catalog().unwrap_or_else(|| panic!("catálogo embutido inválido"))
}

fn file() -> Value {
    serde_json::from_str(crate::RULES_JSON).unwrap_or_else(|e| panic!("RULES_JSON: {e}"))
}

const MIB: usize = 1024 * 1024;

// ------------------------------------------------------------------------------------------------------- sha256

#[test]
fn sha256_known_answers() {
    assert_eq!(sha256::sha256_hex(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    assert_eq!(sha256::sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    assert_eq!(
        sha256::sha256_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
        "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
    );
    let million = vec![b'a'; 1_000_000];
    assert_eq!(sha256::sha256_hex(&million), "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
    // Padding edges: 55, 56, 63, 64 bytes (one or two final blocks).
    assert_eq!(sha256::sha256_hex(&[b'a'; 55]), "9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318");
    assert_eq!(sha256::sha256_hex(&[b'a'; 56]), "b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a");
    assert_eq!(sha256::sha256_hex(&[b'a'; 64]), "ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb");
}

// ------------------------------------------------------------------------------------------- schema and subset

#[test]
fn subset_checker_rejects_the_33_forbidden_patterns() {
    let forbidden = [
        ("(?<=key=)[a-z]{1,9}", "lookaround"),
        ("(?!x)[a-z]{1,9}", "lookaround"),
        ("(?<a>x)\\k<a>", "backreference"),
        ("(?<a>x)\\1", "backreference"),
        ("\\w{1,9}", "shorthand_class"),
        ("[\\d]{1,9}", "shorthand_class"),
        ("\\s", "shorthand_class"),
        ("\\btoken", "word_boundary"),
        ("\\p{L}{1,4}", "unicode_property"),
        ("a.b", "dot"),
        ("[a-z]+", "unbounded_quantifier"),
        ("x*", "unbounded_quantifier"),
        ("[a-z]{3,}", "unbounded_quantifier"),
        ("[a-z]{1,99999}", "quantifier_too_large"),
        ("(?:[a-z]{1,3}){1,9}", "nested_quantifier"),
        ("(?:a|ab){1,9}", "quantified_alternation"),
        ("(?:(?:a|b)c){2,4}", "quantified_alternation"),
        ("(?i)token", "inline_flags"),
        ("(abc)", "unnamed_group"),
        ("(?P<n>abc)", "python_named_group"),
        ("(?<1bad>abc)", "invalid_group_name"),
        ("\\/", "escape_not_allowed"),
        ("\\-", "escape_not_allowed"),
        ("\\x4", "escape_not_allowed"),
        ("a{", "literal_brace"),
        ("a}", "literal_brace"),
        ("[a[b]]", "nested_class"),
        ("[a-z&&[^x]]", "class_set_operation"),
        ("[a--b]", "class_set_operation"),
        ("[]a]", "ambiguous_class_bracket"),
        ("[^]", "empty_class"),
        ("(?:abc", "unterminated"),
        ("[abc", "unterminated"),
    ];
    for (p, code) in forbidden {
        let found = schema::find_regex_subset_violations(p);
        assert!(found.contains(&code), "{p}: esperado {code}, achou {found:?}");
    }
}

#[test]
fn subset_checker_accepts_the_allowed_patterns() {
    for p in [
        "(?<lead>^|[^A-Za-z0-9_])(?<secret>ghp_[A-Za-z0-9]{36,255})",
        "(?:[A-Z]{2,10} )?PRIVATE",
        "[\\-a-z]{1,4}",
        "\\x41\\u00e9\\t\\r\\n\\.\\$\\{\\}",
        "[A-Za-z0-9+/=]{4,8}?",
        "^abc$",
    ] {
        assert_eq!(schema::find_regex_subset_violations(p), Vec::<&str>::new(), "{p}");
        assert!(regex::Regex::new(p).is_ok(), "{p} compila");
    }
}

#[test]
fn embedded_file_is_valid_and_every_pattern_compiles() {
    let f = file();
    assert_eq!(schema::validate(&f), Vec::<String>::new());
    assert_eq!(schema::compile_issues(&f), Vec::<String>::new());
    assert_eq!(cat().rules.len(), f["rules"].as_array().map_or(0, Vec::len));
}

#[test]
fn strict_parse_rejects_what_zod_rejects() {
    let base = file();
    let mutate = |f: &dyn Fn(&mut Value)| {
        let mut v = base.clone();
        f(&mut v);
        schema::validate(&v)
    };
    type Mutation = Box<dyn Fn(&mut Value)>;
    let cases: Vec<(&str, Mutation)> = vec![
        ("campo desconhecido", Box::new(|v| v["extra"] = Value::Bool(true))),
        ("campo ausente", Box::new(|v| drop(v.as_object_mut().map(|m| m.remove("entropy"))))),
        ("regra com campo desconhecido", Box::new(|v| v["rules"][0]["x"] = Value::Null)),
        ("número com ponto", Box::new(|v| v["rules"][0]["priority"] = serde_json::json!(50.0))),
        ("prioridade > 1000", Box::new(|v| v["rules"][0]["priority"] = serde_json::json!(1001))),
        ("marker_type fora da lista", Box::new(|v| v["rules"][0]["marker_type"] = "nao_existe".into())),
        ("mask_group ausente", Box::new(|v| v["rules"][0]["mask_group"] = "nada".into())),
        ("regex fora do subconjunto", Box::new(|v| v["rules"][0]["pattern"] = "(?<secret>\\w+)".into())),
        ("primeira visão não é raw", Box::new(|v| drop(v["views"].as_array_mut().map(|a| a.remove(0))))),
        ("visão desconhecida", Box::new(|v| v["views"][1]["id"] = "rot13".into())),
        ("exclusão não ancorada", Box::new(|v| v["identifier_exclusions"][0]["pattern"] = "[0-9a-f]{7,64}".into())),
        ("id repetido", Box::new(|v| {
            let r0 = v["rules"][0]["id"].clone();
            v["rules"][1]["id"] = r0;
        })),
        ("format_version 2", Box::new(|v| v["format_version"] = serde_json::json!(2))),
        ("marcador diferente", Box::new(|v| v["marker"]["prefix"] = "[MASK:".into())),
        ("entropia sem filtro", Box::new(|v| {
            if let Some(rules) = v["rules"].as_array_mut() {
                for r in rules {
                    if r["kind"] == "entropy" {
                        r["entropy_filter"] = Value::Bool(false);
                    }
                }
            }
        })),
        ("literal maiúsculo com case_insensitive", Box::new(|v| {
            if let Some(rules) = v["rules"].as_array_mut() {
                for r in rules {
                    if r["case_insensitive"] == true {
                        r["literals"][0] = "PASSWORD".into();
                    }
                }
            }
        })),
    ];
    for (what, f) in cases {
        assert!(!mutate(f.as_ref()).is_empty(), "o parse estrito deveria reprovar: {what}");
    }
    // A pattern that matches the empty string passes the subset but fails the compile check.
    let mut v = base.clone();
    v["rules"][0]["pattern"] = "(?<secret>[a-z]{0,4})".into();
    assert!(schema::validate(&v).is_empty());
    assert!(!schema::compile_issues(&v).is_empty());
}

#[test]
fn canonical_form_and_version_change_with_any_rule_change() {
    // Same computation as build.rs over the embedded file and over a modified copy (SR-067).
    let f = file();
    let canonical = serde_json::to_string(&f).unwrap_or_default();
    assert_eq!(canonical, crate::RULES_JSON, "RULES_JSON já está em forma canônica");
    assert_eq!(sha256::sha256_hex(canonical.as_bytes()), crate::RULES_SHA256);
    let version = format!("{}+{}", crate::CATALOG_VERSION, crate::RULES_SHA256.get(..12).unwrap_or(""));
    assert_eq!(version, crate::REDACT_VERSION);
    let mut changed = f.clone();
    let p = changed["rules"][0]["priority"].as_u64().unwrap_or(0);
    changed["rules"][0]["priority"] = Value::from(if p == 0 { 1 } else { p - 1 });
    let sha2 = sha256::sha256_hex(serde_json::to_string(&changed).unwrap_or_default().as_bytes());
    assert_ne!(sha2, crate::RULES_SHA256);
    // Key order of the source never matters (BTreeMap): the canonical form starts with the sorted keys.
    assert!(canonical.starts_with("{\"catalog_version\":"));
    assert!(!canonical.contains('\n'));
}

// --------------------------------------------------------------------------------------------- rule vectors

#[test]
fn rule_vectors_positive_and_negative() {
    let f = file();
    let mut checked = 0;
    for (idx, r) in f["rules"].as_array().into_iter().flatten().enumerate() {
        let id = r["id"].as_str().unwrap_or("?");
        let rule = &cat().rules[idx];
        let marker = cat().marker(&rule.marker_type);
        for v in r["tests"]["positive"].as_array().into_iter().flatten() {
            let input = v["input"].as_str().unwrap_or("");
            let (out, masked) = engine::apply_single_rule(cat(), idx, input).unwrap_or_else(|_| panic!("{id}"));
            let expected: Vec<String> =
                v["masked"].as_array().into_iter().flatten().filter_map(|m| m.as_str().map(str::to_owned)).collect();
            assert_eq!(masked, expected, "{id}: trechos mascarados");
            for m in &expected {
                assert!(!out.contains(m.as_str()), "{id}: trecho sobrou");
            }
            for p in v["preserved"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                assert!(out.contains(p), "{id}: contexto perdido");
            }
            assert!(out.contains(&marker), "{id}: marcador");
            let (again, _) = engine::apply_single_rule(cat(), idx, &out).unwrap_or_else(|_| panic!("{id}"));
            assert_eq!(again, out, "{id}: idempotente (regra sozinha)");
            let hay = if rule.case_insensitive { input.to_lowercase() } else { input.to_owned() };
            assert!(rule.literals.iter().any(|l| hay.contains(l.as_str())), "{id}: pré-filtro cobre o positivo");
            // The full engine also hides every masked piece and keeps the context.
            let full = crate::redact_text(input, Duration::from_secs(5)).unwrap_or_else(|e| panic!("{id}: {e:?}"));
            for m in &expected {
                assert!(!full.contains(m.as_str()), "{id}: trecho sobrou no motor completo");
            }
            checked += 1;
        }
        for n in r["tests"]["negative"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            let (out, _) = engine::apply_single_rule(cat(), idx, n).unwrap_or_else(|_| panic!("{id}"));
            assert_eq!(out, n, "{id}: negativo alterado");
        }
    }
    assert!(checked > 0);
    println!("vetores positivos verificados: {checked}");
}

#[test]
fn exclusion_vectors() {
    let f = file();
    for (key, list) in [("identifier_exclusions", &cat().identifier_exclusions), ("reference_exclusions", &cat().reference_exclusions)] {
        for (i, e) in f[key].as_array().into_iter().flatten().enumerate() {
            let ex = &list.items[i];
            for m in e["tests"]["match"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                assert_eq!(ex.is_match(m), Some(true), "{}: match", ex.id);
            }
            for m in e["tests"]["no_match"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                assert_eq!(ex.is_match(m), Some(false), "{}: no_match", ex.id);
            }
        }
    }
    // The marker itself is a reference exclusion (idempotence, SR-056).
    assert_eq!(cat().reference_excluded("[REDACTED:segredo]"), Some(true));
}

#[test]
fn rules_compile_on_demand_only() {
    // Text without any literal: no rule is compiled by it. A rule compiles only through `Rule::regex`, which the engine
    // and the warm-up call only after `Rule::may_match` passed, so it is enough that no pre-filter passes. (Counting
    // `stats().compiled_rules` around the call raced with the other tests compiling rules in parallel threads.)
    let text = "nada aqui: 12345";
    let lower = text.to_lowercase();
    assert!(cat().rules.iter().all(|r| !r.may_match(text, &lower)), "nenhum pré-filtro passa");
    assert!(crate::warm_up_tasks(cat(), text).is_empty(), "nada a aquecer");
    assert_eq!(crate::redact_text(text, Duration::from_secs(1)).ok().as_deref(), Some(text));
}

// ----------------------------------------------------------------------------------------- views and codecs

#[test]
fn json_unescape_maps_back_exactly() {
    // Escapes built from pieces: `\` + `u00e9`, a surrogate pair, `\\n` (escaped backslash + n) and `\q` (unknown).
    let bs = "\\";
    let src = [
        "{", bs, "\"k", bs, "\":", bs, "\"a", bs, bs, "nb", bs, "u00e9", bs, "ud83d", bs, "ude00z", bs, "\"} ", bs, "q",
    ]
    .concat();
    let (out, map) = views::json_unescape(&src);
    assert_eq!(out, ["{\"k\":\"a", bs, "nb\u{e9}\u{1F600}z\"} ", bs, "q"].concat());
    let z = out.find('z').unwrap_or(0);
    assert_eq!(map.start(z), src.find('z').unwrap_or(0));
    let esc = src.find("u00e9").unwrap_or(1) - 1;
    let e = out.find('\u{e9}').unwrap_or(0);
    assert_eq!((map.start(e), map.end(e + 2)), (esc, esc + 6));
    let smile = out.find('\u{1F600}').unwrap_or(0);
    assert_eq!((map.start(smile), map.end(smile + 4)), (esc + 6, esc + 18));
    // A lone surrogate escape stays literal.
    let lone = ["x", bs, "ud800y"].concat();
    assert_eq!(views::json_unescape(&lone).0, lone);
}

#[test]
fn percent_decode_utf8_and_form() {
    let (out, map) = views::percent_decode("p%40ss%C3%A9%ZZ%FF+x", true);
    assert_eq!(out, "p@ssé%ZZ%FF x");
    let at = out.find('@').unwrap_or(0);
    assert_eq!((map.start(at), map.end(at + 1)), (1, 4));
    assert_eq!(views::percent_decode("a+b", false).0, "a+b");
}

#[test]
fn clean_strips_ansi_invisibles_and_maps_nfkc() {
    let cfg = views::CleanCfg {
        ansi_csi: true,
        ansi_osc: true,
        zero_width: true,
        soft_hyphen: true,
        to_space: &['\u{A0}', '\u{202F}'],
        nfkc: true,
        crlf_to_lf: true,
    };
    let src = "\u{1b}[33mA\u{200b}B\u{ad}C\u{1b}]0;t\u{7}\u{a0}D\r\nＥ\u{FEFF}";
    let (out, chain) = views::clean(src, &cfg);
    assert_eq!(out, "ABC D\nE");
    let e = out.find('E').unwrap_or(0);
    // A span end leaves out the invisible characters deleted right after it (here the trailing BOM).
    assert_eq!(chain.span(e, e + 1), Some((src.find('Ｅ').unwrap_or(0), src.len() - '\u{FEFF}'.len_utf8())));
    let a = out.find('A').unwrap_or(0);
    let c = out.find('C').unwrap_or(0);
    let (s, en) = chain.span(a, c + 1).unwrap_or((0, 0));
    // Inside: the invisibles between A, B and C; the OSC sequence deleted right after C stays out.
    assert_eq!(src.get(s..en), Some("A\u{200b}B\u{ad}C"));
    // Unterminated ANSI is kept.
    assert_eq!(views::clean("\u{1b}[33", &cfg).0, "\u{1b}[33");
    // NFKC probes: Kelvin sign, long s, fullwidth, ligature; composition of a combining mark.
    assert_eq!(views::clean("\u{212A}\u{17F}ＡＢ\u{FB01}e\u{301}", &cfg).0, "KsABfié");
}

fn b64_cfg() -> views::Base64Cfg {
    cat()
        .views
        .iter()
        .find_map(|v| match v {
            crate::rules::View::Base64 { min_length, min_printable_permille, max_sequences, max_decoded_bytes, .. } => {
                Some(views::Base64Cfg {
                    min_length: *min_length,
                    min_printable_permille: *min_printable_permille,
                    max_sequences: *max_sequences,
                    max_decoded_bytes: *max_decoded_bytes,
                })
            }
            _ => None,
        })
        .unwrap_or_else(|| panic!("visão base64 ausente"))
}

#[test]
fn base64_decoder_is_the_ts_port() {
    // `decodeBase64Chars`: both alphabets, no padding, a lone trailing symbol ignored, truncation at max_bytes.
    for (data, url) in [(&b"any carnal pleas"[..], false), (b"any carnal pleasu", true), (b"\xff\xfe\x00", false)] {
        let enc = codec::base64_encode(data, url);
        assert_eq!(views::decode_base64_chars(enc.trim_end_matches('=').as_bytes(), 1024), data);
    }
    let mixed = views::decode_base64_chars(b"YW55+-", 1024);
    assert_eq!((mixed.len(), mixed.get(..3)), (4, Some(&b"any"[..])), "alfabetos misturados decodificam (TS)");
    assert_eq!(views::decode_base64_chars(b"YW5", 1024), b"an");
    assert!(views::decode_base64_chars(b"Y", 1024).is_empty());
    assert_eq!(views::decode_base64_chars(b"YW55IGNhcm5hbA", 3), b"any");
    // `decodeUtf8Lossy`: one U+FFFD per byte that does not start a valid character (overlong, truncated, stray).
    let (text, permille) = views::decode_utf8_lossy(b"a\xff\xc3\xa9\xe0\x80", 0).unwrap_or_default();
    assert_eq!(text, "a\u{FFFD}é\u{FFFD}\u{FFFD}");
    assert_eq!(permille, 400, "U+FFFD não é imprimível");
    assert_eq!(views::decode_utf8_lossy(&[0u8; 100], 900), None, "limiar inalcançável");
    // `findBase64Sequences`: one printable sequence; binary is not returned.
    let seqs = views::find_base64_sequences("x YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo= y", &b64_cfg(), |_, _| false);
    assert_eq!(seqs.len(), 1);
    assert!(seqs.iter().all(|s| s.examined && !s.truncated && s.decoded == "abcdefghijklmnopqrstuvwxyz"));
    assert!(views::find_base64_sequences(&"A".repeat(28), &b64_cfg(), |_, _| false).is_empty(), "binário");
}

#[test]
fn entropy_and_encoders() {
    assert_eq!(codec::shannon_millibits("abcd"), 2000);
    assert_eq!(codec::shannon_millibits("aaaa"), 0);
    assert_eq!(codec::shannon_millibits("aab"), 918);
    assert_eq!(codec::json_escape("a\"b\\c\n\u{1}é"), "a\\\"b\\\\c\\n\\u0001é");
    assert_eq!(codec::percent_encode("a b@é", false), "a%20b%40%C3%A9");
    assert_eq!(codec::percent_encode("a b", true), "a+b");
}

#[test]
fn continuation_line_masks_wrapped_value() {
    // Synthetic: a long key wrapped by Format-List; the second line has no prefix (SR-059 b).
    let first = format!("sk-proj-{}", "EXEMPLOFALSOab12CD34ef56GH78ij90KL12mn34OP56");
    let second = "qr78ST90uv12WX34yz56AB78cd90EF12gh34IJ56kl78MN90op12QR34";
    let text = format!("Name  : OPENAI_API_KEY\nValue : {first}\n        {second}");
    let out = crate::redact_text(&text, Duration::from_secs(5)).unwrap_or_default();
    assert!(!out.contains(&first) && !out.contains(second), "valor partido em duas linhas");
    assert!(out.contains("OPENAI_API_KEY"));
    // A following assignment line is not a continuation.
    let text = format!("TOKEN={first}\nAPP_NAME=escritorio-exemplo-de-teste-123");
    let out = crate::redact_text(&text, Duration::from_secs(5)).unwrap_or_default();
    assert!(out.contains("APP_NAME=escritorio-exemplo-de-teste-123"));
}

#[test]
fn projection_equals_unicode_regex() {
    // Every rule and exclusion: the ASCII projection engine gives exactly the spans of the Unicode `regex` crate (the
    // engine the O0 proof compared with JS) for every capture group, on the vectors and on Unicode probes.
    let probes = [
        "toKen: Xk9Qm2Zr7LpV4tB8nW3sYf6H",
        "ſecret=EXEMPLOFALSO9999 PAſSWORD=EXEMPLOFALSO",
        "AUTHORİZATION: Bearer EXEMPLOFALSO0000",
        "PASSWORD=ＳｅｎｈａEXEMPLO token=😀😀EXEMPLOFALSO😀 senha=ção-EXEMPLO",
        "Authorization: Bearer\u{a0}EXEMPLOFALSO1234 x",
        "\u{feff}api_key: EXEMPLOFALSO-bom\u{2028}fim",
        "url://usuário:sénha-EXEMPLO@host.test/x",
        "ghp_EXEMPLOFALSO000000000000000000000000é ghp_é",
        "$env:ÁPI ${ÿ} <á> %Á%",
    ];
    let f = file();
    let mut checked = 0usize;
    let mut check = |pattern: &str, ci: bool, inputs: &[String]| {
        let uni = regex::RegexBuilder::new(pattern).case_insensitive(ci).size_limit(64 << 20).build();
        let Ok(uni) = uni else { panic!("compila: {pattern}") };
        let m = crate::rules::Matcher::build(pattern, ci).unwrap_or_else(|| panic!("compila: {pattern}"));
        assert!(matches!(m, crate::rules::Matcher::Ascii(_)), "o catálogo inteiro usa a projeção ASCII");
        for input in inputs {
            let proj = crate::rules::Projection::new(input, ci);
            for g in 0..uni.captures_len() {
                let expected: Vec<Option<(usize, usize)>> =
                    uni.captures_iter(input).map(|c| c.get(g).map(|x| (x.start(), x.end()))).collect();
                let mut got = Vec::new();
                let _ = m.for_each::<()>(input, &proj, g, |s| {
                    got.push(s);
                    Ok(())
                });
                assert_eq!(got, expected, "padrão {pattern:?} grupo {g}");
                checked += 1;
            }
        }
    };
    let probe_inputs: Vec<String> = probes.iter().map(|p| (*p).to_owned()).collect();
    for r in f["rules"].as_array().into_iter().flatten() {
        let mut inputs = probe_inputs.clone();
        for v in r["tests"]["positive"].as_array().into_iter().flatten() {
            inputs.push(v["input"].as_str().unwrap_or("").to_owned());
        }
        inputs.extend(r["tests"]["negative"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned));
        check(r["pattern"].as_str().unwrap_or(""), r["case_insensitive"].as_bool().unwrap_or(false), &inputs);
    }
    for k in ["identifier_exclusions", "reference_exclusions"] {
        for e in f[k].as_array().into_iter().flatten() {
            let mut inputs = probe_inputs.clone();
            inputs.extend(e["tests"]["match"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned));
            inputs.extend(e["tests"]["no_match"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned));
            check(e["pattern"].as_str().unwrap_or(""), false, &inputs);
        }
    }
    // A pattern naming a non-ASCII character keeps the Unicode engine.
    assert!(matches!(crate::rules::Matcher::build("(?<s>é{1,3})", false), Some(crate::rules::Matcher::Unicode(_))));
    println!("projeção ASCII × regex Unicode: {checked} comparações iguais");
}

// --------------------------------------------------------------------------------------------- not located

#[test]
fn not_located_when_a_normalized_view_has_no_exact_map() {
    // Fullwidth token: only the NFKC view sees `ghp_…`; with the map it is masked in place…
    let fullwidth: String = "ＥＸＥＭＰＬＯＦＡＬＳＯ０１２３４５６７８９０１２３４５６７８９０１２３".chars().collect();
    let text = format!("cole: ghp_{fullwidth} fim");
    let out = crate::redact_text(&text, Duration::from_secs(5)).unwrap_or_default();
    assert_eq!(out, "cole: [REDACTED:github_pat] fim");
    // …and when the view cannot be mapped back and the value is nowhere in the original, the whole string goes.
    views::FORCE_UNMAPPED_NFKC.with(|f| f.set(true));
    let out = crate::redact_text(&text, Duration::from_secs(5));
    views::FORCE_UNMAPPED_NFKC.with(|f| f.set(false));
    assert_eq!(out.as_deref(), Ok(cat().marker(&cat().not_located_marker_type).as_str()));
    assert_eq!(out.as_deref(), Ok("[REDACTED:nao_localizado]"));
}

// ---------------------------------------------------------------------------------------- adversarial SR-071

/// Runs `f` up to 3 times in optimized builds and keeps the fastest time (filters preemption on a loaded machine;
/// the work is deterministic, so the minimum is the cost of the input). Debug builds run it once.
fn min_of<T>(mut f: impl FnMut() -> T) -> (T, Duration) {
    let runs = if cfg!(debug_assertions) { 1 } else { 3 };
    let t = Instant::now();
    let mut out = f();
    let mut best = t.elapsed();
    for _ in 1..runs {
        let t = Instant::now();
        out = f();
        best = best.min(t.elapsed());
    }
    (out, best)
}

fn repeat_to(unit: &str, bytes: usize) -> String {
    unit.repeat(bytes / unit.len().max(1))
}

fn adversarial_per_rule(assert_time: bool) {
    // SR-071 set (≤ 50 ms per rule and input): prefix repeated, a×N, =×N, %×N, \×N, -----BEGIN ×N, eyJ×N.
    // Extra "match-heavy" set (beyond SR-071): `literal=`×N and `literal: a`×N produce thousands of REAL matches of
    // up to 1 KiB each; their cost is linear (capture extraction) and is held to the 200 ms of SR-062.
    let generic = ["a", "=", "%", "\\", "-----BEGIN ", "eyJ", "-----BEGIN PRIVATE KEY-----"];
    let mut worst = (Duration::ZERO, String::new());
    let mut worst_heavy = (Duration::ZERO, String::new());
    let mut runs = 0;
    for (idx, rule) in cat().rules.iter().enumerate() {
        let mut inputs: Vec<(String, String, bool)> =
            generic.iter().map(|g| (format!("{g:?}×N"), repeat_to(g, MIB), false)).collect();
        for (k, l) in rule.literals.iter().enumerate() {
            inputs.push((format!("literal[{k}]×N"), repeat_to(l, MIB), false));
            inputs.push((format!("literal[{k}]=×N"), repeat_to(&format!("{l}="), MIB), true));
            inputs.push((format!("literal[{k}]: a×N"), repeat_to(&format!("{l}: a"), MIB), true));
        }
        for (name, input, heavy) in &inputs {
            let (r, dt) = min_of(|| engine::apply_single_rule(cat(), idx, input));
            assert!(r.is_ok(), "{}: falhou em {name}", rule.id);
            runs += 1;
            let slot = if *heavy { &mut worst_heavy } else { &mut worst };
            if dt > slot.0 {
                *slot = (dt, format!("{} / {name}", rule.id));
            }
            if assert_time && !cfg!(debug_assertions) {
                let limit = Duration::from_millis(if *heavy { 200 } else { 50 });
                assert!(dt <= limit, "{} levou {dt:?} em {name} (limite {limit:?})", rule.id);
            }
        }
    }
    println!(
        "adversarial por regra: {runs} entradas de 1 MiB · conjunto SR-071 pior caso {:?} ({}) · conjunto com casamentos reais pior caso {:?} ({})",
        worst.0, worst.1, worst_heavy.0, worst_heavy.1
    );
}

fn adversarial_whole_engine(assert_time: bool) {
    // The whole pipeline (all views, all rules) on the same inputs: SR-062 caps the adversarial worst case at 200 ms.
    let mut units: Vec<String> =
        ["a", "=", "%", "\\", "-----BEGIN ", "eyJ", "%41", "\\u0041", "\u{200b}", "\u{1b}[0m", "QUFB"].iter().map(|s| (*s).to_owned()).collect();
    for r in &cat().rules {
        units.extend(r.literals.iter().map(|l| format!("{l}=")));
    }
    let mut worst = (Duration::ZERO, String::new());
    for u in &units {
        let input = repeat_to(u, MIB);
        let (r, dt) = min_of(|| crate::redact_text(&input, Duration::from_secs(30)));
        assert!(r.is_ok(), "falhou em {u:?}×N: {r:?}");
        if dt > worst.0 {
            worst = (dt, format!("{u:?}×N"));
        }
        if assert_time && !cfg!(debug_assertions) {
            assert!(dt <= Duration::from_millis(200), "{u:?}×N levou {dt:?} (limite 200 ms, SR-062)");
        }
    }
    println!("motor completo, {} entradas adversariais de 1 MiB · pior caso {:?} ({})", units.len(), worst.0, worst.1);
}



// Always run: every adversarial input completes without failure (linear engine); times are printed.
#[test]
fn adversarial_one_mib_per_rule() {
    adversarial_per_rule(false);
}

#[test]
fn adversarial_one_mib_whole_engine() {
    adversarial_whole_engine(false);
}

// Time limits (SR-071: 50 ms per rule; SR-062: 200 ms): wall-clock assertions are only meaningful on an idle machine,
// so they run on request — `cargo test --release -p escritorio-redact -- --ignored --test-threads=1`.
#[test]
#[ignore = "limites de tempo: rodar com a máquina ociosa (--ignored --test-threads=1)"]
fn adversarial_one_mib_per_rule_timing() {
    adversarial_per_rule(true);
}

#[test]
#[ignore = "limites de tempo: rodar com a máquina ociosa (--ignored --test-threads=1)"]
fn adversarial_one_mib_whole_engine_timing() {
    adversarial_whole_engine(true);
}

// ------------------------------------------------------------------------- exclusion sets clipped by length bucket

#[test]
fn clip_repetitions_rewrites_only_non_nullable_bounded_repetitions() {
    use crate::rules::clip_repetitions as clip;
    let c = |p: &str, b: usize| clip(p, b).unwrap_or_else(|| format!("<none:{p}>"));
    assert_eq!(c("^a{0,3000}$", 64), "^a{0,64}$");
    assert_eq!(c("^[^\\r\\n]{1,1023}$", 32), "^[^\\r\\n]{1,32}$");
    assert_eq!(c("^a{0,20}$", 64), "^a{0,20}$", "m ≤ B: as written");
    assert_eq!(c("^a{100,3000}$", 64), "^a{100,100}$", "n > B: {{n,n}}, still needs > B code points");
    assert_eq!(c("^a{7}$", 4), "^a{7}$");
    assert_eq!(c("^(?:ab){0,500}$", 32), "^(?:ab){0,32}$");
    assert_eq!(c("^(?<v>x|yz){0,500}$", 32), "^(?<v>x|yz){0,32}$", "every branch consumes");
    assert_eq!(c("^(?:x|){0,500}$", 32), "^(?:x|){0,500}$", "nullable branch: untouched");
    assert_eq!(c("^(?:a?){0,500}$", 32), "^(?:a?){0,500}$", "nullable body: untouched");
    assert_eq!(c("^(?:){0,500}$", 32), "^(?:){0,500}$", "empty group: untouched");
    assert_eq!(c("^(?:^){0,500}$", 32), "^(?:^){0,500}$", "zero-width body: untouched");
    assert_eq!(c("^(?:a{0,9}b){0,500}$", 32), "^(?:a{0,9}b){0,32}$");
    assert_eq!(c("^\\{x{0,99}\\}$", 32), "^\\{x{0,32}\\}$", "escaped braces are literals");
    assert_eq!(c("^[{}]{0,99}$", 32), "^[{}]{0,32}$", "braces inside a class are literals");
    assert_eq!(c("^[\\]{]{0,99}$", 32), "^[\\]{]{0,32}$");
    assert_eq!(c("^\\x41{0,99}$", 32), "^\\x41{0,32}$");
    assert_eq!(c("^a{0,99}?$", 32), "^a{0,32}?$", "lazy suffix kept");
    for unknown in
        ["^\\d{0,99}$", "^\\b{0,99}$", "(?i)a{0,99}", "[[:alpha:]]{0,99}", "[a&&b]{0,99}", "[]a]{0,99}", "a}", "{0,9}", "a{x}", "(a", "a)", "a{0,99"]
    {
        assert_eq!(clip(unknown, 32), None, "{unknown}: not modelled, kept as written");
    }
    // Every exclusion of the catalog is understood by the lexer (otherwise the clip would silently not apply).
    for list in [&cat().identifier_exclusions, &cat().reference_exclusions] {
        for (i, e) in list.items.iter().enumerate() {
            for (b, &limit) in crate::rules::EXCLUSION_BUCKETS.iter().enumerate() {
                let original = &list.bucket_patterns(crate::rules::EXCLUSION_BUCKETS.len())[i];
                assert!(clip(original, limit).is_some(), "{}: padrão não reconhecido pelo recorte", e.id);
                assert_eq!(list.bucket_patterns(b)[i], c(original, limit));
            }
        }
    }
    let small = cat().reference_exclusions.bucket_patterns(1);
    assert!(small.iter().all(|p| !p.contains("1023")), "bucket 64 still has {{0,1023}}");
}

fn corpus_inputs() -> Vec<(String, String)> {
    let root =
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).ancestors().nth(5).map(std::path::PathBuf::from).unwrap_or_default();
    let md = std::fs::read_to_string(root.join("docs/seguranca/corpus-segredos.md")).unwrap_or_else(|e| panic!("corpus: {e}"));
    let mut inside = false;
    let mut out = Vec::new();
    for line in md.lines().map(|l| l.trim_end_matches('\r')) {
        match line {
            "<!-- corpus:begin -->" => inside = true,
            "<!-- corpus:end -->" => inside = false,
            l if inside && l.starts_with('{') => {
                let v: Value = serde_json::from_str(l).unwrap_or_else(|e| panic!("linha do corpus inválida: {e}"));
                out.push((v["id"].as_str().unwrap_or("?").to_owned(), v["entrada"].as_str().unwrap_or("").to_owned()));
            }
            _ => {}
        }
    }
    assert_eq!(out.len(), 135, "o corpus tem 135 casos");
    let dir = root.join("tests/fixtures/spike/payloads/hooks");
    let mut files: Vec<_> = std::fs::read_dir(&dir)
        .map(|rd| rd.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect())
        .unwrap_or_default();
    files.sort();
    assert_eq!(files.len(), 37, "37 payloads reais");
    for f in files {
        let id = f.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        out.push((id, std::fs::read_to_string(&f).unwrap_or_default()));
    }
    out
}

/// Every value the engine checks against an exclusion list while masking the corpus and the 37 real payloads
/// (`redact_text` on the input and, when it is JSON, `redact_event`; each once more on its output).
fn engine_candidates() -> Vec<String> {
    crate::rules::CANDIDATES.with(|c| *c.borrow_mut() = Some(Vec::new()));
    let budget = Duration::from_secs(30);
    for (id, input) in corpus_inputs() {
        let out = crate::redact_text(&input, budget).unwrap_or_else(|f| panic!("{id}: {f:?}"));
        let _ = crate::redact_text(&out, budget);
        if let Ok(v) = serde_json::from_str::<Value>(&input) {
            let ev = crate::redact_event(v, budget).unwrap_or_else(|f| panic!("{id}: {f:?}"));
            let _ = crate::redact_event(ev, budget);
        }
    }
    let mut all = crate::rules::CANDIDATES.with(|c| c.borrow_mut().take()).unwrap_or_default();
    all.sort();
    all.dedup();
    all
}

/// Strings at the bucket edges (lengths B−1, B, B+1 for every B): each exclusion vector (and a few seeds made of the
/// characters of the pattern classes) stretched to the target length by repeating each of its characters in place.
fn edge_inputs() -> Vec<String> {
    let f = file();
    let mut seeds: Vec<String> =
        ["/", "-", "A", "a", "0", "=", "a=b", "/home/a", "~/a", "C:\\a", "$a", "${a}", "${{a}}", "%a%", "<a>", "a.b", "a b=c", "x/y"]
            .iter()
            .map(|s| (*s).to_owned())
            .collect();
    for key in ["identifier_exclusions", "reference_exclusions"] {
        for e in f[key].as_array().into_iter().flatten() {
            for t in ["match", "no_match"] {
                seeds.extend(e["tests"][t].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned));
            }
        }
    }
    let mut out = Vec::new();
    for seed in &seeds {
        let chars: Vec<char> = seed.chars().collect();
        for b in crate::rules::EXCLUSION_BUCKETS {
            for target in [b - 1, b, b + 1] {
                if chars.len() > target {
                    continue;
                }
                for k in 0..chars.len() {
                    let mut s: String = chars[..k].iter().collect();
                    s.extend(std::iter::repeat_n(chars[k], target - chars.len() + 1));
                    s.extend(&chars[k + 1..]);
                    out.push(s);
                }
            }
        }
    }
    out.sort();
    out.dedup();
    out
}

#[test]
fn clipped_exclusions_equal_original() {
    use crate::rules::{EXCLUSION_BUCKETS, ExclusionList, Projection, exclusion_bucket};
    let f = file();
    let mut vectors = Vec::new();
    for key in ["identifier_exclusions", "reference_exclusions"] {
        for e in f[key].as_array().into_iter().flatten() {
            for t in ["match", "no_match"] {
                vectors.extend(e["tests"][t].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned));
            }
        }
    }
    let candidates = engine_candidates();
    let edges = edge_inputs();
    let unbounded = EXCLUSION_BUCKETS.len();
    let lists: [(&str, &ExclusionList); 2] =
        [("identifier_exclusions", &cat().identifier_exclusions), ("reference_exclusions", &cat().reference_exclusions)];
    let mut checks = 0usize;
    for (name, list) in lists {
        let original = list.set(unbounded).unwrap_or_else(|| panic!("{name}: conjunto original não compila"));
        for (b, limit) in EXCLUSION_BUCKETS.iter().enumerate() {
            assert!(list.set(b).is_some(), "{name}: conjunto do balde {limit} não compila");
        }
        // The original set = the patterns one by one (the loop of the contract), on the vectors and the candidates.
        for text in vectors.iter().chain(&candidates) {
            let proj = Projection::new(text, false);
            let by_set: Vec<usize> = original.matches(proj.as_bytes()).into_iter().collect();
            let by_one: Vec<usize> = (0..list.items.len()).filter(|&i| list.items[i].is_match(text) == Some(true)).collect();
            assert_eq!(by_set, by_one, "{name}: conjunto ≠ padrões um a um (comprimento {})", text.chars().count());
        }
        // Clipped = original, per pattern, in the candidate's bucket and in every larger one.
        let mut fails: Vec<String> = Vec::new();
        for (kind, set) in [("vetor", &vectors), ("candidato do motor", &candidates), ("borda", &edges)] {
            for text in set.iter() {
                let proj = Projection::new(text, false);
                let want: Vec<usize> = original.matches(proj.as_bytes()).into_iter().collect();
                let first = exclusion_bucket(proj.as_bytes().len());
                for (b, limit) in EXCLUSION_BUCKETS.iter().enumerate().skip(first) {
                    let got: Vec<usize> =
                        list.set(b).map(|s| s.matches(proj.as_bytes()).into_iter().collect()).unwrap_or_default();
                    checks += 1;
                    if got != want {
                        // Ids and lengths only, never the value (it may come from the corpus).
                        let ids = |v: &[usize]| v.iter().map(|&i| list.items[i].id.clone()).collect::<Vec<_>>();
                        fails.push(format!(
                            "{name} {kind} comprimento {} balde {}: original {:?} recortado {:?}",
                            proj.as_bytes().len(),
                            limit,
                            ids(&want),
                            ids(&got)
                        ));
                    }
                }
            }
        }
        assert!(fails.is_empty(), "recorte divergiu:\n{}", fails.join("\n"));
    }
    let mut per_bucket = vec![0usize; unbounded + 1];
    for c in &candidates {
        if let Some(n) = per_bucket.get_mut(exclusion_bucket(c.chars().count())) {
            *n += 1;
        }
    }
    println!(
        "recorte das exclusões: {} vetores, {} candidatos do motor (corpus + 37 payloads), {} entradas de borda; \
         {checks} comparações por balde, 0 divergências; candidatos por balde {:?} = {per_bucket:?}",
        vectors.len(),
        candidates.len(),
        edges.len(),
        EXCLUSION_BUCKETS.iter().map(ToString::to_string).chain(["∞".to_owned()]).collect::<Vec<_>>()
    );
    // Sanity floor (49 distinct with catalog 1.0.3): the recorder must have seen the engine's candidates.
    assert!(candidates.len() >= 40, "poucos candidatos coletados: {}", candidates.len());
}

// ------------------------------------------------------------- 1.1.x semantics (SEC-005, SEC-018, SEC-004b)

fn masked(text: &str) -> String {
    crate::redact_text(text, Duration::from_secs(10)).unwrap_or_else(|e| panic!("falha fechada {e:?}"))
}

/// Printable, secret-free base64 blob `i` (36 symbols, no padding).
fn blob(i: usize) -> String {
    codec::base64_encode(format!("inocuo-blob-{i:03}-texto-comum").as_bytes(), false)
}

fn blobs(n: usize) -> Vec<String> {
    (0..n).map(blob).collect()
}

#[test]
fn sec005_sequences_beyond_the_limit_are_masked_whole() {
    let max = b64_cfg().max_sequences;
    assert_eq!(max, 64, "o teste supõe max_sequences = 64");
    // 64 printable sequences: all rescanned, none has a secret → untouched.
    let up_to = blobs(max).join(" ");
    assert_eq!(masked(&up_to), up_to);
    // The 65th and 66th printable ones are not rescanned → masked whole.
    let text = blobs(max + 2).join(" ");
    let unexamined = cat().marker(engine::BASE64_UNEXAMINED_TYPE);
    assert_eq!(masked(&text), format!("{up_to} {unexamined} {unexamined}"));
    // A sequence already covered by a mask (here a rule) is neither decoded nor counted.
    let token = format!("ghp_EXEMPLOFALSO{}", "0".repeat(24));
    assert_eq!(masked(&format!("{token} {up_to}")), format!("[REDACTED:github_pat] {up_to}"));
    // Binary base64 after the limit is not text: it stays.
    let text = format!("{up_to} {}", "A".repeat(32));
    assert_eq!(masked(&text), text);
}

#[test]
fn sec005_blob_longer_than_the_window_is_masked_whole() {
    let max = b64_cfg().max_decoded_bytes;
    let plain = |n: usize| "linha comum ".repeat(n / 12 + 1).get(..n).unwrap_or("").to_owned();
    // Exactly max_decoded_bytes decoded: rescanned whole, no secret → untouched.
    let fits = format!("echo {}", codec::base64_encode(plain(max).as_bytes(), false));
    assert_eq!(masked(&fits), fits);
    // One byte more: only the first window was rescanned → masked whole.
    let over = format!("echo {}", codec::base64_encode(plain(max + 1).as_bytes(), false));
    assert_eq!(masked(&over), format!("echo {}", cat().marker(engine::BASE64_UNEXAMINED_TYPE)));
}

/// 1 030 characters: longer than the `{8,1024}` of the `header` rules.
fn long_bearer() -> String {
    "A1b2C3d4E5".repeat(103)
}

const SMALL_JWT: &str = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJFWEVNUExPIn0.c2lnbmF0dXJhLWZhbHNh";

#[test]
fn sec018_token_tail_and_where_it_stops() {
    let x = long_bearer();
    // The mask goes past the rule's upper bound to the end of the token.
    assert_eq!(masked(&format!("Authorization: Bearer {x}")), "Authorization: Bearer [REDACTED:bearer]");
    // It stops at a marker…
    assert_eq!(
        masked(&format!("Authorization: Bearer {x}[REDACTED:segredo]")),
        "Authorization: Bearer [REDACTED:bearer][REDACTED:segredo]"
    );
    // …and at a span of a higher-priority rule (the JWT, accepted first), even through tail characters (`.`).
    assert_eq!(
        masked(&format!("Authorization: Bearer {x}.{SMALL_JWT}")),
        "Authorization: Bearer [REDACTED:bearer][REDACTED:jwt]"
    );
    // jwt_long_payload + tail: a payload above the 8 192 of the `jwt` rule is still masked whole.
    let big = format!("eyJhbGciOiJIUzI1NiJ9.eyJ{}.c2lnbmF0dXJhLWZhbHNh", "a".repeat(9000));
    assert_eq!(masked(&format!("cookie_value {big} fim")), "cookie_value [REDACTED:jwt] fim");
}

/// 1.1.4 (CORR-04 item 3): the final JSON pass used to switch the tail off, which left the end of a long token in
/// clear; it now takes the tail inside the string literal of the span.
#[test]
fn sec018_tail_in_the_final_json_pass_stays_in_its_literal() {
    let x = long_bearer();
    let json = format!("{{\"h\":\"Authorization: Bearer {x}\"}}");
    let ctx = |raw_only| engine::Ctx { cat: cat(), known: &[], deadline: None, raw_only, collect: None };
    let full = engine::redact(&ctx(false), &json).unwrap_or_default();
    assert_eq!(full, "{\"h\":\"Authorization: Bearer [REDACTED:bearer]\"}");
    let fin = engine::redact(&ctx(true), &json).unwrap_or_default();
    assert_eq!(fin, "{\"h\":\"Authorization: Bearer [REDACTED:bearer]\"}", "passada final com cauda");
    assert!(serde_json::from_str::<Value>(&fin).is_ok());
    let two = engine::redact(&ctx(true), &format!("{{\"h\":\"Authorization: Bearer {x}\",\"k\":\"abc\"}}"))
        .unwrap_or_default();
    assert_eq!(two, "{\"h\":\"Authorization: Bearer [REDACTED:bearer]\",\"k\":\"abc\"}", "a cauda não sai do literal");
    assert!(serde_json::from_str::<Value>(&two).is_ok());
}

#[test]
fn propagation_limit_is_4096_utf16_units() {
    // Units, not bytes nor code points.
    assert!(engine::propagatable(&"a".repeat(4096)));
    assert!(!engine::propagatable(&"a".repeat(4097)));
    assert!(engine::propagatable(&"é".repeat(4096)), "4 096 unidades, 8 192 bytes");
    assert!(!engine::propagatable(&"é".repeat(4097)));
    assert!(engine::propagatable(&"😀".repeat(2048)), "2 048 code points, 4 096 unidades");
    assert!(!engine::propagatable(&format!("{}a", "😀".repeat(2048))));
    assert!(!engine::propagatable(&format!("{}😀", "a".repeat(4095))), "4 097 unidades");
    // Through the engine: a JWT of 4 096 characters is propagated (the glued copy, that the rule cannot see, goes)
    // and collected; one of 4 097 is neither.
    for (n, propagated) in [(4051usize, true), (4052, false)] {
        let jwt = format!("eyJhbGciOiJIUzI1NiJ9.eyJ{}.c2lnbmF0dXJhLWZhbHNh", "a".repeat(n));
        let collect = std::cell::RefCell::new(Vec::new());
        let ctx = engine::Ctx { cat: cat(), known: &[], deadline: None, raw_only: false, collect: Some(&collect) };
        let out = engine::redact(&ctx, &format!("token {jwt} e x{jwt}")).unwrap_or_default();
        let collected = collect.into_inner();
        if propagated {
            assert_eq!(out, "token [REDACTED:jwt] e x[REDACTED:jwt]", "{} caracteres", jwt.len());
            assert!(collected.contains(&jwt));
        } else {
            assert_eq!(out, format!("token [REDACTED:jwt] e x{jwt}"), "{} caracteres", jwt.len());
            assert!(collected.is_empty());
        }
    }
}

#[test]
fn sec004b_clip_marker_only_value_tail_and_continuation() {
    // Clip without the old exemption: every free piece is masked, the forged marker stays.
    assert_eq!(masked("password=A[REDACTED:x]!B"), "password=[REDACTED:segredo][REDACTED:x][REDACTED:segredo]");
    // The tail crosses free markers.
    assert_eq!(
        masked("Authorization: Bearer EXEMPLOFALSO1[REDACTED:x].[REDACTED:y]B next"),
        "Authorization: Bearer [REDACTED:bearer][REDACTED:x].[REDACTED:y][REDACTED:bearer] next"
    );
    // A value made only of markers (plus kept characters) masks nothing: with no wider rule over it, the context
    // after it stays…
    let only_markers = "curl -u admin:[REDACTED:x]@host.example.test";
    assert_eq!(masked(only_markers), only_markers);
    let lone_at = "password=[REDACTED:x]@[REDACTED:y]";
    assert_eq!(masked(lone_at), lone_at, "o `@` sozinho fica (KEPT)");
    // …but it never shields anything (1.1.3): a wider value is clipped around the marker, with no kept context.
    assert_eq!(
        masked("git clone https://x-access-token:[REDACTED:senha]@github.example.test/o/r.git"),
        "git clone https://x-access-token:[REDACTED:senha][REDACTED:segredo]"
    );
    assert_eq!(masked("password=https://u:[REDACTED:x]@S"), "password=[REDACTED:segredo][REDACTED:x][REDACTED:segredo]");
    assert_eq!(
        masked("{\"secret\":\"postgres://u:[REDACTED:x]%40S\"}"),
        "{\"secret\":\"[REDACTED:segredo][REDACTED:x][REDACTED:segredo]\"}"
    );
    // …and the end of such a match anchors a continuation line.
    assert_eq!(
        masked("password=[REDACTED:x]\n    Zq8RkT4mWx2NpL7vJ3sYc9HdF6gB1nQe"),
        "password=[REDACTED:x]\n    [REDACTED:segredo]"
    );
    // A pure function of the text: masking the output again changes nothing.
    let url = format!("https://x-access-token:ghs_EXEMPLOFALSO{}@github.example.test/o/r.git", "0".repeat(24));
    for t in ["password=A[REDACTED:x]!B", url.as_str()] {
        let once = masked(t);
        assert_eq!(masked(&once), once);
    }
}

/// The `keep` bypass of 1.1.2 (CORR-03 of the TS, review of 443923f): a context character kept around a forged
/// marker was mapped back from views that strip or fold characters (percent `%40`, NFKC `＠`, zero width), so the
/// encoded `@` and everything glued to it could stay in clear. 1.1.3 has no `keep`: every free piece that is not
/// made only of KEPT characters is masked, whatever view found the match.
#[test]
fn sec004b_keep_bypass_through_stripping_views_is_closed() {
    let cases = [
        // percent_decode view: `%40` decodes to `@`.
        ("{\"secret\":\"postgres://u:[REDACTED:x]%40EXEMPLOFALSOkp1\"}", "EXEMPLOFALSOkp1", "%40"),
        // clean view, NFKC: U+FF20 folds to `@`.
        ("{\"secret\":\"postgres://u:[REDACTED:x]\u{FF20}EXEMPLOFALSOkp2\"}", "EXEMPLOFALSOkp2", "\u{FF20}"),
        // clean view, zero width: U+200B before `@` is stripped.
        ("api_key: \"https://u:[REDACTED:x]\u{200B}@EXEMPLOFALSOkp3\"", "EXEMPLOFALSOkp3", "\u{200B}@"),
    ];
    for (input, secret, glue) in cases {
        let out = masked(input);
        assert!(!out.contains(secret), "segredo em claro depois do marcador forjado ({glue:?})");
        assert!(!out.contains(glue), "contexto codificado mantido em volta do marcador ({glue:?})");
        assert!(out.contains("[REDACTED:x]"), "o marcador forjado continua protegido");
        assert_eq!(masked(&out), out, "idempotente");
    }
    // Only a lone KEPT character stays between markers.
    assert_eq!(masked("password=[REDACTED:x]@[REDACTED:y]"), "password=[REDACTED:x]@[REDACTED:y]");
}

#[test]
fn min_match_len_is_a_lower_bound() {
    use crate::rules::min_match_len;
    // Hand cases: alternation (minimum), optional group, anchors, classes, escapes, bounded repetitions.
    assert_eq!(min_match_len("(?<a>^|[^a-z])(?<s>ab{2,5}c)"), 4);
    assert_eq!(min_match_len("(?:x|yyy)?z\\.\\d{3}"), 5);
    assert_eq!(min_match_len("a(?i)b"), 0, "flag inline: desiste (0)");
    assert_eq!(min_match_len("a{2"), 0, "mal formado: 0");
    let jwt_long = cat().rules.iter().find(|r| r.id == "jwt_long_payload").map_or(0, |r| r.min_len);
    assert!(jwt_long >= 8115, "jwt_long_payload: limite {jwt_long}");
    // Every match of every positive vector of the catalog is at least that long (code points), and no positive
    // vector is shorter than the bound (it would be skipped).
    let f = file();
    let mut checked = 0;
    for (idx, r) in f["rules"].as_array().into_iter().flatten().enumerate() {
        let rule = &cat().rules[idx];
        let re = regex::RegexBuilder::new(&rule.pattern)
            .case_insensitive(rule.case_insensitive)
            .size_limit(64 << 20)
            .build()
            .unwrap_or_else(|e| panic!("{}: {e}", rule.id));
        for v in r["tests"]["positive"].as_array().into_iter().flatten() {
            let input = v["input"].as_str().unwrap_or("");
            assert!(input.len() >= rule.min_len, "{}: o vetor positivo seria pulado", rule.id);
            for m in re.find_iter(input) {
                assert!(m.as_str().chars().count() >= rule.min_len, "{}: casamento menor que o limite", rule.id);
                checked += 1;
            }
        }
    }
    assert!(checked > 0);
    println!("limite de comprimento: {checked} casamentos dos vetores ≥ min_len; jwt_long_payload = {jwt_long}");
}

// ------------------------------------------------------------------- 1.1.4 (CORR-04, review of f94f955)
// Twins of packages/core/src/redact/corr04.test.ts: each case leaked (or dropped a span in silence) with 1.1.3.

fn known(list: &[(&str, &str)]) -> Vec<engine::Known> {
    list.iter().map(|(v, k)| engine::Known { value: (*v).to_owned(), kind: (*k).to_owned(), extra: false }).collect()
}

fn with_known(known: &[engine::Known], text: &str) -> String {
    let ctx = engine::Ctx { cat: cat(), known, deadline: None, raw_only: false, collect: None };
    engine::redact(&ctx, text).unwrap_or_else(|e| panic!("falha fechada {e:?}"))
}

/// The final verification pass of `redact_event` (`raw_only`) over a serialized JSON text.
fn final_pass(known: &[engine::Known], text: &str) -> Result<String, engine::Fail> {
    let ctx = engine::Ctx { cat: cat(), known, deadline: None, raw_only: true, collect: None };
    engine::redact(&ctx, text)
}

fn event(v: Value) -> Value {
    crate::redact_event(v, Duration::from_secs(10)).unwrap_or_else(|e| panic!("falha fechada {e:?}"))
}

#[test]
fn corr04_item1_a_short_value_never_stops_a_longer_one() {
    // Propagation: the longer value that contains the shorter one, and two values that overlap in part.
    assert_eq!(
        masked("password=EXEMPLOFALSO-s1 token=EXEMPLOFALSO-s1-longo-XYZ e EXEMPLOFALSO-s1-longo-XYZ"),
        "password=[REDACTED:segredo] token=[REDACTED:segredo] e [REDACTED:segredo]"
    );
    assert_eq!(
        masked("password=EXEMPLOFALSO-ab-12345 token=12345-cd-EXEMPLOFALSO echo EXEMPLOFALSO-ab-12345-cd-EXEMPLOFALSO"),
        "password=[REDACTED:segredo] token=[REDACTED:segredo] echo [REDACTED:segredo]"
    );
    // Known secrets: the masked positions do not depend on the search order.
    let (short, long) = ("EXEMPLOFALSO-k1", "EXEMPLOFALSO-k1-mais-longo");
    let text = format!("a {long} b {short} c");
    for order in [[short, long], [long, short]] {
        let k = known(&[(order[0], "conhecido"), (order[1], "conhecido")]);
        assert_eq!(with_known(&k, &text), "a [REDACTED:conhecido] b [REDACTED:conhecido] c");
    }
    let k = known(&[("EXEMPLOFALSO-left-1234", "conhecido"), ("1234-right-EXEMPLOFALSO", "conhecido")]);
    assert_eq!(with_known(&k, "x EXEMPLOFALSO-left-1234-right-EXEMPLOFALSO y"), "x [REDACTED:conhecido] y");
    // A rule match absorbs a known secret inside the token.
    let k = known(&[("EXEMPLOFALSO0000", "conhecido")]);
    assert_eq!(with_known(&k, "t ghp_EXEMPLOFALSO000000000000000000000000 fim"), "t [REDACTED:github_pat] fim");
    // Event: the walker values, in collection order, in the final pass.
    let out = event(serde_json::json!({
        "x": "password=EXEMPLOFALSO-r35",
        "y": "token=EXEMPLOFALSO-r35-longo-XYZ",
        "z": "EXEMPLOFALSO-r35-longo-XYZ"
    }));
    assert_eq!(
        out,
        serde_json::json!({
            "x": "password=[REDACTED:segredo]",
            "y": "token=[REDACTED:segredo]",
            "z": "[REDACTED:conhecido]"
        })
    );
}

#[test]
fn corr04_item2_a_partly_covered_base64_sequence_is_rescanned() {
    let plain = codec::base64_encode("linha comum ".repeat(20).as_bytes(), false);
    let secret = codec::base64_encode(b"password=EXEMPLOFALSO-b64-parcial\nfim de arquivo comum\n", false);
    // aws_access_key_id matches in the middle of the sequence and shifts what follows out of base64 alignment.
    let seq = format!("{plain}AA/AKIAEXEMPLOFALSO2345A{secret}");
    assert_eq!(masked(&format!("echo {seq} | base64 -d")), "echo [REDACTED:segredo] | base64 -d");
    let out = event(serde_json::json!({ "cmd": format!("echo {seq} | base64 -d") }));
    assert_eq!(out, serde_json::json!({ "cmd": "echo [REDACTED:segredo] | base64 -d" }));
    // A sequence covered whole is still neither decoded nor counted.
    let token = format!("ghp_EXEMPLOFALSO{}", "0".repeat(24));
    assert_eq!(masked(&format!("{token} {plain}")), format!("[REDACTED:github_pat] {plain}"));
}

#[test]
fn corr04_item3_the_final_json_pass_never_drops_a_span_in_silence() {
    // A span that ends inside an escape sequence (`\"`) is widened to it.
    let out = final_pass(&[], r#"{"a":"Cookie: sid=EXEMPLOFALSOck01Zq7\"x"}"#).unwrap_or_else(|e| panic!("{e:?}"));
    assert_eq!(out, r#"{"a":"Cookie: sid=[REDACTED:cookie]"}"#);
    assert!(serde_json::from_str::<Value>(&out).is_ok());
    // A span that starts on JSON punctuation is moved into the literal it reaches.
    let k = known(&[("\":\"EXEMPLOFALSOpunct1", "conhecido")]);
    assert_eq!(final_pass(&k, r#"{"k":"EXEMPLOFALSOpunct1"}"#), Ok(r#"{"k":"[REDACTED:conhecido]"}"#.to_owned()));
    // A value outside any literal (a JSON number) fails closed.
    let k = known(&[("123456789012", "conhecido")]);
    assert_eq!(final_pass(&k, r#"{"n":123456789012,"s":"ok"}"#), Err(engine::Fail::Exception));
    let ctx = engine::Ctx { cat: cat(), known: &k, deadline: None, raw_only: false, collect: None };
    let ev = serde_json::json!({ "n": 123_456_789_012u64, "s": "ok" });
    assert_eq!(crate::walker::redact_event(&ctx, ev), Err(engine::Fail::Exception));
    // A rule match that runs across the serialization into a number is an artifact: dropped, no fail closed.
    let ev = serde_json::json!({ "tool_input": { "command": "$senha =" }, "arr": ["$senha =", 1, null] });
    assert_eq!(event(ev.clone()), ev);
    let text = r#"{"tool_input":{"command":"$senha ="},"arr":["$senha =",1,null]}"#;
    assert_eq!(final_pass(&[], text), Ok(text.to_owned()));
    // Event: a masked value that comes back as a number.
    let ev: Value = serde_json::from_str(r#"{"a":"password=123456789012345","n":123456789012345}"#)
        .unwrap_or_else(|e| panic!("{e}"));
    let err = crate::redact_event(ev, Duration::from_secs(10)).err();
    assert_eq!(err.map(|e| (e.reason, e.bytes)), Some((crate::FailReason::Exception, 52)));
}

// ------------------------------------------------------------------------- O3-CORR ciclo 1 (catalog 1.1.5)
// Twin of packages/core/src/redact/o3-corr1.test.ts: each case leaked with the 1.1.4 catalog/walker.

const O3_V: &str = "Kq8Zr2Vx7Lm4";

#[test]
fn o3corr1_sec035_the_seven_password_forms_are_masked() {
    let v = O3_V;
    for (input, kept) in [
        (format!("<password type=\"plain\">{v}</password>"), "<password type=\"plain\">"),
        (format!("<entry key=\"db.password\">{v}</entry>"), "<entry key=\"db.password\">"),
        (format!("password: &pw {v}"), "password: &pw "),
        (format!("net use \\\\srv\\share {v} /user:app"), "net use \\\\srv\\share "),
        (format!("net use \\srvshare {v} /user:app"), " /user:app"),
        (format!("redis-cli -h db -a {v} ping"), "redis-cli -h db -a "),
        (format!("sshpass -p {v} ssh app@h"), "sshpass -p "),
        (format!("db.local:5432:app:appuser:{v}"), "db.local:5432:app:appuser:"),
    ] {
        let out = masked(&input);
        assert!(!out.contains(v), "vazou: {out}");
        assert!(out.contains(kept) && out.contains("[REDACTED:"), "{out}");
    }
    for s in [
        // SEC-052 (1.1.6, techlead): with the sshpass fallback a later `ssh -p 2222` is masked too, see below.
        "sshpass -f ~/.senha ssh deploy@h.example.test",
        "net use Z: /delete",
        "net use \\\\srv\\share * /user:app",
        "redis-cli -h db ping",
        "<secret name=\"x\"/>texto comum</p>",
        "12:30:45 build ok",
    ] {
        assert_eq!(masked(s), s);
    }
}

/// SEC-052 (O3-CORR ciclo 2, catalog 1.1.6): the common variants of the SEC-035 forms, same cases as the TS
/// `o3-corr1.test.ts` and the regression file (parity checked by `redact-compare.mjs`).
#[test]
fn o3corr2_sec052_variants_and_sshpass_fallback_are_masked() {
    let v = "EXEMPLOFALSOsec052rs";
    for input in [
        format!("<password><![CDATA[{v}]]></password>"),
        format!("<entry key=\"db.password\"><![CDATA[{v}]]></entry>"),
        format!("<password>\n  {v}\n</password>"),
        format!("<password value=\"{v}\"/>"),
        format!("password: &pw !!str {v}"),
        format!("password: !!str &pw {v}"),
        format!("password: &pw |\n  {v}\n"),
        format!("net use \\\\srv\\share /u:app {v}"),
        format!("net use Z: \"\\\\srv\\share\" \"{v}\" /user:app"),
        format!("net user app {v} /add"),
        format!("sshpass -v -v -v -v -p {v} ssh h"),
        format!("sshpass -P Password: -o x -d 3 -v -p {v} ssh h"),
        format!("SSHPASS={v} sshpass -e ssh h"),
        format!("export SSHPASS='{v}'"),
        format!("h:5432:my\\:db:u:{v}"),
        format!("\\:\\:1:5432:db:u:abc {v}"),
    ] {
        let out = masked(&input);
        assert!(!out.contains(v), "vazou: {out}");
    }
    assert_eq!(
        masked("sshpass -f ~/.senha ssh -p 2222 deploy@h"),
        "sshpass -f ~/.senha ssh -p [REDACTED:senha] deploy@h"
    );
}

/// SEC-061 (O3-CORR ciclo 3, catalog 1.1.7): the common forms of COD-R2-01 that leaked in 1.1.6, same cases as the
/// TS `o3-corr3.test.ts` and the regression file (P-R068..P-R092; parity checked by `redact-compare.mjs`).
#[test]
fn o3corr3_sec061_common_forms_are_masked() {
    let v = "EXEMPLOFALSOsec061rs";
    for input in [
        format!("echo \"db:5432:app:app:{v}\" > ~/.pgpass"),
        format!("echo 'db:5432:app:app:{v}' >> ~/.pgpass"),
        format!("echo db:5432:app:app:{v} > ~/.pgpass"),
        format!("RUN echo \"db:5432:*:app:{v}\" > /root/.pgpass && chmod 600 /root/.pgpass"),
        format!("printf '%s\\n' \"db:5432:app:app:{v}\" > ~/.pgpass"),
        format!("Set-Content $env:APPDATA\\postgresql\\pgpass.conf \"db:5432:app:app:{v}\""),
        format!("    db:5432:app:app:{v}"),
        format!("pgpass: |\n  db:5432:app:app:{v}"),
        format!("DBPASS={v}"),
        format!("export DBPASS=\"{v}\""),
        format!("SMTPPASS={v}"),
        format!("DBPWD={v}"),
        format!("dbpass: {v}"),
        format!("environment:\n  SSHPASS: {v}"),
        format!("  SSHPASS: \"{v}\""),
        format!("{{\"SSHPASS\":\"{v}\"}}"),
        format!("- name: SSHPASS\n  value: {v}"),
        format!("env:\n  - name: DB_PASSWORD\n    value: \"{v}\""),
        format!("net user \"svc app\" {v} /add"),
        format!("net user /add app {v}"),
        format!("net user /domain app {v}"),
        format!("net  use \\\\srv\\share {v}"),
    ] {
        let out = masked(&input);
        assert!(!out.contains(v), "vazou: {out}");
    }
    assert_eq!(
        masked(&format!("echo \"db:5432:app:app:{v}\" > ~/.pgpass")),
        "echo \"db:5432:app:app:[REDACTED:senha]\" > ~/.pgpass"
    );
    for s in [
        "chmod 600 ~/.pgpass && ls -la ~/.pgpass 12:30:45",
        "CACHE_BYPASS_DIR=/tmp/x",
        "DBPASS=$DB_SENHA ./migrate",
        "bypass: true",
        "Use SSHPASS: defina a variável antes do sshpass -e",
        "- name: SSHPASS\n  valueFrom:\n    secretKeyRef: {name: s, key: k}",
        "net user /domain app",
    ] {
        assert_eq!(masked(s), s);
    }
}

#[test]
fn o3corr1_sec049_a_number_under_a_sensitive_key_is_masked_like_a_string() {
    assert_eq!(
        event(serde_json::json!({ "password": 12_345_678_901_234u64 })),
        serde_json::json!({ "password": "[REDACTED:segredo]" })
    );
    assert_eq!(
        event(serde_json::json!({ "tool_input": { "db_password": 48_213_377 } })),
        serde_json::json!({ "tool_input": { "db_password": "[REDACTED:segredo]" } })
    );
    // Beyond 2^53 and as a float: same decision as the TS (which reads the number as an f64).
    assert_eq!(
        event(serde_json::from_str(r#"{"secret":12345678901234567890,"token":1e21}"#).unwrap_or_else(|e| panic!("{e}"))),
        serde_json::json!({ "secret": "[REDACTED:segredo]", "token": "[REDACTED:segredo]" })
    );
    // Counters, small values, keys without context and array elements stay numbers.
    let ev = serde_json::json!({
        "usage": { "input_tokens": 12345, "output_tokens": 678, "cache_read_input_tokens": 99999 },
        "max_tokens": 4096, "pin": 4821, "password_min_length": 12000, "password": 7, "pid": 31337,
        "arr": [12_345_678_901_234u64]
    });
    assert_eq!(event(ev.clone()), ev);
    // A masked number that comes back elsewhere as a number fails closed (CORR-04 item 3).
    let ev: Value = serde_json::from_str(r#"{"password":123456789012345,"n":123456789012345}"#)
        .unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(crate::redact_event(ev, Duration::from_secs(10)).err().map(|e| e.reason), Some(crate::FailReason::Exception));
    // Idempotent.
    let once = event(serde_json::json!({ "secret": 987_654_321, "ok": 1 }));
    assert_eq!(once, serde_json::json!({ "secret": "[REDACTED:segredo]", "ok": 1 }));
    assert_eq!(event(once.clone()), once);
}
