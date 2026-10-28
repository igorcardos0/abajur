// RNF-04 measurement CLI: >= 55 fps p50, >= 45 fps p5, <= 16 ms per frame p95 with 33 agents at 1080p.
//
//   pnpm --filter @escritorio/perf measure:fps                       # light test page (must pass)
//   pnpm --filter @escritorio/perf measure:fps --mode heavy          # heavy test page (must FAIL: negative control)
//   pnpm --filter @escritorio/perf measure:fps --self-test           # both, exit 0 only if light passes and heavy fails
//   pnpm --filter @escritorio/perf measure:fps --app                 # the built app, sandboxed, 33 agents (pnpm build first)
//   pnpm --filter @escritorio/perf measure:fps --app --agents 9      # same scene with 9 agents (the other point of the curve)
//   pnpm --filter @escritorio/perf measure:fps --app --scene-check   # hidden window, NO measurement: proves the scene has 33 agents
//
// Exit code: 0 limits met, 1 limits violated (or self-test failed), 2 the measurement could not be made or
// cannot be trusted (setup error, hook missing, trace and rAF disagree, other load on the machine). Opens a real
// window: not part of `pnpm verify`. The result is also written to tests/perf/results/*.json.
//
// `--app` always runs inside a sandbox (temporary Electron profile, LOCALAPPDATA, APPDATA, USERPROFILE and Claude
// config folder; the real ~/.claude is never touched) and writes a team session into its spool: the agents of the
// team working at the same time, with a steady trickle of events (`--churn`, events/s) so the scene keeps changing.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  openSession,
  startChurn,
  waitForRuntimeLive,
  waitForSession,
  writeScene,
  type ChurnRunner,
  type WrittenScene,
} from './app-scene.ts';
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
  type LaunchedApp,
  type LaunchedTarget,
  type ReadyScene,
} from './launch.ts';
import {
  assembleEnvelope,
  collectBuildFacts,
  runPreflight,
  writeResult,
  type BuildFacts,
  type Preflight,
} from './results.ts';
import { spread, verdictOf, type Spread, type Verdict } from './rnf.ts';
import { stampRealSettings, type FileStamp } from './sandbox.ts';

const RESULTS_DIR = path.join(PERF_DIR, 'results');
const DEFAULT_CHURN_EVENTS_PER_SECOND = 4;

interface Config {
  readonly target: 'page' | 'app';
  readonly pageFile: string;
  readonly query: Readonly<Record<string, string>>;
  readonly durationMs: number;
  readonly warmupMs: number;
  readonly readyTimeoutMs: number;
  readonly outDir: string;
  /** App target: agents in the scene (33 = the whole team). */
  readonly agents: number;
  readonly churnEventsPerSecond: number;
  readonly arrival: 'seated' | 'live';
  /** Time between the scene being ready and the first sample (the walk-in of a live arrival lasts about 8 s). */
  readonly settleMs: number;
  /** Prove the scene (33 agents, hook ready) in a hidden window without measuring anything. */
  readonly sceneCheck: boolean;
  readonly hidden: boolean;
  readonly allowBusy: boolean;
  readonly repeat: number;
}

