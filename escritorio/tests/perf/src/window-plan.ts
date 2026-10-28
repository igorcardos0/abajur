// The plan of the test window: every measurement that needs a quiet machine, in the order it runs, with the exact
// command, its limit and what it needs. One source for the report (the table "RNF -> method -> command -> limit"), for
// `pnpm --filter @escritorio/perf window` (which runs it) and for the unit tests (which keep the three in step).
import { RNF_LIMITS } from './rnf.ts';

export type Need =
  'quiet-machine' | 'visible-window' | 'gpu' | 'native-binaries' | 'one-electron-at-a-time';

export interface PlanItem {
  /** Stable key (`rnf04-33`). */
  readonly id: string;
  readonly rnf: string;
  readonly title: string;
  readonly method: string;
  /** Script of `tests/perf/src` and its arguments, run from `tests/perf`. */
  readonly script: string;
  readonly args: readonly string[];
  /** The same command as a person types it from the repository root. */
  readonly command: string;
  readonly limit: string;
  readonly needs: readonly Need[];
  /** Rough duration, to schedule the window. */
  readonly minutes: number;
  /** What the result files of this item are called (`results/<prefix>*.json`). */
  readonly resultPrefixes: readonly string[];
  /** Whether the item can already be done (true) or waits for the window (false). */
  readonly runnableNow: boolean;
  /** Why it is allowed now, or what the window is for. */
  readonly note: string;
}

const PNPM = 'pnpm --filter @escritorio/perf';

