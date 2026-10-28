// Build of the Electron main process, its workers and the preload script (tsdown, on top of Rolldown).
// - main: ESM in dist/main/. Entries: `index` (the main process), `control-server` (utilityProcess of the agent
//   control channel, O2-BE-03b) and, when the file exists, `ingest-worker` (worker of the ingestor, O2-BE-03c).
//   `electron` and native modules stay external; everything else, including the "just-in-time" internal packages
//   `@escritorio/*` (TypeScript sources), is bundled.
// - session-host: ESM in dist/session-host/index.mjs, the utilityProcess that runs the Claude Agent SDK
//   (O2-BE-03a). `@anthropic-ai/claude-agent-sdk` stays external (reasons below).
// - preload: one CommonJS file (dist/preload/index.cjs). A sandboxed preload cannot load ESM nor `require`
//   arbitrary modules, so the only import allowed to survive bundling is `electron`.
// Each config owns its outDir: `clean: true` of one never erases the output of another.
// Details, outputs and how to add a worker or a native module: docs/infra/runbook.md §11 and §12.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig, type UserConfig } from 'tsdown';

const DESKTOP_DIR = fileURLToPath(new URL('.', import.meta.url));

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
 * Entry of the ingestor worker (O2-BE-03c, `src/main/ingest/`, which does not exist until that task creates it).
 * The first candidate that exists on disk is built to `dist/main/ingest-worker.mjs`; none exists => no entry and
 * the build is unaffected. The first name is the preferred one (documented in the runbook §12.4).
 */
const INGEST_WORKER_CANDIDATES = [
  'src/main/ingest/worker-entry.ts',
  'src/main/ingest/worker/entry.ts',
  'src/main/ingest/utility-entry.ts',
];
const ingestWorkerEntry = INGEST_WORKER_CANDIDATES.find((candidate) =>
  existsSync(path.join(DESKTOP_DIR, candidate)),
);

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
      // Worker of the ingestor, only when its entry file exists: dist/main/ingest-worker.mjs.
      ...(ingestWorkerEntry === undefined ? {} : { 'ingest-worker': ingestWorkerEntry }),
    },
    outDir: 'dist/main',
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
    outDir: 'dist/session-host',
    format: 'esm',
    deps: nodeDeps,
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
