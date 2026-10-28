// Public entry of @escritorio/hooks: installer and uninstaller of the Escritorio hooks in Claude Code's settings.json.
// Every function receives its paths explicitly; none has a default that points at a real Claude or Escritorio folder.
export { install, uninstall, dryRun, verify, status } from './installer.ts';
export type {
  DryRunEntry,
  DryRunOptions,
  DryRunResult,
  InstallOptions,
  InstallResult,
  InstallState,
  SettingsVerification,
  StatusOptions,
  StatusResult,
  UninstallOptions,
  UninstallResult,
  VerifyOptions,
  VerifyResult,
} from './installer.ts';

export { resolveSettingsPath } from './paths.ts';
export type { ResolveSettingsPathOptions } from './paths.ts';

export { restoreBackup, listBackups, BACKUP_KEEP } from './backup.ts';
export type { RestoreBackupOptions } from './backup.ts';

export { ensureDataDirs } from './data-dirs.ts';
export type { DataDirs, EnsureDataDirsOptions } from './data-dirs.ts';

export { writeHookConfig, buildHookConfig, HOOK_CONFIG_FILE } from './hook-config.ts';
export type { HookConfig, WriteHookConfigOptions } from './hook-config.ts';

export { createManifest, verifyManifest, MANIFEST_FILE } from './manifest.ts';
export type {
  CreateManifestOptions,
  Manifest,
  ManifestFileEntry,
  ManifestMismatch,
  ManifestMismatchReason,
  ManifestVerification,
} from './manifest.ts';

export {
  buildHooksPlan,
  renderHooksBlock,
  OBSERVED_EVENTS,
  HOOK_MARKER_ARG,
  OBSERVE_TIMEOUT_SECONDS,
  CTL_TIMEOUT_SECONDS,
  CTL_MAX_WAIT_MS,
} from './hooks-block.ts';
export type { BuildPlanOptions, HookPlanEntry } from './hooks-block.ts';

export { HooksInstallError, isHooksInstallError } from './errors.ts';
export type { HooksErrorCode, HooksInstallErrorOptions } from './errors.ts';
