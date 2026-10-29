import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { deltaEOk, hexToOklab, inSrgbGamut, oklchToHex } from '../scripts/lib/color.ts';
import { buildPalette, contrastTable, type PaletteJson } from '../scripts/lib/palette-build.ts';
import {
  AREA_IDS,
  BRAND_FAMILIES,
  color,
  hex,
  STATUS_IDS,
  STEPS,
  type ColorPath,
} from './index.ts';

const json = JSON.parse(
  readFileSync(new URL('../palette/palette.json', import.meta.url), 'utf8'),
) as PaletteJson;

const families = [
  ...BRAND_FAMILIES,
  ...AREA_IDS.map((a) => `area.${a}`),
  ...STATUS_IDS.map((s) => `status.${s}`),
];

/** Pairs below target that the brand guide marks as not-for-text (they document the limit, not a use). */
const KNOWN_BELOW_TARGET = new Set([
  'neutral.400 on neutral.700',
  'neutral.500 on neutral.950',
  'neutral.500 on neutral.900',
  'neutral.500 on neutral.800',
  'neutral.500 on neutral.700',
  'neutral.700 on neutral.900',
]);

describe('palette.json', () => {
  it('is exactly the output of scripts/build-palette.ts', () => {
    expect(json).toEqual(JSON.parse(JSON.stringify(buildPalette())));
  });

  it('has every step 50–950 in every family, as DTCG oklch colors', () => {
    for (const family of families) {
      for (const step of STEPS) {
        const value = color(`${family}.${step}` as ColorPath);
        expect(value.colorSpace).toBe('oklch');
        expect(value.components).toHaveLength(3);
        expect(value.hex).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it('every hex matches the conversion of its OKLCH components, inside the sRGB gamut', () => {
    for (const family of families) {
      for (const step of STEPS) {
        const { components, hex: h } = color(`${family}.${step}` as ColorPath);
        const [l, c, hue] = components;
        expect(inSrgbGamut({ l, c, h: hue })).toBe(true);
        expect(oklchToHex({ l, c, h: hue })).toBe(h);
      }
    }
  });

  it('keeps the 10 area base tones (400) at least 0.08 apart in OKLab', () => {
    const labs = AREA_IDS.map((a) => hexToOklab(hex(`area.${a}.400`)));
    for (let i = 0; i < labs.length; i++) {
      for (let j = i + 1; j < labs.length; j++) {
        const a = labs[i];
        const b = labs[j];
        if (!a || !b) throw new Error('missing lab');
        expect(deltaEOk(a, b)).toBeGreaterThanOrEqual(0.08);
      }
    }
  });

  it('follows the state rules (needs-you vs paused/error, idle vs stopped, working vs delivered)', () => {
    const d = (x: string, y: string) =>
      deltaEOk(
        hexToOklab(hex(`status.${x}.400` as ColorPath)),
        hexToOklab(hex(`status.${y}.400` as ColorPath)),
      );
    expect(d('needs-you', 'paused')).toBeGreaterThanOrEqual(0.1);
    expect(d('needs-you', 'error')).toBeGreaterThanOrEqual(0.1);
    expect(d('idle', 'stopped')).toBeGreaterThanOrEqual(0.08);
    expect(d('working', 'delivered')).toBeGreaterThanOrEqual(0.1);
    // error stays in the red family
    const [, , errorHue] = color('status.error.400').components;
    expect(errorHue).toBeGreaterThanOrEqual(15);
    expect(errorHue).toBeLessThanOrEqual(40);
    // needs-you has the highest chroma × lightness salience of all states
    const salience = (s: string) => {
      const [l, c] = color(`status.${s}.400` as ColorPath).components;
      return l + c;
    };
    for (const s of STATUS_IDS.filter((x) => x !== 'needs-you')) {
      expect(salience('needs-you')).toBeGreaterThan(salience(s));
    }
  });

  it('meets the WCAG 2.2 targets in every documented pair except the ones marked as not-for-text', () => {
    const rows = contrastTable(json);
    expect(rows.length).toBeGreaterThan(150);
    const failing = rows.filter((r) => !r.pass).map((r) => `${r.fg} on ${r.bg}`);
    expect(new Set(failing)).toEqual(KNOWN_BELOW_TARGET);
  });
});
