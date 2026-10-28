//! The masking engine for one text (contract §6, threat model §4.13, SR-054–SR-060): a port of `pass` of
//! `packages/core/src/redact/engine.ts`, which is the reference in case of doubt (REC-06: same output byte for byte).
//!
//! `redact` = large `data:image/*` URIs omitted (SR-063), then PASSES until a fixed point (at most [`MAX_PASSES`]; a
//! text that still changes fails closed). One pass keeps ONE set of accepted spans in coordinates of the pass text
//! ([`Accepted`]; non-overlapping) and works rule-major, as the TS:
//! 1. markers already in the text (`[REDACTED:<type>]`) are accepted first (protected markers, SR-056): never
//!    rewritten, never grown, never replaced;
//! 2. the views are built from the pass text (raw, `json_unescape` ×depth, `clean`, `percent_decode`), each with
//!    its offset map back to it; views with the same text as an earlier one are dropped;
//! 3. known secrets (SR-060) are searched in every view (raw: in all their encodings), then — first pass of the
//!    final check of `redact_event` only — the values the walker masked;
//! 4. the rules by priority (descending, ties in file order); for each rule every view in order; in each view the
//!    literal (and length) pre-filter, then the non-overlapping leftmost-first matches; a match whose range in the
//!    pass text overlaps an accepted span is dropped with no new search inside it — unless every span it overlaps is
//!    a marker or of the same rule from another view; then the post-filters of the mask group (entropy, identifier
//!    and reference exclusions) and `accept`:
//!    - SEC-004b (1.1.3), value made only of markers: a match that overlaps only markers and has no free piece
//!      ([`only_kept`] excluded) masks nothing and is dropped (before the post-filters), but its end anchors a
//!      continuation line;
//!    - SEC-004b clip: a span that overlaps only markers is accepted as its free pieces (same type and rule);
//!    - growth: a span that covers spans of the same rule from other views replaces them (the token was split there);
//!    - absorption (1.1.4, CORR-04): a span found by a value search (known secret, walker value, propagation) never
//!      stops a longer one: any span that overlaps it absorbs it, and a value or whole-base64 span absorbs every
//!      non-marker span it overlaps; the union replaces them ([`Pass::absorb`]);
//!    - SEC-018 tail: a whole mask of a rule of kind `jwt` or `header` is extended at once over the following
//!      `[A-Za-z0-9+/=_.~-]` of the pass text, up to the first position already covered, and then past markers
//!      (SEC-004b: the tail characters after a marker that starts right there become one more span);
//! 5. continuation lines (SR-059 b) after the anchors of step 4, then after every detection, in the text of its view;
//! 6. SEC-005, the base64 sequences of the pass text that accepted spans do not cover WHOLE (1.1.4: a partly covered
//!    one is still decoded; see [`views::find_base64_sequences`]): the first `max_sequences` are decoded and rescanned
//!    (known secrets, then the rules by priority), a hit masks the whole sequence with the type of the hit (absorbing
//!    the spans inside it); a miss on a sequence longer than
//!    `max_decoded_bytes`, and every printable sequence after the `max_sequences`-th, is masked whole as
//!    `base64_nao_examinado`;
//! 7. every detected value with ≥ [`PROPAGATE_MIN_CHARS`] code points and ≤ [`MAX_PROPAGATED_UNITS`] UTF-16 units is
//!    searched again in every view (raw: in all its encodings) and masked wherever else it occurs; a value that took
//!    the token tail re-applies it at each occurrence;
//! 8. the accepted spans (markers excluded) are replaced by `[REDACTED:<type>]`.
//!
//! The final check of `redact_event` (`raw_only`, `jsonFinal` of the TS) uses the raw view only and fits every span
//! inside ONE string literal of the serialized JSON, widened to whole escape sequences ([`Layout::fit`]), so its
//! output is still valid JSON; a value (known secret, walker value, propagation) found over a number or
//! `true`/`false`/`null` fails closed (1.1.4: never a silent drop). The token tail stays inside the literal of its
//! span (1.1.4: it used to be switched off there).
//!
//! The pass is a pure function of its text (a marker of ours and a forged one are the same thing), which is what
//! makes `redact(redact(x)) == redact(x)` (SR-056). Rust-only: a view whose NFKC could not be mapped back locates a
//! value by its encodings in the pass text, and failing that the whole text becomes `[REDACTED:nao_localizado]`
//! (SR-054).

use crate::codec;
use crate::rules::{Catalog, Projection, View};
use crate::views::{self, Base64Cfg, CleanCfg, MapChain};
use std::borrow::Cow;
use std::cell::{OnceCell, RefCell};
use std::collections::{BTreeMap, HashSet};
use std::time::Instant;

/// Passes until the fixed point; the second pass normally only confirms the first.
pub const MAX_PASSES: usize = 6;
/// Minimum length (code points) of a value searched again across the text (`MIN_KNOWN_SECRET_LENGTH` of the TS).
pub const PROPAGATE_MIN_CHARS: usize = 12;
/// Longest value (UTF-16 units, as the TS `MAX_PROPAGATED_LENGTH`) that is propagated and collected: its encodings
/// cost O(n) each, and a token that long is caught again by its own rule (PEM, JWT) wherever it appears.
pub const MAX_PROPAGATED_UNITS: usize = 4096;
/// Marker type of a base64 sequence masked whole without a (complete) rescan (SEC-005).
pub const BASE64_UNEXAMINED_TYPE: &str = "base64_nao_examinado";
/// `data:image/*;base64,` URIs whose base64 body is longer than this (characters) become [`IMAGE_OMITTED`] (SR-063).
pub const MAX_INLINE_IMAGE_CHARS: usize = 16 * 1024;
pub const IMAGE_OMITTED: &str = "[IMAGEM_OMITIDA]";

/// Why the engine stopped (mapped to `FailReason` by the public API).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fail {
    Budget,
    Exception,
    /// Nesting beyond the walker limit (`too_large`, like the TS walker).
    TooLarge,
}

/// A secret registered at runtime (SR-060). Deliberately no `Debug`: the value never goes to a log.
pub struct Known {
    pub value: String,
    pub kind: String,
    /// A value masked by the walker (`extraKnown` of the TS): searched in the first pass of the final check only,
    /// and not looked for inside decoded base64.
    pub extra: bool,
}

