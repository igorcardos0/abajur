// Reference scene renderer: the exact pipeline the office engine reproduces with PixiJS (docs/design/pixel-art.md §4).
//   1. background (outside the office) — unlit
//   2. floor tiles + floor decals × mul
//   3. walls (base × mul, glass/emissive × emissive)
//   4. light pools (additive)
//   5. depth-sorted objects and characters (base × mul, emissive × emissive)
//   6. glows (additive)
//   7. lift (additive `add`) over every office pixel
//   8. scene UI (selection rings, badges, balloons, icons) — never lit
// Used by the previews and by the tests; the engine is the real renderer at runtime.

import { composeCharacterFrame, type FrameOptions } from './character.ts';
import { layoutData } from './data.ts';
import { createImage, fillRect, freeze, type MutableImage, type Rgb } from './image.ts';
import { depthKey, isoToScreen } from './iso.ts';
import { addRgb, applyEmissive, applyMul, lightAt, type LightingState } from './lighting.ts';
import { composeObject, objectDef, objectParts } from './objects.ts';
import { rgbOf } from './palette.ts';
import type { AnimId, Dir, LayoutFile, LightSource, PixelImage, PlacedObject } from './types.ts';

export interface SceneActor {
  readonly agent: string;
  /** Continuous world position of the feet (tile center = i + 0.5, j + 0.5). */
  readonly x: number;
  readonly y: number;
  readonly anim: AnimId;
  readonly dir: Dir;
  readonly frame?: number;
  readonly opts?: FrameOptions;
}

export interface SceneOverlay {
  readonly image: PixelImage;
  /** World position whose screen point receives the image anchor. */
  readonly x: number;
  readonly y: number;
  /** Extra screen offset in px (1×). */
  readonly dx?: number;
  readonly dy?: number;
  /** "floor" overlays (selection ring) are drawn before the objects; "top" overlays after everything. */
  readonly layer: 'floor' | 'top';
}

export interface SceneOptions {
  readonly layout?: LayoutFile;
  readonly lighting: LightingState;
  readonly actors?: readonly SceneActor[];
  /** Object state overrides by placed id (e.g. a CRT "off", the door "open"). */
  readonly states?: Readonly<Record<string, string>>;
  /** Animation frame of animated objects (CRT code). */
  readonly objectFrame?: number;
  readonly overlays?: readonly SceneOverlay[];
  /** Integer zoom of the output (1–4). */
  readonly zoom?: number;
  readonly margin?: number;
}

export interface SceneImage extends PixelImage {
  /** Screen position of the world origin in the output (before zoom). */
  readonly origin: { readonly x: number; readonly y: number };
}

interface Drawable {
  key: number;
  seq: number;
  draw: (ctx: Ctx) => void;
}

interface Ctx {
  img: MutableImage;
  office: Uint8Array;
  ox: number;
  oy: number;
  band: LightingState;
}

function putLit(ctx: Ctx, x: number, y: number, rgb: Rgb, emissive: boolean): void {
  if (x < 0 || y < 0 || x >= ctx.img.width || y >= ctx.img.height) return;
  const c = emissive ? applyEmissive(rgb, ctx.band.emissive) : applyMul(rgb, ctx.band.mulRgb);
  const i = (y * ctx.img.width + x) * 4;
  ctx.img.data[i] = c[0];
  ctx.img.data[i + 1] = c[1];
  ctx.img.data[i + 2] = c[2];
  ctx.img.data[i + 3] = 255;
  ctx.office[y * ctx.img.width + x] = 1;
}

function drawImageLit(ctx: Ctx, img: PixelImage, sx: number, sy: number, emissive: boolean): void {
  const x0 = Math.round(sx) - img.anchor.x + ctx.ox;
  const y0 = Math.round(sy) - img.anchor.y + ctx.oy;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if ((img.data[i + 3] ?? 0) === 0) continue;
      putLit(
        ctx,
        x0 + x,
        y0 + y,
        [img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0],
        emissive,
      );
    }
  }
}

