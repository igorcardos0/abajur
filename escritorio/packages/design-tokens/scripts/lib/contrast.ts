// WCAG 2.2 contrast (relative luminance, §1.4.3 / §1.4.11) of every fg/bg pair declared in contrast-pairs.json,
// and the Markdown report written to docs/design/contraste.md.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const PAIR_KINDS = ['text', 'large-text', 'component', 'focus', 'disabled'] as const;
export type PairKind = (typeof PAIR_KINDS)[number];

export interface ContrastPair {
  fg: string;
  bg: string;
  kind: PairKind;
  use: string;
}

export interface DecorativeToken {
  token: string;
  reason: string;
}

export interface ContrastPairsFile {
  $description: string;
  targets: Record<PairKind, number>;
  pairs: ContrastPair[];
  decorative: DecorativeToken[];
}

export interface ColorInfo {
  hex: string;
  alpha: number;
}

export interface PairResult extends ContrastPair {
  fgHex: string;
  bgHex: string;
  ratio: number;
  target: number;
  pass: boolean;
}

const PAIRS_FILE = fileURLToPath(new URL('../../contrast-pairs.json', import.meta.url));

export function loadContrastPairs(): ContrastPairsFile {
  return JSON.parse(readFileSync(PAIRS_FILE, 'utf8')) as ContrastPairsFile;
}

function channel(hex: string, offset: number): number {
  const v = parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance of an sRGB `#rrggbb` color (WCAG 2.2 definition). */
export function relativeLuminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`Expected #rrggbb, got ${hex}`);
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

/** Contrast ratio (1–21) between two `#rrggbb` colors. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

/** Evaluates every pair. Pairs with a translucent color cannot be measured and are rejected. */
export function evaluatePairs(
  file: ContrastPairsFile,
  colors: ReadonlyMap<string, ColorInfo>,
): PairResult[] {
  return file.pairs.map((pair) => {
    const fg = colors.get(pair.fg);
    const bg = colors.get(pair.bg);
    if (!fg) throw new Error(`contrast-pairs.json: unknown color token ${pair.fg}`);
    if (!bg) throw new Error(`contrast-pairs.json: unknown color token ${pair.bg}`);
    if (fg.alpha < 1 || bg.alpha < 1) {
      throw new Error(`contrast-pairs.json: translucent color in ${pair.fg} on ${pair.bg}`);
    }
    const ratio = contrastRatio(fg.hex, bg.hex);
    const target = file.targets[pair.kind];
    // Compare with the ratio rounded down to 2 decimals, the precision shown in the report.
    return {
      ...pair,
      fgHex: fg.hex,
      bgHex: bg.hex,
      ratio,
      target,
      pass: Math.floor(ratio * 100) / 100 >= target,
    };
  });
}

const KIND_LABEL: Record<PairKind, string> = {
  text: 'texto (4,5:1)',
  'large-text': 'texto grande (3:1)',
  component: 'componente (3:1)',
  focus: 'foco (3:1)',
  disabled: 'desabilitado (3:1, política do app; isento pela WCAG)',
};

const pt = (n: number): string => n.toFixed(2).replace('.', ',');

/** Markdown report (PT-BR) with every ratio. */
export function contrastReport(
  file: ContrastPairsFile,
  colors: ReadonlyMap<string, ColorInfo>,
): string {
  const results = evaluatePairs(file, colors);
  const failing = results.filter((r) => !r.pass);
  const byKind = PAIR_KINDS.map((kind) => {
    const list = results.filter((r) => r.kind === kind);
    const worst = list.reduce<PairResult | null>(
      (min, r) => (min === null || r.ratio < min.ratio ? r : min),
      null,
    );
    return { kind, count: list.length, worst };
  });
  const lines = [
    '# Contraste WCAG 2.2 dos tokens',
    '',
    '> Gerado por `pnpm --filter @escritorio/design-tokens build` (script `scripts/lib/contrast.ts`) a partir de',
    '> `packages/design-tokens/contrast-pairs.json` e dos valores resolvidos de `tokens.json`. Não edite à mão.',
    '> O teste `src/contrast.test.ts` falha se algum par ficar abaixo do alvo.',
    '',
    `- Pares verificados: **${String(results.length)}**. Abaixo do alvo: **${String(failing.length)}**.`,
    '- Alvos: texto 4,5:1; texto grande (≥ 24 px, ou ≥ 18,66 px em negrito) 3:1; componente e foco 3:1;',
    '  desabilitado 3:1 por política do app (a WCAG isenta).',
    '- Só tema escuro na v1. Razões arredondadas para baixo em 2 casas.',
    '',
    '## Resumo por tipo',
    '',
    '| Tipo | Pares | Pior caso | Razão |',
    '|---|---:|---|---:|',
    ...byKind.map(({ kind, count, worst }) =>
      worst === null
        ? `| ${KIND_LABEL[kind]} | 0 | — | — |`
        : `| ${KIND_LABEL[kind]} | ${String(count)} | \`${worst.fg}\` sobre \`${worst.bg}\` | ${pt(Math.floor(worst.ratio * 100) / 100)}:1 |`,
    ),
    '',
    '## Todos os pares',
    '',
    '| # | Frente | Fundo | Uso | Tipo | Razão | Alvo | Resultado |',
    '|---:|---|---|---|---|---:|---:|---|',
    ...results.map(
      (r, i) =>
        `| ${String(i + 1)} | \`${r.fg}\` ${r.fgHex} | \`${r.bg}\` ${r.bgHex} | ${r.use} | ${r.kind} | ${pt(Math.floor(r.ratio * 100) / 100)}:1 | ${pt(r.target)} | ${r.pass ? 'ok' : '**abaixo do alvo**'} |`,
    ),
    '',
    '## Tokens de cor sem par (decorativos ou verificados em outro lugar)',
    '',
    '| Token | Motivo |',
    '|---|---|',
    ...file.decorative.map((d) => `| \`${d.token}\` | ${d.reason} |`),
    '',
  ];
  return lines.join('\n');
}
