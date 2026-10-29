// Pointer hit test (pure). An agent is hit inside its sprite box grown by 4 art px (escritorio.md §4.3); when
// several boxes contain the point, the one drawn last (in front) wins.
//
// API 1.2.0: asleep agents are NOT interactive. `pointerTarget` is the whole pointer rule of the canvas:
//   - click / double click: the front-most AWAKE agent under the pointer, else the board, else the empty floor
//     (deselect), as if the sleepers were not there; a press over a sleeper may become a camera drag, like the floor;
//   - hover event: the front-most awake agent wins; with only sleepers under the pointer, the front-most sleeper is
//     reported with `asleep: true` (the host shows a name-only tooltip; no hover ring); null elsewhere;
//   - cursor: the hand over an awake agent and over the board (also clickable), the default everywhere else.

import type { Rect } from './camera.ts';

export const HIT_MARGIN_ART = 4;

export interface HitCandidate {
  readonly id: string;
  /** Opaque sprite box, physical px. */
  readonly box: Rect;
  /** Draw order (larger = in front). */
  readonly depth: number;
  /** API 1.2.0: asleep agents are skipped by clicks and by the cursor (default false). */
  readonly asleep?: boolean;
}

export function grow(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by };
}

export function contains(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
}

/** `contains(grow(r, by), x, y)` with the same arithmetic, without allocating the grown rect. */
export function containsGrown(r: Rect, by: number, x: number, y: number): boolean {
  const gx = r.x - by;
  const gy = r.y - by;
  return x >= gx && x < gx + (r.width + 2 * by) && y >= gy && y < gy + (r.height + 2 * by);
}

/**
 * Front-most candidate whose grown box contains (x, y), or null. `marginPx` = 4 art px × zoom. `awakeOnly` ignores
 * the asleep candidates (what a click hits).
 */
export function hitTest(
  candidates: readonly HitCandidate[],
  x: number,
  y: number,
  marginPx: number,
  awakeOnly = false,
): string | null {
  let best: HitCandidate | null = null;
  for (const c of candidates) {
    if (awakeOnly && c.asleep === true) continue;
    if (!containsGrown(c.box, marginPx, x, y)) continue;
    if (best === null || c.depth > best.depth) best = c;
  }
  return best?.id ?? null;
}

export type PointerCursor = 'pointer' | 'default';

export interface PointerTarget {
  /** Front-most awake agent under the pointer: what a click selects and a double click activates. */
  readonly agent: string | null;
  /** Agent of the `hover` event: the awake one, else the front-most sleeper; null over nobody. */
  readonly hover: string | null;
  /** The hovered agent is asleep (false when `hover` is null). */
  readonly hoverAsleep: boolean;
  /** What a click does here: select `agent`, open the board, or deselect (empty floor). */
  readonly click: 'agent' | 'board' | 'floor';
  readonly cursor: PointerCursor;
}

/** The pointer rule of the canvas (see the header). `onBoard`: the point is inside the board's box. */
export function pointerTarget(
  candidates: readonly HitCandidate[],
  x: number,
  y: number,
  marginPx: number,
  onBoard: boolean,
): PointerTarget {
  let awake: HitCandidate | null = null;
  let asleep: HitCandidate | null = null;
  for (const c of candidates) {
    if (!containsGrown(c.box, marginPx, x, y)) continue;
    if (c.asleep === true) {
      if (asleep === null || c.depth > asleep.depth) asleep = c;
    } else if (awake === null || c.depth > awake.depth) {
      awake = c;
    }
  }
  const agent = awake?.id ?? null;
  const hover = agent ?? asleep?.id ?? null;
  return {
    agent,
    hover,
    hoverAsleep: agent === null && hover !== null,
    click: agent !== null ? 'agent' : onBoard ? 'board' : 'floor',
    cursor: agent !== null || onBoard ? 'pointer' : 'default',
  };
}
