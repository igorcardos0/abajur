import { describe, expect, it } from 'vitest';

import { compareImages, maskGrid } from './compare.ts';

const solid = (w: number, h: number, v: number) => {
  const a = new Uint8Array(w * h * 4);
  for (let i = 0; i < a.length; i += 4) {
    a[i] = v;
    a[i + 1] = v;
    a[i + 2] = v;
    a[i + 3] = 255;
  }
  return a;
};

describe('visual compare metric', () => {
  it('counts exact, within tolerance and over, with the max channel difference', () => {
    const exp = solid(4, 1, 100);
    const act = solid(4, 1, 100);
    act[4] = 101; // d = 1
    act[9] = 103; // d = 3 (green channel)
    act[12] = 0; // d = 100
    const r = compareImages(act, exp, 4, 1, { tolerance: 2 });
    expect(r).toMatchObject({ compared: 4, exact: 1, within: 2, over: 2, maxDiff: 100, masked: 0 });
    expect(r.matchRatio).toBe(0.5);
    expect(r.histogram[1]).toBe(1);
  });

  it('masked pixels are not compared', () => {
    const exp = solid(4, 2, 0);
    const act = solid(4, 2, 255);
    const r = compareImages(act, exp, 4, 2, {
      tolerance: 2,
      mask: [{ x: 0, y: 0, width: 4, height: 2, reason: 'all' }],
    });
    expect(r).toMatchObject({ compared: 0, masked: 8, maxDiff: 0, matchRatio: 1 });
    expect(Array.from(maskGrid(3, 2, [{ x: 1, y: 1, width: 5, height: 5, reason: 'x' }]))).toEqual([
      0, 0, 0, 0, 1, 1,
    ]);
  });
});
