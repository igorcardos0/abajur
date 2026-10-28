// The two values of @escritorio/contracts the smoke needs at run time. Re-exported from a plain .mjs with a hand-written
// declaration (contracts-runtime.d.mts) so that `tsc -p scripts` does not pull the whole contracts source into the
// TypeScript program of scripts/ (it uses the DOM lib, and packages/contracts/src/ids.ts does not type-check under it).
export { IPC_METHOD_NAMES, uuidv7 } from '@escritorio/contracts';
