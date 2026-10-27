// Pixel grids as data: parsing, raster (RGBA) and SVG output (one merged path per color, crispEdges).

import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { hexToRgb } from './color.ts';
import { hexAt, type PaletteJson } from './palette-build.ts';

/**
 * Source format (JSON):
 * { "width": 24, "height": 24, "legend": { "a": "primary.400", "k": "#2a1a12" }, "rows": ["..aa..", ...] }
 * "." is always transparent. Legend values are palette paths ("area.qa.400") or literal "#rrggbb".
 */
export interface GridSource {
  readonly $description?: string;
  readonly width: number;
  readonly height: number;
  readonly legend: Readonly<Record<string, string>>;
  readonly rows: readonly string[];
}

/** A resolved grid: hex color per cell, or null for transparent. */
export interface Grid {
  readonly width: number;
  readonly height: number;
  readonly cells: readonly (string | null)[];
}

export function readGridSource(file: string): GridSource {
  return JSON.parse(readFileSync(file, 'utf8')) as GridSource;
}

export function resolveGrid(src: GridSource, palette: PaletteJson): Grid {
  if (src.rows.length !== src.height) {
    throw new Error(`grid has ${String(src.rows.length)} rows, expected ${String(src.height)}`);
  }
  const colors: Record<string, string> = {};
  for (const [ch, ref] of Object.entries(src.legend)) {
    colors[ch] = ref.startsWith('#') ? ref.toLowerCase() : hexAt(palette, ref);
  }
  const cells: (string | null)[] = [];
  src.rows.forEach((row, y) => {
    if (row.length !== src.width) {
      throw new Error(
        `row ${String(y)} has ${String(row.length)} cells, expected ${String(src.width)}`,
      );
    }
    for (const ch of row) {
      if (ch === '.') cells.push(null);
      else {
        const hex = colors[ch];
        if (hex === undefined)
          throw new Error(`legend has no entry for "${ch}" (row ${String(y)})`);
        cells.push(hex);
      }
    }
  });
  return { width: src.width, height: src.height, cells };
}

