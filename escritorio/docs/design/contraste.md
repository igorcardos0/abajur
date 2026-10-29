# Contraste WCAG 2.2 dos tokens

> Gerado por `pnpm --filter @escritorio/design-tokens build` (script `scripts/lib/contrast.ts`) a partir de
> `packages/design-tokens/contrast-pairs.json` e dos valores resolvidos de `tokens.json`. Não edite à mão.
> O teste `src/contrast.test.ts` falha se algum par ficar abaixo do alvo.

- Pares verificados: **541**. Abaixo do alvo: **0**.
- Alvos: texto 4,5:1; texto grande (≥ 24 px, ou ≥ 18,66 px em negrito) 3:1; componente e foco 3:1;
  desabilitado 3:1 por política do app (a WCAG isenta).
- Só tema escuro na v1. Razões arredondadas para baixo em 2 casas.

## Resumo por tipo

| Tipo | Pares | Pior caso | Razão |
|---|---:|---|---:|
| texto (4,5:1) | 318 | `color.fg.tertiary` sobre `color.surface.raised` | 4,96:1 |
| texto grande (3:1) | 0 | — | — |
| componente (3:1) | 207 | `color.status.error.soft.border` sobre `color.status.error.soft.bg` | 3,07:1 |
| foco (3:1) | 12 | `color.focus.ring` sobre `color.surface.selected` | 4,02:1 |
| desabilitado (3:1, política do app; isento pela WCAG) | 4 | `color.fg.disabled` sobre `color.surface.raised` | 3,29:1 |

## Todos os pares