pub struct Ctx<'a> {
    pub cat: &'a Catalog,
    pub known: &'a [Known],
    pub deadline: Option<Instant>,
    /// The final verification pass of `redact_event` (`jsonFinal` of the TS).
    pub raw_only: bool,
    /// Receives every propagated value (cross-field propagation of `redact_event`).
    pub collect: Option<&'a RefCell<Vec<String>>>,
}

impl Ctx<'_> {
    pub fn check(&self) -> Result<(), Fail> {
        match self.deadline {
            Some(d) if Instant::now() >= d => Err(Fail::Budget),
            _ => Ok(()),
        }
    }
}

/// Every `[REDACTED:<type>]` already in the text (type `[a-z0-9_]{1,40}`), leftmost-first, non-overlapping.
fn marker_spans(cat: &Catalog, text: &str) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut from = 0usize;
    while let Some(rel) = text.get(from..).and_then(|t| t.find(cat.prefix.as_str())) {
        let start = from + rel;
        let body = start + cat.prefix.len();
        let rest = text.get(body..).unwrap_or("");
        let n = rest.bytes().take(41).take_while(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_').count();
        if (1..=40).contains(&n) && rest.get(n..).is_some_and(|t| t.starts_with(cat.suffix.as_str())) {
            let end = body + n + cat.suffix.len();
            out.push((start, end));
            from = end;
        } else {
            from = start + 1;
        }
    }
    out
}

/// At most [`MAX_PROPAGATED_UNITS`] UTF-16 units (bytes ≥ units, so the count only runs on long values).
pub(crate) fn propagatable(v: &str) -> bool {
    v.len() <= MAX_PROPAGATED_UNITS || v.encode_utf16().count() <= MAX_PROPAGATED_UNITS
}

fn entropy_ok(cat: &Catalog, v: &str) -> bool {
    v.chars().count() >= cat.entropy.min_length && codec::shannon_millibits(v) >= cat.entropy.min_millibits_per_char
}

/// `[A-Za-z0-9+/=_-]`: a character of a continuation-line token (`TOKEN_CHAR` of the TS).
fn is_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'_' | b'-')
}

/// SEC-018 token tail: `[A-Za-z0-9+/=_.~-]` (`isTailCode` of the TS, the value class of the `header` rules).
fn is_tail_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'_' | b'.' | b'~' | b'-')
}

/// Continuation line after a detection ending at `end` of its view text (SR-059 b, step 5 of the TS): an optional
/// CR and a LF right after it, an indentation of 1–64 blanks, then a token of `[A-Za-z0-9+/=_-]` of
/// `entropy.min_length`–512 characters that ends the line (or the text).
fn continuation(cat: &Catalog, t: &[u8], end: usize) -> Option<(usize, usize)> {
    let mut p = end;
    if t.get(p) == Some(&b'\r') {
        p += 1;
    }
    if t.get(p) != Some(&b'\n') {
        return None;
    }
    p += 1;
    let indent = p;
    while p - indent < 64 && matches!(t.get(p), Some(b' ' | b'\t')) {
        p += 1;
    }
    if p == indent {
        return None;
    }
    let tok = p;
    while p < t.len() && p - tok <= 512 && t.get(p).copied().is_some_and(is_token_char) {
        p += 1;
    }
    let len = p - tok;
    if len < cat.entropy.min_length || len > 512 {
        return None;
    }
    if p < t.len() && !matches!(t.get(p), Some(b'\n' | b'\r')) {
        return None;
    }
    Some((tok, p))
}

fn floor_boundary(s: &str, mut i: usize) -> usize {
    i = i.min(s.len());
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

fn ceil_boundary(s: &str, mut i: usize) -> usize {
    i = i.min(s.len());
    while i < s.len() && !s.is_char_boundary(i) {
        i += 1;
    }
    i
}

/// The encodings of a value searched in the raw text (`encodingsOf` of the TS), in this order, deduplicated: raw,
/// JSON-escaped 1× and 2×, `encodeURIComponent` (upper- and lower-case hex) and, when ≥ 16 characters, the standard
/// and url base64 of the first `floor(n/3)·3` bytes (the position-stable part of any base64 of the value).
fn encodings_of(v: &str) -> Vec<String> {
    let j1 = codec::json_escape(v);
    let j2 = codec::json_escape(&j1);
    let pct = codec::percent_encode(v, false);
    let mut pct_lower = String::with_capacity(pct.len());
    let mut hex_left = 0u8;
    for c in pct.chars() {
        if c == '%' {
            hex_left = 2;
            pct_lower.push(c);
        } else if hex_left > 0 {
            hex_left -= 1;
            pct_lower.push(c.to_ascii_lowercase());
        } else {
            pct_lower.push(c);
        }
    }
    let bytes = v.as_bytes();
    let aligned = bytes.get(..bytes.len() - bytes.len() % 3).unwrap_or(&[]);
    let mut out: Vec<String> = Vec::with_capacity(7);
    let mut push = |e: String| {
        if !e.is_empty() && !out.contains(&e) {
            out.push(e);
        }
    };
    push(v.to_owned());
    push(j1);
    push(j2);
    push(pct);
    push(pct_lower);
    for url in [false, true] {
        let b = codec::base64_encode(aligned, url);
        if b.len() >= 16 {
            push(b);
        }
    }
    out
}

// -------------------------------------------------------------------------------------------- accepted spans

/// "View" of the protected markers that were already in the pass text (SEC-004b 1.1.3: one state only).
const MARKER_VIEW: usize = usize::MAX;

/// A protected marker (`isMarkerSpan` of the TS): the only spans a later match may overlap and still be clipped around.
fn is_marker(r: &Rec<'_>) -> bool {
    r.view == MARKER_VIEW
}

/// Only characters that are never a value (`onlyKept`/`KEPT_PIECE` of the TS 1.1.3): space, tab, CR, LF,
/// `,;.:)]}>'"` and `@`.
fn only_kept(t: &[u8], from: usize, to: usize) -> bool {
    t.get(from..to).unwrap_or(&[]).iter().all(|b| b" \t\r\n,;.:)]}>'\"@".contains(b))
}

#[derive(Debug, Clone, Copy)]
struct Rec<'a> {
    end: usize,
    kind: &'a str,
    /// Index in `Catalog::rules` of the rule that produced it (`None`: marker, known secret, continuation, base64,
    /// propagation).
    rule: Option<usize>,
    view: usize,
    /// Found by a value search (known secret, walker value, propagation): any span that overlaps it absorbs it (1.1.4).
    value: bool,
}

