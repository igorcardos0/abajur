// Probe (scratchpad, not in the repository): the ORIGINAL assertion shape of packages/office-engine/src/render/lights.test.ts
// ("baked images equal lightAt pixel by pixel"), copied verbatim, to time it in isolation.
import { bandById, layoutData, lightAt, lightingData } from 'C:/Users/igord/Desktop/AGENTES/escritorio/packages/brand-assets/src/pixel/index.ts';
import { describe, expect, it } from 'vitest';

import { bakeLight, collectLights } from 'C:/Users/igord/Desktop/AGENTES/escritorio/packages/office-engine/src/render/lights.ts';

const lights = collectLights(layoutData);

describe('probe: original shape', () => {
  it('baked images equal lightAt pixel by pixel (expect per pixel)', () => {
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
            const want = lightAt(light.source, band, x + px + 0.5 - light.cx, y + py + 0.5 - light.cy);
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
});
