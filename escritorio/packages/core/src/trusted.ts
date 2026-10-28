// Entry `@escritorio/core/trusted` (SEC-009): the explicit trust boundary for events that are already masked
// (store, IPC of the main process, fixtures). Kept out of the main entry so its use is visible and lintable.
export { isRedacted, trustRedacted, type TrustedSource } from './redacted.ts';
