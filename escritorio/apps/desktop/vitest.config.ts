import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@escritorio/desktop',
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Copies the native hook once per run, so a recompile of target/release cannot change the exe under the tests
    // (QA-122); tests read the copy through pinnedHookBinDir() in src/main/ingest/test-support.ts.
    globalSetup: ['./src/testing/pinned-hook-global-setup.ts'],
  },
});
