//! Normalized views (contract §3 `views`, SR-054) with offset maps back to the text they came from.
//!
//! A view is a transformation made of local edits (an escape becomes one character, an invisible character
//! disappears, a CRLF becomes LF, a `%XX` run becomes characters). Each edit is recorded as a [`Unit`]: the byte range
//! it produced in the view and the byte range it came from. Outside the units the two texts are byte-identical, so an
//! offset of the view maps back by a shift. That is how a value found in a view is "located in the original"
//! (contract §6 step 4) exactly where it is, whatever its encoding there. NFKC is mapped per chunk (a chunk starts at
//! every character with canonical combining class 0); the chunked result is checked against the NFKC of the whole
//! text and, if they ever differ, the view keeps no map (the engine then falls back to searching the value's encodings
//! and, failing that, to `nao_localizado`).

use unicode_normalization::char::canonical_combining_class;
use unicode_normalization::{IsNormalized, UnicodeNormalization, is_nfkc_quick};

/// Beyond this many edits the map is dropped (memory bound: 32 bytes per edit). The view text is still scanned.
const MAX_UNITS: usize = 2_000_000;
/// Longest ANSI CSI sequence stripped (ESC `[` … final byte).
const MAX_CSI: usize = 64;
/// Longest ANSI OSC sequence stripped (ESC `]` … BEL or ESC `\`).
const MAX_OSC: usize = 4096;

#[derive(Debug, Clone, Copy)]
struct Unit {
    d0: usize,
    d1: usize,
    s0: usize,
    s1: usize,
}

/// Map from offsets of a derived text to offsets of its source.
#[derive(Debug, Clone, Default)]
pub struct OffsetMap {
    units: Vec<Unit>,
    overflow: bool,
}

impl OffsetMap {
    fn push(&mut self, d0: usize, d1: usize, s0: usize, s1: usize) {
        if self.units.len() >= MAX_UNITS {
            self.overflow = true;
            self.units.clear();
            self.units.shrink_to_fit();
        }
        if !self.overflow {
            self.units.push(Unit { d0, d1, s0, s1 });
        }
    }

    pub fn usable(&self) -> bool {
        !self.overflow
    }

    /// Source offset of a span START at derived offset `x` (inside an edit → start of the edit's source).
    pub fn start(&self, x: usize) -> usize {
        let idx = self.units.partition_point(|u| u.d1 <= x);
        if let Some(u) = self.units.get(idx)
            && u.d0 <= x && x < u.d1 {
                return u.s0;
            }
        match idx.checked_sub(1).and_then(|i| self.units.get(i)) {
            Some(u) => u.s1 + (x - u.d1),
            None => x,
        }
    }

    /// Source offset of a span END at derived offset `x` (inside an edit → end of the edit's source; characters
    /// deleted right at `x` — ANSI, invisibles — stay OUT of the span, as in the TS engine).
    pub fn end(&self, x: usize) -> usize {
        let idx = self.units.partition_point(|u| u.d1 < x);
        if let Some(u) = self.units.get(idx)
            && u.d0 < x && x <= u.d1 {
                return u.s1;
            }
        match idx.checked_sub(1).and_then(|i| self.units.get(i)) {
            Some(u) => u.s1 + (x - u.d1),
            None => x,
        }
    }
}

/// Chain of maps, first = closest to the original. `None` inside = that step has no exact map.
#[derive(Debug, Clone, Default)]
pub struct MapChain(pub Vec<Option<OffsetMap>>);

impl MapChain {
    /// Maps a derived span back to the original; `None` when some step has no exact map.
    pub fn span(&self, start: usize, end: usize) -> Option<(usize, usize)> {
        let (mut s, mut e) = (start, end);
        for m in self.0.iter().rev() {
            let m = m.as_ref().filter(|m| m.usable())?;
            s = m.start(s);
            e = m.end(e);
        }
        Some((s, e.max(s)))
    }
}

fn hex_val(b: u8) -> Option<u32> {
    char::from(b).to_digit(16)
}

fn hex4(bytes: &[u8], at: usize) -> Option<u32> {
    let mut v = 0u32;
    for k in 0..4 {
        v = (v << 4) | hex_val(*bytes.get(at + k)?)?;
    }
    Some(v)
}

