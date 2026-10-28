// RNF-04 measurement CLI: >= 55 fps p50, >= 45 fps p5, <= 16 ms per frame p95 with 33 agents at 1080p.
//
//   pnpm --filter @escritorio/perf measure:fps                     # light test page (must pass)
//   pnpm --filter @escritorio/perf measure:fps --mode heavy     # heavy test page (must FAIL: negative control)
//   pnpm --filter @escritorio/perf measure:fps --self-test      # both, exit 0 only if light passes and heavy fails
//   pnpm --filter @escritorio/perf measure:fps --app            # the built app (pnpm build first), needs the hook
//
// Exit code: 0 limits met, 1 limits violated (or self-test failed), 2 the measurement could not be made or
// cannot be trusted (setup error, hook missing, trace and rAF disagree). Opens a real window: not part of
// `pnpm verify`. The result is also written to tests/perf/results/*.json.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { collectEnvironment, type EnvironmentInfo } from './environment.ts';
import { measureFps, type FpsMeasurement } from './fps-meter.ts';
import {
  CROSS_CHECK_TOLERANCE,
  evaluateRnf04,
  PERCENTILE_METHOD,
  RNF04,
  type FrameSummary,
  type Rnf04Verdict,
} from './frame-stats.ts';
import {
  DEFAULT_PAGE,
  launchApp,
  launchPage,
  PERF_DIR,
  waitForScene,
  type LaunchedTarget,
  type ReadyScene,
} from './launch.ts';

const RESULTS_DIR = path.join(PERF_DIR, 'results');

interface Config {
  readonly target: 'page' | 'app';
  readonly pageFile: string;
  readonly query: Readonly<Record<string, string>>;
  readonly durationMs: number;
  readonly warmupMs: number;
  readonly readyTimeoutMs: number;
  readonly outDir: string;
}

interface RunReport {
  readonly schema: 1;
  readonly command: string;
  readonly target: 'page' | 'app';
  readonly description: string;
  readonly config: {
    readonly durationMs: number;
    readonly warmupMs: number;
    readonly percentileMethod: string;
    readonly crossCheckTolerance: typeof CROSS_CHECK_TOLERANCE;
  };
  readonly scene: ReadyScene;
  readonly environment: EnvironmentInfo;
  readonly measurement: FpsMeasurement;
  /** RNF-04 verdict computed on the trace (primary source). */
  readonly rnf04: Rnf04Verdict;
  readonly conditions: {
    readonly agents: boolean;
    readonly viewport1080p: boolean;
    readonly hardwareGpu: boolean;
    readonly onBatteryPower: boolean;
  };
  /** True only for the built app, in RNF-04 conditions, on a hardware GPU: the only result that proves M6. */
  readonly provesM6: boolean;
  readonly crossCheckPass: boolean;
  /** 0 pass, 1 violation, 2 not trustworthy. */
  readonly exitCode: 0 | 1 | 2;
  readonly resultFile: string;
}

function log(line = ''): void {
  process.stdout.write(`${line}\n`);
}

function logError(line: string): void {
  process.stderr.write(`${line}\n`);
}

const fixed = (value: number, digits = 1): string => value.toFixed(digits);

function summaryRow(label: string, summary: FrameSummary): string {
  return [
    label.padEnd(24),
    String(summary.frames).padStart(7),
    fixed(summary.windowMs / 1000, 2).padStart(8),
    fixed(summary.fps.p50).padStart(9),
    fixed(summary.fps.p5).padStart(8),
    fixed(summary.frameMs.p50, 2).padStart(8),
    fixed(summary.frameMs.p95, 2).padStart(8),
    fixed(summary.frameMs.p99, 2).padStart(8),
    String(summary.longFrames).padStart(6),
  ].join(' ');
}

