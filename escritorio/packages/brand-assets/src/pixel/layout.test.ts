// Default layout: seats, islands, door, deliveries, visitors, walkable mask, paths and depth ordering.

import { describe, expect, it } from 'vitest';
import { layoutData, recipeData } from './data.ts';
import { depthKey, isoToScreen, screenToIso } from './iso.ts';
import { composeObject, objectDef, objectParts } from './objects.ts';

const L = layoutData;
const W = L.grid.width;
const H = L.grid.height;
const cell = (x: number, y: number) => L.walkable[y]?.[x] ?? '#';
const walkable = (x: number, y: number) => cell(x, y) === '.' || cell(x, y) === 'D';

/** BFS over the 4-neighborhood; seats ("s") are only valid as destinations. */
function distances(from: readonly [number, number]): Map<string, number> {
  const dist = new Map<string, number>([[`${String(from[0])},${String(from[1])}`, 0]]);
  const queue: [number, number][] = [[from[0], from[1]]];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur) break;
    const [x, y] = cur;
    const d = dist.get(`${String(x)},${String(y)}`) ?? 0;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      const key = `${String(nx)},${String(ny)}`;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || dist.has(key)) continue;
      if (cell(nx, ny) === 's') dist.set(key, d + 1);
      else if (walkable(nx, ny)) {
        dist.set(key, d + 1);
        queue.push([nx, ny]);
      }
    }
  }
  return dist;
}

