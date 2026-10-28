// GPU side of the texture cache. Atlas pages are BufferImageSources over the packer's RGBA buffers: entries are
// written on the CPU and only the changed rows are uploaded (one texSubImage2D span per page per frame). Short-lived
// images (balloon texts, board lines) are standalone textures in an LRU cache with a hard limit. The CPU copies stay
// alive, so a lost WebGL context is restored by PixiJS re-uploading them.

import type { PixelImage } from '@escritorio/brand-assets/pixel';
import type * as PIXI from 'pixi.js';

import { AtlasPacker, trimBounds } from './atlas.ts';

export type Pixi = typeof PIXI;

export interface AtlasEntry {
  readonly texture: PIXI.Texture;
  /** Full (untrimmed) image size and anchor, in image px. */
  readonly width: number;
  readonly height: number;
  readonly anchorX: number;
  readonly anchorY: number;
  /** Trimmed rect (opaque bounds) inside the full image. */
  readonly trimX: number;
  readonly trimY: number;
  readonly trimW: number;
  readonly trimH: number;
}

interface DynamicEntry {
  readonly entry: AtlasEntry | null;
  lastUsed: number;
}

/** Default LRU limit of the dynamic (text) textures. */
export const DYNAMIC_TEXTURE_LIMIT = 192;

/** Premultiplied RGBA of a sub-rect; `opaque` turns every drawn pixel fully opaque (lit sprites). */
function pack(
  img: PixelImage,
  trim: { x: number; y: number; w: number; h: number },
  opaque: boolean,
): Uint8Array {
  const out = new Uint8Array(trim.w * trim.h * 4);
  for (let y = 0; y < trim.h; y++) {
    for (let x = 0; x < trim.w; x++) {
      const s = ((trim.y + y) * img.width + (trim.x + x)) * 4;
      const d = (y * trim.w + x) * 4;
      let a = img.data[s + 3] ?? 0;
      if (opaque && a > 0) a = 255;
      const k = a / 255;
      out[d] = Math.round((img.data[s] ?? 0) * k);
      out[d + 1] = Math.round((img.data[s + 1] ?? 0) * k);
      out[d + 2] = Math.round((img.data[s + 2] ?? 0) * k);
      out[d + 3] = a;
    }
  }
  return out;
}

export class TextureStore {
  private readonly pixi: Pixi;
  private readonly packer = new AtlasPacker();
  private readonly sources: PIXI.BufferImageSource[] = [];
  private readonly entries = new Map<string, AtlasEntry | null>();
  private readonly dynamic = new Map<string, DynamicEntry>();
  private readonly singles = new Set<PIXI.Texture>();
  private readonly dynamicLimit: number;
  private frame = 0;
  /** Compositions made (atlas + dynamic + singles), for the "nothing composed per frame" check. */
  composed = 0;

  constructor(pixi: Pixi, dynamicLimit = DYNAMIC_TEXTURE_LIMIT) {
    this.pixi = pixi;
    this.dynamicLimit = dynamicLimit;
  }

  private sourceFor(page: number): PIXI.BufferImageSource {
    let src = this.sources[page];
    if (!src) {
      const p = this.packer.pages[page];
      if (!p) throw new Error('atlas page missing');
      src = new this.pixi.BufferImageSource({
        resource: p.data,
        width: p.size,
        height: p.size,
        format: 'rgba8unorm',
        alphaMode: 'premultiplied-alpha',
        scaleMode: 'nearest',
        autoGenerateMipmaps: false,
      });
      this.sources[page] = src;
      p.dirty = null; // the first upload sends the whole page
    }
    return src;
  }

