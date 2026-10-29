// Public entry of @escritorio/brand-assets: the brand palette (DTCG data, typed), the sound recipes and the
// brand constants. Asset files (SVG, PNG, ICO, JSON) are exported by path: "@escritorio/brand-assets/logos/*" etc.

import paletteJson from '../palette/palette.json' with { type: 'json' };
import soundsJson from '../sounds/sounds.json' with { type: 'json' };

export const STEPS = [
  '50',
  '100',
  '200',
  '300',
  '400',
  '500',
  '600',
  '700',
  '800',
  '900',
  '950',
] as const;
export type Step = (typeof STEPS)[number];

export const AREA_IDS = [
  'techlead',
  'frontend',
  'backend',
  'dados',
  'infra',
  'design',
  'qa',
  'seguranca',
  'mobile',
  'video',
  'social',
] as const;
export type AreaId = (typeof AREA_IDS)[number];

export const STATUS_IDS = [
  'working',
  'thinking',
  'idle',
  'paused',
  'stopped',
  'error',
  'delivered',
  'needs-you',
] as const;
export type StatusId = (typeof STATUS_IDS)[number];

export const BRAND_FAMILIES = ['neutral', 'primary', 'phosphor', 'night'] as const;
export type BrandFamily = (typeof BRAND_FAMILIES)[number];

export type ColorPath =
  `${BrandFamily}.${Step}` | `area.${AreaId}.${Step}` | `status.${StatusId}.${Step}`;

/** DTCG 2025.10 color value in OKLCH with its sRGB hex equivalent. */
export interface ColorValue {
  readonly colorSpace: 'oklch';
  readonly components: readonly [number, number, number];
  readonly hex: string;
}

/** The palette exactly as published in palette/palette.json (W3C DTCG 2025.10). */
export const palette: Readonly<Record<string, unknown>> = paletteJson;

/** Resolves a palette path ("area.qa.400", "neutral.950") to its DTCG color value. */
export function color(path: ColorPath): ColorValue {
  let node: unknown = palette;
  for (const key of path.split('.')) {
    node = (node as Record<string, unknown> | undefined)?.[key];
  }
  const value = (node as { $value?: ColorValue } | undefined)?.$value;
  if (value === undefined) throw new Error(`unknown palette color: ${path}`);
  return value;
}

/** sRGB hex of a palette path. */
export function hex(path: ColorPath): string {
  return color(path).hex;
}

/** Procedural sound recipes for Web Audio (sounds/sounds.json; schema in sounds/sounds.schema.json). */
export const sounds: Readonly<Record<string, unknown>> = soundsJson;

/** Display name proposals (docs/design/naming.md). Technical identifiers never change with the name. */
export const NAME_PROPOSALS = [
  { id: 'abajur', display: 'Abajur' },
  { id: 'serao', display: 'Serão' },
  { id: 'batente', display: 'Batente' },
] as const;

/** Provisional display name until the user decides at the end of wave 0. */
export const PROVISIONAL_NAME = 'Abajur';

/** Status (8) and area (9) icons as data (icons/*.svg and icons/sprite.svg are generated from it). */
export * from './icons.ts';
