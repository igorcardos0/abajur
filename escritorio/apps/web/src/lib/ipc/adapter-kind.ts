// SEAM (O2-FE-02): owner sub B (frontend-performance-seo). Signature fixed by the lead; B replaces the body.
// Same decision as `createDefaultApi()` (./api.ts), written with the same inline comparisons so a `preload` build turns
// this function into `return false` at build time.
import { preloadApi } from './api';

/**
 * True when the window talks to the fixture adapter: the fixtures build, `next dev` or a test without `window.escritorio`
 * (the default case of development). False with the real preload, and in a `preload` build without one (that window
 * talks to nothing: `useIpcLink()` is `unavailable`).
 */
export function isFixtureAdapter(): boolean {
  if (process.env.NEXT_PUBLIC_ESCRITORIO_ADAPTER === 'preload') return false;
  if (process.env.NEXT_PUBLIC_ESCRITORIO_ADAPTER === 'fixtures') return true;
  return preloadApi() === undefined;
}
