import { defineConfig } from 'vitest/config';

// Coverage thresholds per module (O1-BE-02a): the reducer is the central algorithm (>= 90 %).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    benchmark: { include: ['src/**/*.bench.ts'] },
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/*.bench.ts', 'src/**/__fixtures__/**', 'src/**/test-utils/**'],
      reporter: ['text-summary', 'text'],
      thresholds: {
        'src/office-state/**': { lines: 90, branches: 90, functions: 90, statements: 90 },
      },
    },
  },
});
