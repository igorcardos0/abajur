// Build of the Electron main process and preload script (tsdown, on top of Rolldown).
// - main: one ESM file (dist/main/index.mjs). `electron` and native modules stay external; everything else,
//   including the "just-in-time" internal packages `@escritorio/*` (TypeScript sources), is bundled.
// - preload: one CommonJS file (dist/preload/index.cjs). A sandboxed preload cannot load ESM nor `require`
//   arbitrary modules, so the only import allowed to survive bundling is `electron`.
// Details and how to add a native module: docs/infra/runbook.md §11.
import { defineConfig, type UserConfig } from 'tsdown';

/**
 * Native addons loaded at runtime from node_modules. They must never be bundled (a `.node` file cannot live
 * inside the bundle) and must be listed in `dependencies` so the packager ships them. Keep in sync with
 * `NATIVE_MODULES` in scripts/rebuild-native.ts.
 */
const NATIVE_MODULES = ['better-sqlite3'];

/** Packages that may be bundled from node_modules. Anything else fails the build (supply-chain guard). */
const BUNDLED_PACKAGES = [/^@escritorio\//, 'zod'];

/** Runtime of the Electron version in the catalog (Electron 45 embeds Node 24 and Chromium 156). */
const NODE_TARGET = 'node24';

const shared = {
  platform: 'node',
  target: NODE_TARGET,
  sourcemap: true,
  clean: true,
  hash: false,
  dts: false,
  // Keep the output readable for stack traces and reviews; size is irrelevant for a local main process.
  minify: false,
  logLevel: 'warn',
  failOnWarn: true,
} satisfies UserConfig;

export default defineConfig([
  {
    ...shared,
    name: 'main',
    entry: { index: 'src/main/index.ts' },
    outDir: 'dist/main',
    format: 'esm',
    deps: {
      neverBundle: ['electron', ...NATIVE_MODULES],
      // Internal packages export TypeScript sources: always inline them, even if listed in `dependencies`.
      alwaysBundle: [/^@escritorio\//],
      onlyBundle: BUNDLED_PACKAGES,
    },
  },
  {
    ...shared,
    name: 'preload',
    entry: { index: 'src/preload/index.ts' },
    outDir: 'dist/preload',
    format: 'cjs',
    // CommonJS is required here (sandboxed preload), so tsdown's "prefer ESM" advice does not apply.
    checks: { legacyCjs: false },
    deps: {
      neverBundle: ['electron'],
      onlyBundle: BUNDLED_PACKAGES,
    },
  },
]);
