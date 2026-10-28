// RNF-01 (hook overhead): runs the bench of packages/hooks three times and judges the median.
//
//   pnpm --filter @escritorio/perf measure:hooks               # official: 3 executions x 300 runs per condition
//   pnpm --filter @escritorio/perf measure:hooks --smoke       # 1 execution x 15 runs: proves it runs, no result
//
// It never builds anything: it needs `packages/hooks/native/target/release/escritorio-hook.exe` and
// `escritorio-hook-ctl.exe`, built with the test arguments (`pnpm --filter @escritorio/hooks build:native:test`, run by the
// owner of the crate, not by this scenario). Without them the result is NAO_VERIFICADO with that reason.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { cliArgs, commandLine, fixed, log, numberOption, reportFailure } from './cli-util.ts';
import { PERF_DIR, REPO_ROOT } from './paths.ts';
import {
  assembleEnvelope,
  collectBuildFacts,
  runPreflight,
  writeResult,
  type Preflight,
} from './results.ts';
import {
  evaluateHooks,
  medianOfExecutions,
  RNF_LIMITS,
  type HookConditionSummary,
  type HooksVerdict,
  type Verdict,
} from './rnf.ts';
import { stampRealSettings } from './sandbox.ts';

const BENCH = path.join(REPO_ROOT, 'packages', 'hooks', 'bench', 'hooks-bench.mjs');
const BENCH_RESULTS = path.join(REPO_ROOT, 'packages', 'hooks', 'bench', 'results');

interface Config {
  readonly smoke: boolean;
  readonly executions: number;
  readonly n: number;
  readonly warmup: number;
  readonly allowBusy: boolean;
}

const HELP = `Usage: measure:hooks [options]
  --smoke          1 execution x 15 runs: proves the scenario runs; NOT a result
  --executions <n> executions of the bench (default 3; the median is judged)
  --n <runs>       runs per condition per execution (default 300)
  --warmup <runs>  (default 5)
  --allow-busy     measure even with other heavy processes running (recorded)
Exit: 0 criteria met | 1 violated | 2 not measurable`;

