// Scene objects: lookup by id and composition of one part/frame to RGBA (base or emissive layer).

import { objectFiles } from './data.ts';
import { createImage, drawRows, freeze, type Rgb } from './image.ts';
import { lightingAt, type LightingState, windowSlots } from './lighting.ts';
import { rgbOf } from './palette.ts';
import type { ObjectDef, ObjectFile, ObjectState, PixelImage } from './types.ts';

const index = new Map<string, { def: ObjectDef; file: ObjectFile; fileId: string }>();
for (const [fileId, file] of Object.entries(objectFiles)) {
  for (const [id, def] of Object.entries(file.objects)) {
    if (index.has(id)) throw new Error(`duplicate object id ${id}`);
    index.set(id, { def, file, fileId });
  }
}

export function objectIds(): string[] {
  return [...index.keys()];
}

export function objectDef(id: string): ObjectDef {
  const hit = index.get(id);
  if (!hit) throw new Error(`unknown object ${id}`);
  return hit.def;
}

export function objectFileOf(id: string): ObjectFile {
  const hit = index.get(id);
  if (!hit) throw new Error(`unknown object ${id}`);
  return hit.file;
}

export interface ObjectOptions {
  readonly face?: string;
  readonly state?: string;
  readonly frame?: number;
  /** Part name (chair: "seat" and "back"); default: the first part. */
  readonly part?: string;
  /** "all" (default), "base" (non-emissive pixels only) or "emissive" (emissive pixels only). */
  readonly layer?: 'all' | 'base' | 'emissive';
  /** Lighting band for the window glass slots (default: night). */
  readonly lighting?: LightingState;
}

export function objectState(
  id: string,
  face?: string,
  state?: string,
): { face: string; state: string; def: ObjectState } {
  const def = objectDef(id);
  const faceId = face ?? Object.keys(def.faces)[0];
  const f = faceId === undefined ? undefined : def.faces[faceId];
  if (!f || faceId === undefined) throw new Error(`object ${id} has no face ${String(face)}`);
  const stateId = state ?? Object.keys(f.states)[0];
  const s = stateId === undefined ? undefined : f.states[stateId];
  if (!s || stateId === undefined)
    throw new Error(`object ${id}/${faceId} has no state ${String(state)}`);
  return { face: faceId, state: stateId, def: s };
}

/** Parts of an object state with their depth bias (the engine creates one sprite per part). */
export function objectParts(
  id: string,
  face?: string,
  state?: string,
): { name: string; depthBias: number; frames: number }[] {
  const { def } = objectState(id, face, state);
  return Object.entries(def.parts).map(([name, p]) => ({
    name,
    depthBias: p.depthBias,
    frames: p.frames.length,
  }));
}

/**
 * RGBA of one frame of one part. The anchor is the object origin: the screen position of the top vertex of the
 * footprint (tile (x, y)) at floor level; the engine places the sprite with anchor = (anchor.x / w, anchor.y / h).
 */
export function composeObject(id: string, opts: ObjectOptions = {}): PixelImage {
  const file = objectFileOf(id);
  const { def } = objectState(id, opts.face, opts.state);
  const partName = opts.part ?? Object.keys(def.parts)[0];
  const part = partName === undefined ? undefined : def.parts[partName];
  if (!part) throw new Error(`object ${id} has no part ${String(opts.part)}`);
  const frames = part.frames;
  const n = frames.length;
  const sprite = frames[(((opts.frame ?? 0) % n) + n) % n];
  if (!sprite) throw new Error(`object ${id} has no frames`);
  const width = Math.max(0, ...sprite.rows.map((r) => r.length));
  const img = createImage(width, sprite.rows.length, -sprite.x, -sprite.y);
  const slots = windowSlots(opts.lighting ?? lightingAt('night'));
  const layer = opts.layer ?? 'all';
  const cache = new Map<string, Rgb>();
  const resolve = (ch: string): Rgb | null => {
    const hit = cache.get(ch);
    if (hit) return hit;
    const ref = file.legend[ch];
    if (ref === undefined) throw new Error(`object legend has no "${ch}"`);
    const rgb = rgbOf(slots[ref] ?? ref);
    cache.set(ch, rgb);
    return rgb;
  };
  const mask =
    layer === 'all'
      ? undefined
      : (ch: string) => (layer === 'emissive') === file.emissive.includes(ch);
  drawRows(img, sprite.rows, 0, 0, resolve, mask);
  return freeze(img);
}
