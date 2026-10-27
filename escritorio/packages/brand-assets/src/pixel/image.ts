// Minimal RGBA raster helpers of the compositor (pure, no DOM, no Node APIs).

import type { PixelImage, SpriteData } from './types.ts';

export type Rgb = readonly [number, number, number];

export interface MutableImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  anchor: { x: number; y: number };
}

export function createImage(width: number, height: number, anchorX = 0, anchorY = 0): MutableImage {
  return {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
    anchor: { x: anchorX, y: anchorY },
  };
}

export function freeze(img: MutableImage): PixelImage {
  return { width: img.width, height: img.height, data: img.data, anchor: { ...img.anchor } };
}

const HEX_RE = /^#[0-9a-f]{6}$/;

export function parseHex(hex: string): Rgb {
  if (!HEX_RE.test(hex)) throw new Error(`invalid hex color: ${hex}`);
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

export function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

export function setPixel(img: MutableImage, x: number, y: number, rgb: Rgb, alpha = 255): void {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const i = (y * img.width + x) * 4;
  if (alpha >= 255) {
    img.data[i] = rgb[0];
    img.data[i + 1] = rgb[1];
    img.data[i + 2] = rgb[2];
    img.data[i + 3] = 255;
    return;
  }
  // Source-over blend (only used by previews and translucent UI; sprites are always opaque or empty).
  const sa = alpha / 255;
  const da = (img.data[i + 3] ?? 0) / 255;
  const oa = sa + da * (1 - sa);
  if (oa <= 0) return;
  for (let c = 0; c < 3; c++) {
    const d = img.data[i + c] ?? 0;
    img.data[i + c] = Math.round(((rgb[c] ?? 0) * sa + d * da * (1 - sa)) / oa);
  }
  img.data[i + 3] = Math.round(oa * 255);
}

export function getPixel(
  img: PixelImage | MutableImage,
  x: number,
  y: number,
): readonly [number, number, number, number] {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return [0, 0, 0, 0];
  const i = (y * img.width + x) * 4;
  return [img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0, img.data[i + 3] ?? 0];
}

export function fillRect(
  img: MutableImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: Rgb,
  alpha = 255,
): void {
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++) setPixel(img, x, y, rgb, alpha);
}

/**
 * Draws a grid sprite. `resolve` maps a legend character to a color (or null = skip). The sprite's own x/y is
 * added to (ox, oy). `mask` restricts drawing to the characters it accepts.
 */
export function drawRows(
  img: MutableImage,
  rows: readonly string[],
  ox: number,
  oy: number,
  resolve: (ch: string) => Rgb | null,
  mask?: (ch: string) => boolean,
): void {
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y] ?? '';
    for (let x = 0; x < row.length; x++) {
      const ch = row[x] ?? '.';
      if (ch === '.') continue;
      if (mask && !mask(ch)) continue;
      const rgb = resolve(ch);
      if (rgb) setPixel(img, ox + x, oy + y, rgb);
    }
  }
}

export function drawSprite(
  img: MutableImage,
  sprite: SpriteData,
  ox: number,
  oy: number,
  resolve: (ch: string) => Rgb | null,
  mask?: (ch: string) => boolean,
): void {
  drawRows(img, sprite.rows, ox + sprite.x, oy + sprite.y, resolve, mask);
}

/** Copies src onto dst at (x, y) with source-over alpha (integer scale, nearest neighbor). */
export function blit(
  dst: MutableImage,
  src: PixelImage | MutableImage,
  x0: number,
  y0: number,
  scale = 1,
): void {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const i = (y * src.width + x) * 4;
      const a = src.data[i + 3] ?? 0;
      if (a === 0) continue;
      const rgb: Rgb = [src.data[i] ?? 0, src.data[i + 1] ?? 0, src.data[i + 2] ?? 0];
      if (scale === 1) setPixel(dst, x0 + x, y0 + y, rgb, a);
      else fillRect(dst, x0 + x * scale, y0 + y * scale, scale, scale, rgb, a);
    }
  }
}

/** Horizontal mirror around the anchor: the engine does the same with scale.x = -1 and anchor.x / width. */
export function mirror(img: PixelImage): PixelImage {
  const out = createImage(img.width, img.height, img.width - img.anchor.x, img.anchor.y);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const s = (y * img.width + x) * 4;
      const d = (y * img.width + (img.width - 1 - x)) * 4;
      for (let c = 0; c < 4; c++) out.data[d + c] = img.data[s + c] ?? 0;
    }
  }
  return freeze(out);
}

export function crop(img: PixelImage, x0: number, y0: number, w: number, h: number): PixelImage {
  const out = createImage(w, h, img.anchor.x - x0, img.anchor.y - y0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = getPixel(img, x0 + x, y0 + y);
      const d = (y * w + x) * 4;
      out.data[d] = p[0];
      out.data[d + 1] = p[1];
      out.data[d + 2] = p[2];
      out.data[d + 3] = p[3];
    }
  }
  return freeze(out);
}

/** Bounding box of the opaque pixels, or null when the image is empty. */
export function opaqueBounds(
  img: PixelImage,
): { x: number; y: number; w: number; h: number } | null {
  let minX = img.width;
  let minY = img.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if ((img.data[(y * img.width + x) * 4 + 3] ?? 0) > 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** FNV-1a 32-bit hash of the raw bytes (used to pin composed frames in the determinism tests). */
export function hashImage(img: PixelImage): string {
  let h = 0x811c9dc5;
  const feed = (b: number) => {
    h ^= b & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  feed(img.width);
  feed(img.width >> 8);
  feed(img.height);
  feed(img.height >> 8);
  for (const b of img.data) feed(b);
  return h.toString(16).padStart(8, '0');
}
