// Build of the Electron main process, its workers and the preload script (tsdown, on top of Rolldown).
// - main: ESM in dist/main/. Entries: `index` (the main process), `control-server` (utilityProcess of the agent
//   control channel, O2-BE-03b) and `ingest-worker` (worker_thread of the ingestor, O2-BE-03c). Every entry is
//   fixed: a missing entry file FAILS the build (it used to be conditional, and the runtime then fell back to the
//   inline ingestor in silence). `electron` and native modules stay external; everything else, including the
//   "just-in-time" internal packages `@escritorio/*` (TypeScript sources), is bundled.
// - session-host: ESM in dist/session-host/index.mjs, the utilityProcess that runs the Claude Agent SDK
//   (O2-BE-03a). `@anthropic-ai/claude-agent-sdk` stays external (reasons below).
// - preload: one CommonJS file (dist/preload/index.cjs). A sandboxed preload cannot load ESM nor `require`
//   arbitrary modules, so the only import allowed to survive bundling is `electron` (`@escritorio/*` is inlined
//   with `alwaysBundle`; scripts/check-bundles.ts fails the build if a `require` of anything else survives).
// Each config owns its outDir: `clean: true` of one never erases the output of another.
// Details, outputs and how to add a worker or a native module: docs/infra/runbook.md §11 and §12.
import path from 'node:path';

import { defineConfig, type UserConfig } from 'tsdown';

import { resolveDistDir } from './scripts/lib/dist-dir.ts';

/**
 * Native addons loaded at runtime from node_modules. They must never be bundled (a `.node` file cannot live
 * inside the bundle) and must be listed in `dependencies` so the packager ships them. Keep in sync with
 * `NATIVE_MODULES` in scripts/rebuild-native.ts.
 */
const NATIVE_MODULES = ['better-sqlite3'];

/**
 * Runtime dependencies that stay in node_modules (not bundled) and are shipped by the packager: the Claude Agent
 * SDK locates its own native executable (`@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe`, an optional
 * dependency) from the package folder, and `resolveBundledClaudeExecutable` (src/session-host/options.ts) resolves
 * the SDK by name. Bundling would copy 1.3 MB of vendor code into our bundle and still need the package on disk
 * for the executable. It is a `dependencies` entry of apps/desktop/package.json.
 */
const EXTERNAL_RUNTIME_PACKAGES = ['@anthropic-ai/claude-agent-sdk'];

/**
 * Packages that may be bundled from node_modules. Anything else fails the build (supply-chain guard).
 * `drizzle-orm` is what `@escritorio/db` (ingestor, O2-BE-03c) brings in; it is plain JavaScript.
 */
const BUNDLED_PACKAGES = [/^@escritorio\//, 'zod', 'drizzle-orm'];

/** Runtime of the Electron version in the catalog (Electron 45 embeds Node 24 and Chromium 156). */
const NODE_TARGET = 'node24';

/**
 * Development build: `pnpm dev` (watch) and `pnpm --filter @escritorio/desktop build:dev` set ESCRITORIO_DEV_BUILD=1.
 * Anything else is a release build (SEC-030 / SR-136): no source maps, no `sourceMappingURL`, and the dev renderer
 * support (origin, development CSP) is compiled out through `__ESCRITORIO_DEV_BUILD__` (src/main/build-mode.ts).
 * scripts/check-bundles.ts proves it on every `pnpm build`.
 */
const DEV_BUILD = process.env.ESCRITORIO_DEV_BUILD === '1';

/**
 * Packaged TEST build (GT-18, task O4-IN-02.1): ESCRITORIO_TEST_BUILD=1 (the `test` flavour of `pnpm dist`) sets
 * `__ESCRITORIO_TEST_BUILD__` (src/main/build-mode.ts). Any other value or none = `false`, and the test-only code is
 * compiled out; scripts/check-bundles.ts proves which flavour `dist/` is and writes dist/build-info.json.
 */
const TEST_BUILD = process.env.ESCRITORIO_TEST_BUILD === '1';

/** `apps/desktop/dist`, or ESCRITORIO_DESKTOP_DIST_DIR (a folder under `release/`, scripts/lib/dist-dir.ts). */
const DIST_DIR = resolveDistDir(process.env);

const shared = {
  platform: 'node',
  target: NODE_TARGET,
  sourcemap: DEV_BUILD,
  define: {
    __ESCRITORIO_DEV_BUILD__: JSON.stringify(DEV_BUILD),
    __ESCRITORIO_TEST_BUILD__: JSON.stringify(TEST_BUILD),
  },
  clean: true,
  hash: false,
  dts: false,
  // Never mangled or compressed (size is irrelevant for a local main process). A release build still removes the
  // branches the `define` above made dead, which is what compiles the dev support out (SEC-030).
  minify: DEV_BUILD ? false : 'dce-only',
  logLevel: 'warn',
  failOnWarn: true,
} satisfies UserConfig;

/** Dependency policy of the ESM bundles that run in Node/Electron main-like processes. */
const nodeDeps = {
  neverBundle: ['electron', ...NATIVE_MODULES, ...EXTERNAL_RUNTIME_PACKAGES],
  // Internal packages export TypeScript sources: always inline them, even if listed in `dependencies`.
  alwaysBundle: [/^@escritorio\//],
  onlyBundle: BUNDLED_PACKAGES,
};

export default defineConfig([
  {
    ...shared,
    name: 'main',
    entry: {
      index: 'src/main/index.ts',
      // Utility process of the agent control channel (O2-BE-03b): dist/main/control-server.mjs.
      'control-server': 'src/main/control/host/utility-entry.ts',
      // worker_thread of the ingestor (O2-BE-03c): dist/main/ingest-worker.mjs, `INGEST_WORKER_FILE` in
      // src/main/ipc/runtime-electron.ts. Fixed entry: without the file the build fails.
      'ingest-worker': 'src/main/ingest/worker/entry.ts',
    },
    outDir: path.join(DIST_DIR, 'main'),
    format: 'esm',
    deps: nodeDeps,
    // Code shared by the entries (zod, contracts, pipe protocol) goes to dist/main/chunks/, not beside them.
    outputOptions: { chunkFileNames: 'chunks/[name].mjs' },
  },
  {
    ...shared,
    name: 'session-host',
    // Host of the Claude Agent SDK sessions (O2-BE-03a). `defaultWorkerPath` in src/main/session-host-bridge.ts
    // expects exactly dist/session-host/index.mjs.
    entry: { index: 'src/session-host/worker/entry.ts' },
    outDir: path.join(DIST_DIR, 'session-host'),
    format: 'esm',
    deps: nodeDeps,
  },
  {
    ...shared,
    name: 'preload',
    entry: { index: 'src/preload/index.ts' },
    outDir: path.join(DIST_DIR, 'preload'),
    format: 'cjs',
    // CommonJS is required here (sandboxed preload), so tsdown's "prefer ESM" advice does not apply.
    checks: { legacyCjs: false },
    deps: {
      neverBundle: ['electron'],
      // Same rule as `nodeDeps`: `@escritorio/*` ships TypeScript sources and must be inlined. Without it the
      // preload kept `require("@escritorio/contracts")`, which a sandboxed preload cannot resolve (nothing was
      // exposed to the page). scripts/check-bundles.ts proves that only `require("electron")` is left.
      alwaysBundle: [/^@escritorio\//],
      onlyBundle: BUNDLED_PACKAGES,
    },
  },
]);
