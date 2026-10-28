// Build step (after tsdown): proves which modules each bundle of `dist/` still loads (O2-IN-05.1).
//   - preload: the only `require(` is `require("electron")` (a sandboxed preload cannot resolve anything else);
//   - ingest worker: only `node:*`, `better-sqlite3` and `./chunks/*`;
//   - main, control server and session host: their allowlists, see scripts/lib/bundle-checks.ts.
// A missing bundle (for example the ingest worker) is a failure too. Usage: node scripts/check-bundles.ts [distDir]
import path from 'node:path';

import { checkBundles } from './lib/bundle-checks.ts';
import { log } from './lib/log.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const distDir = path.resolve(process.argv[2] ?? path.join(DESKTOP_DIR, 'dist'));

const reports = checkBundles(distDir);
for (const report of reports) {
  log(`${report.ok ? 'PASS' : 'FAIL'}  ${report.name}`);
  log(`      loads: ${report.specifiers.join(', ') || '(nothing)'}`);
  for (const problem of report.problems) log(`      ${problem}`);
}
const failed = reports.filter((report) => !report.ok);
if (failed.length > 0) {
  console.error(
    `Bundle check failed (${String(failed.length)} of ${String(reports.length)}). ` +
      'See docs/infra/runbook.md §12.1: bundle the package (BUNDLED_PACKAGES) or declare it external on purpose.',
  );
  process.exitCode = 1;
}
