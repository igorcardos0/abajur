// Fonts (fonts.css → existing files, licenses) and the status/area SVG icons.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { optimize } from 'svgo';
import { describe, expect, it } from 'vitest';
import { checkIconSvg, ICON_SVGO_CONFIG } from '../scripts/lib/icon-check.ts';
import { pkgPath } from '../scripts/lib/io.ts';
import { ICON_NAMES, ICONS, iconToSvg } from './icons.ts';
import { AREA_IDS, STATUS_IDS } from './index.ts';

describe('fonts', () => {
  const css = readFileSync(pkgPath('fonts', 'fonts.css'), 'utf8');

  it('fonts.css declares the contract families and weights with relative URLs to existing files', () => {
    const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    const pairs = faces.map(
      (f) =>
        `${/font-family: '([^']+)'/.exec(f)?.[1] ?? ''} ${/font-weight: (\d+)/.exec(f)?.[1] ?? ''}`,
    );
    expect(pairs.sort()).toEqual(
      [
        'IBM Plex Sans 400',
        'IBM Plex Sans 500',
        'IBM Plex Sans 600',
        'IBM Plex Sans 700',
        'JetBrains Mono 400',
        'JetBrains Mono 500',
        'Escritorio Pixel 400',
      ].sort(),
    );
    for (const f of faces) expect(f).toContain('font-display: swap');
    for (const f of faces.filter((x) => !x.includes('Escritorio Pixel')))
      expect(f).toContain('unicode-range:');
    const urls = [...css.matchAll(/url\('(\.\/[^']+)'\)/g)].map((m) => m[1] ?? '');
    expect(urls.length).toBeGreaterThanOrEqual(8);
    for (const u of urls) expect(existsSync(pkgPath('fonts', u)), u).toBe(true);
  });

  it('ships the OFL license next to every font family', () => {
    for (const dir of ['ibm-plex-sans', 'jetbrains-mono', 'escritorio-pixel']) {
      const ofl = readFileSync(pkgPath('fonts', dir, 'OFL.txt'), 'utf8');
      expect(ofl, dir).toContain('SIL Open Font License');
    }
    expect(readFileSync(pkgPath('fonts', 'escritorio-pixel', 'OFL.txt'), 'utf8')).toContain(
      'no Reserved Font Name',
    );
  });

  it('exports the fonts folder in package.json', () => {
    const pkg = JSON.parse(readFileSync(pkgPath('package.json'), 'utf8')) as {
      exports: Record<string, string>;
    };
    expect(pkg.exports['./fonts/*']).toBe('./fonts/*');
    expect(pkg.exports['./pixel']).toBe('./src/pixel/index.ts');
  });
});

describe('status and area icons', () => {
  it('has 8 status + 10 area icons with the contract ids', () => {
    expect(ICON_NAMES.filter((n) => n.startsWith('status-')).sort()).toEqual(
      STATUS_IDS.map((s) => `status-${s}`).sort(),
    );
    expect(ICON_NAMES.filter((n) => n.startsWith('area-')).sort()).toEqual(
      AREA_IDS.map((a) => `area-${a}`).sort(),
    );
    const files = readdirSync(pkgPath('icons')).filter((f) => f !== 'sprite.svg');
    expect(files.sort()).toEqual(ICON_NAMES.map((n) => `${n}.svg`).sort());
  });

  it.each(ICON_NAMES)(
    '%s follows the rules (viewBox 24, stroke 2 round, currentColor, no fill/transform/metadata, SVGO)',
    (name) => {
      expect(checkIconSvg(`${name}.svg`).problems).toEqual([]);
    },
  );

  it('the SVG files are exactly the optimized output of src/icons.ts', () => {
    for (const name of ICON_NAMES) {
      const expected = optimize(iconToSvg(name), { ...ICON_SVGO_CONFIG, path: `${name}.svg` }).data;
      expect(readFileSync(pkgPath('icons', `${name}.svg`), 'utf8').trimEnd(), name).toBe(expected);
      expect(ICONS[name].viewBox).toBe('0 0 24 24');
    }
  });

  it('sprite.svg has one <symbol> per icon with currentColor', () => {
    const sprite = readFileSync(pkgPath('icons', 'sprite.svg'), 'utf8');
    for (const name of ICON_NAMES) expect(sprite).toContain(`<symbol id="${name}"`);
    expect(sprite.match(/<symbol /g)).toHaveLength(ICON_NAMES.length);
    expect(sprite).toContain('stroke="currentColor"');
    expect(sprite).not.toContain('transform=');
  });
});
