//! The masking engine for one text (contract §6, threat model §4.13, SR-054–SR-060).
//!
//! `redact` = pre-steps (large `data:image/*` URIs, known secrets in every encoding) followed by PASSES until a fixed
//! point (at most [`MAX_PASSES`]; a text that still changes fails closed). One pass walks the views in file order;
//! for each view:
//! 1. the view text is built from the pass input (every view sees the same text) with its offset map;
//! 2. [`detect`] runs on it: markers already present are pre-accepted spans (so a marker is never matched again,
//!    SR-056), then known secrets, then the rules by priority (descending, ties in file order) whose literal occurs in
//!    the view, each with non-overlapping leftmost-first matches and the post-filters of its mask group (entropy,
//!    identifier and reference exclusions); a match whose mask group overlaps an accepted span is dropped, with no new
//!    search inside it; then the continuation lines (SR-059 b);
//! 3. every accepted span is located in the pass input through the map (exact) — base64: the whole blob — or, when
//!    the view has no exact map (NFKC that cannot be mapped), by searching the value's encodings; not found anywhere
//!    → the whole text becomes `[REDACTED:nao_localizado]` (SR-054);
//! 4. each accepted value (≥ [`PROPAGATE_MIN_CHARS`]) is also replaced wherever it occurs raw, JSON-escaped 1× and 2×
//!    or percent-encoded ("em todas as codificações");
//! 5. after ALL views: the spans of every view (all in pass-input coordinates) are resolved by priority — highest
//!    first, ties in collection order (views in file order, then propagation); a span that overlaps one already kept
//!    is dropped (contract §6 step 3, applied across views as the TS engine does) — and replaced by
//!    `[REDACTED:<marker_type>]`. Resolving once (instead of after each view) keeps a low-priority rule of an early
//!    view from masking half of a token that a higher-priority rule only sees whole in a later view (corpus P-093).

use crate::codec;
use crate::rules::{Catalog, Projection, View};
use crate::views::{self, CleanCfg, MapChain};
use std::cell::{OnceCell, RefCell};
use std::collections::{BTreeMap, HashSet};
use std::time::Instant;

/// Passes until the fixed point; the second pass normally only confirms the first.
pub const MAX_PASSES: usize = 6;
/// Minimum length (characters) of a value searched in its other encodings across the text.
pub const PROPAGATE_MIN_CHARS: usize = 12;
/// Priority of the known-secret pseudo-rule (above every rule: the schema caps priorities at 1000).
const KNOWN_PRIORITY: u32 = 1001;
/// `data:image/*` URIs longer than this (bytes) inside text become [`IMAGE_OMITTED`] (SR-063).
pub const MAX_INLINE_IMAGE_BYTES: usize = 16 * 1024;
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
}

pub struct Ctx<'a> {
    pub cat: &'a Catalog,
    pub known: &'a [Known],
    pub deadline: Option<Instant>,
    /// Only the `raw` view (the final verification pass of `redact_event`, like the TS walker).
    pub raw_only: bool,
    /// Receives every accepted value of ≥ [`PROPAGATE_MIN_CHARS`] (cross-field propagation of `redact_event`).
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

#[derive(Debug, Clone, Copy)]
struct Hit<'a> {
    start: usize,
    end: usize,
    priority: u32,
    kind: &'a str,
    /// From a rule (continuation lines follow these only).
    from_rule: bool,
}

/// Non-overlapping accepted spans, keyed by start.
#[derive(Default)]
struct Spans(BTreeMap<usize, usize>);

impl Spans {
    fn overlaps(&self, s: usize, e: usize) -> bool {
        self.0.range(..e).next_back().is_some_and(|(_, &end)| end > s)
    }
    fn insert(&mut self, s: usize, e: usize) {
        self.0.insert(s, e);
    }
}

/// Every `[REDACTED:<type>]` already in the text (type `[a-z0-9_]{1,40}`).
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

