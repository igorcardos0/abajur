// Pre-rendered floor (pixel-art.md §11): the 756 tiles and the floor decals (rugs) composed once into two images,
// base and emissive, with the exact last-write-wins of composeScene (a later tile/decal pixel replaces an earlier
// one, whatever its layer). Drawn as two sprites: base × mul, emissive × gray(emissive).

import {
  composeObject,
  isoToScreen,
  objectDef,
  type LayoutFile,
  type PixelImage,
} from '@escritorio/brand-assets/pixel';

export interface FloorImages {
  readonly base: PixelImage;
  readonly emissive: PixelImage;
  /** Art px of the images' top-left pixel. */
  readonly x: number;
  readonly y: number;
  /** True when some floor pixel is emissive (otherwise the emissive sprite is skipped). */
  readonly hasEmissive: boolean;
}

interface Stamp {
  readonly img: PixelImage;
  readonly x: number;
  readonly y: number;
  readonly emissive: boolean;
}

function parseRef(ref: string): { object: string; state: string } {
  const [object, state] = ref.split(':');
  if (object === undefined || state === undefined) throw new Error(`bad object reference ${ref}`);
  return { object, state };
}

/** Floor stamps in composeScene order (tiles row by row, then floor-layer objects), base before emissive. */
function floorStamps(
  layout: LayoutFile,
  states: Readonly<Record<string, string>>,
  frame: number,
): Stamp[] {
  const out: Stamp[] = [];
  const push = (
    object: string,
    face: string,
    state: string | undefined,
    f: number,
    x: number,
    y: number,
  ) => {
    const p = isoToScreen(x, y);
    const common = { face, ...(state !== undefined ? { state } : {}), part: 'main', frame: f };
    for (const emissive of [false, true]) {
      const img = composeObject(object, { ...common, layer: emissive ? 'emissive' : 'base' });
      out.push({
        img,
        x: Math.round(p.x) - img.anchor.x,
        y: Math.round(p.y) - img.anchor.y,
        emissive,
      });
    }
  };
  layout.floor.forEach((row, j) => {
    Array.from(row).forEach((ch, i) => {
      const ref = layout.floorLegend[ch];
      if (ref === undefined) throw new Error(`floor legend has no "${ch}"`);
      const { object, state } = parseRef(ref);
      push(object, 'default', state, 0, i, j);
    });
  });
  for (const o of layout.objects) {
    if (objectDef(o.object).layer !== 'floor') continue;
    push(o.object, o.face, states[o.id] ?? o.state, frame, o.x, o.y);
  }
  return out;
}

export function composeFloor(
  layout: LayoutFile,
  states: Readonly<Record<string, string>> = {},
  frame = 0,
): FloorImages {
  const stamps = floorStamps(layout, states, frame);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of stamps) {
    if (s.img.width === 0 || s.img.height === 0) continue;
    minX = Math.min(minX, s.x);
    minY = Math.min(minY, s.y);
    maxX = Math.max(maxX, s.x + s.img.width);
    maxY = Math.max(maxY, s.y + s.img.height);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 1;
    maxY = 1;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const base = new Uint8ClampedArray(w * h * 4);
  const emissive = new Uint8ClampedArray(w * h * 4);
  let hasEmissive = false;
  for (const s of stamps) {
    const { img } = s;
    const dst = s.emissive ? emissive : base;
    const other = s.emissive ? base : emissive;
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const si = (y * img.width + x) * 4;
        if ((img.data[si + 3] ?? 0) === 0) continue;
        const di = ((s.y - minY + y) * w + (s.x - minX + x)) * 4;
        dst[di] = img.data[si] ?? 0;
        dst[di + 1] = img.data[si + 1] ?? 0;
        dst[di + 2] = img.data[si + 2] ?? 0;
        dst[di + 3] = 255;
        other[di] = 0;
        other[di + 1] = 0;
        other[di + 2] = 0;
        other[di + 3] = 0;
        if (s.emissive) hasEmissive = true;
      }
    }
  }
  const anchor = { x: 0, y: 0 };
  return {
    base: { width: w, height: h, data: base, anchor },
    emissive: { width: w, height: h, data: emissive, anchor },
    x: minX,
    y: minY,
    hasEmissive,
  };
}
