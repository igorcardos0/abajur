// Tiny isometric rasterizer used by gen-objects.ts to draw the scene objects as palette-id grids.
// World: x → screen right-down (SE), y → screen left-down (SW), z up, in tiles (x, y) and px (z).
// Screen of a world point: sx = (x − y) · 16, sy = (x + y) · 8 − z (1 tile = 32 × 16 px). Pixels are sampled at
// their centers, so every edge is an exact 2:1 staircase.

export const TILE_W = 32;
export const TILE_H = 16;

export type Cell = string | null;

export class IsoCanvas {
  readonly w: number;
  readonly h: number;
  /** Screen position of the world origin (0, 0, 0) inside the canvas. */
  readonly ox: number;
  readonly oy: number;
  readonly cells: Cell[];

  constructor(w = 160, h = 160, ox = 80, oy = 96) {
    this.w = w;
    this.h = h;
    this.ox = ox;
    this.oy = oy;
    this.cells = Array.from({ length: w * h }, () => null);
  }

  get(px: number, py: number): Cell {
    const x = px + this.ox;
    const y = py + this.oy;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
    return this.cells[y * this.w + x] ?? null;
  }

  /** Sets a pixel in screen coordinates relative to the world origin. */
  set(px: number, py: number, c: Cell): void {
    const x = Math.round(px) + this.ox;
    const y = Math.round(py) + this.oy;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h)
      throw new Error(`pixel outside canvas: ${String(px)},${String(py)}`);
    this.cells[y * this.w + x] = c;
  }

  /** Iterates the screen pixels of a rectangle (relative to the origin). */
  each(x0: number, y0: number, x1: number, y1: number, fn: (px: number, py: number) => void): void {
    for (let py = Math.floor(y0); py <= Math.ceil(y1); py++) {
      for (let px = Math.floor(x0); px <= Math.ceil(x1); px++) fn(px, py);
    }
  }

  /** Stamps hand-drawn rows at a screen position; the legend maps characters to palette ids ("." = skip). */
  stamp(
    rows: readonly string[],
    legend: Readonly<Record<string, string>>,
    sx: number,
    sy: number,
  ): void {
    rows.forEach((row, y) => {
      Array.from(row).forEach((ch, x) => {
        if (ch === '.') return;
        const id = legend[ch];
        if (id === undefined) throw new Error(`stamp legend has no "${ch}"`);
        this.set(Math.round(sx) + x, Math.round(sy) + y, id === '_' ? null : id);
      });
    });
  }

  /** 1 px outline around the silhouette (4-neighborhood); `below` limits it to pixels under/beside the shape. */
  outline(color: string, mode: 'all' | 'below' = 'all'): void {
    const marks: number[] = [];
    const at = (x: number, y: number) =>
      x < 0 || y < 0 || x >= this.w || y >= this.h ? null : this.cells[y * this.w + x];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (at(x, y) !== null) continue;
        const up = at(x, y - 1) !== null;
        const side = at(x - 1, y) !== null || at(x + 1, y) !== null;
        const down = at(x, y + 1) !== null;
        if (mode === 'all' ? up || side || down : up || side) marks.push(y * this.w + x);
      }
    }
    for (const i of marks) this.cells[i] = color;
  }

  /** Trims to the opaque bounding box: rows + offset of the top-left pixel relative to the origin. */
  trim(): { x: number; y: number; rows: Cell[][] } {
    let minX = this.w;
    let minY = this.h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.cells[y * this.w + x] !== null) {
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
        }
      }
    }
    if (maxX < 0) return { x: 0, y: 0, rows: [] };
    const rows: Cell[][] = [];
    for (let y = minY; y <= maxY; y++) {
      const r: Cell[] = [];
      for (let x = minX; x <= maxX; x++) r.push(this.cells[y * this.w + x] ?? null);
      rows.push(r);
    }
    return { x: minX - this.ox, y: minY - this.oy, rows };
  }
}

export function screenOf(x: number, y: number, z = 0): [number, number] {
  return [(x - y) * 16, (x + y) * 8 - z];
}

export interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly z0: number;
  readonly z1: number;
}

/** Color of a face pixel given the world coordinates on that face (u along the face, z height). */
export type FacePaint = (u: number, z: number) => Cell;
/** Color of a top-face pixel given its world (x, y). */
export type TopPaint = (x: number, y: number) => Cell;

