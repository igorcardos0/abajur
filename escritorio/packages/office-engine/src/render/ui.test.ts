import { describe, expect, it } from 'vitest';

import { grow, hitTest } from './hit.ts';
import { clampInto, layoutBalloons, overlaps } from './ui-layout.ts';

describe('hit test (escritorio.md §4.3)', () => {
  const a = { id: 'back', box: { x: 100, y: 100, width: 48, height: 80 }, depth: 10 };
  const b = { id: 'front', box: { x: 120, y: 120, width: 48, height: 80 }, depth: 20 };

  it('the agent in front wins where boxes overlap', () => {
    expect(hitTest([a, b], 130, 130, 0)).toBe('front');
    expect(hitTest([b, a], 130, 130, 0)).toBe('front');
    expect(hitTest([a, b], 105, 105, 0)).toBe('back');
  });

  it('the box grows by 4 art px (× zoom)', () => {
    expect(hitTest([a], 95, 150, 0)).toBeNull();
    expect(hitTest([a], 95, 150, 8)).toBe('back');
    expect(hitTest([a], 92, 150, 8)).toBe('back');
    expect(hitTest([a], 91.9, 150, 8)).toBeNull();
    expect(hitTest([a], 155, 187.5, 8)).toBe('back');
    expect(hitTest([a], 95, 150, 4)).toBeNull();
    expect(grow(a.box, 2)).toEqual({ x: 98, y: 98, width: 52, height: 84 });
  });

  it('empty floor → null', () => {
    expect(hitTest([a, b], 10, 10, 8)).toBeNull();
    expect(hitTest([], 10, 10, 8)).toBeNull();
  });
});

describe('balloon collisions (escritorio.md §7)', () => {
  const area = { x: 0, y: 0, width: 1000, height: 800 };
  const box = (id: string, x: number, y: number, priority: number, pinned = false) => ({
    id,
    rect: { x, y, width: 100, height: 30 },
    priority,
    pinned,
  });

  it('the lower priority balloon goes up one balloon height', () => {
    const out = layoutBalloons([box('low', 110, 300, 1), box('high', 100, 300, 5)], area);
    const low = out.find((p) => p.id === 'low');
    const high = out.find((p) => p.id === 'high');
    expect(high?.rect.y).toBe(300);
    expect(high?.raised).toBe(false);
    expect(low?.rect.y).toBe(270);
    expect(low?.raised).toBe(true);
  });

  it('hides it when it still collides after going up', () => {
    const out = layoutBalloons(
      [box('a', 100, 300, 9), box('b', 100, 270, 8), box('c', 120, 300, 1)],
      area,
    );
    expect(out.map((p) => p.id).sort()).toEqual(['a', 'b']);
  });

  it('a pinned balloon (selected) is never hidden nor covered', () => {
    const out = layoutBalloons([box('top', 100, 300, 100), box('sel', 100, 300, 1, true)], area);
    const sel = out.find((p) => p.id === 'sel');
    expect(sel?.rect.y).toBe(300);
    const top = out.find((p) => p.id === 'top');
    if (top && sel) expect(overlaps(top.rect, sel.rect)).toBe(false);
  });

  it('stays inside the free area and drops balloons fully off screen', () => {
    const free = { x: 0, y: 48, width: 1000, height: 752 };
    const out = layoutBalloons([box('edge', 950, 30, 1), box('off', 2000, 300, 1)], free);
    expect(out).toHaveLength(1);
    expect(out[0]?.rect).toEqual({ x: 900, y: 48, width: 100, height: 30 });
    expect(clampInto({ x: -5, y: 900, width: 10, height: 10 }, area)).toEqual({
      x: 0,
      y: 790,
      width: 10,
      height: 10,
    });
  });
});
