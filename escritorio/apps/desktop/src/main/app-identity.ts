// Windows identity of the app (O2-IN-05.1). Pure module: the caller passes `app` and `process.platform`.
//
// The AppUserModelID ties the app to its taskbar entry, its Start menu shortcut and its toast notifications. Without
// it a notification shows the name of the host process (electron.exe) and clicking it cannot activate the app. The
// installer (task O4) MUST register the same id (electron-builder `appId`, which becomes the AppUserModelID of the
// NSIS shortcut), otherwise the installed app and the notifications would be two different identities.

/** Stable id, reverse-DNS style. Never change it after a release: users' notification settings are keyed by it. */
export const APP_USER_MODEL_ID = 'app.escritorio.desktop';

/** What `setAppUserModelId` needs from Electron's `app`. */
export interface AppIdentityTarget {
  setAppUserModelId(id: string): void;
}

/**
 * Registers the AppUserModelID. Windows only (`process.platform === 'win32'`), packaged or not: in development the
 * toast then carries the same name. Call it before `app.whenReady()` / before the first notification.
 * Returns whether the id was set.
 */
export function applyAppUserModelId(target: AppIdentityTarget, platform: NodeJS.Platform): boolean {
  if (platform !== 'win32') return false;
  target.setAppUserModelId(APP_USER_MODEL_ID);
  return true;
}