fn entropy_ok(cat: &Catalog, v: &str) -> bool {
    v.chars().count() >= cat.entropy.min_length && codec::shannon_millibits(v) >= cat.entropy.min_millibits_per_char
}

/// Continuation line after a masked value ending at `end` (SR-059 b): optional blanks, a line break, an indentation
/// of 0–64 blanks, then a whole-line token of `[A-Za-z0-9+/_-]` with up to two `=` of padding, 20–512 characters
/// (`entropy.min_length`–512), followed only by blanks up to the end of the line or text.
fn continuation(cat: &Catalog, seg: &str, end: usize) -> Option<(usize, usize)> {
    let b = seg.as_bytes();
    let blank = |i: usize| matches!(b.get(i), Some(b' ' | b'\t'));
    let mut i = end;
    let mut n = 0;
    while n < 16 && blank(i) {
        i += 1;
        n += 1;
    }
    if b.get(i) == Some(&b'\r') && b.get(i + 1) == Some(&b'\n') {
        i += 2;
    } else if b.get(i) == Some(&b'\n') {
        i += 1;
    } else {
        return None;
    }
    n = 0;
    while n < 64 && blank(i) {
        i += 1;
        n += 1;
    }
    let s = i;
    while i - s <= 512 && b.get(i).is_some_and(|c| c.is_ascii_alphanumeric() || b"+/_-".contains(c)) {
        i += 1;
    }
    let mut pad = 0;
    while pad < 2 && b.get(i) == Some(&b'=') {
        i += 1;
        pad += 1;
    }
    let e = i;
    if e - s < cat.entropy.min_length || e - s > 512 {
        return None;
    }
    let mut j = e;
    n = 0;
    while n < 16 && blank(j) {
        j += 1;
        n += 1;
    }
    match b.get(j) {
        None | Some(b'\r' | b'\n') => Some((s, e)),
        _ => None,
    }
}

/// Detection over one view text (contract §6 steps 1–3). Returns the accepted spans (markers already present
/// excluded), in view coordinates.
fn detect<'a>(ctx: &Ctx<'a>, seg: &str) -> Result<Vec<Hit<'a>>, Fail> {
    let cat = ctx.cat;
    let mut accepted = Spans::default();
    for (s, e) in marker_spans(cat, seg) {
        accepted.insert(s, e);
    }
    let mut hits: Vec<Hit<'a>> = Vec::new();
    for k in ctx.known {
        for (pos, m) in seg.match_indices(k.value.as_str()) {
            let end = pos + m.len();
            if !accepted.overlaps(pos, end) {
                accepted.insert(pos, end);
                hits.push(Hit { start: pos, end, priority: KNOWN_PRIORITY, kind: &k.kind, from_rule: false });
            }
        }
    }
    let lower: OnceCell<String> = OnceCell::new();
    let proj_cs: OnceCell<Projection> = OnceCell::new();
    let proj_ci: OnceCell<Projection> = OnceCell::new();
    for &ri in &cat.order {
        ctx.check()?;
        let Some(rule) = cat.rules.get(ri) else { continue };
        let low: &str = if rule.case_insensitive { lower.get_or_init(|| seg.to_lowercase()) } else { seg };
        if !rule.triggered(seg, low) {
            continue;
        }
        let (re, group) = rule.regex().ok_or(Fail::Exception)?;
        let proj = if rule.case_insensitive {
            proj_ci.get_or_init(|| Projection::new(seg, true))
        } else {
            proj_cs.get_or_init(|| Projection::new(seg, false))
        };
        let mut n = 0usize;
        re.for_each(seg, proj, *group, |span| {
            n += 1;
            if n.is_multiple_of(64) {
                ctx.check()?;
            }
            let Some((s, e)) = span else { return Ok(()) };
            if s >= e || accepted.overlaps(s, e) {
                return Ok(());
            }
            let Some(v) = seg.get(s..e) else { return Err(Fail::Exception) };
            if (rule.entropy_filter && !entropy_ok(cat, v))
                || (rule.identifier_exclusions && cat.identifier_excluded(v).ok_or(Fail::Exception)?)
                || (rule.reference_exclusions && cat.reference_excluded(v).ok_or(Fail::Exception)?)
            {
                return Ok(());
            }
            accepted.insert(s, e);
            rule.count_hit();
            hits.push(Hit { start: s, end: e, priority: rule.priority, kind: &rule.marker_type, from_rule: true });
            Ok(())
        })?;
    }
    if cat.entropy.continuation_line {
        let mut queue: Vec<Hit<'a>> = hits.iter().copied().filter(|h| h.from_rule).collect();
        while let Some(h) = queue.pop() {
            let Some((s, e)) = continuation(cat, seg, h.end) else { continue };
            let v = seg.get(s..e).unwrap_or("");
            if accepted.overlaps(s, e) || !entropy_ok(cat, v) || cat.identifier_excluded(v).ok_or(Fail::Exception)? {
                continue;
            }
            accepted.insert(s, e);
            let c = Hit { start: s, end: e, ..h };
            hits.push(c);
            queue.push(c);
        }
    }
    Ok(hits)
}