const EPS = 1e-9;

/** Top face (horizontal) at height z of the rectangle [x0, x1) × [y0, y1). */
export function topFace(c: IsoCanvas, b: Box, paint: TopPaint): void {
  const z = b.z1;
  const [lx] = screenOf(b.x0, b.y1, z);
  const [rx] = screenOf(b.x1, b.y0, z);
  const [, ty] = screenOf(b.x0, b.y0, z);
  const [, by] = screenOf(b.x1, b.y1, z);
  c.each(lx - 1, ty - 1, rx + 1, by + 1, (px, py) => {
    const sx = px + 0.5;
    const sy = py + 0.5 + z;
    const wx = (sy / 8 + sx / 16) / 2;
    const wy = (sy / 8 - sx / 16) / 2;
    if (wx >= b.x0 - EPS && wx < b.x1 - EPS && wy >= b.y0 - EPS && wy < b.y1 - EPS) {
      const col = paint(wx, wy);
      if (col !== null) c.set(px, py, col);
    }
  });
}

/** South-west face (plane y = y1, faces +y), u = x. */
export function swFace(c: IsoCanvas, b: Box, paint: FacePaint): void {
  const [lx, ly] = screenOf(b.x0, b.y1, b.z1);
  const [rx, ry] = screenOf(b.x1, b.y1, b.z0);
  c.each(lx - 1, ly - 1, rx + 1, ry + 1, (px, py) => {
    const sx = px + 0.5;
    const wx = sx / 16 + b.y1;
    const z = (wx + b.y1) * 8 - (py + 0.5);
    if (wx >= b.x0 - EPS && wx < b.x1 - EPS && z >= b.z0 - EPS && z < b.z1 - EPS) {
      const col = paint(wx, z);
      if (col !== null) c.set(px, py, col);
    }
  });
}

/** South-east face (plane x = x1, faces +x), u = y. */
export function seFace(c: IsoCanvas, b: Box, paint: FacePaint): void {
  const [lx, ly] = screenOf(b.x1, b.y0, b.z1);
  const [rx, ry] = screenOf(b.x1, b.y1, b.z0);
  c.each(Math.min(lx, rx) - 1, ly - 1, Math.max(lx, rx) + 1, ry + 1, (px, py) => {
    const sx = px + 0.5;
    const wy = b.x1 - sx / 16;
    const z = (b.x1 + wy) * 8 - (py + 0.5);
    if (wy >= b.y0 - EPS && wy < b.y1 - EPS && z >= b.z0 - EPS && z < b.z1 - EPS) {
      const col = paint(wy, z);
      if (col !== null) c.set(px, py, col);
    }
  });
}

/** North-west face (plane x = x0, faces −x; seen only through cutaways), u = y. */
export function nwFace(c: IsoCanvas, b: Box, paint: FacePaint): void {
  seFace(c, { ...b, x1: b.x0 }, paint);
}

/** North-east face (plane y = y0, faces −y), u = x. */
export function neFace(c: IsoCanvas, b: Box, paint: FacePaint): void {
  swFace(c, { ...b, y1: b.y0 }, paint);
}

/** Solid box with the three visible faces; colors can be flat ids or paint functions. */
export function box(
  c: IsoCanvas,
  b: Box,
  colors: { top: Cell | TopPaint; sw: Cell | FacePaint; se: Cell | FacePaint },
): void {
  const f = <T extends (...a: never[]) => Cell>(v: Cell | T): T =>
    typeof v === 'function' ? v : ((() => v) as unknown as T);
  swFace(c, b, f<FacePaint>(colors.sw));
  seFace(c, b, f<FacePaint>(colors.se));
  topFace(c, b, f<TopPaint>(colors.top));
}

/** Filled 2:1 ellipse on the floor plane (screen coordinates), used by rugs and rings. */
export function ellipse(
  c: IsoCanvas,
  cx: number,
  cy: number,
  rx: number,
  paint: (d: number) => Cell,
): void {
  const ry = rx / 2;
  c.each(cx - rx - 1, cy - ry - 1, cx + rx + 1, cy + ry + 1, (px, py) => {
    const dx = (px + 0.5 - cx) / rx;
    const dy = (py + 0.5 - cy) / ry;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d <= 1) {
      const col = paint(d);
      if (col !== null) c.set(px, py, col);
    }
  });
}
