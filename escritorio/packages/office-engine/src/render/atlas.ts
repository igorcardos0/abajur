// Atlas packing (pure). Shelf packer over fixed-size RGBA pages with a 1 px transparent border around every entry
// (pixel-art.md §11). Entries are never removed from a page (characters and objects live for the whole session);
// short-lived images (balloon texts) use the LRU cache of textures.ts instead.

import type { PixelImage } from '@escritorio/brand-assets/pixel';

export const ATLAS_PAGE_SIZE = 2048;
export const ATLAS_BORDER = 1;

export interface AtlasRect {
  readonly page: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AtlasPage {
  readonly size: number;
  /** RGBA, premultiplied (every lit sprite is fully opaque or empty, so this is the plain color). */
  readonly data: Uint8Array;
  shelfY: number;
  shelfH: number;
  cursorX: number;
  /** Rows changed since the last upload ([start, end) in rows), or null. */
  dirty: { start: number; end: number } | null;
}

export class AtlasPacker {
  readonly pages: AtlasPage[] = [];
  private readonly size: number;

  constructor(size = ATLAS_PAGE_SIZE) {
    this.size = size;
  }

  private newPage(): number {
    this.pages.push({
      size: this.size,
      data: new Uint8Array(this.size * this.size * 4),
      shelfY: 0,
      shelfH: 0,
      cursorX: 0,
      dirty: null,
    });
    return this.pages.length - 1;
  }

  /** Reserves a w × h rect (plus border) on the last page, opening a new page or shelf when needed. */
  reserve(width: number, height: number): AtlasRect {
    const bw = width + 2 * ATLAS_BORDER;
    const bh = height + 2 * ATLAS_BORDER;
    if (bw > this.size || bh > this.size)
      throw new Error(`atlas entry ${String(width)}×${String(height)} larger than a page`);
    let index = this.pages.length - 1;
    if (index < 0) index = this.newPage();
    let page = this.pages[index];
    if (!page) throw new Error('atlas page missing');
    if (page.cursorX + bw > this.size) {
      page.shelfY += page.shelfH;
      page.shelfH = 0;
      page.cursorX = 0;
    }
    if (page.shelfY + bh > this.size) {
      index = this.newPage();
      page = this.pages[index];
      if (!page) throw new Error('atlas page missing');
    }
    const rect = {
      page: index,
      x: page.cursorX + ATLAS_BORDER,
      y: page.shelfY + ATLAS_BORDER,
      width,
      height,
    };
    page.cursorX += bw;
    page.shelfH = Math.max(page.shelfH, bh);
    return rect;
  }

  /** Copies an image (or a sub-rect of it) into a reserved rect, premultiplying, and marks the rows dirty. */
  write(rect: AtlasRect, img: PixelImage, sx = 0, sy = 0, opaque = false): void {
    const page = this.pages[rect.page];
    if (!page) throw new Error('atlas page missing');
    for (let y = 0; y < rect.height; y++) {
      for (let x = 0; x < rect.width; x++) {
        const s = ((sy + y) * img.width + (sx + x)) * 4;
        const d = ((rect.y + y) * page.size + (rect.x + x)) * 4;
        let a = img.data[s + 3] ?? 0;
        if (opaque && a > 0) a = 255;
        const k = a / 255;
        page.data[d] = Math.round((img.data[s] ?? 0) * k);
        page.data[d + 1] = Math.round((img.data[s + 1] ?? 0) * k);
        page.data[d + 2] = Math.round((img.data[s + 2] ?? 0) * k);
        page.data[d + 3] = a;
      }
    }
    const start = rect.y;
    const end = rect.y + rect.height;
    page.dirty = page.dirty
      ? { start: Math.min(page.dirty.start, start), end: Math.max(page.dirty.end, end) }
      : { start, end };
  }

  /** Used share of the pages' area (diagnostics). */
  usage(): number {
    if (this.pages.length === 0) return 0;
    const last = this.pages[this.pages.length - 1];
    const used =
      (this.pages.length - 1) * this.size * this.size + (last ? last.shelfY * this.size : 0);
    return used / (this.pages.length * this.size * this.size);
  }
}

/** Bounding box of the non-transparent pixels (null when empty). */
export function trimBounds(img: PixelImage): { x: number; y: number; w: number; h: number } | null {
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

// ----------------------------------------------------------------------------------------------- keys

/** Atlas key of a character pose (one per agent, drawn direction, pose and held item). */
export function characterKey(
  agent: string,
  drawn: string,
  pose: string,
  item: string | undefined,
): string {
  return `char|${agent}|${drawn}|${pose}|${item ?? ''}`;
}

/** Atlas key of an object sprite (one per object, face, state, part, frame and layer). `band` only for windows. */
export function objectKey(
  object: string,
  face: string,
  state: string,
  part: string,
  frame: number,
  layer: 'base' | 'emissive',
  band?: string,
): string {
  return `obj|${object}|${face}|${state}|${part}|${String(frame)}|${layer}${band ? `|${band}` : ''}`;
}
