// Builds pixel/palette.json: the indexed palette of the scene.
// - Brand colors: every token path ("neutral.950", "area.qa.400"…) referenced by any pixel/**/*.json file, with the
//   hex copied from palette/palette.json (the brand palette stays the single source of truth).
// - Exception ramps (brand guide §7.3, 1.0.1): skin.*, hair.*, foliage.*, defined below in OKLCH and finalized with
//   the same gamut mapping and rounding as the brand palette (scripts/lib/palette-build.ts → finalizeColor).
// Usage: node scripts/pixel/gen-palette.ts

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readPalette } from '../lib/brand.ts';
import { pkgPath, writeJson } from '../lib/io.ts';
import { finalizeColor, hexAt } from '../lib/palette-build.ts';

const STEP_ORDER = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];
const FAMILY_ORDER = ['neutral', 'primary', 'night', 'phosphor', 'area', 'status'];
const TOKEN_RE =
  /^(?:(?:neutral|primary|phosphor|night)\.(?:50|100|200|300|400|500|600|700|800|900|950)|(?:area|status)\.[a-z-]+\.(?:50|100|200|300|400|500|600|700|800|900|950))$/;

/** Ramp step offsets relative to the base: [ΔL, ΔC, ΔH]. Shadows pull toward red/night, lights toward amber. */
const SKIN_STEPS: Record<string, readonly [number, number, number]> = {
  light: [0.05, -0.006, 6],
  base: [0, 0, 0],
  shade: [-0.09, 0.006, -10],
  line: [-0.19, 0.004, -16],
};
const SKIN_TONES: Record<string, readonly [number, number, number]> = {
  // id: base [L, C, H]
  '1': [0.9, 0.038, 62],
  '2': [0.83, 0.058, 58],
  '3': [0.76, 0.072, 64],
  '4': [0.69, 0.066, 76],
  '5': [0.61, 0.082, 52],
  '6': [0.51, 0.078, 46],
  '7': [0.41, 0.058, 40],
};

const HAIR_STEPS: Record<string, readonly [number, number, number]> = {
  light: [0.1, 0.004, 6],
  base: [0, 0, 0],
  shade: [-0.07, -0.004, -8],
};
const HAIR_COLORS: Record<string, readonly [number, number, number]> = {
  black: [0.29, 0.014, 50],
  ink: [0.3, 0.04, 268],
  espresso: [0.35, 0.044, 48],
  brown: [0.42, 0.062, 54],
  chestnut: [0.47, 0.092, 44],
  auburn: [0.48, 0.12, 32],
  copper: [0.61, 0.13, 54],
  honey: [0.69, 0.1, 76],
  blonde: [0.8, 0.095, 90],
  platinum: [0.86, 0.034, 92],
  gray: [0.62, 0.01, 75],
  silver: [0.8, 0.008, 85],
};

const FOLIAGE: Record<string, readonly [number, number, number]> = {
  light: [0.74, 0.11, 128],
  base: [0.6, 0.11, 136],
  shade: [0.47, 0.09, 152],
  deep: [0.36, 0.07, 172],
};

interface OutColor {
  id: string;
  hex: string;
  group: 'brand' | 'skin' | 'hair' | 'foliage';
  token?: string;
  oklch?: [number, number, number];
}

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (name.endsWith('.json') && name !== 'palette.json' && name !== 'schema.json')
      out.push(path);
  }
}

function collectTokens(value: unknown, into: Set<string>): void {
  if (typeof value === 'string') {
    if (TOKEN_RE.test(value)) into.add(value);
  } else if (Array.isArray(value)) {
    for (const v of value) collectTokens(v, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const v of Object.values(value)) collectTokens(v, into);
  }
}

function tokenSortKey(token: string): [number, string, number] {
  const parts = token.split('.');
  const family = parts[0] ?? '';
  const step = parts[parts.length - 1] ?? '';
  const sub = parts.length === 3 ? (parts[1] ?? '') : '';
  return [FAMILY_ORDER.indexOf(family), sub, STEP_ORDER.indexOf(step)];
}

