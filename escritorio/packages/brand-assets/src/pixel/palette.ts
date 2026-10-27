// Scene palette lookup: color id ("neutral.950", "skin.3.base") → RGB, plus the palette index.

import { paletteData } from './data.ts';
import { parseHex, type Rgb } from './image.ts';

const byId = new Map<string, { index: number; rgb: Rgb; hex: string }>();
paletteData.colors.forEach((c, index) => {
  byId.set(c.id, { index, rgb: parseHex(c.hex), hex: c.hex });
});

export function hasColor(id: string): boolean {
  return byId.has(id);
}

/** RGB of a scene palette color. Throws on an unknown id (data errors must fail loudly). */
export function rgbOf(id: string): Rgb {
  const c = byId.get(id);
  if (!c) throw new Error(`unknown scene color: ${id}`);
  return c.rgb;
}

export function hexOf(id: string): string {
  const c = byId.get(id);
  if (!c) throw new Error(`unknown scene color: ${id}`);
  return c.hex;
}

/** Index of a color in pixel/palette.json (the indexed palette of the atlas). */
export function paletteIndex(id: string): number {
  const c = byId.get(id);
  if (!c) throw new Error(`unknown scene color: ${id}`);
  return c.index;
}

export function paletteSize(): number {
  return paletteData.colors.length;
}
