//! Strict parse of the redact rules file — the Rust twin of `RedactRulesFileSchema` (zod) and of
//! `findRegexSubsetViolations` in `packages/contracts/src/redact-rules.ts` (docs/contratos/redact-regras.md §3–§5, §9).
//!
//! Shared by `build.rs` (`#[path = "src/schema.rs"]`, the build fails on any issue) and by the unit tests. It accepts
//! exactly what the zod schema accepts, with one deliberate difference: numbers must be JSON integers (`4.0` or `1e3`
//! are rejected; zod would accept them, but they would make the canonical form differ between `serde_json` and
//! `JSON.stringify`). Lengths are counted in UTF-16 code units, like zod. On top of the schema, [`compile_issues`]
//! proves that every pattern compiles in the `regex` crate and does not match the empty string.

use serde_json::{Map, Value};
use std::collections::HashSet;

/// Max length of a pattern (UTF-16 units), as `MAX_PATTERN_LENGTH`.
pub const MAX_PATTERN_LENGTH: usize = 2000;
/// Upper bound of any `{n,m}`, as `MAX_REPETITION`.
pub const MAX_REPETITION: u64 = 16384;
/// NFA size limit used to compile rules (build check and runtime): the PEM (16 384) and JWT (8 192) rules need more
/// than the crate default of 10 MiB in some catalogs.
pub const REGEX_SIZE_LIMIT: usize = 64 * 1024 * 1024;

const RULE_KINDS: [&str; 8] = ["prefix", "format", "assignment", "pem_block", "jwt", "url_userinfo", "header", "entropy"];
const FAIL_REASONS: [&str; 4] = ["exception", "budget_exceeded", "too_large", "invalid_spool_line"];
const CLEAN_STRIP: [&str; 4] = ["ansi_csi", "ansi_osc", "zero_width", "soft_hyphen"];
const PERCENT_CONTEXTS: [&str; 3] = ["url", "userinfo", "form"];

// ----------------------------------------------------------------------------------------------- small predicates

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

fn all_in(s: &str, ok: impl Fn(char) -> bool) -> bool {
    s.chars().all(ok)
}

