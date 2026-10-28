// Demo pages of the office engine (multi-page Vite build):
//   index.html   replay of the event fixtures (tests/fixtures/events/*.jsonl, read with ?raw)
//   bench.html   RNF-04 bench: 33 animated agents at 1920 × 1080, 2× (window.__bench)
//   visual.html  deterministic render of the design previews' plan (window.__visual), compared by test/visual
// Output: demo/dist/ (ignored). `base: './'` so the pages also open from file:// (Electron measurement windows).

import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here('.'),
  base: './',
  publicDir: false,
  clearScreen: false,
  server: {
    // The replay page reads the fixtures of the repo (tests/fixtures/events) with ?raw.
    fs: { allow: [here('../../..')] },
  },
  build: {
    outDir: here('./dist'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: true,
    // No modulepreload polyfill/links: the pages load from file:// in the measurement windows.
    modulePreload: false,
    chunkSizeWarningLimit: 8192,
    rolldownOptions: {
      input: {
        index: here('./index.html'),
        bench: here('./bench.html'),
        visual: here('./visual.html'),
      },
    },
  },
});
