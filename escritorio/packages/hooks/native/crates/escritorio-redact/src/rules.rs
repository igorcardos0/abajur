//! Runtime model of the rules file embedded at build time (already validated by `build.rs` with `schema.rs`).
//!
//! The parse here is defensive, not strict: any surprise returns `Err` and the engine fails closed. Regexes are NOT
//! compiled at start-up: each rule (and each exclusion) compiles on first use — when its literal pre-filter fires
//! (contract §10 item 1), or ahead of the scan by `precompile` (lib.rs), in parallel — and stays cached for the life
//! of the process (`OnceLock`).
//!
//! **ASCII projection.** Every pattern of the subset is written over ASCII (explicit ASCII classes and literals, no
//! `.`, no `\p`, no shorthand). Under Unicode semantics a non-ASCII code point therefore only ever matches a NEGATED
//! class, never a positive one — except the two simple case foldings into ASCII that case-insensitive rules see:
//! U+212A (Kelvin sign) ≡ `k` and U+017F (long s) ≡ `s`. So the engine compiles such a pattern with `regex::bytes`
//! and `unicode(false)` (about half the compile time and memory: no UTF-8 automata) and runs it over a projection of
//! the text in which each non-ASCII code point is ONE byte `0xFF` (matched by negated classes only; Kelvin/long s
//! become `k`/`s` in the case-insensitive projection). One code point = one projected byte, so the `{n,m}` counts,
//! the match boundaries and the captures are exactly those of the Unicode `regex` (the O0 proof), mapped back to
//! byte offsets (unit test `projection_equals_unicode_regex`). A pattern with a non-ASCII literal or a `\u`/`\x80+`
//! escape keeps the Unicode `regex` (no rule of the catalog needs it today).

use regex::RegexBuilder;
use serde_json::{Map, Value};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};

/// Same limit as the build check (`schema::REGEX_SIZE_LIMIT`).
const REGEX_SIZE_LIMIT: usize = 64 * 1024 * 1024;
/// Lazy DFA cache per regex (the crate default is 2 MiB): adversarial inputs (keyword repeated over 1 MiB) thrash the
/// default cache and fall back to the slow NFA simulation (SR-071). The cache only grows as needed.
const DFA_SIZE_LIMIT: usize = 16 * 1024 * 1024;
/// Byte standing for any non-ASCII code point in a projection (never valid UTF-8, never in a pattern).
const OTHER: u8 = 0xFF;

#[derive(Debug, Clone)]
pub enum View {
    Raw,
    JsonUnescape { depth: usize },
    Clean { ansi_csi: bool, ansi_osc: bool, zero_width: bool, soft_hyphen: bool, to_space: Vec<char>, nfkc: bool, crlf_to_lf: bool },
    PercentDecode { url: bool, form: bool },
    Base64 { min_length: usize, min_printable_permille: usize, max_sequences: usize, max_decoded_bytes: usize, levels: usize },
}

#[derive(Debug, Clone, Copy)]
pub struct Entropy {
    pub min_length: usize,
    pub min_millibits_per_char: u64,
    pub continuation_line: bool,
}

/// A text projected to one byte per code point (see the module doc), with the byte offset of each code point.
pub struct Projection {
    bytes: Vec<u8>,
    /// `offsets[i]` = byte offset in the text of projected byte `i` (length + 1 entries); `None` = ASCII (identity).
    offsets: Option<Vec<usize>>,
}

impl Projection {
    pub fn new(text: &str, case_insensitive: bool) -> Projection {
        if text.is_ascii() {
            return Projection { bytes: text.as_bytes().to_vec(), offsets: None };
        }
        let mut bytes = Vec::with_capacity(text.len());
        let mut offsets = Vec::with_capacity(text.len() + 1);
        for (i, c) in text.char_indices() {
            offsets.push(i);
            bytes.push(match c {
                c if c.is_ascii() => c as u8,
                '\u{212A}' if case_insensitive => b'k',
                '\u{17F}' if case_insensitive => b's',
                _ => OTHER,
            });
        }
        offsets.push(text.len());
        Projection { bytes, offsets: Some(offsets) }
    }

    fn offset(&self, i: usize) -> usize {
        match &self.offsets {
            None => i,
            Some(o) => o.get(i).copied().unwrap_or(usize::MAX),
        }
    }
}

/// A compiled pattern: the ASCII projection engine, or the Unicode fallback.
pub enum Matcher {
    Ascii(regex::bytes::Regex),
    Unicode(regex::Regex),
}

