/**
 * bench:all (lead-dados, O1-DA-01): runs the four benches in order and prints one verdict per requirement.
 *
 *   pnpm --filter @escritorio/db bench:all [--skip-load]
 *
 * Order: load (1 million events, reused when the parameters match) -> ingest (RNF-07/RNF-03) -> replay (RNF-05) ->
 * metrics (RNF-07, over the database of the load). Each bench keeps its own flags (see its header); this script runs
 * them with the defaults. Takes ~15 min on the reference machine: do not run it while someone else needs the CPU.
 * Child processes are hidden (`windowsHide`): no console window. Exit code 1 when any bench fails.
 * Node 24 type stripping: erasable TypeScript only.
 */
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const BENCH_DIR = resolve(import.meta.dirname);
const PKG_DIR = resolve(BENCH_DIR, '..');

const skipLoad = process.argv.includes('--skip-load');
const steps: { name: string; file: string; requirement: string }[] = [
  ...(skipLoad
    ? []
    : [{ name: 'load', file: 'load-db.ts', requirement: 'database of 1 million events' }]),
  {
    name: 'ingest',
    file: 'ingest.ts',
    requirement: 'RNF-07 (>= 500 events/s), RNF-03 (0 loss, 0 duplicate)',
  },
  {
    name: 'replay',
    file: 'replay.ts',
    requirement: 'RNF-05 (20 thousand events <= 2 s, seek <= 200 ms)',
  },
  {
    name: 'metrics',
    file: 'metrics.ts',
    requirement: 'RNF-07 (getProjectMetrics <= 300 ms at 1 million events)',
  },
];

function out(line: string): void {
  process.stdout.write(`${line}\n`);
}

const results: { name: string; requirement: string; ok: boolean; seconds: number }[] = [];
for (const step of steps) {
  out(`\n=== bench:${step.name} ===`);
  const started = performance.now();
  const run = spawnSync(process.execPath, [join(BENCH_DIR, step.file)], {
    cwd: PKG_DIR,
    stdio: 'inherit',
    windowsHide: true,
  });
  results.push({
    name: step.name,
    requirement: step.requirement,
    ok: run.status === 0,
    seconds: (performance.now() - started) / 1000,
  });
  if (run.status !== 0) break;
}

out('\nbench   result  time (s)  requirement');
out('------  ------  --------  -----------');
for (const r of results) {
  out(
    `${r.name.padEnd(6)}  ${(r.ok ? 'PASS' : 'FAIL').padEnd(6)}  ${r.seconds.toFixed(1).padStart(8)}  ${r.requirement}`,
  );
}
process.exitCode = results.length === steps.length && results.every((r) => r.ok) ? 0 : 1;