/// `^[a-z0-9_]{1,40}$`
pub fn is_marker_type(s: &str) -> bool {
    (1..=40).contains(&s.len()) && all_in(s, |c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// `^[a-z][a-z0-9_]{1,63}$`
fn is_rule_id(s: &str) -> bool {
    let mut it = s.chars();
    matches!(it.next(), Some(c) if c.is_ascii_lowercase())
        && (2..=64).contains(&s.len())
        && it.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// `^[A-Za-z_][A-Za-z0-9_]{0,31}$`
fn is_group_name(s: &str) -> bool {
    let mut it = s.chars();
    matches!(it.next(), Some(c) if c.is_ascii_alphabetic() || c == '_')
        && (1..=32).contains(&s.len())
        && it.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// `^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$`
fn is_semver(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 3
        && parts.iter().all(|p| {
            !p.is_empty() && all_in(p, |c| c.is_ascii_digit()) && (*p == "0" || !p.starts_with('0'))
        })
}

/// `^[PN]-\d{3}$`
fn is_corpus_ref(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 5
        && matches!(b.first(), Some(b'P' | b'N'))
        && b.get(1) == Some(&b'-')
        && b.get(2..).is_some_and(|d| d.iter().all(u8::is_ascii_digit))
}

/// `^[a-z_]{3,32}$`
fn is_suffix(s: &str) -> bool {
    (3..=32).contains(&s.len()) && all_in(s, |c| c.is_ascii_lowercase() || c == '_')
}

/// `^[a-z][a-z-]{1,40}$`
fn is_header(s: &str) -> bool {
    let mut it = s.chars();
    matches!(it.next(), Some(c) if c.is_ascii_lowercase())
        && (2..=41).contains(&s.len())
        && it.all(|c| c.is_ascii_lowercase() || c == '-')
}

/// `^U\+[0-9A-F]{4}$`
fn is_code_point_ref(s: &str) -> bool {
    s.len() == 6
        && s.starts_with("U+")
        && s.get(2..).is_some_and(|h| all_in(h, |c| c.is_ascii_digit() || ('A'..='F').contains(&c)))
}

// ------------------------------------------------------------------------------------------- regex subset checker

/// Codes of `REGEX_SUBSET_VIOLATIONS` (same strings as the TS).
pub fn find_regex_subset_violations(pattern: &str) -> Vec<&'static str> {
    #[derive(Clone, Copy, Default)]
    struct Frame {
        alt: bool,
        quant: bool,
    }
    let p: Vec<char> = pattern.chars().collect();
    let at = |i: usize| -> Option<char> { p.get(i).copied() };
    let is_hex = |c: Option<char>| c.is_some_and(|c| c.is_ascii_hexdigit());
    let hex4 = |i: usize| (i..i + 4).all(|k| is_hex(at(k)));
    let starts = |i: usize, lit: &str| lit.chars().enumerate().all(|(k, c)| at(i + k) == Some(c));
    const SYNTAX: &str = "\\.*+?()[]{}|^$";

    let mut issues: Vec<&'static str> = Vec::new();
    if utf16_len(pattern) > MAX_PATTERN_LENGTH {
        issues.push("too_long");
    }
    let mut stack: Vec<Frame> = vec![Frame::default()];
    let mut last_closed: Option<Frame> = None;
    let mut atom_start = false;
    let mut i = 0usize;

    // `{n}`, `{n,}`, `{n,m}` with 1–6 digits each: (max or None for unbounded, length in chars).
    let read_quantifier = |i: usize| -> Option<(Option<u64>, usize)> {
        match at(i)? {
            '?' => return Some((Some(1), 1)),
            '*' | '+' => return Some((None, 1)),
            '{' => {}
            _ => return None,
        }
        let mut j = i + 1;
        let digits = |j: &mut usize, max: usize| -> String {
            let mut s = String::new();
            while s.len() < max {
                match at(*j) {
                    Some(c) if c.is_ascii_digit() => {
                        s.push(c);
                        *j += 1;
                    }
                    _ => break,
                }
            }
            s
        };
        let min_s = digits(&mut j, 6);
        if min_s.is_empty() {
            return None;
        }
        let min: u64 = min_s.parse().ok()?;
        let max = if at(j) == Some(',') {
            j += 1;
            let max_s = digits(&mut j, 6);
            if max_s.is_empty() { None } else { Some(max_s.parse::<u64>().ok()?) }
        } else {
            Some(min)
        };
        if at(j) != Some('}') {
            return None;
        }
        if max.is_some_and(|m| m < min) {
            return None;
        }
        Some((max, j + 1 - i))
    };

    while let Some(c) = at(i) {
        if c == '\\' {
            let Some(n) = at(i + 1) else {
                issues.push("unterminated");
                break;
            };
            if "dDwWsS".contains(n) {
                issues.push("shorthand_class");
            } else if "bB".contains(n) {
                issues.push("word_boundary");
            } else if "pP".contains(n) {
                issues.push("unicode_property");
            } else if ('1'..='9').contains(&n) || n == 'k' {
                issues.push("backreference");
            } else if n == 'x' {
                if is_hex(at(i + 2)) && is_hex(at(i + 3)) {
                    i += 2;
                } else {
                    issues.push("escape_not_allowed");
                }
            } else if n == 'u' {
                if hex4(i + 2) {
                    i += 4;
                } else {
                    issues.push("escape_not_allowed");
                }
            } else if !"tnr".contains(n) && !SYNTAX.contains(n) {
                issues.push("escape_not_allowed");
            }
            i += 2;
            atom_start = true;
            last_closed = None;
        } else if c == '[' {
            let mut j = i + 1;
            if at(j) == Some('^') {
                j += 1;
            }
            if at(j) == Some(']') {
                issues.push(if at(j + 1).is_none() { "empty_class" } else { "ambiguous_class_bracket" });
            }
            let mut closed = false;
            while let Some(d) = at(j) {
                if d == '\\' {
                    let n = at(j + 1).unwrap_or('\0');
                    if "dDwWsS".contains(n) {
                        issues.push("shorthand_class");
                    } else if "bB".contains(n) {
                        issues.push("word_boundary");
                    } else if "pP".contains(n) {
                        issues.push("unicode_property");
                    } else if n == 'x' {
                        if is_hex(at(j + 2)) && is_hex(at(j + 3)) {
                            j += 2;
                        } else {
                            issues.push("escape_not_allowed");
                        }
                    } else if n == 'u' {
                        if hex4(j + 2) {
                            j += 4;
                        } else {
                            issues.push("escape_not_allowed");
                        }
                    } else if !"tnr-".contains(n) && !SYNTAX.contains(n) {
                        issues.push("escape_not_allowed");
                    }
                    j += 2;
                    continue;
                }
                if d == '[' {
                    issues.push("nested_class");
                }
                if starts(j, "&&") || starts(j, "--") || starts(j, "~~") {
                    issues.push("class_set_operation");
                }
                if d == ']' {
                    closed = true;
                    break;
                }
                j += 1;
            }
            if !closed {
                issues.push("unterminated");
                break;
            }
            i = j + 1;
            atom_start = true;
            last_closed = None;
        } else if c == '(' {
            if at(i + 1) == Some('?') {
                let r = i + 2;
                if starts(r, ":") {
                    i += 3;
                } else if starts(r, "=") || starts(r, "!") || starts(r, "<=") || starts(r, "<!") {
                    issues.push("lookaround");
                    i += 3;
                } else if starts(r, "P<") {
                    issues.push("python_named_group");
                    i += 4;
                } else if starts(r, "<") {
                    // /^<([^>]{0,64})>/ — the 64 counts UTF-16 units.
                    let mut k = r + 1;
                    let mut units = 0usize;
                    let mut name = String::new();
                    let mut ok = false;
                    while let Some(ch) = at(k) {
                        if ch == '>' {
                            ok = true;
                            break;
                        }
                        units += ch.len_utf16();
                        if units > 64 {
                            break;
                        }
                        name.push(ch);
                        k += 1;
                    }
                    if !ok || !is_group_name(&name) {
                        issues.push("invalid_group_name");
                    }
                    i += 2 + if ok { k + 1 - r } else { 1 };
                } else {
                    issues.push("inline_flags");
                    i += 2;
                }
            } else {
                issues.push("unnamed_group");
                i += 1;
            }
            stack.push(Frame::default());
            atom_start = false;
            last_closed = None;
        } else if c == ')' {
            let frame = if stack.len() > 1 { stack.pop() } else { None };
            if frame.is_none() {
                issues.push("unterminated");
            }
            last_closed = frame;
            if let (Some(f), Some(top)) = (frame, stack.last_mut()) {
                top.quant |= f.quant;
                top.alt |= f.alt;
            }
            i += 1;
            atom_start = true;
        } else if c == '|' {
            if let Some(top) = stack.last_mut() {
                top.alt = true;
            }
            i += 1;
            atom_start = false;
            last_closed = None;
        } else if c == '.' {
            issues.push("dot");
            i += 1;
            atom_start = true;
            last_closed = None;
        } else if matches!(c, '*' | '+' | '?' | '{') {
            let Some((max, len)) = read_quantifier(i) else {
                issues.push("literal_brace");
                i += 1;
                continue;
            };
            if !atom_start {
                issues.push("literal_brace");
                i += len;
                continue;
            }
            match max {
                None => issues.push("unbounded_quantifier"),
                Some(m) if m > MAX_REPETITION => issues.push("quantifier_too_large"),
                Some(_) => {}
            }
            let many = max.is_none_or(|m| m > 1);
            if let (Some(f), true) = (last_closed, many) {
                if f.quant {
                    issues.push("nested_quantifier");
                }
                if f.alt {
                    issues.push("quantified_alternation");
                }
            }
            if let Some(top) = stack.last_mut() {
                top.quant = true;
            }
            i += len;
            if at(i) == Some('?') {
                i += 1;
            }
            atom_start = false;
            last_closed = None;
        } else if c == '}' || c == ']' {
            issues.push("literal_brace");
            i += 1;
        } else {
            i += 1;
            atom_start = true;
            last_closed = None;
        }
    }
    if stack.len() > 1 {
        issues.push("unterminated");
    }
    issues
}

/// Named groups declared in a pattern, in order (`/\(\?<([A-Za-z_][A-Za-z0-9_]{0,31})>/g`).
pub fn named_groups(pattern: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = pattern;
    while let Some(pos) = rest.find("(?<") {
        let after = rest.get(pos + 3..).unwrap_or("");
        let name: String = after.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').take(33).collect();
        if is_group_name(&name) && after.get(name.len()..).is_some_and(|t| t.starts_with('>')) {
            out.push(name);
        }
        rest = rest.get(pos + 1..).unwrap_or("");
    }
    out
}

// ----------------------------------------------------------------------------------------------- strict object walk

struct Ctx {
    issues: Vec<String>,
}

impl Ctx {
    fn err(&mut self, path: &str, msg: impl AsRef<str>) {
        self.issues.push(format!("{path}: {}", msg.as_ref()));
    }

    /// Strict object: exactly `keys` (all required, no unknown).
    fn object<'v>(&mut self, v: &'v Value, path: &str, keys: &[&str]) -> Option<&'v Map<String, Value>> {
        let Some(m) = v.as_object() else {
            self.err(path, "esperado objeto");
            return None;
        };
        for k in keys {
            if !m.contains_key(*k) {
                self.err(&format!("{path}.{k}"), "campo obrigatório ausente");
            }
        }
        for k in m.keys() {
            if !keys.contains(&k.as_str()) {
                self.err(&format!("{path}.{k}"), "campo desconhecido");
            }
        }
        Some(m)
    }

    fn string<'v>(&mut self, m: &'v Map<String, Value>, key: &str, path: &str) -> Option<&'v str> {
        let v = m.get(key)?;
        let s = v.as_str();
        if s.is_none() {
            self.err(&format!("{path}.{key}"), "esperado string");
        }
        s
    }

    fn string_len<'v>(
        &mut self,
        m: &'v Map<String, Value>,
        key: &str,
        path: &str,
        min: usize,
        max: usize,
    ) -> Option<&'v str> {
        let s = self.string(m, key, path)?;
        let n = utf16_len(s);
        if n < min || n > max {
            self.err(&format!("{path}.{key}"), format!("comprimento {n} fora de {min}..{max}"));
        }
        Some(s)
    }

    fn boolean(&mut self, m: &Map<String, Value>, key: &str, path: &str) -> Option<bool> {
        let v = m.get(key)?;
        let b = v.as_bool();
        if b.is_none() {
            self.err(&format!("{path}.{key}"), "esperado booleano");
        }
        b
    }

    /// `z.int()` (safe integer) with bounds; JSON floats are rejected (see the module doc).
    fn int(&mut self, m: &Map<String, Value>, key: &str, path: &str, min: i64, max: i64) -> Option<i64> {
        let v = m.get(key)?;
        let n = match v {
            Value::Number(n) if !n.is_f64() => n.as_i64(),
            _ => None,
        };
        let safe = 9_007_199_254_740_991i64;
        match n {
            Some(n) if n >= min && n <= max && (-safe..=safe).contains(&n) => Some(n),
            Some(n) => {
                self.err(&format!("{path}.{key}"), format!("inteiro {n} fora de {min}..{max}"));
                None
            }
            None => {
                self.err(&format!("{path}.{key}"), "esperado inteiro");
                None
            }
        }
    }

    fn array<'v>(&mut self, m: &'v Map<String, Value>, key: &str, path: &str, min: usize) -> Option<&'v Vec<Value>> {
        let v = m.get(key)?;
        let Some(a) = v.as_array() else {
            self.err(&format!("{path}.{key}"), "esperado array");
            return None;
        };
        if a.len() < min {
            self.err(&format!("{path}.{key}"), format!("mínimo {min} itens"));
        }
        Some(a)
    }

    /// Array of strings, each checked by `ok` (with a description for the message).
    fn string_array<'v>(
        &mut self,
        m: &'v Map<String, Value>,
        key: &str,
        path: &str,
        min: usize,
        ok: impl Fn(&str) -> bool,
        what: &str,
    ) -> Vec<&'v str> {
        let Some(a) = self.array(m, key, path, min) else { return Vec::new() };
        let mut out = Vec::new();
        for (i, item) in a.iter().enumerate() {
            match item.as_str() {
                Some(s) if ok(s) => out.push(s),
                Some(_) => self.err(&format!("{path}.{key}[{i}]"), format!("inválido ({what})")),
                None => self.err(&format!("{path}.{key}[{i}]"), "esperado string"),
            }
        }
        out
    }

    fn pattern(&mut self, s: &str, path: &str) {
        let n = utf16_len(s);
        if !(1..=MAX_PATTERN_LENGTH).contains(&n) {
            self.err(path, format!("comprimento {n} fora de 1..{MAX_PATTERN_LENGTH}"));
        }
        let mut seen = HashSet::new();
        for code in find_regex_subset_violations(s) {
            if seen.insert(code) {
                self.err(path, format!("regex fora do subconjunto: {code}"));
            }
        }
    }
}