/// A pattern that names a non-ASCII character (literal, `\uHHHH` or `\x80`–`\xFF`) needs the Unicode engine.
fn needs_unicode(pattern: &str) -> bool {
    if !pattern.is_ascii() || pattern.contains("\\u") {
        return true;
    }
    pattern.as_bytes().windows(3).any(|w| {
        w.first() == Some(&b'\\') && w.get(1) == Some(&b'x') && w.get(2).is_some_and(|h| matches!(h, b'8'..=b'9' | b'a'..=b'f' | b'A'..=b'F'))
    })
}

impl Matcher {
    pub fn build(pattern: &str, case_insensitive: bool) -> Option<Matcher> {
        if needs_unicode(pattern) {
            return RegexBuilder::new(pattern)
                .case_insensitive(case_insensitive)
                .size_limit(REGEX_SIZE_LIMIT)
                .dfa_size_limit(DFA_SIZE_LIMIT)
                .build()
                .ok()
                .map(Matcher::Unicode);
        }
        regex::bytes::RegexBuilder::new(pattern)
            .case_insensitive(case_insensitive)
            .unicode(false)
            .size_limit(REGEX_SIZE_LIMIT)
                .dfa_size_limit(DFA_SIZE_LIMIT)
            .build()
            .ok()
            .map(Matcher::Ascii)
    }

    fn group_index(&self, name: &str) -> Option<usize> {
        match self {
            Matcher::Ascii(re) => re.capture_names().position(|n| n == Some(name)),
            Matcher::Unicode(re) => re.capture_names().position(|n| n == Some(name)),
        }
    }

    /// Calls `f` with the span (byte offsets in `text`) of capture `group` of every non-overlapping leftmost-first
    /// match (`None` when the group did not participate). `proj` is the projection of `text` with this matcher's
    /// case-insensitivity (ignored by the Unicode fallback). Stops at the first `Err` of `f`.
    pub fn for_each<E>(
        &self,
        text: &str,
        proj: &Projection,
        group: usize,
        mut f: impl FnMut(Option<(usize, usize)>) -> Result<(), E>,
    ) -> Result<(), E> {
        match self {
            Matcher::Ascii(re) => {
                for caps in re.captures_iter(&proj.bytes) {
                    f(caps.get(group).map(|m| (proj.offset(m.start()), proj.offset(m.end()))))?;
                }
            }
            Matcher::Unicode(re) => {
                for caps in re.captures_iter(text) {
                    f(caps.get(group).map(|m| (m.start(), m.end())))?;
                }
            }
        }
        Ok(())
    }

    /// Whether the pattern matches somewhere in `text` (exclusions are anchored: full match).
    pub fn is_match(&self, text: &str, case_insensitive: bool) -> bool {
        match self {
            Matcher::Ascii(re) => re.is_match(&Projection::new(text, case_insensitive).bytes),
            Matcher::Unicode(re) => re.is_match(text),
        }
    }
}

pub struct Exclusion {
    #[allow(dead_code)] // ids nos testes e no diagnóstico
    pub id: String,
    pattern: String,
    compiled: OnceLock<Option<Matcher>>,
}

impl Exclusion {
    /// Full match (the pattern is anchored). `None` = the pattern does not compile (engine fails closed).
    pub fn is_match(&self, text: &str) -> Option<bool> {
        let re = self.compiled.get_or_init(|| Matcher::build(&self.pattern, false)).as_ref()?;
        Some(re.is_match(text, false))
    }

    /// Compiles it now (parallel warm-up).
    pub fn warm(&self) {
        let _ = self.compiled.get_or_init(|| Matcher::build(&self.pattern, false));
    }
}

pub struct Rule {
    pub id: String,
    #[allow(dead_code)] // usado nos testes
    pub kind: String,
    pub pattern: String,
    pub case_insensitive: bool,
    pub mask_group: String,
    pub marker_type: String,
    pub priority: u32,
    pub literals: Vec<String>,
    pub entropy_filter: bool,
    pub identifier_exclusions: bool,
    pub reference_exclusions: bool,
    compiled: OnceLock<Option<(Matcher, usize)>>,
    /// Accepted hits (diagnostics: id only, never the value).
    pub hits: AtomicU64,
}

impl Rule {
    /// The compiled matcher and the capture index of `mask_group`, compiled on first call (thread-safe).
    pub fn regex(&self) -> Option<&(Matcher, usize)> {
        self.compiled
            .get_or_init(|| {
                let m = Matcher::build(&self.pattern, self.case_insensitive)?;
                let idx = m.group_index(&self.mask_group)?;
                Some((m, idx))
            })
            .as_ref()
    }

    pub fn is_compiled(&self) -> bool {
        self.compiled.get().is_some()
    }

