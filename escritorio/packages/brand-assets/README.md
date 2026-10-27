# @escritorio/brand-assets

Identidade visual e sonora do app (nome provisório **Abajur**). Dono: lead-design. Guia: `docs/design/brand-guide.md`.

| Pasta                             | Conteúdo                                                             | Gerado por                    |
| --------------------------------- | -------------------------------------------------------------------- | ----------------------------- |
| `palette/palette.json`            | Paleta W3C DTCG 2025.10 (OKLCH + hex)                                | `pnpm palette`                |
| `palette/palette-analysis.json`   | Contraste WCAG 2.2, ΔE OKLab e simulações de daltonismo              | `pnpm palette`                |
| `logos/*.svg`                     | 8 versões do logo + 3 wordmarks (pixel art, `crispEdges`, SVGO)      | `pnpm logos`                  |
| `logos/source/*.json`             | Fontes em grid de pixels: símbolo, símbolo mono, lettering           | à mão                         |
| `app-icon/*.png`, `app.ico`       | Ícone do app 16–512 px e `.ico` multi-tamanho                        | `pnpm app-icon`               |
| `app-icon/source/*.json`          | Grids de 16, 32, 48 e 64 px (o 24 é o símbolo)                       | à mão                         |
| `sounds/sounds.json`              | Receitas procedurais WebAudio (schema em `sounds.schema.json`)       | à mão                         |
| `pixel/**`                        | Kit de pixel art como dados (schema em `pixel/schema.json`)          | `pnpm pixel:generate` + à mão |
| `src/pixel/**`                    | Compositor de referência puro (`@escritorio/brand-assets/pixel`)     | à mão                         |
| `fonts/**`                        | IBM Plex Sans, JetBrains Mono (OFL) e Escritorio Pixel + `fonts.css` | `pnpm fonts:build`            |
| `icons/*.svg`, `icons/sprite.svg` | 8 ícones de estado + 9 de área (dados em `src/icons.ts`)             | `pnpm icons:build`            |

Scripts (rodam direto no Node 24 com type stripping):

```sh
pnpm --filter @escritorio/brand-assets palette     # paleta + análise
pnpm --filter @escritorio/brand-assets logos       # SVGs (já otimizados com SVGO)
pnpm --filter @escritorio/brand-assets app-icon    # PNGs + app.ico
pnpm --filter @escritorio/brand-assets ico:verify  # lista as entradas do app.ico
pnpm --filter @escritorio/brand-assets sounds      # WAVs de escuta em docs/design/previews/sons/
pnpm --filter @escritorio/brand-assets previews    # PNGs de revisão em docs/design/previews/
pnpm --filter @escritorio/brand-assets svg:check   # viewBox, transform, <text>, SVGO ponto fixo
pnpm --filter @escritorio/brand-assets pixel:generate  # body, objetos, layout, fonte pixel, UI da cena e paleta da cena
pnpm --filter @escritorio/brand-assets pixel:validate  # todos os pixel/**/*.json contra pixel/schema.json (ajv strict)
pnpm --filter @escritorio/brand-assets pixel:preview   # PNGs em docs/design/previews/pixel/ (pelo próprio compositor)
pnpm --filter @escritorio/brand-assets pixel:bench     # orçamento RNF-04: tempo para compor tudo
pnpm --filter @escritorio/brand-assets fonts:build     # fontes + fonts.css + verificação fontTools (venv em docs/design/.venv)
pnpm --filter @escritorio/brand-assets icons:build     # SVGs de estado/área, sprite e preview
```

Contratos: `docs/design/pixel-art.md` (cena), `docs/design/tipografia.md` (fontes), `docs/design/icones.md` (ícones).
O Python (fontTools) só roda no venv `docs/design/.venv` com `requirements.txt` deste pacote.

Uso em código:

```ts
import { hex, color, PROVISIONAL_NAME } from '@escritorio/brand-assets';

hex('area.qa.400'); // '#9c9100'
color('primary.400').components; // [L, C, H] em OKLCH
```

Os assets são exportados por caminho: `@escritorio/brand-assets/logos/symbol.svg`,
`@escritorio/brand-assets/app-icon/app.ico`, `@escritorio/brand-assets/sounds/sounds.json`,
`@escritorio/brand-assets/pixel/layout/office-default.json`, `@escritorio/brand-assets/fonts/fonts.css`,
`@escritorio/brand-assets/icons/sprite.svg`. O compositor: `import { composeCharacterFrame } from '@escritorio/brand-assets/pixel'`.
Não há `build`: os assets são versionados e o `src/index.ts` é consumido "just-in-time".
