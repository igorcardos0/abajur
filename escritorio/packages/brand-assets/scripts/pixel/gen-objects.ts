// Generates pixel/objects/{structure,furniture,decor}.json: every scene object drawn with the isometric rasterizer
// (iso-draw.ts) plus small hand-drawn details (stamps below). The JSON is versioned; edit this file and run
//   node scripts/pixel/gen-objects.ts
// Color ids ending in "*" are emissive (not affected by the ambient tint). "@sky.top", "@sky.bottom", "@star" and
// "@moon" are lighting slots resolved per time band (lighting.json → window).

import { pkgPath, writeJson } from '../lib/io.ts';
import { box, type Cell, IsoCanvas, screenOf, seFace, swFace, topFace } from './iso-draw.ts';

export const WALL_H = 56;
export const WALL_T = 0.25;
export const DESK_H = 10;

interface SpriteOut {
  x: number;
  y: number;
  cells: Cell[][];
}
interface PartOut {
  depthBias: number;
  frames: SpriteOut[];
}
interface StateOut {
  fps?: number;
  parts: Record<string, PartOut>;
}
interface ObjectOut {
  label: string;
  category: string;
  footprint: [number, number];
  elevation: number;
  blocking: boolean;
  layer: 'floor' | 'wall' | 'sorted';
  faces: Record<string, { states: Record<string, StateOut> }>;
  lights?: unknown[];
  interactions?: unknown[];
  content?: unknown;
}

function draw(
  fn: (c: IsoCanvas) => void,
  outline?: { color: string; mode: 'all' | 'below' },
): SpriteOut {
  const c = new IsoCanvas(200, 200, 100, 130);
  fn(c);
  if (outline) c.outline(outline.color, outline.mode);
  const t = c.trim();
  return { x: t.x, y: t.y, cells: t.rows };
}

function single(sprite: SpriteOut, depthBias = 0): StateOut {
  return { parts: { main: { depthBias, frames: [sprite] } } };
}

/** Deterministic pseudo-random in [0, 1) from integers (for book heights, plank joints, code lines). */
function rnd(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) {
    h ^= v & 0xffff;
    h = Math.imul(h, 16777619) >>> 0;
    h ^= v >>> 16;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 100000) / 100000;
}

const frac = (v: number) => v - Math.floor(v);
const OUT = 'neutral.950';

// ---------------------------------------------------------------------------------------------------------
// Structure: floor, rugs, walls, door, windows

const structure: Record<string, ObjectOut> = {};

function floorTile(variant: number): SpriteOut {
  // Planks run along x (parallel to the right wall), 4 per tile; joints staggered per variant; one tone per plank.
  return draw((c) => {
    topFace(c, { x0: 0, y0: 0, x1: 1, y1: 1, z0: 0, z1: 0 }, (x, y) => {
      const plank = Math.floor(y * 4);
      const v = y * 4 - plank;
      if (v < 0.13) return 'neutral.900';
      const joint = frac(0.31 * (plank + 1) + variant * 0.37);
      if (Math.abs(x - joint) < 0.035) return 'neutral.900';
      const tone = rnd(plank, variant, x < joint ? 1 : 2);
      if (tone > 0.84) return 'primary.950';
      return 'neutral.800';
    });
  });
}

structure['floor-wood'] = {
  label: 'Piso de madeira',
  category: 'floor',
  footprint: [1, 1],
  elevation: 0,
  blocking: false,
  layer: 'floor',
  faces: {
    default: {
      states: { a: single(floorTile(0)), b: single(floorTile(1)), c: single(floorTile(2)) },
    },
  },
};

structure['floor-carpet'] = {
  label: 'Carpete da sala do TechLead',
  category: 'floor',
  footprint: [1, 1],
  elevation: 0,
  blocking: false,
  layer: 'floor',
  faces: {
    default: {
      states: {
        a: single(
          draw((c) => {
            topFace(c, { x0: 0, y0: 0, x1: 1, y1: 1, z0: 0, z1: 0 }, (x, y) => {
              const gx = Math.floor(x * 8);
              const gy = Math.floor(y * 8);
              if ((gx + gy) % 4 === 0 && frac(x * 8) < 0.25 && frac(y * 8) < 0.5)
                return 'primary.800';
              return 'primary.900';
            });
          }),
        ),
      },
    },
  },
};

function rug(
  w: number,
  h: number,
  palette: { border: string; band: string; field: string; motif: string },
): SpriteOut {
  return draw((c) => {
    topFace(c, { x0: 0.15, y0: 0.15, x1: w - 0.15, y1: h - 0.15, z0: 0, z1: 0 }, (x, y) => {
      const d = Math.min(x - 0.15, w - 0.15 - x, y - 0.15, h - 0.15 - y);
      if (d < 0.08) return palette.border;
      if (d < 0.2) return palette.band;
      if (d < 0.26) return palette.border;
      const cx = x - w / 2;
      const cy = y - h / 2;
      if (Math.abs(Math.abs(cx) - Math.abs(cy) * (w / h)) < 0.06 && d > 0.4) return palette.motif;
      return palette.field;
    });
  });
}

structure['rug-techlead'] = {
  label: 'Tapete da sala do TechLead',
  category: 'floor',
  footprint: [4, 3],
  elevation: 0,
  blocking: false,
  layer: 'floor',
  faces: {
    default: {
      states: {
        a: single(
          rug(4, 3, {
            border: 'primary.950',
            band: 'primary.800',
            field: 'primary.900',
            motif: 'primary.700',
          }),
        ),
      },
    },
  },
};
structure['rug-visitors'] = {
  label: 'Tapete da área de visitantes',
  category: 'floor',
  footprint: [5, 4],
  elevation: 0,
  blocking: false,
  layer: 'floor',
  faces: {
    default: {
      states: {
        a: single(
          rug(5, 4, {
            border: 'night.950',
            band: 'night.600',
            field: 'night.800',
            motif: 'night.700',
          }),
        ),
      },
    },
  },
};