/// Where an accepted span comes from (`Origin` of the TS, 1.1.4, CORR-04). `Value` (known secret, walker value,
/// propagated value) and `Base64` (a whole decoded sequence) are secrets in their whole extent: such a span absorbs
/// the non-marker spans it overlaps. Any span absorbs the value spans it overlaps.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Origin {
    Rule,
    Value,
    Base64,
    Continuation,
}

/// Non-overlapping accepted spans of the pass text, keyed by start (`SpanSet` of the TS; every operation is
/// O(log n) plus the length it covers, so a pass stays linear).
#[derive(Default)]
struct Accepted<'a>(BTreeMap<usize, Rec<'a>>);

impl<'a> Accepted<'a> {
    fn overlaps(&self, s: usize, e: usize) -> bool {
        self.0.range(..e).next_back().is_some_and(|(_, r)| r.end > s)
    }

    /// Spans overlapping `[s, e)`, in order.
    fn overlapping(&self, s: usize, e: usize) -> Vec<(usize, Rec<'a>)> {
        let mut out: Vec<(usize, Rec<'a>)> =
            self.0.range(..e).rev().take_while(|(_, r)| r.end > s).map(|(k, r)| (*k, *r)).collect();
        out.reverse();
        out
    }

    fn add(&mut self, s: usize, rec: Rec<'a>) -> bool {
        if s >= rec.end || self.overlaps(s, rec.end) {
            return false;
        }
        self.0.insert(s, rec);
        true
    }

    /// Every position of `[s, e)` is covered by some span (`SpanSet.covers` of the TS).
    fn covers(&self, s: usize, e: usize) -> bool {
        let mut p = s;
        while p < e {
            match self.0.range(..=p).next_back() {
                Some((_, r)) if r.end > p => p = r.end,
                _ => return false,
            }
        }
        true
    }

    /// End of the run of tail positions (`ok`) from `from`, stopping before the first span that starts at or after
    /// `from` (spans do not overlap, so that is the first covered position).
    fn tail_end(&self, from: usize, ok: &impl Fn(usize) -> bool) -> usize {
        let bound = self.0.range(from..).next().map_or(usize::MAX, |(k, _)| *k);
        let mut to = from;
        while to < bound && ok(to) {
            to += 1;
        }
        to
    }

    /// SEC-018: grows the span that starts at `s` over the tail positions (`ok`), up to the first position already
    /// covered (`SpanSet.extend` of the TS).
    fn extend(&mut self, s: usize, ok: &impl Fn(usize) -> bool) {
        let Some(end) = self.0.get(&s).map(|r| r.end) else { return };
        let to = self.tail_end(end, ok);
        if let Some(r) = self.0.get_mut(&s) {
            r.end = to;
        }
    }

    fn replace(&mut self, old: &[(usize, Rec<'a>)], s: usize, rec: Rec<'a>) {
        for (k, _) in old {
            self.0.remove(k);
        }
        self.0.insert(s, rec);
    }
}

/// Final check of `redact_event`: for each byte of the serialized JSON, the id of the string literal it belongs to
/// (0 = outside any string, or a quote) and whether it continues an escape sequence (`jsonStringLayout` of the TS).
struct Layout {
    id: Vec<u32>,
    cont: Vec<bool>,
    /// Position of the closing quote of each literal (index = literal id; text length when unterminated).
    end: Vec<usize>,
}

/// JSON punctuation and blanks (`JSON_PUNCT` of the TS): what may sit between string literals without being a value.
fn is_json_punct(b: u8) -> bool {
    b"{}[],:\" \t\r\n".contains(&b)
}

impl Layout {
    fn new(text: &str) -> Layout {
        let b = text.as_bytes();
        let n = b.len();
        let mut id = vec![0u32; n + 1];
        let mut cont = vec![false; n + 1];
        let mut end = vec![0usize];
        let (mut current, mut next) = (0u32, 0u32);
        let mut i = 0usize;
        while let Some(&c) = b.get(i) {
            if current == 0 {
                if c == b'"' {
                    next = next.saturating_add(1);
                    current = next;
                    end.push(n);
                }
                i += 1;
                continue;
            }
            if c == b'"' {
                if let Some(x) = end.get_mut(current as usize) {
                    *x = i;
                }
                current = 0;
                i += 1;
                continue;
            }
            if let Some(x) = id.get_mut(i) {
                *x = current;
            }
            if c == b'\\' {
                let len = if b.get(i + 1) == Some(&b'u') { 5 } else { 1 };
                for k in 1..=len {
                    if i + k < n {
                        if let Some(x) = id.get_mut(i + k) {
                            *x = current;
                        }
                        if let Some(x) = cont.get_mut(i + k) {
                            *x = true;
                        }
                    }
                }
                i += len;
            }
            i += 1;
        }
        Layout { id, cont, end }
    }

    fn id_at(&self, i: usize) -> u32 {
        self.id.get(i).copied().unwrap_or(0)
    }

    fn cont_at(&self, i: usize) -> bool {
        self.cont.get(i).copied().unwrap_or(false)
    }

    /// `fitToLiteral` of the TS (1.1.4, CORR-04 item 3): fits `[s, e)` of the serialized JSON to its string literals
    /// so the output stays valid JSON, never by dropping a span in silence. Inside a literal: cut at the closing quote
    /// of that literal and widened to whole escape sequences at both ends. Outside any literal, with a position before
    /// the first literal reached that is not JSON punctuation or a blank (a number, `true`, `false`, `null`): a VALUE
    /// span (`value`: known secret, walker value, propagated value — an exact secret) cannot be masked in place →
    /// `Err` (the event fails closed); a rule, base64 or continuation span there is an artifact of the serialization
    /// (a pattern that ran across `","` into the next field) → dropped (`Ok(None)`), as before. Punctuation only → the
    /// span starts at the first literal it reaches, or is dropped when it reaches none.
    fn fit(&self, text: &[u8], s: usize, e: usize, value: bool) -> Result<Option<(usize, usize)>, Fail> {
        let mut a = s;
        while a < e && self.id_at(a) == 0 {
            if !text.get(a).copied().is_some_and(is_json_punct) {
                return if value { Err(Fail::Exception) } else { Ok(None) };
            }
            a += 1;
        }
        if a >= e {
            return Ok(None);
        }
        let lit = self.id_at(a) as usize;
        while a > 0 && self.cont_at(a) {
            a -= 1;
        }
        let mut b = e.min(self.end.get(lit).copied().unwrap_or(text.len()));
        while b < text.len() && self.cont_at(b) {
            b += 1;
        }
        Ok(Some((a, b)))
    }
}

/// Token-tail positions after a span that starts at `from` (SEC-018, `tailFrom` of the TS): `[A-Za-z0-9+/=_.~-]`;
/// in the final JSON pass (1.1.4) only inside the string literal of that span and never inside an escape sequence
/// (the tail used to be switched off there, which left the end of a long token in clear).
fn tail_pred<'t>(text: &'t [u8], layout: Option<&'t Layout>, from: usize) -> impl Fn(usize) -> bool + 't {
    let lit = layout.map(|l| l.id_at(from));
    move |at| {
        text.get(at).copied().is_some_and(is_tail_char)
            && layout.zip(lit).is_none_or(|(l, id)| l.id_at(at) == id && !l.cont_at(at))
    }
}

// ---------------------------------------------------------------------------------------------------- views

/// One view of the pass text, with the lazily built lower-cased text and projections the rules need.
struct ViewText<'t> {
    text: Cow<'t, str>,
    /// Map back to the pass text; `None` = the pass text itself.
    chain: Option<MapChain>,
    lower: OnceCell<String>,
    proj_cs: OnceCell<Projection>,
    proj_ci: OnceCell<Projection>,
}

impl<'t> ViewText<'t> {
    fn new(text: Cow<'t, str>, chain: Option<MapChain>) -> Self {
        ViewText { text, chain, lower: OnceCell::new(), proj_cs: OnceCell::new(), proj_ci: OnceCell::new() }
    }

    fn lower(&self) -> &str {
        self.lower.get_or_init(|| self.text.to_lowercase())
    }

    fn proj(&self, case_insensitive: bool) -> &Projection {
        let cell = if case_insensitive { &self.proj_ci } else { &self.proj_cs };
        cell.get_or_init(|| Projection::new(&self.text, case_insensitive))
    }
}

/// The views of the pass text (raw first) and the base64 settings. Views whose text equals an earlier one are
/// dropped (identical texts give identical detections, as `buildViews` of the TS).
fn build_views<'t>(cat: &Catalog, cur: &'t str, raw_only: bool) -> (Vec<ViewText<'t>>, Option<Base64Cfg>) {
    let mut out: Vec<ViewText<'t>> = vec![ViewText::new(Cow::Borrowed(cur), None)];
    let mut b64 = None;
    let push = |out: &mut Vec<ViewText<'t>>, text: String, chain: MapChain| {
        if !out.iter().any(|v| *v.text == *text) {
            out.push(ViewText::new(Cow::Owned(text), Some(chain)));
        }
    };
    for view in &cat.views {
        match view {
            View::Base64 { min_length, min_printable_permille, max_sequences, max_decoded_bytes } => {
                b64 = Some(Base64Cfg {
                    min_length: *min_length,
                    min_printable_permille: *min_printable_permille,
                    max_sequences: *max_sequences,
                    max_decoded_bytes: *max_decoded_bytes,
                });
            }
            _ if raw_only => {}
            View::Raw => {}
            View::JsonUnescape { depth } => {
                let mut chain = MapChain::default();
                let mut text = cur.to_owned();
                for _ in 0..*depth {
                    if !text.contains('\\') {
                        break;
                    }
                    let (next, map) = views::json_unescape(&text);
                    if next == text {
                        break;
                    }
                    chain.0.push(Some(map));
                    push(&mut out, next.clone(), chain.clone());
                    text = next;
                }
            }
            View::Clean { ansi_csi, ansi_osc, zero_width, soft_hyphen, to_space, nfkc, crlf_to_lf } => {
                let cfg = CleanCfg {
                    ansi_csi: *ansi_csi,
                    ansi_osc: *ansi_osc,
                    zero_width: *zero_width,
                    soft_hyphen: *soft_hyphen,
                    to_space,
                    nfkc: *nfkc,
                    crlf_to_lf: *crlf_to_lf,
                };
                let (text, chain) = views::clean(cur, &cfg);
                if text != cur {
                    push(&mut out, text, chain);
                }
            }
            View::PercentDecode { url, form } => {
                let mut variants: Vec<bool> = Vec::new();
                if *url && cur.contains('%') {
                    variants.push(false);
                }
                if *form && (cur.contains('+') || cur.contains('%')) {
                    variants.push(true);
                }
                for form in variants {
                    let (text, map) = views::percent_decode(cur, form);
                    if text != cur {
                        push(&mut out, text, MapChain(vec![Some(map)]));
                    }
                }
            }
        }
    }
    (out, b64)
}