/// One level of JSON string unescaping over the whole text: `\" \\ \/ \b \f \n \r \t \uXXXX` (surrogate pairs
/// combined). A lone surrogate escape and any other `\x` stay literal.
pub fn json_unescape(text: &str) -> (String, OffsetMap) {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut map = OffsetMap::default();
    let mut last = 0usize;
    let mut i = 0usize;
    while let Some(rel) = text.get(i..).and_then(|t| t.find('\\')) {
        let pos = i + rel;
        let decoded: Option<(char, usize)> = match bytes.get(pos + 1) {
            Some(b'"') => Some(('"', 2)),
            Some(b'\\') => Some(('\\', 2)),
            Some(b'/') => Some(('/', 2)),
            Some(b'b') => Some(('\u{08}', 2)),
            Some(b'f') => Some(('\u{0c}', 2)),
            Some(b'n') => Some(('\n', 2)),
            Some(b'r') => Some(('\r', 2)),
            Some(b't') => Some(('\t', 2)),
            Some(b'u') => match hex4(bytes, pos + 2) {
                Some(hi @ 0xD800..=0xDBFF) => {
                    let lo = if bytes.get(pos + 6) == Some(&b'\\') && bytes.get(pos + 7) == Some(&b'u') {
                        hex4(bytes, pos + 8)
                    } else {
                        None
                    };
                    match lo {
                        Some(lo @ 0xDC00..=0xDFFF) => {
                            char::from_u32(0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00)).map(|c| (c, 12))
                        }
                        _ => None,
                    }
                }
                Some(0xDC00..=0xDFFF) | None => None,
                Some(cu) => char::from_u32(cu).map(|c| (c, 6)),
            },
            _ => None,
        };
        match decoded {
            Some((c, len_in)) => {
                out.push_str(text.get(last..pos).unwrap_or(""));
                let d0 = out.len();
                out.push(c);
                map.push(d0, out.len(), pos, pos + len_in);
                last = pos + len_in;
                i = last;
            }
            None => i = pos + 1,
        }
    }
    out.push_str(text.get(last..).unwrap_or(""));
    (out, map)
}

/// Percent-decoding of `%XX` runs (valid UTF-8 sequences only; an invalid byte stays as its literal `%XX`); with
/// `form`, `+` also becomes a space.
pub fn percent_decode(text: &str, form: bool) -> (String, OffsetMap) {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut map = OffsetMap::default();
    let mut i = 0usize;
    let mut last = 0usize;
    let pct = |at: usize| -> Option<u8> {
        if bytes.get(at) != Some(&b'%') {
            return None;
        }
        let v = hex_val(*bytes.get(at + 1)?)? * 16 + hex_val(*bytes.get(at + 2)?)?;
        u8::try_from(v).ok()
    };
    while i < bytes.len() {
        if form && bytes.get(i) == Some(&b'+') {
            out.push_str(text.get(last..i).unwrap_or(""));
            out.push(' ');
            i += 1;
            last = i;
            continue;
        }
        let Some(lead) = pct(i) else {
            i += 1;
            continue;
        };
        let need = match lead {
            0x00..=0x7F => 1,
            0xC2..=0xDF => 2,
            0xE0..=0xEF => 3,
            0xF0..=0xF4 => 4,
            _ => 0,
        };
        let mut seq = vec![lead];
        for k in 1..need {
            match pct(i + 3 * k) {
                Some(b) => seq.push(b),
                None => break,
            }
        }
        let decoded = if need > 0 && seq.len() == need { std::str::from_utf8(&seq).ok() } else { None };
        match decoded {
            Some(s) => {
                out.push_str(text.get(last..i).unwrap_or(""));
                let d0 = out.len();
                out.push_str(s);
                map.push(d0, out.len(), i, i + 3 * need);
                i += 3 * need;
                last = i;
            }
            None => i += 3,
        }
    }
    out.push_str(text.get(last..).unwrap_or(""));
    (out, map)
}