fn check_exclusion(ctx: &mut Ctx, v: &Value, path: &str) {
    let Some(m) = ctx.object(v, path, &["id", "description", "pattern", "tests"]) else { return };
    if let Some(id) = ctx.string(m, "id", path)
        && !is_rule_id(id) {
            ctx.err(&format!("{path}.id"), "id inválido");
        }
    ctx.string_len(m, "description", path, 1, 300);
    if let Some(p) = ctx.string(m, "pattern", path) {
        ctx.pattern(p, &format!("{path}.pattern"));
        if !(p.starts_with('^') && p.ends_with('$')) {
            ctx.err(&format!("{path}.pattern"), "exclusão deve ser ancorada (^...$)");
        }
    }
    if let Some(t) = m.get("tests") {
        let tp = format!("{path}.tests");
        if let Some(tm) = ctx.object(t, &tp, &["match", "no_match", "corpus_refs"]) {
            ctx.string_array(tm, "match", &tp, 1, |s| !s.is_empty(), "string vazia");
            ctx.string_array(tm, "no_match", &tp, 1, |s| !s.is_empty(), "string vazia");
            ctx.string_array(tm, "corpus_refs", &tp, 0, is_corpus_ref, "P-NNN/N-NNN");
        }
    }
}

fn check_view(ctx: &mut Ctx, v: &Value, path: &str) -> Option<String> {
    let id = v.get("id").and_then(Value::as_str);
    match id {
        Some("raw") => {
            ctx.object(v, path, &["id"]);
        }
        Some("json_unescape") => {
            if let Some(m) = ctx.object(v, path, &["id", "depth"]) {
                ctx.int(m, "depth", path, 1, 3);
            }
        }
        Some("clean") => {
            if let Some(m) = ctx.object(v, path, &["id", "strip", "to_space", "nfkc", "crlf_to_lf"]) {
                ctx.string_array(m, "strip", path, 0, |s| CLEAN_STRIP.contains(&s), "enum");
                ctx.string_array(m, "to_space", path, 0, is_code_point_ref, "U+XXXX");
                ctx.boolean(m, "nfkc", path);
                ctx.boolean(m, "crlf_to_lf", path);
            }
        }
        Some("percent_decode") => {
            if let Some(m) = ctx.object(v, path, &["id", "contexts"]) {
                ctx.string_array(m, "contexts", path, 0, |s| PERCENT_CONTEXTS.contains(&s), "enum");
            }
        }
        Some("base64") => {
            let keys =
                ["id", "min_length", "min_printable_permille", "max_sequences", "max_decoded_bytes", "levels"];
            if let Some(m) = ctx.object(v, path, &keys) {
                let big = 9_007_199_254_740_991i64;
                ctx.int(m, "min_length", path, 8, big);
                ctx.int(m, "min_printable_permille", path, 0, 1000);
                ctx.int(m, "max_sequences", path, 1, big);
                ctx.int(m, "max_decoded_bytes", path, 1, big);
                ctx.int(m, "levels", path, 1, 2);
            }
        }
        _ => ctx.err(&format!("{path}.id"), "visão desconhecida"),
    }
    id.map(str::to_owned)
}

