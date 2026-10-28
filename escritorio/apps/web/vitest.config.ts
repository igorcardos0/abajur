import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // Next compiles JSX with `jsx: preserve`; Vitest needs the automatic runtime.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    name: '@escritorio/web',
    // jsdom for everything: component tests are the rule here, and pure-logic tests do not mind.
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
