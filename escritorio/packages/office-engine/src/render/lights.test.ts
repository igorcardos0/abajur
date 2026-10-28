import { bandById, layoutData, lightAt, lightingData } from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import { activeLightsOf, bakeLight, collectLights, lightIsOn } from './lights.ts';

const lights = collectLights(layoutData);

describe('lights (pixel-art.md §4.2, §11)', () => {
  it('collects the 81 light sources of the default layout (29 pools, 52 glows)', () => {
    expect(lights).toHaveLength(81);
    expect(lights.filter((l) => l.source.layer === 'pool')).toHaveLength(29);
    expect(lights.filter((l) => l.source.layer === 'glow')).toHaveLength(52);
  });

  it('baked images equal lightAt pixel by pixel (same pixel centers as composeScene)', () => {
    const samples = [
      lights.find((l) => l.object === 'desk-lamp' && l.source.layer === 'pool'),
      lights.find((l) => l.object === 'floor-lamp' && l.source.layer === 'glow'),
      lights.find((l) => l.object === 'crt'),
      lights.find((l) => l.object === 'wall-right-window'),
    ];
    for (const band of lightingData.bands.map((b) => bandById(b.id))) {
      for (const light of samples) {
        if (!light) throw new Error('sample light missing');
        const baked = bakeLight(light, band);
        if (!baked) throw new Error(`${light.owner} not baked in ${band.id}`);
        const { image, x, y } = baked;
        let lit = 0;
        for (let py = 0; py < image.height; py++) {
          for (let px = 0; px < image.width; px++) {
            const want = lightAt(
              light.source,
              band,
              x + px + 0.5 - light.cx,
              y + py + 0.5 - light.cy,
            );
            const i = (py * image.width + px) * 4;
            const got = [image.data[i], image.data[i + 1], image.data[i + 2], image.data[i + 3]];
            if (want) {
              lit++;
              expect(got).toEqual([want[0], want[1], want[2], 255]);
            } else expect(got).toEqual([0, 0, 0, 0]);
          }
        }
        expect(lit).toBeGreaterThan(0);
      }
    }
  });

  it('a band that zeroes a kind of light bakes nothing', () => {
    const light = lights.find((l) => l.object === 'crt');
    if (!light) throw new Error('crt light');
    const band = { ...bandById('noite'), lights: { lamp: 1, crt: 0, window: 1 } };
    expect(bakeLight(light, band)).toBeNull();
  });

  it('lamp off and CRT off do not light (scene.ts activeLights); walls always collect', () => {
    expect(activeLightsOf('desk-lamp', 'off')).toHaveLength(0);
    expect(activeLightsOf('desk-lamp', 'on').length).toBeGreaterThan(0);
    expect(activeLightsOf('crt', 'off')).toHaveLength(0);
    expect(activeLightsOf('crt', 'error').length).toBeGreaterThan(0);
    const crt = lights.find((l) => l.object === 'crt');
    const window = lights.find((l) => l.wall);
    if (!crt || !window) throw new Error('lights');
    expect(lightIsOn(crt, 'off')).toBe(false);
    expect(lightIsOn(crt, 'code')).toBe(true);
    expect(lightIsOn(window, 'whatever')).toBe(true);
  });

  it('instances with the same source and sub-pixel phase share a baked image', () => {
    const crts = lights.filter((l) => l.object === 'crt');
    expect(new Set(crts.map((l) => l.bakeKey)).size).toBeLessThan(crts.length);
  });
});
