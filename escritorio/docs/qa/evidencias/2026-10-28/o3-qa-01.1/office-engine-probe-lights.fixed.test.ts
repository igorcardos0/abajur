// Probe (scratchpad, not in the repository): PROPOSED shape of the same test. Same comparison, same coverage of pixels, but the
// loop compares plain numbers, collects up to 5 mismatches, and asserts ONCE per image (a mismatch still fails with the
// pixel and the values in the message).
import { bandById, layoutData, lightAt, lightingData } from 'C:/Users/igord/Desktop/AGENTES/escritorio/packages/brand-assets/src/pixel/index.ts';
import { describe, expect, it } from 'vitest';

import { bakeLight, collectLights } from 'C:/Users/igord/Desktop/AGENTES/escritorio/packages/office-engine/src/render/lights.ts';

const lights = collectLights(layoutData);

describe('probe: proposed shape', () => {
  it('baked images equal lightAt pixel by pixel (one assertion per image)', () => {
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
        const mismatches: string[] = [];
        for (let py = 0; py < image.height; py++) {
          for (let px = 0; px < image.width; px++) {
            const want = lightAt(light.source, band, x + px + 0.5 - light.cx, y + py + 0.5 - light.cy);
            const i = (py * image.width + px) * 4;
            const [r, g, b, a] = [image.data[i], image.data[i + 1], image.data[i + 2], image.data[i + 3]];
            const ok = want
              ? r === want[0] && g === want[1] && b === want[2] && a === 255
              : r === 0 && g === 0 && b === 0 && a === 0;
            if (want) lit++;
            if (!ok && mismatches.length < 5) mismatches.push(`(${String(px)},${String(py)}) got [${String(r)},${String(g)},${String(b)},${String(a)}]`);
          }
        }
        expect(mismatches, `${light.owner} in ${band.id}`).toEqual([]);
        expect(lit).toBeGreaterThan(0);
      }
    }
  });
});
