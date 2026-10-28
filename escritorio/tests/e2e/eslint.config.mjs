import { node } from '@escritorio/config/eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig(
  // Playwright output (bundled report viewer, traces, screenshots) is not source code.
  globalIgnores(['test-results/', 'playwright-report/', 'blob-report/']),
  ...node(import.meta.dirname),
);
