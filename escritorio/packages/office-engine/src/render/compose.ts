// What goes into the atlas, composed with the kit only (PixelImage RGBA, never PNG). Pure: no PixiJS.
//   characters: the 72 unique (drawn direction, pose, item) frames of an agent, composed once on its first
//               appearance; SW/NW are the same textures flipped (scale.x = −1)
//   objects:    one image per (object, face, state, part, frame, base/emissive) of the layout; the window glass
//               depends on the band and is composed per band (only on a band change)
//   scene UI:   rings (selection, hover, needs-you halo), "Zzz", badges; balloons and texts are cached by text

import {
  animationData,
  composeObject,
  composePose,
  composeSelectionRing,
  frameInfo,
  objectDef,
  objectFiles,
  recipeFor,
  renderPixelText,
  rgbOf,
  usedPoses,
  type AnimId,
  type Dir,
  type LayoutFile,
  type LightingState,
  type PixelImage,
  type Posture,
} from '@escritorio/brand-assets/pixel';
import { color as tokenColor } from '@escritorio/design-tokens';

import { characterKey, objectKey } from './atlas.ts';
import { wallSegments } from './lights.ts';

export interface AtlasImage {
  readonly key: string;
  readonly image: PixelImage;
}

// ----------------------------------------------------------------------------------------------- characters

/** The unique frames of an agent (usedPoses order, same set as composeAllFrames). */
export function characterImages(agent: string): AtlasImage[] {
  const recipe = recipeFor(agent);
  return usedPoses().map(({ drawn, pose, item }) => ({
    key: characterKey(agent, drawn, pose, item),
    image: composePose(recipe, drawn, pose, item),
  }));
}

export interface CharacterFrameRef {
  readonly key: string;
  readonly mirrored: boolean;
}

/** Which atlas frame an actor shows (frameInfo resolves posture, reduced motion and mirroring). */
export function characterFrameRef(
  agent: string,
  anim: AnimId,
  dir: Dir,
  frame: number,
  posture: Posture,
  reducedMotion: boolean,
): CharacterFrameRef {
  const info = frameInfo(anim, dir, frame, { posture, reducedMotion });
  const item = animationData.anims[anim].item;
  return { key: characterKey(agent, info.drawnDir, info.pose, item), mirrored: info.mirrored };
}

// ----------------------------------------------------------------------------------------------- objects

const windowObjects = new Map<string, boolean>();

/** Does an object's art use the window slots (@sky.top, @star…) that depend on the band? */
export function usesWindowSlots(object: string): boolean {
  const hit = windowObjects.get(object);
  if (hit !== undefined) return hit;
  let uses = false;
  for (const file of Object.values(objectFiles)) {
    const def = file.objects[object];
    if (!def) continue;
    const slotChars = new Set(
      Object.entries(file.legend)
        .filter(([, ref]) => ref.startsWith('@'))
        .map(([ch]) => ch),
    );
    for (const face of Object.values(def.faces))
      for (const state of Object.values(face.states))
        for (const part of Object.values(state.parts))
          for (const fr of part.frames)
            for (const row of fr.rows) for (const ch of row) if (slotChars.has(ch)) uses = true;
  }
  windowObjects.set(object, uses);
  return uses;
}

export interface ObjectSpriteSpec {
  readonly object: string;
  readonly face: string;
}

