import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@escritorio/desktop',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