function wallPaintLeft(u: number, z: number): Cell {
  if (z < 3) return 'neutral.950';
  if (z < 18) return frac(u * 4) < 0.07 ? 'primary.950' : 'neutral.900';
  if (z < 20) return 'primary.800';
  if (z > WALL_H - 3) return 'primary.800';
  return 'primary.900';
}
function wallPaintRight(u: number, z: number): Cell {
  if (z < 3) return 'neutral.950';
  if (z < 18) return frac(u * 4) < 0.07 ? 'night.950' : 'night.900';
  if (z < 20) return 'night.700';
  if (z > WALL_H - 3) return 'night.700';
  return 'night.800';
}

/** Left wall segment along x = 0 for one tile (face toward +x). `cut` paints openings (door). */
function leftWall(paint: (u: number, z: number) => Cell, end = false): SpriteOut {
  return draw((c) => {
    seFace(c, { x0: -WALL_T, y0: 0, x1: 0, y1: 1, z0: 0, z1: WALL_H }, paint);
    topFace(c, { x0: -WALL_T, y0: 0, x1: 0, y1: 1, z0: 0, z1: WALL_H }, () => 'primary.600');
    if (end)
      swFace(c, { x0: -WALL_T, y0: 0, x1: 0, y1: 1, z0: 0, z1: WALL_H }, (_u, z) =>
        z > WALL_H - 3 ? 'primary.600' : 'primary.900',
      );
  });
}
function rightWall(paint: (u: number, z: number) => Cell, end = false): SpriteOut {
  return draw((c) => {
    swFace(c, { x0: 0, y0: -WALL_T, x1: 1, y1: 0, z0: 0, z1: WALL_H }, paint);
    topFace(c, { x0: 0, y0: -WALL_T, x1: 1, y1: 0, z0: 0, z1: WALL_H }, () => 'night.400');
    if (end)
      seFace(c, { x0: 0, y0: -WALL_T, x1: 1, y1: 0, z0: 0, z1: WALL_H }, (_u, z) =>
        z > WALL_H - 3 ? 'night.600' : 'night.950',
      );
  });
}

/** Window over two wall segments: half "left" (u from 0.2 to the mullion at 1) and "right" (0 to 0.8). */
function windowPaint(moon: boolean, half: 'left' | 'right') {
  return (u: number, z: number): Cell => {
    const base = wallPaintRight(u, z);
    const w = half === 'left' ? u : u + 1; // 0..2 across the pair
    const inU = w > 0.2 && w < 1.8;
    const inZ = z > 19 && z < 51;
    if (!inU || !inZ) return base;
    const frameU = w < 0.28 || w > 1.72;
    const frameZ = z < 22 || z > 48;
    if (frameZ && z < 22) return z < 20.5 ? 'neutral.400' : 'neutral.500';
    if (frameU || frameZ) return 'neutral.600';
    if (Math.abs(w - 1) < 0.04 || Math.abs(z - 35) < 0.6) return 'neutral.600';
    const px = Math.round(w * 16);
    const pz = Math.round(z);
    if (moon && w > 1.28 && w < 1.46 && z > 39 && z < 45) {
      const dx = (w - 1.37) * 16;
      const dz = z - 42;
      if (dx * dx + dz * dz < 7.5 && !(dx < -0.5 && dz > -1 && dz < 1.5)) return '@moon*';
    }
    if (rnd(px, pz, moon ? 9 : 3) > 0.955 && z > 37) return '@star*';
    return z > 37 ? '@sky.top*' : '@sky.bottom*';
  };
}

function doorPaint(open: boolean) {
  return (u: number, z: number): Cell => {
    const base = wallPaintLeft(u, z);
    if (u < 0.18 || u > 0.82 || z > 42) return base;
    if (u < 0.24 || u > 0.76 || z > 39) return 'primary.600';
    if (open) return z < 4 ? 'primary.900*' : z < 7 ? 'primary.950' : 'neutral.950';
    const panel = u > 0.3 && u < 0.7 && ((z > 7 && z < 20) || (z > 23 && z < 35));
    if (Math.abs(u - 0.68) < 0.04 && Math.abs(z - 21) < 1.5) return 'primary.300';
    return panel ? 'primary.800' : 'primary.700';
  };
}

const wallObj = (
  label: string,
  states: Record<string, StateOut>,
  lights?: unknown[],
): ObjectOut => ({
  label,
  category: 'wall',
  footprint: [1, 1],
  elevation: 0,
  blocking: false,
  layer: 'wall',
  faces: { default: { states } },
  ...(lights ? { lights } : {}),
});

structure['wall-left'] = wallObj('Parede esquerda (face para SE)', {
  plain: single(leftWall(wallPaintLeft)),
  end: single(leftWall(wallPaintLeft, true)),
});
structure['wall-right'] = wallObj('Parede direita (face para SW)', {
  plain: single(rightWall(wallPaintRight)),
  end: single(rightWall(wallPaintRight, true)),
});
structure['wall-right-window'] = wallObj(
  'Parede direita com janela (vidro tingido pela luz)',
  {
    'stars-left': single(rightWall(windowPaint(false, 'left'))),
    'stars-right': single(rightWall(windowPaint(false, 'right'))),
    'moon-left': single(rightWall(windowPaint(true, 'left'))),
    'moon-right': single(rightWall(windowPaint(true, 'right'))),
  },
  [
    {
      id: 'moonlight',
      layer: 'pool',
      kind: 'window',
      offset: [0.6, 1.3],
      radius: 30,
      color: 'night.400',
      rings: [
        { r: 1, intensity: 0.1 },
        { r: 0.6, intensity: 0.16 },
      ],
    },
  ],
);
structure.door = wallObj('Porta (parede esquerda)', {
  closed: single(leftWall(doorPaint(false))),
  open: single(leftWall(doorPaint(true))),
});
structure.door.interactions = [{ kind: 'use', at: [0, 0], dir: 'SE' }];
structure['wall-corner'] = wallObj('Canto das paredes', {
  plain: single(
    draw((c) => {
      topFace(
        c,
        { x0: -WALL_T, y0: -WALL_T, x1: 0, y1: 0, z0: 0, z1: WALL_H },
        () => 'primary.500',
      );
    }),
  ),
});

// ---------------------------------------------------------------------------------------------------------
// Furniture

const furniture: Record<string, ObjectOut> = {};

const WOOD = {
  top: 'primary.700',
  hi: 'primary.600',
  sw: 'primary.800',
  se: 'primary.900',
  line: 'primary.800',
};