/// Settings of the `clean` view.
pub struct CleanCfg<'a> {
    pub ansi_csi: bool,
    pub ansi_osc: bool,
    pub zero_width: bool,
    pub soft_hyphen: bool,
    pub to_space: &'a [char],
    pub nfkc: bool,
    pub crlf_to_lf: bool,
}

/// Length in bytes of an ANSI sequence starting at `at` (ESC), if it is one the view strips.
fn ansi_len(bytes: &[u8], at: usize, cfg: &CleanCfg<'_>) -> Option<usize> {
    match bytes.get(at + 1)? {
        b'[' if cfg.ansi_csi => {
            let mut j = at + 2;
            while j - at < MAX_CSI {
                match *bytes.get(j)? {
                    0x20..=0x3F => j += 1,
                    0x40..=0x7E => return Some(j + 1 - at),
                    _ => return None,
                }
            }
            None
        }
        b']' if cfg.ansi_osc => {
            let mut j = at + 2;
            while j - at < MAX_OSC {
                match *bytes.get(j)? {
                    0x07 => return Some(j + 1 - at),
                    0x1B if bytes.get(j + 1) == Some(&b'\\') => return Some(j + 2 - at),
                    _ => j += 1,
                }
            }
            None
        }
        _ => None,
    }
}

fn is_zero_width(c: char) -> bool {
    matches!(c, '\u{200B}' | '\u{200C}' | '\u{200D}' | '\u{2060}' | '\u{FEFF}')
}

/// `clean` view: strip ANSI CSI/OSC and invisible characters, the `to_space` characters become a space, CRLF → LF,
/// then NFKC. Returns the view and its map chain (step 1 exact; NFKC step exact or absent, see the module doc).
pub fn clean(text: &str, cfg: &CleanCfg<'_>) -> (String, MapChain) {
    let bytes = text.as_bytes();
    let mut pre = String::with_capacity(text.len());
    let mut map = OffsetMap::default();
    let mut last = 0usize;
    let mut it = text.char_indices().peekable();
    while let Some((i, c)) = it.next() {
        let (len_in, replacement): (usize, Option<char>) = if c == '\u{1B}' {
            match ansi_len(bytes, i, cfg) {
                Some(n) => (n, None),
                None => continue,
            }
        } else if (cfg.zero_width && is_zero_width(c)) || (cfg.soft_hyphen && c == '\u{AD}') {
            (c.len_utf8(), None)
        } else if cfg.to_space.contains(&c) {
            (c.len_utf8(), Some(' '))
        } else if cfg.crlf_to_lf && c == '\r' && bytes.get(i + 1) == Some(&b'\n') {
            (2, Some('\n'))
        } else {
            continue;
        };
        pre.push_str(text.get(last..i).unwrap_or(""));
        let d0 = pre.len();
        if let Some(r) = replacement {
            pre.push(r);
        }
        map.push(d0, pre.len(), i, i + len_in);
        last = i + len_in;
        // Skip the characters consumed by a multi-character edit.
        while it.peek().is_some_and(|&(j, _)| j < last) {
            it.next();
        }
    }
    pre.push_str(text.get(last..).unwrap_or(""));
    let mut chain = MapChain(vec![Some(map)]);
    if !cfg.nfkc || is_nfkc_quick(pre.chars()) == IsNormalized::Yes {
        return (pre, chain);
    }
    let whole: String = pre.nfkc().collect();
    // Chunked NFKC with a map; must reproduce `whole` exactly to be trusted.
    let mut out = String::with_capacity(whole.len());
    let mut nmap = OffsetMap::default();
    let mut chunk_start = 0usize;
    let flush = |out: &mut String, nmap: &mut OffsetMap, from: usize, to: usize| {
        let chunk = pre.get(from..to).unwrap_or("");
        if is_nfkc_quick(chunk.chars()) == IsNormalized::Yes {
            out.push_str(chunk);
        } else {
            let n: String = chunk.nfkc().collect();
            if n == chunk {
                out.push_str(chunk);
            } else {
                let d0 = out.len();
                out.push_str(&n);
                nmap.push(d0, out.len(), from, to);
            }
        }
    };
    for (i, c) in pre.char_indices() {
        if i > chunk_start && canonical_combining_class(c) == 0 {
            flush(&mut out, &mut nmap, chunk_start, i);
            chunk_start = i;
        }
    }
    flush(&mut out, &mut nmap, chunk_start, pre.len());
    let trusted = out == whole && !force_unmapped();
    chain.0.push(if trusted { Some(nmap) } else { None });
    (whole, chain)
}

