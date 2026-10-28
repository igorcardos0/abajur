//! Criptografia pelo CNG do Windows (sem crates de terceiros): RNG do sistema, SHA-256 e HMAC-SHA256 com os
//! pseudo-handles de algoritmo do `bcrypt.dll`, e comparação em tempo constante.

use windows_sys::Win32::Security::Cryptography::{
    BCRYPT_HMAC_SHA256_ALG_HANDLE, BCRYPT_SHA256_ALG_HANDLE, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
    BCryptGenRandom, BCryptHash,
};

/// Preenche `buf` com bytes do RNG preferido do sistema. `false` se o CNG falhar.
pub fn random_bytes(buf: &mut [u8]) -> bool {
    let Ok(len) = u32::try_from(buf.len()) else {
        return false;
    };
    // SAFETY: buffer válido de `len` bytes; algoritmo nulo + BCRYPT_USE_SYSTEM_PREFERRED_RNG.
    unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            buf.as_mut_ptr(),
            len,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        ) == 0
    }
}

fn bcrypt_hash(
    alg: windows_sys::Win32::Security::Cryptography::BCRYPT_ALG_HANDLE,
    key: &[u8],
    msg: &[u8],
) -> Option<[u8; 32]> {
    let klen = u32::try_from(key.len()).ok()?;
    let mlen = u32::try_from(msg.len()).ok()?;
    let mut out = [0u8; 32];
    // SAFETY: ponteiros e tamanhos válidos; saída de 32 bytes (SHA-256).
    let st = unsafe {
        BCryptHash(
            alg,
            if key.is_empty() {
                std::ptr::null()
            } else {
                key.as_ptr()
            },
            klen,
            msg.as_ptr(),
            mlen,
            out.as_mut_ptr(),
            32,
        )
    };
    (st == 0).then_some(out)
}

/// HMAC-SHA256(`key`, `parts[0] ‖ parts[1] ‖ …`).
pub fn hmac_sha256(key: &[u8], parts: &[&[u8]]) -> Option<[u8; 32]> {
    if key.is_empty() {
        return None;
    }
    bcrypt_hash(BCRYPT_HMAC_SHA256_ALG_HANDLE, key, &parts.concat())
}

/// SHA-256(`data`).
pub fn sha256(data: &[u8]) -> Option<[u8; 32]> {
    bcrypt_hash(BCRYPT_SHA256_ALG_HANDLE, &[], data)
}

/// Igualdade em tempo constante (para o mesmo tamanho; tamanhos diferentes → `false` de imediato, o tamanho não é
/// segredo aqui: os MACs têm sempre 32 bytes).
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut d = 0u8;
    for (x, y) in a.iter().zip(b) {
        d |= x ^ y;
    }
    std::hint::black_box(d) == 0
}

/// Hexadecimal minúsculo.
pub fn hex(b: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(b.len() * 2);
    for x in b {
        s.push(char::from(DIGITS[usize::from(x >> 4)]));
        s.push(char::from(DIGITS[usize::from(x & 0x0f)]));
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_known_vector() {
        assert_eq!(
            hex(&sha256(b"abc").unwrap()),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn hmac_rfc4231_case2() {
        // RFC 4231, caso 2: key = "Jefe", data = "what do ya want for nothing?"
        let mac = hmac_sha256(b"Jefe", &[b"what do ya want ", b"for nothing?"]).unwrap();
        assert_eq!(
            hex(&mac),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    #[test]
    fn ct_eq_basics() {
        assert!(ct_eq(b"abc", b"abc"));
        assert!(!ct_eq(b"abc", b"abd"));
        assert!(!ct_eq(b"abc", b"ab"));
        assert!(ct_eq(b"", b""));
    }

    #[test]
    fn random_is_not_constant() {
        let mut a = [0u8; 32];
        let mut b = [0u8; 32];
        assert!(random_bytes(&mut a) && random_bytes(&mut b));
        assert_ne!(a, b);
    }
}
