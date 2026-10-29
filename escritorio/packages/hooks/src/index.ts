// Public entry of @escritorio/hooks: installer and uninstaller of the Escritorio hooks in Claude Code's settings.json.
// Every function receives its paths explicitly; none has a default that points at a real Claude or Escritorio folder.
export { install, uninstall, dryRun, verify, status, reconcileHookConfig } from './installer.ts';
export type {
  ControlStatus,
  DryRunEntry,
  DryRunOptions,
  DryRunResult,
  HookConfigPreviousState,
  HooksReconcileOutcome,
  InstallOptions,
  InstallResult,
  InstallState,
  ReconcileOptions,
  ReconcileResult,
  SettingsVerification,
  StatusOptions,
  StatusResult,
  UninstallOptions,
  UninstallResult,
  VerifyOptions,
  VerifyResult,
} from './installer.ts';

export { resolveSettingsPath, resolveProfileHome } from './paths.ts';
export type { ResolveSettingsPathOptions } from './paths.ts';

// USO-01: the folder of the hooks outside AppData (`%USERPROFILE%\.abajur`).
export {
  HOOKS_CONTROL_DIR_NAME,
  HOOKS_DIAG_DIR_NAME,
  HOOKS_DIR_NAME,
  HOOKS_KEY_FILE_NAME,
  HOOKS_SPOOL_DIR_NAME,
  ensureHooksDirs,
  hooksDirsOf,
  inspectHooksDirs,
  resolveHooksDataDir,
} from './hooks-dirs.ts';
export type {
  EnsureHooksDirsOptions,
  HooksDirs,
  HooksDirsInspection,
  LstatFn,
  ResolveHooksDataDirOptions,
} from './hooks-dirs.ts';

// USO-01: the diagnostic files the native hooks write when they fail (`<hooksDir>\diag`).
export {
  HOOK_DIAG_HOOKS,
  HOOK_DIAG_MAX_LINE_BYTES,
  HOOK_DIAG_READ_LIMIT,
  HOOK_DIAG_ROTATE_BYTES,
  HOOK_FAILURE_REASONS,
  archiveHookFailures,
  hookDiagFileNames,
  hookFailureReason,
  readHookFailures,
} from './hook-diag.ts';
export type {
  ArchiveHookFailuresOptions,
  HookDiagFileNames,
  HookDiagFs,
  HookDiagHook,
  HookDiagLstatFn,
  HookFailureReason,
  HookFailureSummary,
  ReadHookFailuresOptions,
} from './hook-diag.ts';

export { restoreBackup, listBackups, BACKUP_KEEP } from './backup.ts';
export type { RestoreBackupOptions } from './backup.ts';

export { ensureDataDirs } from './data-dirs.ts';
export type { DataDirs, EnsureDataDirsOptions } from './data-dirs.ts';

export {
  writeHookConfig,
  buildHookConfig,
  readHookConfig,
  parseHookConfig,
  inspectControl,
  inspectHookConfigPaths,
  expectedHookPaths,
  HOOK_CONFIG_FILE,
  HOOK_CONFIG_MAX_BYTES,
  HOOK_CONFIG_MAX_IMAGES,
} from './hook-config.ts';
export type {
  ControlInspection,
  ControlWarning,
  HookConfig,
  HookConfigPathsState,
  ParsedHookConfig,
  ReadHookConfigResult,
  WriteHookConfigOptions,
} from './hook-config.ts';

export { createManifest, verifyManifest, updateManifestEntry, MANIFEST_FILE } from './manifest.ts';
export type {
  CreateManifestOptions,
  Manifest,
  ManifestFileEntry,
  ManifestMismatch,
  ManifestMismatchReason,
  ManifestUpdatableFile,
  ManifestVerification,
  UpdateManifestEntryOptions,
  UpdateManifestEntryResult,
  VerifyManifestOptions,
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
