// Static checks of the published SVGs (shared by scripts/check-svg.ts and the tests).

import { readdirSync, readFileSync } from 'node:fs';
import { optimize } from 'svgo';
import { SVGO_CONFIG } from './svgo-config.ts';
import { pkgPath } from './io.ts';

export const EXPECTED_LOGOS = [
  'symbol.svg',
  'symbol-on-light.svg',
  'symbol-mono-light.svg',
  'symbol-mono-dark.svg',
  'logo-horizontal.svg',
  'logo-horizontal-on-light.svg',
  'logo-horizontal-mono-light.svg',
  'logo-horizontal-mono-dark.svg',
  'wordmark-abajur.svg',
  'wordmark-serao.svg',
  'wordmark-batente.svg',
] as const;

export interface SvgReport {
  readonly file: string;
  readonly bytes: number;
  readonly viewBox: string;
  readonly problems: string[];
}

export function listLogoFiles(): string[] {
  return readdirSync(pkgPath('logos'))
    .filter((f) => f.endsWith('.svg'))
    .sort();
}

export function checkSvg(file: string): SvgReport {
  const src = readFileSync(pkgPath('logos', file), 'utf8');
  const problems: string[] = [];
  const viewBox = /viewBox="([^"]+)"/.exec(src)?.[1] ?? '';
  if (!/^0 0 \d+ \d+$/.test(viewBox))
    problems.push(`viewBox fora do padrão "0 0 w h": "${viewBox}"`);
  if (/transform\s*=|transform\s*:/.test(src)) problems.push('contém transform');
  if (/<text[\s>]/.test(src)) problems.push('contém <text>');
  if (/<metadata|inkscape:|sodipodi:|xmlns:(?!xlink)/.test(src))
    problems.push('contém metadados de editor');
  if (/<g[^>]*\/>|<g[^>]*>\s*<\/g>/.test(src)) problems.push('contém grupo vazio');
  if (/\s(width|height)="/.test(src.slice(0, src.indexOf('>'))))
    problems.push('tem width/height fixos no <svg>');
  if (!src.includes('shape-rendering="crispEdges"'))
    problems.push('sem shape-rendering="crispEdges"');
  if (!/<title>[^<]+<\/title>/.test(src)) problems.push('sem <title>');
  if (
    /\d\.\d/.test(src.replace(/<title>[\s\S]*?<\/title>/, '').replace(/aria-label="[^"]*"/, ''))
  ) {
    problems.push('coordenada não inteira (fora do grid de pixels)');
  }
  const again = optimize(src.trimEnd(), { ...SVGO_CONFIG, path: file }).data;
  if (again !== src.trimEnd())
    problems.push('não é ponto fixo do SVGO (otimizar de novo muda o arquivo)');
  return { file, bytes: Buffer.byteLength(src), viewBox, problems };
}
