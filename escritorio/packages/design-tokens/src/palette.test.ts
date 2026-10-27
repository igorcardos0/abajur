import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  AREA_IDS as BRAND_AREA_IDS,
  STATUS_IDS as BRAND_STATUS_IDS,
} from '@escritorio/brand-assets';
import { describe, expect, it } from 'vitest';
import { readTokensJson } from '../scripts/lib/build-outputs.ts';
import { AREA_IDS, STATUS_IDS } from './index.ts';

const require = createRequire(import.meta.url);
const palette: unknown = JSON.parse(
  readFileSync(require.resolve('@escritorio/brand-assets/palette/palette.json'), 'utf8'),
);

describe('primitive.color', () => {
  it('is an exact copy of @escritorio/brand-assets/palette/palette.json (run `pnpm sync:palette` if not)', () => {
    const tokens = readTokensJson() as { primitive: { color: unknown } };
    expect(tokens.primitive.color).toEqual(palette);
  });

  it('uses the same area and state ids as the brand assets', () => {
    expect([...AREA_IDS]).toEqual([...BRAND_AREA_IDS]);
    expect([...STATUS_IDS]).toEqual([...BRAND_STATUS_IDS]);
  });
});
