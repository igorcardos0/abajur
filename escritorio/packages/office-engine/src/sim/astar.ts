// A* on the walkable grid: 4-neighborhood, Manhattan heuristic, deterministic tie-breaking.
//
// - Intermediate tiles must be passable ("." or "D"); the start can be any in-bounds tile (an agent standing up
//   from a seat) and the goal can be passable or a seat ("s").
// - Ties: lower f, then lower h (closer to the goal), then insertion order (FIFO). Neighbors are always expanded in
//   the fixed order +x (SE), +y (SW), −x (NW), −y (NE). Same grid + same query = same path, always.
// - Paths are flat tile coordinates [x0, y0, x1, y1, …] from the start to the goal (both included); the walking
//   code moves between tile centers (i + 0.5, j + 0.5).
// - Results (including "unreachable") are cached by (start, goal); the scratch buffers are reused between searches.

import type { Grid } from './grid.ts';
import { CELL_SEAT } from './grid.ts';

/** Flat tile coordinates [x0, y0, x1, y1, …]. */
export type Path = readonly number[];

export interface PathFinder {
  /** Shortest path from (sx, sy) to (gx, gy), or null when unreachable / invalid. Cached; do not mutate. */
  find(sx: number, sy: number, gx: number, gy: number): Path | null;
  clearCache(): void;
  readonly cacheSize: number;
}

/** Fixed neighbor order (dx, dy): +x, +y, −x, −y. */
const NEIGHBORS = [1, 0, 0, 1, -1, 0, 0, -1] as const;

/** Number of steps (tiles walked) of a path. */
export function pathSteps(path: Path): number {
  return Math.max(0, path.length / 2 - 1);
}

export function createPathFinder(grid: Grid, cacheLimit = 8192): PathFinder {
  const { width, height } = grid;
  const n = width * height;
  const g = new Int32Array(n);
  const parent = new Int32Array(n);
  const seen = new Uint32Array(n); // generation stamp: g/parent valid for this search
  const closed = new Uint32Array(n);
  let generation = 0;

  // Binary heap of (f, h, seq, node) in parallel arrays (lazy deletion).
  let heapF: number[] = [];
  let heapH: number[] = [];
  let heapS: number[] = [];
  let heapN: number[] = [];
  let size = 0;

  const less = (a: number, b: number): boolean => {
    const fa = heapF[a] ?? 0;
    const fb = heapF[b] ?? 0;
    if (fa !== fb) return fa < fb;
    const ha = heapH[a] ?? 0;
    const hb = heapH[b] ?? 0;
    if (ha !== hb) return ha < hb;
    return (heapS[a] ?? 0) < (heapS[b] ?? 0);
  };
  const swap = (a: number, b: number): void => {
    const f = heapF[a] ?? 0;
    const h = heapH[a] ?? 0;
    const s = heapS[a] ?? 0;
    const v = heapN[a] ?? 0;
    heapF[a] = heapF[b] ?? 0;
    heapH[a] = heapH[b] ?? 0;
    heapS[a] = heapS[b] ?? 0;
    heapN[a] = heapN[b] ?? 0;
    heapF[b] = f;
    heapH[b] = h;
    heapS[b] = s;
    heapN[b] = v;
  };
  const push = (f: number, h: number, s: number, node: number): void => {
    let i = size++;
    heapF[i] = f;
    heapH[i] = h;
    heapS[i] = s;
    heapN[i] = node;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!less(i, p)) break;
      swap(i, p);
      i = p;
    }
  };
  const pop = (): number => {
    const top = heapN[0] ?? -1;
    size--;
    if (size > 0) {
      swap(0, size);
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < size && less(l, m)) m = l;
        if (r < size && less(r, m)) m = r;
        if (m === i) break;
        swap(i, m);
        i = m;
      }
    }
    return top;
  };

  const cache = new Map<number, Path | null>();

  function search(sx: number, sy: number, gx: number, gy: number): Path | null {
    if (!grid.inside(sx, sy) || !grid.inside(gx, gy)) return null;
    if (!grid.passable(gx, gy) && grid.cell(gx, gy) !== CELL_SEAT) return null;
    if (sx === gx && sy === gy) return [sx, sy];
    generation++;
    if (generation === 0xffffffff) {
      seen.fill(0);
      closed.fill(0);
      generation = 1;
    }
    size = 0;
    if (heapF.length > 4 * n) {
      heapF = [];
      heapH = [];
      heapS = [];
      heapN = [];
    }
    let seq = 0;
    const start = sy * width + sx;
    const goal = gy * width + gx;
    g[start] = 0;
    parent[start] = -1;
    seen[start] = generation;
    const h0 = Math.abs(gx - sx) + Math.abs(gy - sy);
    push(h0, h0, seq++, start);
    while (size > 0) {
      const cur = pop();
      if (closed[cur] === generation) continue;
      closed[cur] = generation;
      if (cur === goal) break;
      const cx = cur % width;
      const cy = (cur - cx) / width;
      const cg = g[cur] ?? 0;
      for (let k = 0; k < 8; k += 2) {
        const nx = cx + (NEIGHBORS[k] ?? 0);
        const ny = cy + (NEIGHBORS[k + 1] ?? 0);
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const ni = ny * width + nx;
        if (ni !== goal && !grid.passable(nx, ny)) continue;
        if (closed[ni] === generation) continue;
        const ng = cg + 1;
        if (seen[ni] === generation && (g[ni] ?? 0) <= ng) continue;
        seen[ni] = generation;
        g[ni] = ng;
        parent[ni] = cur;
        const h = Math.abs(gx - nx) + Math.abs(gy - ny);
        push(ng + h, h, seq++, ni);
      }
    }
    if (closed[goal] !== generation) return null;
    const steps = g[goal] ?? 0;
    const out = new Array<number>(2 * (steps + 1));
    let node = goal;
    for (let i = steps; i >= 0; i--) {
      const x = node % width;
      out[2 * i] = x;
      out[2 * i + 1] = (node - x) / width;
      node = parent[node] ?? -1;
    }
    return out;
  }

  return {
    find(sx, sy, gx, gy) {
      if (!grid.inside(sx, sy) || !grid.inside(gx, gy)) return null;
      const key = (sy * width + sx) * n + (gy * width + gx);
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const path = search(sx, sy, gx, gy);
      if (cache.size >= cacheLimit) cache.clear();
      cache.set(key, path);
      return path;
    },
    clearCache() {
      cache.clear();
    },
    get cacheSize() {
      return cache.size;
    },
  };
}
