// Loads the isometric engine on demand. The engine (PixiJS, WebGL) is a separate chunk: it is never part of the initial
// bundle. No dynamic code evaluation is involved (the CSP has no `unsafe-eval`; PixiJS runs on its CSP-safe path).
import type { Office, OfficeOptions } from '@escritorio/office-engine';

/** Creates the engine on `canvas`. Rejects with an `OfficeError` (`webgl-unavailable`, `init-failed`) when it cannot run. */
export async function loadOffice(
  canvas: HTMLCanvasElement,
  options: OfficeOptions,
): Promise<Office> {
  const engine = await import('@escritorio/office-engine');
  return engine.createOffice(canvas, options);
}
