// RNF-06 (resources): the app at rest uses <= 400 MB of RAM and <= 3 % CPU, and starts in <= 3 s until the building.
//
//   pnpm --filter @escritorio/perf measure:resources             # official: visible window, 60 s of idle per state (about 5 min)
//   pnpm --filter @escritorio/perf measure:resources --smoke     # hidden window, 5 s: proves it runs, no result
//
// Three measurements, each in a sandboxed app:
//   * building   no session open (the building, the idle state of the product);
//   * session-33 the office of a session with the 33 agents of the team (none of them receives events: at rest);
//   * cold start `_electron.launch` until the <h1> of the building, three launches on an existing data folder (the
//                first launch of a data folder also migrates the database and is not what a user lives with).
// RAM = working set summed over every process of the app (`app.getAppMetrics()`, the sum counts shared pages once per
// process, so it is conservative); the private bytes are reported next to it. CPU = cumulative CPU time over the window
// as a share of the whole machine. The build is NOT packaged: the verdict is INDICATIVO, the official one is O4-QA-02.
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  openSession,
  waitForRuntimeLive,
  waitForSession,
  writeScene,
  type WrittenScene,
} from './app-scene.ts';
import {
  cliArgs,
  commandLine,
  fixed,
  log,
  numberOption,
  pause,
  reportFailure,
} from './cli-util.ts';
import { launchApp, PERF_DIR, waitForScene, type LaunchedApp } from './launch.ts';
import {
  assembleEnvelope,
  machineFacts,
  runPreflight,
  writeResult,
  type Preflight,
} from './results.ts';
import {
  breakdownByType,
  toSample,
  type MetricsSample,
  type ProcessMetric,
  type TypeBreakdown,
} from './resources.ts';
import {
  evaluateResources,
  median,
  RNF_LIMITS,
  verdictOf,
  type ResourceVerdict,
  type Verdict,
} from './rnf.ts';
import { createSandbox, removeSandbox, stampRealSettings } from './sandbox.ts';

interface Config {
  readonly smoke: boolean;
  readonly idleSeconds: number;
  readonly settleSeconds: number;
  readonly coldRuns: number;
  readonly hidden: boolean;
  readonly allowBusy: boolean;
  readonly readyTimeoutMs: number;
}

interface StateResult {
  readonly state: 'building' | 'session-33';
  readonly verdict: ResourceVerdict;
  readonly privateMbMedian: number;
  readonly processes: number;
  readonly breakdown: readonly TypeBreakdown[];
  readonly agentCount: number | null;
}

interface ColdStart {
  readonly runsMs: readonly number[];
  readonly medianMs: number;
  /** `_electron.launch` returning (the window exists) and then the <h1>, per run. */
  readonly launchMs: readonly number[];
  readonly check: { readonly pass: boolean; readonly limitMs: number };
}

const HELP = `Usage: measure:resources [options]
  --smoke             hidden window, 5 s of idle, 1 cold start: proves the scenario runs; NOT a result
  --idle <s>          idle window per state (default 60)
  --settle <s>        wait after the app is ready, before sampling (default 10)
  --cold-runs <n>     timed launches for the cold start (default 3)
  --hidden            hidden window (a hidden window does not draw: the numbers are not the product's)
  --allow-busy        measure even with other heavy processes running (recorded)
  --ready-timeout <s> (default 60)
Exit: 0 limits met | 1 violated | 2 not measurable`;

