// Generates the status/area SVG icons from src/icons.ts: icons/<name>.svg (SVGO), icons/sprite.svg (<symbol>) and
// the review preview docs/design/previews/icones/icons.png (16, 20 and 24 px on neutral.950 and neutral.900, in
// the .300 color of each status/area; 16 px uses stroke-width 2.25 = 1.5 px). Labels use Escritorio Pixel.
// Usage: node scripts/build-icons.ts

import { Resvg } from '@resvg/resvg-js';
import { optimize } from 'svgo';
import {
  ICON_NAMES,
  ICON_ROOT_ATTRS,
  ICONS,
  iconToSvg,
  STROKE_WIDTH_AT_16,
  type IconName,
} from '../src/icons.ts';
import { hex, type ColorPath } from '../src/index.ts';
import { pkgPath, repoPath, writeBinary, writeText } from './lib/io.ts';
import { ICON_SVGO_CONFIG } from './lib/icon-check.ts';

for (const name of ICON_NAMES) {
  const out = optimize(iconToSvg(name), { ...ICON_SVGO_CONFIG, path: `${name}.svg` }).data;
  writeText(pkgPath('icons', `${name}.svg`), `${out}\n`);
}
process.stdout.write(`icons/*.svg: ${String(ICON_NAMES.length)} ícones\n`);

// Sprite: one <symbol> per icon, with the presentation attributes on the symbol.
const symbolAttrs = Object.entries(ICON_ROOT_ATTRS)
  .filter(([k]) => k !== 'xmlns')
  .map(([k, v]) => `${k}="${String(v)}"`)
  .join(' ');
const inner = (name: IconName) =>
  iconToSvg(name)
    .replace(/^<svg[^>]*>/, '')
    .replace(/<\/svg>$/, '');
const sprite = `<svg xmlns="http://www.w3.org/2000/svg">${ICON_NAMES.map((n) => `<symbol id="${n}" ${symbolAttrs}>${inner(n)}</symbol>`).join('')}</svg>`;
const spriteOut = optimize(sprite, {
  multipass: true,
  floatPrecision: 2,
  plugins: [
    {
      name: 'preset-default',
      params: { overrides: { cleanupIds: false, removeHiddenElems: false } },
    },
  ],
}).data;
writeText(pkgPath('icons', 'sprite.svg'), `${spriteOut}\n`);
process.stdout.write('icons/sprite.svg\n');

// Preview.
const colorOf = (name: IconName): string => {
  const [kind, ...rest] = name.split('-');
  const id = rest.join('-');
  return hex((kind === 'status' ? `status.${id}.300` : `area.${id}.300`) as ColorPath);
};
const SIZES = [16, 20, 24] as const;
const cellW = 112;
const rowH = 44;
const panelW = 60 + ICON_NAMES.length * 0 + cellW * 3;
const W = 40 + 2 * (panelW + 40) + 160;
const H = 70 + ICON_NAMES.length * rowH;
const parts: string[] = [];
const bgs = [
  ['neutral.950', hex('neutral.950')],
  ['neutral.900', hex('neutral.900')],
] as const;
bgs.forEach(([label, bg], pi) => {
  const px = 180 + pi * (panelW + 40);
  parts.push(
    `<rect x="${String(px - 20)}" y="40" width="${String(panelW)}" height="${String(H - 50)}" fill="${bg}"/>`,
  );
  parts.push(
    `<text x="${String(px)}" y="30" font-family="Escritorio Pixel" font-size="11" fill="${hex('neutral.300')}" text-rendering="optimizeSpeed">sobre ${label} · 16 · 20 · 24 px</text>`,
  );
  ICON_NAMES.forEach((name, i) => {
    const y = 56 + i * rowH;
    SIZES.forEach((s, si) => {
      const x = px + si * cellW;
      const sw = s === 16 ? STROKE_WIDTH_AT_16 : 2;
      parts.push(
        `<svg x="${String(x)}" y="${String(y + (24 - s) / 2)}" width="${String(s)}" height="${String(s)}" viewBox="0 0 24 24" fill="none" stroke="${colorOf(name)}" stroke-width="${String(sw)}" stroke-linecap="round" stroke-linejoin="round">${inner(name)}</svg>`,
      );
    });
  });
});
ICON_NAMES.forEach((name, i) => {
  const y = 56 + i * rowH + 16;
  parts.push(
    `<text x="20" y="${String(y)}" font-family="Escritorio Pixel" font-size="11" fill="${hex('neutral.100')}" text-rendering="optimizeSpeed">${name}</text>`,
  );
  parts.push(
    `<text x="20" y="${String(y + 12)}" font-family="Escritorio Pixel" font-size="11" fill="${hex('neutral.400')}" text-rendering="optimizeSpeed">${ICONS[name].metaphor}</text>`,
  );
});
// Black-and-white column (shape only).
parts.push(
  `<rect x="${String(W - 150)}" y="40" width="130" height="${String(H - 50)}" fill="#f8f2ee"/>`,
);
parts.push(
  `<text x="${String(W - 140)}" y="30" font-family="Escritorio Pixel" font-size="11" fill="${hex('neutral.300')}" text-rendering="optimizeSpeed">só forma (P&amp;B)</text>`,
);
ICON_NAMES.forEach((name, i) => {
  parts.push(
    `<svg x="${String(W - 100)}" y="${String(56 + i * rowH)}" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#18120e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner(name)}</svg>`,
  );
});
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(W)}" height="${String(H)}" viewBox="0 0 ${String(W)} ${String(H)}"><rect width="${String(W)}" height="${String(H)}" fill="${hex('neutral.950')}"/>${parts.join('')}</svg>`;
const png = new Resvg(svg, {
  fitTo: { mode: 'zoom', value: 2 },
  font: {
    fontFiles: [pkgPath('fonts', 'escritorio-pixel', 'EscritorioPixel-Regular.ttf')],
    loadSystemFonts: false,
    defaultFontFamily: 'Escritorio Pixel',
  },
})
  .render()
  .asPng();
writeBinary(repoPath('docs', 'design', 'previews', 'icones', 'icons.png'), png);
process.stdout.write('docs/design/previews/icones/icons.png (2×)\n');
