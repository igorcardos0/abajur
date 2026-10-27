import { describe, expect, it } from 'vitest';
import { contrastRatio, evaluatePairs, loadContrastPairs } from '../scripts/lib/contrast.ts';
import { color } from './index.ts';

const file = loadContrastPairs();
const colors = new Map(
  Object.entries(color).map(([path, c]) => [path, { hex: c.hex, alpha: c.alpha }]),
);

describe('WCAG 2.2 contrast of every token pair', () => {
  it('computes the WCAG ratio (sanity: values of the brand guide appendix A)', () => {
    expect(contrastRatio('#18120e', '#e39200')).toBeCloseTo(7.4, 1);
    expect(contrastRatio('#a6988e', '#4a4039')).toBeCloseTo(3.6, 1);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
  });

  it('meets the target of its kind for every pair (text 4.5, large text 3, component/focus 3, disabled 3)', () => {
    const failing = evaluatePairs(file, colors)
      .filter((r) => !r.pass)
      .map((r) => `${r.fg} on ${r.bg}: ${r.ratio.toFixed(2)} < ${String(r.target)}`);
    expect(failing).toEqual([]);
  });

  it('covers every public color token (in a pair or declared decorative with a reason)', () => {
    const used = new Set(file.pairs.flatMap((p) => [p.fg, p.bg]));
    const decorative = new Set(file.decorative.map((d) => d.token));
    const uncovered = Object.keys(color).filter((path) => !used.has(path) && !decorative.has(path));
    expect(uncovered).toEqual([]);
    expect(file.decorative.filter((d) => !(d.token in color) || d.reason.length < 5)).toEqual([]);
  });

  it('has no duplicate pair', () => {
    const keys = file.pairs.map((p) => `${p.fg}|${p.bg}`);
    expect(keys.length).toBe(new Set(keys).size);
  });
});
