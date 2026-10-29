// Generates pixel/layout/office-default.json: the default office (28 × 31 tiles) with the TechLead room,
// 10 islands of 4 desks (one per area: lead + 3 subs; the Video and Social Media islands, added in R29, sit in their own
// carpeted rooms at the front), the door, the visitors' area and the board.
// The walkable mask is derived from the blocking footprints (rule in docs/design/pixel-art.md §8).
// Usage: node scripts/pixel/gen-layout.ts

import { readFileSync } from 'node:fs';
import { pkgPath, writeJson } from '../lib/io.ts';

const W = 28;
const H = 31;

interface Obj {
  id: string;
  object: string;
  x: number;
  y: number;
  face: string;
  state?: string;
  parent?: string;
}
type Dir = 'NE' | 'NW' | 'SE' | 'SW';

const recipes = JSON.parse(
  readFileSync(pkgPath('pixel', 'characters', 'recipes.json'), 'utf8'),
) as {
  agents: Record<string, { area: string; role: string }>;
};
const objectsByFile = ['structure', 'furniture', 'decor'].map(
  (f) =>
    JSON.parse(readFileSync(pkgPath('pixel', 'objects', `${f}.json`), 'utf8')) as {
      objects: Record<
        string,
        { footprint: [number, number]; blocking: boolean; category: string; layer: string }
      >;
    },
);
const defs = Object.assign(
  {},
  ...objectsByFile.map((f) => f.objects),
) as (typeof objectsByFile)[number]['objects'];

const objects: Obj[] = [];
const add = (o: Obj) => {
  if (objects.some((e) => e.id === o.id)) throw new Error(`duplicate id ${o.id}`);
  if (!(o.object in defs)) throw new Error(`unknown object ${o.object}`);
  objects.push(o);
  return o.id;
};

// Floor: carpet in the TechLead room and in the Video and Social Media rooms, wood elsewhere (3 plank variants spread
// without repeating neighbors).
const TL_ROOM = { x0: 0, y0: 0, x1: 10, y1: 8 };
const VIDEO_ROOM = { x0: 15, y0: 23, x1: 21, y1: 31 };
const SOCIAL_ROOM = { x0: 22, y0: 23, x1: 28, y1: 31 };
const CARPET_ROOMS = [TL_ROOM, VIDEO_ROOM, SOCIAL_ROOM];
const floor: string[] = [];
for (let y = 0; y < H; y++) {
  let row = '';
  for (let x = 0; x < W; x++) {
    const carpet = CARPET_ROOMS.some((r) => x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1);
    row += carpet ? 't' : ('abc'[(x * 2 + y + ((x * 7 + y * 3) % 5 === 0 ? 1 : 0)) % 3] ?? 'a');
  }
  floor.push(row);
}

// Walls: windows on the right wall, door on the left wall.
const WINDOW_PAIRS: Record<number, 'moon' | 'stars'> = {
  1: 'stars',
  3: 'moon',
  13: 'stars',
  21: 'moon',
  25: 'stars',
};
const WINDOWS: Record<number, string> = {};
for (const [x, v] of Object.entries(WINDOW_PAIRS)) {
  WINDOWS[Number(x)] = `${v}-left`;
  WINDOWS[Number(x) + 1] = `${v}-right`;
}
const DOOR_Y = 23;
const left = Array.from({ length: H }, (_, y) =>
  y === DOOR_Y ? 'door:closed' : y === H - 1 ? 'wall-left:end' : 'wall-left:plain',
);
const right = Array.from({ length: W }, (_, x) =>
  WINDOWS[x] !== undefined
    ? `wall-right-window:${WINDOWS[x]}`
    : x === W - 1
      ? 'wall-right:end'
      : 'wall-right:plain',
);

