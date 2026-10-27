// Brand composition shared by the logo build, the app icon build and the previews:
// name proposals, the symbol variants, the pixel lettering and the lockups, all as pixel grids.

import { readFileSync } from 'node:fs';
import { hexAt, type PaletteJson } from './palette-build.ts';
import { type Grid, readGridSource, resolveGrid } from './pixel.ts';
import { pkgPath } from './io.ts';

export interface NameProposal {
  /** ASCII id used in file names (no accents). */
  readonly id: string;
  /** Display name, as written in the wordmark. */
  readonly display: string;
}

export const NAMES: readonly NameProposal[] = [
  { id: 'abajur', display: 'Abajur' },
  { id: 'serao', display: 'Serão' },
  { id: 'batente', display: 'Batente' },
];

/** Provisional name used in every lockup until the user decides (docs/design/naming.md). */
export const RECOMMENDED = 'abajur';

export function readPalette(): PaletteJson {
  return JSON.parse(readFileSync(pkgPath('palette', 'palette.json'), 'utf8')) as PaletteJson;
}

export function emptyGrid(width: number, height: number): Grid {
  return { width, height, cells: new Array<string | null>(width * height).fill(null) };
}

/** Pastes `src` onto `dst` at (x, y); opaque cells of src win. Returns a new grid. */
export function paste(dst: Grid, src: Grid, x: number, y: number): Grid {
  const cells = [...dst.cells];
  for (let gy = 0; gy < src.height; gy++) {
    for (let gx = 0; gx < src.width; gx++) {
      const c = src.cells[gy * src.width + gx];
      const tx = x + gx;
      const ty = y + gy;
      if (c != null && tx >= 0 && ty >= 0 && tx < dst.width && ty < dst.height) {
        cells[ty * dst.width + tx] = c;
      }
    }
  }
  return { ...dst, cells };
}

/** Bounding box of the opaque cells. */
export function bbox(grid: Grid): { x: number; y: number; w: number; h: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (grid.cells[y * grid.width + x] != null) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  }
  if (x1 < 0) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Crops a grid to its opaque bounding box (tight viewBox with origin 0 0, no offset). */
export function trim(grid: Grid): Grid {
  const b = bbox(grid);
  const cells: (string | null)[] = [];
  for (let y = b.y; y < b.y + b.h; y++) {
    for (let x = b.x; x < b.x + b.w; x++) cells.push(grid.cells[y * grid.width + x] ?? null);
  }
  return { width: b.w, height: b.h, cells };
}

/**
 * Adds an outline cell above every opaque cell whose top neighbor is empty
 * (the "on light" symbol: on a light background the lit wall caps need a dark edge).
 */
export function outlineTop(grid: Grid, hex: string): Grid {
  const cells = [...grid.cells];
  for (let y = 1; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (grid.cells[y * grid.width + x] != null && grid.cells[(y - 1) * grid.width + x] == null) {
        cells[(y - 1) * grid.width + x] = hex;
      }
    }
  }
  return { ...grid, cells };
}

export interface Symbols {
  readonly color: Grid;
  readonly onLight: Grid;
  readonly mono: Grid;
}

export function loadSymbols(palette: PaletteJson): Symbols {
  const color = resolveGrid(readGridSource(pkgPath('logos', 'source', 'symbol.json')), palette);
  const mono = resolveGrid(readGridSource(pkgPath('logos', 'source', 'symbol-mono.json')), palette);
  return { color, onLight: outlineTop(color, hexAt(palette, 'neutral.950')), mono };
}

interface LetteringSource {
  readonly height: number;
  readonly baseline: number;
  readonly tracking: number;
  readonly kerning: Readonly<Record<string, number>>;
  readonly glyphs: Readonly<Record<string, readonly string[]>>;
}

export function readLettering(): LetteringSource {
  return JSON.parse(
    readFileSync(pkgPath('logos', 'source', 'lettering.json'), 'utf8'),
  ) as LetteringSource;
}

/** Sets a word in the pixel lettering, in one color, with tracking and kerning pairs. */
export function wordGrid(text: string, hex: string, lettering = readLettering()): Grid {
  const chars = Array.from(text.normalize('NFC'));
  const glyphs = chars.map((ch) => {
    const g = lettering.glyphs[ch];
    if (!g) throw new Error(`lettering has no glyph for "${ch}"`);
    return g;
  });
  const xs: number[] = [];
  let x = 0;
  chars.forEach((ch, i) => {
    if (i > 0) x += lettering.tracking + (lettering.kerning[`${chars[i - 1] ?? ''}${ch}`] ?? 0);
    xs.push(x);
    x += glyphs[i]?.[0]?.length ?? 0;
  });
  let grid = emptyGrid(x, lettering.height);
  glyphs.forEach((rows, i) => {
    const cells = rows.flatMap((row) => Array.from(row).map((c) => (c === '#' ? hex : null)));
    grid = paste(grid, { width: rows[0]?.length ?? 0, height: rows.length, cells }, xs[i] ?? 0, 0);
  });
  return grid;
}

/** Gap between the symbol and the wordmark, in grid pixels. */
export const LOCKUP_GAP = 6;
/**
 * Top of the lettering box in the 24 px symbol grid. The walls start at row 1 and the floor tip ends at row 22,
 * so the cap height (rows 7–17) is centered on the symbol.
 */
export const LOCKUP_WORD_Y = 7;

/**
 * Horizontal lockup: symbol (untrimmed 24 px grid, so the outline-on-light variant keeps the same alignment)
 * + gap + wordmark, in the same pixel grid. Callers trim the result.
 */
export function lockup(symbol: Grid, word: Grid): Grid {
  const width = symbol.width + LOCKUP_GAP + word.width;
  const height = Math.max(symbol.height, LOCKUP_WORD_Y + word.height);
  return paste(
    paste(emptyGrid(width, height), symbol, 0, 0),
    word,
    symbol.width + LOCKUP_GAP,
    LOCKUP_WORD_Y,
  );
}
