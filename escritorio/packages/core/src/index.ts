// Public entry of @escritorio/core (browser-safe: no node:* import anywhere under src/ outside tests and benches).
// The redact engine is exported separately as "@escritorio/core/redact" (used by the main process and workers).
export * from './ports.ts';
export { isRedacted } from './redacted.ts';
export * from './office-state/index.ts';
export * from './balloon/index.ts';
export * from './metrics/index.ts';