  private makeEntry(
    texture: PIXI.Texture,
    img: PixelImage,
    trim: { x: number; y: number; w: number; h: number },
  ): AtlasEntry {
    return {
      texture,
      width: img.width,
      height: img.height,
      anchorX: img.anchor.x,
      anchorY: img.anchor.y,
      trimX: trim.x,
      trimY: trim.y,
      trimW: trim.w,
      trimH: trim.h,
    };
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  /**
   * Adds an image to the atlas (trimmed to its opaque bounds). `opaque` forces alpha to 255 on every drawn pixel,
   * as composeScene does for lit sprites. Returns null for an empty image. Idempotent per key.
   */
  add(key: string, img: PixelImage, opaque = false): AtlasEntry | null {
    const hit = this.entries.get(key);
    if (hit !== undefined) return hit;
    this.composed++;
    const trim = trimBounds(img);
    if (!trim) {
      this.entries.set(key, null);
      return null;
    }
    const rect = this.packer.reserve(trim.w, trim.h);
    this.packer.write(rect, img, trim.x, trim.y, opaque);
    const source = this.sourceFor(rect.page);
    const texture = new this.pixi.Texture({
      source,
      frame: new this.pixi.Rectangle(rect.x, rect.y, rect.width, rect.height),
    });
    const entry = this.makeEntry(texture, img, trim);
    this.entries.set(key, entry);
    return entry;
  }

  get(key: string): AtlasEntry | null | undefined {
    return this.entries.get(key);
  }

  /** Uploads the rows written since the last flush (call once per frame, before rendering). */
  flush(): void {
    this.frame++;
    this.packer.pages.forEach((p, i) => {
      if (!p.dirty) return;
      const src = this.sources[i];
      if (src) src.update(p.dirty.start * p.size, p.dirty.end * p.size);
      p.dirty = null;
    });
  }

  /** Standalone texture (floor, baked lights); the caller owns it and frees it with `free`. */
  single(img: PixelImage, opaque = false): AtlasEntry | null {
    this.composed++;
    const trim = trimBounds(img);
    if (!trim) return null;
    const data = pack(img, trim, opaque);
    const source = new this.pixi.BufferImageSource({
      resource: data,
      width: trim.w,
      height: trim.h,
      format: 'rgba8unorm',
      alphaMode: 'premultiplied-alpha',
      scaleMode: 'nearest',
      autoGenerateMipmaps: false,
    });
    const texture = new this.pixi.Texture({ source });
    this.singles.add(texture);
    return this.makeEntry(texture, img, trim);
  }

  free(entry: AtlasEntry | null | undefined): void {
    if (!entry) return;
    if (this.singles.delete(entry.texture)) entry.texture.destroy(true);
  }

  /** Cached short-lived image (balloon, board line): composed on the first request, evicted LRU. */
  text(key: string, make: () => PixelImage): AtlasEntry | null {
    const hit = this.dynamic.get(key);
    if (hit) {
      hit.lastUsed = this.frame;
      this.dynamic.delete(key);
      this.dynamic.set(key, hit);
      return hit.entry;
    }
    const entry = this.single(make());
    if (entry) this.singles.delete(entry.texture);
    this.dynamic.set(key, { entry, lastUsed: this.frame });
    this.evict();
    return entry;
  }

  private evict(): void {
    if (this.dynamic.size <= this.dynamicLimit) return;
    for (const [key, d] of this.dynamic) {
      if (this.dynamic.size <= this.dynamicLimit) break;
      if (d.lastUsed >= this.frame - 1) continue; // in use by this or the previous frame
      d.entry?.texture.destroy(true);
      this.dynamic.delete(key);
    }
  }

  /** GPU textures alive: atlas pages + standalone + dynamic. */
  count(): number {
    let dyn = 0;
    for (const d of this.dynamic.values()) if (d.entry) dyn++;
    return this.sources.length + this.singles.size + dyn;
  }

  atlasPages(): number {
    return this.packer.pages.length;
  }

  atlasUsage(): number {
    return this.packer.usage();
  }

  destroy(): void {
    for (const d of this.dynamic.values()) d.entry?.texture.destroy(true);
    this.dynamic.clear();
    for (const t of this.singles) t.destroy(true);
    this.singles.clear();
    for (const e of this.entries.values()) e?.texture.destroy(false);
    this.entries.clear();
    for (const s of this.sources) s.destroy();
    this.sources.length = 0;
  }
}
