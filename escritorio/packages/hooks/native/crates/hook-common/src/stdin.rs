//! Leitura limitada do stdin: guarda até `limit` bytes do começo (cabeça) e os últimos `edge` bytes do que passou do
//! limite (cauda), contando o total. Lê até o EOF (o watchdog limita o tempo); nunca aloca mais que `limit + 2·edge`.

use std::io::Read;

pub struct Stdin {
    /// Os primeiros `min(total, limit)` bytes.
    pub head: Vec<u8>,
    /// Os últimos `≤ edge` bytes depois da cabeça (vazio se `total ≤ limit`).
    pub tail: Vec<u8>,
    /// Bytes recebidos no total.
    pub total: u64,
}

impl Stdin {
    pub fn truncated(&self) -> bool {
        self.total > self.head.len() as u64
    }
}

/// Lê o stdin do processo. Erro de leitura = fim da entrada.
pub fn read_stdin(limit: usize, edge: usize) -> Stdin {
    read_from(std::io::stdin().lock(), limit, edge)
}

/// Mesma lógica de [`read_stdin`] sobre qualquer leitor (testes).
pub fn read_from(mut r: impl Read, limit: usize, edge: usize) -> Stdin {
    let mut head = Vec::with_capacity(limit.min(64 * 1024));
    let mut tail: Vec<u8> = Vec::new();
    let mut chunk = vec![0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = match r.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        total += n as u64;
        let take = n.min(limit - head.len());
        head.extend_from_slice(&chunk[..take]);
        if take < n {
            tail.extend_from_slice(&chunk[take..n]);
            if tail.len() > 2 * edge {
                let cut = tail.len() - edge;
                tail.drain(..cut);
            }
        }
    }
    if tail.len() > edge {
        let cut = tail.len() - edge;
        tail.drain(..cut);
    }
    Stdin { head, tail, total }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_input_is_all_head() {
        let s = read_from(&b"hello"[..], 10, 4);
        assert_eq!(s.head, b"hello");
        assert!(s.tail.is_empty());
        assert_eq!(s.total, 5);
        assert!(!s.truncated());
    }

    #[test]
    fn large_input_keeps_head_and_last_edge_bytes() {
        let data: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        let s = read_from(&data[..], 100_000, 1000);
        assert_eq!(s.head, &data[..100_000]);
        assert_eq!(s.tail, &data[data.len() - 1000..]);
        assert_eq!(s.total, 300_000);
        assert!(s.truncated());
    }

    #[test]
    fn exact_limit_is_not_truncated() {
        let data = vec![7u8; 1024];
        let s = read_from(&data[..], 1024, 16);
        assert!(!s.truncated());
        assert!(s.tail.is_empty());
    }
}
