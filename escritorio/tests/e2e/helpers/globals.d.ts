// Globals of the renderer window that the specs read or set inside page.evaluate().
interface Window {
  /** Marker exposed by the sandboxed preload (apps/desktop/src/preload). */
  escritorioShell?: { preload: string; version: number };
  /** Set by an injected inline script; must stay unset (blocked by the CSP). */
  __inlineScriptRan?: boolean;
  /** Set by an inline event handler attribute; must stay unset (blocked by the CSP). */
  __handlerRan?: boolean;
}