// ------------------------------------------------------------------------------------------------------ pass

#[derive(Debug, Clone, Copy)]
struct Det<'a> {
    view: usize,
    start: usize,
    end: usize,
    kind: &'a str,
    /// The span took the token tail: its propagated occurrences take it too.
    tail: bool,
}

/// What [`Pass::accept_range`] did with a span.
enum Outcome {
    Rejected,
    /// Accepted as one span, which starts at this position (an absorbing union may start before the range).
    Whole(usize),
    /// Only its free pieces around markers were accepted (SEC-004b).
    Clipped,
}

/// Early exit of a regex scan.
enum Stop {
    Found,
    Fail(Fail),
}

struct Pass<'p, 'a> {
    ctx: &'p Ctx<'a>,
    cur: &'p str,
    views: &'p [ViewText<'p>],
    layout: Option<Layout>,
    accepted: Accepted<'a>,
    dets: Vec<Det<'a>>,
    /// SEC-004b: ends of the rule matches whose value was only markers (continuation lines are looked for after them).
    anchors: Vec<Det<'a>>,
    unlocated: bool,
}

impl<'p, 'a> Pass<'p, 'a> {
    /// Range in the pass text of `[s, e)` of view `vi`; `None` = the view has no exact map.
    fn map(&self, vi: usize, s: usize, e: usize) -> Option<(usize, usize)> {
        let view = self.views.get(vi)?;
        match &view.chain {
            None => Some((s, e)),
            Some(chain) => chain.span(s, e).map(|(a, b)| (floor_boundary(self.cur, a), ceil_boundary(self.cur, b))),
        }
    }

