// RNF-02 (event -> screen): from the append of a line in the spool until its text is in the accessible list of the
// session (RF-22) in the real app. p95 <= 1 s, p99 <= 2 s, N >= 200 events spaced apart, with ONE session and with FIVE
// sessions running in the background.
//
//   pnpm --filter @escritorio/perf measure:latency                 # official: visible window, 2 x 220 events (about 8 min)
//   pnpm --filter @escritorio/perf measure:latency --smoke         # hidden window, a few events: proves it runs, no result
//
// The method and its measurement error are in src/latency.ts. The app runs sandboxed (src/sandbox.ts) on a 33-agent
// team scene (the heaviest case) with a steady trickle of other events, and the probes are Reads of `probe-NNNN.txt`
// by the main thread. The scene is the same as RNF-04's: `--agents` changes it.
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
import {
  cliArgs,
  commandLine,
  fixed,
  log,
  numberOption,
  pause,
  reportFailure,
} from './cli-util.ts';
import {
  computeLatencies,
  estimateClockOffset,
  installMarkerWatcher,
  planProbes,
  readMarkers,
  rendererNow,
  type ClockOffset,
  type ClockSample,
  type LatencyReading,
} from './latency.ts';
import { launchApp, PERF_DIR, type LaunchedApp } from './launch.ts';
import { appendSpoolLines } from './team-spool.ts';
import { assembleEnvelope, runPreflight, writeResult, type Preflight } from './results.ts';
import { evaluateLatency, verdictOf, type LatencyVerdict, type Verdict } from './rnf.ts';
import { stampRealSettings } from './sandbox.ts';

type ConditionName = 'single-session' | 'five-background-sessions';

interface Config {
  readonly smoke: boolean;
  readonly events: number;
  readonly intervalMs: number;
  readonly jitterMs: number;
  readonly agents: number;
  readonly background: number;
  readonly conditions: readonly ConditionName[];
  readonly hidden: boolean;
  readonly allowBusy: boolean;
  readonly readyTimeoutMs: number;
  readonly seed: number;
}

interface ConditionResult {
  readonly condition: ConditionName;
  readonly backgroundSessions: number;
  readonly eventsWritten: number;
  readonly clock: ClockOffset;
  readonly usedPaintTime: boolean;
  readonly verdict: LatencyVerdict;
  /** The same statistics on the DOM time (before the paint): shows how much of the latency is the frame. */
  readonly domTimeVerdict: LatencyVerdict;
  readonly lostMarkers: readonly number[];
  readonly invalidMarkers: readonly number[];
  readonly spoolLinesBackground: number;
}

const HELP = `Usage: measure:latency [options]
  --smoke               hidden window and a few events: proves the scenario runs; the result is NOT a measurement
  --events <n>          probes per condition (default 220, at least 200 for a valid run)
  --interval <ms>       gap between probes (default 500), plus up to --jitter ms (default 250) so the probes do not
                        lock onto the 250 ms scan of the ingestor
  --agents <n>          agents of the main session's scene (default 33)
  --background <n>      other sessions running in the background in the second condition (default 5)
  --only single|background   run one condition only
  --hidden              hidden window (the verdict is then NAO_VERIFICADO: no paint)
  --allow-busy          measure even with other heavy processes running (recorded)
  --ready-timeout <s>   (default 60)
Exit: 0 limits met | 1 limits violated | 2 not measurable or not trustworthy`;

