import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@escritorio/perf',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