    /// `freePieces` of the TS: the pieces of `[a, b)` left by `markers` (overlapping it, in order), without the
    /// pieces made only of kept characters ([`only_kept`]).
    fn free_pieces(&self, a: usize, b: usize, markers: &[(usize, Rec<'a>)]) -> Vec<(usize, usize)> {
        let t = self.cur.as_bytes();
        let mut out = Vec::new();
        let mut piece = |from: usize, to: usize| {
            if to > from && !only_kept(t, from, to) {
                out.push((from, to));
            }
        };
        let mut at = a;
        for (ms, m) in markers {
            piece(at, (*ms).min(b));
            at = at.max(m.end);
        }
        piece(at, b);
        out
    }

    /// `free` of the TS, checked before the post-filters (a match dropped anyway skips the exclusion regexes): the
    /// match goes on when its range overlaps nothing; or only markers, with part of it still a value (it will be
    /// clipped); or only markers and spans of the same rule from other views (it may grow over them). SEC-004b,
    /// marker-only value: when it overlaps only markers and nothing else of it is a value (`free_pieces` empty), the
    /// rule takes the markers as its whole value. Nothing is masked and the match is dropped, but it never shields
    /// anything (the markers do not change); its end anchors a continuation line (step 5).
    fn free(&mut self, vi: usize, s: usize, e: usize, ri: usize, kind: &'a str) -> bool {
        let Some((a, b)) = self.map(vi, s, e) else { return true };
        if a >= b || !self.accepted.overlaps(a, b) {
            return true;
        }
        let old = self.accepted.overlapping(a, b);
        if old.iter().all(|(_, o)| is_marker(o)) {
            if self.free_pieces(a, b, &old).is_empty() {
                self.anchors.push(Det { view: vi, start: s, end: e, kind, tail: false });
                return false;
            }
            return true;
        }
        // Same-rule overlap from another view, or value spans (1.1.4): `accept_range` decides whether it grows over
        // or absorbs them.
        old.iter().all(|(_, o)| is_marker(o) || o.value || (o.rule == Some(ri) && o.view != vi))
    }

    /// `absorb` of the TS (1.1.4, CORR-04 items 1 and 2): `[a, b)` overlaps the non-marker spans `old`. A span from a
    /// value search or a whole base64 sequence absorbs them; any span absorbs value spans. The union of all of them
    /// replaces them, so a short value accepted first never leaves the rest of a longer secret that contains it (or
    /// overlaps it) in clear. The union takes the type, rule and view of the new span when it covers every old span,
    /// else those of the first old span; it is a value span only if all its pieces are. A span that adds no position
    /// is dropped as before. `None` = rejected; `Some(start)` = start of the union.
    fn absorb(&mut self, a: usize, b: usize, rec: Rec<'a>, old: &[(usize, Rec<'a>)], origin: Origin) -> Option<usize> {
        let (&(first_start, first), &(_, last)) = (old.first()?, old.last()?);
        if old.iter().any(|(_, o)| is_marker(o)) {
            return None;
        }
        let absorbing = matches!(origin, Origin::Value | Origin::Base64);
        if !absorbing && !old.iter().all(|(_, o)| o.value) {
            return None;
        }
        if self.accepted.covers(a, b) {
            return None;
        }
        let covers = old.iter().all(|(os, o)| *os >= a && o.end <= b);
        let label = if covers { rec } else { first };
        let start = a.min(first_start);
        let union = Rec {
            end: b.max(last.end),
            kind: label.kind,
            rule: label.rule,
            view: label.view,
            value: rec.value && old.iter().all(|(_, o)| o.value),
        };
        self.accepted.replace(old, start, union);
        Some(start)
    }

    /// Adds `[a, b)` (pass-text coordinates; in the final JSON pass first fitted to the string literals, [`Layout::fit`]).
    /// It overlaps only markers → its free pieces are accepted on their own (`clipAroundMarkers`, SEC-004b); it overlaps
    /// only spans of the same rule from other views that it covers → it replaces them (`grows`); it may absorb what it
    /// overlaps → the union replaces them ([`Pass::absorb`]); anything else → rejected.
    fn accept_range(
        &mut self,
        vi: usize,
        a: usize,
        b: usize,
        kind: &'a str,
        rule: Option<usize>,
        origin: Origin,
    ) -> Result<Outcome, Fail> {
        let (a, b) = match &self.layout {
            Some(l) => match l.fit(self.cur.as_bytes(), a, b, origin == Origin::Value)? {
                Some(r) => r,
                None => return Ok(Outcome::Rejected),
            },
            None => (a, b),
        };
        let rec = Rec { end: b, kind, rule, view: vi, value: origin == Origin::Value };
        if self.accepted.add(a, rec) {
            return Ok(Outcome::Whole(a));
        }
        if a >= b {
            return Ok(Outcome::Rejected);
        }
        let old = self.accepted.overlapping(a, b);
        if !old.is_empty() && old.iter().all(|(_, o)| is_marker(o)) {
            let mut added = false;
            for (from, to) in self.free_pieces(a, b, &old) {
                if self.accepted.add(from, Rec { end: to, ..rec }) {
                    added = true;
                    self.dets.push(Det { view: 0, start: from, end: to, kind, tail: false });
                }
            }
            return Ok(if added { Outcome::Clipped } else { Outcome::Rejected });
        }
        // The same rule found, in another view, a larger occurrence of a token it had masked in part (a token split
        // by an invisible character or an escape): the union is the real extent of the token.
        let grows = rule.is_some()
            && !old.is_empty()
            && old.iter().all(|(os, o)| o.rule == rule && o.view != vi && *os >= a && o.end <= b);
        if grows {
            self.accepted.replace(&old, a, rec);
            return Ok(Outcome::Whole(a));
        }
        Ok(self.absorb(a, b, rec, &old, origin).map_or(Outcome::Rejected, Outcome::Whole))
    }

