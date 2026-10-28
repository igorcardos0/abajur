// Side-effect module (task O4-IN-02.1): every child process started by THIS Node process gets `windowsHide: true`
// unless the caller says otherwise. electron-builder (builder-util `exec`/`spawn`, cross-spawn) starts makensis and
// other tools without that option; on a machine in use a console window must never flash (regras-paralelo §4.1).
// Import it before electron-builder. It patches the CommonJS `child_process` object, which is what electron-builder
// (CommonJS) and cross-spawn call at run time, and syncs the ESM named exports.
import { createRequire, syncBuiltinESMExports } from 'node:module';

type AnyFunction = (...args: unknown[]) => unknown;

const require = createRequire(import.meta.url);
const childProcess = require('node:child_process') as Record<string, AnyFunction>;

/** Returns `args` with `windowsHide: true` added to the options object (created when absent). */
export function withWindowsHide(args: unknown[], optionsIndex: number): unknown[] {
  const copy = [...args];
  const candidate = copy[optionsIndex];
  if (typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate)) {
    copy[optionsIndex] = { windowsHide: true, ...(candidate as Record<string, unknown>) };
  } else if (typeof candidate === 'function' || candidate === undefined) {
    copy.splice(optionsIndex, 0, { windowsHide: true });
  } else {
    // `null` options: replace with the default.
    copy[optionsIndex] = { windowsHide: true };
  }
  return copy;
}

/** Index of the options argument: after the optional `args` array (spawn/execFile/fork) or after the command (exec). */
function optionsIndex(name: string, args: unknown[]): number {
  if (name === 'exec' || name === 'execSync') return 1;
  return Array.isArray(args[1]) ? 2 : 1;
}

const PATCHED = Symbol.for('escritorio.hideChildWindows');
if (!(PATCHED in childProcess)) {
  for (const name of [
    'spawn',
    'spawnSync',
    'execFile',
    'execFileSync',
    'exec',
    'execSync',
    'fork',
  ]) {
    const original = childProcess[name];
    if (typeof original !== 'function') continue;
    const patched = function patched(this: unknown, ...args: unknown[]): unknown {
      return original.apply(this, withWindowsHide(args, optionsIndex(name, args)));
    };
    // Keep `util.promisify.custom` (exec/execFile resolve `{ stdout, stderr }` through it) and any other symbol.
    for (const symbol of Object.getOwnPropertySymbols(original)) {
      Object.defineProperty(patched, symbol, {
        value: (original as unknown as Record<symbol, unknown>)[symbol],
      });
    }
    childProcess[name] = patched;
  }
  Object.defineProperty(childProcess, PATCHED, { value: true });
  syncBuiltinESMExports();
}
