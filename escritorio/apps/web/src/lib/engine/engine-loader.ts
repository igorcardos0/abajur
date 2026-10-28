// Loads the isometric engine on demand. The engine (PixiJS, WebGL) is a separate chunk: it is never part of the initial
// bundle. No dynamic code evaluation is involved (the CSP has no `unsafe-eval`; PixiJS runs on its CSP-safe path).
import type { Office, OfficeOptions } from '@escritorio/office-engine';

// TODO(contrato): P-1 O2-FE-02. The flag the preload would add to `window.escritorioShell` (today it only has `preload` and
// `version`); local type until the backend publishes it. Read defensively: the object comes from outside the page.
interface ShellInfoWithPerf {
  readonly perfHook?: unknown;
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

/** A running engine and the way to undo what the loader installed around it. */
export interface LoadedOffice {
  readonly office: Office;
  /** Removes the perf hook (when installed). Call it before `office.destroy()`. */
  readonly release: () => void;
}

/**
 * Creates the engine on `canvas`. Rejects with an `OfficeError` (`webgl-unavailable`, `init-failed`) when it cannot run.
 * When `perfHookEnabled()` (a measurement build, or the preload flag) it also calls `exposePerfHook` (office-engine API
 * 1.1.0, section 9.1).
 */
export async function loadOffice(
  canvas: HTMLCanvasElement,
  options: OfficeOptions,
): Promise<LoadedOffice> {
  const engine = await import('@escritorio/office-engine');
  const office = await engine.createOffice(canvas, options);
  const release = perfHookEnabled() ? engine.exposePerfHook(office) : () => undefined;
  return { office, release };
}
