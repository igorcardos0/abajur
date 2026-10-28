import { bandById, lightingData } from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import { emissiveTint, liftTint, mulTint, rgbToNumber, tintChannel } from './tint.ts';

// Reference formulas of composeScene (lighting.ts applyMul / applyEmissive, not exported by the kit's index).
const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
const applyMul = (c: readonly number[], mul: readonly number[]) =>
  c.map((v, i) => clamp((v * (mul[i] ?? 0)) / 255));
const applyEmissive = (c: readonly number[], k: number) => c.map((v) => clamp(v * k));

describe('tints (pixel-art.md §4.3)', () => {
  it('mul → 0xRRGGBB', () => {
    expect(mulTint(bandById('noite'))).toBe(0xffffff);
    expect(mulTint(bandById('madrugada'))).toBe(0xb4b8d8);
    expect(mulTint(bandById('fim-de-tarde'))).toBe(0xf2e8dc);
    expect(rgbToNumber([1, 2, 3])).toBe(0x010203);
    expect(rgbToNumber([300, -4, 254.6])).toBe(0xff00ff);
  });

  it('gray(emissive): k × 255 on the three channels', () => {
    expect(emissiveTint(bandById('noite'))).toBe(0xffffff);
    expect(emissiveTint(bandById('tarde'))).toBe(0xe6e6e6); // 0.9 × 255 = 229.5 → 230
  });

  it('lift = ambient.add', () => {
    expect(liftTint(bandById('noite'))).toBe(0);
    expect(liftTint(bandById('tarde'))).toBe(0x201c18);
  });

  it('GPU tint products stay within 1 of the reference (applyMul / applyEmissive)', () => {
    let worst = 0;
    for (const band of lightingData.bands.map((b) => bandById(b.id))) {
      const mul = mulTint(band);
      const t = [(mul >> 16) & 255, (mul >> 8) & 255, mul & 255] as const;
      const g = emissiveTint(band) & 255;
      for (let c = 0; c < 256; c++) {
        const ref = applyMul([c, c, c], band.mulRgb);
        const emi = applyEmissive([c, c, c], band.emissive);
        for (let k = 0; k < 3; k++)
          worst = Math.max(worst, Math.abs(tintChannel(c, t[k] ?? 0) - (ref[k] ?? 0)));
        worst = Math.max(worst, Math.abs(tintChannel(c, g) - (emi[0] ?? 0)));
      }
    }
    expect(worst).toBeLessThanOrEqual(1);
  });
});
