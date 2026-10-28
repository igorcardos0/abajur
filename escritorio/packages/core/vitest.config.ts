import { defineConfig } from 'vitest/config';

/**
 * `vitest run --coverage` (script test:coverage): V8 instrumentation slows the engine several times, so the ReDoS file
 * (recheck static analysis + CPU budgets) is left to `pnpm test`, and the time-budget tests skip themselves
 * (CORE_COVERAGE_RUN). Coverage thresholds are about the logic, which every other test still exercises.
 */
const coverageRun = process.argv.some((a) => a === '--coverage' || a.startsWith('--coverage.'));
/**
 * QA-105: `vitest run --mode budget` (script test:budget) runs the CPU/time budgets at their exact value; the ordinary
 * run only fails at 10x (src/test-utils/budget.ts).
 */
const budgetRun = process.argv.some((a, i, all) => a === '--mode=budget' || (a === '--mode' && all[i + 1] === 'budget'));

// Coverage thresholds per module (O1-BE-02a): the reducer is the central algorithm (>= 90 %).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: coverageRun
      ? ['src/redact/redos.test.ts', '**/node_modules/**']
      : ['**/node_modules/**'],
    env: { ...(coverageRun ? { CORE_COVERAGE_RUN: '1' } : {}), ...(budgetRun ? { CORE_BUDGET_RUN: '1' } : {}) },
    benchmark: { include: ['src/**/*.bench.ts'] },
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.bench.ts',
        'src/**/__fixtures__/**',
        'src/**/test-utils/**',
      ],
      reporter: ['text-summary', 'text'],
      thresholds: {
        'src/office-state/**': { lines: 90, branches: 90, functions: 90, statements: 90 },
      },
    },
  },
});