// TechLead room.
add({ id: 'rug-tl', object: 'rug-techlead', x: 2, y: 2, face: 'default' });
const tlDesk = add({ id: 'desk-techlead', object: 'desk-techlead', x: 3, y: 3, face: 'SW' });
add({ id: 'chair-techlead', object: 'chair', x: 4, y: 2, face: 'SW' });
add({ id: 'crt-techlead', object: 'crt', x: 4, y: 3, face: 'NE', state: 'code', parent: tlDesk });
add({ id: 'keyboard-techlead', object: 'keyboard', x: 4, y: 3, face: 'SW', parent: tlDesk });
add({
  id: 'lamp-techlead',
  object: 'desk-lamp',
  x: 3,
  y: 3,
  face: 'default',
  state: 'on',
  parent: tlDesk,
});
add({ id: 'mug-techlead', object: 'mug-techlead', x: 4, y: 4, face: 'default', parent: tlDesk });
add({ id: 'papers-techlead', object: 'papers', x: 3, y: 4, face: 'default', parent: tlDesk });
add({ id: 'shelf-tl-left', object: 'bookshelf', x: 0, y: 1, face: 'SE', state: 'a' });
add({ id: 'shelf-tl-right', object: 'bookshelf-wide', x: 5, y: 0, face: 'SW', state: 'b' });
add({ id: 'floor-lamp-techlead', object: 'floor-lamp', x: 8, y: 0, face: 'default', state: 'on' });
add({ id: 'armchair-techlead', object: 'armchair', x: 8, y: 1, face: 'SW' });
add({ id: 'plant-tl-1', object: 'plant-bush', x: 7, y: 0, face: 'default' });
add({ id: 'plant-tl-2', object: 'plant-tall', x: 0, y: 6, face: 'default' });
add({ id: 'plant-tl-3', object: 'plant-tall', x: 9, y: 6, face: 'default' });

// Back area along the right wall.
const board = add({ id: 'board', object: 'board', x: 10, y: 0, face: 'SW' });
add({ id: 'shelf-back-1', object: 'bookshelf-wide', x: 16, y: 0, face: 'SW', state: 'a' });
add({ id: 'cooler', object: 'water-cooler', x: 18, y: 0, face: 'default' });
add({ id: 'coffee', object: 'coffee-station', x: 19, y: 0, face: 'default' });
add({ id: 'plant-back-1', object: 'plant-tall', x: 20, y: 0, face: 'default' });
add({ id: 'shelf-back-2', object: 'bookshelf-wide', x: 23, y: 0, face: 'SW', state: 'b' });
add({ id: 'plant-back-2', object: 'plant-bush', x: 27, y: 0, face: 'default' });
add({ id: 'plant-back-3', object: 'plant-bush', x: 12, y: 0, face: 'default' });

// Left wall of the office.
add({ id: 'plant-left-1', object: 'plant-tall', x: 0, y: 9, face: 'default' });
add({ id: 'shelf-left', object: 'bookshelf', x: 0, y: 14, face: 'SE', state: 'b' });
add({ id: 'plant-left-2', object: 'plant-bush', x: 0, y: 19, face: 'default' });
add({ id: 'coffee-left', object: 'water-cooler', x: 0, y: 25, face: 'default' });
add({ id: 'plant-left-3', object: 'plant-tall', x: 0, y: 26, face: 'default' });

// Aisle decoration.
add({ id: 'plant-aisle-1', object: 'plant-bush', x: 7, y: 15, face: 'default' });
add({ id: 'plant-aisle-2', object: 'plant-tall', x: 14, y: 15, face: 'default' });
add({ id: 'plant-aisle-3', object: 'plant-bush', x: 21, y: 15, face: 'default' });
add({ id: 'plant-aisle-4', object: 'plant-tall', x: 21, y: 8, face: 'default' });
add({ id: 'plant-aisle-5', object: 'plant-bush', x: 13, y: 22, face: 'default' });
add({ id: 'plant-aisle-6', object: 'plant-tall', x: 21, y: 21, face: 'default' });

// Front decoration.
add({ id: 'plant-front-1', object: 'plant-bush', x: 27, y: 23, face: 'default' });
add({ id: 'plant-front-2', object: 'plant-tall', x: 15, y: 23, face: 'default' });
add({ id: 'plant-front-3', object: 'plant-bush', x: 27, y: 13, face: 'default' });
add({ id: 'plant-front-4', object: 'plant-tall', x: 12, y: 30, face: 'default' });
add({ id: 'plant-front-5', object: 'plant-bush', x: 8, y: 29, face: 'default' });

// Video room (R29): two cameras on tripods and a studio light pointed at the island.
add({ id: 'camera-video-1', object: 'tripod-camera', x: 16, y: 29, face: 'default' });
add({ id: 'camera-video-2', object: 'tripod-camera', x: 19, y: 29, face: 'default' });
add({ id: 'light-video', object: 'ring-light', x: 20, y: 24, face: 'default', state: 'on' });
add({ id: 'shelf-video', object: 'bookshelf', x: 15, y: 27, face: 'SE', state: 'a' });