function parseConfig(): Config {
  const { values } = parseArgs({
    args: cliArgs(),
    allowPositionals: false,
    options: {
      smoke: { type: 'boolean' },
      idle: { type: 'string' },
      settle: { type: 'string' },
      'cold-runs': { type: 'string' },
      hidden: { type: 'boolean' },
      'allow-busy': { type: 'boolean' },
      'ready-timeout': { type: 'string' },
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
    idleSeconds: numberOption('idle', values.idle, smoke ? 5 : 60, { min: 2 }),
    settleSeconds: numberOption('settle', values.settle, smoke ? 2 : 10, { min: 0 }),
    coldRuns: numberOption('cold-runs', values['cold-runs'], smoke ? 1 : 3, {
      min: 1,
      integer: true,
    }),
    hidden: smoke || values.hidden === true,
    allowBusy: values['allow-busy'] === true,
    readyTimeoutMs: numberOption('ready-timeout', values['ready-timeout'], 60, { min: 1 }) * 1000,
  };
}

async function readMetrics(app: LaunchedApp): Promise<ProcessMetric[]> {
  return app.app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics());
}

/** One reading per second for `seconds`; the clock of the samples is the Node clock. */
async function sampleIdle(
  app: LaunchedApp,
  seconds: number,
): Promise<{ samples: MetricsSample[]; last: ProcessMetric[] }> {
  const samples: MetricsSample[] = [];
  const started = performance.now();
  let last: ProcessMetric[] = [];
  for (let second = 0; second <= seconds; second += 1) {
    await pause(started + second * 1000 - performance.now());
    last = await readMetrics(app);
    samples.push(toSample(last, performance.now() - started));
  }
  return { samples, last };
}

async function measureState(config: Config, state: StateResult['state']): Promise<StateResult> {
  const holder: { written?: WrittenScene } = {};
  const app = await launchApp({
    hidden: config.hidden,
    perfHook: true,
    beforeLaunch: async (sandbox) => {
      if (state === 'session-33') {
        holder.written = await writeScene(sandbox, { agents: 33, arrival: 'seated' });
      }
    },
  });
  try {
    await waitForRuntimeLive(app.page, config.readyTimeoutMs);
    await app.page
      .locator('h1')
      .first()
      .waitFor({ state: 'attached', timeout: config.readyTimeoutMs });
    let agentCount: number | null = null;
    if (holder.written !== undefined) {
      await waitForSession(app.page, holder.written.scene.sessionId, config.readyTimeoutMs);
      await openSession(app.page, holder.written.scene.sessionId);
      const scene = await waitForScene(app, {
        readyTimeoutMs: config.readyTimeoutMs,
        resizeWindow: false,
        expectedAgents: 33,
      });
      agentCount = scene.agentCount ?? null;
    }
    await pause(config.settleSeconds * 1000);
    const { samples, last } = await sampleIdle(app, config.idleSeconds);
    const cores = machineFacts().logicalCores;
    const verdict = evaluateResources(samples, cores, 0);
    return {
      state,
      verdict,
      privateMbMedian: Math.round(median(samples.map((sample) => sample.privateMb)) * 10) / 10,
      processes: samples.at(-1)?.processes ?? 0,
      breakdown: breakdownByType(last),
      agentCount,
    };
  } finally {
    await app.dispose();
  }
}

/** Launches on an existing data folder and times `_electron.launch` until the <h1> of the building. */
async function measureColdStart(config: Config): Promise<ColdStart> {
  const sandbox = createSandbox();
  try {
    // The first launch of a data folder migrates the database: not timed, it only creates what a user already has.
    const first = await launchApp({ hidden: config.hidden, perfHook: false, sandbox });
    await waitForRuntimeLive(first.page, config.readyTimeoutMs);
    await first.closeKeepingData();
    const runsMs: number[] = [];
    const launchMs: number[] = [];
    for (let run = 0; run < config.coldRuns; run += 1) {
      const app = await launchApp({ hidden: config.hidden, perfHook: false, sandbox });
      const windowAt = performance.now();
      await app.page
        .locator('h1')
        .first()
        .waitFor({ state: 'visible', timeout: config.readyTimeoutMs })
        .catch(async () => {
          // A hidden window never becomes "visible" for Playwright: attached is the best it can say.
          await app.page
            .locator('h1')
            .first()
            .waitFor({ state: 'attached', timeout: config.readyTimeoutMs });
        });
      const readyAt = performance.now();
      runsMs.push(readyAt - app.launchStartedAt);
      launchMs.push(windowAt - app.launchStartedAt);
      await app.closeKeepingData();
    }
    const medianMs = median(runsMs);
    return {
      runsMs: runsMs.map((value) => Math.round(value)),
      medianMs: Math.round(medianMs),
      launchMs: launchMs.map((value) => Math.round(value)),
      check: {
        pass: medianMs <= RNF_LIMITS.rnf06.coldStartMs,
        limitMs: RNF_LIMITS.rnf06.coldStartMs,
      },
    };
  } finally {
    await removeSandbox(sandbox);
  }
}

function printState(result: StateResult): void {
  const { verdict } = result;
  log(
    `State ${result.state}${result.agentCount === null ? '' : ` (agentCount ${String(result.agentCount)})`}`,
  );
  log(
    `  ${String(verdict.samples)} samples over ${fixed(verdict.windowSeconds, 0)} s | ${String(result.processes)} processes | RAM working set median ${fixed(verdict.ramMbMedian)} MB, peak ${fixed(verdict.ramMbMax)} MB (private ${fixed(result.privateMbMedian)} MB) | CPU ${fixed(verdict.cpuOfMachinePercent, 2)} % of the machine (${fixed(verdict.cpuOfOneCorePercent, 1)} % of one core)`,
  );
  for (const row of result.breakdown) {
    log(
      `    ${row.type.padEnd(10)} x${String(row.processes)}  ${fixed(row.workingSetMb)} MB (private ${fixed(row.privateMb)} MB)`,
    );
  }
}

async function main(): Promise<number> {
  const config = parseConfig();
  const startedAt = new Date().toISOString();
  const realBefore = stampRealSettings();
  const preflight: Preflight | null = config.smoke || config.allowBusy ? null : runPreflight();
  if (preflight !== null && !preflight.clean) {
    const list = preflight.blockers.map((b) => `${b.name} (${String(b.pid)}): ${b.why}`).join('; ');
    throw new Error(
      `other load on the machine, a CPU number measured now would not be trustworthy: ${list}. Close it, or pass --allow-busy.`,
    );
  }
  const states: StateResult[] = [];
  for (const state of ['building', 'session-33'] as const) {
    log(`=== ${state} ===`);
    const result = await measureState(config, state);
    printState(result);
    states.push(result);
  }
  log('=== cold start ===');
  const cold = await measureColdStart(config);
  log(
    `  runs ${cold.runsMs.map(String).join(', ')} ms (window after ${cold.launchMs.map(String).join(', ')} ms) | median ${String(cold.medianMs)} ms (limit ${String(cold.check.limitMs)})`,
  );

  const idleChecks = states.flatMap((state) =>
    state.verdict.checks.filter((item) => !item.label.startsWith('cold start')),
  );
  const pass = idleChecks.every((item) => item.pass) && cold.check.pass;
  const reasons = [
    'unpackaged build (apps/desktop run by Electron from the repository): indicative, the official number is O4-QA-02',
  ];
  if (config.hidden)
    reasons.push('hidden window: the scene does not draw, the numbers are not the product at rest');
  const verdict: Verdict = config.hidden ? 'NAO_VERIFICADO' : verdictOf(pass, true);
  const envelope = assembleEnvelope({
    rnf: 'RNF-06',
    scenario: 'resources',
    smoke: config.smoke,
    command: commandLine('pnpm --filter @escritorio/perf measure:resources'),
    startedAt,
    realSettingsBefore: realBefore,
    preflight,
    verdict,
    reasons,
    data: {
      method:
        'getAppMetrics() every second over the idle window (working set and cumulative CPU summed over all processes); cold start = _electron.launch until the <h1> of the building, on an existing data folder',
      config: {
        idleSeconds: config.idleSeconds,
        settleSeconds: config.settleSeconds,
        coldRuns: config.coldRuns,
        hiddenWindow: config.hidden,
        cpuJudgedAs: 'share of the whole machine (all logical cores)',
      },
      states,
      coldStart: cold,
      idleChecks,
    },
  });
  const file = await writeResult(envelope);
  log();
  log(`Verdict: ${envelope.verdict}${config.smoke ? ' (smoke: not a result)' : ''}`);
  log(`Saved: ${path.relative(PERF_DIR, file).replaceAll('\\', '/')}`);
  return config.smoke ? 0 : pass ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  process.exitCode = reportFailure('measure:resources', error);
}