function parseConfig(): Config {
  const { values } = parseArgs({
    args: cliArgs(),
    allowPositionals: false,
    options: {
      smoke: { type: 'boolean' },
      events: { type: 'string' },
      interval: { type: 'string' },
      jitter: { type: 'string' },
      agents: { type: 'string' },
      background: { type: 'string' },
      only: { type: 'string' },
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
  const only = values.only;
  if (only !== undefined && only !== 'single' && only !== 'background') {
    throw new Error('--only must be single or background');
  }
  const conditions: ConditionName[] =
    only === 'single'
      ? ['single-session']
      : only === 'background'
        ? ['five-background-sessions']
        : ['single-session', 'five-background-sessions'];
  return {
    smoke,
    events: numberOption('events', values.events, smoke ? 8 : 220, { min: 1, integer: true }),
    intervalMs: numberOption('interval', values.interval, smoke ? 300 : 500, { min: 50 }),
    jitterMs: numberOption('jitter', values.jitter, smoke ? 100 : 250, { min: 0 }),
    agents: numberOption('agents', values.agents, 33, { min: 1, max: 33, integer: true }),
    background: numberOption('background', values.background, 5, { min: 1, integer: true }),
    conditions,
    hidden: smoke || values.hidden === true,
    allowBusy: values['allow-busy'] === true,
    readyTimeoutMs: numberOption('ready-timeout', values['ready-timeout'], 60, { min: 1 }) * 1000,
    seed: 20261028,
  };
}

async function calibrate(app: LaunchedApp): Promise<ClockOffset> {
  const samples: ClockSample[] = [];
  for (let index = 0; index < 30; index += 1) {
    const beforeMs = performance.timeOrigin + performance.now();
    const pageMs = await app.page.evaluate(rendererNow);
    const afterMs = performance.timeOrigin + performance.now();
    samples.push({ beforeMs, pageMs, afterMs });
  }
  return estimateClockOffset(samples);
}

/** Waits (state, not time) until the page has recorded every marker or `timeoutMs` passes. */
async function waitForMarkers(app: LaunchedApp, count: number, timeoutMs: number): Promise<void> {
  await app.page
    .waitForFunction((expected) => (window.__perfMarkers?.length ?? 0) >= expected, count, {
      timeout: timeoutMs,
      polling: 100,
    })
    .catch(() => undefined);
}

async function runCondition(config: Config, condition: ConditionName): Promise<ConditionResult> {
  const background = condition === 'five-background-sessions' ? config.background : 0;
  const holder: { main?: WrittenScene; others: WrittenScene[] } = { others: [] };
  const app = await launchApp({
    hidden: config.hidden,
    perfHook: false,
    beforeLaunch: async (sandbox) => {
      holder.main = await writeScene(sandbox, {
        agents: config.agents,
        arrival: 'seated',
        seed: config.seed,
      });
      for (let index = 0; index < background; index += 1) {
        holder.others.push(
          await writeScene(sandbox, {
            agents: 3,
            arrival: 'seated',
            seed: config.seed + 1 + index,
          }),
        );
      }
    },
  });
  const churns: ChurnRunner[] = [];
  try {
    const main = holder.main;
    if (main === undefined) throw new Error('the main scene was not written');
    await waitForRuntimeLive(app.page, config.readyTimeoutMs);
    await waitForSession(app.page, main.scene.sessionId, config.readyTimeoutMs);
    await openSession(app.page, main.scene.sessionId);
    await app.page
      .getByRole('grid', { name: 'Agentes da sessão' })
      .waitFor({ state: 'visible', timeout: config.readyTimeoutMs });

    const clock = await calibrate(app);
    await app.page.evaluate(installMarkerWatcher);

    // Background load: the main session keeps changing (1 swap/s) and every other session does too (2 events/s each).
    churns.push(startChurn(main, 2));
    for (const other of holder.others) churns.push(startChurn(other, 4));

    const offsets = planProbes(config.events, config.intervalMs, config.jitterMs, config.seed);
    const writtenAt = new Map<number, number>();
    const pendingEnds: Promise<void>[] = [];
    const startedAt = performance.now();
    for (const [n, offset] of offsets.entries()) {
      const wait = startedAt + offset - performance.now();
      await pause(wait);
      const probe = main.scene.probe(n, Date.now());
      writtenAt.set(n, performance.timeOrigin + performance.now());
      await appendSpoolLines(main.spoolFile, [probe.start]);
      pendingEnds.push(pause(120).then(() => appendSpoolLines(main.spoolFile, [probe.end])));
    }
    await Promise.all(pendingEnds);
    await waitForMarkers(app, config.events, 8000);

    const seen = await app.page.evaluate(readMarkers);
    const reading: LatencyReading = computeLatencies(writtenAt, seen, clock.offsetMs);
    const verdict = evaluateLatency(reading.latenciesMs, reading.lost.length);
    const domVerdict = evaluateLatency(reading.domLatenciesMs, reading.lost.length);
    return {
      condition,
      backgroundSessions: background,
      eventsWritten: config.events,
      clock,
      usedPaintTime: reading.usedPaint,
      verdict,
      domTimeVerdict: domVerdict,
      lostMarkers: reading.lost,
      invalidMarkers: [...reading.negative, ...reading.unknown],
      spoolLinesBackground: holder.others.reduce((sum, other) => sum + other.lines, 0),
    };
  } finally {
    for (const churn of churns) await churn.stop().catch(() => undefined);
    await app.dispose();
  }
}

function printCondition(result: ConditionResult): void {
  const { verdict } = result;
  log(
    `Condition ${result.condition} (${String(result.backgroundSessions)} sessions in the background)`,
  );
  log(
    `  events ${String(result.eventsWritten)} | seen ${String(verdict.samples)} | lost ${String(verdict.lost)} | ` +
      `clock error <= ${fixed(result.clock.errorMs, 2)} ms | measured on ${result.usedPaintTime ? 'paint' : 'DOM'} time`,
  );
  log(
    `  p50 ${fixed(verdict.p50Ms)} ms | p95 ${fixed(verdict.p95Ms)} ms (limit 1000) | p99 ${fixed(verdict.p99Ms)} ms (limit 2000) | max ${fixed(verdict.maxMs)} ms`,
  );
  for (const item of verdict.checks) {
    log(
      `    ${item.pass ? 'PASS' : 'FAIL'} ${item.label}: ${fixed(item.actual, 2)} (${item.kind === 'min' ? '>=' : '<='} ${fixed(item.limit, 2)})`,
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
      `other load on the machine, a latency measured now would not be trustworthy: ${list}. Close it, or pass --allow-busy.`,
    );
  }
  const results: ConditionResult[] = [];
  for (const condition of config.conditions) {
    log(`=== ${condition} ===`);
    const result = await runCondition(config, condition);
    printCondition(result);
    results.push(result);
  }
  const invalid = results.some((result) => result.invalidMarkers.length > 0);
  const reasons: string[] = [];
  if (invalid)
    reasons.push(
      'a marker showed before it was written or was never written: clock error, the run is not trustworthy',
    );
  if (config.hidden && !config.smoke)
    reasons.push('hidden window: no paint, the number is the DOM time only');
  const pass = results.every((result) => result.verdict.pass) && !invalid;
  const verdict: Verdict = invalid || config.hidden ? 'NAO_VERIFICADO' : verdictOf(pass);
  const envelope = assembleEnvelope({
    rnf: 'RNF-02',
    scenario: 'latency',
    smoke: config.smoke,
    command: commandLine('pnpm --filter @escritorio/perf measure:latency'),
    startedAt,
    realSettingsBefore: realBefore,
    preflight,
    verdict,
    reasons,
    data: {
      method:
        'probe = Read of probe-NNNN.txt by the main thread, appended to the spool; seen = first appearance of the marker in the DOM of the open session (MutationObserver) and the first animation frame after it; clock offset estimated by round trips',
      config: {
        events: config.events,
        intervalMs: config.intervalMs,
        jitterMs: config.jitterMs,
        agents: config.agents,
        background: config.background,
        hiddenWindow: config.hidden,
      },
      conditions: results,
    },
  });
  const file = await writeResult(envelope);
  log();
  log(`Verdict: ${envelope.verdict}${config.smoke ? ' (smoke: not a result)' : ''}`);
  log(`Saved: ${path.relative(PERF_DIR, file).replaceAll('\\', '/')}`);
  return config.smoke ? 0 : verdict === 'ATENDIDO' ? 0 : verdict === 'NAO_ATENDIDO' ? 1 : 2;
}

try {
  process.exitCode = await main();
} catch (error) {
  process.exitCode = reportFailure('measure:latency', error);
}