// Social Media room (R29): ring lights for the photos, a plant and a shelf of props.
add({ id: 'light-social-1', object: 'ring-light', x: 23, y: 29, face: 'default', state: 'on' });
add({ id: 'light-social-2', object: 'ring-light', x: 26, y: 29, face: 'default', state: 'on' });
add({ id: 'plant-social', object: 'plant-bush', x: 22, y: 30, face: 'default' });
add({ id: 'shelf-social', object: 'bookshelf', x: 22, y: 26, face: 'SE', state: 'b' });

// Islands: one per area, lead + 3 subs.
const AREAS_ROW1 = ['frontend', 'backend', 'dados', 'infra'];
const AREAS_ROW2 = ['design', 'qa', 'seguranca', 'mobile'];
// Row 3 (R29): the Video and Social Media rooms, under the 3rd and 4th columns (the visitors' area keeps the 1st two).
const AREAS_ROW3 = ['', '', 'video', 'social'];
const ISLAND_X = [2, 9, 16, 23];
const ISLAND_Y = [10, 17, 24];
const seats: Record<string, unknown> = {};
const deliver: Record<string, { x: number; y: number; dir: Dir }> = {};
const islands: Record<string, { x: number; y: number; lead: string }> = {};

const team = Object.entries(recipes.agents);
for (const [row, areas] of [AREAS_ROW1, AREAS_ROW2, AREAS_ROW3].entries()) {
  for (const [col, area] of areas.entries()) {
    if (area === '') continue;
    const ix = ISLAND_X[col] ?? 0;
    const iy = ISLAND_Y[row] ?? 0;
    const members = team.filter(([, r]) => r.area === area);
    const lead = members.find(([, r]) => r.role === 'lead')?.[0];
    const subs = members.filter(([, r]) => r.role === 'sub').map(([n]) => n);
    if (lead === undefined || subs.length !== 3)
      throw new Error(`area ${area} needs 1 lead + 3 subs`);
    islands[area] = { x: ix, y: iy, lead };
    // Desk slots: [desk x, desk y, face, seat x, seat y, seat dir, monitor x, side x, side item]
    const slots = [
      {
        k: 'a',
        dx: 0,
        dy: 1,
        face: 'SW',
        sx: 1,
        sy: 0,
        dir: 'SW' as Dir,
        mx: 1,
        side: 0,
        item: 'desk-lamp',
      },
      {
        k: 'b',
        dx: 2,
        dy: 1,
        face: 'SW',
        sx: 3,
        sy: 0,
        dir: 'SW' as Dir,
        mx: 3,
        side: 2,
        item: 'mug',
      },
      {
        k: 'c',
        dx: 0,
        dy: 2,
        face: 'NE',
        sx: 0,
        sy: 3,
        dir: 'NE' as Dir,
        mx: 0,
        side: 1,
        item: 'papers',
      },
      {
        k: 'd',
        dx: 2,
        dy: 2,
        face: 'NE',
        sx: 2,
        sy: 3,
        dir: 'NE' as Dir,
        mx: 2,
        side: 3,
        item: 'desk-lamp',
      },
    ];
    const people = [lead, ...subs];
    slots.forEach((s, i) => {
      const agent = people[i] ?? '';
      const desk = add({
        id: `desk-${area}-${s.k}`,
        object: 'desk',
        x: ix + s.dx,
        y: iy + s.dy,
        face: s.face,
      });
      const chair = add({
        id: `chair-${area}-${s.k}`,
        object: 'chair',
        x: ix + s.sx,
        y: iy + s.sy,
        face: s.dir,
      });
      const screenFace = s.face === 'SW' ? 'NE' : 'SW';
      const crt = add({
        id: `crt-${area}-${s.k}`,
        object: 'crt',
        x: ix + s.mx,
        y: iy + s.dy,
        face: screenFace,
        state: 'code',
        parent: desk,
      });
      add({
        id: `keyboard-${area}-${s.k}`,
        object: 'keyboard',
        x: ix + s.mx,
        y: iy + s.dy,
        face: s.dir,
        parent: desk,
      });
      add({
        id: `${s.item}-${area}-${s.k}`,
        object: s.item,
        x: ix + s.side,
        y: iy + s.dy,
        face: 'default',
        ...(s.item === 'desk-lamp' ? { state: 'on' } : {}),
        parent: desk,
      });
      seats[agent] = { x: ix + s.sx, y: iy + s.sy, dir: s.dir, chair, desk, crt };
    });
    // Subs deliver to their lead from the tile west of the lead's chair; leads deliver to the TechLead.
    deliver[lead] = { x: ix, y: iy, dir: 'SE' };
  }
}
seats.techlead = {
  x: 4,
  y: 2,
  dir: 'SW',
  chair: 'chair-techlead',
  desk: 'desk-techlead',
  crt: 'crt-techlead',
};
deliver.techlead = { x: 6, y: 2, dir: 'NW' };