function deskTop(c: IsoCanvas, w: number, h: number) {
  const b = { x0: 0.04, y0: 0.1, x1: w - 0.04, y1: h - 0.1, z0: DESK_H - 2, z1: DESK_H };
  box(c, b, {
    top: (x, y) => {
      if (y > b.y1 - 0.07 || x > b.x1 - 0.05) return WOOD.hi;
      if (frac(y * 3 + 0.2) < 0.06 && rnd(Math.floor(x * 6), Math.floor(y * 3)) > 0.4)
        return WOOD.line;
      return WOOD.top;
    },
    sw: WOOD.sw,
    se: WOOD.se,
  });
}

function desk(w: number, h: number, seat: 'SW' | 'NE'): SpriteOut {
  return draw(
    (c) => {
      if (seat === 'SW') {
        // Person on the −y side: the visible faces are closed panels with a drawer pedestal.
        box(
          c,
          { x0: 0.1, y0: 0.18, x1: w - 0.1, y1: h - 0.16, z0: 0, z1: DESK_H - 2 },
          {
            top: WOOD.se,
            sw: (u, z) =>
              z < 1.5
                ? 'neutral.900'
                : u > w - 0.7 && Math.abs(z - 5) < 0.6
                  ? 'primary.950'
                  : WOOD.sw,
            se: (_u, z) => (z < 1.5 ? 'neutral.900' : WOOD.se),
          },
        );
      } else {
        // Person on the +y side: knee hole on the visible south-west face, pedestal at the right.
        box(
          c,
          { x0: 0.1, y0: 0.18, x1: w - 0.1, y1: 0.3, z0: 0, z1: DESK_H - 2 },
          { top: WOOD.se, sw: 'primary.950', se: WOOD.se },
        );
        box(
          c,
          { x0: w - 0.7, y0: 0.18, x1: w - 0.1, y1: h - 0.16, z0: 0, z1: DESK_H - 2 },
          {
            top: WOOD.se,
            sw: (_u, z) =>
              z < 1.5 ? 'neutral.900' : Math.abs(z - 5) < 0.6 ? 'primary.950' : WOOD.sw,
            se: (_u, z) => (z < 1.5 ? 'neutral.900' : WOOD.se),
          },
        );
        box(
          c,
          { x0: 0.1, y0: h - 0.3, x1: 0.22, y1: h - 0.16, z0: 0, z1: DESK_H - 2 },
          { top: WOOD.se, sw: WOOD.sw, se: WOOD.se },
        );
      }
      deskTop(c, w, h);
    },
    { color: OUT, mode: 'below' },
  );
}

