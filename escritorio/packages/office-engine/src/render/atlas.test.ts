import {
  composeCharacterFrame,
  DIRS,
  layoutData,
  usedPoses,
  type PixelImage,
} from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import { ATLAS_BORDER, AtlasPacker, characterKey, objectKey, trimBounds } from './atlas.ts';
import {
  characterFrameRef,
  characterImages,
  composeOverflowPlate,
  composeRing,
  objectImages,
  objectSpriteSpecs,
  usesWindowSlots,
} from './compose.ts';

const img = (w: number, h: number, fill = 255): PixelImage => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 10;
    data[i + 1] = 20;
    data[i + 2] = 30;
    data[i + 3] = fill;
  }
  return { width: w, height: h, data, anchor: { x: 0, y: 0 } };
};

describe('atlas (pixel-art.md §11)', () => {
  it('composes 72 unique frames per agent, with unique keys', () => {
    expect(usedPoses()).toHaveLength(72);
    const frames = characterImages('frontend-ui');
    expect(frames).toHaveLength(72);
    expect(new Set(frames.map((f) => f.key)).size).toBe(72);
    expect(frames.every((f) => f.key.startsWith('char|frontend-ui|'))).toBe(true);
  });

  it('SW/NW reuse the SE/NE texture, flipped (no new texture)', () => {
    const keys = new Set(characterImages('lead-qa').map((f) => f.key));
    for (const dir of DIRS) {
      for (const anim of ['idle', 'walk', 'type', 'carry', 'think'] as const) {
        for (let f = 0; f < 8; f++) {
          const ref = characterFrameRef('lead-qa', anim, dir, f, 'seated', false);
          expect(keys.has(ref.key)).toBe(true);
          expect(ref.mirrored).toBe(dir === 'SW' || dir === 'NW');
        }
      }
    }
    const se = characterFrameRef('lead-qa', 'walk', 'SE', 3, 'standing', false);
    const sw = characterFrameRef('lead-qa', 'walk', 'SW', 3, 'standing', false);
    expect(sw.key).toBe(se.key);
  });

  it('the atlas frame of an actor is the frame composeCharacterFrame would draw', () => {
    const frames = new Map(characterImages('techlead').map((f) => [f.key, f.image]));
    const ref = characterFrameRef('techlead', 'type', 'SE', 5, 'seated', false);
    const atlas = frames.get(ref.key);
    const kit = composeCharacterFrame('techlead', 'type', 'SE', 5);
    expect(atlas?.data).toEqual(kit.data);
  });

  it('object sprites: one key per object, face, state, part, frame and layer', () => {
    const specs = objectSpriteSpecs(layoutData);
    const all = specs.flatMap((s) => objectImages(s));
    expect(new Set(all.map((a) => a.key)).size).toBe(all.length);
    const nonEmpty = all.filter((a) => a.image.data.some((v, i) => i % 4 === 3 && v > 0));
    // pixel-art.md §11 counts 166 sprites for the whole catalog; the layout uses a subset of it.
    expect(nonEmpty.length).toBeGreaterThan(50);
    expect(nonEmpty.length).toBeLessThanOrEqual(166);
    expect(all.some((a) => a.key === objectKey('crt', 'SW', 'code', 'main', 3, 'emissive'))).toBe(
      true,
    );
  });

  it('only the window glass depends on the band', () => {
    expect(usesWindowSlots('wall-right-window')).toBe(true);
    expect(usesWindowSlots('wall-right')).toBe(false);
    expect(usesWindowSlots('crt')).toBe(false);
  });

  it('packs entries without overlap and with a 1 px border', () => {
    const p = new AtlasPacker(64);
    const rects = [
      p.reserve(20, 10),
      p.reserve(20, 12),
      p.reserve(30, 5),
      p.reserve(60, 30),
      p.reserve(10, 10),
    ];
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(ATLAS_BORDER);
      expect(r.y).toBeGreaterThanOrEqual(ATLAS_BORDER);
      expect(r.x + r.width + ATLAS_BORDER).toBeLessThanOrEqual(64);
    }
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        if (!a || !b) continue;
        if (a.page !== b.page) continue;
        const sep =
          a.x + a.width + 2 * ATLAS_BORDER <= b.x ||
          b.x + b.width + 2 * ATLAS_BORDER <= a.x ||
          a.y + a.height + 2 * ATLAS_BORDER <= b.y ||
          b.y + b.height + 2 * ATLAS_BORDER <= a.y;
        expect(sep).toBe(true);
      }
    expect(p.pages.length).toBeGreaterThan(1);
    expect(() => p.reserve(80, 10)).toThrow();
  });

  it('writes premultiplied pixels, forces opacity for lit sprites, tracks dirty rows', () => {
    const p = new AtlasPacker(32);
    const r = p.reserve(2, 2);
    p.write(r, img(2, 2, 128));
    const page = p.pages[0];
    if (!page) throw new Error('page');
    const i = (r.y * 32 + r.x) * 4;
    expect([page.data[i], page.data[i + 1], page.data[i + 2], page.data[i + 3]]).toEqual([
      5, 10, 15, 128,
    ]);
    expect(page.dirty).toEqual({ start: r.y, end: r.y + 2 });
    const r2 = p.reserve(2, 2);
    p.write(r2, img(2, 2, 128), 0, 0, true);
    const j = (r2.y * 32 + r2.x) * 4;
    expect([page.data[j], page.data[j + 3]]).toEqual([10, 255]);
  });

  it('trims to the opaque bounds', () => {
    const a = img(5, 4, 0);
    a.data[(2 * 5 + 3) * 4 + 3] = 255;
    a.data[(1 * 5 + 1) * 4 + 3] = 255;
    expect(trimBounds(a)).toEqual({ x: 1, y: 1, w: 3, h: 2 });
    expect(trimBounds(img(3, 3, 0))).toBeNull();
    expect(characterKey('a', 'SE', 'stand', undefined)).toBe('char|a|SE|stand|');
  });

  it('scene UI images: rings recolored with floor-ring.* tokens, "+N" plate', () => {
    const sel = composeRing('selected');
    const hov = composeRing('hover');
    const halo = composeRing('halo');
    expect(sel.width).toBe(29);
    const colors = (p: PixelImage) => {
      const s = new Set<string>();
      for (let i = 0; i < p.data.length; i += 4)
        if ((p.data[i + 3] ?? 0) > 0)
          s.add(`${String(p.data[i])},${String(p.data[i + 1])},${String(p.data[i + 2])}`);
      return s;
    };
    expect(colors(sel).has('227,146,0')).toBe(true); // #e39200
    expect(colors(hov).has('248,179,95')).toBe(true); // #f8b35f
    expect(colors(halo).has('255,156,197')).toBe(true); // #ff9cc5
    const plate = composeOverflowPlate(3);
    expect(plate.height).toBe(13);
    expect(plate.anchor.y).toBe(12);
  });
});
