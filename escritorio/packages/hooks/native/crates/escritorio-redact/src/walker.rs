//! `redact_event` (SR-053, threat model §4.13) — the same walker as the TS engine (packages/core/src/redact/walker.ts),
//! so the hook and the ingestor produce the same events:
//!
//! - a string VALUE is masked on its own and then, when its key passes the literal pre-filter, again together with
//!   the key (`"key":"value"`, so `{"password":"x"}` keeps its context) and read back; other keys are masked alone;
//! - a string that starts (after JS `trimStart`) with `{` or `[` and is valid JSON is reopened (up to depth 3),
//!   walked, and replaced by its compact re-serialization only when something inside changed. The re-serialization
//!   is `JSON.stringify`'s: key order of a JS object (array-index keys ascending, then insertion order), numbers as
//!   `Number#toString`, same string escapes. `serde_json` cannot keep insertion order without `preserve_order` (a new
//!   dependency), so reopened JSON goes through the small ordered tree below;
//! - masked keys that collide become `"<key> (2)"`, `"<key> (3)"`…; the keys `__proto__`, `constructor` and
//!   `prototype` are dropped (TS: prototype pollution, SR-042); objects/arrays nested ≥ 64 levels fail closed
//!   (`too_large`);
//! - image blocks (`{"type":"image","source":{"type":"base64",…}}`) become
//!   `{"type":"image","omitido":true,"mime":…,"bytes":…}` (SR-063);
//! - final verification pass over the serialized event: `raw` view only, with every value of ≥ 12 characters masked
//!   by the walker as an extra known secret (cross-field propagation). A change counts as `walker_miss` and the
//!   re-parsed result wins; if it no longer parses, the event fails closed. 1.1.4 (CORR-04): in that pass a span is
//!   fitted to its string literal (whole escape sequences, token tail inside the literal) and a value found over a
//!   JSON number or `true`/`false`/`null` fails the event closed (never a silent drop). The walker values are
//!   searched in collection order: a value span is absorbed by whatever overlaps it, so the order no longer matters
//!   for what is masked.
//! - 1.1.5 (SEC-049): a number ≥ 1000 under a key with context is masked as `"key":"<digits>"` and becomes the
//!   masked string when that changes it (`{"password":12345678901234}` → `{"password":"[REDACTED:segredo]"}`).
//!
//! The top-level event arrives as a `serde_json::Value` (keys already sorted) and leaves as one.

use crate::codec;
use crate::engine::{self, Ctx, Fail, Known};
use serde_json::{Map, Number, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};

/// Strings reopened as JSON at most this deep (SR-053).
pub const MAX_REOPEN_DEPTH: usize = 3;
/// Objects/arrays nested this deep fail closed (`MAX_JSON_DEPTH` of packages/contracts).
pub const MAX_JSON_DEPTH: usize = 64;
const FORBIDDEN_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];
/// Recursion bound of the JSON parser for reopened strings (deeper text is not reopened).
const MAX_PARSE_DEPTH: usize = 1024;
const MEMO_MAX_CHARS: usize = 512;
/// SEC-049 (1.1.5): a number under a key is examined from this magnitude on (`MIN_SECRET_NUMBER` of the TS).
pub const MIN_SECRET_NUMBER: f64 = 1000.0;

pub static WALKER_MISSES: AtomicU64 = AtomicU64::new(0);

// --------------------------------------------------------------------------------------------- ordered JSON tree

#[derive(Debug, Clone, PartialEq)]
enum Node {
    Null,
    Bool(bool),
    /// A number as `serde_json` read it (top-level event) or as JS reads it (reopened strings).
    Num(Num),
    Str(String),
    Arr(Vec<Node>),
    /// Insertion order; [`js_keys`] gives the JS property order.
    Obj(Vec<(String, Node)>),
}

#[derive(Debug, Clone, PartialEq)]
enum Num {
    Serde(Number),
    Js(f64),
}