fn check_rule(ctx: &mut Ctx, v: &Value, path: &str) -> (Option<String>, Option<String>) {
    let keys = [
        "id",
        "kind",
        "description",
        "pattern",
        "case_insensitive",
        "mask_group",
        "preserve_groups",
        "marker_type",
        "priority",
        "literals",
        "entropy_filter",
        "identifier_exclusions",
        "reference_exclusions",
        "tests",
    ];
    let Some(m) = ctx.object(v, path, &keys) else { return (None, None) };
    let id = ctx.string(m, "id", path).map(str::to_owned);
    if let Some(id) = &id
        && !is_rule_id(id) {
            ctx.err(&format!("{path}.id"), "id inválido");
        }
    let kind = ctx.string(m, "kind", path);
    if let Some(k) = kind
        && !RULE_KINDS.contains(&k) {
            ctx.err(&format!("{path}.kind"), "kind desconhecido");
        }
    ctx.string_len(m, "description", path, 1, 300);
    let pattern = ctx.string(m, "pattern", path);
    if let Some(p) = pattern {
        ctx.pattern(p, &format!("{path}.pattern"));
    }
    let ci = ctx.boolean(m, "case_insensitive", path);
    let mask = ctx.string(m, "mask_group", path);
    if let Some(g) = mask
        && !is_group_name(g) {
            ctx.err(&format!("{path}.mask_group"), "nome de grupo inválido");
        }
    let preserve = ctx.string_array(m, "preserve_groups", path, 0, is_group_name, "nome de grupo");
    let marker = ctx.string(m, "marker_type", path).map(str::to_owned);
    if let Some(t) = &marker
        && !is_marker_type(t) {
            ctx.err(&format!("{path}.marker_type"), "tipo inválido");
        }
    ctx.int(m, "priority", path, 0, 1000);
    let literals = ctx.string_array(m, "literals", path, 1, |s| (2..=64).contains(&utf16_len(s)), "2..64");
    let entropy = ctx.boolean(m, "entropy_filter", path);
    ctx.boolean(m, "identifier_exclusions", path);
    ctx.boolean(m, "reference_exclusions", path);
    if let Some(t) = m.get("tests") {
        let tp = format!("{path}.tests");
        if let Some(tm) = ctx.object(t, &tp, &["positive", "negative", "corpus_refs"]) {
            if let Some(pos) = ctx.array(tm, "positive", &tp, 1) {
                for (i, vec) in pos.iter().enumerate() {
                    let vp = format!("{tp}.positive[{i}]");
                    if let Some(vm) = ctx.object(vec, &vp, &["input", "masked", "preserved"]) {
                        ctx.string_len(vm, "input", &vp, 1, 8192);
                        ctx.string_array(vm, "masked", &vp, 1, |s| !s.is_empty(), "string vazia");
                        ctx.string_array(vm, "preserved", &vp, 0, |s| !s.is_empty(), "string vazia");
                    }
                }
            }
            ctx.string_array(tm, "negative", &tp, 1, |s| (1..=8192).contains(&utf16_len(s)), "1..8192");
            ctx.string_array(tm, "corpus_refs", &tp, 0, is_corpus_ref, "P-NNN/N-NNN");
        }
    }
    // superRefine of RedactRuleSchema.
    if let Some(p) = pattern {
        let groups = named_groups(p);
        if let Some(g) = mask {
            if !groups.iter().any(|x| x == g) {
                ctx.err(&format!("{path}.mask_group"), "mask_group ausente do padrão");
            }
            if preserve.contains(&g) {
                ctx.err(&format!("{path}.preserve_groups"), "mask_group não pode ser preservado");
            }
        }
        for g in &preserve {
            if !groups.iter().any(|x| x == g) {
                ctx.err(&format!("{path}.preserve_groups"), format!("grupo {g} ausente do padrão"));
            }
        }
        let unique: HashSet<&String> = groups.iter().collect();
        if unique.len() != groups.len() {
            ctx.err(&format!("{path}.pattern"), "grupo nomeado repetido");
        }
    }
    if ci == Some(true) && literals.iter().any(|l| l.to_lowercase() != *l) {
        ctx.err(&format!("{path}.literals"), "literais em minúsculas quando case_insensitive");
    }
    if kind == Some("entropy") && entropy == Some(false) {
        ctx.err(&format!("{path}.entropy_filter"), "regra de entropia exige entropy_filter");
    }
    (id, marker)
}

