// SVGO configuration of the brand SVGs (scripts/build-logos.ts, scripts/optimize-svg.ts and the checks).
// SVGO 4 preset-default keeps viewBox and <title>; the pixel paths only use integer coordinates.

import type { Config } from 'svgo';

export const SVGO_CONFIG: Config = {
  multipass: true,
  floatPrecision: 0,
  plugins: ['preset-default', 'removeDimensions'],
};
