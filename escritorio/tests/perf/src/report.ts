// Regenerates docs/qa/relatorio-carga-<date>.md from tests/perf/results, and copies the results it used (paths scrubbed of
// the home folder) to docs/qa/evidencias/<date>/perf/.
//
//   pnpm --filter @escritorio/perf report [--date 2026-10-28] [--since 2026-10-28T12-50] [--no-evidence]
//
// A measurement that has no result file stays NAO_VERIFICADO_AGUARDA_JANELA: the report never fills a gap with a guess.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { cliArgs, log, reportFailure } from './cli-util.ts';
import { PERF_DIR, REPO_ROOT } from './paths.ts';
import { buildRows, type Json, type LoadedFile } from './report-data.ts';
import { renderReport } from './report-render.ts';
import { collectBuildFacts, machineFacts, RESULTS_DIR, scrubPaths } from './results.ts';
import { WINDOW_PLAN } from './window-plan.ts';

/** The start of the retomada (2026-10-28 09:50 in Brasília = 12:50 UTC): results of earlier rounds do not count. */
const DEFAULT_SINCE = '2026-10-28T12-50';

export function loadResults(dir: string): LoadedFile[] {
  if (!existsSync(dir)) return [];
  const files: LoadedFile[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      files.push({ name, json: JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as Json });
    } catch {
      // A half-written or foreign file is not a result.
    }
  }
  return files;
}

/** Path (relative to tests/perf) of the screenshot a result points to, if any. */
export function screenshotOf(json: Json | undefined): string | undefined {
  const direct = (json?.sceneSetup as { screenshot?: unknown } | null | undefined)?.screenshot;
  const nested = (json?.data as { screenshot?: unknown } | undefined)?.screenshot;
  const value = typeof direct === 'string' ? direct : nested;
  return typeof value === 'string' ? value : undefined;
}

function main(): number {
  const { values } = parseArgs({
    args: cliArgs(),
    allowPositionals: false,
    options: {
      date: { type: 'string' },
      since: { type: 'string' },
      'no-evidence': { type: 'boolean' },
      results: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const date = values.date ?? '2026-10-28';
  const since = values.since ?? DEFAULT_SINCE;
  const resultsDir = path.resolve(values.results ?? RESULTS_DIR);
  const files = loadResults(resultsDir);
  const rows = buildRows(WINDOW_PLAN, files, since);
  const markdown = renderReport(rows, {
    date,
    generatedAt: new Date().toISOString(),
    build: collectBuildFacts(),
    machine: machineFacts(),
    since,
  });
  const out = path.resolve(
    values.out ?? path.join(REPO_ROOT, 'docs', 'qa', `relatorio-carga-${date}.md`),
  );
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, scrubPaths(markdown), 'utf8');
  log(`Report: ${path.relative(REPO_ROOT, out).replaceAll('\\', '/')}`);

  if (values['no-evidence'] !== true) {
    const evidence = path.join(REPO_ROOT, 'docs', 'qa', 'evidencias', date, 'perf');
    mkdirSync(evidence, { recursive: true });
    const used = new Set(rows.flatMap((row) => row.sources));
    for (const name of used) {
      const source = path.join(resultsDir, name);
      writeFileSync(path.join(evidence, name), scrubPaths(readFileSync(source, 'utf8')), 'utf8');
      const picture = screenshotOf(files.find((file) => file.name === name)?.json);
      if (picture !== undefined && existsSync(path.join(PERF_DIR, picture))) {
        copyFileSync(path.join(PERF_DIR, picture), path.join(evidence, path.basename(picture)));
      }
    }
    log(`Evidence: ${String(used.size)} result files copied to docs/qa/evidencias/${date}/perf/`);
  }
  log(`Rows: ${rows.map((row) => `${row.item.id}=${row.verdict ?? 'info'}`).join(', ')}`);
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.exitCode = reportFailure('report', error);
  }
}