| # | Frente | Fundo | Uso | Tipo | Razão | Alvo | Resultado |
|---:|---|---|---|---|---:|---:|---|
| 1 | `color.fg.strong` #f8f2ee | `color.surface.app` #18120e | Título sobre fundo da janela | text | 16,72:1 | 4,50 | ok |
| 2 | `color.fg.primary` #ede4df | `color.surface.app` #18120e | Corpo sobre fundo da janela | text | 14,81:1 | 4,50 | ok |
| 3 | `color.fg.secondary` #c3b6ad | `color.surface.app` #18120e | Texto secundário sobre fundo da janela | text | 9,37:1 | 4,50 | ok |
| 4 | `color.fg.strong` #f8f2ee | `color.surface.base` #241c17 | Título sobre painel/cartão | text | 15,09:1 | 4,50 | ok |
| 5 | `color.fg.primary` #ede4df | `color.surface.base` #241c17 | Corpo sobre painel/cartão | text | 13,37:1 | 4,50 | ok |
| 6 | `color.fg.secondary` #c3b6ad | `color.surface.base` #241c17 | Texto secundário sobre painel/cartão | text | 8,46:1 | 4,50 | ok |
| 7 | `color.fg.strong` #f8f2ee | `color.surface.raised` #332b24 | Título sobre campo/menu | text | 12,51:1 | 4,50 | ok |
| 8 | `color.fg.primary` #ede4df | `color.surface.raised` #332b24 | Corpo sobre campo/menu | text | 11,08:1 | 4,50 | ok |
| 9 | `color.fg.secondary` #c3b6ad | `color.surface.raised` #332b24 | Texto secundário sobre campo/menu | text | 7,02:1 | 4,50 | ok |
| 10 | `color.fg.strong` #f8f2ee | `color.surface.selected` #4a4039 | Título sobre linha selecionada | text | 9,08:1 | 4,50 | ok |
| 11 | `color.fg.primary` #ede4df | `color.surface.selected` #4a4039 | Corpo sobre linha selecionada | text | 8,04:1 | 4,50 | ok |
| 12 | `color.fg.secondary` #c3b6ad | `color.surface.selected` #4a4039 | Texto secundário sobre linha selecionada | text | 5,09:1 | 4,50 | ok |
| 13 | `color.fg.strong` #f8f2ee | `color.surface.hover` #332b24 | Título sobre item em hover | text | 12,51:1 | 4,50 | ok |
| 14 | `color.fg.primary` #ede4df | `color.surface.hover` #332b24 | Corpo sobre item em hover | text | 11,08:1 | 4,50 | ok |
| 15 | `color.fg.secondary` #c3b6ad | `color.surface.hover` #332b24 | Texto secundário sobre item em hover | text | 7,02:1 | 4,50 | ok |
| 16 | `color.fg.strong` #f8f2ee | `color.surface.pressed` #4a4039 | Título sobre item em hover de menu | text | 9,08:1 | 4,50 | ok |
| 17 | `color.fg.primary` #ede4df | `color.surface.pressed` #4a4039 | Corpo sobre item em hover de menu | text | 8,04:1 | 4,50 | ok |
| 18 | `color.fg.secondary` #c3b6ad | `color.surface.pressed` #4a4039 | Texto secundário sobre item em hover de menu | text | 5,09:1 | 4,50 | ok |
| 19 | `color.fg.strong` #f8f2ee | `color.surface.inset` #18120e | Título sobre bloco embutido | text | 16,72:1 | 4,50 | ok |
| 20 | `color.fg.primary` #ede4df | `color.surface.inset` #18120e | Corpo sobre bloco embutido | text | 14,81:1 | 4,50 | ok |
| 21 | `color.fg.secondary` #c3b6ad | `color.surface.inset` #18120e | Texto secundário sobre bloco embutido | text | 9,37:1 | 4,50 | ok |
| 22 | `color.fg.tertiary` #a6988e | `color.surface.app` #18120e | Metadado sobre fundo da janela | text | 6,63:1 | 4,50 | ok |
| 23 | `color.fg.tertiary` #a6988e | `color.surface.base` #241c17 | Metadado sobre painel/cartão | text | 5,98:1 | 4,50 | ok |
| 24 | `color.fg.tertiary` #a6988e | `color.surface.raised` #332b24 | Metadado sobre campo/menu | text | 4,96:1 | 4,50 | ok |
| 25 | `color.fg.tertiary` #a6988e | `color.surface.inset` #18120e | Metadado sobre bloco embutido | text | 6,63:1 | 4,50 | ok |
| 26 | `color.fg.disabled` #86796f | `color.surface.base` #241c17 | Rótulo desabilitado sobre painel/cartão | disabled | 3,97:1 | 3,00 | ok |
| 27 | `color.fg.disabled` #86796f | `color.surface.raised` #332b24 | Rótulo desabilitado sobre campo/menu | disabled | 3,29:1 | 3,00 | ok |
| 28 | `color.fg.link` #f8b35f | `color.surface.app` #18120e | Link sobre fundo da janela | text | 10,25:1 | 4,50 | ok |
| 29 | `color.fg.link` #f8b35f | `color.surface.base` #241c17 | Link sobre painel/cartão | text | 9,25:1 | 4,50 | ok |
| 30 | `color.fg.link` #f8b35f | `color.surface.raised` #332b24 | Link sobre campo/menu | text | 7,67:1 | 4,50 | ok |
| 31 | `color.fg.link` #f8b35f | `color.surface.selected` #4a4039 | Link sobre linha selecionada | text | 5,56:1 | 4,50 | ok |
| 32 | `color.fg.link` #f8b35f | `color.surface.inset` #18120e | Link sobre bloco embutido | text | 10,25:1 | 4,50 | ok |
| 33 | `color.fg.link-hover` #fed09b | `color.surface.app` #18120e | Link em hover sobre fundo da janela | text | 12,99:1 | 4,50 | ok |
| 34 | `color.fg.link-hover` #fed09b | `color.surface.base` #241c17 | Link em hover sobre painel/cartão | text | 11,73:1 | 4,50 | ok |
| 35 | `color.fg.link-hover` #fed09b | `color.surface.raised` #332b24 | Link em hover sobre campo/menu | text | 9,73:1 | 4,50 | ok |
| 36 | `color.fg.on-accent` #18120e | `color.accent.fill` #e39200 | Texto sobre fill | text | 7,40:1 | 4,50 | ok |
| 37 | `color.fg.on-accent` #18120e | `color.accent.fill-hover` #f8b35f | Texto sobre fill-hover | text | 10,25:1 | 4,50 | ok |
| 38 | `color.fg.on-accent` #18120e | `color.accent.fill-pressed` #bf7900 | Texto sobre fill-pressed | text | 5,25:1 | 4,50 | ok |
| 39 | `color.fg.on-inverse` #18120e | `color.surface.inverse` #ede4df | Texto sobre fundo invertido | text | 14,81:1 | 4,50 | ok |
| 40 | `color.line.component` #86796f | `color.surface.app` #18120e | Borda de componente sobre fundo da janela | component | 4,39:1 | 3,00 | ok |
| 41 | `color.line.strong` #a6988e | `color.surface.app` #18120e | Borda em hover sobre fundo da janela | component | 6,63:1 | 3,00 | ok |
| 42 | `color.line.focus` #e39200 | `color.surface.app` #18120e | Borda de campo com foco sobre fundo da janela | focus | 7,40:1 | 3,00 | ok |
| 43 | `color.line.component` #86796f | `color.surface.base` #241c17 | Borda de componente sobre painel/cartão | component | 3,97:1 | 3,00 | ok |
| 44 | `color.line.strong` #a6988e | `color.surface.base` #241c17 | Borda em hover sobre painel/cartão | component | 5,98:1 | 3,00 | ok |
| 45 | `color.line.focus` #e39200 | `color.surface.base` #241c17 | Borda de campo com foco sobre painel/cartão | focus | 6,68:1 | 3,00 | ok |
| 46 | `color.line.component` #86796f | `color.surface.raised` #332b24 | Borda de componente sobre campo/menu | component | 3,29:1 | 3,00 | ok |
| 47 | `color.line.strong` #a6988e | `color.surface.raised` #332b24 | Borda em hover sobre campo/menu | component | 4,96:1 | 3,00 | ok |
| 48 | `color.line.focus` #e39200 | `color.surface.raised` #332b24 | Borda de campo com foco sobre campo/menu | focus | 5,54:1 | 3,00 | ok |
| 49 | `color.focus.ring` #e39200 | `color.surface.app` #18120e | Anel de foco sobre fundo da janela | focus | 7,40:1 | 3,00 | ok |
| 50 | `color.focus.ring` #e39200 | `color.surface.base` #241c17 | Anel de foco sobre painel/cartão | focus | 6,68:1 | 3,00 | ok |
| 51 | `color.focus.ring` #e39200 | `color.surface.raised` #332b24 | Anel de foco sobre campo/menu | focus | 5,54:1 | 3,00 | ok |
| 52 | `color.focus.ring` #e39200 | `color.surface.selected` #4a4039 | Anel de foco sobre linha selecionada | focus | 4,02:1 | 3,00 | ok |
| 53 | `color.focus.ring` #e39200 | `color.surface.inset` #18120e | Anel de foco sobre bloco embutido | focus | 7,40:1 | 3,00 | ok |
| 54 | `color.focus.ring` #e39200 | `color.surface.pressed` #4a4039 | Anel de foco sobre item em hover de menu | focus | 4,02:1 | 3,00 | ok |
| 55 | `color.focus.ring` #e39200 | `color.accent.soft.bg` #3d2400 | Anel de foco sobre destaque âmbar suave | focus | 5,77:1 | 3,00 | ok |
| 56 | `color.accent.text` #f8b35f | `color.surface.app` #18120e | Texto âmbar sobre fundo da janela | text | 10,25:1 | 4,50 | ok |
| 57 | `color.accent.fill` #e39200 | `color.surface.app` #18120e | Indicador/preenchimento âmbar sobre fundo da janela | component | 7,40:1 | 3,00 | ok |
| 58 | `color.accent.text` #f8b35f | `color.surface.base` #241c17 | Texto âmbar sobre painel/cartão | text | 9,25:1 | 4,50 | ok |
| 59 | `color.accent.fill` #e39200 | `color.surface.base` #241c17 | Indicador/preenchimento âmbar sobre painel/cartão | component | 6,68:1 | 3,00 | ok |
| 60 | `color.accent.text` #f8b35f | `color.surface.raised` #332b24 | Texto âmbar sobre campo/menu | text | 7,67:1 | 4,50 | ok |
| 61 | `color.accent.fill` #e39200 | `color.surface.raised` #332b24 | Indicador/preenchimento âmbar sobre campo/menu | component | 5,54:1 | 3,00 | ok |
| 62 | `color.accent.fill` #e39200 | `color.surface.selected` #4a4039 | Barra de item selecionado | component | 4,02:1 | 3,00 | ok |
| 63 | `color.accent.soft.text` #fed09b | `color.accent.soft.bg` #3d2400 | Texto sobre âmbar suave | text | 10,13:1 | 4,50 | ok |
| 64 | `color.accent.soft.border` #bf7900 | `color.accent.soft.bg` #3d2400 | Borda do âmbar suave | component | 4,10:1 | 3,00 | ok |
| 65 | `color.area.techlead.text` #f7cc74 | `color.surface.app` #18120e | Área techlead: texto sobre fundo da janela | text | 12,23:1 | 4,50 | ok |
| 66 | `color.area.techlead.text` #f7cc74 | `color.surface.base` #241c17 | Área techlead: texto sobre painel/cartão | text | 11,04:1 | 4,50 | ok |
| 67 | `color.area.techlead.text` #f7cc74 | `color.surface.raised` #332b24 | Área techlead: texto sobre campo/menu | text | 9,15:1 | 4,50 | ok |
| 68 | `color.area.techlead.text` #f7cc74 | `color.surface.inset` #18120e | Área techlead: texto sobre bloco embutido | text | 12,23:1 | 4,50 | ok |
| 69 | `color.area.techlead.base` #e3ac26 | `color.surface.app` #18120e | Área techlead: ponto/ícone sobre fundo da janela | component | 9,00:1 | 3,00 | ok |
| 70 | `color.area.techlead.base` #e3ac26 | `color.surface.base` #241c17 | Área techlead: ponto/ícone sobre painel/cartão | component | 8,13:1 | 3,00 | ok |
| 71 | `color.area.techlead.base` #e3ac26 | `color.surface.raised` #332b24 | Área techlead: ponto/ícone sobre campo/menu | component | 6,74:1 | 3,00 | ok |
| 72 | `color.area.techlead.soft.text` #fcdfa8 | `color.area.techlead.soft.bg` #3e2c00 | Área techlead: chip suave | text | 10,38:1 | 4,50 | ok |
| 73 | `color.area.techlead.soft.border` #c29101 | `color.area.techlead.soft.bg` #3e2c00 | Área techlead: borda do chip suave | component | 4,69:1 | 3,00 | ok |
| 74 | `color.area.techlead.solid.text` #18120e | `color.area.techlead.solid.bg` #e3ac26 | Área techlead: chip sólido | text | 9,00:1 | 4,50 | ok |
| 75 | `color.area.techlead.solid.text` #18120e | `color.area.techlead.solid.bg-hover` #f7cc74 | Área techlead: chip sólido em hover | text | 12,23:1 | 4,50 | ok |
| 76 | `color.area.frontend.text` #ffbdaf | `color.surface.app` #18120e | Área frontend: texto sobre fundo da janela | text | 11,61:1 | 4,50 | ok |
| 77 | `color.area.frontend.text` #ffbdaf | `color.surface.base` #241c17 | Área frontend: texto sobre painel/cartão | text | 10,49:1 | 4,50 | ok |
| 78 | `color.area.frontend.text` #ffbdaf | `color.surface.raised` #332b24 | Área frontend: texto sobre campo/menu | text | 8,69:1 | 4,50 | ok |
| 79 | `color.area.frontend.text` #ffbdaf | `color.surface.inset` #18120e | Área frontend: texto sobre bloco embutido | text | 11,61:1 | 4,50 | ok |
| 80 | `color.area.frontend.base` #ff8f79 | `color.surface.app` #18120e | Área frontend: ponto/ícone sobre fundo da janela | component | 8,35:1 | 3,00 | ok |
| 81 | `color.area.frontend.base` #ff8f79 | `color.surface.base` #241c17 | Área frontend: ponto/ícone sobre painel/cartão | component | 7,54:1 | 3,00 | ok |
| 82 | `color.area.frontend.base` #ff8f79 | `color.surface.raised` #332b24 | Área frontend: ponto/ícone sobre campo/menu | component | 6,25:1 | 3,00 | ok |
| 83 | `color.area.frontend.soft.text` #ffd6ce | `color.area.frontend.soft.bg` #501a11 | Área frontend: chip suave | text | 10,52:1 | 4,50 | ok |
| 84 | `color.area.frontend.soft.border` #e46f59 | `color.area.frontend.soft.bg` #501a11 | Área frontend: borda do chip suave | component | 4,48:1 | 3,00 | ok |
| 85 | `color.area.frontend.solid.text` #18120e | `color.area.frontend.solid.bg` #ff8f79 | Área frontend: chip sólido | text | 8,35:1 | 4,50 | ok |
| 86 | `color.area.frontend.solid.text` #18120e | `color.area.frontend.solid.bg-hover` #ffbdaf | Área frontend: chip sólido em hover | text | 11,61:1 | 4,50 | ok |
| 87 | `color.area.backend.text` #7fd9a3 | `color.surface.app` #18120e | Área backend: texto sobre fundo da janela | text | 10,91:1 | 4,50 | ok |
| 88 | `color.area.backend.text` #7fd9a3 | `color.surface.base` #241c17 | Área backend: texto sobre painel/cartão | text | 9,85:1 | 4,50 | ok |
| 89 | `color.area.backend.text` #7fd9a3 | `color.surface.raised` #332b24 | Área backend: texto sobre campo/menu | text | 8,17:1 | 4,50 | ok |
| 90 | `color.area.backend.text` #7fd9a3 | `color.surface.inset` #18120e | Área backend: texto sobre bloco embutido | text | 10,91:1 | 4,50 | ok |
| 91 | `color.area.backend.base` #41c17d | `color.surface.app` #18120e | Área backend: ponto/ícone sobre fundo da janela | component | 8,08:1 | 3,00 | ok |
| 92 | `color.area.backend.base` #41c17d | `color.surface.base` #241c17 | Área backend: ponto/ícone sobre painel/cartão | component | 7,29:1 | 3,00 | ok |
| 93 | `color.area.backend.base` #41c17d | `color.surface.raised` #332b24 | Área backend: ponto/ícone sobre campo/menu | component | 6,05:1 | 3,00 | ok |
| 94 | `color.area.backend.soft.text` #b0e9c4 | `color.area.backend.soft.bg` #00341b | Área backend: chip suave | text | 10,15:1 | 4,50 | ok |
| 95 | `color.area.backend.soft.border` #13a563 | `color.area.backend.soft.bg` #00341b | Área backend: borda do chip suave | component | 4,37:1 | 3,00 | ok |
| 96 | `color.area.backend.solid.text` #18120e | `color.area.backend.solid.bg` #41c17d | Área backend: chip sólido | text | 8,08:1 | 4,50 | ok |
| 97 | `color.area.backend.solid.text` #18120e | `color.area.backend.solid.bg-hover` #7fd9a3 | Área backend: chip sólido em hover | text | 10,91:1 | 4,50 | ok |
| 98 | `color.area.dados.text` #4eb8dc | `color.surface.app` #18120e | Área dados: texto sobre fundo da janela | text | 8,14:1 | 4,50 | ok |
| 99 | `color.area.dados.text` #4eb8dc | `color.surface.base` #241c17 | Área dados: texto sobre painel/cartão | text | 7,35:1 | 4,50 | ok |
| 100 | `color.area.dados.text` #4eb8dc | `color.surface.raised` #332b24 | Área dados: texto sobre campo/menu | text | 6,09:1 | 4,50 | ok |
| 101 | `color.area.dados.text` #4eb8dc | `color.surface.inset` #18120e | Área dados: texto sobre bloco embutido | text | 8,14:1 | 4,50 | ok |
| 102 | `color.area.dados.base` #009cc4 | `color.surface.app` #18120e | Área dados: ponto/ícone sobre fundo da janela | component | 5,78:1 | 3,00 | ok |
| 103 | `color.area.dados.base` #009cc4 | `color.surface.base` #241c17 | Área dados: ponto/ícone sobre painel/cartão | component | 5,22:1 | 3,00 | ok |
| 104 | `color.area.dados.base` #009cc4 | `color.surface.raised` #332b24 | Área dados: ponto/ícone sobre campo/menu | component | 4,33:1 | 3,00 | ok |
| 105 | `color.area.dados.soft.text` #95d4ed | `color.area.dados.soft.bg` #002733 | Área dados: chip suave | text | 9,65:1 | 4,50 | ok |
| 106 | `color.area.dados.soft.border` #007fa0 | `color.area.dados.soft.bg` #002733 | Área dados: borda do chip suave | component | 3,39:1 | 3,00 | ok |
| 107 | `color.area.dados.solid.text` #18120e | `color.area.dados.solid.bg` #009cc4 | Área dados: chip sólido | text | 5,78:1 | 4,50 | ok |
| 108 | `color.area.dados.solid.text` #18120e | `color.area.dados.solid.bg-hover` #4eb8dc | Área dados: chip sólido em hover | text | 8,14:1 | 4,50 | ok |
| 109 | `color.area.infra.text` #9ba1f2 | `color.surface.app` #18120e | Área infra: texto sobre fundo da janela | text | 7,75:1 | 4,50 | ok |
| 110 | `color.area.infra.text` #9ba1f2 | `color.surface.base` #241c17 | Área infra: texto sobre painel/cartão | text | 6,99:1 | 4,50 | ok |
| 111 | `color.area.infra.text` #9ba1f2 | `color.surface.raised` #332b24 | Área infra: texto sobre campo/menu | text | 5,80:1 | 4,50 | ok |
| 112 | `color.area.infra.text` #9ba1f2 | `color.surface.inset` #18120e | Área infra: texto sobre bloco embutido | text | 7,75:1 | 4,50 | ok |
| 113 | `color.area.infra.base` #7d80e6 | `color.surface.app` #18120e | Área infra: ponto/ícone sobre fundo da janela | component | 5,39:1 | 3,00 | ok |
| 114 | `color.area.infra.base` #7d80e6 | `color.surface.base` #241c17 | Área infra: ponto/ícone sobre painel/cartão | component | 4,86:1 | 3,00 | ok |
| 115 | `color.area.infra.base` #7d80e6 | `color.surface.raised` #332b24 | Área infra: ponto/ícone sobre campo/menu | component | 4,03:1 | 3,00 | ok |
| 116 | `color.area.infra.soft.text` #bfc5fc | `color.area.infra.soft.bg` #1c1b48 | Área infra: chip suave | text | 9,70:1 | 4,50 | ok |
| 117 | `color.area.infra.soft.border` #6465c8 | `color.area.infra.soft.bg` #1c1b48 | Área infra: borda do chip suave | component | 3,26:1 | 3,00 | ok |
| 118 | `color.area.infra.solid.text` #18120e | `color.area.infra.solid.bg` #7d80e6 | Área infra: chip sólido | text | 5,39:1 | 4,50 | ok |
| 119 | `color.area.infra.solid.text` #18120e | `color.area.infra.solid.bg-hover` #9ba1f2 | Área infra: chip sólido em hover | text | 7,75:1 | 4,50 | ok |
| 120 | `color.area.design.text` #e894c2 | `color.surface.app` #18120e | Área design: texto sobre fundo da janela | text | 8,34:1 | 4,50 | ok |
| 121 | `color.area.design.text` #e894c2 | `color.surface.base` #241c17 | Área design: texto sobre painel/cartão | text | 7,53:1 | 4,50 | ok |
| 122 | `color.area.design.text` #e894c2 | `color.surface.raised` #332b24 | Área design: texto sobre campo/menu | text | 6,24:1 | 4,50 | ok |
| 123 | `color.area.design.text` #e894c2 | `color.surface.inset` #18120e | Área design: texto sobre bloco embutido | text | 8,34:1 | 4,50 | ok |
| 124 | `color.area.design.base` #d66daa | `color.surface.app` #18120e | Área design: ponto/ícone sobre fundo da janela | component | 5,85:1 | 3,00 | ok |
| 125 | `color.area.design.base` #d66daa | `color.surface.base` #241c17 | Área design: ponto/ícone sobre painel/cartão | component | 5,28:1 | 3,00 | ok |
| 126 | `color.area.design.base` #d66daa | `color.surface.raised` #332b24 | Área design: ponto/ícone sobre campo/menu | component | 4,38:1 | 3,00 | ok |
| 127 | `color.area.design.soft.text` #f6bbda | `color.area.design.soft.bg` #40102e | Área design: chip suave | text | 9,79:1 | 4,50 | ok |
| 128 | `color.area.design.soft.border` #b8518e | `color.area.design.soft.bg` #40102e | Área design: borda do chip suave | component | 3,45:1 | 3,00 | ok |
| 129 | `color.area.design.solid.text` #18120e | `color.area.design.solid.bg` #d66daa | Área design: chip sólido | text | 5,85:1 | 4,50 | ok |
| 130 | `color.area.design.solid.text` #18120e | `color.area.design.solid.bg-hover` #e894c2 | Área design: chip sólido em hover | text | 8,34:1 | 4,50 | ok |
| 131 | `color.area.qa.text` #b6ad4e | `color.surface.app` #18120e | Área qa: texto sobre fundo da janela | text | 8,02:1 | 4,50 | ok |
| 132 | `color.area.qa.text` #b6ad4e | `color.surface.base` #241c17 | Área qa: texto sobre painel/cartão | text | 7,24:1 | 4,50 | ok |
| 133 | `color.area.qa.text` #b6ad4e | `color.surface.raised` #332b24 | Área qa: texto sobre campo/menu | text | 6,00:1 | 4,50 | ok |
| 134 | `color.area.qa.text` #b6ad4e | `color.surface.inset` #18120e | Área qa: texto sobre bloco embutido | text | 8,02:1 | 4,50 | ok |
| 135 | `color.area.qa.base` #9c9100 | `color.surface.app` #18120e | Área qa: ponto/ícone sobre fundo da janela | component | 5,71:1 | 3,00 | ok |
| 136 | `color.area.qa.base` #9c9100 | `color.surface.base` #241c17 | Área qa: ponto/ícone sobre painel/cartão | component | 5,15:1 | 3,00 | ok |
| 137 | `color.area.qa.base` #9c9100 | `color.surface.raised` #332b24 | Área qa: ponto/ícone sobre campo/menu | component | 4,27:1 | 3,00 | ok |
| 138 | `color.area.qa.soft.text` #d2cd91 | `color.area.qa.soft.bg` #272300 | Área qa: chip suave | text | 9,70:1 | 4,50 | ok |
| 139 | `color.area.qa.soft.border` #7f7500 | `color.area.qa.soft.bg` #272300 | Área qa: borda do chip suave | component | 3,35:1 | 3,00 | ok |
| 140 | `color.area.qa.solid.text` #18120e | `color.area.qa.solid.bg` #9c9100 | Área qa: chip sólido | text | 5,71:1 | 4,50 | ok |
| 141 | `color.area.qa.solid.text` #18120e | `color.area.qa.solid.bg-hover` #b6ad4e | Área qa: chip sólido em hover | text | 8,02:1 | 4,50 | ok |
| 142 | `color.area.seguranca.text` #d0b7ff | `color.surface.app` #18120e | Área seguranca: texto sobre fundo da janela | text | 10,51:1 | 4,50 | ok |
| 143 | `color.area.seguranca.text` #d0b7ff | `color.surface.base` #241c17 | Área seguranca: texto sobre painel/cartão | text | 9,49:1 | 4,50 | ok |
| 144 | `color.area.seguranca.text` #d0b7ff | `color.surface.raised` #332b24 | Área seguranca: texto sobre campo/menu | text | 7,87:1 | 4,50 | ok |
| 145 | `color.area.seguranca.text` #d0b7ff | `color.surface.inset` #18120e | Área seguranca: texto sobre bloco embutido | text | 10,51:1 | 4,50 | ok |
| 146 | `color.area.seguranca.base` #b891f9 | `color.surface.app` #18120e | Área seguranca: ponto/ícone sobre fundo da janela | component | 7,47:1 | 3,00 | ok |
| 147 | `color.area.seguranca.base` #b891f9 | `color.surface.base` #241c17 | Área seguranca: ponto/ícone sobre painel/cartão | component | 6,74:1 | 3,00 | ok |
| 148 | `color.area.seguranca.base` #b891f9 | `color.surface.raised` #332b24 | Área seguranca: ponto/ícone sobre campo/menu | component | 5,59:1 | 3,00 | ok |
| 149 | `color.area.seguranca.soft.text` #e1d2ff | `color.area.seguranca.soft.bg` #321f4d | Área seguranca: chip suave | text | 10,33:1 | 4,50 | ok |
| 150 | `color.area.seguranca.soft.border` #9c76da | `color.area.seguranca.soft.bg` #321f4d | Área seguranca: borda do chip suave | component | 4,18:1 | 3,00 | ok |
| 151 | `color.area.seguranca.solid.text` #18120e | `color.area.seguranca.solid.bg` #b891f9 | Área seguranca: chip sólido | text | 7,47:1 | 4,50 | ok |
| 152 | `color.area.seguranca.solid.text` #18120e | `color.area.seguranca.solid.bg-hover` #d0b7ff | Área seguranca: chip sólido em hover | text | 10,51:1 | 4,50 | ok |
| 153 | `color.area.mobile.text` #77f0ec | `color.surface.app` #18120e | Área mobile: texto sobre fundo da janela | text | 13,66:1 | 4,50 | ok |
| 154 | `color.area.mobile.text` #77f0ec | `color.surface.base` #241c17 | Área mobile: texto sobre painel/cartão | text | 12,33:1 | 4,50 | ok |
| 155 | `color.area.mobile.text` #77f0ec | `color.surface.raised` #332b24 | Área mobile: texto sobre campo/menu | text | 10,22:1 | 4,50 | ok |
| 156 | `color.area.mobile.text` #77f0ec | `color.surface.inset` #18120e | Área mobile: texto sobre bloco embutido | text | 13,66:1 | 4,50 | ok |
| 157 | `color.area.mobile.base` #01d7d3 | `color.surface.app` #18120e | Área mobile: ponto/ícone sobre fundo da janela | component | 10,30:1 | 3,00 | ok |
| 158 | `color.area.mobile.base` #01d7d3 | `color.surface.base` #241c17 | Área mobile: ponto/ícone sobre painel/cartão | component | 9,30:1 | 3,00 | ok |
| 159 | `color.area.mobile.base` #01d7d3 | `color.surface.raised` #332b24 | Área mobile: ponto/ícone sobre campo/menu | component | 7,71:1 | 3,00 | ok |
| 160 | `color.area.mobile.soft.text` #adf7f3 | `color.area.mobile.soft.bg` #003938 | Área mobile: chip suave | text | 10,57:1 | 4,50 | ok |
| 161 | `color.area.mobile.soft.border` #00b7b3 | `color.area.mobile.soft.bg` #003938 | Área mobile: borda do chip suave | component | 5,12:1 | 3,00 | ok |
| 162 | `color.area.mobile.solid.text` #18120e | `color.area.mobile.solid.bg` #01d7d3 | Área mobile: chip sólido | text | 10,30:1 | 4,50 | ok |
| 163 | `color.area.mobile.solid.text` #18120e | `color.area.mobile.solid.bg-hover` #77f0ec | Área mobile: chip sólido em hover | text | 13,66:1 | 4,50 | ok |
| 164 | `color.area.video.text` #ccf29d | `color.surface.app` #18120e | Área video: texto sobre fundo da janela | text | 14,80:1 | 4,50 | ok |
| 165 | `color.area.video.text` #ccf29d | `color.surface.base` #241c17 | Área video: texto sobre painel/cartão | text | 13,36:1 | 4,50 | ok |
| 166 | `color.area.video.text` #ccf29d | `color.surface.raised` #332b24 | Área video: texto sobre campo/menu | text | 11,08:1 | 4,50 | ok |
| 167 | `color.area.video.text` #ccf29d | `color.surface.inset` #18120e | Área video: texto sobre bloco embutido | text | 14,80:1 | 4,50 | ok |
| 168 | `color.area.video.base` #a9d868 | `color.surface.app` #18120e | Área video: ponto/ícone sobre fundo da janela | component | 11,23:1 | 3,00 | ok |
| 169 | `color.area.video.base` #a9d868 | `color.surface.base` #241c17 | Área video: ponto/ícone sobre painel/cartão | component | 10,13:1 | 3,00 | ok |
| 170 | `color.area.video.base` #a9d868 | `color.surface.raised` #332b24 | Área video: ponto/ícone sobre campo/menu | component | 8,40:1 | 3,00 | ok |
| 171 | `color.area.video.soft.text` #def8c0 | `color.area.video.soft.bg` #283b02 | Área video: chip suave | text | 10,65:1 | 4,50 | ok |
| 172 | `color.area.video.soft.border` #8ebb4a | `color.area.video.soft.bg` #283b02 | Área video: borda do chip suave | component | 5,45:1 | 3,00 | ok |
| 173 | `color.area.video.solid.text` #18120e | `color.area.video.solid.bg` #a9d868 | Área video: chip sólido | text | 11,23:1 | 4,50 | ok |
| 174 | `color.area.video.solid.text` #18120e | `color.area.video.solid.bg-hover` #ccf29d | Área video: chip sólido em hover | text | 14,80:1 | 4,50 | ok |
| 175 | `color.status.working.text` #9ae0a4 | `color.surface.app` #18120e | Estado working: texto sobre fundo da janela | text | 11,99:1 | 4,50 | ok |
| 176 | `color.status.working.text` #9ae0a4 | `color.surface.base` #241c17 | Estado working: texto sobre painel/cartão | text | 10,82:1 | 4,50 | ok |
| 177 | `color.status.working.text` #9ae0a4 | `color.surface.raised` #332b24 | Estado working: texto sobre campo/menu | text | 8,97:1 | 4,50 | ok |
| 178 | `color.status.working.text` #9ae0a4 | `color.surface.inset` #18120e | Estado working: texto sobre bloco embutido | text | 11,99:1 | 4,50 | ok |
| 179 | `color.status.working.base` #6bc87b | `color.surface.app` #18120e | Estado working: ponto/ícone sobre fundo da janela | component | 8,98:1 | 3,00 | ok |
| 180 | `color.status.working.base` #6bc87b | `color.surface.base` #241c17 | Estado working: ponto/ícone sobre painel/cartão | component | 8,11:1 | 3,00 | ok |
| 181 | `color.status.working.base` #6bc87b | `color.surface.raised` #332b24 | Estado working: ponto/ícone sobre campo/menu | component | 6,72:1 | 3,00 | ok |
| 182 | `color.status.working.soft.text` #bfedc4 | `color.status.working.soft.bg` #083715 | Estado working: chip suave | text | 10,28:1 | 4,50 | ok |
| 183 | `color.status.working.soft.border` #4eab60 | `color.status.working.soft.bg` #083715 | Estado working: borda do chip suave | component | 4,66:1 | 3,00 | ok |
| 184 | `color.status.working.solid.text` #18120e | `color.status.working.solid.bg` #6bc87b | Estado working: chip sólido | text | 8,98:1 | 4,50 | ok |
| 185 | `color.status.working.solid.text` #18120e | `color.status.working.solid.bg-hover` #9ae0a4 | Estado working: chip sólido em hover | text | 11,99:1 | 4,50 | ok |
| 186 | `color.status.thinking.text` #d6cfff | `color.surface.app` #18120e | Estado thinking: texto sobre fundo da janela | text | 12,57:1 | 4,50 | ok |
| 187 | `color.status.thinking.text` #d6cfff | `color.surface.base` #241c17 | Estado thinking: texto sobre painel/cartão | text | 11,35:1 | 4,50 | ok |
| 188 | `color.status.thinking.text` #d6cfff | `color.surface.raised` #332b24 | Estado thinking: texto sobre campo/menu | text | 9,41:1 | 4,50 | ok |
| 189 | `color.status.thinking.text` #d6cfff | `color.surface.inset` #18120e | Estado thinking: texto sobre bloco embutido | text | 12,57:1 | 4,50 | ok |
| 190 | `color.status.thinking.base` #baabff | `color.surface.app` #18120e | Estado thinking: ponto/ícone sobre fundo da janela | component | 9,15:1 | 3,00 | ok |
| 191 | `color.status.thinking.base` #baabff | `color.surface.base` #241c17 | Estado thinking: ponto/ícone sobre painel/cartão | component | 8,26:1 | 3,00 | ok |
| 192 | `color.status.thinking.base` #baabff | `color.surface.raised` #332b24 | Estado thinking: ponto/ícone sobre campo/menu | component | 6,85:1 | 3,00 | ok |
| 193 | `color.status.thinking.soft.text` #e5e1ff | `color.status.thinking.soft.bg` #31294e | Estado thinking: chip suave | text | 10,62:1 | 4,50 | ok |
| 194 | `color.status.thinking.soft.border` #9f8ee1 | `color.status.thinking.soft.bg` #31294e | Estado thinking: borda do chip suave | component | 4,77:1 | 3,00 | ok |
| 195 | `color.status.thinking.solid.text` #18120e | `color.status.thinking.solid.bg` #baabff | Estado thinking: chip sólido | text | 9,15:1 | 4,50 | ok |
| 196 | `color.status.thinking.solid.text` #18120e | `color.status.thinking.solid.bg-hover` #d6cfff | Estado thinking: chip sólido em hover | text | 12,57:1 | 4,50 | ok |
| 197 | `color.status.idle.text` #c0b4a3 | `color.surface.app` #18120e | Estado idle: texto sobre fundo da janela | text | 9,10:1 | 4,50 | ok |
| 198 | `color.status.idle.text` #c0b4a3 | `color.surface.base` #241c17 | Estado idle: texto sobre painel/cartão | text | 8,21:1 | 4,50 | ok |
| 199 | `color.status.idle.text` #c0b4a3 | `color.surface.raised` #332b24 | Estado idle: texto sobre campo/menu | text | 6,81:1 | 4,50 | ok |
| 200 | `color.status.idle.text` #c0b4a3 | `color.surface.inset` #18120e | Estado idle: texto sobre bloco embutido | text | 9,10:1 | 4,50 | ok |
| 201 | `color.status.idle.base` #a69782 | `color.surface.app` #18120e | Estado idle: ponto/ícone sobre fundo da janela | component | 6,51:1 | 3,00 | ok |
| 202 | `color.status.idle.base` #a69782 | `color.surface.base` #241c17 | Estado idle: ponto/ícone sobre painel/cartão | component | 5,87:1 | 3,00 | ok |
| 203 | `color.status.idle.base` #a69782 | `color.surface.raised` #332b24 | Estado idle: ponto/ícone sobre campo/menu | component | 4,87:1 | 3,00 | ok |
| 204 | `color.status.idle.soft.text` #d8d0c4 | `color.status.idle.soft.bg` #2c251c | Estado idle: chip suave | text | 9,89:1 | 4,50 | ok |
| 205 | `color.status.idle.soft.border` #8b7c68 | `color.status.idle.soft.bg` #2c251c | Estado idle: borda do chip suave | component | 3,73:1 | 3,00 | ok |
| 206 | `color.status.idle.solid.text` #18120e | `color.status.idle.solid.bg` #a69782 | Estado idle: chip sólido | text | 6,51:1 | 4,50 | ok |
| 207 | `color.status.idle.solid.text` #18120e | `color.status.idle.solid.bg-hover` #c0b4a3 | Estado idle: chip sólido em hover | text | 9,10:1 | 4,50 | ok |
| 208 | `color.status.paused.text` #82b7e4 | `color.surface.app` #18120e | Estado paused: texto sobre fundo da janela | text | 8,69:1 | 4,50 | ok |
| 209 | `color.status.paused.text` #82b7e4 | `color.surface.base` #241c17 | Estado paused: texto sobre painel/cartão | text | 7,85:1 | 4,50 | ok |
| 210 | `color.status.paused.text` #82b7e4 | `color.surface.raised` #332b24 | Estado paused: texto sobre campo/menu | text | 6,51:1 | 4,50 | ok |
| 211 | `color.status.paused.text` #82b7e4 | `color.surface.inset` #18120e | Estado paused: texto sobre bloco embutido | text | 8,69:1 | 4,50 | ok |
| 212 | `color.status.paused.base` #569cd4 | `color.surface.app` #18120e | Estado paused: ponto/ícone sobre fundo da janela | component | 6,27:1 | 3,00 | ok |
| 213 | `color.status.paused.base` #569cd4 | `color.surface.base` #241c17 | Estado paused: ponto/ícone sobre painel/cartão | component | 5,66:1 | 3,00 | ok |
| 214 | `color.status.paused.base` #569cd4 | `color.surface.raised` #332b24 | Estado paused: ponto/ícone sobre campo/menu | component | 4,69:1 | 3,00 | ok |
| 215 | `color.status.paused.soft.text` #b0d3f2 | `color.status.paused.soft.bg` #042740 | Estado paused: chip suave | text | 9,81:1 | 4,50 | ok |
| 216 | `color.status.paused.soft.border` #3a80b7 | `color.status.paused.soft.bg` #042740 | Estado paused: borda do chip suave | component | 3,61:1 | 3,00 | ok |
| 217 | `color.status.paused.solid.text` #18120e | `color.status.paused.solid.bg` #569cd4 | Estado paused: chip sólido | text | 6,27:1 | 4,50 | ok |
| 218 | `color.status.paused.solid.text` #18120e | `color.status.paused.solid.bg-hover` #82b7e4 | Estado paused: chip sólido em hover | text | 8,69:1 | 4,50 | ok |
| 219 | `color.status.stopped.text` #9da3b2 | `color.surface.app` #18120e | Estado stopped: texto sobre fundo da janela | text | 7,34:1 | 4,50 | ok |
| 220 | `color.status.stopped.text` #9da3b2 | `color.surface.base` #241c17 | Estado stopped: texto sobre painel/cartão | text | 6,63:1 | 4,50 | ok |
| 221 | `color.status.stopped.text` #9da3b2 | `color.surface.raised` #332b24 | Estado stopped: texto sobre campo/menu | text | 5,50:1 | 4,50 | ok |
| 222 | `color.status.stopped.text` #9da3b2 | `color.surface.inset` #18120e | Estado stopped: texto sobre bloco embutido | text | 7,34:1 | 4,50 | ok |
| 223 | `color.status.stopped.base` #80879a | `color.surface.app` #18120e | Estado stopped: ponto/ícone sobre fundo da janela | component | 5,16:1 | 3,00 | ok |
| 224 | `color.status.stopped.base` #80879a | `color.surface.base` #241c17 | Estado stopped: ponto/ícone sobre painel/cartão | component | 4,66:1 | 3,00 | ok |
| 225 | `color.status.stopped.base` #80879a | `color.surface.raised` #332b24 | Estado stopped: ponto/ícone sobre campo/menu | component | 3,86:1 | 3,00 | ok |
| 226 | `color.status.stopped.soft.text` #c2c5d0 | `color.status.stopped.soft.bg` #1d2029 | Estado stopped: chip suave | text | 9,44:1 | 4,50 | ok |
| 227 | `color.status.stopped.soft.border` #666d7f | `color.status.stopped.soft.bg` #1d2029 | Estado stopped: borda do chip suave | component | 3,14:1 | 3,00 | ok |
| 228 | `color.status.stopped.solid.text` #18120e | `color.status.stopped.solid.bg` #80879a | Estado stopped: chip sólido | text | 5,16:1 | 4,50 | ok |
| 229 | `color.status.stopped.solid.text` #18120e | `color.status.stopped.solid.bg-hover` #9da3b2 | Estado stopped: chip sólido em hover | text | 7,34:1 | 4,50 | ok |
| 230 | `color.status.error.text` #ed8570 | `color.surface.app` #18120e | Estado error: texto sobre fundo da janela | text | 7,23:1 | 4,50 | ok |
| 231 | `color.status.error.text` #ed8570 | `color.surface.base` #241c17 | Estado error: texto sobre painel/cartão | text | 6,53:1 | 4,50 | ok |
| 232 | `color.status.error.text` #ed8570 | `color.surface.raised` #332b24 | Estado error: texto sobre campo/menu | text | 5,41:1 | 4,50 | ok |
| 233 | `color.status.error.text` #ed8570 | `color.surface.inset` #18120e | Estado error: texto sobre bloco embutido | text | 7,23:1 | 4,50 | ok |
| 234 | `color.status.error.base` #de5a43 | `color.surface.app` #18120e | Estado error: ponto/ícone sobre fundo da janela | component | 4,99:1 | 3,00 | ok |
| 235 | `color.status.error.base` #de5a43 | `color.surface.base` #241c17 | Estado error: ponto/ícone sobre painel/cartão | component | 4,50:1 | 3,00 | ok |
| 236 | `color.status.error.base` #de5a43 | `color.surface.raised` #332b24 | Estado error: ponto/ícone sobre campo/menu | component | 3,73:1 | 3,00 | ok |
| 237 | `color.status.error.soft.text` #fcb3a4 | `color.status.error.soft.bg` #440600 | Estado error: chip suave | text | 9,53:1 | 4,50 | ok |
| 238 | `color.status.error.soft.border` #bf3d27 | `color.status.error.soft.bg` #440600 | Estado error: borda do chip suave | component | 3,07:1 | 3,00 | ok |
| 239 | `color.status.error.solid.text` #18120e | `color.status.error.solid.bg` #de5a43 | Estado error: chip sólido | text | 4,99:1 | 4,50 | ok |
| 240 | `color.status.error.solid.text` #18120e | `color.status.error.solid.bg-hover` #ed8570 | Estado error: chip sólido em hover | text | 7,23:1 | 4,50 | ok |
| 241 | `color.status.delivered.text` #e5b560 | `color.surface.app` #18120e | Estado delivered: texto sobre fundo da janela | text | 9,81:1 | 4,50 | ok |
| 242 | `color.status.delivered.text` #e5b560 | `color.surface.base` #241c17 | Estado delivered: texto sobre painel/cartão | text | 8,86:1 | 4,50 | ok |
| 243 | `color.status.delivered.text` #e5b560 | `color.surface.raised` #332b24 | Estado delivered: texto sobre campo/menu | text | 7,34:1 | 4,50 | ok |
| 244 | `color.status.delivered.text` #e5b560 | `color.surface.inset` #18120e | Estado delivered: texto sobre bloco embutido | text | 9,81:1 | 4,50 | ok |
| 245 | `color.status.delivered.base` #d19500 | `color.surface.app` #18120e | Estado delivered: ponto/ícone sobre fundo da janela | component | 7,07:1 | 3,00 | ok |
| 246 | `color.status.delivered.base` #d19500 | `color.surface.base` #241c17 | Estado delivered: ponto/ícone sobre painel/cartão | component | 6,39:1 | 3,00 | ok |
| 247 | `color.status.delivered.base` #d19500 | `color.surface.raised` #332b24 | Estado delivered: ponto/ícone sobre campo/menu | component | 5,29:1 | 3,00 | ok |
| 248 | `color.status.delivered.soft.text` #f1d19c | `color.status.delivered.soft.bg` #372500 | Estado delivered: chip suave | text | 10,04:1 | 4,50 | ok |
| 249 | `color.status.delivered.soft.border` #ae7c00 | `color.status.delivered.soft.bg` #372500 | Estado delivered: borda do chip suave | component | 3,98:1 | 3,00 | ok |
| 250 | `color.status.delivered.solid.text` #18120e | `color.status.delivered.solid.bg` #d19500 | Estado delivered: chip sólido | text | 7,07:1 | 4,50 | ok |
| 251 | `color.status.delivered.solid.text` #18120e | `color.status.delivered.solid.bg-hover` #e5b560 | Estado delivered: chip sólido em hover | text | 9,81:1 | 4,50 | ok |
| 252 | `color.status.needs-you.text` #ffccdf | `color.surface.app` #18120e | Estado needs-you: texto sobre fundo da janela | text | 13,21:1 | 4,50 | ok |
| 253 | `color.status.needs-you.text` #ffccdf | `color.surface.base` #241c17 | Estado needs-you: texto sobre painel/cartão | text | 11,93:1 | 4,50 | ok |
| 254 | `color.status.needs-you.text` #ffccdf | `color.surface.raised` #332b24 | Estado needs-you: texto sobre campo/menu | text | 9,89:1 | 4,50 | ok |
| 255 | `color.status.needs-you.text` #ffccdf | `color.surface.inset` #18120e | Estado needs-you: texto sobre bloco embutido | text | 13,21:1 | 4,50 | ok |
| 256 | `color.status.needs-you.base` #ff9cc5 | `color.surface.app` #18120e | Estado needs-you: ponto/ícone sobre fundo da janela | component | 9,55:1 | 3,00 | ok |
| 257 | `color.status.needs-you.base` #ff9cc5 | `color.surface.base` #241c17 | Estado needs-you: ponto/ícone sobre painel/cartão | component | 8,62:1 | 3,00 | ok |
| 258 | `color.status.needs-you.base` #ff9cc5 | `color.surface.raised` #332b24 | Estado needs-you: ponto/ícone sobre campo/menu | component | 7,15:1 | 3,00 | ok |
| 259 | `color.status.needs-you.soft.text` #ffdfeb | `color.status.needs-you.soft.bg` #591036 | Estado needs-you: chip suave | text | 10,95:1 | 4,50 | ok |
| 260 | `color.status.needs-you.soft.border` #fd63ac | `color.status.needs-you.soft.bg` #591036 | Estado needs-you: borda do chip suave | component | 4,86:1 | 3,00 | ok |
| 261 | `color.status.needs-you.solid.text` #18120e | `color.status.needs-you.solid.bg` #ff9cc5 | Estado needs-you: chip sólido | text | 9,55:1 | 4,50 | ok |
| 262 | `color.status.needs-you.solid.text` #18120e | `color.status.needs-you.solid.bg-hover` #ffccdf | Estado needs-you: chip sólido em hover | text | 13,21:1 | 4,50 | ok |
| 263 | `color.feedback.success.text` #9ae0a4 | `color.surface.app` #18120e | Feedback success: texto sobre fundo da janela | text | 11,99:1 | 4,50 | ok |
| 264 | `color.feedback.success.text` #9ae0a4 | `color.surface.base` #241c17 | Feedback success: texto sobre painel/cartão | text | 10,82:1 | 4,50 | ok |
| 265 | `color.feedback.success.text` #9ae0a4 | `color.surface.raised` #332b24 | Feedback success: texto sobre campo/menu | text | 8,97:1 | 4,50 | ok |
| 266 | `color.feedback.success.text` #9ae0a4 | `color.surface.inset` #18120e | Feedback success: texto sobre bloco embutido | text | 11,99:1 | 4,50 | ok |
| 267 | `color.feedback.success.base` #6bc87b | `color.surface.app` #18120e | Feedback success: ponto/ícone sobre fundo da janela | component | 8,98:1 | 3,00 | ok |
| 268 | `color.feedback.success.base` #6bc87b | `color.surface.base` #241c17 | Feedback success: ponto/ícone sobre painel/cartão | component | 8,11:1 | 3,00 | ok |
| 269 | `color.feedback.success.base` #6bc87b | `color.surface.raised` #332b24 | Feedback success: ponto/ícone sobre campo/menu | component | 6,72:1 | 3,00 | ok |
| 270 | `color.feedback.success.soft.text` #bfedc4 | `color.feedback.success.soft.bg` #083715 | Feedback success: chip suave | text | 10,28:1 | 4,50 | ok |
| 271 | `color.feedback.success.soft.border` #4eab60 | `color.feedback.success.soft.bg` #083715 | Feedback success: borda do chip suave | component | 4,66:1 | 3,00 | ok |
| 272 | `color.feedback.success.solid.text` #18120e | `color.feedback.success.solid.bg` #6bc87b | Feedback success: chip sólido | text | 8,98:1 | 4,50 | ok |
| 273 | `color.feedback.success.solid.text` #18120e | `color.feedback.success.solid.bg-hover` #9ae0a4 | Feedback success: chip sólido em hover | text | 11,99:1 | 4,50 | ok |
| 274 | `color.feedback.warning.text` #e5b560 | `color.surface.app` #18120e | Feedback warning: texto sobre fundo da janela | text | 9,81:1 | 4,50 | ok |
| 275 | `color.feedback.warning.text` #e5b560 | `color.surface.base` #241c17 | Feedback warning: texto sobre painel/cartão | text | 8,86:1 | 4,50 | ok |
| 276 | `color.feedback.warning.text` #e5b560 | `color.surface.raised` #332b24 | Feedback warning: texto sobre campo/menu | text | 7,34:1 | 4,50 | ok |
| 277 | `color.feedback.warning.text` #e5b560 | `color.surface.inset` #18120e | Feedback warning: texto sobre bloco embutido | text | 9,81:1 | 4,50 | ok |
| 278 | `color.feedback.warning.base` #d19500 | `color.surface.app` #18120e | Feedback warning: ponto/ícone sobre fundo da janela | component | 7,07:1 | 3,00 | ok |
| 279 | `color.feedback.warning.base` #d19500 | `color.surface.base` #241c17 | Feedback warning: ponto/ícone sobre painel/cartão | component | 6,39:1 | 3,00 | ok |
| 280 | `color.feedback.warning.base` #d19500 | `color.surface.raised` #332b24 | Feedback warning: ponto/ícone sobre campo/menu | component | 5,29:1 | 3,00 | ok |
| 281 | `color.feedback.warning.soft.text` #f1d19c | `color.feedback.warning.soft.bg` #372500 | Feedback warning: chip suave | text | 10,04:1 | 4,50 | ok |
| 282 | `color.feedback.warning.soft.border` #ae7c00 | `color.feedback.warning.soft.bg` #372500 | Feedback warning: borda do chip suave | component | 3,98:1 | 3,00 | ok |
| 283 | `color.feedback.warning.solid.text` #18120e | `color.feedback.warning.solid.bg` #d19500 | Feedback warning: chip sólido | text | 7,07:1 | 4,50 | ok |
| 284 | `color.feedback.warning.solid.text` #18120e | `color.feedback.warning.solid.bg-hover` #e5b560 | Feedback warning: chip sólido em hover | text | 9,81:1 | 4,50 | ok |
| 285 | `color.feedback.danger.text` #ed8570 | `color.surface.app` #18120e | Feedback danger: texto sobre fundo da janela | text | 7,23:1 | 4,50 | ok |
| 286 | `color.feedback.danger.text` #ed8570 | `color.surface.base` #241c17 | Feedback danger: texto sobre painel/cartão | text | 6,53:1 | 4,50 | ok |
| 287 | `color.feedback.danger.text` #ed8570 | `color.surface.raised` #332b24 | Feedback danger: texto sobre campo/menu | text | 5,41:1 | 4,50 | ok |
| 288 | `color.feedback.danger.text` #ed8570 | `color.surface.inset` #18120e | Feedback danger: texto sobre bloco embutido | text | 7,23:1 | 4,50 | ok |
| 289 | `color.feedback.danger.base` #de5a43 | `color.surface.app` #18120e | Feedback danger: ponto/ícone sobre fundo da janela | component | 4,99:1 | 3,00 | ok |
| 290 | `color.feedback.danger.base` #de5a43 | `color.surface.base` #241c17 | Feedback danger: ponto/ícone sobre painel/cartão | component | 4,50:1 | 3,00 | ok |
| 291 | `color.feedback.danger.base` #de5a43 | `color.surface.raised` #332b24 | Feedback danger: ponto/ícone sobre campo/menu | component | 3,73:1 | 3,00 | ok |
| 292 | `color.feedback.danger.soft.text` #fcb3a4 | `color.feedback.danger.soft.bg` #440600 | Feedback danger: chip suave | text | 9,53:1 | 4,50 | ok |
| 293 | `color.feedback.danger.soft.border` #bf3d27 | `color.feedback.danger.soft.bg` #440600 | Feedback danger: borda do chip suave | component | 3,07:1 | 3,00 | ok |
| 294 | `color.feedback.danger.solid.text` #18120e | `color.feedback.danger.solid.bg` #de5a43 | Feedback danger: chip sólido | text | 4,99:1 | 4,50 | ok |
| 295 | `color.feedback.danger.solid.text` #18120e | `color.feedback.danger.solid.bg-hover` #ed8570 | Feedback danger: chip sólido em hover | text | 7,23:1 | 4,50 | ok |
| 296 | `color.feedback.info.text` #82b7e4 | `color.surface.app` #18120e | Feedback info: texto sobre fundo da janela | text | 8,69:1 | 4,50 | ok |
| 297 | `color.feedback.info.text` #82b7e4 | `color.surface.base` #241c17 | Feedback info: texto sobre painel/cartão | text | 7,85:1 | 4,50 | ok |
| 298 | `color.feedback.info.text` #82b7e4 | `color.surface.raised` #332b24 | Feedback info: texto sobre campo/menu | text | 6,51:1 | 4,50 | ok |
| 299 | `color.feedback.info.text` #82b7e4 | `color.surface.inset` #18120e | Feedback info: texto sobre bloco embutido | text | 8,69:1 | 4,50 | ok |
| 300 | `color.feedback.info.base` #569cd4 | `color.surface.app` #18120e | Feedback info: ponto/ícone sobre fundo da janela | component | 6,27:1 | 3,00 | ok |
| 301 | `color.feedback.info.base` #569cd4 | `color.surface.base` #241c17 | Feedback info: ponto/ícone sobre painel/cartão | component | 5,66:1 | 3,00 | ok |
| 302 | `color.feedback.info.base` #569cd4 | `color.surface.raised` #332b24 | Feedback info: ponto/ícone sobre campo/menu | component | 4,69:1 | 3,00 | ok |
| 303 | `color.feedback.info.soft.text` #b0d3f2 | `color.feedback.info.soft.bg` #042740 | Feedback info: chip suave | text | 9,81:1 | 4,50 | ok |
| 304 | `color.feedback.info.soft.border` #3a80b7 | `color.feedback.info.soft.bg` #042740 | Feedback info: borda do chip suave | component | 3,61:1 | 3,00 | ok |
| 305 | `color.feedback.info.solid.text` #18120e | `color.feedback.info.solid.bg` #569cd4 | Feedback info: chip sólido | text | 6,27:1 | 4,50 | ok |
| 306 | `color.feedback.info.solid.text` #18120e | `color.feedback.info.solid.bg-hover` #82b7e4 | Feedback info: chip sólido em hover | text | 8,69:1 | 4,50 | ok |
| 307 | `color.scene.balloon.text` #ede4df | `color.scene.balloon.bg` #18120e | Texto do balão da cena | text | 14,81:1 | 4,50 | ok |
| 308 | `color.scene.badge.text` #18120e | `color.scene.badge.visitor-bg` #c3b6ad | Crachá de visitante | text | 9,37:1 | 4,50 | ok |
| 309 | `color.scene.badge.text` #18120e | `color.area.techlead.solid.bg` #e3ac26 | Crachá da área techlead | text | 9,00:1 | 4,50 | ok |
| 310 | `color.scene.badge.text` #18120e | `color.area.frontend.solid.bg` #ff8f79 | Crachá da área frontend | text | 8,35:1 | 4,50 | ok |
| 311 | `color.scene.badge.text` #18120e | `color.area.backend.solid.bg` #41c17d | Crachá da área backend | text | 8,08:1 | 4,50 | ok |
| 312 | `color.scene.badge.text` #18120e | `color.area.dados.solid.bg` #009cc4 | Crachá da área dados | text | 5,78:1 | 4,50 | ok |
| 313 | `color.scene.badge.text` #18120e | `color.area.infra.solid.bg` #7d80e6 | Crachá da área infra | text | 5,39:1 | 4,50 | ok |
| 314 | `color.scene.badge.text` #18120e | `color.area.design.solid.bg` #d66daa | Crachá da área design | text | 5,85:1 | 4,50 | ok |
| 315 | `color.scene.badge.text` #18120e | `color.area.qa.solid.bg` #9c9100 | Crachá da área qa | text | 5,71:1 | 4,50 | ok |
| 316 | `color.scene.badge.text` #18120e | `color.area.seguranca.solid.bg` #b891f9 | Crachá da área seguranca | text | 7,47:1 | 4,50 | ok |
| 317 | `color.scene.badge.text` #18120e | `color.area.mobile.solid.bg` #01d7d3 | Crachá da área mobile | text | 10,30:1 | 4,50 | ok |
| 318 | `color.scene.badge.text` #18120e | `color.area.video.solid.bg` #a9d868 | Crachá da área video | text | 11,23:1 | 4,50 | ok |
| 319 | `color.scene.needs-you-halo` #ff9cc5 | `color.scene.backdrop` #18120e | Halo de needs-you sobre o fundo da cena | component | 9,55:1 | 3,00 | ok |
| 320 | `color.scene.selection` #e39200 | `color.scene.backdrop` #18120e | Anel de seleção sobre o fundo da cena | component | 7,40:1 | 3,00 | ok |
| 321 | `color.scene.hover` #f8b35f | `color.scene.backdrop` #18120e | Contorno de hover sobre o fundo da cena | component | 10,25:1 | 3,00 | ok |
| 322 | `color.chart.area.techlead` #e3ac26 | `color.surface.base` #241c17 | Série techlead sobre painel/cartão | component | 8,13:1 | 3,00 | ok |
| 323 | `color.chart.area.techlead` #e3ac26 | `color.surface.raised` #332b24 | Série techlead sobre campo/menu | component | 6,74:1 | 3,00 | ok |
| 324 | `color.chart.area.frontend` #ff8f79 | `color.surface.base` #241c17 | Série frontend sobre painel/cartão | component | 7,54:1 | 3,00 | ok |
| 325 | `color.chart.area.frontend` #ff8f79 | `color.surface.raised` #332b24 | Série frontend sobre campo/menu | component | 6,25:1 | 3,00 | ok |
| 326 | `color.chart.area.backend` #41c17d | `color.surface.base` #241c17 | Série backend sobre painel/cartão | component | 7,29:1 | 3,00 | ok |
| 327 | `color.chart.area.backend` #41c17d | `color.surface.raised` #332b24 | Série backend sobre campo/menu | component | 6,05:1 | 3,00 | ok |
| 328 | `color.chart.area.dados` #009cc4 | `color.surface.base` #241c17 | Série dados sobre painel/cartão | component | 5,22:1 | 3,00 | ok |
| 329 | `color.chart.area.dados` #009cc4 | `color.surface.raised` #332b24 | Série dados sobre campo/menu | component | 4,33:1 | 3,00 | ok |
| 330 | `color.chart.area.infra` #7d80e6 | `color.surface.base` #241c17 | Série infra sobre painel/cartão | component | 4,86:1 | 3,00 | ok |
| 331 | `color.chart.area.infra` #7d80e6 | `color.surface.raised` #332b24 | Série infra sobre campo/menu | component | 4,03:1 | 3,00 | ok |
| 332 | `color.chart.area.design` #d66daa | `color.surface.base` #241c17 | Série design sobre painel/cartão | component | 5,28:1 | 3,00 | ok |
| 333 | `color.chart.area.design` #d66daa | `color.surface.raised` #332b24 | Série design sobre campo/menu | component | 4,38:1 | 3,00 | ok |
| 334 | `color.chart.area.qa` #9c9100 | `color.surface.base` #241c17 | Série qa sobre painel/cartão | component | 5,15:1 | 3,00 | ok |
| 335 | `color.chart.area.qa` #9c9100 | `color.surface.raised` #332b24 | Série qa sobre campo/menu | component | 4,27:1 | 3,00 | ok |
| 336 | `color.chart.area.seguranca` #b891f9 | `color.surface.base` #241c17 | Série seguranca sobre painel/cartão | component | 6,74:1 | 3,00 | ok |
| 337 | `color.chart.area.seguranca` #b891f9 | `color.surface.raised` #332b24 | Série seguranca sobre campo/menu | component | 5,59:1 | 3,00 | ok |
| 338 | `color.chart.area.mobile` #01d7d3 | `color.surface.base` #241c17 | Série mobile sobre painel/cartão | component | 9,30:1 | 3,00 | ok |
| 339 | `color.chart.area.mobile` #01d7d3 | `color.surface.raised` #332b24 | Série mobile sobre campo/menu | component | 7,71:1 | 3,00 | ok |
| 340 | `color.chart.area.video` #a9d868 | `color.surface.base` #241c17 | Série video sobre painel/cartão | component | 10,13:1 | 3,00 | ok |
| 341 | `color.chart.area.video` #a9d868 | `color.surface.raised` #332b24 | Série video sobre campo/menu | component | 8,40:1 | 3,00 | ok |
| 342 | `color.area.social.text` #c4dfff | `color.surface.app` #18120e | Área video: texto sobre fundo da janela | text | 13,56:1 | 4,50 | ok |
| 343 | `color.area.social.text` #c4dfff | `color.surface.base` #241c17 | Área video: texto sobre painel/cartão | text | 12,24:1 | 4,50 | ok |
| 344 | `color.area.social.text` #c4dfff | `color.surface.raised` #332b24 | Área video: texto sobre campo/menu | text | 10,15:1 | 4,50 | ok |
| 345 | `color.area.social.text` #c4dfff | `color.surface.inset` #18120e | Área video: texto sobre bloco embutido | text | 13,56:1 | 4,50 | ok |
| 346 | `color.area.social.base` #8fc4ff | `color.surface.app` #18120e | Área video: ponto/ícone sobre fundo da janela | component | 10,16:1 | 3,00 | ok |
| 347 | `color.area.social.base` #8fc4ff | `color.surface.base` #241c17 | Área video: ponto/ícone sobre painel/cartão | component | 9,18:1 | 3,00 | ok |
| 348 | `color.area.social.base` #8fc4ff | `color.surface.raised` #332b24 | Área video: ponto/ícone sobre campo/menu | component | 7,61:1 | 3,00 | ok |
| 349 | `color.area.social.soft.text` #daebff | `color.area.social.soft.bg` #0b335a | Área video: chip suave | text | 10,58:1 | 4,50 | ok |
| 350 | `color.area.social.soft.border` #56a7fd | `color.area.social.soft.bg` #0b335a | Área video: borda do chip suave | component | 5,10:1 | 3,00 | ok |
| 351 | `color.area.social.solid.text` #18120e | `color.area.social.solid.bg` #8fc4ff | Área video: chip sólido | text | 10,16:1 | 4,50 | ok |
| 352 | `color.area.social.solid.text` #18120e | `color.area.social.solid.bg-hover` #c4dfff | Área video: chip sólido em hover | text | 13,56:1 | 4,50 | ok |
| 353 | `color.scene.badge.text` #18120e | `color.area.social.solid.bg` #8fc4ff | Crachá da área video | text | 10,16:1 | 4,50 | ok |
| 354 | `color.chart.area.social` #8fc4ff | `color.surface.base` #241c17 | Série video sobre painel/cartão | component | 9,18:1 | 3,00 | ok |
| 355 | `color.chart.area.social` #8fc4ff | `color.surface.raised` #332b24 | Série video sobre campo/menu | component | 7,61:1 | 3,00 | ok |
| 356 | `color.chart.axis` #86796f | `color.surface.base` #241c17 | Linha de eixo | component | 3,97:1 | 3,00 | ok |
| 357 | `color.chart.label` #a6988e | `color.surface.base` #241c17 | Rótulo de eixo/legenda | text | 5,98:1 | 4,50 | ok |
| 358 | `color.chart.unavailable-hatch` #86796f | `color.surface.base` #241c17 | Hachura de indisponível | component | 3,97:1 | 3,00 | ok |
| 359 | `button.primary.text` #18120e | `button.primary.bg` #e39200 | Botão primário (bg) | text | 7,40:1 | 4,50 | ok |
| 360 | `button.primary.text` #18120e | `button.primary.bg-hover` #f8b35f | Botão primário (bg-hover) | text | 10,25:1 | 4,50 | ok |
| 361 | `button.primary.text` #18120e | `button.primary.bg-pressed` #bf7900 | Botão primário (bg-pressed) | text | 5,25:1 | 4,50 | ok |
| 362 | `button.secondary.text` #ede4df | `button.secondary.bg` #332b24 | Botão secundário (bg) | text | 11,08:1 | 4,50 | ok |
| 363 | `button.secondary.text` #ede4df | `button.secondary.bg-hover` #4a4039 | Botão secundário (bg-hover) | text | 8,04:1 | 4,50 | ok |
| 364 | `button.secondary.text` #ede4df | `button.secondary.bg-pressed` #4a4039 | Botão secundário (bg-pressed) | text | 8,04:1 | 4,50 | ok |
| 365 | `button.secondary.border` #86796f | `color.surface.app` #18120e | Borda do botão secundário sobre fundo da janela | component | 4,39:1 | 3,00 | ok |
| 366 | `button.secondary.border-hover` #a6988e | `color.surface.app` #18120e | Borda do botão secundário em hover sobre fundo da janela | component | 6,63:1 | 3,00 | ok |
| 367 | `button.primary.bg` #e39200 | `color.surface.app` #18120e | Botão primário sobre fundo da janela | component | 7,40:1 | 3,00 | ok |
| 368 | `button.danger.bg` #de5a43 | `color.surface.app` #18120e | Botão destrutivo sobre fundo da janela | component | 4,99:1 | 3,00 | ok |
| 369 | `button.secondary.border` #86796f | `color.surface.base` #241c17 | Borda do botão secundário sobre painel/cartão | component | 3,97:1 | 3,00 | ok |
| 370 | `button.secondary.border-hover` #a6988e | `color.surface.base` #241c17 | Borda do botão secundário em hover sobre painel/cartão | component | 5,98:1 | 3,00 | ok |
| 371 | `button.primary.bg` #e39200 | `color.surface.base` #241c17 | Botão primário sobre painel/cartão | component | 6,68:1 | 3,00 | ok |
| 372 | `button.danger.bg` #de5a43 | `color.surface.base` #241c17 | Botão destrutivo sobre painel/cartão | component | 4,50:1 | 3,00 | ok |
| 373 | `button.ghost.text` #ede4df | `button.ghost.bg-hover` #332b24 | Botão fantasma sobre button.ghost.bg-hover | text | 11,08:1 | 4,50 | ok |
| 374 | `button.ghost.text-muted` #c3b6ad | `button.ghost.bg-hover` #332b24 | Botão fantasma discreto sobre button.ghost.bg-hover | text | 7,02:1 | 4,50 | ok |
| 375 | `button.ghost.text` #ede4df | `button.ghost.bg-pressed` #4a4039 | Botão fantasma sobre button.ghost.bg-pressed | text | 8,04:1 | 4,50 | ok |
| 376 | `button.ghost.text-muted` #c3b6ad | `button.ghost.bg-pressed` #4a4039 | Botão fantasma discreto sobre button.ghost.bg-pressed | text | 5,09:1 | 4,50 | ok |
| 377 | `button.ghost.text` #ede4df | `color.surface.base` #241c17 | Botão fantasma sobre color.surface.base | text | 13,37:1 | 4,50 | ok |
| 378 | `button.ghost.text-muted` #c3b6ad | `color.surface.base` #241c17 | Botão fantasma discreto sobre color.surface.base | text | 8,46:1 | 4,50 | ok |
| 379 | `button.ghost.text` #ede4df | `color.surface.app` #18120e | Botão fantasma sobre color.surface.app | text | 14,81:1 | 4,50 | ok |
| 380 | `button.ghost.text-muted` #c3b6ad | `color.surface.app` #18120e | Botão fantasma discreto sobre color.surface.app | text | 9,37:1 | 4,50 | ok |
| 381 | `button.danger.text` #18120e | `button.danger.bg` #de5a43 | Botão destrutivo (bg) | text | 4,99:1 | 4,50 | ok |
| 382 | `button.danger.text` #18120e | `button.danger.bg-hover` #ed8570 | Botão destrutivo (bg-hover) | text | 7,23:1 | 4,50 | ok |
| 383 | `button.danger.text` #18120e | `button.danger.bg-pressed` #de5a43 | Botão destrutivo (bg-pressed) | text | 4,99:1 | 4,50 | ok |
| 384 | `button.disabled.text` #86796f | `button.disabled.bg` #332b24 | Botão desabilitado | disabled | 3,29:1 | 3,00 | ok |
| 385 | `input.text` #ede4df | `input.bg` #332b24 | Texto digitado | text | 11,08:1 | 4,50 | ok |
| 386 | `input.placeholder` #a6988e | `input.bg` #332b24 | Placeholder | text | 4,96:1 | 4,50 | ok |
| 387 | `input.border` #86796f | `input.bg` #332b24 | Campo: border contra o fundo do campo | component | 3,29:1 | 3,00 | ok |
| 388 | `input.border` #86796f | `color.surface.base` #241c17 | Campo: border contra o painel | component | 3,97:1 | 3,00 | ok |
| 389 | `input.border-hover` #a6988e | `input.bg` #332b24 | Campo: border-hover contra o fundo do campo | component | 4,96:1 | 3,00 | ok |
| 390 | `input.border-hover` #a6988e | `color.surface.base` #241c17 | Campo: border-hover contra o painel | component | 5,98:1 | 3,00 | ok |
| 391 | `input.border-focus` #e39200 | `input.bg` #332b24 | Campo: border-focus contra o fundo do campo | focus | 5,54:1 | 3,00 | ok |
| 392 | `input.border-focus` #e39200 | `color.surface.base` #241c17 | Campo: border-focus contra o painel | focus | 6,68:1 | 3,00 | ok |
| 393 | `input.border-error` #de5a43 | `input.bg` #332b24 | Campo: border-error contra o fundo do campo | component | 3,73:1 | 3,00 | ok |
| 394 | `input.border-error` #de5a43 | `color.surface.base` #241c17 | Campo: border-error contra o painel | component | 4,50:1 | 3,00 | ok |
| 395 | `input.error-text` #ed8570 | `color.surface.base` #241c17 | Mensagem de erro do campo | text | 6,53:1 | 4,50 | ok |
| 396 | `input.counter-text` #a6988e | `color.surface.base` #241c17 | Contador de caracteres | text | 5,98:1 | 4,50 | ok |
| 397 | `input.counter-limit` #e5b560 | `color.surface.base` #241c17 | Contador perto do limite | text | 8,86:1 | 4,50 | ok |
| 398 | `input.disabled-text` #86796f | `input.disabled-bg` #241c17 | Campo desabilitado | disabled | 3,97:1 | 3,00 | ok |
| 399 | `control.border` #86796f | `color.surface.base` #241c17 | Borda de checkbox/radio sobre painel/cartão | component | 3,97:1 | 3,00 | ok |
| 400 | `control.border` #86796f | `color.surface.raised` #332b24 | Borda de checkbox/radio sobre campo/menu | component | 3,29:1 | 3,00 | ok |
| 401 | `control.checked-fg` #18120e | `control.checked-bg` #e39200 | Visto do checkbox marcado | component | 7,40:1 | 3,00 | ok |
| 402 | `control.checked-bg` #e39200 | `color.surface.base` #241c17 | Checkbox marcado sobre o painel | component | 6,68:1 | 3,00 | ok |
| 403 | `control.track-off-border` #86796f | `color.surface.base` #241c17 | Trilho do switch desligado | component | 3,97:1 | 3,00 | ok |
| 404 | `control.thumb-off` #c3b6ad | `control.track-off-bg` #332b24 | Botão do switch desligado | component | 7,02:1 | 3,00 | ok |
| 405 | `control.track-on-bg` #e39200 | `color.surface.base` #241c17 | Trilho do switch ligado | component | 6,68:1 | 3,00 | ok |
| 406 | `control.thumb-on` #18120e | `control.track-on-bg` #e39200 | Botão do switch ligado | component | 7,40:1 | 3,00 | ok |
| 407 | `control.slider-range` #e39200 | `control.slider-track` #4a4039 | Faixa preenchida do slider | component | 4,02:1 | 3,00 | ok |
| 408 | `control.slider-range` #e39200 | `color.surface.base` #241c17 | Faixa do slider sobre o painel | component | 6,68:1 | 3,00 | ok |
| 409 | `control.slider-thumb` #f8f2ee | `color.surface.base` #241c17 | Botão do slider | component | 15,09:1 | 3,00 | ok |
| 410 | `control.slider-thumb-border` #86796f | `control.slider-thumb` #f8f2ee | Borda do botão do slider | component | 3,80:1 | 3,00 | ok |
| 411 | `tabs.text` #c3b6ad | `color.surface.base` #241c17 | Aba (text) | text | 8,46:1 | 4,50 | ok |
| 412 | `tabs.text-hover` #ede4df | `color.surface.base` #241c17 | Aba (text-hover) | text | 13,37:1 | 4,50 | ok |
| 413 | `tabs.text-active` #f8f2ee | `color.surface.base` #241c17 | Aba (text-active) | text | 15,09:1 | 4,50 | ok |
| 414 | `tabs.indicator` #e39200 | `color.surface.base` #241c17 | Indicador da aba ativa | component | 6,68:1 | 3,00 | ok |
| 415 | `session-card.title-text` #f8f2ee | `session-card.bg` #241c17 | Título do cartão de sessão (session-card.bg) | text | 15,09:1 | 4,50 | ok |
| 416 | `session-card.meta-text` #a6988e | `session-card.bg` #241c17 | Metadado do cartão de sessão (session-card.bg) | text | 5,98:1 | 4,50 | ok |
| 417 | `session-card.ended-text` #c3b6ad | `session-card.bg` #241c17 | Sessão encerrada (session-card.bg) | text | 8,46:1 | 4,50 | ok |
| 418 | `session-card.title-text` #f8f2ee | `session-card.bg-hover` #332b24 | Título do cartão de sessão (session-card.bg-hover) | text | 12,51:1 | 4,50 | ok |
| 419 | `session-card.meta-text` #a6988e | `session-card.bg-hover` #332b24 | Metadado do cartão de sessão (session-card.bg-hover) | text | 4,96:1 | 4,50 | ok |
| 420 | `session-card.ended-text` #c3b6ad | `session-card.bg-hover` #332b24 | Sessão encerrada (session-card.bg-hover) | text | 7,02:1 | 4,50 | ok |
| 421 | `session-card.border-hover` #86796f | `color.surface.app` #18120e | Borda do cartão em hover | component | 4,39:1 | 3,00 | ok |
| 422 | `session-card.border-needs-you` #ff9cc5 | `color.surface.app` #18120e | Borda do cartão que precisa de você | component | 9,55:1 | 3,00 | ok |
| 423 | `chip.neutral-text` #c3b6ad | `chip.neutral-bg` #332b24 | Chip neutro | text | 7,02:1 | 4,50 | ok |
| 424 | `chip.neutral-border` #86796f | `chip.neutral-bg` #332b24 | Borda do chip neutro | component | 3,29:1 | 3,00 | ok |
| 425 | `permission-card.border` #ff9cc5 | `color.surface.app` #18120e | Borda do cartão de permissão pendente | component | 9,55:1 | 3,00 | ok |
| 426 | `permission-card.border` #ff9cc5 | `color.surface.base` #241c17 | Borda do cartão de permissão no painel | component | 8,62:1 | 3,00 | ok |
| 427 | `permission-card.rule-text` #f1d19c | `permission-card.rule-bg` #372500 | Regra de "aprovar para a sessão" | text | 10,04:1 | 4,50 | ok |
| 428 | `permission-card.rule-border` #ae7c00 | `permission-card.rule-bg` #372500 | Borda da regra | component | 3,98:1 | 3,00 | ok |
| 429 | `color.fg.primary` #ede4df | `permission-card.header-bg` #332b24 | Cabeçalho do cartão de permissão | text | 11,08:1 | 4,50 | ok |
| 430 | `command-block.text` #ede4df | `command-block.bg` #18120e | Comando em mono | text | 14,81:1 | 4,50 | ok |
| 431 | `command-block.escape-text` #f1d19c | `command-block.escape-bg` #372500 | Escape visível (⟨U+202E⟩) | text | 10,04:1 | 4,50 | ok |
| 432 | `command-block.escape-border` #ae7c00 | `command-block.escape-bg` #372500 | Borda do escape visível | component | 3,98:1 | 3,00 | ok |
| 433 | `command-block.more-text` #f8b35f | `command-block.bg` #18120e | "+N caracteres" | text | 10,25:1 | 4,50 | ok |
| 434 | `command-block.line-number` #a6988e | `command-block.bg` #18120e | Número de linha | text | 6,63:1 | 4,50 | ok |
| 435 | `command-block.border` #86796f | `color.surface.base` #241c17 | Borda do bloco de comando | component | 3,97:1 | 3,00 | ok |
| 436 | `untrusted.text` #ede4df | `untrusted.bg` #18120e | Conteúdo não confiável | text | 14,81:1 | 4,50 | ok |
| 437 | `untrusted.meta-text` #a6988e | `untrusted.bg` #18120e | Metadado do conteúdo não confiável | text | 6,63:1 | 4,50 | ok |
| 438 | `untrusted.label-text` #c3b6ad | `untrusted.label-bg` #332b24 | Rótulo de origem | text | 7,02:1 | 4,50 | ok |
| 439 | `untrusted.border` #86796f | `color.surface.base` #241c17 | Borda tracejada | component | 3,97:1 | 3,00 | ok |
| 440 | `secret-chip.text` #ede4df | `secret-chip.bg` #332b24 | Chip de segredo mascarado | text | 11,08:1 | 4,50 | ok |
| 441 | `secret-chip.icon` #c3b6ad | `secret-chip.bg` #332b24 | Ícone do chip de segredo | component | 7,02:1 | 3,00 | ok |
| 442 | `secret-chip.border` #86796f | `untrusted.bg` #18120e | Borda do chip de segredo sobre conteúdo não confiável | component | 4,39:1 | 3,00 | ok |
| 443 | `pause-counter.text` #82b7e4 | `color.surface.base` #241c17 | Contador de pausa sobre painel/cartão | text | 7,85:1 | 4,50 | ok |
| 444 | `pause-counter.warn-text` #e5b560 | `color.surface.base` #241c17 | Contador em aviso sobre painel/cartão | text | 8,86:1 | 4,50 | ok |
| 445 | `pause-counter.text` #82b7e4 | `color.surface.raised` #332b24 | Contador de pausa sobre campo/menu | text | 6,51:1 | 4,50 | ok |
| 446 | `pause-counter.warn-text` #e5b560 | `color.surface.raised` #332b24 | Contador em aviso sobre campo/menu | text | 7,34:1 | 4,50 | ok |
| 447 | `pause-counter.bar-fill` #569cd4 | `pause-counter.bar-track` #4a4039 | Barra da pausa | component | 3,40:1 | 3,00 | ok |
| 448 | `pause-counter.bar-warn` #d19500 | `pause-counter.bar-track` #4a4039 | Barra da pausa em aviso | component | 3,84:1 | 3,00 | ok |
| 449 | `message-status.draft` #a6988e | `color.surface.base` #241c17 | Status da mensagem draft sobre painel/cartão | text | 5,98:1 | 4,50 | ok |
| 450 | `message-status.draft` #a6988e | `color.surface.raised` #332b24 | Status da mensagem draft sobre campo/menu | text | 4,96:1 | 4,50 | ok |
| 451 | `message-status.queued` #82b7e4 | `color.surface.base` #241c17 | Status da mensagem queued sobre painel/cartão | text | 7,85:1 | 4,50 | ok |
| 452 | `message-status.queued` #82b7e4 | `color.surface.raised` #332b24 | Status da mensagem queued sobre campo/menu | text | 6,51:1 | 4,50 | ok |
| 453 | `message-status.delivered` #9ae0a4 | `color.surface.base` #241c17 | Status da mensagem delivered sobre painel/cartão | text | 10,82:1 | 4,50 | ok |
| 454 | `message-status.delivered` #9ae0a4 | `color.surface.raised` #332b24 | Status da mensagem delivered sobre campo/menu | text | 8,97:1 | 4,50 | ok |
| 455 | `message-status.unconfirmed` #e5b560 | `color.surface.base` #241c17 | Status da mensagem unconfirmed sobre painel/cartão | text | 8,86:1 | 4,50 | ok |
| 456 | `message-status.unconfirmed` #e5b560 | `color.surface.raised` #332b24 | Status da mensagem unconfirmed sobre campo/menu | text | 7,34:1 | 4,50 | ok |
| 457 | `message-status.failed` #ed8570 | `color.surface.base` #241c17 | Status da mensagem failed sobre painel/cartão | text | 6,53:1 | 4,50 | ok |
| 458 | `message-status.failed` #ed8570 | `color.surface.raised` #332b24 | Status da mensagem failed sobre campo/menu | text | 5,41:1 | 4,50 | ok |
| 459 | `timeline.marker-spawn` #e39200 | `timeline.track-bg` #332b24 | Linha do tempo: marker-spawn sobre o trilho | component | 5,54:1 | 3,00 | ok |
| 460 | `timeline.marker-delivered` #d19500 | `timeline.track-bg` #332b24 | Linha do tempo: marker-delivered sobre o trilho | component | 5,29:1 | 3,00 | ok |
| 461 | `timeline.marker-error` #de5a43 | `timeline.track-bg` #332b24 | Linha do tempo: marker-error sobre o trilho | component | 3,73:1 | 3,00 | ok |
| 462 | `timeline.marker-permission` #ff9cc5 | `timeline.track-bg` #332b24 | Linha do tempo: marker-permission sobre o trilho | component | 7,15:1 | 3,00 | ok |
| 463 | `timeline.marker-user-action` #569cd4 | `timeline.track-bg` #332b24 | Linha do tempo: marker-user-action sobre o trilho | component | 4,69:1 | 3,00 | ok |
| 464 | `timeline.marker-wave` #e3ac26 | `timeline.track-bg` #332b24 | Linha do tempo: marker-wave sobre o trilho | component | 6,74:1 | 3,00 | ok |
| 465 | `timeline.playhead` #f8f2ee | `timeline.track-bg` #332b24 | Linha do tempo: playhead sobre o trilho | component | 12,51:1 | 3,00 | ok |
| 466 | `timeline.progress-fill` #e39200 | `timeline.track-bg` #332b24 | Linha do que já tocou | component | 5,54:1 | 3,00 | ok |
| 467 | `timeline.tick-label` #a6988e | `color.surface.base` #241c17 | Rótulo de tempo da linha do tempo | text | 5,98:1 | 4,50 | ok |
| 468 | `replay-seal.text` #b0d3f2 | `replay-seal.bg` #042740 | Selo "Replay" | text | 9,81:1 | 4,50 | ok |
| 469 | `replay-seal.border` #3a80b7 | `replay-seal.bg` #042740 | Borda do selo "Replay" | component | 3,61:1 | 3,00 | ok |
| 470 | `hud.text` #ede4df | `hud.bg` #241c17 | Texto do HUD | text | 13,37:1 | 4,50 | ok |
| 471 | `hud.meta-text` #c3b6ad | `hud.bg` #241c17 | Metadado do HUD | text | 8,46:1 | 4,50 | ok |
| 472 | `scene-list.row-text` #ede4df | `scene-list.row-hover` #332b24 | Lista acessível: linha (scene-list.row-hover) | text | 11,08:1 | 4,50 | ok |
| 473 | `scene-list.row-meta` #c3b6ad | `scene-list.row-hover` #332b24 | Lista acessível: metadado (scene-list.row-hover) | text | 7,02:1 | 4,50 | ok |
| 474 | `scene-list.row-text` #ede4df | `scene-list.row-selected` #4a4039 | Lista acessível: linha (scene-list.row-selected) | text | 8,04:1 | 4,50 | ok |
| 475 | `scene-list.row-meta` #c3b6ad | `scene-list.row-selected` #4a4039 | Lista acessível: metadado (scene-list.row-selected) | text | 5,09:1 | 4,50 | ok |
| 476 | `scene-list.row-text` #ede4df | `scene-list.header-bg` #241c17 | Lista acessível: linha (scene-list.header-bg) | text | 13,37:1 | 4,50 | ok |
| 477 | `scene-list.row-meta` #c3b6ad | `scene-list.header-bg` #241c17 | Lista acessível: metadado (scene-list.header-bg) | text | 8,46:1 | 4,50 | ok |
| 478 | `scene-list.row-indicator` #e39200 | `scene-list.row-selected` #4a4039 | Barra da linha selecionada | component | 4,02:1 | 3,00 | ok |
| 479 | `nav-rail.item-text` #c3b6ad | `nav-rail.bg` #241c17 | Item da navegação | text | 8,46:1 | 4,50 | ok |
| 480 | `nav-rail.item-text` #c3b6ad | `nav-rail.item-hover` #332b24 | Item da navegação em hover | text | 7,02:1 | 4,50 | ok |
| 481 | `nav-rail.item-text-active` #f8f2ee | `nav-rail.item-active` #4a4039 | Item ativo da navegação | text | 9,08:1 | 4,50 | ok |
| 482 | `nav-rail.indicator` #e39200 | `nav-rail.item-active` #4a4039 | Barra do item ativo | component | 4,02:1 | 3,00 | ok |
| 483 | `nav-rail.indicator` #e39200 | `nav-rail.bg` #241c17 | Barra do item ativo contra a navegação | component | 6,68:1 | 3,00 | ok |
| 484 | `title-bar.text` #c3b6ad | `title-bar.bg` #18120e | Barra de título | text | 9,37:1 | 4,50 | ok |
| 485 | `title-bar.text-strong` #ede4df | `title-bar.bg` #18120e | Barra de título (nome da sessão) | text | 14,81:1 | 4,50 | ok |
| 486 | `panel.section-title` #f8f2ee | `panel.bg` #241c17 | Título de seção do painel | text | 15,09:1 | 4,50 | ok |
| 487 | `toast.text` #ede4df | `toast.bg` #332b24 | Toast | text | 11,08:1 | 4,50 | ok |
| 488 | `toast.meta-text` #c3b6ad | `toast.bg` #332b24 | Metadado do toast | text | 7,02:1 | 4,50 | ok |
| 489 | `toast.border` #86796f | `color.surface.app` #18120e | Borda do toast sobre fundo da janela | component | 4,39:1 | 3,00 | ok |
| 490 | `toast.border` #86796f | `color.surface.base` #241c17 | Borda do toast sobre painel/cartão | component | 3,97:1 | 3,00 | ok |
| 491 | `banner.info-text` #b0d3f2 | `banner.info-bg` #042740 | Faixa global info | text | 9,81:1 | 4,50 | ok |
| 492 | `banner.info-border` #3a80b7 | `banner.info-bg` #042740 | Borda da faixa info | component | 3,61:1 | 3,00 | ok |
| 493 | `banner.warning-text` #f1d19c | `banner.warning-bg` #372500 | Faixa global warning | text | 10,04:1 | 4,50 | ok |
| 494 | `banner.warning-border` #ae7c00 | `banner.warning-bg` #372500 | Borda da faixa warning | component | 3,98:1 | 3,00 | ok |
| 495 | `banner.danger-text` #fcb3a4 | `banner.danger-bg` #440600 | Faixa global danger | text | 9,53:1 | 4,50 | ok |
| 496 | `banner.danger-border` #bf3d27 | `banner.danger-bg` #440600 | Borda da faixa danger | component | 3,07:1 | 3,00 | ok |
| 497 | `tooltip.text` #18120e | `tooltip.bg` #ede4df | Tooltip | text | 14,81:1 | 4,50 | ok |
| 498 | `dialog.border` #86796f | `color.surface.app` #18120e | Borda do modal do app (aproximação: véu escurece o fundo) | component | 4,39:1 | 3,00 | ok |
| 499 | `menu.item-text` #ede4df | `menu.bg` #332b24 | Item de menu (menu.bg) | text | 11,08:1 | 4,50 | ok |
| 500 | `menu.item-meta` #c3b6ad | `menu.bg` #332b24 | Metadado de menu (menu.bg) | text | 7,02:1 | 4,50 | ok |
| 501 | `menu.item-text` #ede4df | `menu.item-hover` #4a4039 | Item de menu (menu.item-hover) | text | 8,04:1 | 4,50 | ok |
| 502 | `menu.item-meta` #c3b6ad | `menu.item-hover` #4a4039 | Metadado de menu (menu.item-hover) | text | 5,09:1 | 4,50 | ok |
| 503 | `menu.item-danger` #ed8570 | `menu.bg` #332b24 | Item destrutivo de menu | text | 5,41:1 | 4,50 | ok |
| 504 | `menu.item-danger` #ed8570 | `menu.item-danger-hover` #440600 | Item destrutivo de menu em hover | text | 6,43:1 | 4,50 | ok |
| 505 | `menu.border` #86796f | `color.surface.app` #18120e | Borda do menu sobre fundo da janela | component | 4,39:1 | 3,00 | ok |
| 506 | `menu.border` #86796f | `color.surface.base` #241c17 | Borda do menu sobre painel/cartão | component | 3,97:1 | 3,00 | ok |
| 507 | `progress.fill` #e39200 | `progress.track` #4a4039 | Barra de progresso | component | 4,02:1 | 3,00 | ok |
| 508 | `kbd.text` #c3b6ad | `kbd.bg` #332b24 | Tecla de atalho | text | 7,02:1 | 4,50 | ok |
| 509 | `kbd.border` #86796f | `kbd.bg` #332b24 | Borda da tecla | component | 3,29:1 | 3,00 | ok |
| 510 | `empty-state.icon` #a6988e | `color.surface.app` #18120e | Ícone de estado vazio sobre fundo da janela | component | 6,63:1 | 3,00 | ok |
| 511 | `empty-state.title` #f8f2ee | `color.surface.app` #18120e | Título de estado vazio sobre fundo da janela | text | 16,72:1 | 4,50 | ok |
| 512 | `empty-state.text` #c3b6ad | `color.surface.app` #18120e | Texto de estado vazio sobre fundo da janela | text | 9,37:1 | 4,50 | ok |
| 513 | `empty-state.icon` #a6988e | `color.surface.base` #241c17 | Ícone de estado vazio sobre painel/cartão | component | 5,98:1 | 3,00 | ok |
| 514 | `empty-state.title` #f8f2ee | `color.surface.base` #241c17 | Título de estado vazio sobre painel/cartão | text | 15,09:1 | 4,50 | ok |
| 515 | `empty-state.text` #c3b6ad | `color.surface.base` #241c17 | Texto de estado vazio sobre painel/cartão | text | 8,46:1 | 4,50 | ok |
| 516 | `metric-tile.value` #f8f2ee | `color.surface.base` #241c17 | Métrica: value | text | 15,09:1 | 4,50 | ok |
| 517 | `metric-tile.label` #c3b6ad | `color.surface.base` #241c17 | Métrica: label | text | 8,46:1 | 4,50 | ok |
| 518 | `metric-tile.unavailable` #a6988e | `color.surface.base` #241c17 | Métrica: unavailable | text | 5,98:1 | 4,50 | ok |
| 519 | `connection.live` #6bc87b | `color.surface.app` #18120e | Indicador de conexão live sobre fundo da janela | component | 8,98:1 | 3,00 | ok |
| 520 | `connection.live` #6bc87b | `color.surface.base` #241c17 | Indicador de conexão live sobre painel/cartão | component | 8,11:1 | 3,00 | ok |
| 521 | `connection.live-text` #9ae0a4 | `color.surface.base` #241c17 | Rótulo de conexão live | text | 10,82:1 | 4,50 | ok |
| 522 | `connection.catching-up` #569cd4 | `color.surface.app` #18120e | Indicador de conexão catching-up sobre fundo da janela | component | 6,27:1 | 3,00 | ok |
| 523 | `connection.catching-up` #569cd4 | `color.surface.base` #241c17 | Indicador de conexão catching-up sobre painel/cartão | component | 5,66:1 | 3,00 | ok |
| 524 | `connection.catching-up-text` #82b7e4 | `color.surface.base` #241c17 | Rótulo de conexão catching-up | text | 7,85:1 | 4,50 | ok |
| 525 | `connection.stopped` #de5a43 | `color.surface.app` #18120e | Indicador de conexão stopped sobre fundo da janela | component | 4,99:1 | 3,00 | ok |
| 526 | `connection.stopped` #de5a43 | `color.surface.base` #241c17 | Indicador de conexão stopped sobre painel/cartão | component | 4,50:1 | 3,00 | ok |
| 527 | `connection.stopped-text` #ed8570 | `color.surface.base` #241c17 | Rótulo de conexão stopped | text | 6,53:1 | 4,50 | ok |
| 528 | `mode-indicator.default-text` #c3b6ad | `mode-indicator.default-bg` #332b24 | Indicador de modo default | text | 7,02:1 | 4,50 | ok |
| 529 | `mode-indicator.default-border` #86796f | `mode-indicator.default-bg` #332b24 | Borda do indicador de modo default | component | 3,29:1 | 3,00 | ok |
| 530 | `mode-indicator.restricted-text` #b0d3f2 | `mode-indicator.restricted-bg` #042740 | Indicador de modo restricted | text | 9,81:1 | 4,50 | ok |
| 531 | `mode-indicator.restricted-border` #3a80b7 | `mode-indicator.restricted-bg` #042740 | Borda do indicador de modo restricted | component | 3,61:1 | 3,00 | ok |
| 532 | `mode-indicator.permissive-text` #f1d19c | `mode-indicator.permissive-bg` #372500 | Indicador de modo permissive | text | 10,04:1 | 4,50 | ok |
| 533 | `mode-indicator.permissive-border` #ae7c00 | `mode-indicator.permissive-bg` #372500 | Borda do indicador de modo permissive | component | 3,98:1 | 3,00 | ok |
| 534 | `chat.user-text` #fed09b | `chat.user-bg` #3d2400 | Mensagem sua no chat | text | 10,13:1 | 4,50 | ok |
| 535 | `chat.user-border` #bf7900 | `chat.user-bg` #3d2400 | Borda da sua mensagem | component | 4,10:1 | 3,00 | ok |
| 536 | `color.fg.primary` #ede4df | `chat.agent-bg` #241c17 | Mensagem do TechLead no chat | text | 13,37:1 | 4,50 | ok |
| 537 | `speech-balloon.text` #ede4df | `speech-balloon.bg` #18120e | Balão (componente da cena) | text | 14,81:1 | 4,50 | ok |
| 538 | `name-badge.text` #18120e | `name-badge.visitor-bg` #c3b6ad | Crachá de visitante (componente) | text | 9,37:1 | 4,50 | ok |
| 539 | `floor-ring.ring` #e39200 | `color.scene.backdrop` #18120e | Anel de seleção (componente) | component | 7,40:1 | 3,00 | ok |
| 540 | `floor-ring.needs-you-halo` #ff9cc5 | `color.scene.backdrop` #18120e | Halo (componente) | component | 9,55:1 | 3,00 | ok |
| 541 | `floor-ring.hover` #f8b35f | `color.scene.backdrop` #18120e | Hover (componente) | component | 10,25:1 | 3,00 | ok |

