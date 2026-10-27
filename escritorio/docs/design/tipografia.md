# Tipografia — arquivos, uso e cobertura

| Versão | Data | Autor | Status |
|---|---|---|---|
| 1.0 | 2026-10-27 | design-icones-fontes (O0-DS-01.2) | Rodada 2 do design |

## Changelog

- **1.0 (2026-10-27):** fontes de UI empacotadas (IBM Plex Sans 400–700, JetBrains Mono 400–500, subset latin),
  `fonts.css`, fonte própria `Escritorio Pixel` compilada a partir dos dados da cena, verificação de cobertura com
  fontTools e specimen.

Decisão de famílias e escala: guia de marca §6 e §6.1. Este documento é o "como usar".

## 1. Arquivos (`packages/brand-assets/fonts/`)

| Família CSS | Pesos | Arquivo | Bytes | Glifos | Origem | Licença |
|---|---|---|---:|---:|---|---|
| `IBM Plex Sans` | 400 | `ibm-plex-sans/ibm-plex-sans-latin-400-normal.woff2` | 22.588 | 270 | `@fontsource/ibm-plex-sans@5.3.0` (subset latin) | OFL-1.1 (`ibm-plex-sans/OFL.txt`) |
| `IBM Plex Sans` | 500 | `ibm-plex-sans/ibm-plex-sans-latin-500-normal.woff2` | 24.184 | 270 | idem | idem |
| `IBM Plex Sans` | 600 | `ibm-plex-sans/ibm-plex-sans-latin-600-normal.woff2` | 24.252 | 270 | idem | idem |
| `IBM Plex Sans` | 700 | `ibm-plex-sans/ibm-plex-sans-latin-700-normal.woff2` | 22.832 | 270 | idem | idem |
| `JetBrains Mono` | 400 | `jetbrains-mono/jetbrains-mono-latin-400-normal.woff2` | 21.168 | 394 | `@fontsource/jetbrains-mono@5.3.0` (subset latin) | OFL-1.1 (`jetbrains-mono/OFL.txt`) |
| `JetBrains Mono` | 500 | `jetbrains-mono/jetbrains-mono-latin-500-normal.woff2` | 21.832 | 394 | idem | idem |
| `Escritorio Pixel` | 400 | `escritorio-pixel/EscritorioPixel-Regular.woff2` | 3.612 | 159 | Própria (dados em `pixel/font/escritorio-pixel.json`) | OFL-1.1, autoria do projeto, sem nome reservado (`escritorio-pixel/OFL.txt`) |
| `Escritorio Pixel` | 400 | `escritorio-pixel/EscritorioPixel-Regular.ttf` | 14.836 | 159 | idem (para o app e para ferramentas) | idem |

- Os WOFF2 de UI são **cópias byte a byte** do subset `latin` publicado pelo Fontsource (U+0000–00FF + pontuação geral
  U+2000–206F e alguns extras): cobre o PT-BR inteiro, então o `latin-ext` não é necessário. Itálico não é empacotado.
- Os `OFL.txt` de UI são o `LICENSE` original de cada pacote (copyright IBM Corp. e The JetBrains Mono Project
  Authors), sem alteração. Os nomes reservados das fontes originais não são usados em nada derivado: copiamos os
  arquivos sem modificar.
- `@fontsource/*` são **devDependencies** com versão exata (5.3.0, publicada em 2026-07-19, > 72 h).

## 2. `fonts.css`

`@escritorio/brand-assets/fonts/fonts.css` declara 7 `@font-face` com URLs relativas, `font-display: swap` e
`unicode-range` (fontes de UI), nas famílias exatas do contrato: `IBM Plex Sans`, `JetBrains Mono`, `Escritorio Pixel`.

```css
/* apps/web: importe uma vez (layout raiz) */
@import '@escritorio/brand-assets/fonts/fonts.css';

:root {
  --font-sans: 'IBM Plex Sans', system-ui, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, monospace;
}
body { font-family: var(--font-sans); font-size: 14px; line-height: 20px; }
code, kbd, .mono {
  font-family: var(--font-mono);
  font-variant-ligatures: none; /* guia §6: o comando mostrado é exatamente o executado */
  font-feature-settings: 'calt' 0, 'liga' 0;
}
.num { font-variant-numeric: tabular-nums; }
```

- Com `next/font/local` em vez do CSS: aponte `src` para os mesmos arquivos de `fonts/<família>/` com
  `display: 'swap'` e os mesmos pesos; mantenha o nome de família do contrato (`variable` opcional).
- Electron: os arquivos vão no bundle do renderer (mesma origem `app://escritorio`); nada vem de CDN.

## 3. Cobertura (evidência)

`node scripts/build-fonts.ts` copia, compila, gera o CSS e roda `scripts/fonts/check_fonts.py` (fontTools 4.67.0):