function ramp(
  prefix: string,
  group: OutColor['group'],
  base: readonly [number, number, number],
  steps: Record<string, readonly [number, number, number]>,
): OutColor[] {
  return Object.entries(steps).map(([step, [dl, dc, dh]]) => {
    const v = finalizeColor({
      l: base[0] + dl,
      c: Math.max(0, base[1] + dc),
      h: (base[2] + dh + 360) % 360,
    });
    return { id: `${prefix}.${step}`, hex: v.hex, group, oklch: v.components };
  });
}

const files: string[] = [];
walk(pkgPath('pixel'), files);
const tokens = new Set<string>();
for (const file of files) collectTokens(JSON.parse(readFileSync(file, 'utf8')), tokens);
// The skin/hair/foliage ramps reference no brand token; area ramps used by outfits are listed explicitly so the
// palette is complete even before every outfit is used by a recipe.
for (const area of [
  'techlead',
  'frontend',
  'backend',
  'dados',
  'infra',
  'design',
  'qa',
  'seguranca',
  'mobile',
  'video',
  'social',
]) {
  for (const step of ['300', '400', '600', '700']) tokens.add(`area.${area}.${step}`);
}

// Status icon slots (f/l/d → status.<id>.400/300/600): only the steps each icon actually draws.
const icons = JSON.parse(readFileSync(pkgPath('pixel', 'ui', 'status-icons.json'), 'utf8')) as {
  legend: Record<string, string>;
  slots: Record<string, string>;
  icons: Record<string, { frames: string[][] }>;
};
for (const [status, icon] of Object.entries(icons.icons)) {
  const used = new Set(icon.frames.flat().join(''));
  for (const [ch, slot] of Object.entries(icons.legend)) {
    const step = icons.slots[slot];
    if (step !== undefined && used.has(ch)) tokens.add(`status.${status}.${step}`);
  }
}

const brand = readPalette();
const sorted = [...tokens].sort((a, b) => {
  const ka = tokenSortKey(a);
  const kb = tokenSortKey(b);
  return ka[0] - kb[0] || ka[1].localeCompare(kb[1]) || ka[2] - kb[2];
});
const colors: OutColor[] = sorted.map((token) => ({
  id: token,
  hex: hexAt(brand, token),
  group: 'brand',
  token,
}));

const rampsOut = {
  skin: {} as Record<string, string[]>,
  hair: {} as Record<string, string[]>,
  foliage: {} as Record<string, string[]>,
};
for (const [tone, base] of Object.entries(SKIN_TONES)) {
  const r = ramp(`skin.${tone}`, 'skin', base, SKIN_STEPS);
  colors.push(...r);
  rampsOut.skin[tone] = r.map((c) => c.id);
}
for (const [name, base] of Object.entries(HAIR_COLORS)) {
  const r = ramp(`hair.${name}`, 'hair', base, HAIR_STEPS);
  colors.push(...r);
  rampsOut.hair[name] = r.map((c) => c.id);
}
const foliage = Object.entries(FOLIAGE).map(([step, base]) => {
  const v = finalizeColor({ l: base[0], c: base[1], h: base[2] });
  return { id: `foliage.${step}`, hex: v.hex, group: 'foliage' as const, oklch: v.components };
});
colors.push(...foliage);
rampsOut.foliage.leaf = foliage.map((c) => c.id);

await writeJson(pkgPath('pixel', 'palette.json'), {
  version: 1,
  $description:
    'Paleta indexada da cena (o índice é a posição em colors). Cores "brand" vêm de palette/palette.json (token); skin/hair/foliage são as rampas só da cena (guia §7.3, 1.0.1), em OKLCH com o mesmo gamut mapping da paleta. Gerado por scripts/pixel/gen-palette.ts.',
  colors,
  ramps: rampsOut,
});
process.stdout.write(
  `pixel/palette.json: ${String(colors.length)} cores (${String(sorted.length)} da marca, ${String(colors.length - sorted.length)} das rampas da cena)\n`,
);
