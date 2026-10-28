// Playwright test with a `desktop` fixture: one freshly launched app per test, closed in the teardown.
// Import `test` and `expect` from here in every spec.
import { expect, test as base, type TestInfo } from '@playwright/test';

import { launchApp, type AppHandle } from './launch.ts';

export { expect };

/** True when the test failed or timed out (anything other than the outcome the test expects). */
function failed(testInfo: TestInfo): boolean {
  return testInfo.status !== testInfo.expectedStatus;
}

/**
 * Stops tracing, keeping the zip only for a failed test (Playwright's own `trace: retain-on-failure` covers
 * browser contexts it creates, not an `_electron` app launched by us). Returns the trace path when kept.
 */
async function finishTrace(handle: AppHandle, testInfo: TestInfo): Promise<void> {
  if (!failed(testInfo)) {
    await handle.app
      .context()
      .tracing.stop()
      .catch(() => undefined);
    return;
  }
  const tracePath = testInfo.outputPath('trace.zip');
  await handle.app
    .context()
    .tracing.stop({ path: tracePath })
    .then(() => testInfo.attach('trace', { path: tracePath, contentType: 'application/zip' }))
    .catch(() => undefined);
}

/** Attaches the artifacts that explain a failure: main log, console, last screenshot. */
async function attachFailureArtifacts(handle: AppHandle, testInfo: TestInfo): Promise<void> {
  await testInfo.attach('main-process.log', {
    body: handle.mainLog.toString(),
    contentType: 'text/plain',
  });
  await testInfo.attach('renderer-console.log', {
    body: handle.consoleLines.join('\n'),
    contentType: 'text/plain',
  });
  try {
    await testInfo.attach('window.png', {
      body: await handle.page.screenshot(),
      contentType: 'image/png',
    });
  } catch {
    // The window may already be gone (the crash is the failure): the logs above are what is left.
  }
}

export const test = base.extend<{ desktop: AppHandle }>({
  // Playwright requires the first argument of a fixture to be a destructuring pattern, even when empty.
  // eslint-disable-next-line no-empty-pattern
  desktop: async ({}, use, testInfo) => {
    const handle = await launchApp();
    await handle.app.context().tracing.start({ screenshots: true, snapshots: true });
    try {
      await use(handle);
    } finally {
      if (failed(testInfo)) await attachFailureArtifacts(handle, testInfo);
      await finishTrace(handle, testInfo);
      await handle.close();
    }
  },
});
