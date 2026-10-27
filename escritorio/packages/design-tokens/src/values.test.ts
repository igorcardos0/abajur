import StyleDictionary from 'style-dictionary';
import type { DesignTokens } from 'style-dictionary/types';
import { describe, expect, it } from 'vitest';
import { readTokensJson } from '../scripts/lib/build-outputs.ts';
import {
  colorAlpha,
  colorHex,
  colorNumber,
  colorToCss,
  cubicBezierToCss,
  dimensionPx,
  dimensionToCss,
  durationToCss,
  fontFamilyToCss,
  formatNumber,
  shadowToCss,
  typographyToCss,
} from '../scripts/lib/values.ts';

const oklch = { colorSpace: 'oklch', components: [0.725, 0.157, 70], hex: '#e39200' };

describe('DTCG 2025.10 color objects', () => {
  it('uses the stored hex (the palette source of truth)', () => {
    expect(colorHex(oklch)).toBe('#e39200');
    expect(colorToCss(oklch)).toBe('#e39200');
    expect(colorNumber(oklch)).toBe(0xe39200);
    expect(colorAlpha(oklch)).toBe(1);
  });

  it('writes #rrggbbaa when alpha < 1', () => {
    const translucent = { ...oklch, alpha: 0.72 };
    expect(colorToCss(translucent)).toBe('#e39200b8');
    expect(colorAlpha(colorToCss(translucent))).toBe(0.72);
  });

  it('rejects objects without a valid hex (no silent recomputation)', () => {
    expect(() => colorHex({ colorSpace: 'oklch', components: [0.5, 0.1, 30] })).toThrow(/hex/);
    expect(() =>
      colorHex({ colorSpace: 'oklch', components: [0.5, 0.1, 30], hex: 'e39200' }),
    ).toThrow();
    expect(() => colorHex('rgb(1 2 3)')).toThrow();
  });

  it('agrees with Style Dictionary reading the same objects (built-in color/hex) for every palette color', async () => {
    const all = readTokensJson();
    const primitive = all.primitive as DesignTokens;
    const sd = new StyleDictionary({
      tokens: { primitive: { color: primitive.color } },
      usesDtcg: true,
      log: { verbosity: 'silent', warnings: 'error' },
      platforms: { x: { transforms: ['color/hex'], files: [] } },
    });
    const dictionary = await sd.getPlatformTokens('x');
    expect(dictionary.allTokens.length).toBeGreaterThan(200);
    for (const token of dictionary.allTokens) {
      const original = token.original.$value as { hex: string };
      expect(token.$value, token.path.join('.')).toBe(original.hex);
    }
  });
});

describe('dimensions, durations and composites', () => {
  it('converts px to rem by default and keeps px when asked', () => {
    expect(dimensionToCss({ value: 14, unit: 'px' }, false)).toBe('0.875rem');
    expect(dimensionToCss({ value: 2, unit: 'px' }, true)).toBe('2px');
    expect(dimensionToCss({ value: 0, unit: 'px' }, false)).toBe('0');
    expect(dimensionToCss('0.5rem', false)).toBe('0.5rem');
    expect(dimensionPx({ value: 1.5, unit: 'rem' })).toBe(24);
    expect(dimensionPx('0.875rem')).toBe(14);
  });

  it('formats durations, curves and numbers', () => {
    expect(durationToCss({ value: 160, unit: 'ms' })).toBe('160ms');
    expect(durationToCss({ value: 1.6, unit: 's' })).toBe('1600ms');
    expect(cubicBezierToCss([0.2, 0, 0, 1])).toBe('cubic-bezier(0.2, 0, 0, 1)');
    expect(() => cubicBezierToCss([0, 1])).toThrow();
    expect(formatNumber(20 / 14)).toBe('1.4286');
    expect(formatNumber(-0)).toBe('0');
  });

  it('quotes font names and keeps generic families bare', () => {
    expect(fontFamilyToCss(['IBM Plex Sans', 'Segoe UI', 'system-ui', 'sans-serif'])).toBe(
      "'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif",
    );
  });

  it('writes shadows (single, layered, inset) with px offsets and translucent colors', () => {
    const color = { ...oklch, hex: '#18120e', alpha: 0.4 };
    const layer = {
      color,
      offsetX: { value: 0, unit: 'px' },
      offsetY: { value: 1, unit: 'px' },
      blur: { value: 2, unit: 'px' },
      spread: { value: 0, unit: 'px' },
    };
    expect(shadowToCss(layer)).toBe('0 1px 2px 0 #18120e66');
    expect(shadowToCss([layer, { ...layer, inset: true }])).toBe(
      '0 1px 2px 0 #18120e66, inset 0 1px 2px 0 #18120e66',
    );
  });

  it('expands typography into CSS strings', () => {
    expect(
      typographyToCss({
        fontFamily: ['JetBrains Mono', 'monospace'],
        fontSize: { value: 13, unit: 'px' },
        fontWeight: 400,
        letterSpacing: { value: 0.0325, unit: 'px' },
        lineHeight: 1.5385,
      }),
    ).toEqual({
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: '0.8125rem',
      fontWeight: '400',
      letterSpacing: '0.0325px',
      lineHeight: '1.5385',
    });
  });
});
