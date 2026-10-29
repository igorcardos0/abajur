import { layoutData } from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import { createPathFinder, pathSteps, type Path } from './astar.ts';
import { gridFromLayout, gridFromRows, type Grid } from './grid.ts';

const L = layoutData;

/** Reference BFS distance (4-neighborhood, seats only as destination). */
function bfs(grid: Grid, sx: number, sy: number, gx: number, gy: number): number | null {
  const dist = new Map<number, number>([[sy * grid.width + sx, 0]]);
  const q: [number, number][] = [[sx, sy]];
  // The queue grows while it is iterated (BFS): for-of visits the pushed items too.
  for (const [x, y] of q) {
    const d = dist.get(y * grid.width + x) ?? 0;
    if (x === gx && y === gy) return d;
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (!grid.inside(nx, ny)) continue;
      const k = ny * grid.width + nx;
      if (dist.has(k)) continue;
      const isGoal = nx === gx && ny === gy;
      if (!isGoal && !grid.passable(nx, ny)) continue;
      dist.set(k, d + 1);
      q.push([nx, ny]);
    }
  }
  return null;
}

function isContiguous(path: Path, grid: Grid): boolean {
  for (let i = 2; i < path.length; i += 2) {
    const d =
      Math.abs((path[i] ?? 0) - (path[i - 2] ?? 0)) +
      Math.abs((path[i + 1] ?? 0) - (path[i - 1] ?? 0));
    if (d !== 1) return false;
    const last = i === path.length - 2;
    if (!last && !grid.passable(path[i] ?? 0, path[i + 1] ?? 0)) return false;
  }
  return true;
}

describe('A*', () => {
  it('finds the shortest path around an obstacle', () => {
    const grid = gridFromRows(['....', '.##.', '....']);
    const path = createPathFinder(grid).find(0, 1, 3, 1);
    expect(path).not.toBeNull();
    if (!path) return;
    expect(pathSteps(path)).toBe(5);
    expect(path.slice(0, 2)).toEqual([0, 1]);
    expect(path.slice(-2)).toEqual([3, 1]);
    expect(isContiguous(path, grid)).toBe(true);
  });

  it('respects blocked tiles and returns null when unreachable', () => {
    const grid = gridFromRows(['..#..', '..#..', '..#..']);
    const f = createPathFinder(grid);
    expect(f.find(0, 0, 4, 0)).toBeNull();
    expect(f.find(0, 0, 2, 0)).toBeNull(); // goal is a wall
    expect(f.find(0, 0, 9, 9)).toBeNull(); // out of bounds
    expect(f.find(0, 0, 1, 2)).not.toBeNull();
  });

  it('uses seats only as destinations', () => {
    const grid = gridFromRows(['.s.', '...']);
    const f = createPathFinder(grid);
    const through = f.find(0, 0, 2, 0);
    expect(through && pathSteps(through)).toBe(4); // goes around the seat
    expect(f.find(0, 0, 1, 0)).toEqual([0, 0, 1, 0]);
    // Standing up from a seat: the start can be a seat.
    expect(f.find(1, 0, 1, 1)).toEqual([1, 0, 1, 1]);
    expect(gridFromRows(['s#', '##']).passable(0, 0)).toBe(false);
  });

  it('breaks ties deterministically (+x first, then +y, FIFO)', () => {
    const grid = gridFromRows(['...', '...', '...']);
    const a = createPathFinder(grid).find(0, 0, 2, 2);
    const b = createPathFinder(grid).find(0, 0, 2, 2);
    expect(a).toEqual([0, 0, 1, 0, 2, 0, 2, 1, 2, 2]);
    expect(b).toEqual(a);
    expect(createPathFinder(grid).find(2, 2, 0, 0)).toEqual([2, 2, 1, 2, 0, 2, 0, 1, 0, 0]);
  });

  it('caches results by (start, goal), including unreachable ones', () => {
    const grid = gridFromRows(['..#.', '..#.']);
    const f = createPathFinder(grid);
    const p1 = f.find(0, 0, 1, 1);
    expect(f.find(0, 0, 1, 1)).toBe(p1);
    expect(f.find(0, 0, 3, 0)).toBeNull();
    expect(f.find(0, 0, 3, 0)).toBeNull();
    expect(f.cacheSize).toBe(2);
    f.clearCache();
    expect(f.cacheSize).toBe(0);
  });

  describe('default layout', () => {
    const grid = gridFromLayout(L);
    const f = createPathFinder(grid);
    const door = L.door;
    const finite = (sx: number, sy: number, gx: number, gy: number): number => {
      const p = f.find(sx, sy, gx, gy);
      expect(p, `${String(sx)},${String(sy)} → ${String(gx)},${String(gy)}`).not.toBeNull();
      if (!p) return Infinity;
      expect(isContiguous(p, grid)).toBe(true);
      return pathSteps(p);
    };

    it('reaches the 41 seats (33 until R29), the delivery points and the visitor places from the door', () => {
      expect(Object.keys(L.seats)).toHaveLength(41);
      for (const s of Object.values(L.seats))
        expect(finite(door.x, door.y, s.x, s.y)).toBeLessThan(Infinity);
      for (const d of Object.values(L.deliver))
        expect(finite(door.x, door.y, d.x, d.y)).toBeLessThan(Infinity);
      for (const s of L.visitors.seats)
        expect(finite(door.x, door.y, s.x, s.y)).toBeLessThan(Infinity);
      for (const s of L.visitors.wait)
        expect(finite(door.x, door.y, s.x, s.y)).toBeLessThan(Infinity);
    });

    it('reaches every delivery point from every seat, and the door back', () => {
      for (const s of Object.values(L.seats)) {
        for (const d of Object.values(L.deliver))
          expect(finite(s.x, s.y, d.x, d.y)).toBeLessThan(Infinity);
        expect(finite(s.x, s.y, door.x, door.y)).toBeLessThan(Infinity);
      }
    });

    it('is optimal (same length as the reference BFS)', () => {
      const targets = [
        ...Object.values(L.seats),
        ...Object.values(L.deliver),
        ...L.visitors.seats,
        ...L.visitors.wait,
      ];
      for (const a of targets) {
        for (const b of targets.slice(0, 20)) {
          const p = f.find(a.x, a.y, b.x, b.y);
          const ref = bfs(grid, a.x, a.y, b.x, b.y);
          expect(p ? pathSteps(p) : null).toBe(ref);
        }
      }
    });
  });
});