export const WINDOW_PLAN: readonly PlanItem[] = [
  {
    id: 'self-test',
    rnf: 'RNF-04',
    title: 'Self-test of the frame meter (before)',
    method: 'light test page must pass and heavy one must fail, on the same machine and Chromium',
    script: 'measure-fps.ts',
    args: ['--self-test'],
    command: `${PNPM} measure:fps --self-test`,
    limit: 'exit 0: light passes, heavy fails',
    needs: ['quiet-machine', 'visible-window', 'gpu', 'one-electron-at-a-time'],
    minutes: 1,
    resultPrefixes: ['fps-page-'],
    runnableNow: false,
    note: 'measures frame rate: waits for the window',
  },
  {
    id: 'rnf04-33',
    rnf: 'RNF-04',
    title: 'Frame rate, 33 agents, 1080p, 3 runs',
    method:
      'Chromium trace (DrawFrame) cross-checked with a requestAnimationFrame sampler, 2 s warm-up discarded, 10 s window, sandboxed app on a 33-agent team scene with 4 events/s of churn; 3 separate launches',
    script: 'measure-fps.ts',
    args: ['--app', '--agents', '33', '--repeat', '3'],
    command: `${PNPM} measure:fps --app --agents 33 --repeat 3`,
    limit:
      'fps p50 >= 55, fps p5 >= 45, frame interval p95 <= max(16 ms, 1.05 x refresh period); strict 16 ms reported too',
    needs: ['quiet-machine', 'visible-window', 'gpu', 'one-electron-at-a-time'],
    minutes: 3,
    resultPrefixes: ['fps-app-33agents-'],
    runnableNow: false,
    note: 'measures frame rate: waits for the window',
  },
  {
    id: 'rnf04-9',
    rnf: 'RNF-04',
    title: 'Frame rate, 9 agents (curve point), 3 runs',
    method: 'same as above with the TechLead and the 8 leads only',
    script: 'measure-fps.ts',
    args: ['--app', '--agents', '9', '--repeat', '3'],
    command: `${PNPM} measure:fps --app --agents 9 --repeat 3`,
    limit: 'same limits (informative: 9 agents is not the requirement)',
    needs: ['quiet-machine', 'visible-window', 'gpu', 'one-electron-at-a-time'],
    minutes: 3,
    resultPrefixes: ['fps-app-9agents-'],
    runnableNow: false,
    note: 'measures frame rate: waits for the window',
  },
  {
    id: 'rnf01',
    rnf: 'RNF-01',
    title: 'Hook overhead',
    method:
      'packages/hooks/bench/hooks-bench.mjs x 3 executions, 300 spawns per condition, floor measured in the same execution; no Rust is built',
    script: 'measure-hooks.ts',
    args: [],
    command: `${PNPM} measure:hooks`,
    limit: `control: p95 <= ${String(RNF_LIMITS.rnf01.controlAppOpenP95Ms)} ms app open, <= ${String(RNF_LIMITS.rnf01.controlAppClosedP95Ms)} ms app closed (literal) and p95 minus floor <= ${String(RNF_LIMITS.rnf01.overFloorP95Ms)} ms (L-QA-02); observe p95 <= ${String(RNF_LIMITS.rnf01.observeP95Ms)} ms`,
    needs: ['quiet-machine', 'native-binaries'],
    minutes: 4,
    resultPrefixes: ['rnf-01-hooks-'],
    runnableNow: false,
    note: 'process-creation timing depends on a quiet machine',
  },
  {
    id: 'rnf02',
    rnf: 'RNF-02',
    title: 'Event to screen',
    method:
      'append of a probe line to the spool until its text is in the accessible list (RF-22); 220 probes per condition with jitter; 1 session, then 1 + 5 background sessions; clock offset estimated by round trips',
    script: 'measure-latency.ts',
    args: [],
    command: `${PNPM} measure:latency`,
    limit: `p95 <= ${String(RNF_LIMITS.rnf02.p95Ms)} ms, p99 <= ${String(RNF_LIMITS.rnf02.p99Ms)} ms, >= ${String(RNF_LIMITS.rnf02.minSamples)} events, 0 lost`,
    needs: ['quiet-machine', 'visible-window', 'one-electron-at-a-time'],
    minutes: 8,
    resultPrefixes: ['rnf-02-latency-'],
    runnableNow: false,
    note: 'latency depends on a quiet machine',
  },
  {
    id: 'rnf06',
    rnf: 'RNF-06',
    title: 'Resources at rest and cold start',
    method:
      'getAppMetrics() every second for 60 s in the building and in a 33-agent session; cold start = _electron.launch until the h1, 3 launches on an existing data folder; unpackaged build',
    script: 'measure-resources.ts',
    args: [],
    command: `${PNPM} measure:resources`,
    limit: `RAM <= ${String(RNF_LIMITS.rnf06.ramMb)} MB, CPU <= ${String(RNF_LIMITS.rnf06.cpuPercent)} %, cold start <= ${String(RNF_LIMITS.rnf06.coldStartMs)} ms`,
    needs: ['quiet-machine', 'visible-window', 'one-electron-at-a-time'],
    minutes: 6,
    resultPrefixes: ['rnf-06-resources-'],
    runnableNow: false,
    note: 'CPU and start time depend on a quiet machine; the verdict is INDICATIVO (unpackaged build), the official one is O4-QA-02',
  },
  {
    id: 'rnf0507',
    rnf: 'RNF-05 / RNF-07',
    title: 'Replay and database benches',
    method:
      'packages/db benches (replay of ~21 thousand events, ingestion of 5 interleaved sessions, metrics over 1 million events), judged again here against the PLANO limits',
    script: 'run-db-bench.ts',
    args: [],
    command: `${PNPM} bench:db`,
    limit: `open <= ${String(RNF_LIMITS.rnf05.openMs)} ms and seek <= ${String(RNF_LIMITS.rnf05.seekMs)} ms; ingestion >= ${String(RNF_LIMITS.rnf07.eventsPerSecond)} ev/s; project metrics <= ${String(RNF_LIMITS.rnf07.metricsMs)} ms over ${String(RNF_LIMITS.rnf07.metricsEvents)} events`,
    needs: ['quiet-machine'],
    minutes: 35,
    resultPrefixes: ['rnf-05-replay-', 'rnf-07-database-'],
    runnableNow: false,
    note: 'throughput numbers depend on a quiet machine (the bench takes about 35 minutes)',
  },
  {
    id: 'rnf03',
    rnf: 'RNF-03',
    title: 'Integrity: nothing lost, nothing duplicated',
    method:
      'fixtures written to the spool of a sandboxed app (replays on purpose, 200 events/s peak) with the app open, closed then opened, restarted (closed and killed) and 5 sessions; database read read-only afterwards and compared with the ids written and the .expected.json',
    script: 'verify-integrity.ts',
    args: [],
    command: `${PNPM} verify:integrity`,
    limit:
      '0 lost, 0 duplicated, 0 invented, kinds equal to the .expected.json, integrity_check ok',
    needs: ['one-electron-at-a-time'],
    minutes: 4,
    resultPrefixes: ['rnf-03-integrity-'],
    runnableNow: true,
    note: 'a count, not a speed: hidden window, runs now',
  },
  {
    id: 'self-test-after',
    rnf: 'RNF-04',
    title: 'Self-test of the frame meter (after)',
    method: 'same as the first, to show the meter did not drift during the window',
    script: 'measure-fps.ts',
    args: ['--self-test'],
    command: `${PNPM} measure:fps --self-test`,
    limit: 'exit 0: light passes, heavy fails',
    needs: ['quiet-machine', 'visible-window', 'gpu', 'one-electron-at-a-time'],
    minutes: 1,
    resultPrefixes: ['fps-page-'],
    runnableNow: false,
    note: 'measures frame rate: waits for the window',
  },
];

/** The items that wait for the window, in order. */
export function pendingItems(): readonly PlanItem[] {
  return WINDOW_PLAN.filter((item) => !item.runnableNow);
}

/** Total minutes of the window for the pending items. */
export function windowMinutes(): number {
  return pendingItems().reduce((sum, item) => sum + item.minutes, 0);
}
