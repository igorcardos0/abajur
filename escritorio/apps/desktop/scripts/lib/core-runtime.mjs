// The one value of @escritorio/core that stage:hooks needs at run time: the REDACT_VERSION of the main process.
// Re-exported from a plain .mjs with a hand-written declaration (core-runtime.d.mts) so that `tsc -p scripts` does not
// pull the core and contracts sources into the TypeScript program of scripts/ (same reason as contracts-runtime.mjs).
export { REDACT_VERSION } from '@escritorio/core/redact';