/** Replaces every opaque cell color through a mapping (used for the one-color versions). */
export function recolor(grid: Grid, map: (hex: string) => string | null): Grid {
  return { ...grid, cells: grid.cells.map((c) => (c === null ? null : map(c))) };
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Merges the cells of one color into rectangles (horizontal runs, then identical runs stacked). */
export function rectsForColor(grid: Grid, hex: string, dx = 0, dy = 0): Rect[] {
  const open = new Map<string, { x: number; y: number; w: number; h: number }>();
  const done: Rect[] = [];
  for (let y = 0; y < grid.height; y++) {
    const runs: { x: number; w: number }[] = [];
    let x = 0;
    while (x < grid.width) {
      if (grid.cells[y * grid.width + x] === hex) {
        const start = x;
        while (x < grid.width && grid.cells[y * grid.width + x] === hex) x++;
        runs.push({ x: start, w: x - start });
      } else x++;
    }
    const seen = new Set<string>();
    for (const run of runs) {
      const key = `${String(run.x)}:${String(run.w)}`;
      seen.add(key);
      const rect = open.get(key);
      if (rect && rect.y + rect.h === y) rect.h++;
      else {
        if (rect) done.push(rect);
        open.set(key, { x: run.x, y, w: run.w, h: 1 });
      }
    }
    for (const [key, rect] of open) {
      if (!seen.has(key)) {
        done.push(rect);
        open.delete(key);
      }
    }
  }
  done.push(...open.values());
  return done
    .map((r) => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

/** SVG path data for a list of rectangles (absolute moves, relative h/v; integer coordinates). */
export function pathData(rects: readonly Rect[]): string {
  return rects
    .map((r) => `M${String(r.x)} ${String(r.y)}h${String(r.w)}v${String(r.h)}h${String(-r.w)}z`)
    .join('');
}

/** Distinct opaque colors of a grid, in first-seen order. */
export function gridColors(grid: Grid): string[] {
  const out: string[] = [];
  for (const c of grid.cells) if (c !== null && !out.includes(c)) out.push(c);
  return out;
}

export interface Placed {
  readonly grid: Grid;
  readonly x: number;
  readonly y: number;
}

/**
 * Builds an SVG document from placed grids. `currentColor` mode paints every opaque cell with currentColor
 * (one path). The output is already minimal; SVGO runs afterwards anyway.
 */
export function gridsToSvg(
  width: number,
  height: number,
  placed: readonly Placed[],
  options: { title: string; currentColor?: boolean },
): string {
  const byColor = new Map<string, Rect[]>();
  for (const p of placed) {
    const grid = options.currentColor ? recolor(p.grid, () => 'currentColor') : p.grid;
    for (const hex of gridColors(grid)) {
      const list = byColor.get(hex) ?? [];
      list.push(...rectsForColor(grid, hex, p.x, p.y));
      byColor.set(hex, list);
    }
  }
  const paths = [...byColor.entries()]
    .map(([hex, rects]) => `<path fill="${hex}" d="${pathData(rects)}"/>`)
    .join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(width)} ${String(height)}" ` +
    `shape-rendering="crispEdges" role="img" aria-label="${options.title}">` +
    `<title>${options.title}</title>${paths}</svg>\n`
  );
}

// ---------------------------------------------------------------------------------------------------------
// Raster

export class Raster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
  }

  fill(hex: string, x0 = 0, y0 = 0, w = this.width, h = this.height, alpha = 255): this {
    const [r, g, b] = hexToRgb(hex);
    for (let y = Math.max(0, y0); y < Math.min(this.height, y0 + h); y++) {
      for (let x = Math.max(0, x0); x < Math.min(this.width, x0 + w); x++) {
        this.blend(x, y, r, g, b, alpha);
      }
    }
    return this;
  }

  blend(x: number, y: number, r: number, g: number, b: number, a: number): void {
    const i = (y * this.width + x) * 4;
    const sa = a / 255;
    const da = (this.data[i + 3] ?? 0) / 255;
    const oa = sa + da * (1 - sa);
    if (oa === 0) return;
    const mix = (s: number, d: number) => Math.round((s * sa + d * da * (1 - sa)) / oa);
    this.data[i] = mix(r, this.data[i] ?? 0);
    this.data[i + 1] = mix(g, this.data[i + 1] ?? 0);
    this.data[i + 2] = mix(b, this.data[i + 2] ?? 0);
    this.data[i + 3] = Math.round(oa * 255);
  }

  /** Draws a grid with an integer scale (nearest neighbor: every source cell becomes scale×scale pixels). */
  drawGrid(grid: Grid, x0: number, y0: number, scale = 1): this {
    for (let gy = 0; gy < grid.height; gy++) {
      for (let gx = 0; gx < grid.width; gx++) {
        const hex = grid.cells[gy * grid.width + gx];
        if (hex != null) this.fill(hex, x0 + gx * scale, y0 + gy * scale, scale, scale);
      }
    }
    return this;
  }

  /** Copies another raster (alpha-blended), optionally scaled by an integer factor. */
  drawRaster(src: Raster, x0: number, y0: number, scale = 1): this {
    for (let y = 0; y < src.height * scale; y++) {
      for (let x = 0; x < src.width * scale; x++) {
        const tx = x0 + x;
        const ty = y0 + y;
        if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) continue;
        const i = (Math.floor(y / scale) * src.width + Math.floor(x / scale)) * 4;
        const a = src.data[i + 3] ?? 0;
        if (a > 0)
          this.blend(tx, ty, src.data[i] ?? 0, src.data[i + 1] ?? 0, src.data[i + 2] ?? 0, a);
      }
    }
    return this;
  }

  toPng(): Buffer {
    const png = new PNG({ width: this.width, height: this.height, colorType: 6 });
    png.data = Buffer.from(this.data);
    return PNG.sync.write(png, { colorType: 6, deflateLevel: 9 });
  }

  static fromPng(buf: Buffer): Raster {
    const png = PNG.sync.read(buf);
    const r = new Raster(png.width, png.height);
    r.data.set(png.data);
    return r;
  }
}

export function gridToRaster(grid: Grid, scale = 1): Raster {
  return new Raster(grid.width * scale, grid.height * scale).drawGrid(grid, 0, 0, scale);
}
