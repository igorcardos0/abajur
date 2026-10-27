# @escritorio/design-tokens

Tokens de design do app (nome provisório **Abajur**), em **W3C DTCG Format Module 2025.10**, com build pelo
**Style Dictionary 5.7.1**. Dono: lead-design. Guia de marca: `docs/design/brand-guide.md`. Specs de tela:
`docs/design/ux/`.

**Só tema escuro na v1** (decisão do plano: "escuro aconchegante"). Não há `.dark` nem tema claro: tudo fica em `:root`.

## Changelog

- **1.0.0 (2026-10-27, O0-DS-01.3):** versão inicial. Camadas `primitive` → `semantic` → `component`; saídas CSS,
  shadcn/ui, Tailwind 4, TS e JSON plano versionadas em `generated/`; 513 pares de contraste verificados.

## Camadas e regra de uso

| Camada      | O que tem                                                                                                                                                                                                                                                                                                        | Quem usa                      |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `primitive` | `primitive.color` = cópia **exata** de `@escritorio/brand-assets/palette/palette.json`; cores com alpha; escalas de espaço (grid de 4 px), tamanho, raio, traço, sombra, z, duração, curva, fonte, breakpoints                                                                                                   | **Ninguém fora deste pacote** |
| `semantic`  | Papéis: `color.surface.*`, `color.fg.*`, `color.line.*`, `color.accent.*`, `color.focus.*`, `color.area.<id>.*`, `color.status.<id>.*`, `color.feedback.*`, `color.scene.*`, `color.chart.*`, `typography.*`, `space.*`, `radius.*`, `shadow.*`, `z.*`, `size.*`, `motion.*`, `motion-reduced.*`, `breakpoint.*` | UI, motor da cena, gráficos   |
| `component` | Um grupo por componente de `docs/design/ux/componentes.md` que precisa de valor próprio (`button.*`, `input.*`, `permission-card.*`, `speech-balloon.*`…)                                                                                                                                                        | UI e motor da cena            |

Regras (verificadas por teste):

- **Consumidores usam só `semantic` e `component`.** Os arquivos gerados nem emitem as primitivas.
- Toda cor `semantic` é um alias de primitiva; toda cor `component` é um alias de `semantic`. Nenhum hex fora de `primitive`.
- Toda referência resolve; nenhum nome CSS ou Tailwind colide.
- Cor de área ou de estado **nunca sozinha**: sempre com o ícone (`area-<id>.svg`, `status-<id>.svg`) e o rótulo.
- `color.fg.tertiary` e as cores `*.text` de área/estado só sobre `surface.app`/`base`/`raised`/`inset`. Sobre
  `surface.selected`, use `fg.strong`/`fg.primary`/`fg.secondary` e chips (que têm fundo próprio).

## Saídas (`generated/`, versionadas)

`pnpm --filter @escritorio/design-tokens build` regenera tudo. O teste `src/freshness.test.ts` falha se algum arquivo
estiver diferente de um build novo (o `pnpm verify` roda `typecheck` antes de `build` e o `pnpm dev` não roda o build dos
pacotes: por isso as saídas ficam no checkout). Tudo sai formatado pelo Prettier da raiz.

