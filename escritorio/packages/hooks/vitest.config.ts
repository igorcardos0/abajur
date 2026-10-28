import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The property tests run thousands of cases against real temporary files.
    testTimeout: 60_000,
  },
});
