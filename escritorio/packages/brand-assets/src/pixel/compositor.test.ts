// Determinism and behavior of the reference compositor: characters, objects, lighting, text, scene UI.

import { describe, expect, it } from 'vitest';
import { clearCharacterCache, composeCharacterFrame, composePose, frameInfo } from './character.ts';
import { balloonData, lightingData, sceneUiData, statusIconData } from './data.ts';
import { getPixel, hashImage, mirror } from './image.ts';
import { bandById, lightAt, lightingAt } from './lighting.ts';
import { composeObject } from './objects.ts';
import { hexOf } from './palette.ts';
import { recipeFor } from './recipes.ts';
import { composeScene } from './scene.ts';
import {
  coveredCharacters,
  FALLBACK,
  measurePixelText,
  pixelGlyphs,
  renderPixelText,
} from './text.ts';
import { STATUS_IDS } from './types.ts';
import {
  composeBadge,
  composeBalloon,
  composeBuilding,
  composeSelectionRing,
  composeStatusIcon,
} from './ui.ts';

function contrast(a: string, b: string): number {
  const lum = (h: string) => {
    const c = [1, 3, 5]
      .map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);
  };
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('determinism', () => {
  it('composes the same bytes twice (pure, no hidden state) and pins the hashes of key frames', () => {
    const keys: [
      string,
      Parameters<typeof composeCharacterFrame>[1],
      Parameters<typeof composeCharacterFrame>[2],
      number,
    ][] = [
      ['techlead', 'idle', 'SE', 0],
      ['frontend-ui', 'walk', 'NE', 2],
      ['design-icones-fontes', 'type', 'SW', 1],
      ['general-purpose', 'sit', 'NW', 0],
    ];
    const first = keys.map(([a, an, d, f]) => hashImage(composeCharacterFrame(a, an, d, f)));
    clearCharacterCache();
    const again = keys.map(([a, an, d, f]) => hashImage(composeCharacterFrame(a, an, d, f)));
    expect(again).toEqual(first);
    expect(first).toMatchSnapshot();
    expect(hashImage(composeScene({ lighting: lightingAt('night') }))).toMatchSnapshot();
  });

  it('SW and NW are the mirror of SE and NE around the anchor', () => {
    const se = composeCharacterFrame('lead-qa', 'type', 'SE', 1);
    const sw = composeCharacterFrame('lead-qa', 'type', 'SW', 1);
    expect(Buffer.from(sw.data).equals(Buffer.from(mirror(se).data))).toBe(true);
    expect(sw.anchor).toEqual({ x: se.width - se.anchor.x, y: se.anchor.y });
  });

  it('never uses pure black or white and never antialiases (alpha is 0 or 255)', () => {
    for (const anim of ['idle', 'type', 'carry', 'wave'] as const) {
      const f = composeCharacterFrame('lead-mobile', anim, 'SE', 0);
      for (let i = 0; i < f.data.length; i += 4) {
        const a = f.data[i + 3] ?? 0;
        expect(a === 0 || a === 255).toBe(true);
        if (a === 255) {
          const rgb = [f.data[i], f.data[i + 1], f.data[i + 2]];
          expect(rgb).not.toEqual([0, 0, 0]);
          expect(rgb).not.toEqual([255, 255, 255]);
        }
      }
    }
  });
});

describe('animation timing', () => {
  it('freezes decorative animations on frame 0 and swaps walk/carry for 2 frames with reduced motion', () => {
    expect(frameInfo('type', 'SE', 3, { reducedMotion: true })).toMatchObject({
      frame: 0,
      frameCount: 1,
      events: [],
    });
    expect(frameInfo('walk', 'NE', 1, { reducedMotion: true })).toMatchObject({
      frameCount: 2,
      fps: 4,
    });
    expect(frameInfo('walk', 'NE', 1)).toMatchObject({ frameCount: 4, fps: 8 });
    expect(frameInfo('error', 'SW', 0, { posture: 'standing' }).posture).toBe('standing');
    expect(frameInfo('error', 'SW', 0).posture).toBe('seated');
    expect(frameInfo('wave', 'NW', 0)).toMatchObject({ drawnDir: 'NE', mirrored: true });
  });

  it('a recipe with a held item draws it (carry) and the hands stay on top', () => {
    const r = recipeFor('backend-api');
    const withItem = composePose(r, 'SE', 'carry.a', 'report');
    const without = composePose(r, 'SE', 'carry.a');
    expect(hashImage(withItem)).not.toBe(hashImage(without));
  });
});

