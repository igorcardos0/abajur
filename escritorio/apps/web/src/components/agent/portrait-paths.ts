// Turns an RGBA pixel image of the kit into SVG path data, one path per colour (horizontal runs), so pixel art is a
// plain inline SVG (no canvas, works in tests, scales by whole pixels). Portraits are cached by agent name.
import { composePortrait } from '@escritorio/brand-assets/pixel';

export interface PortraitPath {
  readonly fill: string;
  readonly d: string;
}

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

function hexOf(r: number, g: number, b: number): string {
  const part = (n: number) => n.toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** One `<path>` per colour for the opaque pixels of the image. */
export function imageToPaths(image: RgbaImage): readonly PortraitPath[] {
  const colorAt = (x: number, y: number): string | null => {
    const at = (y * image.width + x) * 4;
    if ((image.data[at + 3] ?? 0) < 128) return null;
    return hexOf(image.data[at] ?? 0, image.data[at + 1] ?? 0, image.data[at + 2] ?? 0);
  };
  const byColor = new Map<string, string[]>();
  for (let y = 0; y < image.height; y += 1) {
    let x = 0;
    while (x < image.width) {
      const color = colorAt(x, y);
      if (color === null) {
        x += 1;
        continue;
      }
      let end = x + 1;
      while (end < image.width && colorAt(end, y) === color) end += 1;
      const runs = byColor.get(color) ?? [];
      runs.push(`M${String(x)} ${String(y)}h${String(end - x)}v1h-${String(end - x)}z`);
      byColor.set(color, runs);
      x = end;
    }
  }
  return [...byColor].map(([fill, runs]) => ({ fill, d: runs.join('') }));
}

const portraits = new Map<string, readonly PortraitPath[]>();

/** Portrait paths of an agent (team members have their own recipe; any other name gets a visitor look). */
export function portraitPaths(agentName: string): readonly PortraitPath[] {
  const hit = portraits.get(agentName);
  if (hit) return hit;
  const paths = imageToPaths(composePortrait(agentName));
  portraits.set(agentName, paths);
  return paths;
}
