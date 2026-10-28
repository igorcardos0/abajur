// RNF-05 (replay) and RNF-07 (database): runs the benches of packages/db and judges their JSON against the limits of the
// PLANO again (it does not trust the verdict a bench prints about itself).
//
//   pnpm --filter @escritorio/perf bench:db                      # official: replay, ingest, metrics (about 35 min, machine free)
//   pnpm --filter @escritorio/perf bench:db --only replay        # one of them (the RNF that needs the others stays NAO_VERIFICADO)
//   pnpm --filter @escritorio/perf bench:db --from-existing      # runs NOTHING: reads and judges the files already in bench/out
//   pnpm --filter @escritorio/perf bench:db --smoke              # same as --from-existing, written as a smoke result
//
// The benches are the work of the data lead (packages/db/bench) and write to packages/db/bench/out/*.json. Before running
// them this script copies the files that are there to tests/perf/results/db-bench-previous/ so nothing is lost. The
// 1-million-event database (`bench:load`) is reused when it exists and is NOT rebuilt here (8 minutes; run
// `pnpm --filter @escritorio/db bench:load` first on a fresh checkout). `--from-existing` is how the report quotes the
// numbers of the data lead as REFERENCE: they were not taken by QA in the test window and never become a QA verdict.
import { spawn } from 'node:child_process';
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { cliArgs, commandLine, fixed, log, reportFailure } from './cli-util.ts';
import { PERF_DIR, REPO_ROOT } from './paths.ts';
import {
  assembleEnvelope,
  runPreflight,
  stampName,
  writeResult,
  type Preflight,
} from './results.ts';
import { evaluateDbBenches, type Check, type DbBenchChecks, type Verdict } from './rnf.ts';
import { stampRealSettings } from './sandbox.ts';

const DB_DIR = path.join(REPO_ROOT, 'packages', 'db');
const OUT = path.join(DB_DIR, 'bench', 'out');
const RESULTS = path.join(PERF_DIR, 'results');

type BenchName = 'replay' | 'ingest' | 'metrics';

const BENCHES: Readonly<Record<BenchName, { readonly script: string; readonly output: string }>> = {
  replay: { script: 'bench/replay.ts', output: 'replay.json' },
  ingest: { script: 'bench/ingest.ts', output: 'ingest.json' },
  metrics: { script: 'bench/metrics.ts', output: 'metrics-result.json' },
};

function readJson(file: string): unknown {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as unknown) : undefined;
}

/** Copies the files the benches will overwrite, so the earlier numbers stay on disk. */
function backupExisting(): string[] {
  const dir = path.join(RESULTS, 'db-bench-previous');
  mkdirSync(dir, { recursive: true });
  const copied: string[] = [];
  for (const { output } of Object.values(BENCHES)) {
    const source = path.join(OUT, output);
    if (!existsSync(source)) continue;
    const mtime = statSync(source).mtime.toISOString().replaceAll(/[:.]/g, '-');
    copyFileSync(source, path.join(dir, `${mtime}-${output}`));
    copied.push(output);
  }
  return copied;
}

function runBench(name: BenchName): Promise<number> {
  const logFile = path.join(RESULTS, `db-bench-${name}-${stampName()}.log`);
  mkdirSync(RESULTS, { recursive: true });
  const sink = createWriteStream(logFile);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BENCHES[name].script], {
      cwd: DB_DIR,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.pipe(sink, { end: false });
    child.stderr.pipe(sink, { end: false });
    child.on('error', reject);
    child.on('close', (code) => {
      sink.end();
      log(
        `  ${name}: exit ${String(code)}, log ${path.relative(PERF_DIR, logFile).replaceAll('\\', '/')}`,
      );
      resolve(code ?? 1);
    });
  });
}

function printChecks(title: string, checks: readonly Check[]): void {
  log(title);
  for (const item of checks) {
    log(
      `  ${item.pass ? 'PASS' : 'FAIL'} ${item.label.padEnd(46)} ${fixed(item.actual, 2).padStart(12)} ${item.kind === 'min' ? '>=' : '<='} ${fixed(item.limit, 2)}`,
    );
  }
}

