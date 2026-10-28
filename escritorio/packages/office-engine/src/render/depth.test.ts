import { layoutData, objectDef } from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import {
  characterKey,
  characterZIndices,
  compareDrawables,
  insertionSlot,
  objectZ,
  sortedObjectDrawables,
  type ObjectDrawable,
} from './depth.ts';

const drawables = sortedObjectDrawables(layoutData);
const keys = Float64Array.from(drawables.map((d) => d.key));
const rank = (id: string, part = 'main') =>
  drawables.findIndex((d) => d.id === id && d.part === part);
const find = (id: string, part = 'main'): ObjectDrawable => {
  const d = drawables.find((x) => x.id === id && x.part === part);
  if (!d) throw new Error(`no drawable ${id}/${part}`);
  return d;
};

/** zIndex of a character at (x, y) among the objects (seq after every object, like composeScene). */
const charZ = (x: number, y: number) =>
  characterZIndices(keys, [{ key: characterKey(x, y), seq: 1e9 }])[0] ?? Number.NaN;

describe('depth sort (pixel-art.md §1.4)', () => {
  it('is sorted by key then insertion order', () => {
    for (let i = 1; i < drawables.length; i++) {
      const a = drawables[i - 1];
      const b = drawables[i];
      if (a && b) expect(compareDrawables(a, b)).toBeLessThan(0);
    }
  });

  it('a seat SW: seat and back (−0.3 / −0.4) are drawn before the sitter, desk after', () => {
    const seat = layoutData.seats['lead-frontend'];
    if (!seat) throw new Error('seat');
    expect(seat.dir).toBe('SW');
    const z = charZ(seat.x + 0.5, seat.y + 0.5);
    expect(objectZ(rank(seat.chair, 'seat'), 0)).toBeLessThan(z);
    expect(objectZ(rank(seat.chair, 'back'), 0)).toBeLessThan(z);
    // Sitting behind the desk (back row): the desk covers the lower body.
    expect(objectZ(rank(seat.desk), 0)).toBeGreaterThan(z);
  });

  it('a seat NE: desk before the sitter, chair back (+0.4) after it', () => {
    const seat = layoutData.seats['frontend-performance-seo'];
    if (!seat) throw new Error('seat');
    expect(seat.dir).toBe('NE');
    const z = charZ(seat.x + 0.5, seat.y + 0.5);
    expect(objectZ(rank(seat.desk), 0)).toBeLessThan(z);
    expect(objectZ(rank(seat.chair, 'seat'), 0)).toBeLessThan(z);
    expect(objectZ(rank(seat.chair, 'back'), 0)).toBeGreaterThan(z);
  });

  it('children come right after the parent (parent key + n · 0.001, no part bias)', () => {
    const desk = find('desk-techlead');
    const children = layoutData.objects.filter((o) => o.parent === 'desk-techlead');
    expect(children.length).toBeGreaterThan(0);
    children.forEach((o, i) => {
      const d = find(o.id);
      expect(d.key).toBeCloseTo(desk.key + (i + 1) * 1e-3, 12);
    });
    // Whatever is on the desk is drawn after it (a seated or standing character never has a key in between).
    const crt = find('crt-techlead');
    expect(rank('crt-techlead')).toBeGreaterThan(rank('desk-techlead'));
    expect(crt.key - desk.key).toBeLessThan(0.01);
  });

  it('a character exactly on an object key is drawn after it (objects inserted first)', () => {
    const d = find('desk-techlead');
    const slot = insertionSlot(keys, d.key);
    expect(slot).toBeGreaterThan(rank('desk-techlead'));
  });

  it('a character walking from behind to in front of a desk crosses it', () => {
    const desk = layoutData.objects.find((o) => o.id === 'desk-backend-a');
    if (!desk) throw new Error('desk');
    const [w, h] = objectDef(desk.object).footprint;
    const behind = charZ(desk.x + w / 2 - 1, desk.y);
    const front = charZ(desk.x + w / 2 + 1, desk.y + h + 1);
    const z = objectZ(rank('desk-backend-a'), 0);
    expect(behind).toBeLessThan(z);
    expect(front).toBeGreaterThan(z);
  });

  it('characters of the same slot keep key order, then insertion order', () => {
    const zs = characterZIndices(keys, [
      { key: 10.2, seq: 2 },
      { key: 10.1, seq: 1 },
      { key: 10.1, seq: 0 },
    ]);
    const [a, b, c] = zs;
    if (a === undefined || b === undefined || c === undefined) throw new Error('zs');
    expect(c).toBeLessThan(b);
    expect(b).toBeLessThan(a);
  });

  it('equal input → equal output (zIndex only changes when the slot changes)', () => {
    const input = [
      { key: 12.34, seq: 0 },
      { key: 30.5, seq: 1 },
    ];
    expect(characterZIndices(keys, input)).toEqual(characterZIndices(keys, input));
    const a = characterZIndices(keys, [{ key: 12.34, seq: 0 }]);
    const b = characterZIndices(keys, [{ key: 12.3400001, seq: 0 }]);
    expect(a).toEqual(b);
  });
});
