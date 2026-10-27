# Ícones de estado e de área

| Versão | Data | Autor | Status |
|---|---|---|---|
| 1.0 | 2026-10-27 | design-icones-fontes (O0-DS-01.2) | Rodada 2 do design |

## Changelog

- **1.0 (2026-10-27):** 8 ícones de estado e 9 de área (SVG), sprite, dados para o componente React, preview.

## 1. Política

| Tipo | Fonte | Licença |
|---|---|---|
| Controles genéricos (fechar, menu, play, pausa do player, busca…) | `lucide-react` (já no scaffold) | ISC |
| **Estado** (8) e **área** (9) | Próprios, deste documento | Próprios do projeto |
| Ícones da cena (balão, crachá) | Pixel art em `pixel/ui/status-icons.json` (`pixel-art.md` §9.2) | Próprios do projeto |

Cor nunca é o único portador: estado = ícone + rótulo; área = ícone + nome (guia §5.4). Os ícones de estado e de área
são distinguíveis **só pela forma** (coluna P&B do preview).

## 2. Grid e regras

- **24 × 24**, área viva **20 × 20** (2 px de respiro), `viewBox="0 0 24 24"`, sem `width`/`height` no arquivo.
- **Traço 2**, `stroke-linecap="round"`, `stroke-linejoin="round"`, `fill="none"`, `stroke="currentColor"`: herda a cor
  do texto. Pontos de 2 px são segmentos `h.01` com ponta redonda (sem preenchimento).
- **Keylines** (equilíbrio óptico): quadrado 14 × 14 (`stopped`), retângulo paisagem 18–20 × 12–16 (`working`,
  `frontend`, `thinking`), retângulo retrato 11–14 × 16–20 (`delivered`, `mobile`, `seguranca`), círculo de raio 7–8
  (`qa`, `dados`), triângulo com base de 18 (`error`).
- Cantos `rx` 1–2,5. Sem `transform`, sem metadados, sem cor fixa. SVGO (`preset-default`, `floatPrecision: 3`,
  `convertPathData.removeUseless: false` para preservar os pontos `h.01`), arquivo no ponto fixo do SVGO.
- **Tamanhos de uso:** 16 px (densidade alta: `stroke-width={2.25}` → 1,5 px na tela, `STROKE_WIDTH_AT_16`), 20 px e
  24 px (traço 2). Sempre em pixel inteiro.

## 3. Conjunto

| Arquivo | Metáfora | Ícone em pixel correspondente |
|---|---|---|
| `status-working.svg` | teclado | teclado 9 × 9 |
| `status-thinking.svg` | balão com reticências | balão com 3 pontos |
| `status-idle.svg` | xícara com vapor | xícara com vapor |
| `status-paused.svg` | duas barras | duas barras |
| `status-stopped.svg` | quadrado | quadrado |
| `status-error.svg` | triângulo com exclamação | triângulo com exclamação |
| `status-delivered.svg` | folha com visto | folha com visto |
| `status-needs-you.svg` | sino tocando | sino com halo (pulso 100 → 60 %) |
| `area-techlead.svg` | abajur | — |
| `area-frontend.svg` | janela de navegador | — |
| `area-backend.svg` | servidor (2 unidades) | — |
| `area-dados.svg` | cilindro | — |
| `area-infra.svg` | nuvem | — |
| `area-design.svg` | pincel | — |
| `area-qa.svg` | lupa com visto | — |
| `area-seguranca.svg` | cadeado | — |
| `area-mobile.svg` | celular | — |

Arquivos em `packages/brand-assets/icons/` (209–327 bytes cada) + `icons/sprite.svg` (`<symbol id="status-…">` e
`<symbol id="area-…">`, com os atributos de traço no `<symbol>`).

## 4. Como usar

- **Dados (fonte da verdade):** `src/icons.ts` exporta `ICONS` (nome → `viewBox`, rótulo, metáfora e elementos
  `['path' | 'rect' | 'circle' | 'ellipse' | 'line', atributos]`), `ICON_ROOT_ATTRS`, `ICON_NAMES`, `ICON_SIZES` e
  `STROKE_WIDTH_AT_16`, todos reexportados por `@escritorio/brand-assets`. O frontend monta o componente sem copiar SVG:

```tsx
import { ICONS, ICON_ROOT_ATTRS, STROKE_WIDTH_AT_16, type IconName } from '@escritorio/brand-assets';

export function Icon({ name, size = 20, title, className }: { name: IconName; size?: 16 | 20 | 24; title?: string; className?: string }) {
  const icon = ICONS[name];
  return (
    <svg viewBox={icon.viewBox} width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth={size === 16 ? STROKE_WIDTH_AT_16 : ICON_ROOT_ATTRS['stroke-width']}
      strokeLinecap="round" strokeLinejoin="round" className={className}
      aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title ? <title>{title}</title> : null}
      {icon.elements.map(([Tag, attrs], i) => <Tag key={i} {...attrs} />)}
    </svg>
  );
}
```

- **HTML estático:** `<svg><use href="…/icons/sprite.svg#status-error"/></svg>`, com `color` no CSS.
- **Arquivo:** `@escritorio/brand-assets/icons/status-error.svg`.
- Cor recomendada: `status.<id>.300` / `area.<id>.300` sobre `neutral.950`/`900`/`800` (texto/ícone ≥ 5,4:1).

## 5. Gerar e verificar

```sh
pnpm --filter @escritorio/brand-assets icons:build   # SVGs, sprite e docs/design/previews/icones/icons.png
pnpm --filter @escritorio/brand-assets test          # regras de cada SVG + arquivos = saída de src/icons.ts
```

Preview: `docs/design/previews/icones/icons.png` (2×): os 17 ícones a 16, 20 e 24 px sobre `neutral.950` e
`neutral.900` nas cores `.300`, e a coluna só-forma em preto sobre claro.
