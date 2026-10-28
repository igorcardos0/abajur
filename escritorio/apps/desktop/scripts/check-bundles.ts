// Build step (after tsdown): proves which modules each bundle of `dist/` still loads (O2-IN-05.1).
//   - preload: the only `require(` is `require("electron")` (a sandboxed preload cannot resolve anything else);
//   - ingest worker: only `node:*`, `better-sqlite3` and `./chunks/*`;
//   - main, control server and session host: their allowlists, see scripts/lib/bundle-checks.ts;
//   - release hygiene (SEC-030): no source map, no sourceMappingURL, no development CSP and no dev renderer origin.
//     `--dev` skips it, for the output of `build:dev`;
//   - flavour (GT-18, O4-IN-02.1): a release build has no test-only code (`__ESCRITORIO_TEST_BUILD__`, the line
//     `[main] test build`); a test build (ESCRITORIO_TEST_BUILD=1) has the line. Then `dist/build-info.json` is written
//     (`{ "flavor": "release" | "test", "dev": false | true }`), which the packager checks (scripts/package.ts).
// A missing bundle (for example the ingest worker) is a failure too.
// Usage: node scripts/check-bundles.ts [distDir] [--dev]   (default: dist/ or ESCRITORIO_DESKTOP_DIST_DIR)
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  BUILD_INFO_FILE,
  checkBuildFlavor,
  checkBundles,
  checkReleaseHygiene,
  flavorFromEnv,
  formatBuildInfo,
} from './lib/bundle-checks.ts';
import { resolveDistDir } from './lib/dist-dir.ts';
import { log } from './lib/log.ts';

const args = process.argv.slice(2);
const isDevBuild = args.includes('--dev');
const positional = args.find((arg) => !arg.startsWith('--'));
const distDir = positional === undefined ? resolveDistDir(process.env) : path.resolve(positional);
const flavor = flavorFromEnv(process.env);
const buildInfoFile = path.join(distDir, BUILD_INFO_FILE);
// A previous build-info.json never vouches for this build: it is written again only when every check passes.
rmSync(buildInfoFile, { force: true });

const reports = checkBundles(distDir);
for (const report of reports) {
  log(`${report.ok ? 'PASS' : 'FAIL'}  ${report.name}`);
  log(`      loads: ${report.specifiers.join(', ') || '(nothing)'}`);
  for (const problem of report.problems) log(`      ${problem}`);
}
const hygiene = isDevBuild ? undefined : checkReleaseHygiene(distDir);
if (hygiene !== undefined) {
  log(`${hygiene.ok ? 'PASS' : 'FAIL'}  release hygiene (no source maps, no dev support)`);
  for (const problem of hygiene.problems) log(`      ${problem}`);
}
const flavorReport = checkBuildFlavor(distDir, flavor);
log(
  `${flavorReport.ok ? 'PASS' : 'FAIL'}  build flavour: ${flavor}${flavor === 'test' ? ' (packaged test build, GT-18)' : ' (no test-only code)'}`,
);
for (const problem of flavorReport.problems) log(`      ${problem}`);

const failed = reports.filter((report) => !report.ok);
if (failed.length > 0 || hygiene?.ok === false || !flavorReport.ok) {
  console.error(
    `Bundle check failed (${String(failed.length)} of ${String(reports.length)} bundles${hygiene?.ok === false ? ', release hygiene' : ''}${flavorReport.ok ? '' : ', build flavour'}). ` +
      'See docs/infra/runbook.md §12.1: bundle the package (BUNDLED_PACKAGES) or declare it external on purpose.',
  );
  process.exitCode = 1;
} else {
  writeFileSync(buildInfoFile, formatBuildInfo({ flavor, dev: isDevBuild }));
  log(
    `build info: ${path.relative(process.cwd(), buildInfoFile)} = { flavor: ${flavor}, dev: ${String(isDevBuild)} }`,
  );
}
