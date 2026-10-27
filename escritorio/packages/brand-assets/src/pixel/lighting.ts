// Time-of-day lighting: bands in steps (no interpolation), and the per-pixel operations the engine reproduces.

import { lightingData } from './data.ts';
import { parseHex, type Rgb } from './image.ts';
import { rgbOf } from './palette.ts';
import type { LightingBand, LightSource } from './types.ts';

export type LightingMode = 'auto' | 'night' | 'day';

export interface LightingState extends LightingBand {
  readonly mulRgb: Rgb;
  readonly addRgb: Rgb;
}

function withRgb(band: LightingBand): LightingState {
  return { ...band, mulRgb: parseHex(band.ambient.mul), addRgb: parseHex(band.ambient.add) };
}

const byId = new Map(lightingData.bands.map((b) => [b.id, withRgb(b)]));

export function bandById(id: string): LightingState {
  const b = byId.get(id);
  if (!b) throw new Error(`unknown lighting band ${id}`);
  return b;
}

/**
 * Lighting for a minute of the day (0–1439, local time) or a fixed mode ("night" → noite, "day" → tarde).
 * "auto" without a minute is the night look (the main visual).
 */
export function lightingAt(
  minuteOrMode: number | LightingMode,
  minuteOfDay?: number,
): LightingState {
  if (typeof minuteOrMode === 'string') {
    if (minuteOrMode === 'night') return bandById(lightingData.fixed.night);
    if (minuteOrMode === 'day') return bandById(lightingData.fixed.day);
    if (minuteOfDay === undefined) return bandById(lightingData.fixed.night);
    return lightingAt(minuteOfDay);
  }
  const m = ((Math.floor(minuteOrMode) % 1440) + 1440) % 1440;
  let current = lightingData.bands[0];
  for (const band of lightingData.bands) if (band.from <= m) current = band;
  if (!current) throw new Error('lighting has no bands');
  return bandById(current.id);
}

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/** Ambient tint of a non-emissive pixel: c × mul / 255 (the engine: sprite.tint = mul). */
export function applyMul(c: Rgb, mul: Rgb): Rgb {
  return [clamp((c[0] * mul[0]) / 255), clamp((c[1] * mul[1]) / 255), clamp((c[2] * mul[2]) / 255)];
}

/** Emissive pixel: c × emissive (the engine: tint = gray(emissive)). */
export function applyEmissive(c: Rgb, k: number): Rgb {
  return [clamp(c[0] * k), clamp(c[1] * k), clamp(c[2] * k)];
}

/** Additive blend (the engine: blendMode "add"). */
export function addRgb(c: Rgb, a: Rgb): Rgb {
  return [clamp(c[0] + a[0]), clamp(c[1] + a[1]), clamp(c[2] + a[2])];
}

/** Effective intensity multiplier of a light source in a band (0 = off). */
export function lightScale(source: LightSource, band: LightingState): number {
  return band.lights[source.kind];
}

/** Color of a light source in a band (window light takes the band color). */
export function lightColor(source: LightSource, band: LightingState): Rgb {
  return rgbOf(source.kind === 'window' ? band.windowLight : source.color);
}

/**
 * Additive value of a light at a screen offset (dx, dy) from its center: the innermost ring that contains the
 * point gives the intensity (stepped, no smooth gradient). Ellipse 2:1: (dx / r)² + (dy / (r / 2))² ≤ 1.
 */
export function lightAt(
  source: LightSource,
  band: LightingState,
  dx: number,
  dy: number,
): Rgb | null {
  const k = lightScale(source, band);
  if (k <= 0) return null;
  const d = Math.sqrt((dx / source.radius) ** 2 + (dy / (source.radius / 2)) ** 2);
  let intensity = 0;
  for (const ring of source.rings)
    if (d <= ring.r && ring.intensity > intensity) intensity = ring.intensity;
  if (intensity === 0) return null;
  const c = lightColor(source, band);
  const f = intensity * k;
  return [clamp(c[0] * f), clamp(c[1] * f), clamp(c[2] * f)];
}

/** Window glass slot colors for a band ("@sky.top", "@sky.bottom", "@star", "@moon"). */
export function windowSlots(band: LightingState): Readonly<Record<string, string>> {
  const w = band.window;
  return {
    '@sky.top': w.skyTop,
    '@sky.bottom': w.skyBottom,
    '@star': w.stars ? 'night.200' : w.skyTop,
    '@moon': w.moon ? 'primary.100' : w.skyTop,
  };
}
