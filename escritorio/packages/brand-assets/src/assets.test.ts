import { readFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { lockup, loadSymbols, readPalette, trim, wordGrid } from '../scripts/lib/brand.ts';
import { parseIco } from '../scripts/lib/ico.ts';
import { pkgPath } from '../scripts/lib/io.ts';
import { hexAt } from '../scripts/lib/palette-build.ts';
import {
  type Grid,
  gridToRaster,
  Raster,
  readGridSource,
  resolveGrid,
} from '../scripts/lib/pixel.ts';
import { checkSvg, EXPECTED_LOGOS, listLogoFiles } from '../scripts/lib/svg-check.ts';
import { measure, renderPreview, type SoundsDoc } from '../scripts/lib/synth.ts';
import * as brand from './index.ts';

const palette = readPalette();
const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(pkgPath(...path.split('/')), 'utf8'));

describe('package entry', () => {
  it('exports the palette helpers, the sounds and the brand constants', () => {
    expect(brand.hex('primary.400')).toMatch(/^#[0-9a-f]{6}$/);
    expect(brand.STATUS_IDS).toContain('needs-you');
    expect(brand.AREA_IDS).toHaveLength(11);
    expect(Object.keys(brand.sounds)).toContain('sounds');
    expect(brand.NAME_PROPOSALS.map((n) => n.id)).toEqual(['abajur', 'serao', 'batente']);
    expect(brand.PROVISIONAL_NAME).toBe('Abajur');
  });
});

describe('logos', () => {
  it('publishes the 8 logo versions and the 3 wordmarks', () => {
    expect(listLogoFiles()).toEqual([...EXPECTED_LOGOS].sort());
  });

  it.each(EXPECTED_LOGOS)(
    '%s is clean pixel SVG (viewBox 0 0 w h, no transform/text, SVGO fixed point)',
    (file) => {
      expect(checkSvg(file).problems).toEqual([]);
    },
  );

  const pixelEqual = (svgFile: string, grid: Grid) => {
    const svg = readFileSync(pkgPath('logos', svgFile), 'utf8');
    const rendered = Raster.fromPng(
      Buffer.from(new Resvg(svg, { fitTo: { mode: 'zoom', value: 4 } }).render().asPng()),
    );
    const expected = gridToRaster(grid, 4);
    expect([rendered.width, rendered.height]).toEqual([expected.width, expected.height]);
    expect(Buffer.from(rendered.data).equals(Buffer.from(expected.data))).toBe(true);
  };

  it('renders the color SVGs pixel-for-pixel equal to their grids (crisp, no antialiasing)', () => {
    const symbols = loadSymbols(palette);
    const light = hexAt(palette, 'neutral.100');
    pixelEqual('symbol.svg', trim(symbols.color));
    pixelEqual('symbol-on-light.svg', trim(symbols.onLight));
    pixelEqual('logo-horizontal.svg', trim(lockup(symbols.color, wordGrid('Abajur', light))));
    pixelEqual('wordmark-serao.svg', wordGrid('Serão', light));
  });
});

describe('app icon', () => {
  const ico = parseIco(readFileSync(pkgPath('app-icon', 'app.ico')));

  it('app.ico has the 7 sizes, 32 bpp, each entry matching its declared size', () => {
    expect(ico.map((e) => e.width)).toEqual([16, 24, 32, 48, 64, 128, 256]);
    for (const e of ico) {
      expect(e.bpp).toBe(32);
      expect([e.imageWidth, e.imageHeight]).toEqual([e.width, e.height]);
    }
  });

  const sources: Record<number, [string, number]> = {
    16: ['app-icon/source/icon-16.json', 1],
    24: ['logos/source/symbol.json', 1],
    32: ['app-icon/source/icon-32.json', 1],
    48: ['app-icon/source/icon-48.json', 1],
    64: ['app-icon/source/icon-64.json', 1],
    128: ['app-icon/source/icon-64.json', 2],
    256: ['app-icon/source/icon-64.json', 4],
    512: ['app-icon/source/icon-64.json', 8],
  };

  it.each(Object.entries(sources))(
    'app-icon-%s.png is the pixel grid (hinted or integer nearest-neighbor)',
    (size, [src, scale]) => {
      const png = Raster.fromPng(readFileSync(pkgPath('app-icon', `app-icon-${size}.png`)));
      const grid = resolveGrid(readGridSource(pkgPath(...src.split('/'))), palette);
      expect(png.width).toBe(Number(size));
      expect(Buffer.from(png.data).equals(Buffer.from(gridToRaster(grid, scale).data))).toBe(true);
      // no antialiasing: alpha is either fully transparent or fully opaque
      let partial = 0;
      for (let i = 3; i < png.data.length; i += 4)
        if (png.data[i] !== 0 && png.data[i] !== 255) partial++;
      expect(partial).toBe(0);
    },
  );
});

describe('sounds', () => {
  const doc = readJson('sounds/sounds.json') as SoundsDoc;

  it('sounds.json is valid against sounds.schema.json (JSON Schema 2020-12)', () => {
    const ajv = new Ajv2020({ allErrors: true, strict: true });
    const validate = ajv.compile(readJson('sounds/sounds.schema.json') as object);
    const valid = validate(doc);
    expect(validate.errors ?? []).toEqual([]);
    expect(valid).toBe(true);
  });

  it('has the 8 product sounds, every preview event points to a variant', () => {
    expect(Object.keys(doc.sounds).sort()).toEqual([
      'ambiente',
      'entrega',
      'erro',
      'onda-concluida',
      'passos',
      'precisa-de-voce',
      'projeto-entregue',
      'teclado',
    ]);
    for (const sound of Object.values(doc.sounds)) {
      const ids = sound.variants.map((v) => v.id);
      for (const ev of sound.preview.events) expect(ids).toContain(ev.variant);
    }
  });

  it('renders every recipe with peak ≤ -1 dBFS, precisa-de-voce being the loudest', () => {
    const peaks = Object.fromEntries(
      Object.entries(doc.sounds).map(([id, s]) => [
        id,
        measure(renderPreview(s, doc.sampleRate), doc.sampleRate).peakDbfs,
      ]),
    );
    for (const peak of Object.values(peaks)) expect(peak).toBeLessThanOrEqual(-1);
    const loudest = Object.entries(peaks).sort((a, b) => b[1] - a[1])[0]?.[0];
    expect(loudest).toBe('precisa-de-voce');
  });
});
