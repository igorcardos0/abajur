// Walkable grid of the office (layout.walkable): "." walkable, "#" blocked, "s" seat (destination only), "D" door.
// Pure data, built once per layout.

import type { LayoutFile } from '@escritorio/brand-assets/pixel';

export const CELL_BLOCKED = 0;
export const CELL_WALK = 1;
export const CELL_SEAT = 2;
export const CELL_DOOR = 3;
export type Cell = typeof CELL_BLOCKED | typeof CELL_WALK | typeof CELL_SEAT | typeof CELL_DOOR;

export interface Grid {
  readonly width: number;
  readonly height: number;
  /** Row-major cells (index = y * width + x). */
  readonly cells: Uint8Array;
  inside(x: number, y: number): boolean;
  /** Cell code; out of bounds = blocked. */
  cell(x: number, y: number): Cell;
  /** Can be crossed by a walking agent ("." or "D"). Seats are destinations only. */
  passable(x: number, y: number): boolean;
}

function codeOf(ch: string | undefined): Cell {
  switch (ch) {
    case '.':
      return CELL_WALK;
    case 's':
      return CELL_SEAT;
    case 'D':
      return CELL_DOOR;
    default:
      return CELL_BLOCKED;
  }
}

/** Builds a grid from rows of characters (the layout's `walkable` mask, or a test grid). */
export function gridFromRows(rows: readonly string[]): Grid {
  const height = rows.length;
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  const cells = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = rows[y] ?? '';
    for (let x = 0; x < width; x++) cells[y * width + x] = codeOf(row[x]);
  }
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height;
  const cell = (x: number, y: number): Cell =>
    inside(x, y) ? ((cells[y * width + x] ?? CELL_BLOCKED) as Cell) : CELL_BLOCKED;
  return {
    width,
    height,
    cells,
    inside,
    cell,
    passable: (x, y) => {
      const c = cell(x, y);
      return c === CELL_WALK || c === CELL_DOOR;
    },
  };
}

export function gridFromLayout(layout: LayoutFile): Grid {
  return gridFromRows(layout.walkable);
}