describe('objects and lighting', () => {
  it('splits emissive and base pixels of a CRT; window glass follows the band', () => {
    const all = composeObject('crt', { face: 'SW', state: 'code' });
    const base = composeObject('crt', { face: 'SW', state: 'code', layer: 'base' });
    const em = composeObject('crt', { face: 'SW', state: 'code', layer: 'emissive' });
    let a = 0;
    let b = 0;
    let e = 0;
    for (let i = 3; i < all.data.length; i += 4) {
      if ((all.data[i] ?? 0) > 0) a++;
      if ((base.data[i] ?? 0) > 0) b++;
      if ((em.data[i] ?? 0) > 0) e++;
    }
    expect(e).toBeGreaterThan(0);
    expect(b + e).toBe(a);
    const night = composeObject('wall-right-window', {
      state: 'moon-left',
      lighting: lightingAt('night'),
    });
    const day = composeObject('wall-right-window', {
      state: 'moon-left',
      lighting: lightingAt('day'),
    });
    expect(hashImage(night)).not.toBe(hashImage(day));
  });

  it('bands are steps: the band is the last one whose start ≤ minute, modes map to noite / tarde', () => {
    expect(lightingAt(0).id).toBe('madrugada');
    expect(lightingAt(299).id).toBe('madrugada');
    expect(lightingAt(300).id).toBe('amanhecer');
    expect(lightingAt(12 * 60).id).toBe('tarde');
    expect(lightingAt(23 * 60 + 59).id).toBe('noite');
    expect(lightingAt('night').id).toBe('noite');
    expect(lightingAt('day').id).toBe('tarde');
    expect(lightingAt('auto', 8 * 60).id).toBe('manha');
    expect(lightingData.bands.map((b) => b.from)).toEqual(
      [...lightingData.bands.map((b) => b.from)].sort((x, y) => x - y),
    );
    expect(bandById('noite').ambient).toEqual({ mul: '#ffffff', add: '#000000' });
  });

  it('light pools are 2:1 ellipses with 2–3 constant rings (no smooth gradient)', () => {
    const src = {
      id: 'p',
      layer: 'pool' as const,
      kind: 'lamp' as const,
      offset: [0, 0] as const,
      radius: 40,
      color: 'primary.500',
      rings: [
        { r: 1, intensity: 0.1 },
        { r: 0.5, intensity: 0.3 },
      ],
    };
    const band = lightingAt('night');
    const inner = lightAt(src, band, 5, 0);
    const outer = lightAt(src, band, 30, 0);
    expect(lightAt(src, band, 6, 0)).toEqual(inner);
    expect(lightAt(src, band, 25, 0)).toEqual(outer);
    expect(inner).not.toEqual(outer);
    expect(lightAt(src, band, 0, 21)).toBeNull(); // beyond the vertical radius (40 / 2)
    // By day the lamps stay on at half strength: without them the islands lose their key light and the day reads
    // darker than the night (lead review, pixel-art.md 1.0.1).
    const day = lightAt(src, lightingAt('day'), 5, 0);
    expect(day).not.toBeNull();
    expect(day?.[0]).toBeLessThan(inner?.[0] ?? 0);
  });
});

