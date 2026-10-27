// Generates the app icon PNGs and app-icon/app.ico from the pixel sources (deterministic, no antialiasing).
// 16, 24, 32, 48 and 64 are drawn on their own grid; 128, 256 and 512 are the 64 px master scaled by an
// integer factor with nearest neighbor.
// Usage: node scripts/build-app-icon.ts

import { createHash } from 'node:crypto';
import { encodeIco } from './lib/ico.ts';
import { pkgPath, writeBinary } from './lib/io.ts';
import { gridToRaster, type Raster, readGridSource, resolveGrid } from './lib/pixel.ts';
import { readPalette } from './lib/brand.ts';

/** Where each size comes from: its own grid (scale 1) or a master scaled by an integer factor. */
export const ICON_SOURCES: Record<number, { source: string; scale: number }> = {
  16: { source: 'app-icon/source/icon-16.json', scale: 1 },
  24: { source: 'logos/source/symbol.json', scale: 1 },
  32: { source: 'app-icon/source/icon-32.json', scale: 1 },
  48: { source: 'app-icon/source/icon-48.json', scale: 1 },
  64: { source: 'app-icon/source/icon-64.json', scale: 1 },
  128: { source: 'app-icon/source/icon-64.json', scale: 2 },
  256: { source: 'app-icon/source/icon-64.json', scale: 4 },
  512: { source: 'app-icon/source/icon-64.json', scale: 8 },
};

/** Sizes inside app.ico (Windows shell, taskbar, installer). PNG-compressed from 128 up, BMP below. */
export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;

const palette = readPalette();
const rasters = new Map<number, Raster>();

for (const [sizeText, { source, scale }] of Object.entries(ICON_SOURCES)) {
  const size = Number(sizeText);
  const grid = resolveGrid(readGridSource(pkgPath(...source.split('/'))), palette);
  if (grid.width * scale !== size || grid.height * scale !== size) {
    throw new Error(`${source} ×${String(scale)} is not ${String(size)} px`);
  }
  const raster = gridToRaster(grid, scale);
  rasters.set(size, raster);
  const png = raster.toPng();
  writeBinary(pkgPath('app-icon', `app-icon-${String(size)}.png`), png);
  const sha = createHash('sha256').update(png).digest('hex').slice(0, 12);
  process.stdout.write(
    `app-icon/app-icon-${String(size)}.png  ${String(size)}×${String(size)}  sha256:${sha}\n`,
  );
}

const ico = encodeIco(
  ICO_SIZES.map((size) => {
    const raster = rasters.get(size);
    if (!raster) throw new Error(`missing raster ${String(size)}`);
    return { raster, format: size >= 128 ? 'png' : 'bmp' };
  }),
);
writeBinary(pkgPath('app-icon', 'app.ico'), ico);
process.stdout.write(
  `app-icon/app.ico  ${String(ICO_SIZES.length)} entradas, ${String(ico.length)} bytes, sha256:${createHash('sha256').update(ico).digest('hex').slice(0, 12)}\n`,
);