/// Every issue of the file against `RedactRulesFileSchema` (empty = valid).
pub fn validate(file: &Value) -> Vec<String> {
    let mut ctx = Ctx { issues: Vec::new() };
    let top = [
        "format_version",
        "catalog_version",
        "marker",
        "marker_types",
        "fail_closed",
        "not_located_marker_type",
        "views",
        "keywords",
        "entropy",
        "identifier_exclusions",
        "reference_exclusions",
        "rules",
    ];
    let Some(m) = ctx.object(file, "$", &top) else { return ctx.issues };
    ctx.int(m, "format_version", "$", 1, 1);
    if let Some(s) = ctx.string(m, "catalog_version", "$")
        && !is_semver(s) {
            ctx.err("$.catalog_version", "semver inválido");
        }
    if let Some(mv) = m.get("marker")
        && let Some(mm) = ctx.object(mv, "$.marker", &["prefix", "suffix", "type_pattern"]) {
            for (k, lit) in [("prefix", "[REDACTED:"), ("suffix", "]"), ("type_pattern", "^[a-z0-9_]{1,40}$")] {
                if ctx.string(mm, k, "$.marker").is_some_and(|s| s != lit) {
                    ctx.err(&format!("$.marker.{k}"), format!("esperado {lit:?}"));
                }
            }
        }
    let types: HashSet<&str> =
        ctx.string_array(m, "marker_types", "$", 1, is_marker_type, "tipo").into_iter().collect();
    let mut needed_types: Vec<(String, String)> = Vec::new();
    if let Some(fv) = m.get("fail_closed")
        && let Some(fm) = ctx.object(fv, "$.fail_closed", &["marker_type", "max_input_bytes", "reasons"]) {
            if let Some(t) = ctx.string(fm, "marker_type", "$.fail_closed") {
                if !is_marker_type(t) {
                    ctx.err("$.fail_closed.marker_type", "tipo inválido");
                }
                needed_types.push(("$.marker_types".to_owned(), t.to_owned()));
            }
            ctx.int(fm, "max_input_bytes", "$.fail_closed", 1, 9_007_199_254_740_991);
            ctx.string_array(fm, "reasons", "$.fail_closed", 1, |s| FAIL_REASONS.contains(&s), "enum");
        }
    if let Some(t) = ctx.string(m, "not_located_marker_type", "$") {
        if !is_marker_type(t) {
            ctx.err("$.not_located_marker_type", "tipo inválido");
        }
        needed_types.push(("$.marker_types".to_owned(), t.to_owned()));
    }
    if let Some(views) = ctx.array(m, "views", "$", 1) {
        let mut first = None;
        for (i, v) in views.iter().enumerate() {
            let id = check_view(&mut ctx, v, &format!("$.views[{i}]"));
            if i == 0 {
                first = id;
            }
        }
        if first.as_deref() != Some("raw") {
            ctx.err("$.views", "a primeira visão é raw");
        }
    }
    if let Some(kv) = m.get("keywords")
        && let Some(km) = ctx.object(kv, "$.keywords", &["assignment_suffixes", "headers"]) {
            ctx.string_array(km, "assignment_suffixes", "$.keywords", 1, is_suffix, "[a-z_]{3,32}");
            ctx.string_array(km, "headers", "$.keywords", 1, is_header, "[a-z][a-z-]{1,40}");
        }
    if let Some(ev) = m.get("entropy") {
        let keys = ["min_length", "min_millibits_per_char", "after_keyword_max_chars", "continuation_line"];
        if let Some(em) = ctx.object(ev, "$.entropy", &keys) {
            ctx.int(em, "min_length", "$.entropy", 8, 9_007_199_254_740_991);
            ctx.int(em, "min_millibits_per_char", "$.entropy", 1000, 8000);
            ctx.int(em, "after_keyword_max_chars", "$.entropy", 1, 256);
            ctx.boolean(em, "continuation_line", "$.entropy");
        }
    }
    for list in ["identifier_exclusions", "reference_exclusions"] {
        if let Some(a) = ctx.array(m, list, "$", 0) {
            for (i, e) in a.iter().enumerate() {
                check_exclusion(&mut ctx, e, &format!("$.{list}[{i}]"));
            }
        }
    }
    if let Some(rules) = ctx.array(m, "rules", "$", 1) {
        let mut ids = HashSet::new();
        for (i, r) in rules.iter().enumerate() {
            let path = format!("$.rules[{i}]");
            let (id, marker) = check_rule(&mut ctx, r, &path);
            if let Some(t) = marker
                && !types.contains(t.as_str()) {
                    ctx.err(&format!("{path}.marker_type"), "marker_type fora da lista fechada");
                }
            if let Some(id) = id
                && !ids.insert(id) {
                    ctx.err(&format!("{path}.id"), "id repetido");
                }
        }
    }
    for (path, t) in needed_types {
        if !types.contains(t.as_str()) {
            ctx.err(&path, format!("marker_type {t} ausente"));
        }
    }
    ctx.issues
}