describe('pixel text', () => {
  it('covers ASCII, the PT-BR accents, … — – “ ” ‘ ’ º ª · • × and the arrows', () => {
    const need = [
      ...Array.from({ length: 95 }, (_, i) => String.fromCodePoint(0x20 + i)),
      ...Array.from('áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ'),
      ...Array.from('…—–“”‘’ºª·•×←→↑↓'),
    ];
    const covered = new Set(coveredCharacters());
    for (const ch of need) expect(covered.has(ch), ch).toBe(true);
  });

  it('measures widths with 1 px tracking and the 11 px line; "…" is a single glyph', () => {
    expect(measurePixelText('A')).toEqual({ width: 5, height: 11, glyphs: 1 });
    expect(measurePixelText('AA').width).toBe(11);
    expect(measurePixelText('i').width).toBe(1);
    expect(pixelGlyphs('Pensando…')).toHaveLength(9);
    expect(measurePixelText('Te').width).toBe(
      measurePixelText('T').width + 1 + measurePixelText('e').width - 1,
    );
    const img = renderPixelText('Ação');
    expect(img.height).toBe(11);
    expect(img.width).toBe(measurePixelText('Ação').width);
  });

  it('turns control, bidi, zero-width and missing characters into the fallback glyph (never drawn as such)', () => {
    expect(pixelGlyphs('a‮b')).toEqual(['a', FALLBACK, 'b']);
    expect(pixelGlyphs('x\u0007\ny')).toEqual(['x', FALLBACK, FALLBACK, 'y']);
    expect(pixelGlyphs('​⁦﻿')).toEqual([FALLBACK, FALLBACK, FALLBACK]);
    expect(pixelGlyphs('☃')).toEqual([FALLBACK]);
    expect(pixelGlyphs('á')).toEqual(['á']); // NFC first
    expect(pixelGlyphs('́')).toEqual([FALLBACK]);
  });
});

describe('scene UI', () => {
  it('fits 28 characters in one speech balloon line and anchors the balloon on the tail tip', () => {
    const text = 'Editando apps/web/page.tsx …'.slice(0, 28);
    const b = composeBalloon('speech', { text, status: 'working' });
    expect(b.height).toBe(13 + 2);
    expect(b.width).toBeLessThanOrEqual(balloonData.maxContentWidth + 20);
    expect(b.anchor.y).toBe(b.height - 1);
    expect(composeBalloon('thought').width).toBeGreaterThan(0);
    expect(composeBalloon('status', { status: 'needs-you' }).height).toBeGreaterThan(9);
  });

  it('has 8 distinct 9 × 9 status icons; needs-you pulses in 2 frames and holds the halo frame when reduced', () => {
    const hashes = new Set<string>();
    for (const s of STATUS_IDS) {
      const icon = composeStatusIcon(s, 0);
      expect([icon.width, icon.height]).toEqual([statusIconData.size, statusIconData.size]);
      hashes.add(hashImage(icon));
    }
    expect(hashes.size).toBe(8);
    expect(statusIconData.icons['needs-you'].frames).toHaveLength(2);
    expect(hashImage(composeStatusIcon('needs-you', 1, { reducedMotion: true }))).toBe(
      hashImage(composeStatusIcon('needs-you', 0)),
    );
  });

  it('badges: area plate, gold border for leads, gold plate for the TechLead, neutral for visitors', () => {
    const at = (name: string, x: number, y: number) => {
      const p = getPixel(composeBadge(name), x, y);
      return `#${[p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    };
    expect(at('frontend-ui', 3, 3)).toBe(hexOf('area.frontend.400'));
    expect(at('lead-frontend', 1, 3)).toBe(hexOf('area.techlead.400'));
    expect(at('techlead', 3, 3)).toBe(hexOf('area.techlead.400'));
    expect(at('Explore', 3, 3)).toBe(hexOf('neutral.300'));
    expect(composeBadge('frontend-ui').height).toBe(sceneUiData.badge.height);
  });

  it('the selection ring contrasts ≥ 3:1 with every floor color', () => {
    const ring = composeSelectionRing();
    expect(ring.width).toBeGreaterThan(ring.height);
    for (const floor of [
      'neutral.800',
      'neutral.900',
      'primary.950',
      'primary.900',
      'primary.800',
    ]) {
      expect(
        contrast(hexOf(sceneUiData.selection.color), hexOf(floor)),
        floor,
      ).toBeGreaterThanOrEqual(sceneUiData.selection.minContrast);
    }
  });

  it('composes the building facade with the 4 window states', () => {
    const img = composeBuilding({
      windows: ['active', 'needs-you', 'ended', 'off'],
      columns: 4,
      floors: 1,
    });
    expect(img.width).toBe(4 * 26);
    expect(img.height).toBeGreaterThan(40);
  });
});