| Export                                         | Arquivo                           | Conteúdo                                                                                                                                                                               |
| ---------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@escritorio/design-tokens/css/tokens.css`     | `generated/css/tokens.css`        | `--esc-*` de todos os tokens `semantic` e `component`, com valores resolvidos; bloco de movimento reduzido                                                                             |
| `@escritorio/design-tokens/css/shadcn.css`     | `generated/css/shadcn.css`        | As variáveis do shadcn/ui (`--background`, `--primary`, `--ring`, `--radius`, `--chart-1..5`, `--sidebar-*`…) apontando para os tokens                                                 |
| `@escritorio/design-tokens/tailwind/theme.css` | `generated/tailwind/theme.css`    | Preset do Tailwind 4 (`@theme inline`): `--color-*`, `--font-*`, `--text-*`, `--radius-*`, `--shadow-*`, `--ease-*`, `--spacing-*`, `--breakpoint-*`, `--animate-needs-you-pulse`      |
| `@escritorio/design-tokens` (`src/index.ts`)   | `generated/ts/tokens.ts`          | Módulo tipado `as const`: `color` (hex, `0xRRGGBB`, alpha), `dimensionPx`, `durationMs`, `numberValue`, `cubicBezier`, `fontFamily`, `shadow`, `typography`, `reducedMotion`, `cssVar` |
| `@escritorio/design-tokens/tokens.json`        | `tokens.json`                     | A fonte DTCG (para ferramentas)                                                                                                                                                        |
| —                                              | `generated/json/tokens.flat.json` | Mapa plano `caminho → { layer, type, value, cssVar, reference, description }`                                                                                                          |
| —                                              | `docs/design/contraste.md`        | Tabela de contraste WCAG 2.2 de todos os pares de `contrast-pairs.json`                                                                                                                |

### Nomes

- Caminho público = caminho DTCG sem a camada: `semantic.color.surface.base` → `color.surface.base`;
  `component.button.primary.bg` → `button.primary.bg`.
- CSS: `--esc-` + caminho com hífens (`--esc-color-surface-base`, `--esc-button-primary-bg`). Tipografia expande em
  `--esc-typography-body-font-size`, `-line-height`, `-letter-spacing`, `-font-weight`, `-font-family`.
- Tailwind: cor semântica sem o `color.` (`bg-surface-base`, `text-fg-secondary`, `border-line-component`,
  `text-area-qa-text`, `bg-status-error-soft-bg`); cor de componente com o caminho todo (`bg-button-primary-bg`);
  tipografia `text-body`, `text-title-1`, `text-caption`, `text-mono` (a família vem de `font-sans`/`font-mono`);
  espaço `p-inset-panel`, `gap-stack-md`, `px-gutter-page`; tamanho `size-target-default`, `h-button-height-md`,
  `w-panel-width-standard`; raio `rounded-control`, `rounded-card`, `rounded-chip`; sombra `shadow-overlay`;
  curva `ease-ui`; breakpoints `compact:` (≥ 1024), `standard:` (≥ 1280), `wide:` (≥ 1600). `--spacing` = 4 px.
- Unidades: tamanhos e espaços em **rem** (a preferência "Tamanho da interface" muda `html { font-size }`); traços,
  anel de foco e sombras em **px**. No TS, tudo em px/ms.

## Como o `apps/web` consome

1. Dependência: `"@escritorio/design-tokens": "workspace:*"` no `apps/web/package.json` e o nome em
   `transpilePackages` do `next.config.ts` (só se importar o módulo TS).
2. `apps/web/src/app/globals.css`: **substitua** os blocos `:root { … }`, `.dark { … }` e o `@theme inline { … }` do
   scaffold (as variáveis padrão do shadcn) por estes imports, nesta ordem:

   ```css
   @import 'tailwindcss';
   @import 'tw-animate-css';
   @import 'shadcn/tailwind.css';
   @import '@escritorio/brand-assets/fonts/fonts.css';
   @import '@escritorio/design-tokens/css/tokens.css';
   @import '@escritorio/design-tokens/css/shadcn.css';
   @import '@escritorio/design-tokens/tailwind/theme.css';

   @layer base {
     * {
       @apply border-border outline-ring/50;
     }
     body {
       @apply bg-background text-foreground font-sans text-body;
     }
     code,
     kbd,
     pre,
     samp {
       font-variant-ligatures: none; /* comando mostrado = comando executado (guia §6) */
     }
   }
   ```

3. **Não** adicione a classe `.dark` no `<html>`: os `dark:` do shadcn ficam inertes e os valores de `:root` já são os
   escuros. Tire o `@custom-variant dark` se ninguém usar.
4. Ajustes obrigatórios nos componentes do shadcn (contraste):
   - `Button` variante `destructive`: troque `text-white` por `text-destructive-foreground` (branco sobre
     `status.error.400` dá 3,6:1, abaixo de 4,5:1).
   - `Input`/`Textarea`/`Select`: fundo `bg-input-bg` (o padrão do shadcn é transparente) e borda `border-input-border`.
   - Itens de menu destrutivos: hover `bg-menu-item-danger-hover`.
5. Movimento reduzido: o `tokens.css` segue o `prefers-reduced-motion` do sistema. A preferência do app (Configurações >
   Aparência) grava `data-motion="reduce"` ou `data-motion="full"` no `<html>`; sem o atributo, segue o sistema.
6. Tamanho da interface: `html { font-size: 100% | 112.5% | 125% }` (preferência local do renderer). O canvas da cena
   não escala por isso.

## Como o `office-engine` (PixiJS) consome

```ts
import {
  color,
  dimensionPx,
  durationMs,
  numberValue,
  reducedMotion,
} from '@escritorio/design-tokens';

