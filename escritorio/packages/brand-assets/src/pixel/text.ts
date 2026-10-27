// Escritorio Pixel text: measuring and rendering with the font data (pixel/font/escritorio-pixel.json).
// Untrusted text (file names in balloons) is sanitized: control, bidi, zero-width and line-break characters and
// characters missing from the font become the fallback glyph; they are never drawn as such.

import { fontData } from './data.ts';
import { createImage, freeze, type Rgb, setPixel } from './image.ts';
import { rgbOf } from './palette.ts';
import type { PixelImage } from './types.ts';
import type { FontFile } from './ui-types.ts';

const font: FontFile = fontData;
export const PIXEL_FONT_FAMILY = font.family;
export const PIXEL_FONT_METRICS = font.metrics;
export const FALLBACK = '�';

/** Code points that must never be drawn from untrusted text (they become the fallback glyph). */
export function isUnsafeCodePoint(cp: number): boolean {
  return (
    cp < 0x20 ||
    (cp >= 0x7f && cp <= 0x9f) ||
    cp === 0x061c ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x2028 && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x2069) ||
    cp === 0xfeff ||
    (cp >= 0xfff9 && cp <= 0xfffb) ||
    (cp >= 0x0300 && cp <= 0x036f)
  );
}

const glyphCache = new Map<string, readonly string[]>();

function compose(ch: string): readonly string[] | null {
  const comp = font.composites[ch];
  if (!comp) return font.glyphs[ch]?.rows ?? null;
  const base = font.glyphs[comp.base]?.rows;
  const mark = font.marks.rows[comp.mark];
  if (!base || !mark) return null;
  const bw = base[0]?.length ?? 0;
  const mw = mark[0]?.length ?? 0;
  const w = Math.max(bw, mw);
  const bx = Math.floor((w - bw) / 2);
  const mx = Math.floor((w - mw) / 2);
  const out = base.map((r) =>
    r
      .padStart(bw + bx, '.')
      .padEnd(w, '.')
      .split(''),
  );
  const top = font.marks.rowsAt[comp.position];
  mark.forEach((row, dy) => {
    Array.from(row).forEach((c, dx) => {
      const line = out[top + dy];
      if (c === '#' && line) line[mx + dx] = '#';
    });
  });
  return out.map((r) => r.join(''));
}

/** Glyph rows of a character (composites flattened); null when the font does not have it. */
export function glyphRows(ch: string): readonly string[] | null {
  const hit = glyphCache.get(ch);
  if (hit) return hit;
  const rows = compose(ch);
  if (rows) glyphCache.set(ch, rows);
  return rows;
}

/** Characters the font covers (base glyphs + composites), sorted by code point. */
export function coveredCharacters(): string[] {
  return [...new Set([...Object.keys(font.glyphs), ...Object.keys(font.composites)])].sort(
    (a, b) => (a.codePointAt(0) ?? 0) - (b.codePointAt(0) ?? 0),
  );
}

/** Splits text into the glyphs that will be drawn (NFC first; unsafe or missing characters → FALLBACK). */
export function pixelGlyphs(text: string): string[] {
  const out: string[] = [];
  for (const ch of text.normalize('NFC')) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isUnsafeCodePoint(cp) || glyphRows(ch) === null) out.push(FALLBACK);
    else out.push(ch);
  }
  return out;
}

function rowsOf(g: string): readonly string[] {
  return g === FALLBACK ? font.fallback.rows : (glyphRows(g) ?? font.fallback.rows);
}

export interface TextMetrics {
  readonly width: number;
  readonly height: number;
  readonly glyphs: number;
}

/** Width of a single line in px at 1× (tracking between glyphs, kerning applied), height = line height. */
export function measurePixelText(text: string): TextMetrics {
  const glyphs = pixelGlyphs(text);
  let width = 0;
  glyphs.forEach((g, i) => {
    width += rowsOf(g)[0]?.length ?? 0;
    if (i < glyphs.length - 1)
      width += font.metrics.tracking + (font.kerning[g + (glyphs[i + 1] ?? '')] ?? 0);
  });
  return { width, height: font.metrics.lineHeight, glyphs: glyphs.length };
}

export interface TextOptions {
  /** Scene palette id ("neutral.100") or RGB. */
  readonly color?: string | Rgb;
}

/** Renders one line of text (anchor = top-left of the 11 px line box; baseline at y = 9). */
export function renderPixelText(text: string, opts: TextOptions = {}): PixelImage {
  const glyphs = pixelGlyphs(text);
  const { width, height } = measurePixelText(text);
  const color =
    typeof opts.color === 'string' || opts.color === undefined
      ? rgbOf(opts.color ?? 'neutral.100')
      : opts.color;
  const img = createImage(Math.max(1, width), height, 0, 0);
  let x = 0;
  glyphs.forEach((g, i) => {
    const rows = rowsOf(g);
    rows.forEach((row, y) => {
      for (let dx = 0; dx < row.length; dx++) if (row[dx] === '#') setPixel(img, x + dx, y, color);
    });
    x +=
      (rows[0]?.length ?? 0) +
      font.metrics.tracking +
      (font.kerning[g + (glyphs[i + 1] ?? '')] ?? 0);
  });
  return freeze(img);
}
