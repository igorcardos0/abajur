// Conversions between the kit's lighting parameters and PixiJS tints (pixel-art.md §4.3).
//   ambient: sprite.tint = mul (c × mul / 255 per channel)
//   emissive: sprite.tint = gray(emissive) (c × k; k ≤ 1 in every band, so a tint can express it)

import type { LightingState } from '@escritorio/brand-assets/pixel';

export type Rgb = readonly [number, number, number];

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** 0xRRGGBB of an RGB triple. */
export function rgbToNumber(rgb: Rgb): number {
  return (byte(rgb[0]) << 16) | (byte(rgb[1]) << 8) | byte(rgb[2]);
}

/** Tint of the non-emissive pixels of a band. */
export function mulTint(band: LightingState): number {
  return rgbToNumber(band.mulRgb);
}

/** Gray tint of the emissive pixels: k × 255 on the three channels (k clamped to [0, 1]). */
export function emissiveTint(band: LightingState): number {
  const g = byte(Math.max(0, Math.min(1, band.emissive)) * 255);
  return (g << 16) | (g << 8) | g;
}

/** Color of the additive lift rectangle (`ambient.add`); 0 = nothing to add. */
export function liftTint(band: LightingState): number {
  return rgbToNumber(band.addRgb);
}

/** What the GPU computes for a tinted texel (8-bit unorm, round to nearest): c × t / 255. */
export function tintChannel(c: number, t: number): number {
  return Math.round((c * t) / 255);
}