// Visitors' area by the door.
add({ id: 'rug-visitors', object: 'rug-visitors', x: 2, y: 22, face: 'default' });
const visitorSeats: { x: number; y: number; dir: Dir }[] = [];
(['left', 'mid', 'right'] as const).forEach((piece, i) => {
  add({ id: `sofa-sw-${piece}`, object: 'sofa', x: 3 + i, y: 22, face: 'SW', state: piece });
  visitorSeats.push({ x: 3 + i, y: 22, dir: 'SW' });
});
add({ id: 'coffee-table', object: 'coffee-table', x: 4, y: 23, face: 'default' });
(['left', 'mid', 'right'] as const).forEach((piece, i) => {
  add({ id: `sofa-ne-${piece}`, object: 'sofa', x: 3 + i, y: 24, face: 'NE', state: piece });
  visitorSeats.push({ x: 3 + i, y: 24, dir: 'NE' });
});
const sideTable = add({
  id: 'side-table-visitors',
  object: 'side-table',
  x: 6,
  y: 23,
  face: 'default',
});
add({
  id: 'lamp-visitors',
  object: 'desk-lamp',
  x: 6,
  y: 23,
  face: 'default',
  state: 'on',
  parent: sideTable,
});
const waitPoints: { x: number; y: number; dir: Dir }[] = [
  { x: 7, y: 22, dir: 'SW' },
  { x: 7, y: 24, dir: 'SW' },
  { x: 8, y: 23, dir: 'SW' },
  { x: 8, y: 25, dir: 'NW' },
  { x: 6, y: 25, dir: 'NW' },
  { x: 3, y: 26, dir: 'NE' },
];

// Walkable mask: '.' walkable, '#' blocked, 's' seat (destination only), 'D' door.
const mask = Array.from({ length: H }, () => Array.from({ length: W }, () => '.'));
for (const o of objects) {
  const def = defs[o.object];
  if (!def?.blocking || o.parent !== undefined) continue;
  const [fw, fh] = def.footprint;
  for (let y = o.y; y < o.y + fh; y++) {
    for (let x = o.x; x < o.x + fw; x++) {
      const row = mask[y];
      if (!row || x >= W) throw new Error(`${o.id} outside the grid`);
      if (row[x] !== '.')
        throw new Error(`${o.id} overlaps another blocking footprint at ${String(x)},${String(y)}`);
      row[x] = def.category === 'seat' ? 's' : '#';
    }
  }
}
const doorRow = mask[DOOR_Y];
if (doorRow) doorRow[0] = 'D';

await writeJson(pkgPath('pixel', 'layout', 'office-default.json'), {
  version: 1,
  $description:
    'Layout padrão do escritório (gerado por scripts/pixel/gen-layout.ts). x = coluna (cresce para SE), y = linha (cresce para SW). floor: um caractere por tile (floorLegend → objeto:estado). walls.left[y] = segmento da parede esquerda (x = 0) na linha y; walls.right[x] = segmento da parede direita (y = 0). objects: posição = tile do canto mínimo da pegada; parent = desenhado logo depois do pai, na ordem da lista. walkable: "." andável, "#" bloqueado, "s" assento (só como destino), "D" porta.',
  grid: { width: W, height: H },
  floorLegend: { a: 'floor-wood:a', b: 'floor-wood:b', c: 'floor-wood:c', t: 'floor-carpet:a' },
  floor,
  walls: { left, right, corner: 'wall-corner:plain' },
  objects,
  seats,
  deliver,
  door: {
    x: 0,
    y: DOOR_Y,
    dir: 'SE',
    outside: [-1, DOOR_Y],
    object: `walls.left[${String(DOOR_Y)}]`,
  },
  visitors: { seats: visitorSeats, wait: waitPoints },
  board,
  islands,
  walkable: mask.map((r) => r.join('')),
});
process.stdout.write(
  `layout: ${String(objects.length)} objetos, ${String(Object.keys(seats).length)} assentos do time\n`,
);