#[derive(Debug, Clone, Copy)]
struct Span<'a> {
    start: usize,
    end: usize,
    priority: u32,
    kind: &'a str,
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

/// Raw, JSON-escaped 1× and 2×, percent-encoded (and form-encoded) forms of a value, deduplicated.
fn encodings(v: &str) -> Vec<String> {
    let j1 = codec::json_escape(v);
    let j2 = codec::json_escape(&j1);
    let mut out: Vec<String> = Vec::with_capacity(5);
    for e in [v.to_owned(), j1, j2, codec::percent_encode(v, false), codec::percent_encode(v, true)] {
        if !e.is_empty() && !out.contains(&e) {
            out.push(e);
        }
    }
    out
}

fn occurrences<'a>(cur: &str, encs: &[String], priority: u32, kind: &'a str, out: &mut Vec<Span<'a>>) -> bool {
    let mut found = false;
    for e in encs {
        for (pos, m) in cur.match_indices(e.as_str()) {
            out.push(Span { start: pos, end: pos + m.len(), priority, kind });
            found = true;
        }
    }
    found
}

/// Collects the spans of one view (in current-text coordinates) and the values to propagate.
struct Collector<'a> {
    spans: Vec<Span<'a>>,
    values: Vec<(String, u32, &'a str)>,
    not_located: bool,
}

impl<'a> Collector<'a> {
    fn new() -> Self {
        Collector { spans: Vec::new(), values: Vec::new(), not_located: false }
    }

