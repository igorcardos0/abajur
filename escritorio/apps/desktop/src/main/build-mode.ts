// Dev support is compiled out of release builds (SEC-030 / SR-136). tsdown replaces `__ESCRITORIO_DEV_BUILD__` with
// `true` (watch builds of `pnpm dev`, `build:dev`) or `false` (`pnpm build`, what the packager ships). Plain Node and
// Vitest run the sources without a bundler, where the identifier does not exist and dev support stays on.
// A release bundle has no development CSP (`unsafe-eval`), no dev renderer origin and no source maps;
// scripts/check-bundles.ts fails the build if any of them is found.
declare const __ESCRITORIO_DEV_BUILD__: boolean | undefined;

export const DEV_BUILD: boolean =
  typeof __ESCRITORIO_DEV_BUILD__ === 'undefined' ? true : __ESCRITORIO_DEV_BUILD__;
