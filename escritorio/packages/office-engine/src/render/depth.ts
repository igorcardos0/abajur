// Depth sorting (pixel-art.md §1.4), the exact rule of composeScene:
//   key of an object part = depthKey(footprint) + part.depthBias; children (`parent`) right after the parent
//   (parent key + n · 0.001, the child's part bias is NOT added); character = x + y (continuous); ties by insertion
//   order (layout objects before characters).
// The static part (objects) is sorted once; characters are inserted by binary search every frame.

import { depthKey, objectDef, objectParts, type LayoutFile } from '@escritorio/brand-assets/pixel';

export interface ObjectDrawable {
  readonly key: number;
  /** Insertion order (layout order, then part order). */
  readonly seq: number;
  /** Placed id (`layout.objects[].id`). */
  readonly id: string;
  readonly object: string;
  readonly face: string;
  readonly part: string;
}

/** Sorted-layer object parts in draw order (same keys and tie-break as composeScene). */
export function sortedObjectDrawables(
  layout: LayoutFile,
  states: Readonly<Record<string, string>> = {},
): ObjectDrawable[] {
  const out: ObjectDrawable[] = [];
  let seq = 0;
  const keyOf = new Map<string, number>();
  const childCount = new Map<string, number>();
  for (const o of layout.objects) {
    const def = objectDef(o.object);
    if (def.layer !== 'sorted') continue;
    const st = states[o.id] ?? o.state;
    const [fw, fh] = def.footprint;
    let base: number;
    if (o.parent !== undefined) {
      const pk = keyOf.get(o.parent);
      if (pk === undefined) throw new Error(`${o.id}: parent ${o.parent} must come before it`);
      const n = (childCount.get(o.parent) ?? 0) + 1;
      childCount.set(o.parent, n);
      base = pk + n * 1e-3;
    } else {
      base = depthKey(o.x, o.y, fw, fh);
    }
    keyOf.set(o.id, base);
    for (const part of objectParts(o.object, o.face, st)) {
      out.push({
        key: o.parent !== undefined ? base : base + part.depthBias,
        seq: seq++,
        id: o.id,
        object: o.object,
        face: o.face,
        part: part.name,
      });
    }
  }
  out.sort(compareDrawables);
  return out;
}

export function compareDrawables(
  p: { readonly key: number; readonly seq: number },
  q: { readonly key: number; readonly seq: number },
): number {
  return p.key - q.key || p.seq - q.seq;
}

/** Depth key of a character: its continuous position (pixel-art.md §1.4, rule 2). */
export function characterKey(x: number, y: number): number {
  return x + y;
}

/**
 * Number of sorted objects drawn BEFORE a character with this key: objects with key ≤ the character's (ties go to
 * the object, which was inserted first). `keys` is ascending.
 */
export function insertionSlot(keys: ArrayLike<number>, key: number): number {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((keys[mid] ?? 0) <= key) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Sprites per object slot in the sorted container: base, emissive. */
export const SLOT_STRIDE = 4;

/** zIndex of an object slot sprite (layer 0 = base, 1 = emissive). */
export function objectZ(rank: number, layer: 0 | 1): number {
  return rank * SLOT_STRIDE + layer;
}

/**
 * zIndex of a character inserted before object `slot`; `order` breaks ties between characters of the same slot
 * (ascending by key, then by insertion order). Always strictly between the surrounding object sprites.
 */
export function characterZ(slot: number, order: number): number {
  return slot * SLOT_STRIDE - 2 + Math.min(order, 1023) / 1024;
}

export interface CharacterSortInput {
  readonly key: number;
  readonly seq: number;
}

/**
 * zIndex of every character (same order as `input`), given the ascending object keys. Pure: equal inputs give
 * equal outputs, so the caller only touches sprites whose value changed.
 */
export function characterZIndices(
  objectKeys: ArrayLike<number>,
  input: readonly CharacterSortInput[],
): number[] {
  const slots = input.map((c) => insertionSlot(objectKeys, c.key));
  const order = input.map((_, i) => i);
  order.sort((a, b) => {
    const sa = slots[a] ?? 0;
    const sb = slots[b] ?? 0;
    if (sa !== sb) return sa - sb;
    const ca = input[a];
    const cb = input[b];
    return ca && cb ? compareDrawables(ca, cb) : 0;
  });
  const out = new Array<number>(input.length);
  let prevSlot = -1;
  let k = 0;
  for (const i of order) {
    const s = slots[i] ?? 0;
    k = s === prevSlot ? k + 1 : 0;
    prevSlot = s;
    out[i] = characterZ(s, k);
  }
  return out;
}