    /// Literal pre-filter over a text and its lower-cased form.
    pub fn triggered(&self, text: &str, lower: &str) -> bool {
        let hay = if self.case_insensitive { lower } else { text };
        self.literals.iter().any(|l| hay.contains(l.as_str()))
    }

    pub fn count_hit(&self) {
        self.hits.fetch_add(1, Ordering::Relaxed);
    }
}

pub struct Catalog {
    pub prefix: String,
    pub suffix: String,
    pub marker_types: Vec<String>,
    pub fail_marker_type: String,
    pub not_located_marker_type: String,
    pub views: Vec<View>,
    pub entropy: Entropy,
    pub identifier_exclusions: ExclusionList,
    pub reference_exclusions: ExclusionList,
    /// File order.
    pub rules: Vec<Rule>,
    /// Indices of `rules` by priority descending; ties keep the file order (stable sort).
    pub order: Vec<usize>,
}

impl Catalog {
    pub fn marker(&self, kind: &str) -> String {
        format!("{}{kind}{}", self.prefix, self.suffix)
    }

    /// `None` = an exclusion pattern failed to compile.
    pub fn identifier_excluded(&self, text: &str) -> Option<bool> {
        self.identifier_exclusions.any_match(text)
    }

    pub fn reference_excluded(&self, text: &str) -> Option<bool> {
        self.reference_exclusions.any_match(text)
    }
}

/// An exclusion list, checked in ONE pass by a `RegexSet` over the projection (each pattern alone only as the
/// fallback: a pattern that needs Unicode, or a set that does not build). A value is excluded when any pattern
/// fully matches it (they are anchored), so "any match of the set" is the same answer as the loop.
pub struct ExclusionList {
    pub items: Vec<Exclusion>,
    set: OnceLock<Option<regex::bytes::RegexSet>>,
}

impl ExclusionList {
    fn new(items: Vec<Exclusion>) -> ExclusionList {
        ExclusionList { items, set: OnceLock::new() }
    }

    fn set(&self) -> Option<&regex::bytes::RegexSet> {
        self.set
            .get_or_init(|| {
                if self.items.is_empty() || self.items.iter().any(|e| needs_unicode(&e.pattern)) {
                    return None;
                }
                regex::bytes::RegexSetBuilder::new(self.items.iter().map(|e| e.pattern.as_str()))
                    .unicode(false)
                    .size_limit(REGEX_SIZE_LIMIT)
                    .dfa_size_limit(DFA_SIZE_LIMIT)
                    .build()
                    .ok()
            })
            .as_ref()
    }

    /// `None` = a pattern failed to compile (the engine fails closed).
    pub fn any_match(&self, text: &str) -> Option<bool> {
        if let Some(set) = self.set() {
            return Some(set.is_match(&Projection::new(text, false).bytes));
        }
        for e in &self.items {
            if e.is_match(text)? {
                return Some(true);
            }
        }
        Some(false)
    }

    /// Compiles it now (parallel warm-up).
    pub fn warm(&self) {
        if self.set().is_none() {
            for e in &self.items {
                e.warm();
            }
        }
    }
}

// ----------------------------------------------------------------------------------------------------- parsing

type R<T> = Result<T, String>;

fn obj<'a>(v: &'a Value, what: &str) -> R<&'a Map<String, Value>> {
    v.as_object().ok_or_else(|| format!("{what}: esperado objeto"))
}
fn get<'a>(m: &'a Map<String, Value>, k: &str) -> R<&'a Value> {
    m.get(k).ok_or_else(|| format!("{k}: ausente"))
}
fn string(m: &Map<String, Value>, k: &str) -> R<String> {
    get(m, k)?.as_str().map(str::to_owned).ok_or_else(|| format!("{k}: esperado string"))
}
fn boolean(m: &Map<String, Value>, k: &str) -> R<bool> {
    get(m, k)?.as_bool().ok_or_else(|| format!("{k}: esperado booleano"))
}
fn uint(m: &Map<String, Value>, k: &str) -> R<u64> {
    get(m, k)?.as_u64().ok_or_else(|| format!("{k}: esperado inteiro"))
}
fn usize_of(m: &Map<String, Value>, k: &str) -> R<usize> {
    usize::try_from(uint(m, k)?).map_err(|_| format!("{k}: grande demais"))
}
fn strings(m: &Map<String, Value>, k: &str) -> R<Vec<String>> {
    get(m, k)?
        .as_array()
        .ok_or_else(|| format!("{k}: esperado array"))?
        .iter()
        .map(|v| v.as_str().map(str::to_owned).ok_or_else(|| format!("{k}: esperado string")))
        .collect()
}