function drawPlainImage(ctx: Ctx, img: PixelImage, sx: number, sy: number): void {
  const x0 = Math.round(sx) - img.anchor.x + ctx.ox;
  const y0 = Math.round(sy) - img.anchor.y + ctx.oy;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const s = (y * img.width + x) * 4;
      const a = img.data[s + 3] ?? 0;
      if (a === 0) continue;
      const tx = x0 + x;
      const ty = y0 + y;
      if (tx < 0 || ty < 0 || tx >= ctx.img.width || ty >= ctx.img.height) continue;
      const d = (ty * ctx.img.width + tx) * 4;
      const k = a / 255;
      for (let c = 0; c < 3; c++) {
        ctx.img.data[d + c] = Math.round(
          (img.data[s + c] ?? 0) * k + (ctx.img.data[d + c] ?? 0) * (1 - k),
        );
      }
      ctx.img.data[d + 3] = 255;
    }
  }
}

function drawObject(
  ctx: Ctx,
  objectId: string,
  face: string,
  state: string | undefined,
  part: string,
  frame: number,
  sx: number,
  sy: number,
) {
  const common = {
    face,
    ...(state !== undefined ? { state } : {}),
    part,
    frame,
    lighting: ctx.band,
  };
  drawImageLit(ctx, composeObject(objectId, { ...common, layer: 'base' }), sx, sy, false);
  drawImageLit(ctx, composeObject(objectId, { ...common, layer: 'emissive' }), sx, sy, true);
}

function addLight(ctx: Ctx, source: LightSource, wx: number, wy: number): void {
  const c = isoToScreen(wx, wy);
  const cx = c.x + ctx.ox;
  const cy = c.y + ctx.oy;
  const rx = source.radius;
  const ry = rx / 2;
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      if (x < 0 || y < 0 || x >= ctx.img.width || y >= ctx.img.height) continue;
      if (!ctx.office[y * ctx.img.width + x]) continue;
      const add = lightAt(source, ctx.band, x + 0.5 - cx, y + 0.5 - cy);
      if (!add) continue;
      const i = (y * ctx.img.width + x) * 4;
      const out = addRgb(
        [ctx.img.data[i] ?? 0, ctx.img.data[i + 1] ?? 0, ctx.img.data[i + 2] ?? 0],
        add,
      );
      ctx.img.data[i] = out[0];
      ctx.img.data[i + 1] = out[1];
      ctx.img.data[i + 2] = out[2];
    }
  }
}

function parseRef(ref: string): { object: string; state: string } {
  const [object, state] = ref.split(':');
  if (object === undefined || state === undefined) throw new Error(`bad object reference ${ref}`);
  return { object, state };
}

/** Light sources of a placed object that are on in its current state. */
function activeLights(o: PlacedObject, state: string | undefined): LightSource[] {
  const def = objectDef(o.object);
  const lights = def.lights ?? [];
  if (def.category === 'lamp' && state === 'off') return [];
  if (o.object === 'crt' && state === 'off') return [];
  return [...lights];
}

