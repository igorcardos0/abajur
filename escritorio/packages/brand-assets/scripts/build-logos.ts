// Generates every logo SVG in logos/ from the pixel sources in logos/source/ and optimizes it with SVGO.
// Usage: node scripts/build-logos.ts

import { optimize } from 'svgo';
import { SVGO_CONFIG } from './lib/svgo-config.ts';
import { type Grid, gridsToSvg } from './lib/pixel.ts';
import {
  lockup,
  loadSymbols,
  NAMES,
  readPalette,
  RECOMMENDED,
  trim,
  wordGrid,
} from './lib/brand.ts';
import { hexAt } from './lib/palette-build.ts';
import { pkgPath, writeText } from './lib/io.ts';

const palette = readPalette();
const symbols = loadSymbols(palette);
const LIGHT = hexAt(palette, 'neutral.100');
const DARK = hexAt(palette, 'neutral.950');
const recommended = NAMES.find((n) => n.id === RECOMMENDED);
if (!recommended) throw new Error(`unknown recommended name: ${RECOMMENDED}`);

interface Output {
  readonly file: string;
  readonly grid: Grid;
  readonly title: string;
  /** One-color files paint with currentColor and declare a default `color` on the root element. */
  readonly mono?: string;
}

const outputs: Output[] = [
  { file: 'symbol.svg', grid: trim(symbols.color), title: 'Símbolo (fundo escuro)' },
  { file: 'symbol-on-light.svg', grid: trim(symbols.onLight), title: 'Símbolo (fundo claro)' },
  {
    file: 'symbol-mono-light.svg',
    grid: trim(symbols.mono),
    title: 'Símbolo em uma cor clara',
    mono: LIGHT,
  },
  {
    file: 'symbol-mono-dark.svg',
    grid: trim(symbols.mono),
    title: 'Símbolo em uma cor escura',
    mono: DARK,
  },
  {
    file: 'logo-horizontal.svg',
    grid: trim(lockup(symbols.color, wordGrid(recommended.display, LIGHT))),
    title: recommended.display,
  },
  {
    file: 'logo-horizontal-on-light.svg',
    grid: trim(lockup(symbols.onLight, wordGrid(recommended.display, DARK))),
    title: recommended.display,
  },
  {
    file: 'logo-horizontal-mono-light.svg',
    grid: trim(lockup(symbols.mono, wordGrid(recommended.display, LIGHT))),
    title: recommended.display,
    mono: LIGHT,
  },
  {
    file: 'logo-horizontal-mono-dark.svg',
    grid: trim(lockup(symbols.mono, wordGrid(recommended.display, DARK))),
    title: recommended.display,
    mono: DARK,
  },
  // Wordmarks keep the full 14 px lettering box (cap top to descender) so the three names swap 1:1.
  ...NAMES.map((n) => ({
    file: `wordmark-${n.id}.svg`,
    grid: wordGrid(n.display, LIGHT),
    title: n.display,
    mono: LIGHT,
  })),
];

for (const out of outputs) {
  let svg = gridsToSvg(out.grid.width, out.grid.height, [{ grid: out.grid, x: 0, y: 0 }], {
    title: out.title,
    currentColor: out.mono !== undefined,
  });
  if (out.mono !== undefined) svg = svg.replace('<svg ', `<svg color="${out.mono}" `);
  const optimized = optimize(svg, { ...SVGO_CONFIG, path: out.file }).data;
  writeText(pkgPath('logos', out.file), `${optimized}\n`);
  process.stdout.write(`logos/${out.file}  ${String(out.grid.width)}×${String(out.grid.height)}\n`);
}