    /// SEC-004b `tailPastMarkers`: a marker right at the end of the tail does not stop it. The tail characters after
    /// the marker become one more span (same type and rule; the marker stays) and the tail goes on; markers glued to
    /// each other are crossed one by one; a piece made only of kept characters (in practice a final `.`) stays
    /// unmasked and ends the tail unless another marker starts right after it.
    fn tail_past_markers(&mut self, s: usize) {
        let Some(span) = self.accepted.0.get(&s).copied() else { return };
        let cur: &'p str = self.cur;
        let text = cur.as_bytes();
        let ok = tail_pred(text, self.layout.as_ref(), s);
        let mut end = span.end;
        loop {
            let Some(m) = self.accepted.0.get(&end).copied() else { return };
            if !is_marker(&m) {
                return;
            }
            let to = self.accepted.tail_end(m.end, &ok);
            if to == m.end {
                end = m.end;
                continue;
            }
            if only_kept(text, m.end, to) {
                if !self.accepted.0.get(&to).is_some_and(is_marker) {
                    return;
                }
                end = to;
                continue;
            }
            if !self.accepted.add(m.end, Rec { end: to, ..span }) {
                return;
            }
            self.dets.push(Det { view: 0, start: m.end, end: to, kind: span.kind, tail: false });
            end = to;
        }
    }

    /// `accept` of the TS: maps `[s, e)` of view `vi` to the pass text and accepts it; a whole span takes the token
    /// tail when `tail` (SEC-018; then past free markers, SEC-004b) and is recorded as a detection (the matched
    /// value, without the tail: propagation searches it and re-applies the tail).
    #[allow(clippy::too_many_arguments)]
    fn accept(
        &mut self,
        vi: usize,
        s: usize,
        e: usize,
        kind: &'a str,
        rule: Option<usize>,
        tail: bool,
        origin: Origin,
    ) -> Result<bool, Fail> {
        let ranges: Vec<(usize, usize)> = match self.map(vi, s, e) {
            Some((a, b)) if a < b => vec![(a, b)],
            Some(_) => return Ok(false),
            None => {
                // Rust-only: NFKC view without an exact map → the value in its encodings in the pass text.
                let value = self.views.get(vi).and_then(|v| v.text.get(s..e)).unwrap_or("");
                let mut found = Vec::new();
                for enc in encodings_of(value) {
                    found.extend(self.cur.match_indices(enc.as_str()).map(|(pos, m)| (pos, pos + m.len())));
                }
                if found.is_empty() {
                    self.unlocated = true;
                }
                found
            }
        };
        let mut ok = false;
        let mut recorded = false;
        for (a, b) in ranges {
            match self.accept_range(vi, a, b, kind, rule, origin)? {
                Outcome::Rejected => {}
                Outcome::Clipped => ok = true,
                Outcome::Whole(start) => {
                    ok = true;
                    if tail {
                        let cur: &'p str = self.cur;
                        let more = tail_pred(cur.as_bytes(), self.layout.as_ref(), start);
                        self.accepted.extend(start, &more);
                    }
                    if !recorded {
                        self.dets.push(Det { view: vi, start: s, end: e, kind, tail });
                        recorded = true;
                    }
                    if tail {
                        self.tail_past_markers(start);
                    }
                }
            }
        }
        Ok(ok)
    }

    /// `searchValue` of the TS: every occurrence of `value` in every view (raw view: in all its encodings).
    fn search_value(&mut self, value: &str, kind: &'a str, tail: bool) -> Result<(), Fail> {
        self.ctx.check()?;
        let forms = encodings_of(value);
        let views = self.views;
        for (vi, view) in views.iter().enumerate() {
            let list: Vec<&str> = if vi == 0 { forms.iter().map(String::as_str).collect() } else { vec![value] };
            for form in list {
                for (at, m) in view.text.match_indices(form) {
                    self.accept(vi, at, at + m.len(), kind, None, tail, Origin::Value)?;
                }
            }
        }
        Ok(())
    }

    /// Step 4: the rules by priority, each over every view.
    fn rules(&mut self) -> Result<(), Fail> {
        let ctx = self.ctx;
        let cat = ctx.cat;
        let views = self.views;
        for &ri in &cat.order {
            ctx.check()?;
            let Some(rule) = cat.rules.get(ri) else { continue };
            for (vi, view) in views.iter().enumerate() {
                let low: &str = if rule.case_insensitive { view.lower() } else { &view.text };
                if !rule.may_match(&view.text, low) {
                    continue;
                }
                let (re, group) = rule.regex().ok_or(Fail::Exception)?;
                let proj = view.proj(rule.case_insensitive);
                let mut n = 0usize;
                re.for_each(&view.text, proj, *group, |span| {
                    n += 1;
                    if n.is_multiple_of(64) {
                        ctx.check()?;
                    }
                    let Some((s, e)) = span else { return Ok(()) };
                    if s >= e || !self.free(vi, s, e, ri, &rule.marker_type) {
                        return Ok(());
                    }
                    let Some(v) = view.text.get(s..e) else { return Err(Fail::Exception) };
                    if (rule.entropy_filter && !entropy_ok(cat, v))
                        || (rule.identifier_exclusions && cat.identifier_excluded(v).ok_or(Fail::Exception)?)
                        || (rule.reference_exclusions && cat.reference_excluded(v).ok_or(Fail::Exception)?)
                    {
                        return Ok(());
                    }
                    if self.accept(vi, s, e, &rule.marker_type, Some(ri), rule.tail, Origin::Rule)? {
                        rule.count_hit();
                    }
                    Ok(())
                })?;
            }
        }
        Ok(())
    }