#[cfg(test)]
thread_local! {
    /// Test knob: pretend the chunked NFKC never reproduces the whole-text NFKC (forces the `nao_localizado` path).
    pub static FORCE_UNMAPPED_NFKC: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg(test)]
fn force_unmapped() -> bool {
    FORCE_UNMAPPED_NFKC.with(std::cell::Cell::get)
}

#[cfg(not(test))]
const fn force_unmapped() -> bool {
    false
}

// ------------------------------------------------------------------------------------------------- base64

/// Bytes decoded to tell whether a sequence beyond `max_sequences` is printable text (`PROBE_BYTES` of the TS).
pub const PROBE_BYTES: usize = 768;

/// Settings of the `base64` view. `levels` is not used: the TS engine rescans one level (`findBase64Sequences`).
#[derive(Debug, Clone, Copy)]
pub struct Base64Cfg {
    pub min_length: usize,
    pub min_printable_permille: usize,
    pub max_sequences: usize,
    pub max_decoded_bytes: usize,
}

/// A base64 sequence of the pass text (`Base64Sequence` of the TS).
#[derive(Debug, Clone)]
pub struct Base64Seq {
    pub start: usize,
    pub end: usize,
    /// Lossy UTF-8 of the decoded bytes (empty when not examined).
    pub decoded: String,
    /// False beyond `max_sequences`: printable, but not rescanned (SEC-005: masked whole as `base64_nao_examinado`).
    pub examined: bool,
    /// Decodes to more than `max_decoded_bytes`: only the first window was rescanned (a miss masks it whole).
    pub truncated: bool,
}

/// Value of a base64 or base64url symbol (both alphabets at once, as `B64_VALUE` of the TS).
fn b64_value(b: u8) -> Option<u32> {
    let v = match b {
        b'A'..=b'Z' => b - b'A',
        b'a'..=b'z' => b - b'a' + 26,
        b'0'..=b'9' => b - b'0' + 52,
        b'+' | b'-' => 62,
        b'/' | b'_' => 63,
        _ => return None,
    };
    Some(u32::from(v))
}

/// Decodes base64/base64url symbols (no padding; the alphabets may mix), at most `max_bytes` bytes. A trailing lone
/// symbol (`len % 4 == 1`) is ignored and leftover bits are dropped (`decodeBase64Chars` of the TS).
pub fn decode_base64_chars(chars: &[u8], max_bytes: usize) -> Vec<u8> {
    let usable = chars.len() - usize::from(chars.len() % 4 == 1);
    let total = (usable * 6 / 8).min(max_bytes);
    let mut out = Vec::with_capacity(total);
    let mut acc = 0u32;
    let mut bits = 0u32;
    for &c in chars.iter().take(usable) {
        if out.len() >= total {
            break;
        }
        acc = ((acc << 6) | b64_value(c).unwrap_or(0)) & 0x00FF_FFFF;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(u8::try_from((acc >> bits) & 0xFF).unwrap_or(0));
        }
    }
    out
}

/// One UTF-8 character at `bytes[k..]`: (code point, length), or `None` when invalid (`decodeUtf8At` of the TS:
/// overlong forms, surrogates and code points above U+10FFFF are invalid).
fn decode_utf8_at(bytes: &[u8], k: usize) -> Option<(u32, usize)> {
    let b0 = *bytes.get(k)?;
    if b0 < 0x80 {
        return Some((u32::from(b0), 1));
    }
    let (need, mut cp, min) = match b0 {
        0xC2..=0xDF => (1, u32::from(b0 & 0x1F), 0x80),
        0xE0..=0xEF => (2, u32::from(b0 & 0x0F), 0x800),
        0xF0..=0xF4 => (3, u32::from(b0 & 0x07), 0x10000),
        _ => return None,
    };
    for j in 1..=need {
        let bj = *bytes.get(k + j)?;
        if !(0x80..=0xBF).contains(&bj) {
            return None;
        }
        cp = (cp << 6) | u32::from(bj & 0x3F);
    }
    if cp < min || cp > 0x10FFFF || (0xD800..=0xDFFF).contains(&cp) {
        return None;
    }
    Some((cp, need + 1))
}

