// Screen-space layout of the scene UI (pure). Balloon collisions (escritorio.md §7): in priority order, a balloon
// that overlaps one already placed goes up one balloon height; if it still collides it is hidden. A pinned balloon
// (selected agent) is placed first and never hidden or covered. Every balloon stays inside the free area (canvas
// minus insets).

import type { Rect } from './camera.ts';

export interface BalloonBox {
  readonly id: string;
  /** Sprite rect at its natural place (tail tip above the head), physical px. */
  readonly rect: Rect;
  readonly priority: number;
  readonly pinned: boolean;
}

export interface PlacedBalloon {
  readonly id: string;
  readonly rect: Rect;
  /** Moved up one balloon height because of a collision. */
  readonly raised: boolean;
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Shifts a rect inside an area (a rect larger than the area sticks to its top-left). */
export function clampInto(r: Rect, area: Rect): Rect {
  const x = Math.max(area.x, Math.min(area.x + area.width - r.width, r.x));
  const y = Math.max(area.y, Math.min(area.y + area.height - r.height, r.y));
  return { x: Math.round(x), y: Math.round(y), width: r.width, height: r.height };
}

/**
 * Resolves the balloons of a frame. Returns the visible ones (input order is irrelevant; ties in priority keep the
 * input order). Rects that do not intersect `area` at all are dropped (agent off screen).
 */
export function layoutBalloons(boxes: readonly BalloonBox[], area: Rect): PlacedBalloon[] {
  const order = boxes
    .map((b, i) => ({ b, i }))
    .sort(
      (p, q) => Number(q.b.pinned) - Number(p.b.pinned) || q.b.priority - p.b.priority || p.i - q.i,
    );
  const placed: PlacedBalloon[] = [];
  const hits = (r: Rect) => placed.some((p) => overlaps(p.rect, r));
  for (const { b } of order) {
    if (!overlaps(b.rect, area)) continue;
    const first = clampInto(b.rect, area);
    if (b.pinned || !hits(first)) {
      placed.push({ id: b.id, rect: first, raised: false });
      continue;
    }
    const up = clampInto({ ...b.rect, y: b.rect.y - b.rect.height }, area);
    if (!hits(up)) placed.push({ id: b.id, rect: up, raised: true });
  }
  return placed;
}