## Tokens de cor sem par (decorativos ou verificados em outro lugar)

| Token | Motivo |
|---|---|
| `color.line.subtle` | Divisória decorativa (1,66:1 sobre surface.base); nunca é a única pista de um componente. |
| `color.surface.overlay` | Véu translúcido; o contraste do modal é medido contra surface.app. |
| `color.surface.transparent` | Transparente: herda o fundo de baixo (os textos são medidos contra esse fundo). |
| `color.scene.dim` | Véu translúcido sobre a cena; o texto sobre ele fica em placa opaca. |
| `color.scene.balloon.outline` | Contorno decorativo do balão (a placa já contrasta com a cena). |
| `color.scene.badge.lead-border` | Borda dourada do crachá de lead: reforço visual; o papel também aparece no painel e na lista. |
| `color.chart.grid` | Grade do gráfico, decorativa. |
| `color.chart.sequential.1` | Mapa de calor: sempre com tabela equivalente e valor no tooltip (não depende de contraste). |
| `color.chart.sequential.2` | Idem. |
| `color.chart.sequential.3` | Idem. |
| `color.chart.sequential.4` | Idem. |
| `color.chart.sequential.5` | Idem. |
| `color.chart.sequential.6` | Idem. |
| `button.ghost.bg` | Transparente: o botão fantasma é identificado pelo rótulo e pelo foco. |
| `button.disabled.border` | Componente desabilitado (isento pela WCAG 1.4.11). |
| `input.disabled-border` | Componente desabilitado (isento). |
| `card.border` | Borda decorativa; o cartão é identificado pelo conteúdo e pelo foco. |
| `session-card.border` | Borda decorativa em repouso; hover e foco têm contraste próprio. |
| `portrait.border` | Moldura decorativa do retrato. |
| `portrait.bg` | Fundo do retrato (pixel art sobre ele). |
| `permission-card.border-resolved` | Cartão já respondido (só leitura, decorativo). |
| `permission-card.bg` | Fundo; os textos sobre ele usam fg.* (pares em surface.base). |
| `timeline.track-border` | Borda decorativa do trilho. |
| `timeline.selection` | Faixa de seleção; os marcadores sobre ela também ficam sobre o trilho (pares medidos). |
| `hud.border` | Divisória decorativa do HUD. |
| `nav-rail.border` | Divisória decorativa. |
| `panel.border` | Divisória decorativa. |
| `panel.bg` | Fundo; pares em panel.section-title e fg.* sobre surface.base. |
| `skeleton.base` | Placeholder de carregamento (decorativo, com texto "Carregando…" para leitor de tela). |
| `skeleton.highlight` | Idem. |
| `dialog.bg` | Fundo do modal; textos medidos em surface.base. |
| `dialog.scrim` | Véu translúcido. |
| `chat.agent-border` | Borda decorativa da mensagem do TechLead. |
| `chat.agent-bg` | Fundo; par medido com fg.primary. |
| `speech-balloon.outline` | Contorno decorativo. |
| `name-badge.lead-border` | Reforço visual da borda dourada do lead. |
| `card.bg` | Fundo (= surface.base, pares medidos). |
| `session-card.bg` | Fundo (pares medidos com os textos do cartão). |
| `color.area.techlead.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.area.frontend.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.area.backend.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.area.dados.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.area.infra.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.area.design.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.area.qa.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.area.seguranca.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.area.mobile.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.area.video.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.area.social.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.status.working.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.status.thinking.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.status.idle.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.status.paused.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.status.stopped.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.status.error.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.status.delivered.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.status.needs-you.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.feedback.success.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.feedback.warning.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.feedback.danger.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
| `color.feedback.info.shade` | Sombra da pixel art e de ilustração (cena); não é texto nem borda de componente na UI. |
