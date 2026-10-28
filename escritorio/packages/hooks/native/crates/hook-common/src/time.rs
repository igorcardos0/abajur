//! Horário UTC (sem crates de data) e UUIDv7 (RFC 9562) com o RNG do CNG.

use std::time::{SystemTime, UNIX_EPOCH};

use crate::crypto::{hex, random_bytes};

/// Instante de captura de um evento: milissegundos Unix, data do spool (`AAAA-MM-DD`) e `spool_ts` ISO 8601 UTC.
pub struct Stamp {
    pub unix_ms: u64,
    pub date: String,
    pub iso: String,
}

/// `days` desde 1970-01-01 → (ano, mês, dia). Algoritmo `civil_from_days` de Howard Hinnant.
pub fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Formata um instante Unix em ms.
pub fn stamp_at(unix_ms: u64) -> Stamp {
    let secs = (unix_ms / 1000) as i64;
    let (y, m, d) = civil(secs.div_euclid(86_400));
    let sod = secs.rem_euclid(86_400);
    let date = format!("{y:04}-{m:02}-{d:02}");
    let iso = format!(
        "{date}T{:02}:{:02}:{:02}.{:03}Z",
        sod / 3600,
        (sod / 60) % 60,
        sod % 60,
        unix_ms % 1000
    );
    Stamp { unix_ms, date, iso }
}

/// Agora, em UTC.
pub fn utc_now() -> Stamp {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    stamp_at(ms)
}

/// UUIDv7 minúsculo com o timestamp `unix_ms` (48 bits) e 74 bits aleatórios do CNG. `None` se o RNG falhar.
pub fn uuid_v7(unix_ms: u64) -> Option<String> {
    let mut r = [0u8; 10];
    if !random_bytes(&mut r) {
        return None;
    }
    let mut b = [0u8; 16];
    b[..6].copy_from_slice(&(unix_ms & 0xffff_ffff_ffff).to_be_bytes()[2..]);
    b[6] = 0x70 | (r[0] & 0x0f);
    b[7] = r[1];
    b[8] = 0x80 | (r[2] & 0x3f);
    b[9..].copy_from_slice(&r[3..10]);
    let h = hex(&b);
    Some(format!(
        "{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..]
    ))
}

/// `^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$` (UUID_V7_PATTERN do contrato).
pub fn is_uuid_v7(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 36 {
        return false;
    }
    for (i, &c) in b.iter().enumerate() {
        let ok = match i {
            8 | 13 | 18 | 23 => c == b'-',
            14 => c == b'7',
            19 => matches!(c, b'8' | b'9' | b'a' | b'b'),
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(&c),
        };
        if !ok {
            return false;
        }
    }
    true
}

/// `AAAA-MM-DDTHH:MM:SS.mmmZ`.
pub fn is_iso_utc_ms(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 24
        && b.iter().enumerate().all(|(i, &c)| match i {
            4 | 7 => c == b'-',
            10 => c == b'T',
            13 | 16 => c == b':',
            19 => c == b'.',
            23 => c == b'Z',
            _ => c.is_ascii_digit(),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_known_dates() {
        assert_eq!(civil(0), (1970, 1, 1));
        assert_eq!(civil(19_723), (2024, 1, 1));
        assert_eq!(civil(19_782), (2024, 2, 29));
        assert_eq!(civil(-1), (1969, 12, 31));
    }

    #[test]
    fn stamp_format() {
        let s = stamp_at(1_793_134_554_744);
        assert_eq!(s.date, "2026-10-27");
        assert_eq!(s.iso, "2026-10-27T20:55:54.744Z"); // = new Date(1793134554744).toISOString()
        assert!(is_iso_utc_ms(&s.iso));
        assert!(is_iso_utc_ms(&utc_now().iso));
    }

    #[test]
    fn uuid_v7_shape_and_timestamp() {
        let ms = 1_793_134_554_744u64;
        let id = uuid_v7(ms).unwrap();
        assert!(is_uuid_v7(&id), "{id}");
        let ts = u64::from_str_radix(&format!("{}{}", &id[..8], &id[9..13]), 16).unwrap();
        assert_eq!(ts, ms);
        let mut seen = std::collections::HashSet::new();
        for _ in 0..1000 {
            assert!(seen.insert(uuid_v7(ms).unwrap()));
        }
        assert!(!is_uuid_v7("01a17f44-3e9f-659f-97bf-2ada76a01a6e"));
        assert!(!is_uuid_v7("01A17F44-3E9F-759F-97BF-2ADA76A01A6E"));
    }
}
