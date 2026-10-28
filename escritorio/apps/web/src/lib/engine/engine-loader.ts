// Loads the isometric engine on demand. The engine (PixiJS, WebGL) is a separate chunk: it is never part of the initial
// bundle. No dynamic code evaluation is involved (the CSP has no `unsafe-eval`; PixiJS runs on its CSP-safe path).
import type { Office, OfficeOptions } from '@escritorio/office-engine';

/** The fps meter of the QA lead (RNF-04, `window.__escritorioPerf`) is installed only in a measurement build. */
const PERF_HOOK_ENABLED = process.env.NEXT_PUBLIC_ESCRITORIO_PERF === '1';

/** A running engine and the way to undo what the loader installed around it. */
export interface LoadedOffice {
  readonly office: Office;
  /** Removes the perf hook (when installed). Call it before `office.destroy()`. */
  readonly release: () => void;
}

/**
 * Creates the engine on `canvas`. Rejects with an `OfficeError` (`webgl-unavailable`, `init-failed`) when it cannot run.
 * With `NEXT_PUBLIC_ESCRITORIO_PERF=1` (set by the measurement run, the main process passes `ESCRITORIO_PERF=1` to the
 * build/launch of the app) it also calls `exposePerfHook` (office-engine API 1.1.0, section 9.1).
 */
export async function loadOffice(
  canvas: HTMLCanvasElement,
  options: OfficeOptions,
): Promise<LoadedOffice> {
  const engine = await import('@escritorio/office-engine');
  const office = await engine.createOffice(canvas, options);
  const release = PERF_HOOK_ENABLED ? engine.exposePerfHook(office) : () => undefined;
  return { office, release };
}
