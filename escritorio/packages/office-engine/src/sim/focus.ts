// Keyboard focus helpers (API.md §5): order of the accessible list and the nearest agent in a screen direction.

import type { Project } from '../internal/contracts.ts';

export type FocusDirection = 'up' | 'down' | 'left' | 'right';

/** cos(60°): the cone of ±60° around the requested direction. */
const CONE_COS = 0.5;

/**
 * Next/previous id in `order` from `current` (none: first/last). Null past the ends. Ids for which `skip` holds are
 * stepped over (API 1.2.0: the keyboard skips sleepers), but `current` itself may be one of them: from a sleeper
 * selected through the list, the step goes to the next one after it in the order.
 */
export function nextInOrder(
  order: readonly string[],
  current: string | null,
  step: 1 | -1,
  skip?: (id: string) => boolean,
): string | null {
  if (order.length === 0) return null;
  const i = current === null ? -1 : order.indexOf(current);
  let k = i < 0 ? (step === 1 ? 0 : order.length - 1) : i + step;
  for (; k >= 0 && k < order.length; k += step) {
    const id = order[k];
    if (id !== undefined && !(skip?.(id) ?? false)) return id;
  }
  return null;
}

export interface FocusPoint {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

const UNIT: Readonly<Record<FocusDirection, readonly [number, number]>> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

/**
 * Nearest point on screen (projected) inside a ±60° cone in `direction` from `originId` (world positions, then
 * `project`). Points at the same screen spot are ignored. Ties: the first in `points` (focus order).
 */
export function nearestToward(
  points: readonly FocusPoint[],
  originId: string,
  direction: FocusDirection,
  project: Project,
): string | null {
  const origin = points.find((p) => p.id === originId);
  if (!origin) return null;
  const o = project(origin.x, origin.y);
  const [ux, uy] = UNIT[direction];
  let best: string | null = null;
  let bestDist = Infinity;
  for (const p of points) {
    if (p.id === originId) continue;
    const s = project(p.x, p.y);
    const dx = s.x - o.x;
    const dy = s.y - o.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-9) continue;
    if ((dx * ux + dy * uy) / dist < CONE_COS - 1e-9) continue;
    if (dist < bestDist - 1e-9) {
      bestDist = dist;
      best = p.id;
    }
  }
  return best;
}
