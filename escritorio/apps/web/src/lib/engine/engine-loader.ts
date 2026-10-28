// Loads the isometric engine on demand. The engine (PixiJS, WebGL) is a separate chunk: it is never part of the initial
// bundle. No dynamic code evaluation is involved (the CSP has no `unsafe-eval`; PixiJS runs on its CSP-safe path).
import type { Office, OfficeOptions } from '@escritorio/office-engine';

// TODO(contrato): P-1 O2-FE-02. The flag the preload would add to `window.escritorioShell` (today it only has `preload` and
// `version`); local type until the backend publishes it. Read defensively: the object comes from outside the page.
interface ShellInfoWithPerf {
  readonly perfHook?: unknown;
  // TODO(contrato): P-312 (O3-QA-01, QA-220). Same story for the deterministic scene mode: the backend still has to publish
  // `deterministic` in the preload (`ESCRITORIO_TEST_DETERMINISTIC=1`). Local shape, read defensively.
  readonly deterministic?: unknown;
}

/**
 * Whether the fps meter of the QA lead (RNF-04, `window.__escritorioPerf`) is installed: a measurement build
 * (`NEXT_PUBLIC_ESCRITORIO_PERF=1`, inlined at build time) or a preload that says so (`escritorioShell.perfHook === true`,
 * the main passes `ESCRITORIO_PERF=1` to the launch). Read when the engine loads, not when this module is evaluated.
 */
export function perfHookEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_ESCRITORIO_PERF === '1') return true;
  if (typeof window === 'undefined') return false;
  try {
    const shell = (window as { escritorioShell?: unknown }).escritorioShell;
    if (typeof shell !== 'object' || shell === null) return false;
    return (shell as ShellInfoWithPerf).perfHook === true;
  } catch {
    return false;
  }
}

/** What the deterministic scene mode needs (office-engine API section 7): the seed and the frozen minute of the day. */
export interface DeterministicMode {
  readonly seed: number;
  readonly minuteOfDay: number;
}

/** Seed and minute the build flag `NEXT_PUBLIC_ESCRITORIO_DETERMINISTIC=1` stands for. */
const BUILD_FLAG_MODE: DeterministicMode = Object.freeze({ seed: 1, minuteOfDay: 600 });

/** Fixed wall clock of the deterministic mode (epoch ms, 2026-10-28 12:00 UTC): only differences matter to the engine. */
const FIXED_EPOCH_MS = Date.UTC(2026, 9, 28, 12, 0, 0);

/** Longest step `window.__escritorioTest.advance` accepts (ms). */
const MAX_ADVANCE_MS = 600_000;

/** Name of the test hook on `window` (only exists in the deterministic mode). */
export const TEST_HOOK_KEY = '__escritorioTest';

/**
 * The frozen-scene mode of the visual tests (QA-220): fixed seed, fixed minute of the day, manual ticker. Two ways in:
 * - the preload says so: `window.escritorioShell.deterministic = { seed, minuteOfDay }` (`seed` a finite integer,
 *   `minuteOfDay` an integer 0-1439; the main passes `ESCRITORIO_TEST_DETERMINISTIC=1` to the launch);
 * - a build for the E2E: `NEXT_PUBLIC_ESCRITORIO_DETERMINISTIC=1` (inlined at build time; seed 1, minute 600), so the QA does
 *   not depend on the desktop shell.
 * The shell object comes from outside the page: anything that is not exactly the documented shape is "off" (the build flag, if
 * set, still applies). Read when the engine loads, not when this module is evaluated. Returns `null` when off.
 */