function parseConfig(): Config {
  const { values } = parseArgs({
    args: cliArgs(),
    allowPositionals: false,
    options: {
      smoke: { type: 'boolean' },
      executions: { type: 'string' },
      n: { type: 'string' },
      warmup: { type: 'string' },
      'allow-busy': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help === true) {
    log(HELP);
    process.exit(0);
  }
  const smoke = values.smoke === true;
  return {
    smoke,
    executions: numberOption('executions', values.executions, smoke ? 1 : 3, {
      min: 1,
      integer: true,
    }),
    n: numberOption('n', values.n, smoke ? 15 : 300, { min: 5, integer: true }),
    warmup: numberOption('warmup', values.warmup, smoke ? 2 : 5, { min: 0, integer: true }),
    allowBusy: values['allow-busy'] === true,
  };
}

function listResults(): Set<string> {
  return existsSync(BENCH_RESULTS) ? new Set(readdirSync(BENCH_RESULTS)) : new Set();
}

/** The condition lines of a bench output file (the first line is the machine). */
export function parseBenchFile(text: string): HookConditionSummary[] {
  const summaries: HookConditionSummary[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    if (typeof parsed.label !== 'string') continue;
    summaries.push(parsed as unknown as HookConditionSummary);
  }
  return summaries;
}

function runBenchOnce(config: Config): HookConditionSummary[] {
  const before = listResults();
  const run = spawnSync(
    process.execPath,
    [BENCH, '--n', String(config.n), '--warmup', String(config.warmup)],
    { encoding: 'utf8', windowsHide: true, cwd: path.dirname(BENCH), maxBuffer: 16 * 1024 * 1024 },
  );
  if (run.status !== 0) {
    throw new Error(
      `the bench exited with ${String(run.status)}: ${(run.stderr || run.stdout).trim().split('\n').slice(-3).join(' | ')}`,
    );
  }
  const created = [...listResults()].filter((name) => !before.has(name) && name.endsWith('.jsonl'));
  const file = created.sort().at(-1);
  if (file === undefined) throw new Error('the bench wrote no result file');
  return parseBenchFile(readFileSync(path.join(BENCH_RESULTS, file), 'utf8'));
}

function printVerdict(verdict: HooksVerdict): void {
  log(`process-creation floor (p95): ${fixed(verdict.floorP95Ms, 2)} ms`);
  log(
    'condition        role                  p50      p95      p99   p95-floor   literal limit   clean',
  );
  for (const row of verdict.rows) {
    log(
      `${row.label.padEnd(16)} ${row.role.padEnd(20)} ${fixed(row.p50Ms, 2).padStart(7)} ${fixed(row.p95Ms, 2).padStart(8)} ${fixed(row.p99Ms, 2).padStart(8)} ${fixed(row.p95OverFloorMs, 2).padStart(10)}   ${(row.literal === undefined ? '-' : `${row.literal.pass ? 'ok' : 'ABOVE'} (<= ${String(row.literal.limit)})`).padEnd(14)}  ${row.clean ? 'yes' : 'NO'}`,
    );
  }
  log(
    `literal criterion (20 ms open / 10 ms closed): ${verdict.literalPass ? 'met' : 'NOT met'} | increase over the floor <= ${String(RNF_LIMITS.rnf01.overFloorP95Ms)} ms and observe <= ${String(RNF_LIMITS.rnf01.observeP95Ms)} ms (L-QA-02): ${verdict.overFloorPass ? 'met' : 'NOT met'}`,
  );
}

async function main(): Promise<number> {
  const config = parseConfig();
  const startedAt = new Date().toISOString();
  const realBefore = stampRealSettings();
  const preflight: Preflight | null = config.smoke || config.allowBusy ? null : runPreflight();
  if (preflight !== null && !preflight.clean) {
    const list = preflight.blockers.map((b) => `${b.name} (${String(b.pid)}): ${b.why}`).join('; ');
    throw new Error(
      `other load on the machine, a process-creation time measured now would not be trustworthy: ${list}. Close it, or pass --allow-busy.`,
    );
  }
  const build = collectBuildFacts();
  const missing = [build.hookObserve, build.hookControl].filter((fact) => !fact.exists);
  if (missing.length > 0) {
    const envelope = assembleEnvelope({
      rnf: 'RNF-01',
      scenario: 'hooks',
      smoke: config.smoke,
      command: commandLine('pnpm --filter @escritorio/perf measure:hooks'),
      startedAt,
      realSettingsBefore: realBefore,
      preflight,
      verdict: 'NAO_VERIFICADO',
      reasons: [
        `missing executables: ${missing.map((fact) => fact.path).join(', ')} (the owner of the crate builds them)`,
      ],
      data: { executions: [] },
    });
    await writeResult(envelope);
    throw new Error(envelope.reasons.join('; '));
  }

  const executions: HookConditionSummary[][] = [];
  for (let index = 0; index < config.executions; index += 1) {
    log(`=== bench execution ${String(index + 1)} of ${String(config.executions)} ===`);
    const summaries = runBenchOnce(config);
    executions.push(summaries);
    printVerdict(evaluateHooks(summaries));
  }
  const merged = medianOfExecutions(executions);
  log();
  log(`=== median of ${String(executions.length)} executions ===`);
  const verdict = evaluateHooks(merged);
  printVerdict(verdict);
  const perExecution = executions.map((summaries) => evaluateHooks(summaries));
  const result: Verdict = verdict.pass ? 'ATENDIDO' : 'NAO_ATENDIDO';
  const reasons = [
    verdict.literalPass
      ? 'the literal criterion (20 ms / 10 ms) is also met'
      : 'the literal criterion (20 ms open / 10 ms closed) is NOT met on this machine; the verdict follows L-QA-02 (increase over the floor)',
  ];
  const envelope = assembleEnvelope({
    rnf: 'RNF-01',
    scenario: 'hooks',
    smoke: config.smoke,
    command: commandLine('pnpm --filter @escritorio/perf measure:hooks'),
    startedAt,
    realSettingsBefore: realBefore,
    preflight,
    verdict: result,
    reasons,
    data: {
      method:
        'packages/hooks/bench/hooks-bench.mjs run N times, each condition spawned as Claude Code does it (stdin, windowsHide), conditions interleaved per round; median of the executions',
      config: { executions: config.executions, runsPerCondition: config.n, warmup: config.warmup },
      sr156Matrix: {
        'asynchronous (observe), app open': ['observe-real', 'observe-rules'],
        'asynchronous (observe), app closed':
          'same code path as open (observe never opens the pipe); NOT measured separately, see QA-305',
        'synchronous (control), app open': 'ctl-up',
        'synchronous (control), app closed': 'ctl-down',
      },
      median: verdict,
      executions: perExecution,
      rawMedianSummaries: merged,
    },
  });
  const file = await writeResult(envelope);
  log();
  log(`Verdict: ${envelope.verdict}${config.smoke ? ' (smoke: not a result)' : ''}`);
  log(`Saved: ${path.relative(PERF_DIR, file).replaceAll('\\', '/')}`);
  return config.smoke ? 0 : verdict.pass ? 0 : 1;
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    process.exitCode = reportFailure('measure:hooks', error);
  }
}
