// Build-time constants of the shell. tsdown replaces each `__ESCRITORIO_*__` identifier through `define`
// (tsdown.config.ts); plain Node and Vitest run the sources without a bundler, where the identifiers do not exist.
//
// DEV_BUILD (SEC-030 / SR-136): dev support is compiled out of release builds. `true` in the watch builds of
// `pnpm dev` and in `build:dev` (ESCRITORIO_DEV_BUILD=1), `false` in `pnpm build` (what the packager ships). Without a
// bundler it stays on. A release bundle has no development CSP (`unsafe-eval`), no dev renderer origin and no source
// maps; scripts/check-bundles.ts fails the build if any of them is found.
//
// TEST_BUILD (GT-18, task O4-IN-02.1): the packaged TEST build that the E2E suite drives with Playwright. `true` only
// when the desktop is built with ESCRITORIO_TEST_BUILD=1 (the `test` flavour of `pnpm dist`); `false` in every other
// build AND without a bundler (Vitest, plain Node), so a test-only relaxation never exists by accident. In the
// packaged test build, and only there:
//   - debug-switches.ts lets `--inspect` and `--remote-debugging-port` through (what `_electron.launch` adds);
//   - env.ts honours ESCRITORIO_TEST_HIDE_WINDOW and ESCRITORIO_USER_DATA_DIR (the latter only under os.tmpdir());
//   - app-identity.ts uses the AppUserModelID `app.escritorio.desktop.test` and logs TEST_BUILD_LOG_LINE once.
// The functions take the flag as a parameter (default: this constant), so they are tested without a bundler. A release
// `dist/` must not contain `__ESCRITORIO_TEST_BUILD__` nor TEST_BUILD_LOG_LINE (scripts/lib/bundle-checks.ts).
declare const __ESCRITORIO_DEV_BUILD__: boolean | undefined;
declare const __ESCRITORIO_TEST_BUILD__: boolean | undefined;

export const DEV_BUILD: boolean =
  typeof __ESCRITORIO_DEV_BUILD__ === 'undefined' ? true : __ESCRITORIO_DEV_BUILD__;

export const TEST_BUILD: boolean =
  typeof __ESCRITORIO_TEST_BUILD__ === 'undefined' ? false : __ESCRITORIO_TEST_BUILD__;