fn from_value(v: Value) -> Node {
    match v {
        Value::Null => Node::Null,
        Value::Bool(b) => Node::Bool(b),
        Value::Number(n) => Node::Num(Num::Serde(n)),
        Value::String(s) => Node::Str(s),
        Value::Array(a) => Node::Arr(a.into_iter().map(from_value).collect()),
        Value::Object(m) => Node::Obj(m.into_iter().map(|(k, v)| (k, from_value(v))).collect()),
    }
}

fn to_value(n: Node) -> Value {
    match n {
        Node::Null => Value::Null,
        Node::Bool(b) => Value::Bool(b),
        Node::Num(Num::Serde(n)) => Value::Number(n),
        Node::Num(Num::Js(f)) => Number::from_f64(f).map_or(Value::Null, Value::Number),
        Node::Str(s) => Value::String(s),
        Node::Arr(a) => Value::Array(a.into_iter().map(to_value).collect()),
        Node::Obj(entries) => {
            let mut m = Map::new();
            for (k, v) in entries {
                m.insert(k, to_value(v));
            }
            Value::Object(m)
        }
    }
}

/// Canonical array index (`"0"`, `"17"`, < 2³² − 1): such keys come first, ascending, in a JS object.
fn array_index(k: &str) -> Option<u32> {
    if k.is_empty() || k.len() > 10 || !k.bytes().all(|b| b.is_ascii_digit()) || (k.len() > 1 && k.starts_with('0')) {
        return None;
    }
    k.parse::<u64>().ok().filter(|&n| n < 4_294_967_295).and_then(|n| u32::try_from(n).ok())
}

/// Indices of `entries` in JS property order.
fn js_keys(entries: &[(String, Node)]) -> Vec<usize> {
    let mut idx: Vec<(u32, usize)> =
        entries.iter().enumerate().filter_map(|(i, (k, _))| array_index(k).map(|n| (n, i))).collect();
    idx.sort_unstable();
    let mut out: Vec<usize> = idx.into_iter().map(|(_, i)| i).collect();
    out.extend(entries.iter().enumerate().filter(|(_, (k, _))| array_index(k).is_none()).map(|(i, _)| i));
    out
}

/// `Number#toString` (ECMAScript), as `JSON.stringify` prints numbers.
fn js_number(x: f64) -> String {
    if !x.is_finite() {
        return "null".to_owned();
    }
    if x == 0.0 {
        return "0".to_owned();
    }
    let sci = format!("{:e}", x.abs()); // shortest round-trip digits: "d.ddde±x"
    let (mant, exp) = sci.split_once('e').unwrap_or((&sci, "0"));
    let digits: String = mant.chars().filter(char::is_ascii_digit).collect();
    let k = digits.len() as i64;
    let n = exp.parse::<i64>().unwrap_or(0) + 1;
    let zeros = |c: i64| "0".repeat(usize::try_from(c.max(0)).unwrap_or(0));
    let at = |i: i64| usize::try_from(i.max(0)).unwrap_or(0).min(digits.len());
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", zeros(n - k))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", digits.get(..at(n)).unwrap_or(""), digits.get(at(n)..).unwrap_or(""))
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", zeros(-n))
    } else {
        let (d1, rest) = digits.split_at(at(1));
        let e = n - 1;
        let frac = if rest.is_empty() { String::new() } else { format!(".{rest}") };
        format!("{d1}{frac}e{}{}", if e >= 0 { "+" } else { "-" }, e.abs())
    };
    if x < 0.0 { format!("-{body}") } else { body }
}

fn quote(s: &str) -> String {
    format!("\"{}\"", codec::json_escape(s))
}

