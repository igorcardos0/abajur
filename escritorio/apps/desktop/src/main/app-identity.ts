// Windows identity of the app (O2-IN-05.1). Pure module: the caller passes `app` and `process.platform`.
//
// The AppUserModelID ties the app to its taskbar entry, its Start menu shortcut and its toast notifications. Without
// it a notification shows the name of the host process (electron.exe) and clicking it cannot activate the app. The
// installer (task O4) MUST register the same id (electron-builder `appId`, which becomes the AppUserModelID of the
// NSIS shortcut), otherwise the installed app and the notifications would be two different identities.
//
// GT-18 (O4-IN-02.1): the packaged TEST build ("Abajur Teste") is a separate product with its own id, so it can be
// installed next to the release build without sharing shortcuts, notifications or the uninstall entry. The id comes
// from `TEST_BUILD` (src/main/build-mode.ts); apps/desktop/electron-builder.config.mjs uses the same two values.
import { TEST_BUILD } from './build-mode.ts';

/** Stable id, reverse-DNS style. Never change it after a release: users' notification settings are keyed by it. */
export const APP_USER_MODEL_ID = 'app.escritorio.desktop';

/** Id of the packaged test build (GT-18): `appId` of the "Abajur Teste" installer. */
export const TEST_APP_USER_MODEL_ID = 'app.escritorio.desktop.test';

/**
 * Logged once at start-up by the packaged test build, and only by it. scripts/lib/bundle-checks.ts requires it in the
 * `dist/` of a test build and refuses it in a release `dist/` (the line exists only inside `if (TEST_BUILD)`, which the
 * release build compiles out).
 */
export const TEST_BUILD_LOG_LINE = '[main] test build';

/** What `setAppUserModelId` needs from Electron's `app`. */
export interface AppIdentityTarget {
  setAppUserModelId(id: string): void;
}

/** The AppUserModelID of a build flavour. */
export function appUserModelIdFor(testBuild: boolean): string {
  return testBuild ? TEST_APP_USER_MODEL_ID : APP_USER_MODEL_ID;
}

/**
 * Registers the AppUserModelID. Windows only (`process.platform === 'win32'`), packaged or not: in development the
 * toast then carries the same name. Call it before `app.whenReady()` / before the first notification (index.ts calls it
 * once, at start-up). The test build also logs {@link TEST_BUILD_LOG_LINE} here, on every platform.
 * Returns whether the id was set.
 */
export function applyAppUserModelId(
  target: AppIdentityTarget,
  platform: NodeJS.Platform,
  testBuild: boolean = TEST_BUILD,
  log: (line: string) => void = (line) => {
    console.warn(line);
  },
): boolean {
  // The literal must stay behind the build constant itself (not only the parameter): the release build drops it.
  if (TEST_BUILD) log(`${TEST_BUILD_LOG_LINE} (AppUserModelID ${TEST_APP_USER_MODEL_ID})`);
  if (platform !== 'win32') return false;
  target.setAppUserModelId(appUserModelIdFor(testBuild));
  return true;
}
