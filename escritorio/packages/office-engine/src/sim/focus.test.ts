import { isoToScreen, layoutData } from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import type { Project } from '../internal/contracts.ts';
import { nearestToward, nextInOrder } from './focus.ts';
import { newSim, stateOf, team, visitor } from './test-utils.ts';

const project: Project = (x, y) => isoToScreen(x, y);

describe('focus helpers', () => {
  it('walks the order and returns null past the ends', () => {
    const order = ['a', 'b', 'c'];
    expect(nextInOrder(order, null, 1)).toBe('a');
    expect(nextInOrder(order, null, -1)).toBe('c');
    expect(nextInOrder(order, 'a', 1)).toBe('b');
    expect(nextInOrder(order, 'c', 1)).toBeNull();
    expect(nextInOrder(order, 'a', -1)).toBeNull();
    expect(nextInOrder([], null, 1)).toBeNull();
  });

  it('picks the nearest point on screen inside a ±60° cone', () => {
    const id: Project = (x, y) => ({ x, y });
    const pts = [
      { id: 'o', x: 0, y: 0 },
      { id: 'right-far', x: 10, y: 0 },
      { id: 'right-near', x: 4, y: 2 },
      { id: 'diag', x: 3, y: 6 }, // 63° below the right axis: outside the right cone
      { id: 'up', x: 0, y: -5 },
    ];
    expect(nearestToward(pts, 'o', 'right', id)).toBe('right-near');
    expect(nearestToward(pts, 'o', 'down', id)).toBe('diag');
    expect(nearestToward(pts, 'o', 'up', id)).toBe('up');
    expect(nearestToward(pts, 'o', 'left', id)).toBeNull();
  });
});

describe('focus through the simulation', () => {
  it('orders the drawn agents like state.agents and moves with nextInOrder', () => {
    const sim = newSim();
    sim.update(
      stateOf([
        team('lead-qa'),
        visitor('v1'),
        team('techlead'),
        team('qa-unit-integracao', { presence: 'gone' }),
      ]),
      { instant: true },
    );
    expect(sim.focusOrder()).toEqual(['lead-qa', 'v1', 'techlead']);
    expect(sim.nextInOrder(1)).toBe('lead-qa');
    expect(sim.nextInOrder(-1)).toBe('techlead');
    sim.select('v1');
    expect(sim.nextInOrder(1)).toBe('techlead');
    expect(sim.nextInOrder(-1)).toBe('lead-qa');
    sim.select('techlead');
    expect(sim.nextInOrder(1)).toBeNull();
    expect(sim.getSelection()).toBe('techlead'); // helpers do not select
    // The selected agent leaves: selection becomes null.
    sim.update(stateOf([team('lead-qa'), visitor('v1')]), { instant: true });
    expect(sim.getSelection()).toBeNull();
    expect(sim.positionOf('techlead')).toBeNull();
    expect(sim.positionOf('lead-qa')).toEqual({
      x: (layoutData.seats['lead-qa']?.x ?? 0) + 0.5,
      y: (layoutData.seats['lead-qa']?.y ?? 0) + 0.5,
    });
  });

  it('finds the nearest agent toward a screen direction from the selection', () => {
    const sim = newSim();
    // frontend island: lead (3,10) SW-facing, frontend-ui (5,10); backend lead (10,10).
    sim.update(
      stateOf([team('lead-frontend'), team('frontend-ui'), team('lead-backend'), team('techlead')]),
      {
        instant: true,
      },
    );
    sim.select('lead-frontend');
    // +x is screen right-down; frontend-ui at (5,10) is 2 tiles +x → right/down on screen.
    expect(sim.nearestToward('right', project)).toBe('frontend-ui');
    expect(sim.nearestToward('up', project)).toBeNull();
    // From the TechLead room (screen top-right of the islands).
    sim.select('techlead');
    expect(sim.nearestToward('left', project)).toBe('frontend-ui');
    expect(sim.nearestToward('down', project)).toBe('lead-backend');
    expect(sim.nearestToward('up', project)).toBeNull();
    sim.select(null);
    // No selection: from the first of the order.
    expect(sim.nearestToward('right', project)).toBe('frontend-ui');
    sim.hover('nobody');
    expect(sim.getHover()).toBeNull();
  });
});