export function deterministicMode(): DeterministicMode | null {
  const fromBuild =
    process.env.NEXT_PUBLIC_ESCRITORIO_DETERMINISTIC === '1' ? BUILD_FLAG_MODE : null;
  if (typeof window === 'undefined') return fromBuild;
  try {
    const shell = (window as { escritorioShell?: unknown }).escritorioShell;
    if (typeof shell !== 'object' || shell === null) return fromBuild;
    const raw = (shell as ShellInfoWithPerf).deterministic;
    if (typeof raw !== 'object' || raw === null) return fromBuild;
    const { seed, minuteOfDay } = raw as { seed?: unknown; minuteOfDay?: unknown };
    if (typeof seed !== 'number' || !Number.isSafeInteger(seed)) return fromBuild;
    if (typeof minuteOfDay !== 'number' || !Number.isInteger(minuteOfDay)) return fromBuild;
    if (minuteOfDay < 0 || minuteOfDay > 1439) return fromBuild;
    return { seed, minuteOfDay };
  } catch {
    return fromBuild;
  }
}

/** `window.__escritorioTest`: what a visual test calls to move the frozen scene and wait for the picture. */
export interface EscritorioTestHook {
  /** Advances the simulation by `ms` (finite, 0 < ms <= 600000) and draws. Throws `RangeError` on any other value. */
  advance(ms: number): void;
  /** Resolves once a frame has been drawn and handed to the compositor: call it right before the screenshot. */
  settled(): Promise<void>;
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function')
      requestAnimationFrame(() => {
        resolve();
      });
    else setTimeout(resolve, 0);
  });
}

/** Installs `window.__escritorioTest` for `office` and returns the function that removes it (only if it is still ours). */
function exposeTestHook(office: Office): () => void {
  const hook: EscritorioTestHook = Object.freeze({
    advance(ms: number): void {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0 || ms > MAX_ADVANCE_MS) {
        throw new RangeError(`advance(ms): ms must be a number in (0, ${String(MAX_ADVANCE_MS)}]`);
      }
      office.advance(ms);
      office.renderNow();
    },
    async settled(): Promise<void> {
      office.renderNow();
      await nextPaint();
    },
  });
  Object.defineProperty(window, TEST_HOOK_KEY, {
    value: hook,
    configurable: true,
    writable: false,
    enumerable: false,
  });
  return () => {
    if ((window as unknown as Record<string, unknown>)[TEST_HOOK_KEY] === hook) {
      Reflect.deleteProperty(window, TEST_HOOK_KEY);
    }
  };
}

/** A running engine and the way to undo what the loader installed around it. */
export interface LoadedOffice {
  readonly office: Office;
  /** Removes the perf hook and the test hook (when installed). Call it before `office.destroy()`. */
  readonly release: () => void;
}

/**
 * Creates the engine on `canvas`. Rejects with an `OfficeError` (`webgl-unavailable`, `init-failed`) when it cannot run.
 * When `perfHookEnabled()` (a measurement build, or the preload flag) it also calls `exposePerfHook` (office-engine API
 * 1.1.0, section 9.1). When `deterministicMode()` is on it creates the engine frozen (seed, minute of the day, manual ticker,
 * fixed clock) and installs `window.__escritorioTest` (`advance`, `settled`); otherwise nothing changes and nothing is exposed.
 */
export async function loadOffice(
  canvas: HTMLCanvasElement,
  options: OfficeOptions,
): Promise<LoadedOffice> {
  const engine = await import('@escritorio/office-engine');
  const mode = deterministicMode();
  const office = await engine.createOffice(
    canvas,
    mode === null
      ? options
      : {
          ...options,
          deterministic: { seed: mode.seed, minuteOfDay: mode.minuteOfDay, manualTicker: true },
          clock: { now: () => FIXED_EPOCH_MS },
        },
  );
  const removePerf = perfHookEnabled()
    ? mode === null
      ? engine.exposePerfHook(office)
      : engine.exposePerfHook(office, { clock: { mode: 'manual-ticker', seed: mode.seed } })
    : () => undefined;
  const removeTest = mode === null ? () => undefined : exposeTestHook(office);
  return {
    office,
    release: () => {
      removeTest();
      removePerf();
    },
  };
}