    /// Continuation line after one detection (`continueAfter` of the TS).
    fn continue_after(&mut self, d: Det<'a>) -> Result<(), Fail> {
        let cat = self.ctx.cat;
        let Some(view) = self.views.get(d.view) else { return Ok(()) };
        let Some((s, e)) = continuation(cat, view.text.as_bytes(), d.end) else { return Ok(()) };
        let token = view.text.get(s..e).unwrap_or("");
        if codec::shannon_millibits(token) < cat.entropy.min_millibits_per_char
            || cat.identifier_excluded(token).ok_or(Fail::Exception)?
            || cat.reference_excluded(token).ok_or(Fail::Exception)?
        {
            return Ok(());
        }
        self.accept(d.view, s, e, d.kind, None, false, Origin::Continuation)?;
        Ok(())
    }

    /// Step 5: continuation lines after the anchors (SEC-004b: a value made only of markers is followed like the value
    /// it stands for), then after every detection (that list grows while it is walked).
    fn continuations(&mut self) -> Result<(), Fail> {
        let mut i = 0usize;
        while let Some(d) = self.anchors.get(i).copied() {
            i += 1;
            self.continue_after(d)?;
        }
        let mut i = 0usize;
        while let Some(d) = self.dets.get(i).copied() {
            i += 1;
            self.continue_after(d)?;
        }
        Ok(())
    }

    /// Type and rule of the best hit inside a decoded base64 text: a known secret, else the first rule by priority
    /// with a match that passes its post-filters (`ruleMatches(rule, inner).length > 0` of the TS).
    fn base64_hit(&self, decoded: &str) -> Result<Option<(&'a str, Option<usize>)>, Fail> {
        let ctx = self.ctx;
        let cat = ctx.cat;
        for k in ctx.known.iter().filter(|k| !k.extra) {
            if decoded.contains(k.value.as_str()) {
                return Ok(Some((k.kind.as_str(), None)));
            }
        }
        let view = ViewText::new(Cow::Borrowed(decoded), None);
        for &ri in &cat.order {
            ctx.check()?;
            let Some(rule) = cat.rules.get(ri) else { continue };
            let low: &str = if rule.case_insensitive { view.lower() } else { decoded };
            if !rule.may_match(decoded, low) {
                continue;
            }
            let (re, group) = rule.regex().ok_or(Fail::Exception)?;
            let scan = re.for_each(decoded, view.proj(rule.case_insensitive), *group, |span| {
                let Some((s, e)) = span else { return Ok(()) };
                let Some(v) = decoded.get(s..e) else { return Err(Stop::Fail(Fail::Exception)) };
                let excluded = |r: Option<bool>| r.ok_or(Stop::Fail(Fail::Exception));
                if v.is_empty()
                    || (rule.entropy_filter && !entropy_ok(cat, v))
                    || (rule.identifier_exclusions && excluded(cat.identifier_excluded(v))?)
                    || (rule.reference_exclusions && excluded(cat.reference_excluded(v))?)
                {
                    return Ok(());
                }
                Err(Stop::Found)
            });
            match scan {
                Ok(()) => {}
                Err(Stop::Found) => return Ok(Some((rule.marker_type.as_str(), Some(ri)))),
                Err(Stop::Fail(f)) => return Err(f),
            }
        }
        Ok(None)
    }

    /// Step 6 (SEC-005): the base64 sequences of the pass text not covered yet.
    fn base64(&mut self, cfg: &Base64Cfg) -> Result<(), Fail> {
        let cat = self.ctx.cat;
        self.ctx.check()?;
        let unexamined: &'a str = cat
            .marker_types
            .iter()
            .find(|t| t.as_str() == BASE64_UNEXAMINED_TYPE)
            .map_or(cat.fail_marker_type.as_str(), String::as_str);
        let accepted = &self.accepted;
        let seqs = views::find_base64_sequences(self.cur, cfg, |s, e| accepted.covers(s, e));
        for seq in seqs {
            self.ctx.check()?;
            if !seq.examined {
                self.accept(0, seq.start, seq.end, unexamined, None, false, Origin::Base64)?;
                continue;
            }
            match self.base64_hit(&seq.decoded)? {
                Some((kind, rule)) => {
                    if self.accept(0, seq.start, seq.end, kind, None, false, Origin::Base64)?
                        && let Some(r) = rule.and_then(|ri| cat.rules.get(ri))
                    {
                        r.count_hit();
                    }
                }
                None if seq.truncated => {
                    self.accept(0, seq.start, seq.end, unexamined, None, false, Origin::Base64)?;
                }
                None => {}
            }
        }
        Ok(())
    }