/// `JSON.stringify` of the tree.
fn stringify(n: &Node, out: &mut String) {
    match n {
        Node::Null => out.push_str("null"),
        Node::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Node::Num(Num::Js(f)) => out.push_str(&js_number(*f)),
        Node::Num(Num::Serde(num)) => match num.as_f64() {
            Some(f) if !num.is_i64() && !num.is_u64() => out.push_str(&js_number(f)),
            _ => out.push_str(&num.to_string()),
        },
        Node::Str(s) => out.push_str(&quote(s)),
        Node::Arr(items) => {
            out.push('[');
            for (i, it) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                stringify(it, out);
            }
            out.push(']');
        }
        Node::Obj(entries) => {
            out.push('{');
            for (j, i) in js_keys(entries).into_iter().enumerate() {
                let Some((k, v)) = entries.get(i) else { continue };
                if j > 0 {
                    out.push(',');
                }
                out.push_str(&quote(k));
                out.push(':');
                stringify(v, out);
            }
            out.push('}');
        }
    }
}

fn to_json(n: &Node) -> String {
    let mut s = String::new();
    stringify(n, &mut s);
    s
}

/// `JSON.parse` (RFC 8259, strict) into the ordered tree; duplicate keys keep the first position and the last value
/// (JS semantics). `None` = not valid JSON — or a lone surrogate escape, which a Rust string cannot hold.
struct Parser<'a> {
    b: &'a [u8],
    s: &'a str,
    i: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        while matches!(self.b.get(self.i), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.i += 1;
        }
    }

    fn eat(&mut self, c: u8) -> Option<()> {
        (self.b.get(self.i) == Some(&c)).then(|| self.i += 1)
    }

    fn lit(&mut self, word: &str, node: Node) -> Option<Node> {
        let end = self.i + word.len();
        (self.s.get(self.i..end) == Some(word)).then(|| {
            self.i = end;
            node
        })
    }

    fn hex4(&mut self) -> Option<u32> {
        let h = self.s.get(self.i..self.i + 4)?;
        let v = u32::from_str_radix(h, 16).ok().filter(|_| h.bytes().all(|b| b.is_ascii_hexdigit()))?;
        self.i += 4;
        Some(v)
    }

    fn string(&mut self) -> Option<String> {
        self.eat(b'"')?;
        let mut out = String::new();
        loop {
            let start = self.i;
            while let Some(&c) = self.b.get(self.i) {
                if c == b'"' || c == b'\\' || c < 0x20 {
                    break;
                }
                self.i += 1;
            }
            out.push_str(self.s.get(start..self.i)?);
            match *self.b.get(self.i)? {
                b'"' => {
                    self.i += 1;
                    return Some(out);
                }
                b'\\' => {
                    self.i += 1;
                    let e = *self.b.get(self.i)?;
                    self.i += 1;
                    match e {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{08}'),
                        b'f' => out.push('\u{0c}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => {
                            let hi = self.hex4()?;
                            let c = if (0xD800..0xDC00).contains(&hi) {
                                self.eat(b'\\')?;
                                self.eat(b'u')?;
                                let lo = self.hex4()?;
                                if !(0xDC00..0xE000).contains(&lo) {
                                    return None;
                                }
                                char::from_u32(0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00))?
                            } else {
                                char::from_u32(hi)?
                            };
                            out.push(c);
                        }
                        _ => return None,
                    }
                }
                _ => return None,
            }
        }
    }

    fn number(&mut self) -> Option<Node> {
        let start = self.i;
        let digits = |p: &mut Self| {
            let s = p.i;
            while p.b.get(p.i).is_some_and(u8::is_ascii_digit) {
                p.i += 1;
            }
            p.i > s
        };
        let _ = self.eat(b'-');
        if self.eat(b'0').is_none() && !digits(self) {
            return None;
        }
        if self.eat(b'.').is_some() && !digits(self) {
            return None;
        }
        if matches!(self.b.get(self.i), Some(b'e' | b'E')) {
            self.i += 1;
            if matches!(self.b.get(self.i), Some(b'+' | b'-')) {
                self.i += 1;
            }
            if !digits(self) {
                return None;
            }
        }
        self.s.get(start..self.i)?.parse::<f64>().ok().map(|f| Node::Num(Num::Js(f)))
    }

    fn value(&mut self, depth: usize) -> Option<Node> {
        if depth > MAX_PARSE_DEPTH {
            return None;
        }
        self.ws();
        let node = match *self.b.get(self.i)? {
            b'{' => {
                self.i += 1;
                let mut entries: Vec<(String, Node)> = Vec::new();
                self.ws();
                if self.eat(b'}').is_none() {
                    loop {
                        self.ws();
                        let k = self.string()?;
                        self.ws();
                        self.eat(b':')?;
                        let v = self.value(depth + 1)?;
                        match entries.iter_mut().find(|(ek, _)| *ek == k) {
                            Some(slot) => slot.1 = v,
                            None => entries.push((k, v)),
                        }
                        self.ws();
                        if self.eat(b',').is_none() {
                            self.eat(b'}')?;
                            break;
                        }
                    }
                }
                Node::Obj(entries)
            }
            b'[' => {
                self.i += 1;
                let mut items = Vec::new();
                self.ws();
                if self.eat(b']').is_none() {
                    loop {
                        items.push(self.value(depth + 1)?);
                        self.ws();
                        if self.eat(b',').is_none() {
                            self.eat(b']')?;
                            break;
                        }
                    }
                }
                Node::Arr(items)
            }
            b'"' => Node::Str(self.string()?),
            b't' => self.lit("true", Node::Bool(true))?,
            b'f' => self.lit("false", Node::Bool(false))?,
            b'n' => self.lit("null", Node::Null)?,
            _ => self.number()?,
        };
        self.ws();
        Some(node)
    }
}