/** Distinct (object, face) pairs drawn as sprites: sorted objects and wall segments (floor is pre-rendered). */
export function objectSpriteSpecs(layout: LayoutFile): ObjectSpriteSpec[] {
  const seen = new Set<string>();
  const out: ObjectSpriteSpec[] = [];
  const add = (object: string, face: string) => {
    const k = `${object}|${face}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ object, face });
  };
  for (const o of layout.objects) if (objectDef(o.object).layer === 'sorted') add(o.object, o.face);
  for (const w of wallSegments(layout)) add(w.object, 'default');
  return out;
}

/** Every state/part/frame/layer image of an (object, face). `band` = window glass colors (window objects). */
export function objectImages(spec: ObjectSpriteSpec, band?: LightingState): AtlasImage[] {
  const def = objectDef(spec.object);
  const face = def.faces[spec.face];
  if (!face) throw new Error(`object ${spec.object} has no face ${spec.face}`);
  const banded = usesWindowSlots(spec.object);
  const out: AtlasImage[] = [];
  for (const [state, st] of Object.entries(face.states)) {
    for (const [part, p] of Object.entries(st.parts)) {
      for (let frame = 0; frame < p.frames.length; frame++) {
        for (const layer of ['base', 'emissive'] as const) {
          const image = composeObject(spec.object, {
            face: spec.face,
            state,
            part,
            frame,
            layer,
            ...(banded && band ? { lighting: band } : {}),
          });
          out.push({
            key: objectKey(
              spec.object,
              spec.face,
              state,
              part,
              frame,
              layer,
              banded ? band?.id : undefined,
            ),
            image,
          });
        }
      }
    }
  }
  return out;
}

/** Number of frames of a part in a state (CRT "code" = 4). */
export function partFrames(object: string, face: string, state: string, part: string): number {
  return objectDef(object).faces[face]?.states[state]?.parts[part]?.frames.length ?? 0;
}

// ----------------------------------------------------------------------------------------------- scene UI

export type RingKind = 'selected' | 'hover' | 'halo';

const hexRgb = (hex: string): readonly [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

/**
 * Floor ring of the kit (composeSelectionRing, anchor = center) recolored with the floor-ring.* tokens:
 * selected = floor-ring.ring, hover = floor-ring.hover (= the kit's primary.300), halo = floor-ring.needs-you-halo.
 */
export function composeRing(kind: RingKind): PixelImage {
  const base = composeSelectionRing();
  const from = rgbOf('primary.300');
  const token =
    kind === 'selected'
      ? tokenColor['floor-ring.ring'].hex
      : kind === 'hover'
        ? tokenColor['floor-ring.hover'].hex
        : tokenColor['floor-ring.needs-you-halo'].hex;
  const to = hexRgb(token);
  const data = new Uint8ClampedArray(base.data);
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) === 0) continue;
    if (data[i] === from[0] && data[i + 1] === from[1] && data[i + 2] === from[2]) {
      data[i] = to[0];
      data[i + 1] = to[1];
      data[i + 2] = to[2];
    }
  }
  return { width: base.width, height: base.height, data, anchor: base.anchor };
}

/**
 * "+N" plate of the visitors' overflow (escritorio.visitors.more): balloon colors (plate neutral.950, border
 * neutral.600, text neutral.100), 1 px border, anchor = bottom center.
 */
export function composeOverflowPlate(n: number): PixelImage {
  const text = renderPixelText(`+${String(Math.max(0, Math.floor(n)))}`, { color: 'neutral.100' });
  const w = text.width + 6;
  const h = text.height + 2;
  const data = new Uint8ClampedArray(w * h * 4);
  const plate = rgbOf('neutral.950');
  const border = rgbOf('neutral.600');
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      const corner = (x === 0 || x === w - 1) && (y === 0 || y === h - 1);
      if (corner) continue;
      const c = edge ? border : plate;
      const i = (y * w + x) * 4;
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = 255;
    }
  }
  for (let y = 0; y < text.height; y++) {
    for (let x = 0; x < text.width; x++) {
      const s = (y * text.width + x) * 4;
      if ((text.data[s + 3] ?? 0) === 0) continue;
      const d = ((y + 1) * w + (x + 3)) * 4;
      data[d] = text.data[s] ?? 0;
      data[d + 1] = text.data[s + 1] ?? 0;
      data[d + 2] = text.data[s + 2] ?? 0;
      data[d + 3] = 255;
    }
  }
  return { width: w, height: h, data, anchor: { x: Math.floor(w / 2), y: h - 1 } };
}
