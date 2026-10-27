// Rules of the status/area SVG icons (shared by scripts/build-icons.ts and the tests).

import { readFileSync } from 'node:fs';
import { optimize, type Config } from 'svgo';
import { pkgPath } from './io.ts';

export const ICON_SVGO_CONFIG: Config = {
  multipass: true,
  floatPrecision: 3,
  // Keep the ".01" segments that draw the round dots (SVGO would collapse them into a closepath).
  plugins: [
    {
      name: 'preset-default',
      params: { overrides: { convertPathData: { removeUseless: false } } },
    },
  ],
};

export interface IconCheck {
  readonly file: string;
  readonly bytes: number;
  readonly problems: string[];
}

export function checkIconSvg(file: string): IconCheck {
  const svg = readFileSync(pkgPath('icons', file), 'utf8');
  const problems: string[] = [];
  const root = /^<svg\b[^>]*>/.exec(svg)?.[0] ?? '';
  if (!root.includes('viewBox="0 0 24 24"')) problems.push('viewBox must be 0 0 24 24');
  if (/\s(width|height)="/.test(root)) problems.push('root has fixed width/height');
  if (!root.includes('fill="none"')) problems.push('root must have fill="none"');
  if (!root.includes('stroke="currentColor"'))
    problems.push('root must have stroke="currentColor"');
  if (!root.includes('stroke-width="2"')) problems.push('stroke-width must be 2');
  if (!root.includes('stroke-linecap="round"') || !root.includes('stroke-linejoin="round"'))
    problems.push('caps and joins must be round');
  if (svg.includes('transform=')) problems.push('has transform');
  if (/<(metadata|title|desc|defs|style|text)\b|inkscape|sodipodi|data-name/.test(svg))
    problems.push('has metadata or editor leftovers');
  if (/#[0-9a-f]{3,6}\b|rgb\(/i.test(svg)) problems.push('has a fixed color');
  if (/fill="(?!none)/.test(svg)) problems.push('has a fill other than none');
  const again = optimize(svg.trimEnd(), { ...ICON_SVGO_CONFIG, path: file }).data;
  if (again !== svg.trimEnd()) problems.push('not at the SVGO fixed point');
  return { file, bytes: Buffer.byteLength(svg), problems };
}
