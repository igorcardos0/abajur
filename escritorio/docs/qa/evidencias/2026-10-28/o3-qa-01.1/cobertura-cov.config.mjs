// QA coverage harness (O3-QA-01.1): runs a package's own Vitest config with the V8 coverage provider loaded by absolute path
// (customProviderModule), because only packages/core declares @vitest/coverage-v8 and nothing may be installed.
// Nothing is written to the repository: reports go to COV_OUT (scratchpad).
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { COV_PKG, COV_OUT } = process.env;
if (!COV_PKG || !COV_OUT) throw new Error('COV_PKG / COV_OUT missing');
const PROVIDER =
  'file:///C:/Users/igord/Desktop/AGENTES/escritorio/node_modules/.pnpm/@vitest+coverage-v8@5.0.5_vitest@5.0.5/node_modules/@vitest/coverage-v8/dist/index.js';

let base = {};
const cfg = `${COV_PKG}/vitest.config.ts`;
if (existsSync(cfg)) base = (await import(pathToFileURL(cfg).href)).default;

export default {
  ...base,
  root: COV_PKG,
  test: {
    ...(base.test ?? {}),
    coverage: {
      enabled: true,
      provider: 'custom',
      customProviderModule: PROVIDER,
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        '**/*.test.{ts,tsx}',
        '**/*.bench.ts',
        '**/*.d.ts',
        '**/test-support*',
        '**/test-utils/**',
        '**/testing/**',
        '**/__fixtures__/**',
        '**/*.test-fixtures.ts',
        '**/testing.ts',
        'src/test/**',
        '**/messages.generated.ts',
      ],
      reporter: ['json-summary', 'json'],
      reportsDirectory: COV_OUT,
      thresholds: undefined,
    },
  },
};
