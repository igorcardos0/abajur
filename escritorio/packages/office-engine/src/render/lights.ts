// Light pools and glows (pixel-art.md §4.2, §4.3). Each light is baked once per band into an RGBA image straight
// from the kit's lightAt() (same pixel centers as composeScene: x + 0.5 − cx), then drawn additively. Nothing is
// computed per frame: a band change re-bakes, a state change only toggles visibility.

import {
  isoToScreen,
  lightAt,
  objectDef,
  type LayoutFile,
  type LightingState,
  type LightSource,
  type PixelImage,
} from '@escritorio/brand-assets/pixel';

export interface LightInstance {
  /** Placed id of the owner (layout object id or wall id such as "walls.right[3]"). */
  readonly owner: string;
  /** Kit object of the owner (activeLights rules depend on it). */
  readonly object: string;
  readonly source: LightSource;
  /** Center in art px (1×, world origin at 0, 0); may be fractional. */
  readonly cx: number;
  readonly cy: number;
  /** Wall lights are always collected (the band switches them); object lights follow the object state. */
  readonly wall: boolean;
  /** Key of the baked image: same source and same sub-pixel phase → same pixels. */
  readonly bakeKey: string;
}

export interface BakedLight {
  readonly image: PixelImage;
  /** Art px of the image's top-left pixel. */
  readonly x: number;
  readonly y: number;
}

/** Light sources of a placed object that are on in its state (scene.ts activeLights). */
export function activeLightsOf(object: string, state: string | undefined): readonly LightSource[] {
  const def = objectDef(object);
  const lights = def.lights ?? [];
  if (def.category === 'lamp' && state === 'off') return [];
  if (object === 'crt' && state === 'off') return [];
  return lights;
}

function parseRef(ref: string): { object: string; state: string } {
  const [object, state] = ref.split(':');
  if (object === undefined || state === undefined) throw new Error(`bad object reference ${ref}`);
  return { object, state };
}

/** Wall segments in composeScene order: corner, left (x = 0, by y), right (y = 0, by x). */
export function wallSegments(
  layout: LayoutFile,
): { id: string; object: string; state: string; x: number; y: number }[] {
  const out: { id: string; object: string; state: string; x: number; y: number }[] = [];
  const c = parseRef(layout.walls.corner);
  out.push({ id: 'walls.corner', ...c, x: 0, y: 0 });
  layout.walls.left.forEach((ref, j) => {
    out.push({ id: `walls.left[${String(j)}]`, ...parseRef(ref), x: 0, y: j });
  });
  layout.walls.right.forEach((ref, i) => {
    out.push({ id: `walls.right[${String(i)}]`, ...parseRef(ref), x: i, y: 0 });
  });
  return out;
}

const frac = (v: number) => v - Math.floor(v);

function instance(
  owner: string,
  object: string,
  source: LightSource,
  wx: number,
  wy: number,
  wall: boolean,
): LightInstance {
  const c = isoToScreen(wx, wy);
  return {
    owner,
    object,
    source,
    cx: c.x,
    cy: c.y,
    wall,
    bakeKey: `${object}#${source.id}@${frac(c.x).toFixed(6)},${frac(c.y).toFixed(6)}`,
  };
}

/** Every light of the layout (walls first, then sorted objects in layout order), like composeScene collects them. */
export function collectLights(layout: LayoutFile): LightInstance[] {
  const out: LightInstance[] = [];
  for (const w of wallSegments(layout)) {
    for (const s of objectDef(w.object).lights ?? [])
      out.push(instance(w.id, w.object, s, w.x + s.offset[0], w.y + s.offset[1], true));
  }
  for (const o of layout.objects) {
    const def = objectDef(o.object);
    if (def.layer !== 'sorted') continue;
    for (const s of def.lights ?? [])
      out.push(instance(o.id, o.object, s, o.x + s.offset[0], o.y + s.offset[1], false));
  }
  return out;
}

/** Is a light lit for an owner state (walls: always; objects: activeLights)? The band may still zero it. */
export function lightIsOn(light: LightInstance, state: string | undefined): boolean {
  if (light.wall) return true;
  return activeLightsOf(light.object, state).some((s) => s.id === light.source.id);
}

/**
 * Bakes a light for a band: the same loop bounds and pixel centers as composeScene's addLight. Returns null when
 * the band turns this kind of light off (or nothing is lit). Alpha is 255 where the light adds something.
 */
export function bakeLight(light: LightInstance, band: LightingState): BakedLight | null {
  const { source, cx, cy } = light;
  const rx = source.radius;
  const ry = rx / 2;
  const x0 = Math.floor(cx - rx);
  const x1 = Math.ceil(cx + rx);
  const y0 = Math.floor(cy - ry);
  const y1 = Math.ceil(cy + ry);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const data = new Uint8ClampedArray(w * h * 4);
  let any = false;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const add = lightAt(source, band, x + 0.5 - cx, y + 0.5 - cy);
      if (!add) continue;
      const i = ((y - y0) * w + (x - x0)) * 4;
      data[i] = add[0];
      data[i + 1] = add[1];
      data[i + 2] = add[2];
      data[i + 3] = 255;
      any = true;
    }
  }
  if (!any) return null;
  return { image: { width: w, height: h, data, anchor: { x: 0, y: 0 } }, x: x0, y: y0 };
}