const HELP = `Usage: bench:db [options]
  --only replay|ingest|metrics  run one bench
  --from-existing               run nothing: judge the files already in packages/db/bench/out (reference, not a QA verdict)
  --smoke                       same as --from-existing, written as a smoke result
  --allow-busy                  run even with other heavy processes (recorded)
Exit: 0 limits met | 1 violated | 2 not measurable`;

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: cliArgs(),
    allowPositionals: false,
    options: {
      only: { type: 'string' },
      'from-existing': { type: 'boolean' },
      smoke: { type: 'boolean' },
      'allow-busy': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help === true) {
    log(HELP);
    return 0;
  }
  const smoke = values.smoke === true;
  const fromExisting = smoke || values['from-existing'] === true;
  if (values.only !== undefined && !(values.only in BENCHES)) {
    throw new Error('--only must be replay, ingest or metrics');
  }
  const only = values.only as BenchName | undefined;
  const startedAt = new Date().toISOString();
  const realBefore = stampRealSettings();
  const preflight: Preflight | null =
    fromExisting || values['allow-busy'] === true ? null : runPreflight();
  if (preflight !== null && !preflight.clean) {
    const list = preflight.blockers.map((b) => `${b.name} (${String(b.pid)}): ${b.why}`).join('; ');
    throw new Error(
      `other load on the machine, a throughput measured now would not be trustworthy: ${list}. Close it, or pass --allow-busy.`,
    );
  }

  const ran: BenchName[] = [];
  const exits: Partial<Record<BenchName, number>> = {};
  if (!fromExisting) {
    log(
      `previous outputs kept in results/db-bench-previous: ${backupExisting().join(', ') || 'none'}`,
    );
    for (const name of ['replay', 'ingest', 'metrics'] as const) {
      if (only !== undefined && only !== name) continue;
      log(`=== bench ${name} ===`);
      exits[name] = await runBench(name);
      ran.push(name);
    }
  }

  const sources = {
    replay: path.join(OUT, BENCHES.replay.output),
    ingest: path.join(OUT, BENCHES.ingest.output),
    metrics: path.join(OUT, BENCHES.metrics.output),
  };
  const checks: DbBenchChecks = evaluateDbBenches(
    readJson(sources.replay),
    readJson(sources.ingest),
    readJson(sources.metrics),
  );
  const mtimes = Object.fromEntries(
    Object.entries(sources).map(([name, file]) => [
      name,
      existsSync(file) ? statSync(file).mtime.toISOString() : null,
    ]),
  );
  printChecks('RNF-05 (replay)', checks.rnf05);
  printChecks('RNF-07 (database)', checks.rnf07);
  printChecks('RNF-03 (ingestion side)', checks.rnf03Ingest);
  if (checks.missing.length > 0) log(`missing: ${checks.missing.join(', ')}`);

  const command = commandLine('pnpm --filter @escritorio/perf bench:db');
  const failedRuns = Object.entries(exits).filter(([, code]) => code !== 0);
  const complete = (needed: readonly BenchName[]): boolean =>
    !fromExisting && needed.every((name) => ran.includes(name)) && failedRuns.length === 0;
  const referenceNote = fromExisting
    ? 'numbers read from the files of the data lead (packages/db/bench/out): REFERENCE, not run by QA in the window'
    : undefined;
  const verdictFor = (pass: boolean, needed: readonly BenchName[]): Verdict =>
    complete(needed) ? (pass ? 'ATENDIDO' : 'NAO_ATENDIDO') : 'NAO_VERIFICADO';
  const common = { smoke, command, startedAt, realSettingsBefore: realBefore, preflight } as const;
  const data = {
    sources: mtimes,
    ran,
    exits,
    checks,
    benchAppliesTo: 'packages/db in-process (no Electron, no renderer)',
  };
  const files = [
    await writeResult(
      assembleEnvelope({
        ...common,
        rnf: 'RNF-05',
        scenario: 'replay',
        verdict: verdictFor(checks.rnf05Pass, ['replay']),
        reasons: [
          ...(referenceNote === undefined ? [] : [referenceNote]),
          'seek through the UI of the app is NAO_VERIFICADO: the replay screen has no stable selector or timing hook (QA-307)',
        ],
        data,
      }),
    ),
    await writeResult(
      assembleEnvelope({
        ...common,
        rnf: 'RNF-07',
        scenario: 'database',
        verdict: verdictFor(checks.rnf07Pass && checks.rnf03Ingest.every((c) => c.pass), [
          'ingest',
          'metrics',
        ]),
        reasons: referenceNote === undefined ? [] : [referenceNote],
        data,
      }),
    ),
  ];
  log();
  for (const file of files) log(`Saved: ${path.relative(PERF_DIR, file).replaceAll('\\', '/')}`);
  if (fromExisting) return 0;
  return checks.rnf05Pass && checks.rnf07Pass && failedRuns.length === 0 ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  process.exitCode = reportFailure('bench:db', error);
}
