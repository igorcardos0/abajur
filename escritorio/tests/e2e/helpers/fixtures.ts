// Playwright test with a `desktop` fixture: one freshly launched app per test, closed in the teardown.
// Import `test` and `expect` from here in every spec.
//
// - `desktop`: the app, launched with default options in its own sandbox.
// - `launch`: for tests that need options (`beforeLaunch`, extra env) or a second launch on the same data; every app
//   launched through it gets the same failure artifacts and is closed (and its sandbox removed) in the teardown.
import { expect, test as base, type TestInfo } from '@playwright/test';

import { killAllCtl } from './ctl.ts';
import { launchApp, type AppHandle, type LaunchOptions } from './launch.ts';

export { expect };

/** True when the test failed or timed out (anything other than the outcome the test expects). */
function failed(testInfo: TestInfo): boolean {
  return testInfo.status !== testInfo.expectedStatus;
}

/**
 * Stops tracing, keeping the zip only for a failed test (Playwright's own `trace: retain-on-failure` covers
 * browser contexts it creates, not an `_electron` app launched by us).
 */
async function finishTrace(handle: AppHandle, testInfo: TestInfo, label: string): Promise<void> {
  if (!failed(testInfo)) {
    await handle.app
      .context()
      .tracing.stop()
      .catch(() => undefined);
    return;
  }
  const tracePath = testInfo.outputPath(`trace-${label}.zip`);
  await handle.app
    .context()
    .tracing.stop({ path: tracePath })
    .then(() =>
      testInfo.attach(`trace-${label}`, { path: tracePath, contentType: 'application/zip' }),
    )
    .catch(() => undefined);
}

/** Attaches the artifacts that explain a failure: main log, console, last screenshot. */
async function attachFailureArtifacts(
  handle: AppHandle,
  testInfo: TestInfo,
  label: string,
): Promise<void> {
  await testInfo.attach(`main-process-${label}.log`, {
    body: handle.mainLog.toString(),
    contentType: 'text/plain',
  });
  await testInfo.attach(`renderer-console-${label}.log`, {
    body: handle.consoleLines.join('\n'),
    contentType: 'text/plain',
  });
  try {
    await testInfo.attach(`window-${label}.png`, {
      body: await handle.page.screenshot(),
      contentType: 'image/png',
    });
  } catch {
    // The window may already be gone (the crash is the failure): the logs above are what is left.
  }
}

export type LaunchFunction = (options?: LaunchOptions) => Promise<AppHandle>;

export const test = base.extend<{ desktop: AppHandle; launch: LaunchFunction }>({
  // Playwright requires the first argument of a fixture to be a destructuring pattern, even when empty.
  // eslint-disable-next-line no-empty-pattern
  launch: async ({}, use, testInfo) => {
    const handles: AppHandle[] = [];
    const launch: LaunchFunction = async (options = {}) => {
      const handle = await launchApp(options);
      await handle.app.context().tracing.start({ screenshots: true, snapshots: true });
      handles.push(handle);
      return handle;
    };
    try {
      await use(launch);
    } finally {
      // A hook client held by a pause must never outlive its test.
      killAllCtl();
      // Last launched first: a reopened app releases the data before the app that owns the sandbox removes it.
      for (const [index, handle] of [...handles.entries()].reverse()) {
        const label = String(index + 1);
        if (failed(testInfo)) await attachFailureArtifacts(handle, testInfo, label);
        await finishTrace(handle, testInfo, label);
        await handle.close();
      }
    }
  },
  desktop: async ({ launch }, use) => {
    await use(await launch());
  },
});