| Arquivo | Bytes | Glifos | UPM | hhea asc/desc/gap | OS/2 typo asc/desc/gap | win asc/desc | Faltando (PT-BR + pontuação + ASCII) | TTX |
|---|---:|---:|---:|---|---|---|---|---|
| escritorio-pixel/EscritorioPixel-Regular.ttf | 14836 | 159 | 1100 | 900/-200/0 | 900/-200/0 | 900/200 | nenhum | ok |
| escritorio-pixel/EscritorioPixel-Regular.woff2 | 3612 | 159 | 1100 | 900/-200/0 | 900/-200/0 | 900/200 | nenhum | ok |
| ibm-plex-sans/ibm-plex-sans-latin-400-normal.woff2 | 22588 | 270 | 1000 | 1025/-275/0 | 1025/-275/0 | 1120/275 | nenhum | ok |
| ibm-plex-sans/ibm-plex-sans-latin-500-normal.woff2 | 24184 | 270 | 1000 | 1025/-275/0 | 1025/-275/0 | 1120/275 | nenhum | ok |
| ibm-plex-sans/ibm-plex-sans-latin-600-normal.woff2 | 24252 | 270 | 1000 | 1025/-275/0 | 1025/-275/0 | 1120/275 | nenhum | ok |
| ibm-plex-sans/ibm-plex-sans-latin-700-normal.woff2 | 22832 | 270 | 1000 | 1025/-275/0 | 1025/-275/0 | 1120/275 | nenhum | ok |
| jetbrains-mono/jetbrains-mono-latin-400-normal.woff2 | 21168 | 394 | 1000 | 1020/-300/0 | 1020/-300/0 | 1020/300 | nenhum | ok |
| jetbrains-mono/jetbrains-mono-latin-500-normal.woff2 | 21832 | 394 | 1000 | 1020/-300/0 | 1020/-300/0 | 1020/300 | nenhum | ok |

Conjunto conferido no `cmap` de **cada** arquivo: `áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ`, `…“”‘’—–ºª` e o ASCII imprimível
(95); na Escritorio Pixel, também os 157 caracteres dos dados (guia §6.1: setas, `· • ×`, `º ª`). Um dump TTX completo
de cada arquivo terminou sem erro.

**Pares da mono (guia §6):** no specimen (`docs/design/previews/fontes/ui-specimen.png`) `0`/`O`, `1`/`l`/`I` e
`rn`/`m` ficam distintos na JetBrains Mono 400 e 500 (zero com ponto, `l` com cauda, `I` com serifas). **A JetBrains
Mono fica**; o plano B (IBM Plex Mono) não foi necessário. A linha de ligaduras do specimen mostra `->`, `=>`, `==` e
`!==` com ligadura porque o renderizador do specimen (resvg) aplica `calt`: na UI elas ficam desligadas pelo CSS acima.
Atenção: o subset latin não tem `≠` nem `→`; para setas na UI use os ícones (lucide) ou o texto.

## 4. Escritorio Pixel

- **Dados:** `packages/brand-assets/pixel/font/escritorio-pixel.json` (gerado por `scripts/pixel/gen-font.ts`), usados
  diretamente pelo compositor da cena (`renderPixelText`). O TTF/WOFF2 é a mesma fonte para quem precisar dela no DOM
  (ex.: um crachá sobreposto em HTML).
- **Compilação:** `scripts/fonts/build_pixel_font.py` (fontTools `FontBuilder`): cada pixel = quadrado de 100 × 100
  unidades, **contornos fundidos** (traçado da borda das células, pontos colineares removidos, externos no sentido
  horário), `.notdef` e U+FFFD = glifo de reserva, `kern` via feaLib (16 pares), datas fixas → **build reproduzível**
  (mesmos bytes a cada execução).
- **Métricas:** **UPM 1100** (desvio deliberado do padrão 1000: com 100 unidades por pixel, a fonte a `font-size: 11px`
  desenha cada pixel do desenho em exatamente 1 px CSS); ascendente 900 (versal 700 + acento 200), descendente −200,
  `lineGap` 0, `sxHeight` 500, `sCapHeight` 700, `USE_TYPO_METRICS` ligado; hhea = typo = win → mesma altura de linha
  (11 px por 11 px de corpo) em Chromium, Windows e macOS, sem corte de acento.
- **Uso:** só em **escala inteira**: `font-size: 11px` (1×), `22px` (2×), `33px` (3×), com
  `-webkit-font-smoothing: none; font-smooth: never; text-rendering: optimizeSpeed;` e `image-rendering: pixelated` no
  canvas. Fora de múltiplo de 11 px o pixel borra — proibido (guia §4.4/§6.1). **Nunca em painel de UI.**
- **Cena:** o motor não usa a fonte do DOM: chama `renderPixelText(texto, { color })` e vira textura (balões em
  `neutral.100` sobre `neutral.950`, crachás em `neutral.950` sobre a cor da área). Texto não confiável (nome de arquivo
  no balão) passa por NFC e controles/bidi viram o glifo de reserva.

## 5. Como regenerar

```powershell
# uma vez (Python só no venv do design; nunca global, nunca dentro de packages/**)
python -m venv docs/design/.venv
docs/design/.venv/Scripts/python -m pip install -r packages/brand-assets/requirements.txt   # fonttools==4.67.0, brotli==1.2.1

pnpm --filter @escritorio/brand-assets fonts:build   # copia, compila, gera fonts.css, verifica e renderiza o specimen
```

`docs/design/.gitignore` ignora `.venv/`.