function printReport(report: RunReport): void {
  const { environment, measurement, rnf04 } = report;
  log(`Target      ${report.description}`);
  log(
    `Scene       agents=${String(report.scene.agentCount ?? 'unknown')} viewport=${String(report.scene.viewport.width)}x${String(report.scene.viewport.height)}`,
  );
  log(
    `Machine     ${environment.cpu.model} (${String(environment.cpu.logicalCores)} threads), ${String(environment.memoryGiB)} GiB, ${environment.os.platform} ${environment.os.release}`,
  );
  log(
    `Display     ${String(environment.display.width)}x${String(environment.display.height)} @ ${String(environment.display.refreshHz)} Hz, scale ${String(environment.display.scaleFactor)}`,
  );
  log(
    `GPU         active: ${environment.gpu.activeDevice ?? 'unknown'}; WebGL: ${environment.gpu.webglRenderer ?? 'unavailable'}; hardware accelerated: ${environment.gpu.hardwareAccelerated ? 'yes' : 'NO'}`,
  );
  log(
    `Versions    Electron ${environment.versions.electron}, Chromium ${environment.versions.chromium}, Node ${environment.versions.node}`,
  );
  log(
    `Window      warm-up ${fixed(measurement.options.warmupMs / 1000, 1)} s discarded, then ${fixed(measurement.options.durationMs / 1000, 1)} s`,
  );
  log();
  log(
    'source                  frames   window   fps p50   fps p5   ms p50   ms p95   ms p99   long',
  );
  log(summaryRow('trace (DrawFrame)', measurement.trace.summary));
  log(summaryRow('requestAnimationFrame', measurement.raf.summary));
  log();
  log(`Cross-check trace x rAF: ${measurement.crossCheck.pass ? 'OK' : 'DIVERGENT'}`);
  for (const item of measurement.crossCheck.divergences) {
    log(
      `  ${item.pass ? 'ok  ' : 'FAIL'} ${item.name.padEnd(18)} trace ${fixed(item.primary, 2)} | rAF ${fixed(item.reference, 2)} | diff ${fixed(item.difference, 2)} (allowed ${fixed(item.allowed, 2)})`,
    );
  }
  log();
  log('RNF-04 (on the trace)');
  for (const item of rnf04.checks) {
    const symbol = item.kind === 'min' ? '>=' : '<=';
    log(
      `  ${item.pass ? 'PASS' : 'FAIL'} ${item.label.padEnd(18)} ${fixed(item.actual, 2).padStart(8)} ${symbol} ${fixed(item.limit, 2)}`,
    );
  }
  if (rnf04.frameBudgetMs !== RNF04.frameMsP95Max) {
    log(
      `  note: ms budget raised from ${String(RNF04.frameMsP95Max)} to ${fixed(rnf04.frameBudgetMs, 2)} ms for a ${String(environment.display.refreshHz)} Hz display; literal verdict: ${rnf04.strictPass ? 'PASS' : 'FAIL'}`,
    );
  }
  const { conditions } = report;
  const warnings = [
    conditions.agents ? undefined : `scene does not report ${String(RNF04.agents)} agents`,
    conditions.viewport1080p ? undefined : 'viewport is not 1920x1080',
    conditions.hardwareGpu ? undefined : 'no hardware GPU: does not prove M6',
    conditions.onBatteryPower ? 'on battery power: the GPU/CPU may be throttled' : undefined,
  ].filter((warning) => warning !== undefined);
  for (const warning of warnings) log(`  warning: ${warning}`);
  log();
  const verdict =
    report.exitCode === 0
      ? 'PASS'
      : report.exitCode === 1
        ? 'FAIL (limits violated)'
        : 'INVALID (cannot be trusted)';
  log(
    `Result: ${verdict}${report.provesM6 ? ' - counts as M6 proof' : ' - does NOT count as M6 proof'}`,
  );
  log(`Saved: ${report.resultFile}`);
}