/** Renders the whole office for a band, with actors and overlays. */
export function composeScene(opts: SceneOptions): SceneImage {
  const layout = opts.layout ?? layoutData;
  const { width: W, height: H } = layout.grid;
  const margin = opts.margin ?? 24;
  const minX = -H * 16 - margin;
  const maxX = W * 16 + margin;
  const minY = -72 - margin;
  const maxY = (W + H) * 8 + margin;
  const img = createImage(maxX - minX, maxY - minY);
  const ctx: Ctx = {
    img,
    office: new Uint8Array(img.width * img.height),
    ox: -minX,
    oy: -minY,
    band: opts.lighting,
  };
  fillRect(img, 0, 0, img.width, img.height, rgbOf('neutral.950'));
  const states = opts.states ?? {};
  const frame = opts.objectFrame ?? 0;
  const pools: { s: LightSource; x: number; y: number }[] = [];
  const glows: { s: LightSource; x: number; y: number }[] = [];
  const collect = (lights: readonly LightSource[], x: number, y: number) => {
    for (const s of lights)
      (s.layer === 'pool' ? pools : glows).push({ s, x: x + s.offset[0], y: y + s.offset[1] });
  };

  // 2. Floor tiles and floor decals.
  layout.floor.forEach((row, j) => {
    Array.from(row).forEach((ch, i) => {
      const ref = layout.floorLegend[ch];
      if (ref === undefined) throw new Error(`floor legend has no "${ch}"`);
      const { object, state } = parseRef(ref);
      const p = isoToScreen(i, j);
      drawObject(ctx, object, 'default', state, 'main', 0, p.x, p.y);
    });
  });
  for (const o of layout.objects) {
    if (objectDef(o.object).layer !== 'floor') continue;
    const p = isoToScreen(o.x, o.y);
    drawObject(ctx, o.object, o.face, states[o.id] ?? o.state, 'main', frame, p.x, p.y);
  }

  // 3. Walls: corner, left (x = 0) and right (y = 0) segments.
  const wall = (ref: string, x: number, y: number, id: string) => {
    const { object, state } = parseRef(ref);
    const st = states[id] ?? state;
    const p = isoToScreen(x, y);
    drawObject(ctx, object, 'default', st, 'main', frame, p.x, p.y);
    collect(objectDef(object).lights ?? [], x, y);
  };
  wall(layout.walls.corner, 0, 0, 'walls.corner');
  layout.walls.left.forEach((ref, j) => {
    wall(ref, 0, j, `walls.left[${String(j)}]`);
  });
  layout.walls.right.forEach((ref, i) => {
    wall(ref, i, 0, `walls.right[${String(i)}]`);
  });

  // Floor overlays (selection rings) are scene UI: drawn on the floor, unlit, under the objects.
  for (const ov of opts.overlays ?? []) {
    if (ov.layer !== 'floor') continue;
    const p = isoToScreen(ov.x, ov.y);
    drawPlainImage(ctx, ov.image, p.x + (ov.dx ?? 0), p.y + (ov.dy ?? 0));
  }

  // 5. Depth-sorted objects (with their children right after them) and characters.
  const drawables: Drawable[] = [];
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
    const p = isoToScreen(o.x, o.y);
    for (const part of objectParts(o.object, o.face, st)) {
      drawables.push({
        key: o.parent !== undefined ? base : base + part.depthBias,
        seq: seq++,
        draw: (c) => {
          drawObject(c, o.object, o.face, st, part.name, frame, p.x, p.y);
        },
      });
    }
    collect(activeLights(o, st), o.x, o.y);
  }
  for (const a of opts.actors ?? []) {
    const fr = composeCharacterFrame(a.agent, a.anim, a.dir, a.frame ?? 0, a.opts);
    const p = isoToScreen(a.x, a.y);
    drawables.push({
      key: a.x + a.y,
      seq: seq++,
      draw: (c) => {
        drawImageLit(c, fr, p.x, p.y, false);
      },
    });
  }

  // 4. Pools go on the floor before the sorted objects.
  for (const l of pools) addLight(ctx, l.s, l.x, l.y);
  drawables.sort((p, q) => p.key - q.key || p.seq - q.seq);
  for (const d of drawables) d.draw(ctx);
  // 6. Glows over the objects.
  for (const l of glows) addLight(ctx, l.s, l.x, l.y);
  // 7. Lift over the office pixels.
  const lift = opts.lighting.addRgb;
  if (lift[0] + lift[1] + lift[2] > 0) {
    for (let p = 0; p < ctx.office.length; p++) {
      if (!ctx.office[p]) continue;
      const i = p * 4;
      const out = addRgb([img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0], lift);
      img.data[i] = out[0];
      img.data[i + 1] = out[1];
      img.data[i + 2] = out[2];
    }
  }
  // 8. Top overlays (badges, balloons, icons).
  for (const ov of opts.overlays ?? []) {
    if (ov.layer !== 'top') continue;
    const p = isoToScreen(ov.x, ov.y);
    drawPlainImage(ctx, ov.image, p.x + (ov.dx ?? 0), p.y + (ov.dy ?? 0));
  }

  const zoom = Math.max(1, Math.min(4, Math.floor(opts.zoom ?? 1)));
  const out = zoom === 1 ? img : scaleImage(img, zoom);
  return { ...freeze(out), origin: { x: -minX, y: -minY } };
}

function scaleImage(src: MutableImage, k: number): MutableImage {
  const out = createImage(src.width * k, src.height * k);
  for (let y = 0; y < out.height; y++) {
    const sy = Math.floor(y / k);
    for (let x = 0; x < out.width; x++) {
      const s = (sy * src.width + Math.floor(x / k)) * 4;
      const d = (y * out.width + x) * 4;
      out.data[d] = src.data[s] ?? 0;
      out.data[d + 1] = src.data[s + 1] ?? 0;
      out.data[d + 2] = src.data[s + 2] ?? 0;
      out.data[d + 3] = src.data[s + 3] ?? 0;
    }
  }
  return out;
}
