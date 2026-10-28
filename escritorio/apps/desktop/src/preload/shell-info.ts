// `window.escritorioShell` marker (pedido O2-FE-02 P-1). Pure, no Electron import: the main imports
// `perfAdditionalArguments` to build `webPreferences.additionalArguments`, the preload imports `createShellInfo` and
// reads its own `process.argv` (the sandboxed preload has `process.argv`, and Electron appends the additional arguments
// to it). Never part of `EscritorioApi` nor of `IPC_METHOD_NAMES`: it is data only, frozen.

/** Switch the main passes to the renderer when it runs with `ESCRITORIO_PERF=1` (RNF-04 fps hook). */
export const PERF_SWITCH = '--escritorio-perf=1';

/**
 * Prefix of the switch of the deterministic scene mode (QA-220 / P-312, pedido O3-CORR-2-lead-frontend P-1):
 * `--escritorio-deterministic=<seed>:<minuteOfDay>`.
 */
export const DETERMINISTIC_SWITCH_PREFIX = '--escritorio-deterministic=';
/** `ESCRITORIO_TEST_DETERMINISTIC`: `1` (seed 1, 12:00) or `<seed>:<minuteOfDay>`. Test only (see below). */
export const DETERMINISTIC_VARIABLE = 'ESCRITORIO_TEST_DETERMINISTIC';
const DETERMINISTIC_DEFAULT = { seed: 1, minuteOfDay: 720 } as const;
const MAX_SEED = 2 ** 31 - 1;

export interface DeterministicScene {
  /** Seed of the scene (0 to 2^31 - 1). */
  readonly seed: number;
  /** Frozen minute of the day of the light (0 to 1439). */
  readonly minuteOfDay: number;
}

export interface ShellInfo {
  readonly preload: 'escritorio';
  readonly version: 1;
  /** True only when the main started with `ESCRITORIO_PERF=1`: the renderer may install `window.__escritorioPerf`. */
  readonly perfHook: boolean;
  /**
   * Only in a hidden test window with `ESCRITORIO_TEST_DETERMINISTIC` (QA-220): the renderer starts the engine frozen
   * (seed, minute of the day, manual ticker) and exposes `window.__escritorioTest`. Absent otherwise.
   */
  readonly deterministic?: DeterministicScene;
}

function parseScene(raw: string): DeterministicScene | null {
  if (raw === '1') return DETERMINISTIC_DEFAULT;
  const m = /^(\d{1,10}):(\d{1,4})$/.exec(raw);
  if (m === null) return null;
  const seed = Number(m[1]);
  const minuteOfDay = Number(m[2]);
  if (!Number.isSafeInteger(seed) || seed > MAX_SEED || minuteOfDay > 1439) return null;
  return { seed, minuteOfDay };
}

/**
 * For `webPreferences.additionalArguments`: the deterministic switch, only for a HIDDEN window of an app that is not
 * packaged (or the packaged test build, `allowed`), like the other test variables. Unset or `0` = nothing. An invalid
 * value in a window where it would apply throws (a test that asked for a frozen scene never gets a live one); where it
 * does not apply it is ignored.
 */
export function deterministicAdditionalArguments(
  env: Readonly<Record<string, string | undefined>>,
  context: { readonly hidden: boolean; readonly allowed: boolean },
): string[] {
  const raw = env[DETERMINISTIC_VARIABLE];
  if (raw === undefined || raw === '' || raw === '0') return [];
  if (!context.hidden || !context.allowed) return [];
  const scene = parseScene(raw);
  if (scene === null) {
    throw new Error(
      `${DETERMINISTIC_VARIABLE} is not allowed: use 1 or <seed>:<minuteOfDay 0-1439>.`,
    );
  }
  return [`${DETERMINISTIC_SWITCH_PREFIX}${String(scene.seed)}:${String(scene.minuteOfDay)}`];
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
  const arg = argv.find((a) => a.startsWith(DETERMINISTIC_SWITCH_PREFIX));
  const scene =
    arg === undefined ? null : parseScene(arg.slice(DETERMINISTIC_SWITCH_PREFIX.length));
  return Object.freeze({
    preload: 'escritorio',
    version: 1,
    perfHook: argv.includes(PERF_SWITCH),
    ...(scene === null ? {} : { deterministic: Object.freeze({ ...scene }) }),
  });
}