fn parse(text: &str) -> Option<Node> {
    let mut p = Parser { b: text.as_bytes(), s: text, i: 0 };
    let v = p.value(0)?;
    (p.i == text.len()).then_some(v)
}

/// JS `String.prototype.trimStart` whitespace (WhiteSpace + LineTerminator).
fn js_space(c: char) -> bool {
    matches!(
        c,
        '\u{09}' | '\u{0A}' | '\u{0B}' | '\u{0C}' | '\u{0D}' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}'
            | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}'
    )
}

// -------------------------------------------------------------------------------------------------------- walker

struct Walker<'c, 'a> {
    ctx: &'c Ctx<'a>,
    memo: RefCell<HashMap<String, String>>,
}

impl Walker<'_, '_> {
    fn mask(&self, text: &str) -> Result<String, Fail> {
        let short = text.chars().count() <= MEMO_MAX_CHARS;
        if short
            && let Some(hit) = self.memo.borrow().get(text) {
                return Ok(hit.clone());
            }
        let out = engine::redact(self.ctx, text)?;
        if short {
            self.memo.borrow_mut().insert(text.to_owned(), out.clone());
        }
        Ok(out)
    }

    /// Whether some rule's literal occurs in `text` (the pre-filter of the raw view).
    fn has_literal(&self, text: &str) -> bool {
        let lower = text.to_lowercase();
        self.ctx.cat.rules.iter().any(|r| r.triggered(text, &lower))
    }

    fn reopen(&self, text: &str, reopen: usize) -> Result<String, Fail> {
        if reopen >= MAX_REOPEN_DEPTH {
            return Ok(text.to_owned());
        }
        let t = text.trim_start_matches(js_space);
        if !(t.starts_with('{') || t.starts_with('[')) {
            return Ok(text.to_owned());
        }
        let Some(parsed @ (Node::Obj(_) | Node::Arr(_))) = parse(text) else { return Ok(text.to_owned()) };
        let before = to_json(&parsed);
        let walked = self.walk(parsed, 0, reopen + 1)?;
        let after = to_json(&walked);
        Ok(if after == before { text.to_owned() } else { after })
    }

