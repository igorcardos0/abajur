// Public entry of the hooks configuration of the main (O2-BE-03c.3). See hooks-config.ts and ports.ts.
export {
  createHooksConfig,
  previewLine,
  uninstallHooks,
  type HooksConfigOptions,
} from './hooks-config.ts';
export {
  HOOKS_BIN_DIR_VARIABLE,
  PACKAGED_HOOKS_DIR_NAME,
  SETTINGS_PATH_VARIABLE,
  STAGED_HOOKS_SEGMENTS,
  resolveHooksLocation,
  type HooksLocation,
  type HooksLocationInput,
} from './paths.ts';
export { hooksErrorCode, hooksProblem } from './problems.ts';
export {
  UNINSTALL_HOOKS_FLAG,
  isUninstallHooksMode,
  runUninstallHooksMode,
  type UninstallExitCode,
  type UninstallModeOptions,
} from './uninstall-mode.ts';
export type * from './ports.ts';
