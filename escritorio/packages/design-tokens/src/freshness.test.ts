import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildOutputs, OUTPUT_FILES, REPO_DIR } from '../scripts/lib/build-outputs.ts';

describe('generated/ is fresh', () => {
  it('matches a new Style Dictionary build of tokens.json (run `pnpm --filter @escritorio/design-tokens build`)', async () => {
    const outputs = await buildOutputs();
    expect(Object.keys(outputs).sort()).toEqual(Object.values(OUTPUT_FILES).sort());
    for (const [relativePath, expected] of Object.entries(outputs)) {
      const actual = readFileSync(join(REPO_DIR, relativePath), 'utf8');
      expect(actual, `${relativePath} is stale`).toBe(expected);
    }
  }, 60_000);
});
