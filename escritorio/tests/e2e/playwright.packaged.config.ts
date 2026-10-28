// Playwright configuration of the PACKAGED-app hardening specs (SR-086, SR-134, SR-164; EL-13, EL-14). They are kept apart
// from playwright.config.ts because they drive the installer's output (`win-unpacked\Abajur.exe`, task O4-IN-02), not
// `apps/desktop/dist` with the Electron binary, and must skip as NAO_DISPONIVEL when that build does not exist yet.
//
//   pnpm --filter @escritorio/e2e exec playwright test -c playwright.packaged.config.ts
//
// Same rules as the main suite: retries 0, one worker, no fixed waits, and the isolation guard of the real settings.json.
import path from 'node:path';

import { defineConfig } from '@playwright/test';

const ARTIFACTS_DIR =
  process.env.E2E_ARTIFACTS_DIR ??
  path.join(import.meta.dirname, 'node_modules', '.cache', 'e2e-packaged');

export default defineConfig({
  testDir: './packaged',
  globalSetup: './helpers/global-setup.ts',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: process.env.CI !== undefined && process.env.CI !== '',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  outputDir: path.join(ARTIFACTS_DIR, 'test-results'),
  reporter: [['list']],
  projects: [{ name: 'packaged' }],
});