    /// Step 7: every detected value searched again across the views.
    fn propagate(&mut self) -> Result<(), Fail> {
        let views = self.views;
        let mut seen: HashSet<&str> = HashSet::new();
        let mut values: Vec<(&str, &'a str, bool)> = Vec::new();
        for d in &self.dets {
            let Some(v) = views.get(d.view).and_then(|view| view.text.get(d.start..d.end)) else { continue };
            if !propagatable(v) {
                continue;
            }
            if v.chars().count() >= PROPAGATE_MIN_CHARS && seen.insert(v) {
                values.push((v, d.kind, d.tail));
            }
        }
        for (v, kind, tail) in values {
            if let Some(c) = self.ctx.collect {
                let mut c = c.borrow_mut();
                if !c.iter().any(|x| x == v) {
                    c.push(v.to_owned());
                }
            }
            self.search_value(v, kind, tail)?;
        }
        Ok(())
    }

    /// Step 8: the accepted spans (markers excluded) replaced by markers; `None` = nothing to replace.
    fn output(&self) -> Option<String> {
        let cat = self.ctx.cat;
        let mut out = String::with_capacity(self.cur.len());
        let mut last = 0usize;
        let mut changed = false;
        for (&s, r) in &self.accepted.0 {
            if is_marker(r) {
                continue;
            }
            out.push_str(self.cur.get(last..s).unwrap_or(""));
            out.push_str(&cat.marker(r.kind));
            last = r.end;
            changed = true;
        }
        if !changed {
            return None;
        }
        out.push_str(self.cur.get(last..).unwrap_or(""));
        Some(out)
    }
}

enum PassOut {
    Text(String),
    NotLocated,
}

fn one_pass(ctx: &Ctx<'_>, cur: &str, first: bool) -> Result<PassOut, Fail> {
    let cat = ctx.cat;
    let (views, b64) = build_views(cat, cur, ctx.raw_only);
    let mut pass = Pass {
        ctx,
        cur,
        views: &views,
        layout: ctx.raw_only.then(|| Layout::new(cur)),
        accepted: Accepted::default(),
        dets: Vec::new(),
        anchors: Vec::new(),
        unlocated: false,
    };
    // 1. markers already present
    for (s, e) in marker_spans(cat, cur) {
        pass.accepted.add(s, Rec { end: e, kind: "", rule: None, view: MARKER_VIEW, value: false });
    }
    // 3. known secrets; the walker's values in the first pass of the final check
    for k in ctx.known.iter().filter(|k| !k.extra) {
        pass.search_value(&k.value, &k.kind, false)?;
    }
    if first {
        for k in ctx.known.iter().filter(|k| k.extra) {
            pass.search_value(&k.value, &k.kind, false)?;
        }
    }
    // 4. rules × views, 5. continuation lines, 6. base64, 7. propagation
    pass.rules()?;
    if cat.entropy.continuation_line {
        pass.continuations()?;
    }
    if let Some(cfg) = b64 {
        pass.base64(&cfg)?;
    }
    pass.propagate()?;
    if pass.unlocated {
        return Ok(PassOut::NotLocated);
    }
    Ok(PassOut::Text(pass.output().unwrap_or_else(|| cur.to_owned())))
}

/// `data:image/<subtype>;base64,<body>` with a body longer than [`MAX_INLINE_IMAGE_CHARS`] → [`IMAGE_OMITTED`]
/// (SR-063, `omitInlineImages` of the TS).
fn omit_large_images(text: &str) -> Option<String> {
    const HEAD: &str = "data:image/";
    if !text.contains(HEAD) {
        return None;
    }
    let b = text.as_bytes();
    let mut spans: Vec<(usize, usize)> = Vec::new();
    let mut from = 0usize;
    while let Some(rel) = text.get(from..).and_then(|t| t.find(HEAD)) {
        let start = from + rel;
        let mut i = start + HEAD.len();
        let sub = i;
        while i - sub < 64 && b.get(i).is_some_and(|c| c.is_ascii_alphanumeric() || b".+-".contains(c)) {
            i += 1;
        }
        let ok = i > sub && text.get(i..).is_some_and(|t| t.starts_with(";base64,"));
        if !ok {
            from = start + 1;
            continue;
        }
        i += ";base64,".len();
        let body = i;
        while b.get(i).is_some_and(|c| c.is_ascii_alphanumeric() || b"+/=".contains(c)) {
            i += 1;
        }
        if i - body > MAX_INLINE_IMAGE_CHARS {
            spans.push((start, i));
        }
        from = i;
    }
    if spans.is_empty() {
        return None;
    }
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for (s, e) in spans {
        out.push_str(text.get(last..s).unwrap_or(""));
        out.push_str(IMAGE_OMITTED);
        last = e;
    }
    out.push_str(text.get(last..).unwrap_or(""));
    Some(out)
}

/// Masks one text. Never returns the input on error: the caller fails closed.
pub fn redact(ctx: &Ctx<'_>, input: &str) -> Result<String, Fail> {
    ctx.check()?;
    let mut cur = omit_large_images(input).unwrap_or_else(|| input.to_owned());
    for i in 0..MAX_PASSES {
        match one_pass(ctx, &cur, i == 0)? {
            PassOut::NotLocated => return Ok(ctx.cat.marker(&ctx.cat.not_located_marker_type)),
            PassOut::Text(next) => {
                if next == cur {
                    return Ok(next);
                }
                cur = next;
            }
        }
    }
    // Same reason as the TS engine for a text that never reaches a fixed point.
    Err(Fail::Budget)
}

// ---------------------------------------------------------------------------------------- single rule (vectors)

/// Replaces non-overlapping `[s, e)` spans (in order of start) by the markers of their types.
fn replace_spans(cat: &Catalog, text: &str, spans: &[(usize, usize, &str)]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0usize;
    for &(s, e, kind) in spans {
        if s < last {
            continue;
        }
        out.push_str(text.get(last..s).unwrap_or(""));
        out.push_str(&cat.marker(kind));
        last = e;
    }
    out.push_str(text.get(last..).unwrap_or(""));
    out
}

/// Applies ONE rule alone over a raw text, like `applyRule` of `redact-rules.test.ts` (rule vectors).
/// Returns the output and the masked substrings, in order.
pub fn apply_single_rule(cat: &Catalog, rule_index: usize, input: &str) -> Result<(String, Vec<String>), Fail> {
    let rule = cat.rules.get(rule_index).ok_or(Fail::Exception)?;
    let lower = input.to_lowercase();
    if !rule.may_match(input, &lower) {
        return Ok((input.to_owned(), Vec::new()));
    }
    let (re, group) = rule.regex().ok_or(Fail::Exception)?;
    let proj = Projection::new(input, rule.case_insensitive);
    let mut spans: Vec<(usize, usize, &str)> = Vec::new();
    re.for_each(input, &proj, *group, |span| {
        let Some((s, e)) = span else { return Ok(()) };
        let Some(v) = input.get(s..e) else { return Err(Fail::Exception) };
        if v.is_empty()
            || (rule.entropy_filter && !entropy_ok(cat, v))
            || (rule.identifier_exclusions && cat.identifier_excluded(v).ok_or(Fail::Exception)?)
            || (rule.reference_exclusions && cat.reference_excluded(v).ok_or(Fail::Exception)?)
        {
            return Ok(());
        }
        spans.push((s, e, rule.marker_type.as_str()));
        Ok(())
    })?;
    let masked = spans.iter().map(|&(s, e, _)| input.get(s..e).unwrap_or("").to_owned()).collect();
    Ok((replace_spans(cat, input, &spans), masked))
}