    fn mask_pair(&self, key: &str, raw: &str) -> Result<(String, String), Fail> {
        let value = self.mask(raw)?;
        if !self.has_literal(key) {
            return Ok((self.mask(key)?, value));
        }
        let rendered = format!("{}:{}", quote(key), quote(&value));
        let out = self.mask(&rendered)?;
        if out == rendered {
            return Ok((key.to_owned(), value));
        }
        if let Some(Node::Obj(entries)) = parse(&format!("{{{out}}}"))
            && let [(k, Node::Str(v))] = entries.as_slice() {
                return Ok((k.clone(), v.clone()));
            }
        Ok((self.mask(key)?, self.mask(&value)?))
    }

    /// SEC-049 (1.1.5), `maskNumberUnderKey` of the TS: a number ≥ [`MIN_SECRET_NUMBER`] under a key that passes the
    /// literal pre-filter is masked as `"key":"<digits>"` (digits as `JSON.stringify` prints them) and becomes the
    /// masked string when that changes it; otherwise the number and the key masked alone stay as before.
    fn mask_number(&self, key: &str, num: Num) -> Result<(String, Node), Fail> {
        let magnitude = match &num {
            Num::Js(f) => Some(*f),
            Num::Serde(n) => n.as_f64(),
        };
        let examined = magnitude.is_some_and(|f| f.is_finite() && f.abs() >= MIN_SECRET_NUMBER);
        if !examined || !self.has_literal(key) {
            return Ok((self.mask(key)?, Node::Num(num)));
        }
        let node = Node::Num(num);
        let rendered = to_json(&node);
        let (k, v) = self.mask_pair(key, &rendered)?;
        Ok(if v == rendered { (self.mask(key)?, node) } else { (k, Node::Str(v)) })
    }

    fn image_block(entries: &[(String, Node)]) -> Option<Node> {
        let get = |list: &[(String, Node)], k: &str| list.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone());
        if get(entries, "type") != Some(Node::Str("image".to_owned())) {
            return None;
        }
        let Some(Node::Obj(src)) = get(entries, "source") else { return None };
        if get(&src, "type") != Some(Node::Str("base64".to_owned())) {
            return None;
        }
        let data = match get(&src, "data") {
            Some(Node::Str(d)) => d,
            _ => String::new(),
        };
        let pad = if data.ends_with("==") { 2 } else { usize::from(data.ends_with('=')) };
        let units = data.encode_utf16().count();
        let mime = match get(&src, "media_type") {
            Some(Node::Str(m))
                if (1..=64).contains(&m.encode_utf16().count())
                    && m.bytes().all(|b| b.is_ascii_alphanumeric() || b".+/-".contains(&b)) =>
            {
                Node::Str(m)
            }
            _ => Node::Null,
        };
        let bytes = (units * 3 / 4).saturating_sub(pad);
        Some(Node::Obj(vec![
            ("type".to_owned(), Node::Str("image".to_owned())),
            ("omitido".to_owned(), Node::Bool(true)),
            ("mime".to_owned(), mime),
            ("bytes".to_owned(), Node::Num(Num::Serde(Number::from(bytes)))),
        ]))
    }

    fn walk(&self, node: Node, depth: usize, reopen: usize) -> Result<Node, Fail> {
        self.ctx.check()?;
        Ok(match node {
            Node::Str(s) => {
                let r = self.reopen(&s, reopen)?;
                Node::Str(self.mask(&r)?)
            }
            Node::Arr(items) => {
                if depth >= MAX_JSON_DEPTH {
                    return Err(Fail::TooLarge);
                }
                let mut out = Vec::with_capacity(items.len());
                for it in items {
                    out.push(self.walk(it, depth + 1, reopen)?);
                }
                Node::Arr(out)
            }
            Node::Obj(entries) => {
                if depth >= MAX_JSON_DEPTH {
                    return Err(Fail::TooLarge);
                }
                if let Some(img) = Self::image_block(&entries) {
                    return Ok(img);
                }
                let order = js_keys(&entries);
                let mut slots: Vec<Option<(String, Node)>> = entries.into_iter().map(Some).collect();
                let mut out: Vec<(String, Node)> = Vec::with_capacity(slots.len());
                for i in order {
                    let Some((key, raw)) = slots.get_mut(i).and_then(Option::take) else { continue };
                    if FORBIDDEN_KEYS.contains(&key.as_str()) {
                        continue;
                    }
                    let (k, v) = match raw {
                        Node::Str(s) => {
                            let r = self.reopen(&s, reopen)?;
                            let (k, v) = self.mask_pair(&key, &r)?;
                            (k, Node::Str(v))
                        }
                        Node::Num(num) => {
                            self.ctx.check()?;
                            self.mask_number(&key, num)?
                        }
                        other => {
                            let v = self.walk(other, depth + 1, reopen)?;
                            (self.mask(&key)?, v)
                        }
                    };
                    let mut unique = k.clone();
                    let mut n = 2u32;
                    while out.iter().any(|(x, _)| *x == unique) {
                        unique = format!("{k} ({n})");
                        n = n.saturating_add(1);
                    }
                    out.push((unique, v));
                }
                Node::Obj(out)
            }
            other => other,
        })
    }
}

