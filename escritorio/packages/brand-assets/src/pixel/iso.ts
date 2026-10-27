// Isometric 2:1 grid math (docs/design/pixel-art.md §1). World (x, y) in tiles, z in px; screen in px at 1×.
// Tile (i, j) covers [i, i+1) × [j, j+1); its top vertex is isoToScreen(i, j) and its center isoToScreen(i+.5, j+.5).

export const TILE_WIDTH = 32;
export const TILE_HEIGHT = 16;

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}
export interface WorldPoint {
  readonly x: number;
  readonly y: number;
}

/** World → screen (1×, before the camera offset and the integer zoom). z lifts the point up. */
export function isoToScreen(x: number, y: number, z = 0): ScreenPoint {
  return { x: (x - y) * (TILE_WIDTH / 2), y: (x + y) * (TILE_HEIGHT / 2) - z };
}

/** Screen → world on the floor plane (z = 0). Inverse of isoToScreen. */
export function screenToIso(sx: number, sy: number): WorldPoint {
  const a = sx / (TILE_WIDTH / 2);
  const b = sy / (TILE_HEIGHT / 2);
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

/** Tile under a screen point (floor plane). */
export function screenToTile(sx: number, sy: number): { readonly i: number; readonly j: number } {
  const w = screenToIso(sx, sy);
  return { i: Math.floor(w.x), j: Math.floor(w.y) };
}

/** Snaps a screen coordinate to the pixel grid (the engine never draws sprites at fractional pixels). */
export function snap(v: number): number {
  return Math.round(v);
}

/**
 * Depth key of a footprint (docs/design/pixel-art.md §1.4): sum of the footprint center coordinates plus the
 * part bias. Larger = drawn later (closer to the viewer). Characters use their continuous position.
 */
export function depthKey(x: number, y: number, w = 1, h = 1, bias = 0): number {
  return x + w / 2 + (y + h / 2) + bias;
}
