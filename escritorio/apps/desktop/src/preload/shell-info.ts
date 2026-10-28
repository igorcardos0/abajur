// `window.escritorioShell` marker (pedido O2-FE-02 P-1). Pure, no Electron import: the main imports
// `perfAdditionalArguments` to build `webPreferences.additionalArguments`, the preload imports `createShellInfo` and
// reads its own `process.argv` (the sandboxed preload has `process.argv`, and Electron appends the additional arguments
// to it). Never part of `EscritorioApi` nor of `IPC_METHOD_NAMES`: it is data only, frozen.

/** Switch the main passes to the renderer when it runs with `ESCRITORIO_PERF=1` (RNF-04 fps hook). */
export const PERF_SWITCH = '--escritorio-perf=1';

export interface ShellInfo {
  readonly preload: 'escritorio';
  readonly version: 1;
  /** True only when the main started with `ESCRITORIO_PERF=1`: the renderer may install `window.__escritorioPerf`. */
  readonly perfHook: boolean;
}

/** `ESCRITORIO_PERF=1` exactly (no other value turns it on). */
export function perfEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.ESCRITORIO_PERF === '1';
}

/** For `webPreferences.additionalArguments` of the main window: `[PERF_SWITCH]` or nothing. */
export function perfAdditionalArguments(
  env: Readonly<Record<string, string | undefined>>,
): string[] {
  return perfEnabled(env) ? [PERF_SWITCH] : [];
}

/** The frozen marker; `perfHook` only from the exact switch (a page cannot add arguments to the renderer). */
export function createShellInfo(argv: readonly string[]): ShellInfo {
  return Object.freeze({
    preload: 'escritorio',
    version: 1,
    perfHook: argv.includes(PERF_SWITCH),
  });
}