interface SceneSetup {
  readonly agentsRequested: number;
  readonly spoolLines: number;
  readonly sessionId: string;
  readonly arrival: 'seated' | 'live';
  readonly churnEventsPerSecond: number;
  readonly churnSwaps: number;
  readonly settleMs: number;
  readonly screenshot: string | null;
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
  readonly sceneSetup: SceneSetup | null;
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
  readonly verdict: Verdict;
  readonly build: BuildFacts;
  readonly preflight: Preflight | null;
  readonly realSettings: { readonly before: FileStamp; readonly after: FileStamp };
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
  if (report.sceneSetup !== null) {
    const setup = report.sceneSetup;
    log(
      `Spool       ${String(setup.spoolLines)} lines, ${String(setup.agentsRequested)} agents, arrival ${setup.arrival}, churn ${String(setup.churnEventsPerSecond)} ev/s (${String(setup.churnSwaps)} swaps), settle ${fixed(setup.settleMs / 1000, 1)} s`,
    );
  }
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

function stamp(): string {
  return new Date().toISOString().replaceAll(/[:.]/g, '-');
}

/** Wait on the clock, on purpose: the scene has no "walk-in finished" signal (see docs/techlead/pedidos/O3-QA-01.md). */
async function settle(ms: number): Promise<void> {
  if (ms > 0) await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

interface AppScene {
  readonly target: LaunchedApp;
  readonly written: WrittenScene;
  readonly scene: ReadyScene;
  churn: ChurnRunner | undefined;
}

/** Starts the sandboxed app on a team scene and returns once the scene reports `ready` with all its agents. */
async function startAppScene(config: Config): Promise<AppScene> {
  const holder: { written?: WrittenScene } = {};
  const target = await launchApp({
    hidden: config.hidden,
    perfHook: true,
    beforeLaunch: async (sandbox) => {
      if (config.arrival === 'seated') {
        holder.written = await writeScene(sandbox, { agents: config.agents, arrival: 'seated' });
      }
    },
  });
  try {
    await waitForRuntimeLive(target.page, config.readyTimeoutMs);
    const written =
      holder.written ??
      (await writeScene(target.sandbox, { agents: config.agents, arrival: 'live' }));
    await waitForSession(target.page, written.scene.sessionId, config.readyTimeoutMs);
    await openSession(target.page, written.scene.sessionId);
    const scene = await waitForScene(target, {
      readyTimeoutMs: config.readyTimeoutMs,
      resizeWindow: !config.hidden,
      expectedAgents: config.agents,
    });
    return { target, written, scene, churn: undefined };
  } catch (error) {
    await target.dispose();
    throw error;
  }
}

async function screenshotOf(target: LaunchedTarget, file: string): Promise<string | null> {
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await target.page.screenshot({ path: file });
    return path.relative(PERF_DIR, file).replaceAll('\\', '/');
  } catch {
    return null;
  }
}

async function runOnce(config: Config, index: number): Promise<RunReport> {
  const realBefore = stampRealSettings();
  const preflight = config.target === 'app' && !config.allowBusy ? runPreflight() : null;
  if (preflight !== null && !preflight.clean) {
    const list = preflight.blockers.map((b) => `${b.name} (${String(b.pid)}): ${b.why}`).join('; ');
    throw new Error(
      `other load on the machine, a frame rate measured now would not be trustworthy: ${list}. ` +
        'Close it, or pass --allow-busy to record the run as taken under load.',
    );
  }
  let appScene: AppScene | undefined;
  let target: LaunchedTarget;
  let scene: ReadyScene;
  if (config.target === 'app') {
    appScene = await startAppScene(config);
    target = appScene.target;
    scene = appScene.scene;
  } else {
    target = await launchPage({ pageFile: config.pageFile, query: config.query });
    try {
      scene = await waitForScene(target, {
        readyTimeoutMs: config.readyTimeoutMs,
        resizeWindow: false,
      });
    } catch (error) {
      await target.dispose();
      throw error;
    }
  }
  try {
    if (appScene !== undefined && config.churnEventsPerSecond > 0) {
      appScene.churn = startChurn(appScene.written, config.churnEventsPerSecond);
    }
    await settle(config.settleMs);
    const environment = await collectEnvironment(target.app, target.page);
    const refreshHz = environment.display.refreshHz > 0 ? environment.display.refreshHz : undefined;
    const measurement = await measureFps(target.app, target.page, {
      durationMs: config.durationMs,
      warmupMs: config.warmupMs,
      refreshHz,
    });
    const churnSwaps = (await appScene?.churn?.stop()) ?? 0;
    const label =
      config.target === 'app' ? `${String(config.agents)}agents` : (config.query.mode ?? 'light');
    const screenshotFile = path.join(
      config.outDir,
      `fps-${config.target}-${label}-${stamp()}-${String(index + 1)}.png`,
    );
    const screenshot = config.target === 'app' ? await screenshotOf(target, screenshotFile) : null;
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
    const provesM6 =
      config.target === 'app' &&
      exitCode === 0 &&
      conditions.agents &&
      conditions.viewport1080p &&
      conditions.hardwareGpu;
    const verdict: Verdict =
      config.target !== 'app' || !conditions.agents
        ? 'NAO_VERIFICADO'
        : exitCode === 2
          ? 'NAO_VERIFICADO'
          : verdictOf(provesM6, false);
    const resultFile = path.join(config.outDir, `fps-${config.target}-${label}-${stamp()}.json`);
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
      sceneSetup:
        appScene === undefined
          ? null
          : {
              agentsRequested: config.agents,
              spoolLines: appScene.written.lines,
              sessionId: appScene.written.scene.sessionId,
              arrival: config.arrival,
              churnEventsPerSecond: config.churnEventsPerSecond,
              churnSwaps,
              settleMs: config.settleMs,
              screenshot,
            },
      environment,
      measurement,
      rnf04,
      conditions,
      provesM6,
      crossCheckPass,
      exitCode,
      verdict,
      build: collectBuildFacts(),
      preflight,
      realSettings: { before: realBefore, after: stampRealSettings() },
      resultFile: path.relative(PERF_DIR, resultFile).replaceAll('\\', '/'),
    };
    await mkdir(config.outDir, { recursive: true });
    await writeFile(resultFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return report;
  } finally {
    await appScene?.churn?.stop().catch(() => undefined);
    await target.dispose();
  }
}

/**
 * `--scene-check`: starts the sandboxed app in a hidden window on the team scene, waits for `ready` with all the agents
 * and reports it (plus a screenshot). It samples no frame: it is the proof that the scenario works, not a measurement.
 */
async function sceneCheck(config: Config): Promise<number> {
  const startedAt = new Date().toISOString();
  const realBefore = stampRealSettings();
  const appScene = await startAppScene({ ...config, hidden: true });
  try {
    if (config.churnEventsPerSecond > 0) {
      appScene.churn = startChurn(appScene.written, config.churnEventsPerSecond);
      await settle(2000);
    }
    const screenshotFile = path.join(
      RESULTS_DIR,
      'smoke',
      `scene-check-${String(config.agents)}agents-${stamp()}.png`,
    );
    const screenshot = await screenshotOf(appScene.target, screenshotFile);
    const swaps = (await appScene.churn?.stop()) ?? 0;
    const ok = appScene.scene.agentCount === config.agents;
    const envelope = assembleEnvelope({
      rnf: 'RNF-04',
      scenario: `scene-check-${String(config.agents)}agents`,
      smoke: true,
      command: ['pnpm --filter @escritorio/perf measure:fps', ...cliArgs()].join(' ').trim(),
      startedAt,
      realSettingsBefore: realBefore,
      preflight: null,
      verdict: 'NAO_VERIFICADO',
      reasons: ok
        ? []
        : [
            `scene reported ${String(appScene.scene.agentCount)} agents, expected ${String(config.agents)}`,
          ],
      data: {
        agentsRequested: config.agents,
        agentCount: appScene.scene.agentCount,
        spoolLines: appScene.written.lines,
        sessionId: appScene.written.scene.sessionId,
        arrival: config.arrival,
        churnSwaps: swaps,
        hiddenWindow: true,
        screenshot,
      },
    });
    const file = await writeResult(envelope);
    log(
      `Scene check: agentCount=${String(appScene.scene.agentCount)} (expected ${String(config.agents)}), ${String(appScene.written.lines)} spool lines, ${String(swaps)} churn swaps, hidden window, nothing measured.`,
    );
    log(`Saved: ${file}`);
    return ok ? 0 : 1;
  } finally {
    await appScene.churn?.stop().catch(() => undefined);
    await appScene.target.dispose();
  }
}

const HELP = `Usage: measure:fps [options]
  --app                 measure the built desktop app (needs pnpm build), sandboxed, on a team scene
  --agents <n>          agents in the scene of --app, 1..33 (default 33)
  --churn <ev/s>        events per second written while measuring (default ${String(DEFAULT_CHURN_EVENTS_PER_SECOND)}; 0 = static scene)
  --arrival seated|live seated: scene already at the desks when the app opens (default); live: agents walk in
  --settle <s>          wait between "ready" and the first sample (default 3 seated, 12 live)
  --repeat <n>          n separate runs, one after the other, with the variation between them (default 1)
  --scene-check         hidden window, measures NOTHING: proves the scene reaches ready with all the agents
  --hidden              hidden window (only valid with --scene-check: a hidden window gives no valid frame rate)
  --allow-busy          measure even if other heavy processes are running (recorded as taken under load)
  --page <file>         test page (default pages/canvas-benchmark.html)
  --mode light|heavy    test page preset; heavy is the negative control that must violate RNF-04
  --n <int>             sprites on the test page (default 33; heavy 1500)
  --burn <ms>           synchronous CPU per frame on the test page (default 0; heavy 24)
  --fx <int>            blurred full-screen passes per frame on the test page (default 0; heavy 3)
  --duration <s>        measured time after the warm-up (default 10)
  --warmup <s>          warm-up discarded from the start (default 2)
  --ready-timeout <s>   wait for window.__escritorioPerf.ready (default 60)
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

function nonNegative(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} must be a number >= 0`);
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
  const arrival = values.arrival ?? 'seated';
  if (arrival !== 'seated' && arrival !== 'live')
    throw new Error('--arrival must be seated or live');
  const agents = positive('agents', values.agents, RNF04.agents);
  if (!Number.isInteger(agents) || agents > RNF04.agents) {
    throw new Error(`--agents must be an integer between 1 and ${String(RNF04.agents)}`);
  }
  const repeat = positive('repeat', values.repeat, 1);
  if (!Number.isInteger(repeat)) throw new Error('--repeat must be an integer');
  const sceneCheckFlag = values['scene-check'] === true;
  if (values.hidden === true && !sceneCheckFlag) {
    throw new Error(
      '--hidden is only valid with --scene-check: a hidden window gives no valid frame rate',
    );
  }
  if (sceneCheckFlag && values.app !== true) throw new Error('--scene-check needs --app');
  return {
    target: values.app === true ? 'app' : 'page',
    pageFile: path.resolve(values.page ?? DEFAULT_PAGE),
    query,
    durationMs: positive('duration', values.duration, 10) * 1000,
    warmupMs: positive('warmup', values.warmup, 2) * 1000,
    readyTimeoutMs: positive('ready-timeout', values['ready-timeout'], 60) * 1000,
    outDir: path.resolve(values.out ?? RESULTS_DIR),
    agents,
    churnEventsPerSecond: nonNegative('churn', values.churn, DEFAULT_CHURN_EVENTS_PER_SECOND),
    arrival,
    settleMs: nonNegative('settle', values.settle, arrival === 'live' ? 12 : 3) * 1000,
    sceneCheck: sceneCheckFlag,
    hidden: sceneCheckFlag,
    allowBusy: values['allow-busy'] === true,
    repeat,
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
      agents: { type: 'string' },
      churn: { type: 'string' },
      arrival: { type: 'string' },
      settle: { type: 'string' },
      repeat: { type: 'string' },
      'scene-check': { type: 'boolean' },
      hidden: { type: 'boolean' },
      'allow-busy': { type: 'boolean' },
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

function printVariation(reports: readonly RunReport[]): void {
  const column = (pick: (r: RunReport) => number): Spread => spread(reports.map(pick));
  const rows: readonly [string, Spread][] = [
    ['fps p50 (trace)', column((r) => r.measurement.trace.summary.fps.p50)],
    ['fps p5 (trace)', column((r) => r.measurement.trace.summary.fps.p5)],
    ['frame ms p95 (trace)', column((r) => r.measurement.trace.summary.frameMs.p95)],
    ['frame ms p99 (trace)', column((r) => r.measurement.trace.summary.frameMs.p99)],
  ];
  log(`Variation over ${String(reports.length)} runs (each with its own app launch):`);
  for (const [label, s] of rows) {
    log(
      `  ${label.padEnd(22)} median ${fixed(s.median, 2).padStart(8)}   min ${fixed(s.min, 2).padStart(8)}   max ${fixed(s.max, 2).padStart(8)}   range ${fixed(s.rangePercent, 1)} % of the median`,
    );
  }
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
    const light = await runOnce(buildConfig(values, 'light'), 0);
    printReport(light);
    log();
    log('------------------------------------------------------------------');
    log();
    const heavy = await runOnce(buildConfig(values, 'heavy'), 0);
    printReport(heavy);
    log();
    const ok = light.exitCode === 0 && heavy.exitCode === 1;
    log(
      `Self-test: ${ok ? 'OK' : 'FAILED'} (light exit ${String(light.exitCode)}, expected 0; heavy exit ${String(heavy.exitCode)}, expected 1)`,
    );
    return ok ? 0 : 1;
  }

  const config = buildConfig(values, mode);
  if (config.sceneCheck) return sceneCheck(config);

  const reports: RunReport[] = [];
  for (let index = 0; index < config.repeat; index += 1) {
    if (config.repeat > 1) log(`=== run ${String(index + 1)} of ${String(config.repeat)} ===`);
    const report = await runOnce(config, index);
    printReport(report);
    log();
    reports.push(report);
  }
  if (reports.length > 1) printVariation(reports);
  return Math.max(...reports.map((report) => report.exitCode));
}

try {
  process.exitCode = await main();
} catch (error) {
  logError(`measure:fps: ${error instanceof Error ? error.message : String(error)}`);
  if (error instanceof Error && error.cause instanceof Error)
    logError(`  cause: ${error.cause.message}`);
  process.exitCode = 2;
}