describe('default layout', () => {
  it('has 1 + 10 × 4 seats (one per team agent; 8 islands until R29, + video and social) on seat tiles, with the facing of the desks', () => {
    expect(Object.keys(L.seats).sort()).toEqual(Object.keys(recipeData.agents).sort());
    for (const [agent, s] of Object.entries(L.seats)) {
      expect(cell(s.x, s.y), agent).toBe('s');
      expect(L.objects.find((o) => o.id === s.chair)?.face, agent).toBe(s.dir);
      expect(
        L.objects.some((o) => o.id === s.crt && o.parent === s.desk),
        agent,
      ).toBe(true);
    }
    expect(Object.keys(L.islands)).toHaveLength(10);
    for (const [area, island] of Object.entries(L.islands)) {
      const members = Object.entries(recipeData.agents).filter(([, r]) => r.area === area);
      expect(members).toHaveLength(4);
      expect(recipeData.agents[island.lead]?.role).toBe('lead');
    }
  });

  it('derives the walkable mask from the blocking footprints', () => {
    const mask = Array.from({ length: H }, () => Array.from({ length: W }, () => '.'));
    for (const o of L.objects) {
      const def = objectDef(o.object);
      if (!def.blocking || o.parent !== undefined) continue;
      for (let y = o.y; y < o.y + def.footprint[1]; y++)
        for (let x = o.x; x < o.x + def.footprint[0]; x++) {
          const row = mask[y];
          if (row) row[x] = def.category === 'seat' ? 's' : '#';
        }
    }
    const doorRow = mask[L.door.y];
    if (doorRow) doorRow[L.door.x] = 'D';
    expect(mask.map((r) => r.join(''))).toEqual(L.walkable);
    expect(L.walkable).toHaveLength(H);
    for (const r of L.walkable) expect(r).toHaveLength(W);
  });

  it('reaches every seat, delivery point, visitor seat and waiting point from the door (finite paths)', () => {
    expect(cell(L.door.x, L.door.y)).toBe('D');
    const dist = distances([L.door.x, L.door.y]);
    const targets: [string, number, number][] = [
      ...Object.entries(L.seats).map(
        ([a, s]) => [`seat ${a}`, s.x, s.y] as [string, number, number],
      ),
      ...Object.entries(L.deliver).map(
        ([a, d]) => [`deliver ${a}`, d.x, d.y] as [string, number, number],
      ),
      ...L.visitors.seats.map(
        (s, i) => [`visitor seat ${String(i)}`, s.x, s.y] as [string, number, number],
      ),
      ...L.visitors.wait.map((s, i) => [`wait ${String(i)}`, s.x, s.y] as [string, number, number]),
    ];
    for (const [name, x, y] of targets) {
      const d = dist.get(`${String(x)},${String(y)}`);
      expect(d, name).toBeDefined();
      expect(Number.isFinite(d), name).toBe(true);
    }
    for (const d of Object.values(L.deliver)) expect(walkable(d.x, d.y)).toBe(true);
    for (const s of L.visitors.wait) expect(walkable(s.x, s.y)).toBe(true);
    expect(L.visitors.seats.length).toBeGreaterThanOrEqual(6);
    for (const s of L.visitors.seats) expect(cell(s.x, s.y)).toBe('s');
  });

  it('connects every desk to every other desk (each seat has a walkable neighbor in the door component)', () => {
    const dist = distances([L.door.x, L.door.y]);
    for (const [agent, s] of Object.entries(L.seats)) {
      const neighbors = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].filter(
        ([dx, dy]) =>
          dist.has(`${String(s.x + (dx ?? 0))},${String(s.y + (dy ?? 0))}`) &&
          walkable(s.x + (dx ?? 0), s.y + (dy ?? 0)),
      );
      expect(neighbors.length, agent).toBeGreaterThan(0);
    }
    // Subs deliver to their lead; leads to the TechLead.
    for (const [agent, r] of Object.entries(recipeData.agents)) {
      if (r.role === 'sub') {
        const lead =
          Object.entries(recipeData.agents).find(
            ([, x]) => x.role === 'lead' && x.area === r.area,
          )?.[0] ?? '';
        expect(L.deliver[lead], agent).toBeDefined();
      }
    }
    expect(L.deliver.techlead).toBeDefined();
  });

  it('orders by footprint center sum consistently with the separating-axis rule wherever sprites overlap', () => {
    const problems: string[] = [];
    for (const o of L.objects) {
      const def = objectDef(o.object);
      if (def.layer !== 'sorted' || o.parent !== undefined) continue;
      const [fw, fh] = def.footprint;
      const p = isoToScreen(o.x, o.y);
      for (const part of objectParts(o.object, o.face, o.state)) {
        const img = composeObject(o.object, {
          face: o.face,
          ...(o.state ? { state: o.state } : {}),
          part: part.name,
        });
        const ox0 = p.x - img.anchor.x;
        const oy0 = p.y - img.anchor.y;
        const objKey = depthKey(o.x, o.y, fw, fh, part.depthBias);
        for (let j = 0; j < H; j++) {
          for (let i = 0; i < W; i++) {
            if (!walkable(i, j)) continue;
            const c = isoToScreen(i + 0.5, j + 0.5);
            const cx0 = c.x - 12;
            const cy0 = c.y - 39;
            const overlap =
              ox0 < cx0 + 24 && cx0 < ox0 + img.width && oy0 < cy0 + 40 && cy0 < oy0 + img.height;
            if (!overlap) continue;
            const objBehind = o.x + fw <= i || o.y + fh <= j;
            const charBehind = i + 1 <= o.x || j + 1 <= o.y;
            if (objBehind === charBehind) continue; // diagonal neighbors: no defined order needed
            const charKey = i + 0.5 + j + 0.5;
            const drawnBehind = objKey < charKey;
            if (drawnBehind !== objBehind)
              problems.push(`${o.id}/${part.name} vs tile ${String(i)},${String(j)}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('sorted objects have square or ≤ 2-tile footprints (elongated ones break the center-sum order)', () => {
    for (const o of L.objects) {
      const def = objectDef(o.object);
      if (def.layer !== 'sorted') continue;
      const [w, h] = def.footprint;
      expect(w === h || Math.max(w, h) <= 2, o.object).toBe(true);
    }
  });

  it('isoToScreen and screenToIso are inverse (2:1 grid, 32 × 16 tiles)', () => {
    for (const [x, y] of [
      [0, 0],
      [3.5, 2.25],
      [27, 26],
      [10, 0],
    ] as const) {
      const s = isoToScreen(x, y);
      const w = screenToIso(s.x, s.y);
      expect(w.x).toBeCloseTo(x, 9);
      expect(w.y).toBeCloseTo(y, 9);
    }
    expect(isoToScreen(1, 0)).toEqual({ x: 16, y: 8 });
    expect(isoToScreen(0, 1)).toEqual({ x: -16, y: 8 });
  });
});