    /// Hits of a view mapped back through `chain`; without an exact map, value search; else not located.
    fn add(&mut self, cur: &str, view: &str, chain: &MapChain, hits: &[Hit<'a>]) {
        for h in hits {
            let v = view.get(h.start..h.end).unwrap_or("");
            match chain.span(h.start, h.end) {
                Some((s, e)) => {
                    let (s, e) = (floor_boundary(cur, s), ceil_boundary(cur, e));
                    if s < e {
                        self.spans.push(Span { start: s, end: e, priority: h.priority, kind: h.kind });
                    }
                }
                None => {
                    if !occurrences(cur, &encodings(v), h.priority, h.kind, &mut self.spans) {
                        self.not_located = true;
                    }
                }
            }
            self.values.push((v.to_owned(), h.priority, h.kind));
        }
    }
}

/// Union of overlapping spans, then replacement by markers. `None` = nothing to replace.
fn apply(cat: &Catalog, cur: &str, spans: Vec<Span<'_>>) -> Option<String> {
    if spans.is_empty() {
        return None;
    }
    // Contract §6 step 3 across views: by priority (descending; ties keep the collection order — views in file
    // order, then propagation), a span overlapping one already accepted is dropped.
    let mut order: Vec<usize> = (0..spans.len()).collect();
    order.sort_by_key(|&i| std::cmp::Reverse(spans.get(i).map_or(0, |s| s.priority)));
    let mut taken = Spans::default();
    let mut kept: Vec<Span<'_>> = Vec::with_capacity(spans.len());
    for i in order {
        let Some(s) = spans.get(i) else { continue };
        if s.start < s.end && !taken.overlaps(s.start, s.end) {
            taken.insert(s.start, s.end);
            kept.push(*s);
        }
    }
    kept.sort_by_key(|s| s.start);
    let mut out = String::with_capacity(cur.len());
    let mut last = 0usize;
    for s in &kept {
        out.push_str(cur.get(last..s.start).unwrap_or(""));
        out.push_str(&cat.marker(s.kind));
        last = s.end;
    }
    out.push_str(cur.get(last..).unwrap_or(""));
    Some(out)
}

/// Best hit (highest priority, first on ties) of a base64-decoded text, descending `levels_left` more levels.
fn detect_base64<'a>(
    ctx: &Ctx<'a>,
    text: &str,
    levels_left: usize,
    cfg: (usize, usize, usize, usize),
) -> Result<Option<(u32, &'a str)>, Fail> {
    let hits = detect(ctx, text)?;
    let mut best: Option<(u32, &'a str)> = None;
    for h in &hits {
        if best.is_none_or(|(p, _)| h.priority > p) {
            best = Some((h.priority, h.kind));
        }
    }
    if best.is_some() || levels_left == 0 {
        return Ok(best);
    }
    let (min_length, permille, max_sequences, max_bytes) = cfg;
    for (s, e) in views::base64_runs(text, min_length, max_sequences) {
        ctx.check()?;
        let Some(decoded) = text.get(s..e).and_then(|r| views::base64_text(r, max_bytes, permille)) else { continue };
        if let Some(found) = detect_base64(ctx, &decoded, levels_left - 1, cfg)? {
            return Ok(Some(found));
        }
    }
    Ok(None)
}

enum PassOut {
    Text(String),
    NotLocated,
}

fn one_pass(ctx: &Ctx<'_>, input: &str) -> Result<PassOut, Fail> {
    let cat = ctx.cat;
    let cur = input;
    let mut col = Collector::new();
    for view in &cat.views {
        ctx.check()?;
        if ctx.raw_only && !matches!(view, View::Raw) {
            continue;
        }
        match view {
            View::Raw => {
                let hits = detect(ctx, cur)?;
                col.add(cur, cur, &MapChain::default(), &hits);
            }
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
                    let hits = detect(ctx, &next)?;
                    col.add(cur, &next, &chain, &hits);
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
                    let hits = detect(ctx, &text)?;
                    col.add(cur, &text, &chain, &hits);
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
                let mut seen: Vec<String> = Vec::new();
                for form in variants {
                    let (text, map) = views::percent_decode(cur, form);
                    if text == cur || seen.contains(&text) {
                        continue;
                    }
                    let hits = detect(ctx, &text)?;
                    col.add(cur, &text, &MapChain(vec![Some(map)]), &hits);
                    seen.push(text);
                }
            }
            View::Base64 { min_length, min_printable_permille, max_sequences, max_decoded_bytes, levels } => {
                let cfg = (*min_length, *min_printable_permille, *max_sequences, *max_decoded_bytes);
                for (s, e) in views::base64_runs(cur, *min_length, *max_sequences) {
                    ctx.check()?;
                    let Some(decoded) =
                        cur.get(s..e).and_then(|r| views::base64_text(r, *max_decoded_bytes, *min_printable_permille))
                    else {
                        continue;
                    };
                    if let Some((priority, kind)) = detect_base64(ctx, &decoded, levels.saturating_sub(1), cfg)? {
                        // The whole blob is the encoding of the secret: no propagation of the decoded value.
                        col.spans.push(Span { start: s, end: e, priority, kind });
                    }
                }
            }
        }
        if col.not_located {
            return Ok(PassOut::NotLocated);
        }
    }
    // Propagation: the accepted values in their other encodings anywhere in the text (never inside a marker).
    // Each distinct value is searched once (a text with 65k copies of one value stays linear).
    let mut markers = Spans::default();
    for (s, e) in marker_spans(cat, cur) {
        markers.insert(s, e);
    }
    let mut seen: HashSet<&str> = HashSet::new();
    let mut extra: Vec<Span<'_>> = Vec::new();
    for (v, priority, kind) in &col.values {
        ctx.check()?;
        if v.chars().count() >= PROPAGATE_MIN_CHARS && seen.insert(v.as_str()) {
            if let Some(c) = ctx.collect {
                let mut c = c.borrow_mut();
                if !c.iter().any(|x| x == v) {
                    c.push(v.clone());
                }
            }
            occurrences(cur, &encodings(v), *priority, kind, &mut extra);
        }
    }
    extra.retain(|s| !markers.overlaps(s.start, s.end));
    col.spans.extend(extra);
    Ok(PassOut::Text(apply(cat, cur, col.spans).unwrap_or_else(|| cur.to_owned())))
}

