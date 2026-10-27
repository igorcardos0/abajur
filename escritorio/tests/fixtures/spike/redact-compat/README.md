# redact-compat — prova JS × Rust do arquivo de regras do `redact` (O0-BE-01.3)

Crate mínima que carrega `packages/contracts/redact/rules.v0.example.json`, compila cada padrão com o crate `regex` e
devolve, em JSON, todos os casamentos (casamento inteiro + cada grupo nomeado) dos vetores do arquivo e de sondas de
borda. O `compare.mjs` roda os mesmos padrões no `RegExp` do Node (flags `gu` + `i`) e compara as **substrings**
(nunca offsets: UTF-8 × UTF-16). Também compara a forma canônica (`serde_json` com mapas ordenados ×
`canonicalizeRedactRules` do TS) e mede o custo de partida do catálogo num processo novo. Contrato:
`docs/contratos/redact-regras.md`.

## Dependências

| Crate        | Versão  | Por quê                                                                                           |
| ------------ | ------- | ------------------------------------------------------------------------------------------------- |
| `regex`      | 1.13.1  | motor do hook; feature `unicode` ligada para o case folding Unicode simples (igual ao `iu` do JS) |
| `serde_json` | 1.0.154 | parse do arquivo e forma canônica (sem `preserve_order`: chaves ordenadas)                        |

As mesmas versões (e transitivas) do spike O0-BE-01.1, publicadas há mais de 72 h; datas consultadas na API do crates.io
em `tests/fixtures/spike/hooks/evidencias/crates-dates.txt`. `Cargo.lock` versionado; build com `--locked --offline`
(o cache do cargo já tinha os pacotes).

## Como rodar

```powershell
# CARGO_TARGET_DIR fora do repositório: o Prettier da raiz checa todo .json do repo.
$env:CARGO_TARGET_DIR = "$env:LOCALAPPDATA\Escritorio-spike\target-redact"
cargo build --release --locked --offline        # nesta pasta; acha o link.exe do VS BuildTools sozinho
node tests/fixtures/spike/redact-compat/compare.mjs          # na raiz; --build compila antes; --runs N
```

Modos do binário: `redact-compat <rules.json> <probes.json>` (casamentos + forma canônica) e
`redact-compat --compile <rules.json> [N]` (parse + compilação individual e `RegexSet`, catálogo replicado N vezes).

## Resultado (2026-10-27)

29 padrões (12 regras + 17 exclusões) × 701 entradas (vetores + 21 sondas por padrão), 65 casamentos: **JS e Rust
iguais em todos**; forma canônica igual (17.527 bytes, sha256 `f5b0b5d9fcc6…`). Custo de partida e recomendações:
`docs/contratos/redact-regras.md` §10.