const ring = color['floor-ring.ring'].number; // 0xe39200
const balloonMax = numberValue['speech-balloon.max-chars']; // 28
const pulseMs = prefersReducedMotion
  ? reducedMotion.durationMs['motion.duration.pulse'] // 0 = halo fixo
  : durationMs['motion.duration.pulse']; // 1600
```

As cores da pixel art (roupa, móveis, luz) vêm do kit `@escritorio/brand-assets/pixel` (indexado a partir da mesma
paleta), não deste pacote. Daqui saem as cores e os números da **UI da cena** (balão, crachá, anel de seleção, halo).

## Scripts

| Script                  | O que faz                                                                                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm build`            | Style Dictionary → `generated/**` + `docs/design/contraste.md`                                                                                                                           |
| `pnpm test`             | Frescor de generated/, cópia da paleta, camadas e referências, contraste (513 pares), conversões DTCG, balões (104 exemplos), specs de UX (tokens existentes, sem hex, microcopy em dia) |
| `pnpm lint`/`typecheck` | ESLint (`node`) e `tsc --noEmit`                                                                                                                                                         |
| `pnpm sync:palette`     | Copia `palette.json` para `primitive.color` (depois de `pnpm --filter @escritorio/brand-assets palette`)                                                                                 |
| `pnpm contrast:report`  | Só o `docs/design/contraste.md`                                                                                                                                                          |
| `pnpm validate:baloes`  | Valida `docs/design/ux/baloes.json` contra `baloes.schema.json` (ajv, JSON Schema 2020-12)                                                                                               |
| `pnpm microcopy`        | Regenera `docs/design/ux/microcopy.md` a partir das tabelas de microcopy das specs                                                                                                       |

## DTCG 2025.10 e Style Dictionary

- Cores são objetos `{ colorSpace: "oklch", components: [L, C, H], alpha?, hex }`. O Style Dictionary 5.7.1 lê esse
  formato (o teste `values.test.ts` confere que o `color/hex` dele dá o mesmo hex da paleta para as 231 cores), mas o
  build usa um transform próprio (`escritorio/css-value`) que escreve o **`hex` guardado** (a verdade da paleta, guia
  §5.1) e `#rrggbbaa` quando há alpha. Cor sem `hex` válido é recusada.
- Dimensões e durações são objetos `{ value, unit }`; sombras e tipografia são compostos; `lineHeight` é razão.
- Mudar um nome de token é mudança incompatível: mantenha o nome antigo como alias por uma versão e registre no changelog.

## Contraste

`contrast-pairs.json` lista cada par frente/fundo usado (texto, texto grande, componente, foco, desabilitado). O teste
`src/contrast.test.ts` calcula a razão WCAG 2.2 de todos e falha abaixo do alvo; também falha se algum token de cor
público não estiver em nenhum par nem na lista `decorative` (com motivo). Ao criar um componente novo, acrescente os
pares dele.
