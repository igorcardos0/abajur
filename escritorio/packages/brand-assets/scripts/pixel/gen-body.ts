// Flattens pixel/characters/body-parts.json into pixel/characters/body.json: one full 24 × 40 slot grid per pose,
// plus the anchors the compositor needs (head, neck, back, held item). Arms are rasterized from their strokes
// (shoulder → elbow → hand), 2 px thick, so a new pose is a few numbers instead of a new drawing.
// Draw order inside a pose: far arm → legs → torso → near arm → hands.
// Usage: node scripts/pixel/gen-body.ts

import { readFileSync } from 'node:fs';
import { pkgPath, writeJson } from '../lib/io.ts';

type Pt = readonly [number, number];
interface PoseSrc {
  dy?: number;
  legs: readonly [string, number, number];
  torso: Pt;
  head: Pt;
  eyes?: 'open' | 'closed';
  item?: readonly [string, number, number, 'over' | 'under'];
  arms: { near: readonly [Pt, Pt, Pt]; far: readonly [Pt, Pt, Pt] };
}
interface PartsSrc {
  frame: { width: number; height: number; anchor: Pt };
  legend: Record<string, string>;
  torsos: Record<'SE' | 'NE', { neck: Pt; back: Pt; rows: string[] }>;
  legs: Record<string, string[]>;
  poses: Record<'SE' | 'NE', Record<string, PoseSrc>>;
}

const src = JSON.parse(
  readFileSync(pkgPath('pixel', 'characters', 'body-parts.json'), 'utf8'),
) as PartsSrc;
const W = src.frame.width;
const H = src.frame.height;

function blank(): string[][] {
  return Array.from({ length: H }, () => Array.from({ length: W }, () => '.'));
}

function put(g: string[][], x: number, y: number, ch: string): void {
  if (x < 0 || y < 0 || x >= W || y >= H)
    throw new Error(`pixel out of frame at ${String(x)},${String(y)}`);
  const row = g[y];
  if (row) row[x] = ch;
}

function stamp(g: string[][], rows: readonly string[], ox: number, oy: number): void {
  rows.forEach((row, y) => {
    Array.from(row).forEach((ch, x) => {
      if (ch !== '.') put(g, ox + x, oy + y, ch);
    });
  });
}

function line(a: Pt, b: Pt): Pt[] {
  const out: Pt[] = [];
  let [x0, y0] = a;
  const [x1, y1] = b;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    out.push([x0, y0]);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
  return out;
}

function stroke(g: string[][], a: Pt, b: Pt, main: string, shade: string): void {
  const vertical = Math.abs(b[1] - a[1]) >= Math.abs(b[0] - a[0]);
  for (const [x, y] of line(a, b)) {
    put(g, x, y, main);
    if (vertical) put(g, x + 1, y, shade);
    else put(g, x, y + 1, shade);
  }
}

function arm(g: string[][], pts: readonly [Pt, Pt, Pt], near: boolean, dy: number): void {
  const [s, e, h] = pts.map(([x, y]) => [x, y + dy] as const) as unknown as [Pt, Pt, Pt];
  stroke(g, s, e, near ? 'a' : 'A', 'A');
  stroke(g, e, h, near ? 'u' : 'U', 'U');
}

function hand(g: string[][], h: Pt, dy: number): void {
  const [x, y] = [h[0], h[1] + dy];
  put(g, x, y, 'g');
  put(g, x + 1, y, 'g');
  put(g, x, y + 1, 'g');
  put(g, x + 1, y + 1, 'g');
}

const out: Record<string, Record<string, unknown>> = { SE: {}, NE: {} };
for (const dir of ['SE', 'NE'] as const) {
  const torso = src.torsos[dir];
  for (const [name, pose] of Object.entries(src.poses[dir])) {
    const dy = pose.dy ?? 0;
    const g = blank();
    arm(g, pose.arms.far, false, dy);
    const legs = src.legs[pose.legs[0]];
    if (!legs) throw new Error(`${dir}/${name}: unknown legs ${pose.legs[0]}`);
    stamp(g, legs, pose.legs[1], pose.legs[2] + dy);
    stamp(g, torso.rows, pose.torso[0], pose.torso[1] + dy);
    arm(g, pose.arms.near, true, dy);
    hand(g, pose.arms.far[2], dy);
    hand(g, pose.arms.near[2], dy);
    const entry: Record<string, unknown> = {
      head: [pose.head[0], pose.head[1] + dy],
      view: dir === 'SE' ? 'front' : 'back',
      eyes: pose.eyes ?? 'open',
      neck: [pose.torso[0] + torso.neck[0], pose.torso[1] + torso.neck[1] + dy],
      back: [pose.torso[0] + torso.back[0], pose.torso[1] + torso.back[1] + dy],
    };
    if (pose.item) {
      entry.item = [pose.item[1], pose.item[2] + dy];
      entry.itemLayer = pose.item[3];
    }
    entry.rows = g.map((r) => r.join(''));
    out[dir] ??= {};
    out[dir][name] = entry;
  }
}

await writeJson(pkgPath('pixel', 'characters', 'body.json'), {
  version: 1,
  $description:
    'Quadros do corpo achatados (gerado por scripts/pixel/gen-body.ts a partir de body-parts.json; não edite à mão). Cada pose é um grid 24 × 40 de slots + âncoras: head = canto superior esquerdo da cabeça 12 × 12, neck = ponto do pescoço (gravata, lenço), back = ponto das costas (mochila), item = canto do item na mão.',
  frame: src.frame,
  legend: src.legend,
  poses: out,
});
process.stdout.write(
  `body.json: ${String(Object.keys(out.SE ?? {}).length)} poses SE + ${String(Object.keys(out.NE ?? {}).length)} poses NE\n`,
);
