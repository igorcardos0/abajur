// Playwright configuration for the E2E suite of the Escritório desktop app (Playwright for Electron).
//
// Rules of this suite:
// - retries: 0 (a flaky test must fail, not hide);
// - one app per test, each with its own userData directory (helpers/isolate-user-data.cjs), so no state or
//   single-instance lock is shared; workers stays at 1 by default (windows take focus and GPU) and can be raised
//   with --workers=N once the suite grows;
// - nothing waits a fixed time: only web-first assertions and state waits;
// - traces/screenshots only for failures (fixtures.ts; see README.md).
import path from 'node:path';

import { defineConfig } from '@playwright/test';

// Run artifacts (traces, screenshots, HTML report) go under node_modules/.cache, which git, Prettier, ESLint
// and tsc already ignore: the root `pnpm lint` (prettier --check .) never sees generated files. CI sets
// E2E_ARTIFACTS_DIR to a path it uploads.
const ARTIFACTS_DIR =
  process.env.E2E_ARTIFACTS_DIR ?? path.join(import.meta.dirname, 'node_modules', '.cache', 'e2e');

export default defineConfig({
  testDir: './specs',
  // Stamps the real ~/.claude/settings.json before the suite and compares it after (isolation guard).
  globalSetup: './helpers/global-setup.ts',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: process.env.CI !== undefined && process.env.CI !== '',
  // Upper bound for one test, including app launch. Not a wait: tests proceed as soon as the state is reached.
  timeout: 60_000,
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      // Tolerance: at most 0.1 % of the pixels may differ (anti-aliasing noise); a real layout or colour
      // change is far above that. Tighten, never loosen, and document any per-test override.
      maxDiffPixelRatio: 0.001,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
    },
  },
  // Baselines live next to the spec, one per platform: specs/visual/<file>-snapshots/<name>-<platform>.png.
  // Generate them in the same environment as CI, review them by eye, then commit them.
  snapshotPathTemplate:
    '{snapshotDir}/{testFileDir}/{testFileName}-snapshots/{arg}-{platform}{ext}',
  outputDir: path.join(ARTIFACTS_DIR, 'test-results'),
  reporter: [
    ...(process.env.CI ? ([['github']] as const) : []),
    ['list'],
    ['html', { open: 'never', outputFolder: path.join(ARTIFACTS_DIR, 'playwright-report') }],
  ],
  projects: [{ name: 'electron' }],
});
