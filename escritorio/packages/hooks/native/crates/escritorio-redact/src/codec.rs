//! Encoders used to find a detected value in its other encodings (contract §6 step 4), base64 decoding for the
//! `base64` view and Shannon entropy (SR-059). Written by hand (no new crate) and panic-free.

use std::collections::HashMap;

/// Body of `JSON.stringify(s)` without the quotes (same escapes as `serde_json` and RFC 8785: `\"`, `\\`, `\b`, `\f`,
/// `\n`, `\r`, `\t`, other controls as `\u00xx` lower-case; everything else verbatim).
pub fn json_escape(s: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if u32::from(c) < 0x20 => {
                let b = u32::from(c) as usize;
                out.push_str("\\u00");
                out.push(char::from(HEX.get(b >> 4).copied().unwrap_or(b'0')));
                out.push(char::from(HEX.get(b & 0xf).copied().unwrap_or(b'0')));
            }
            c => out.push(c),
        }
    }
    out
}

/// `encodeURIComponent` (upper-case hex); with `form`, a space becomes `+` (application/x-www-form-urlencoded).
pub fn percent_encode(s: &str, form: bool) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.bytes() {
        let unreserved = b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b);
        if unreserved {
            out.push(char::from(b));
        } else if form && b == b' ' {
            out.push('+');
        } else {
            out.push('%');
            out.push(char::from(HEX.get(usize::from(b >> 4)).copied().unwrap_or(b'0')));
            out.push(char::from(HEX.get(usize::from(b & 0xf)).copied().unwrap_or(b'0')));
        }
    }
    out
}

const STD: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/// Base64 encoding; `url` = base64url without padding, otherwise standard with padding.
pub fn base64_encode(data: &[u8], url: bool) -> String {
    let table = if url { URL } else { STD };
    let sym = |i: u32| char::from(table.get((i & 63) as usize).copied().unwrap_or(b'A'));
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b0 = u32::from(chunk.first().copied().unwrap_or(0));
        let b1 = u32::from(chunk.get(1).copied().unwrap_or(0));
        let b2 = u32::from(chunk.get(2).copied().unwrap_or(0));
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(sym(n >> 18));
        out.push(sym(n >> 12));
        if chunk.len() > 1 {
            out.push(sym(n >> 6));
        } else if !url {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(sym(n));
        } else if !url {
            out.push('=');
        }
    }
    out
}

fn sym_value(b: u8, url: bool) -> Option<u32> {
    let v = match b {
        b'A'..=b'Z' => b - b'A',
        b'a'..=b'z' => b - b'a' + 26,
        b'0'..=b'9' => b - b'0' + 52,
        b'+' if !url => 62,
        b'/' if !url => 63,
        b'-' if url => 62,
        b'_' if url => 63,
        _ => return None,
    };
    Some(u32::from(v))
}

/// Decoded length of a base64 text of `len` symbols without padding.
pub fn base64_decoded_len(symbols: usize) -> usize {
    symbols / 4 * 3 + (symbols % 4).saturating_sub(1)
}

/// Decodes one base64 sequence (standard or url alphabet, never mixed; padding `=` only at the end and consistent).
/// `None` when it is not valid base64 or would decode to more than `max_bytes`.
pub fn base64_decode(text: &str, max_bytes: usize) -> Option<Vec<u8>> {
    let body = text.trim_end_matches('=');
    let pad = text.len() - body.len();
    let b = body.as_bytes();
    let has_std = b.iter().any(|&c| c == b'+' || c == b'/');
    let has_url = b.iter().any(|&c| c == b'-' || c == b'_');
    if (has_std && has_url) || pad > 2 || b.len() % 4 == 1 || (pad > 0 && !(b.len() + pad).is_multiple_of(4)) {
        return None;
    }
    if base64_decoded_len(b.len()) > max_bytes {
        return None;
    }
    let url = has_url;
    let mut out = Vec::with_capacity(base64_decoded_len(b.len()));
    for chunk in b.chunks(4) {
        let mut n = 0u32;
        for (k, &c) in chunk.iter().enumerate() {
            n |= sym_value(c, url)? << (18 - 6 * k as u32);
        }
        let bytes = n.to_be_bytes();
        let take = chunk.len().saturating_sub(1);
        out.extend_from_slice(bytes.get(1..1 + take).unwrap_or(&[]));
    }
    Some(out)
}

/// Printable characters per thousand: every character except `Cc` controls other than `\t`, `\n`, `\r`
/// (integer division, floor).
pub fn printable_permille(text: &str) -> usize {
    let mut total = 0usize;
    let mut printable = 0usize;
    for c in text.chars() {
        total += 1;
        if !c.is_control() || matches!(c, '\t' | '\n' | '\r') {
            printable += 1;
        }
    }
    (printable * 1000).checked_div(total).unwrap_or(0)
}

/// Shannon entropy per character (Unicode code point) in millibits, floored — the same computation as
/// `shannonMillibits` in `redact-rules.test.ts`, summing in first-occurrence order (same float result as JS).
pub fn shannon_millibits(text: &str) -> u64 {
    let mut order: Vec<(char, u32)> = Vec::new();
    let mut index: HashMap<char, usize> = HashMap::new();
    let mut n = 0u32;
    for c in text.chars() {
        n += 1;
        match index.get(&c) {
            Some(&i) => {
                if let Some(slot) = order.get_mut(i) {
                    slot.1 += 1;
                }
            }
            None => {
                index.insert(c, order.len());
                order.push((c, 1));
            }
        }
    }
    if n == 0 {
        return 0;
    }
    let total = f64::from(n);
    let mut h = 0.0f64;
    for (_, count) in order {
        let p = f64::from(count) / total;
        h -= p * p.log2();
    }
    let milli = (h * 1000.0).floor();
    if milli.is_finite() && milli > 0.0 { milli as u64 } else { 0 }
}