const deskLights = [] as unknown[];
furniture.desk = {
  label: 'Mesa 2 × 1',
  category: 'desk',
  footprint: [2, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: {
    SW: { states: { default: single(desk(2, 1, 'SW')) } },
    NE: { states: { default: single(desk(2, 1, 'NE')) } },
  },
  lights: deskLights,
};
furniture['desk-techlead'] = {
  label:
    'Mesa do TechLead 2 × 2 (maior; pegadas alongadas ≥ 3 são proibidas pela regra de ordenação)',
  category: 'desk',
  footprint: [2, 2],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: { SW: { states: { default: single(desk(2, 2, 'SW')) } } },
};

/** Chair: seat (drawn before the sitter) and back (before or after, depending on the facing). */
function chair(face: 'SW' | 'NE' | 'SE'): StateOut {
  const C = { top: 'night.600', sw: 'night.700', se: 'night.800' };
  const seat = draw(
    (c) => {
      box(
        c,
        { x0: 0.46, y0: 0.46, x1: 0.54, y1: 0.54, z0: 0, z1: 4 },
        { top: 'neutral.800', sw: 'neutral.800', se: 'neutral.900' },
      );
      box(
        c,
        { x0: 0.3, y0: 0.46, x1: 0.7, y1: 0.54, z0: 0, z1: 1 },
        { top: 'neutral.800', sw: 'neutral.900', se: 'neutral.900' },
      );
      box(
        c,
        { x0: 0.46, y0: 0.3, x1: 0.54, y1: 0.7, z0: 0, z1: 1 },
        { top: 'neutral.800', sw: 'neutral.900', se: 'neutral.900' },
      );
      box(c, { x0: 0.24, y0: 0.24, x1: 0.76, y1: 0.76, z0: 4, z1: 6 }, C);
    },
    { color: OUT, mode: 'below' },
  );
  const backBox =
    face === 'SW'
      ? { x0: 0.24, y0: 0.18, x1: 0.76, y1: 0.3, z0: 6, z1: 17 }
      : face === 'NE'
        ? { x0: 0.24, y0: 0.7, x1: 0.76, y1: 0.82, z0: 6, z1: 17 }
        : { x0: 0.18, y0: 0.24, x1: 0.3, y1: 0.76, z0: 6, z1: 17 };
  const back = draw(
    (c) => {
      box(c, backBox, {
        top: 'night.500',
        sw: (_u, z) => (z > 15 ? 'night.600' : C.sw),
        se: (_u, z) => (z > 15 ? 'night.600' : C.se),
      });
    },
    { color: OUT, mode: 'all' },
  );
  const behind = face !== 'NE';
  return {
    parts: {
      seat: { depthBias: -0.3, frames: [seat] },
      back: { depthBias: behind ? -0.4 : 0.4, frames: [back] },
    },
  };
}

furniture.chair = {
  label: 'Cadeira (face = para onde a pessoa sentada olha)',
  category: 'seat',
  footprint: [1, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: {
    SW: { states: { default: chair('SW') } },
    NE: { states: { default: chair('NE') } },
    SE: { states: { default: chair('SE') } },
  },
  interactions: [{ kind: 'seat', at: [0, 0], dir: 'SW' }],
};

// CRT monitor on a desk tile (z starts at the desk top). face = side of the screen.
const CRT_Z = DESK_H;

function crtScreen(state: 'off' | 'on' | 'code' | 'error', frame: number) {
  return (u: number, z: number): Cell => {
    const zz = z - (CRT_Z + 4);
    if (state === 'off') return zz > 7 && u > 0.62 && u < 0.7 ? 'phosphor.800' : 'phosphor.950';
    if (state === 'error') {
      const line = Math.floor(zz / 2);
      if (frac(zz / 2) > 0.5) return 'status.error.900*';
      const len = 0.3 + rnd(line, 5) * 0.35;
      return u - 0.28 < len && line % 2 === 0 ? 'status.error.400*' : 'status.error.900*';
    }
    const line = Math.floor(zz / 2);
    if (frac(zz / 2) > 0.5) return 'phosphor.900*';
    if (state === 'on') return line === 3 && u < 0.4 ? 'phosphor.400*' : 'phosphor.900*';
    const src = line + frame;
    const indent = Math.floor(rnd(src, 1) * 3) * 0.07;
    const len = 0.12 + rnd(src, 2) * 0.32;
    const uu = u - 0.28 - indent;
    if (uu < 0 || uu > len) return 'phosphor.900*';
    return rnd(src, 3) > 0.7 ? 'phosphor.300*' : 'phosphor.500*';
  };
}

function crt(
  face: 'SW' | 'NE' | 'SE',
  state: 'off' | 'on' | 'code' | 'error',
  frame: number,
): SpriteOut {
  const CASE = { top: 'neutral.300', sw: 'neutral.400', se: 'neutral.500' };
  return draw(
    (c) => {
      // Back bulge, then the front bezel box.
      if (face === 'SW') {
        box(c, { x0: 0.3, y0: 0.18, x1: 0.7, y1: 0.45, z0: CRT_Z + 2, z1: CRT_Z + 12 }, CASE);
        box(
          c,
          { x0: 0.18, y0: 0.45, x1: 0.82, y1: 0.72, z0: CRT_Z, z1: CRT_Z + 15 },
          {
            ...CASE,
            sw: (u, z) => {
              const inner = u > 0.25 && u < 0.75 && z > CRT_Z + 3 && z < CRT_Z + 13;
              if (inner) return crtScreen(state, frame)(u, z);
              if (z < CRT_Z + 2 && u > 0.66 && u < 0.72)
                return state === 'off' ? 'neutral.600' : 'phosphor.300*';
              return CASE.sw;
            },
          },
        );
      } else if (face === 'NE') {
        box(c, { x0: 0.18, y0: 0.3, x1: 0.82, y1: 0.57, z0: CRT_Z, z1: CRT_Z + 15 }, CASE);
        box(
          c,
          { x0: 0.3, y0: 0.57, x1: 0.7, y1: 0.82, z0: CRT_Z + 2, z1: CRT_Z + 12 },
          {
            top: CASE.top,
            sw: (u, z) =>
              Math.abs(z - (CRT_Z + 8)) < 0.6 && u > 0.38 && u < 0.62 ? 'neutral.600' : CASE.sw,
            se: CASE.se,
          },
        );
      } else {
        box(c, { x0: 0.3, y0: 0.18, x1: 0.57, y1: 0.82, z0: CRT_Z, z1: CRT_Z + 15 }, CASE);
        box(
          c,
          { x0: 0.57, y0: 0.3, x1: 0.82, y1: 0.7, z0: CRT_Z + 2, z1: CRT_Z + 12 },
          {
            top: CASE.top,
            sw: CASE.sw,
            se: (u, z) =>
              Math.abs(z - (CRT_Z + 8)) < 0.6 && u > 0.38 && u < 0.62 ? 'neutral.600' : CASE.se,
          },
        );
      }
    },
    { color: OUT, mode: 'all' },
  );
}

function crtStates(face: 'SW' | 'NE' | 'SE'): Record<string, StateOut> {
  return {
    off: single(crt(face, 'off', 0), 0.05),
    on: single(crt(face, 'on', 0), 0.05),
    code: {
      fps: 4,
      parts: { main: { depthBias: 0.05, frames: [0, 1, 2, 3].map((f) => crt(face, 'code', f)) } },
    },
    error: single(crt(face, 'error', 0), 0.05),
  };
}

furniture.crt = {
  label: 'Monitor CRT (face = lado da tela)',
  category: 'device',
  footprint: [1, 1],
  elevation: DESK_H,
  blocking: false,
  layer: 'sorted',
  faces: {
    SW: { states: crtStates('SW') },
    NE: { states: crtStates('NE') },
    SE: { states: crtStates('SE') },
  },
  lights: [
    {
      id: 'screen',
      layer: 'glow',
      kind: 'crt',
      offset: [0.5, 0.9],
      radius: 14,
      color: 'phosphor.500',
      rings: [
        { r: 1, intensity: 0.06 },
        { r: 0.5, intensity: 0.12 },
      ],
    },
  ],
};

function keyboard(face: 'SW' | 'NE' | 'SE'): SpriteOut {
  const b =
    face === 'SW'
      ? { x0: 0.22, y0: 0.0, x1: 0.78, y1: 0.18 }
      : face === 'NE'
        ? { x0: 0.22, y0: 0.8, x1: 0.78, y1: 0.98 }
        : { x0: 0.0, y0: 0.22, x1: 0.18, y1: 0.78 };
  return draw(
    (c) => {
      box(
        c,
        { ...b, z0: DESK_H, z1: DESK_H + 1 },
        {
          top: (x, y) =>
            (Math.floor(x * 16) + Math.floor(y * 16)) % 2 === 0 ? 'neutral.400' : 'neutral.500',
          sw: 'neutral.700',
          se: 'neutral.800',
        },
      );
    },
    { color: 'neutral.800', mode: 'below' },
  );
}
furniture.keyboard = {
  label: 'Teclado (face = lado de quem digita)',
  category: 'device',
  footprint: [1, 1],
  elevation: DESK_H,
  blocking: false,
  layer: 'sorted',
  faces: {
    SW: { states: { default: single(keyboard('NE'), 0.04) } },
    NE: { states: { default: single(keyboard('SW'), 0.06) } },
    SE: { states: { default: single(keyboard('SE'), 0.06) } },
  },
};

const LAMP_LEGEND = {
  o: OUT,
  k: 'neutral.800',
  K: 'neutral.900',
  y: 'primary.300*',
  Y: 'primary.200*',
  w: 'primary.100*',
  s: 'primary.500*',
  g: 'primary.400*',
};
const DESK_LAMP_ON = [
  '..oooo...',
  '.oYYYYo..',
  'oyyyyyYo.',
  'ossgggso.',
  '.o.ww.o..',
  '...ko....',
  '...ko....',
  '...ko....',
  '..okKo...',
  '.okkkKo..',
  '.ooooo...',
];
const DESK_LAMP_OFF = DESK_LAMP_ON.map((r) =>
  r.replace(/[yY]/g, 'm').replace(/[sg]/g, 'n').replace(/w/g, 'n'),
);
const LAMP_OFF_LEGEND = { ...LAMP_LEGEND, m: 'primary.600', n: 'primary.800' };

function lampSprite(rows: string[], legend: Record<string, string>, z: number): SpriteOut {
  return draw((c) => {
    const [sx, sy] = screenOf(0.5, 0.5, z);
    c.stamp(rows, legend, sx - 4, sy - rows.length + 1);
  });
}

const LAMP_POOL = (radius: number, offset: [number, number]) => [
  {
    id: 'pool',
    layer: 'pool',
    kind: 'lamp',
    offset,
    radius,
    color: 'primary.500',
    rings: [
      { r: 1, intensity: 0.14 },
      { r: 0.68, intensity: 0.24 },
      { r: 0.36, intensity: 0.36 },
    ],
  },
  {
    id: 'glow',
    layer: 'glow',
    kind: 'lamp',
    offset,
    radius: Math.round(radius * 0.55),
    color: 'primary.400',
    rings: [
      { r: 1, intensity: 0.07 },
      { r: 0.5, intensity: 0.12 },
    ],
  },
];

furniture['desk-lamp'] = {
  label: 'Abajur de mesa',
  category: 'lamp',
  footprint: [1, 1],
  elevation: DESK_H,
  blocking: false,
  layer: 'sorted',
  faces: {
    default: {
      states: {
        on: single(lampSprite(DESK_LAMP_ON, LAMP_LEGEND, DESK_H), 0.07),
        off: single(lampSprite(DESK_LAMP_OFF, LAMP_OFF_LEGEND, DESK_H), 0.07),
      },
    },
  },
  lights: LAMP_POOL(58, [0.5, 0.5]),
};

const FLOOR_LAMP_ON = [
  '..oooooo...',
  '.oYYYYYYo..',
  'oyyyyyyyYo.',
  'oyyyyyyyyo.',
  'ossgggggso.',
  '.o..ww..o..',
  '....ko.....',
  ...Array.from({ length: 22 }, () => '....ko.....'),
  '...okKo....',
  '..okkkKo...',
  '..oooooo...',
];
const FLOOR_LAMP_OFF = FLOOR_LAMP_ON.map((r) =>
  r.replace(/[yY]/g, 'm').replace(/[sg]/g, 'n').replace(/w/g, 'n'),
);
furniture['floor-lamp'] = {
  label: 'Abajur de chão (só na sala do TechLead)',
  category: 'lamp',
  footprint: [1, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: {
    default: {
      states: {
        on: single(lampSprite(FLOOR_LAMP_ON, LAMP_LEGEND, 0)),
        off: single(lampSprite(FLOOR_LAMP_OFF, LAMP_OFF_LEGEND, 0)),
      },
    },
  },
  lights: LAMP_POOL(72, [0.5, 0.5]),
};

// R29 (2026-10-29): the Video and Social Media rooms. A camera on a tripod and a ring light, same stamp style as the
// lamps (11 px wide, anchored at the middle of the tile).
const TRIPOD_CAMERA = [
  '..ooooooo..',
  '.oKKKKKKKoo',
  '.oKkkkkkKoK',
  '.oKkwwkkKoK',
  '.oKkwwkkKoo',
  '.oKkkkkYKo.',
  '.oKKKKKKKo.',
  '..ooooooo..',
  '....okKo...',
  ...Array.from({ length: 13 }, () => '....oko....'),
  '...okoko...',
  '..ok.o.ko..',
  '.ok..o..ko.',
  'ok...o...ko',
  'o....o....o',
];
const TRIPOD_LEGEND = {
  o: OUT,
  k: 'neutral.800',
  K: 'neutral.900',
  w: 'night.300',
  Y: 'primary.300*',
};
furniture['tripod-camera'] = {
  label: 'Câmera no tripé (sala de Vídeo)',
  category: 'appliance',
  footprint: [1, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: { default: { states: { default: single(lampSprite(TRIPOD_CAMERA, TRIPOD_LEGEND, 0)) } } },
};

const RING_LIGHT_ON = [
  '...ooooo...',
  '..oYYYYYo..',
  '.oYyoooyYo.',
  'oYyo...oyYo',
  'oYo.....oYo',
  'oYo.....oYo',
  'oYyo...oyYo',
  '.oYyoooyYo.',
  '..oYYYYYo..',
  '...ookoo...',
  ...Array.from({ length: 15 }, () => '....oko....'),
  '...okKko...',
  '..okkkkko..',
  '..ooooooo..',
];
const RING_LIGHT_OFF = RING_LIGHT_ON.map((r) => r.replace(/Y/g, 'm').replace(/y/g, 'n'));
furniture['ring-light'] = {
  label: 'Ring light (salas de Vídeo e Mídia Social)',
  category: 'lamp',
  footprint: [1, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: {
    default: {
      states: {
        on: single(lampSprite(RING_LIGHT_ON, LAMP_LEGEND, 0)),
        off: single(lampSprite(RING_LIGHT_OFF, LAMP_OFF_LEGEND, 0)),
      },
    },
  },
  lights: LAMP_POOL(44, [0.5, 0.5]),
};

const BOOKS = [
  'primary.500',
  'night.500',
  'primary.700',
  'neutral.300',
  'night.300',
  'primary.300',
  'neutral.500',
  'night.700',
];

function shelf(face: 'SE' | 'SW', variant: number): SpriteOut {
  const H = 42;
  const levels = [3, 14, 25, 36];
  const len = 2;
  const frame = { top: 'neutral.600', sw: 'neutral.700', se: 'neutral.800' };
  const books = (u: number, z: number): Cell => {
    if (u < 0.08 || u > len - 0.08 || z > H - 2) return face === 'SE' ? frame.se : frame.sw;
    for (const lv of levels) {
      if (z >= lv - 2 && z < lv) return face === 'SE' ? 'neutral.700' : 'neutral.600';
      if (z >= lv && z < lv + 9) {
        const slot = Math.floor(u * 14);
        const r = rnd(slot, lv, variant);
        const height = 5 + Math.floor(r * 5);
        if (r > 0.86) return 'neutral.950';
        if (z - lv >= height) return 'neutral.950';
        const color = BOOKS[Math.floor(rnd(slot, lv, variant, 2) * BOOKS.length)] ?? 'primary.500';
        if (frac(u * 14) < 0.15) return 'neutral.950';
        return color;
      }
    }
    return 'neutral.950';
  };
  return draw(
    (c) => {
      if (face === 'SE') {
        box(
          c,
          { x0: 0, y0: 0, x1: 0.42, y1: len, z0: 0, z1: H },
          { top: frame.top, sw: frame.sw, se: books },
        );
      } else {
        box(
          c,
          { x0: 0, y0: 0, x1: len, y1: 0.42, z0: 0, z1: H },
          { top: frame.top, sw: books, se: frame.se },
        );
      }
    },
    { color: OUT, mode: 'all' },
  );
}

furniture.bookshelf = {
  label: 'Estante com livros (2 tiles; face = para onde abre)',
  category: 'shelf',
  footprint: [1, 2],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: { SE: { states: { a: single(shelf('SE', 1)), b: single(shelf('SE', 2)) } } },
};
furniture['bookshelf-wide'] = {
  label: 'Estante com livros contra a parede direita',
  category: 'shelf',
  footprint: [2, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: { SW: { states: { a: single(shelf('SW', 3)), b: single(shelf('SW', 4)) } } },
};

function sofa(face: 'SW' | 'NE', piece: 'left' | 'mid' | 'right' | 'single'): StateOut {
  const C = { top: 'primary.600', sw: 'primary.700', se: 'primary.800' };
  const backC = { top: 'primary.500', sw: 'primary.700', se: 'primary.800' };
  const seat = draw(
    (c) => {
      box(
        c,
        { x0: 0, y0: 0.15, x1: 1, y1: 0.85, z0: 0, z1: 2 },
        { top: 'primary.900', sw: 'primary.950', se: 'primary.950' },
      );
      box(c, { x0: 0.02, y0: 0.15, x1: 0.98, y1: 0.85, z0: 2, z1: 6 }, C);
      const leftArm = piece === 'left' || piece === 'single';
      const rightArm = piece === 'right' || piece === 'single';
      if (leftArm) box(c, { x0: 0, y0: 0.15, x1: 0.14, y1: 0.85, z0: 2, z1: 10 }, backC);
      if (rightArm) box(c, { x0: 0.86, y0: 0.15, x1: 1, y1: 0.85, z0: 2, z1: 10 }, backC);
    },
    { color: OUT, mode: 'below' },
  );
  const back = draw(
    (c) => {
      box(
        c,
        face === 'SW'
          ? { x0: 0, y0: 0.08, x1: 1, y1: 0.3, z0: 2, z1: 16 }
          : { x0: 0, y0: 0.7, x1: 1, y1: 0.92, z0: 2, z1: 16 },
        backC,
      );
    },
    { color: OUT, mode: 'all' },
  );
  return {
    parts: {
      seat: { depthBias: -0.3, frames: [seat] },
      back: { depthBias: face === 'SW' ? -0.4 : 0.4, frames: [back] },
    },
  };
}

furniture.sofa = {
  label: 'Sofá modular (estado = peça; face = para onde se olha sentado)',
  category: 'seat',
  footprint: [1, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: {
    SW: {
      states: { left: sofa('SW', 'left'), mid: sofa('SW', 'mid'), right: sofa('SW', 'right') },
    },
    NE: {
      states: { left: sofa('NE', 'left'), mid: sofa('NE', 'mid'), right: sofa('NE', 'right') },
    },
  },
  interactions: [{ kind: 'seat', at: [0, 0], dir: 'SW' }],
};
furniture.armchair = {
  label: 'Poltrona da sala do TechLead',
  category: 'seat',
  footprint: [1, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: { SW: { states: { default: sofa('SW', 'single') } } },
  interactions: [{ kind: 'seat', at: [0, 0], dir: 'SW' }],
};

furniture['coffee-table'] = {
  label: 'Mesa de centro (visitantes)',
  category: 'table',
  footprint: [2, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: {
    default: {
      states: {
        default: single(
          draw(
            (c) => {
              for (const [x, y] of [
                [0.2, 0.25],
                [1.7, 0.25],
                [0.2, 0.65],
                [1.7, 0.65],
              ] as const) {
                box(
                  c,
                  { x0: x, y0: y, x1: x + 0.1, y1: y + 0.1, z0: 0, z1: 5 },
                  { top: 'neutral.800', sw: 'neutral.800', se: 'neutral.900' },
                );
              }
              box(
                c,
                { x0: 0.12, y0: 0.18, x1: 1.88, y1: 0.82, z0: 5, z1: 7 },
                { top: 'neutral.600', sw: 'neutral.700', se: 'neutral.800' },
              );
            },
            { color: OUT, mode: 'below' },
          ),
        ),
      },
    },
  },
};

furniture['side-table'] = {
  label: 'Mesinha lateral',
  category: 'table',
  footprint: [1, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: {
    default: {
      states: {
        default: single(
          draw(
            (c) => {
              box(
                c,
                { x0: 0.45, y0: 0.45, x1: 0.55, y1: 0.55, z0: 0, z1: DESK_H - 2 },
                { top: 'neutral.800', sw: 'neutral.800', se: 'neutral.900' },
              );
              box(
                c,
                { x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.8, z0: DESK_H - 2, z1: DESK_H },
                { top: WOOD.top, sw: WOOD.sw, se: WOOD.se },
              );
            },
            { color: OUT, mode: 'below' },
          ),
        ),
      },
    },
  },
};

// Freestanding board (RF-11): screen-aligned so the pixel text stays legible (an iso skew would break 5 px glyphs).
const BOARD_W = 74;
const BOARD_H = 44;
function board(): SpriteOut {
  return draw((c) => {
    const [cx, cy] = screenOf(1, 0.5, 0);
    const left = Math.round(cx - BOARD_W / 2);
    const top = Math.round(cy - 14 - BOARD_H);
    for (let y = 0; y < BOARD_H; y++) {
      for (let x = 0; x < BOARD_W; x++) {
        const edge = x === 0 || y === 0 || x === BOARD_W - 1 || y === BOARD_H - 1;
        const frameZ = x < 3 || y < 3 || x >= BOARD_W - 3 || y >= BOARD_H - 3;
        let col: string;
        if (edge) col = OUT;
        else if (frameZ) col = y < 2 || x < 2 ? 'primary.600' : 'primary.800';
        else if (y === 3 || x === 3) col = 'night.950';
        else col = 'night.900';
        c.set(left + x, top + y, col);
      }
    }
    // Chalk tray and legs.
    for (let x = 4; x < BOARD_W - 4; x++)
      c.set(left + x, top + BOARD_H, x % 9 === 3 ? 'neutral.200' : 'primary.800');
    for (let x = 4; x < BOARD_W - 4; x++) c.set(left + x, top + BOARD_H + 1, OUT);
    for (const lx of [6, BOARD_W - 8]) {
      for (let y = BOARD_H + 2; y < BOARD_H + 15; y++) {
        c.set(left + lx - 1, top + y, OUT);
        c.set(left + lx, top + y, 'primary.800');
        c.set(left + lx + 1, top + y, 'primary.900');
        c.set(left + lx + 2, top + y, OUT);
      }
    }
  });
}
const boardSprite = board();
furniture.board = {
  label: 'Quadro da onda e das tarefas (RF-11), de pé contra a parede',
  category: 'board',
  footprint: [2, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: { SW: { states: { default: single(boardSprite) } } },
  content: {
    // Relative to the object origin (top vertex of the footprint).
    x: boardSprite.x + 6,
    y: boardSprite.y + 6,
    width: BOARD_W - 12,
    height: 33,
    lines: 3,
    maxChars: 12,
    color: 'neutral.200',
  },
};

// ---------------------------------------------------------------------------------------------------------
// Decor: plants, cooler, coffee, mug, papers

const decor: Record<string, ObjectOut> = {};
const LEAF = {
  o: OUT,
  l: 'foliage.light',
  g: 'foliage.base',
  d: 'foliage.shade',
  D: 'foliage.deep',
  s: 'neutral.700',
};

function plant(leaves: string[], potH: number, z: number, potW = 0.2): SpriteOut {
  return draw(
    (c) => {
      box(
        c,
        { x0: 0.5 - potW, y0: 0.5 - potW, x1: 0.5 + potW, y1: 0.5 + potW, z0: z, z1: z + potH },
        {
          top: (x, y) =>
            Math.max(Math.abs(x - 0.5), Math.abs(y - 0.5)) > potW - 0.05
              ? 'primary.500'
              : 'primary.950',
          sw: (_u, zz) => (zz > z + potH - 2 ? 'primary.500' : 'primary.600'),
          se: (_u, zz) => (zz > z + potH - 2 ? 'primary.600' : 'primary.700'),
        },
      );
      const [sx, sy] = screenOf(0.5, 0.5, z + potH);
      const w = leaves[0]?.length ?? 0;
      c.stamp(leaves, LEAF, Math.round(sx - w / 2), sy - leaves.length + 3);
    },
    { color: OUT, mode: 'all' },
  );
}

const PLANT_TALL = [
  '......gl.......',
  '....lgggl..l...',
  '...gggdgg.lgl..',
  '..lgdgggggggd..',
  '.lggg.dggdgg...',
  'gggd..lgdggl...',
  'gdg..lgggdggg..',
  '.d..ggdg.gdgggl',
  '...lgdgg..dgdgg',
  '..gggdgl...dg.d',
  '.gdgg.d.....d..',
  '.dg...s........',
  '......s........',
  '.....ss........',
];
const PLANT_BUSH = [
  '....lggl....',
  '..lgggggl...',
  '.lggdgggggl.',
  'lggdggdgggg.',
  'gggggggdggdg',
  'gdggdggggdgg',
  '.dgggdggdgd.',
  '..ddgggddd..',
];
const PLANT_SMALL = ['..l.l..', '.lgggl.', 'lgdgdgl', '.dgdgd.'];

decor['plant-tall'] = {
  label: 'Planta alta',
  category: 'plant',
  footprint: [1, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: { default: { states: { default: single(plant(PLANT_TALL, 9, 0, 0.22)) } } },
};
decor['plant-bush'] = {
  label: 'Planta cheia',
  category: 'plant',
  footprint: [1, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: { default: { states: { default: single(plant(PLANT_BUSH, 7, 0, 0.2)) } } },
};
decor['plant-desk'] = {
  label: 'Suculenta de mesa',
  category: 'plant',
  footprint: [1, 1],
  elevation: DESK_H,
  blocking: false,
  layer: 'sorted',
  faces: { default: { states: { default: single(plant(PLANT_SMALL, 3, DESK_H, 0.1), 0.06) } } },
};

decor['water-cooler'] = {
  label: 'Bebedouro',
  category: 'appliance',
  footprint: [1, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: {
    default: {
      states: {
        default: single(
          draw(
            (c) => {
              box(
                c,
                { x0: 0.28, y0: 0.28, x1: 0.72, y1: 0.72, z0: 0, z1: 20 },
                {
                  top: 'neutral.300',
                  sw: (u, z) =>
                    z > 12 && z < 15 && u > 0.42 && u < 0.58 ? 'night.700' : 'neutral.400',
                  se: 'neutral.500',
                },
              );
              box(
                c,
                { x0: 0.34, y0: 0.34, x1: 0.66, y1: 0.66, z0: 20, z1: 31 },
                {
                  top: 'night.300',
                  sw: (u, z) => (u < 0.42 && z > 22 ? 'night.200' : 'night.400'),
                  se: 'night.500',
                },
              );
            },
            { color: OUT, mode: 'all' },
          ),
        ),
      },
    },
  },
};

decor['coffee-station'] = {
  label: 'Cafeteira',
  category: 'appliance',
  footprint: [1, 1],
  elevation: 0,
  blocking: true,
  layer: 'sorted',
  faces: {
    default: {
      states: {
        default: single(
          draw(
            (c) => {
              box(
                c,
                { x0: 0.12, y0: 0.18, x1: 0.88, y1: 0.82, z0: 0, z1: DESK_H + 2 },
                { top: WOOD.top, sw: WOOD.sw, se: WOOD.se },
              );
              box(
                c,
                { x0: 0.3, y0: 0.3, x1: 0.62, y1: 0.62, z0: DESK_H + 2, z1: DESK_H + 14 },
                {
                  top: 'neutral.700',
                  sw: (u, z) =>
                    z < DESK_H + 8 && z > DESK_H + 3 && u > 0.38 ? 'primary.900' : 'neutral.800',
                  se: 'neutral.900',
                },
              );
              box(
                c,
                { x0: 0.66, y0: 0.5, x1: 0.78, y1: 0.62, z0: DESK_H + 2, z1: DESK_H + 5 },
                { top: 'neutral.200', sw: 'neutral.200', se: 'neutral.300' },
              );
              const [sx, sy] = screenOf(0.48, 0.62, DESK_H + 7);
              c.set(sx, sy, 'status.error.400*');
            },
            { color: OUT, mode: 'all' },
          ),
        ),
      },
    },
  },
};

function mug(body: string, shade: string, rim: string): SpriteOut {
  return draw((c) => {
    const [sx, sy] = screenOf(0.62, 0.62, DESK_H);
    c.stamp(
      ['.ooo..', 'orrro.', 'obbbHo', 'obbsoo', '.ooo..'],
      { o: OUT, r: rim, b: body, s: shade, H: shade },
      sx - 2,
      sy - 4,
    );
  });
}
decor.mug = {
  label: 'Caneca',
  category: 'desk-item',
  footprint: [1, 1],
  elevation: DESK_H,
  blocking: false,
  layer: 'sorted',
  faces: {
    default: {
      states: { default: single(mug('neutral.200', 'neutral.400', 'primary.900'), 0.06) },
    },
  },
};
decor['mug-techlead'] = {
  label: 'Caneca do TechLead',
  category: 'desk-item',
  footprint: [1, 1],
  elevation: DESK_H,
  blocking: false,
  layer: 'sorted',
  faces: {
    default: {
      states: {
        default: single(mug('area.techlead.400', 'area.techlead.600', 'primary.900'), 0.06),
      },
    },
  },
};
decor.papers = {
  label: 'Papéis',
  category: 'desk-item',
  footprint: [1, 1],
  elevation: DESK_H,
  blocking: false,
  layer: 'sorted',
  faces: {
    default: {
      states: {
        default: single(
          draw(
            (c) => {
              topFace(c, { x0: 0.2, y0: 0.25, x1: 0.55, y1: 0.6, z0: 0, z1: DESK_H + 1 }, (x, y) =>
                frac(y * 12) < 0.25 && x > 0.26 && x < 0.48 ? 'neutral.400' : 'neutral.100',
              );
              topFace(
                c,
                { x0: 0.28, y0: 0.18, x1: 0.62, y1: 0.5, z0: 0, z1: DESK_H + 2 },
                (x, y) =>
                  frac(y * 12) < 0.25 && x > 0.33 && x < 0.55 ? 'neutral.400' : 'neutral.200',
              );
            },
            { color: 'neutral.600', mode: 'below' },
          ),
          0.05,
        ),
      },
    },
  },
};

// ---------------------------------------------------------------------------------------------------------
// Encoding: palette ids → one character per pixel with a file-level legend.

const CHARS =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!$%&*+-=?@^~<>()[]{}|/:;,_';

function encode(objects: Record<string, ObjectOut>, description: string) {
  const ids = new Set<string>();
  const visit = (o: ObjectOut) => {
    for (const face of Object.values(o.faces))
      for (const st of Object.values(face.states))
        for (const part of Object.values(st.parts))
          for (const fr of part.frames)
            for (const row of fr.cells) for (const c of row) if (c !== null) ids.add(c);
  };
  Object.values(objects).forEach(visit);
  const sorted = [...ids].sort();
  if (sorted.length > CHARS.length) throw new Error('too many colors for one object file');
  const toChar = new Map<string, string>();
  sorted.forEach((id, i) => toChar.set(id, CHARS[i] ?? '?'));
  const legend: Record<string, string> = {};
  let emissive = '';
  for (const [id, ch] of toChar) {
    legend[ch] = id.replace(/\*$/, '');
    if (id.endsWith('*')) emissive += ch;
  }
  const outObjects: Record<string, unknown> = {};
  for (const [name, o] of Object.entries(objects)) {
    const faces: Record<string, unknown> = {};
    for (const [fname, face] of Object.entries(o.faces)) {
      const states: Record<string, unknown> = {};
      for (const [sname, st] of Object.entries(face.states)) {
        const parts: Record<string, unknown> = {};
        for (const [pname, part] of Object.entries(st.parts)) {
          parts[pname] = {
            depthBias: part.depthBias,
            frames: part.frames.map((fr) => ({
              x: fr.x,
              y: fr.y,
              rows: fr.cells.map((r) =>
                r.map((c) => (c === null ? '.' : (toChar.get(c) ?? '?'))).join(''),
              ),
            })),
          };
        }
        states[sname] = { ...(st.fps !== undefined ? { fps: st.fps } : {}), parts };
      }
      faces[fname] = { states };
    }
    outObjects[name] = { ...o, faces };
  }
  return { version: 1, $description: description, legend, emissive, objects: outObjects };
}

const NOTE =
  'Gerado por scripts/pixel/gen-objects.ts (primitivas isométricas + detalhes desenhados no script); não edite à mão. Sprite: x/y = canto superior esquerdo relativo à origem do objeto (vértice de cima da pegada, no chão). emissive = caracteres que não recebem a tinta ambiente.';
await writeJson(
  pkgPath('pixel', 'objects', 'structure.json'),
  encode(structure, `Piso, tapetes, paredes, porta e janelas. ${NOTE}`),
);
await writeJson(
  pkgPath('pixel', 'objects', 'furniture.json'),
  encode(furniture, `Móveis e equipamentos. ${NOTE}`),
);
await writeJson(
  pkgPath('pixel', 'objects', 'decor.json'),
  encode(decor, `Plantas, bebedouro, cafeteira e itens de mesa. ${NOTE}`),
);
process.stdout.write(
  `objetos: ${String(Object.keys(structure).length)} estrutura, ${String(Object.keys(furniture).length)} móveis, ${String(Object.keys(decor).length)} decoração\n`,
);
