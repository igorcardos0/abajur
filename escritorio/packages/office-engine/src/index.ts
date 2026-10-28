// @escritorio/office-engine: isometric office scene (PixiJS). Public contract: ../API.md and ./api.ts.
export type * from './api.ts';
export { OFFICE_API_VERSION, OfficeError } from './errors.ts';
export { createOffice } from './office.ts';
export {
  exposePerfHook,
  PERF_HOOK_KEY,
  type EscritorioPerfHook,
  type PerfHookOptions,
} from './perf-hook.ts';