/// `data:image/<subtype>;base64,<payload>` longer than [`MAX_INLINE_IMAGE_BYTES`] → [`IMAGE_OMITTED`] (SR-063).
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
        while b.get(i).is_some_and(|c| c.is_ascii_alphanumeric() || b"+/=".contains(c)) {
            i += 1;
        }
        if i - start > MAX_INLINE_IMAGE_BYTES {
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

/// Known secrets in every encoding (raw, JSON 1× and 2×, percent, base64 std and url), before the passes.
fn replace_known(ctx: &Ctx<'_>, text: &str) -> Option<String> {
    if ctx.known.is_empty() {
        return None;
    }
    let mut spans: Vec<Span<'_>> = Vec::new();
    for k in ctx.known {
        let mut encs = encodings(&k.value);
        for url in [false, true] {
            let b = codec::base64_encode(k.value.as_bytes(), url);
            if !encs.contains(&b) {
                encs.push(b);
            }
        }
        occurrences(text, &encs, KNOWN_PRIORITY, &k.kind, &mut spans);
    }
    apply(ctx.cat, text, spans)
}

/// Masks one text. Never returns the input on error: the caller fails closed.
pub fn redact(ctx: &Ctx<'_>, input: &str) -> Result<String, Fail> {
    ctx.check()?;
    let mut cur = omit_large_images(input).unwrap_or_else(|| input.to_owned());
    if let Some(t) = replace_known(ctx, &cur) {
        cur = t;
    }
    for _ in 0..MAX_PASSES {
        match one_pass(ctx, &cur)? {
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

/// Applies ONE rule alone over a raw text, like `applyRule` of `redact-rules.test.ts` (rule vectors).
/// Returns the output and the masked substrings, in order.
pub fn apply_single_rule(cat: &Catalog, rule_index: usize, input: &str) -> Result<(String, Vec<String>), Fail> {
    let rule = cat.rules.get(rule_index).ok_or(Fail::Exception)?;
    let lower = input.to_lowercase();
    if !rule.triggered(input, &lower) {
        return Ok((input.to_owned(), Vec::new()));
    }
    let (re, group) = rule.regex().ok_or(Fail::Exception)?;
    let proj = Projection::new(input, rule.case_insensitive);
    let mut spans = Vec::new();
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
        spans.push(Span { start: s, end: e, priority: rule.priority, kind: &rule.marker_type });
        Ok(())
    })?;
    let masked = spans.iter().map(|s| input.get(s.start..s.end).unwrap_or("").to_owned()).collect();
    Ok((apply(cat, input, spans).unwrap_or_else(|| input.to_owned()), masked))
}