fn exclusions(m: &Map<String, Value>, k: &str) -> R<Vec<Exclusion>> {
    get(m, k)?
        .as_array()
        .ok_or_else(|| format!("{k}: esperado array"))?
        .iter()
        .map(|e| {
            let e = obj(e, k)?;
            Ok(Exclusion { id: string(e, "id")?, pattern: string(e, "pattern")?, compiled: OnceLock::new() })
        })
        .collect()
}

fn view(v: &Value) -> R<View> {
    let m = obj(v, "views[]")?;
    Ok(match string(m, "id")?.as_str() {
        "raw" => View::Raw,
        "json_unescape" => View::JsonUnescape { depth: usize_of(m, "depth")?.min(3) },
        "clean" => {
            let strip = strings(m, "strip")?;
            let has = |s: &str| strip.iter().any(|x| x == s);
            let to_space = strings(m, "to_space")?
                .iter()
                .map(|s| {
                    s.get(2..)
                        .and_then(|h| u32::from_str_radix(h, 16).ok())
                        .and_then(char::from_u32)
                        .ok_or_else(|| format!("to_space: {s} inválido"))
                })
                .collect::<R<Vec<char>>>()?;
            View::Clean {
                ansi_csi: has("ansi_csi"),
                ansi_osc: has("ansi_osc"),
                zero_width: has("zero_width"),
                soft_hyphen: has("soft_hyphen"),
                to_space,
                nfkc: boolean(m, "nfkc")?,
                crlf_to_lf: boolean(m, "crlf_to_lf")?,
            }
        }
        "percent_decode" => {
            let ctx = strings(m, "contexts")?;
            let has = |s: &str| ctx.iter().any(|x| x == s);
            View::PercentDecode { url: has("url") || has("userinfo"), form: has("form") }
        }
        "base64" => View::Base64 {
            min_length: usize_of(m, "min_length")?,
            min_printable_permille: usize_of(m, "min_printable_permille")?,
            max_sequences: usize_of(m, "max_sequences")?,
            max_decoded_bytes: usize_of(m, "max_decoded_bytes")?,
            levels: usize_of(m, "levels")?.clamp(1, 2),
        },
        other => return Err(format!("visão desconhecida: {other}")),
    })
}

fn rule(v: &Value) -> R<Rule> {
    let m = obj(v, "rules[]")?;
    Ok(Rule {
        id: string(m, "id")?,
        kind: string(m, "kind")?,
        pattern: string(m, "pattern")?,
        case_insensitive: boolean(m, "case_insensitive")?,
        mask_group: string(m, "mask_group")?,
        marker_type: string(m, "marker_type")?,
        priority: u32::try_from(uint(m, "priority")?).map_err(|_| "priority".to_owned())?,
        literals: strings(m, "literals")?,
        entropy_filter: boolean(m, "entropy_filter")?,
        identifier_exclusions: boolean(m, "identifier_exclusions")?,
        reference_exclusions: boolean(m, "reference_exclusions")?,
        compiled: OnceLock::new(),
        hits: AtomicU64::new(0),
    })
}

pub fn parse(text: &str) -> R<Catalog> {
    let root: Value = serde_json::from_str(text).map_err(|e| format!("rules.json: {e}"))?;
    let m = obj(&root, "$")?;
    let marker = obj(get(m, "marker")?, "marker")?;
    let fail = obj(get(m, "fail_closed")?, "fail_closed")?;
    let entropy = obj(get(m, "entropy")?, "entropy")?;
    let views = get(m, "views")?.as_array().ok_or("views: esperado array")?.iter().map(view).collect::<R<Vec<_>>>()?;
    let rules = get(m, "rules")?.as_array().ok_or("rules: esperado array")?.iter().map(rule).collect::<R<Vec<_>>>()?;
    let mut order: Vec<usize> = (0..rules.len()).collect();
    order.sort_by_key(|&i| std::cmp::Reverse(rules.get(i).map_or(0, |r| r.priority)));
    Ok(Catalog {
        prefix: string(marker, "prefix")?,
        suffix: string(marker, "suffix")?,
        marker_types: strings(m, "marker_types")?,
        fail_marker_type: string(fail, "marker_type")?,
        not_located_marker_type: string(m, "not_located_marker_type")?,
        views,
        entropy: Entropy {
            min_length: usize_of(entropy, "min_length")?,
            min_millibits_per_char: uint(entropy, "min_millibits_per_char")?,
            continuation_line: boolean(entropy, "continuation_line")?,
        },
        identifier_exclusions: ExclusionList::new(exclusions(m, "identifier_exclusions")?),
        reference_exclusions: ExclusionList::new(exclusions(m, "reference_exclusions")?),
        rules,
        order,
    })
}
