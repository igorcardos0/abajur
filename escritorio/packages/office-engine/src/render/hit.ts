// Pointer hit test (pure). An agent is hit inside its sprite box grown by 4 art px (escritorio.md §4.3); when
// several boxes contain the point, the one drawn last (in front) wins.

import type { Rect } from './camera.ts';

export const HIT_MARGIN_ART = 4;

export interface HitCandidate {
  readonly id: string;
  /** Opaque sprite box, physical px. */
  readonly box: Rect;
  /** Draw order (larger = in front). */
  readonly depth: number;
}

export function grow(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by };
}

export function contains(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
}

/** Front-most candidate whose grown box contains (x, y), or null. `marginPx` = 4 art px × zoom. */
export function hitTest(
  candidates: readonly HitCandidate[],
  x: number,
  y: number,
  marginPx: number,
): string | null {
  let best: HitCandidate | null = null;
  for (const c of candidates) {
    if (!contains(grow(c.box, marginPx), x, y)) continue;
    if (best === null || c.depth > best.depth) best = c;
  }
  return best?.id ?? null;
}