/// Walker + final verification pass.
pub fn redact_event(ctx: &Ctx<'_>, value: Value) -> Result<Value, Fail> {
    let collect: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let wctx = Ctx { cat: ctx.cat, known: ctx.known, deadline: ctx.deadline, raw_only: false, collect: Some(&collect) };
    let w = Walker { ctx: &wctx, memo: RefCell::new(HashMap::new()) };
    let walked = w.walk(from_value(value), 0, 0)?;
    if matches!(walked, Node::Null | Node::Bool(_) | Node::Num(_)) {
        return Ok(to_value(walked));
    }
    let walked = to_value(walked);
    let text = serde_json::to_string(&walked).map_err(|_| Fail::Exception)?;
    // Registered secrets first (every pass), then the walker's values in collection order (`extraKnown` of the TS:
    // first pass only, type `conhecido`).
    let mut known: Vec<Known> =
        ctx.known.iter().map(|k| Known { value: k.value.clone(), kind: k.kind.clone(), extra: false }).collect();
    for v in collect.into_inner() {
        if !known.iter().any(|k| k.value == v) {
            known.push(Known { value: v, kind: "conhecido".to_owned(), extra: true });
        }
    }
    let fctx = Ctx { cat: ctx.cat, known: &known, deadline: ctx.deadline, raw_only: true, collect: None };
    let verified = engine::redact(&fctx, &text)?;
    if verified == text {
        return Ok(walked);
    }
    WALKER_MISSES.fetch_add(1, Ordering::Relaxed);
    serde_json::from_str::<Value>(&verified).map_err(|_| Fail::Exception)
}

#[cfg(test)]
mod tests {
    use super::{js_number, parse, to_json};

    #[test]
    fn js_number_matches_number_to_string() {
        for (x, s) in [
            (1.0, "1"),
            (-0.0, "0"),
            (0.1, "0.1"),
            (123.456, "123.456"),
            (1e21, "1e+21"),
            (1e20, "100000000000000000000"),
            (1.5e-7, "1.5e-7"),
            (0.000001, "0.000001"),
            (-2.5e30, "-2.5e+30"),
            (9007199254740993.0, "9007199254740992"),
        ] {
            assert_eq!(js_number(x), s, "{x}");
        }
    }

    #[test]
    fn ordered_json_round_trip_like_json_stringify() {
        let t = r#" { "b" : 1, "a": [true, null, 1.50, -0, 2e3], "10": "x", "2": {"z":"é\n"}, "b": 3 } "#;
        assert_eq!(parse(t).map(|n| to_json(&n)).as_deref(), Some(r#"{"2":{"z":"é\n"},"10":"x","b":3,"a":[true,null,1.5,0,2000]}"#));
        assert!(parse("{\"a\":1,}").is_none());
        assert!(parse("[01]").is_none());
        assert!(parse("\"\\ud800\"").is_none(), "surrogate solto não cabe numa String Rust");
    }
}