/// Tab, LF, CR, U+0020–U+007E and everything from U+00A0 except U+FFFD (`isPrintable` of the TS).
fn is_printable(cp: u32) -> bool {
    matches!(cp, 0x09 | 0x0A | 0x0D | 0x20..=0x7E) || (cp >= 0xA0 && cp != 0xFFFD)
}

/// Lossy UTF-8 — each byte that does not start a valid character becomes ONE U+FFFD — and the permille (floor) of
/// printable code points (`decodeUtf8Lossy` of the TS). `None` as soon as `min_permille` is unreachable (the TS
/// returns −1 there: the comparison with the threshold gives the same answer).
pub fn decode_utf8_lossy(bytes: &[u8], min_permille: usize) -> Option<(String, usize)> {
    let limit = 1000usize.saturating_sub(min_permille).saturating_mul(bytes.len());
    let mut text = String::with_capacity(bytes.len());
    let (mut printable, mut non_printable, mut total) = (0usize, 0usize, 0usize);
    let mut k = 0usize;
    while k < bytes.len() {
        let (cp, len) = decode_utf8_at(bytes, k).unwrap_or((0xFFFD, 1));
        k += len;
        total += 1;
        if is_printable(cp) {
            printable += 1;
        } else {
            non_printable += 1;
            if non_printable.saturating_mul(1000) > limit {
                return None;
            }
        }
        text.push(char::from_u32(cp).unwrap_or(char::REPLACEMENT_CHARACTER));
    }
    Some((text, (printable * 1000).checked_div(total).unwrap_or(0)))
}

/// Base64 view (SR-054 e; `findBase64Sequences` of the TS): maximal runs of `[A-Za-z0-9+/_-]` followed by up to two
/// `=`, total length ≥ `min_length`, left to right. A run that `skip` reports as covered (markers, known secrets,
/// rule masks, continuation lines) is neither decoded nor counted; the engine skips only runs covered WHOLE (1.1.4,
/// CORR-04: a partly covered run is still decoded and rescanned). The first `max_sequences` counted runs are decoded
/// (at most `max_decoded_bytes`) and returned when ≥ `min_printable_permille` printable; the later ones (SEC-005) are
/// probed with at most [`PROBE_BYTES`] and returned with `examined: false` when printable. Linear in the text.
pub fn find_base64_sequences(text: &str, cfg: &Base64Cfg, mut skip: impl FnMut(usize, usize) -> bool) -> Vec<Base64Seq> {
    let bytes = text.as_bytes();
    let is_sym = |i: usize| bytes.get(i).copied().and_then(b64_value).is_some();
    let mut out = Vec::new();
    let mut seen = 0usize;
    let mut i = 0usize;
    while i < bytes.len() {
        if !is_sym(i) {
            i += 1;
            continue;
        }
        let mut j = i;
        while is_sym(j) {
            j += 1;
        }
        let chars_end = j;
        let mut pad = 0;
        while pad < 2 && bytes.get(j) == Some(&b'=') {
            j += 1;
            pad += 1;
        }
        if j - i >= cfg.min_length && !skip(i, j) {
            seen += 1;
            let examined = seen <= cfg.max_sequences;
            let limit = if examined { cfg.max_decoded_bytes } else { cfg.max_decoded_bytes.min(PROBE_BYTES) };
            let decoded = decode_base64_chars(bytes.get(i..chars_end).unwrap_or(&[]), limit);
            if let Some((text, permille)) = decode_utf8_lossy(&decoded, cfg.min_printable_permille)
                && permille >= cfg.min_printable_permille
            {
                let truncated = examined && (chars_end - i) * 6 / 8 > cfg.max_decoded_bytes;
                let decoded = if examined { text } else { String::new() };
                out.push(Base64Seq { start: i, end: j, decoded, examined, truncated });
            }
        }
        i = j;
    }
    out
}