async function runOnce(config: Config): Promise<RunReport> {
  const target: LaunchedTarget =
    config.target === 'app'
      ? await launchApp()
      : await launchPage({ pageFile: config.pageFile, query: config.query });
  try {
    const scene = await waitForScene(target, {
      readyTimeoutMs: config.readyTimeoutMs,
      resizeWindow: config.target === 'app',
    });
    const environment = await collectEnvironment(target.app, target.page);
    const refreshHz = environment.display.refreshHz > 0 ? environment.display.refreshHz : undefined;
    const measurement = await measureFps(target.app, target.page, {
      durationMs: config.durationMs,
      warmupMs: config.warmupMs,
      refreshHz,
    });
    const rnf04 = evaluateRnf04(measurement.trace.summary, refreshHz);
    const conditions = {
      agents: scene.agentCount === RNF04.agents,
      viewport1080p:
        scene.viewport.width === RNF04.viewport.width &&
        scene.viewport.height === RNF04.viewport.height,
      hardwareGpu: environment.gpu.hardwareAccelerated,
      onBatteryPower: environment.onBatteryPower,
    };
    const crossCheckPass = measurement.crossCheck.pass;
    const exitCode = !crossCheckPass ? 2 : rnf04.pass ? 0 : 1;
    const label = config.target === 'app' ? 'app' : (config.query.mode ?? 'light');
    const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-');
    const resultFile = path.join(config.outDir, `fps-${config.target}-${label}-${stamp}.json`);
    const report: RunReport = {
      schema: 1,
      command: ['pnpm --filter @escritorio/perf measure:fps', ...cliArgs()].join(' ').trim(),
      target: config.target,
      description: target.description,
      config: {
        durationMs: config.durationMs,
        warmupMs: config.warmupMs,
        percentileMethod: PERCENTILE_METHOD,
        crossCheckTolerance: CROSS_CHECK_TOLERANCE,
      },
      scene,
      environment,
      measurement,
      rnf04,
      conditions,
      provesM6:
        config.target === 'app' &&
        exitCode === 0 &&
        conditions.agents &&
        conditions.viewport1080p &&
        conditions.hardwareGpu,
      crossCheckPass,
      exitCode,
      resultFile: path.relative(PERF_DIR, resultFile).replaceAll('\\', '/'),
    };
    await mkdir(config.outDir, { recursive: true });
    await writeFile(resultFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return report;
  } finally {
    await target.app.close();
  }
}

const HELP = `Usage: measure:fps [options]
  --app                 measure the built desktop app instead of a test page (needs pnpm build)
  --page <file>         test page (default pages/canvas-benchmark.html)
  --mode light|heavy    test page preset; heavy is the negative control that must violate RNF-04
  --n <int>             sprites on the test page (default 33; heavy 1500)
  --burn <ms>           synchronous CPU per frame on the test page (default 0; heavy 24)
  --fx <int>            blurred full-screen passes per frame on the test page (default 0; heavy 3)
  --duration <s>        measured time after the warm-up (default 10)
  --warmup <s>          warm-up discarded from the start (default 2)
  --ready-timeout <s>   wait for window.__escritorioPerf.ready (default 30)
  --out <dir>           directory of the JSON result (default tests/perf/results)
  --self-test           run light and heavy; exit 0 only if light passes and heavy fails
  -h, --help
Exit: 0 limits met | 1 limits violated | 2 measurement not possible or not trustworthy`;

function positive(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} must be a number > 0`);
  return value;
}

function buildConfig(
  values: ReturnType<typeof parseCli>['values'],
  mode: 'light' | 'heavy',
): Config {
  const query: Record<string, string> = { mode };
  for (const key of ['n', 'burn', 'fx'] as const) {
    const raw = values[key];
    if (raw !== undefined) {
      if (!/^\d+$/.test(raw)) throw new Error(`--${key} must be a non-negative integer`);
      query[key] = raw;
    }
  }
  return {
    target: values.app === true ? 'app' : 'page',
    pageFile: path.resolve(values.page ?? DEFAULT_PAGE),
    query,
    durationMs: positive('duration', values.duration, 10) * 1000,
    warmupMs: positive('warmup', values.warmup, 2) * 1000,
    readyTimeoutMs: positive('ready-timeout', values['ready-timeout'], 30) * 1000,
    outDir: path.resolve(values.out ?? RESULTS_DIR),
  };
}

/** Arguments of the CLI; a leading `--` (added by `pnpm run script -- args`) is dropped. */
function cliArgs(): string[] {
  const args = process.argv.slice(2);
  return args[0] === '--' ? args.slice(1) : args;
}

function parseCli() {
  return parseArgs({
    args: cliArgs(),
    allowPositionals: false,
    options: {
      app: { type: 'boolean' },
      page: { type: 'string' },
      mode: { type: 'string' },
      n: { type: 'string' },
      burn: { type: 'string' },
      fx: { type: 'string' },
      duration: { type: 'string' },
      warmup: { type: 'string' },
      'ready-timeout': { type: 'string' },
      out: { type: 'string' },
      'self-test': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
}

async function main(): Promise<number> {
  const { values } = parseCli();
  if (values.help === true) {
    log(HELP);
    return 0;
  }
  const mode = values.mode ?? 'light';
  if (mode !== 'light' && mode !== 'heavy') throw new Error('--mode must be light or heavy');

  if (values['self-test'] === true) {
    if (values.app === true) throw new Error('--self-test uses the test pages, not --app');
    const light = await runOnce(buildConfig(values, 'light'));
    printReport(light);
    log();
    log('------------------------------------------------------------------');
    log();
    const heavy = await runOnce(buildConfig(values, 'heavy'));
    printReport(heavy);
    log();
    const ok = light.exitCode === 0 && heavy.exitCode === 1;
    log(
      `Self-test: ${ok ? 'OK' : 'FAILED'} (light exit ${String(light.exitCode)}, expected 0; heavy exit ${String(heavy.exitCode)}, expected 1)`,
    );
    return ok ? 0 : 1;
  }

  const report = await runOnce(buildConfig(values, mode));
  printReport(report);
  return report.exitCode;
}

try {
  process.exitCode = await main();
} catch (error) {
  logError(`measure:fps: ${error instanceof Error ? error.message : String(error)}`);
  if (error instanceof Error && error.cause instanceof Error)
    logError(`  cause: ${error.cause.message}`);
  process.exitCode = 2;
}