/// Beyond the schema (§9 item 2): every pattern compiles in the `regex` crate (rules with their
/// `case_insensitive`, exclusions without) and none matches the empty string. Call only on a schema-valid file.
pub fn compile_issues(file: &Value) -> Vec<String> {
    let mut issues = Vec::new();
    let mut check = |path: String, pattern: &str, ci: bool| {
        match regex::RegexBuilder::new(pattern).case_insensitive(ci).size_limit(REGEX_SIZE_LIMIT).build() {
            Ok(re) => {
                if re.is_match("") {
                    issues.push(format!("{path}: o padrão casa a string vazia"));
                }
            }
            Err(e) => issues.push(format!("{path}: não compila no crate regex ({e})")),
        }
    };
    let list = |k: &str| file.get(k).and_then(Value::as_array).cloned().unwrap_or_default();
    for (i, r) in list("rules").iter().enumerate() {
        let p = r.get("pattern").and_then(Value::as_str).unwrap_or("");
        let ci = r.get("case_insensitive").and_then(Value::as_bool).unwrap_or(false);
        check(format!("$.rules[{i}].pattern"), p, ci);
    }
    for k in ["identifier_exclusions", "reference_exclusions"] {
        for (i, e) in list(k).iter().enumerate() {
            let p = e.get("pattern").and_then(Value::as_str).unwrap_or("");
            check(format!("$.{k}[{i}].pattern"), p, false);
        }
    }
    issues
}
