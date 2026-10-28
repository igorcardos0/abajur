// Limits of the requirements RNF-01..07 (docs/techlead/PLANO.md section 6) and the pure functions that turn raw
// measurements into a verdict. Nothing here measures anything: the scenarios collect numbers, this module judges them,
// so every verdict rule is covered by unit tests and a scenario cannot soften a limit on its own.
import { percentile } from './frame-stats.ts';

/**
 * ATENDIDO                       limit met in the conditions the requirement asks for;
 * ATENDIDO_INDICATIVO            limit met, but the conditions are not the official ones (unpackaged build, one machine);
 * NAO_ATENDIDO                   limit violated;
 * NAO_VERIFICADO                 could not be measured (reason in the result);
 * NAO_VERIFICADO_AGUARDA_JANELA  not measured yet: waits for the test window (machine free of other load).
 */
export const VERDICTS = [
  'ATENDIDO',
  'ATENDIDO_INDICATIVO',
  'NAO_ATENDIDO',
  'NAO_VERIFICADO',
  'NAO_VERIFICADO_AGUARDA_JANELA',
] as const;
export type Verdict = (typeof VERDICTS)[number];

export const RNF_LIMITS = {
  rnf01: {
    /** Synchronous control hook with the app open: p95 total, literal (PLANO section 6). */
    controlAppOpenP95Ms: 20,
    /** Synchronous control hook with the app closed (pipe absent): p95 total, literal. */
    controlAppClosedP95Ms: 10,
    /** L-QA-02: the same hooks as an increase over the process-creation floor measured in the same execution. */
    overFloorP95Ms: 10,
    /** Asynchronous observation hook: techlead goal of the bench (absolute p95). */
    observeP95Ms: 50,
  },
  rnf02: { p95Ms: 1000, p99Ms: 2000, minSamples: 200 },
  rnf03: { maxMissing: 0, maxDuplicated: 0 },
  rnf05: { events: 20_000, openMs: 2000, seekMs: 200 },
  rnf06: { ramMb: 400, cpuPercent: 3, coldStartMs: 3000 },
  rnf07: { eventsPerSecond: 500, metricsMs: 300, metricsEvents: 1_000_000 },
} as const;

export interface Check {
  readonly label: string;
  readonly actual: number;
  readonly limit: number;
  readonly kind: 'min' | 'max';
  readonly pass: boolean;
}

export function check(label: string, actual: number, limit: number, kind: 'min' | 'max'): Check {
  const pass = Number.isFinite(actual) && (kind === 'min' ? actual >= limit : actual <= limit);
  return { label, actual, limit, kind, pass };
}

export const round = (value: number, digits = 2): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export function median(values: readonly number[]): number {
  return percentile(values, 50);
}

export interface Spread {
  readonly n: number;
  readonly min: number;
  readonly median: number;
  readonly max: number;
  /** (max - min) / median, in percent: how much repeated runs differ. */
  readonly rangePercent: number;
}

/** Variation between repeated runs of the same measurement. */
export function spread(values: readonly number[]): Spread {
  if (values.length === 0) {
    return { n: 0, min: Number.NaN, median: Number.NaN, max: Number.NaN, rangePercent: Number.NaN };
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const mid = median(values);
  return {
    n: values.length,
    min,
    median: mid,
    max,
    rangePercent: mid === 0 ? Number.NaN : ((max - min) / Math.abs(mid)) * 100,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// RNF-02: event -> screen

export interface LatencyVerdict {
  readonly samples: number;
  /** Events written whose marker never showed on screen (counted as failures). */
  readonly lost: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  readonly checks: readonly Check[];
  readonly pass: boolean;
}

/** `latenciesMs` of the events that appeared; `lost` those that did not. Fewer than 200 samples never passes. */
export function evaluateLatency(latenciesMs: readonly number[], lost: number): LatencyVerdict {
  const limits = RNF_LIMITS.rnf02;
  const total = latenciesMs.length + lost;
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  const stats =
    sorted.length === 0
      ? { p50: Number.NaN, p95: Number.NaN, p99: Number.NaN, max: Number.NaN }
      : {
          p50: percentile(sorted, 50),
          p95: percentile(sorted, 95),
          p99: percentile(sorted, 99),
          max: sorted.at(-1) ?? Number.NaN,
        };
  const checks = [
    check('events measured', total, limits.minSamples, 'min'),
    check('events lost', lost, 0, 'max'),
    check('latency p95 (ms)', stats.p95, limits.p95Ms, 'max'),
    check('latency p99 (ms)', stats.p99, limits.p99Ms, 'max'),
  ];
  return {
    samples: latenciesMs.length,
    lost,
    p50Ms: round(stats.p50),
    p95Ms: round(stats.p95),
    p99Ms: round(stats.p99),
    maxMs: round(stats.max),
    checks,
    pass: checks.every((item) => item.pass),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// RNF-03: integrity (database against the events written)

export interface DbCounts {
  /** `select count(*) from events`. */
  readonly rows: number;
  /** `event_id` of every row (duplicates would repeat). */
  readonly eventIds: readonly string[];
}

export interface IntegrityVerdict {
  readonly expected: number;
  readonly rows: number;
  readonly missing: readonly string[];
  readonly unexpected: readonly string[];
  /** `event_id` that appears more than once in the database. */
  readonly duplicated: readonly string[];
  readonly pass: boolean;
}

/**
 * `expectedIds`: the distinct event ids written to the spool (a line written twice on purpose counts once: the
 * ingestor must discard the repeat by `event_id`). Ids in the database that were never written are `unexpected`.
 */
export function evaluateIntegrity(expectedIds: readonly string[], db: DbCounts): IntegrityVerdict {
  const expected = new Set(expectedIds);
  const seen = new Map<string, number>();
  for (const id of db.eventIds) seen.set(id, (seen.get(id) ?? 0) + 1);
  const missing = [...expected].filter((id) => !seen.has(id));
  const unexpected = [...seen.keys()].filter((id) => !expected.has(id));
  const duplicated = [...seen].filter(([, count]) => count > 1).map(([id]) => id);
  const limits = RNF_LIMITS.rnf03;
  return {
    expected: expected.size,
    rows: db.rows,
    missing,
    unexpected,
    duplicated,
    pass:
      missing.length <= limits.maxMissing &&
      duplicated.length <= limits.maxDuplicated &&
      unexpected.length === 0 &&
      db.rows === expected.size,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// RNF-06: resources at rest

export interface ResourceSample {
  /** Milliseconds since the first sample. */
  readonly tMs: number;
  /** Working set summed over every process of the app, in MB. */
  readonly ramMb: number;
  /** Cumulative CPU time summed over every process of the app, in seconds. */
  readonly cpuSeconds: number;
}

export interface ResourceVerdict {
  readonly samples: number;
  readonly windowSeconds: number;
  readonly ramMbMedian: number;
  readonly ramMbMax: number;
  /** CPU as a share of ONE logical core (100 = one core fully busy). */
  readonly cpuOfOneCorePercent: number;
  /** CPU as a share of the whole machine (what Task Manager shows). The limit is judged on this one. */
  readonly cpuOfMachinePercent: number;
  readonly coldStartMs: number;
  readonly checks: readonly Check[];
  readonly pass: boolean;
}

export function evaluateResources(
  samples: readonly ResourceSample[],
  logicalCores: number,
  coldStartMs: number,
): ResourceVerdict {
  const limits = RNF_LIMITS.rnf06;
  const first = samples[0];
  const last = samples.at(-1);
  const windowSeconds =
    first === undefined || last === undefined ? 0 : (last.tMs - first.tMs) / 1000;
  const cpuSeconds =
    first === undefined || last === undefined ? 0 : last.cpuSeconds - first.cpuSeconds;
  const oneCore = windowSeconds > 0 ? (cpuSeconds / windowSeconds) * 100 : Number.NaN;
  const machine = oneCore / Math.max(1, logicalCores);
  const rams = samples.map((sample) => sample.ramMb);
  const ramMedian = rams.length === 0 ? Number.NaN : median(rams);
  const ramMax = rams.length === 0 ? Number.NaN : Math.max(...rams);
  const checks = [
    check('RAM, median of the window (MB)', ramMedian, limits.ramMb, 'max'),
    check('RAM, peak of the window (MB)', ramMax, limits.ramMb, 'max'),
    check('CPU, share of the machine (%)', machine, limits.cpuPercent, 'max'),
    check('cold start to the building (ms)', coldStartMs, limits.coldStartMs, 'max'),
  ];
  return {
    samples: samples.length,
    windowSeconds: round(windowSeconds, 1),
    ramMbMedian: round(ramMedian, 1),
    ramMbMax: round(ramMax, 1),
    cpuOfOneCorePercent: round(oneCore),
    cpuOfMachinePercent: round(machine),
    coldStartMs: round(coldStartMs, 0),
    checks,
    pass: checks.every((item) => item.pass),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// RNF-01: hooks (summaries of packages/hooks/bench/hooks-bench.mjs)

export interface HookConditionSummary {
  readonly label: string;
  readonly n: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
  readonly p95_minus_floor?: number;
  readonly nonzero_exit: number;
  readonly stdout_bytes_total: number;
}

export interface HookRow {
  readonly label: string;
  readonly role: 'floor' | 'observe (async)' | 'control, app open' | 'control, app closed';
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly p95OverFloorMs: number;
  readonly literal: Check | undefined;
  readonly overFloor: Check | undefined;
  /** Exit code 0 and an empty stdout in every run (the hook never blocks nor talks to the agent). */
  readonly clean: boolean;
}

export interface HooksVerdict {
  readonly floorP95Ms: number;
  readonly rows: readonly HookRow[];
  /** Literal criterion of the PLANO (20 ms / 10 ms) on every control condition. */
  readonly literalPass: boolean;
  /** L-QA-02: increase over the floor <= 10 ms on every control condition and observe p95 <= 50 ms. */
  readonly overFloorPass: boolean;
  readonly pass: boolean;
}

const ROLE_BY_LABEL: Readonly<Record<string, HookRow['role']>> = {
  floor: 'floor',
  'observe-real': 'observe (async)',
  'observe-rules': 'observe (async)',
  'ctl-up': 'control, app open',
  'ctl-down': 'control, app closed',
};

/**
 * One execution of the bench -> verdict. `pass` follows the decision L-QA-02 (increase over the floor); the literal
 * 20/10 ms criterion is reported next to it and both are in the result. The two can differ on a machine whose
 * process-creation floor is already above the literal limit (the spike measured 43-57 ms p95).
 */
export function evaluateHooks(summaries: readonly HookConditionSummary[]): HooksVerdict {
  const limits = RNF_LIMITS.rnf01;
  const floor = summaries.find((summary) => summary.label === 'floor');
  const floorP95 = floor?.p95 ?? Number.NaN;
  const rows: HookRow[] = [];
  for (const summary of summaries) {
    const role = ROLE_BY_LABEL[summary.label];
    if (role === undefined) continue;
    const over = summary.p95 - floorP95;
    const literal =
      role === 'control, app open'
        ? check(
            `${summary.label} p95 (ms) vs literal`,
            summary.p95,
            limits.controlAppOpenP95Ms,
            'max',
          )
        : role === 'control, app closed'
          ? check(
              `${summary.label} p95 (ms) vs literal`,
              summary.p95,
              limits.controlAppClosedP95Ms,
              'max',
            )
          : undefined;
    const overFloor =
      role === 'control, app open' || role === 'control, app closed'
        ? check(`${summary.label} p95 over floor (ms)`, over, limits.overFloorP95Ms, 'max')
        : role === 'observe (async)'
          ? check(`${summary.label} p95 (ms)`, summary.p95, limits.observeP95Ms, 'max')
          : undefined;
    rows.push({
      label: summary.label,
      role,
      p50Ms: round(summary.p50),
      p95Ms: round(summary.p95),
      p99Ms: round(summary.p99),
      p95OverFloorMs: round(over),
      literal,
      overFloor,
      clean: summary.nonzero_exit === 0 && summary.stdout_bytes_total === 0,
    });
  }
  const required = ['floor', 'observe-real', 'ctl-up', 'ctl-down'];
  const complete = required.every((label) => rows.some((row) => row.label === label));
  const literalPass = rows.every((row) => row.literal?.pass !== false);
  const overFloorPass = rows.every((row) => row.overFloor?.pass !== false);
  const clean = rows.every((row) => row.clean);
  return {
    floorP95Ms: round(floorP95),
    rows,
    literalPass,
    overFloorPass,
    pass: complete && clean && overFloorPass,
  };
}

/** Median of a field over several executions of the bench (the gate asks for three and the median). */
export function medianOfExecutions(
  executions: readonly (readonly HookConditionSummary[])[],
): HookConditionSummary[] {
  const labels = [...new Set(executions.flatMap((run) => run.map((summary) => summary.label)))];
  return labels.flatMap((label) => {
    const runs = executions
      .map((run) => run.find((summary) => summary.label === label))
      .filter((summary): summary is HookConditionSummary => summary !== undefined);
    const first = runs[0];
    if (first === undefined) return [];
    const pick = (field: 'p50' | 'p95' | 'p99' | 'max'): number =>
      median(runs.map((run) => run[field]));
    return [
      {
        label,
        n: runs.reduce((sum, run) => sum + run.n, 0),
        p50: pick('p50'),
        p95: pick('p95'),
        p99: pick('p99'),
        max: Math.max(...runs.map((run) => run.max)),
        nonzero_exit: runs.reduce((sum, run) => sum + run.nonzero_exit, 0),
        stdout_bytes_total: runs.reduce((sum, run) => sum + run.stdout_bytes_total, 0),
      },
    ];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// RNF-05 / RNF-07: database benches of packages/db (bench/out/*.json)

export interface DbBenchChecks {
  readonly rnf05: readonly Check[];
  readonly rnf07: readonly Check[];
  readonly rnf03Ingest: readonly Check[];
  readonly rnf05Pass: boolean;
  readonly rnf07Pass: boolean;
  readonly missing: readonly string[];
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN;
}

/**
 * Judges the three JSON outputs of the db benches again against the PLANO limits (it does not trust the `verdict`
 * the bench prints about itself). Worst case over the repetitions, not the best.
 */
export function evaluateDbBenches(
  replay: unknown,
  ingest: unknown,
  metrics: unknown,
): DbBenchChecks {
  const missing: string[] = [];
  const rnf05: Check[] = [];
  const rnf07: Check[] = [];
  const rnf03: Check[] = [];

  const replayRecord = record(replay);
  const runs = Array.isArray(replayRecord?.runs) ? (replayRecord.runs as unknown[]) : [];
  if (runs.length === 0) missing.push('replay.json');
  else {
    const dataset = record(replayRecord?.dataset);
    rnf05.push(
      check(
        'events in the replay session',
        number(dataset?.events),
        RNF_LIMITS.rnf05.events,
        'min',
      ),
      check(
        'open, cold, worst repetition (ms)',
        Math.max(...runs.map((run) => number(record(run)?.coldOpenMs))),
        RNF_LIMITS.rnf05.openMs,
        'max',
      ),
      check(
        'seek, cold p99, worst repetition (ms)',
        Math.max(...runs.map((run) => number(record(record(run)?.coldSeek)?.p99))),
        RNF_LIMITS.rnf05.seekMs,
        'max',
      ),
      check(
        'seek, cold max, worst repetition (ms)',
        Math.max(...runs.map((run) => number(record(record(run)?.coldSeek)?.max))),
        RNF_LIMITS.rnf05.seekMs,
        'max',
      ),
    );
  }

  const ingestRecord = record(ingest);
  const rows = Array.isArray(ingestRecord?.rows) ? (ingestRecord.rows as unknown[]) : [];
  const ingestRuns = rows.flatMap((row) => {
    const list = record(row)?.runs;
    return Array.isArray(list) ? (list as unknown[]) : [];
  });
  if (ingestRuns.length === 0) missing.push('ingest.json');
  else {
    rnf07.push(
      check(
        'sustained ingestion, slowest run (events/s)',
        Math.min(...ingestRuns.map((run) => number(record(run)?.avgEventsPerSecond))),
        RNF_LIMITS.rnf07.eventsPerSecond,
        'min',
      ),
    );
    rnf03.push(
      check(
        'events lost in ingestion, all runs',
        ingestRuns.reduce((sum: number, run) => sum + number(record(run)?.lost), 0),
        0,
        'max',
      ),
      check(
        'integrity_check failures, all runs',
        ingestRuns.filter((run) => record(run)?.integrity !== 'ok').length,
        0,
        'max',
      ),
    );
  }

  const metricsRecord = record(metrics);
  const results = record(metricsRecord?.results);
  if (results === undefined) missing.push('metrics-result.json');
  else {
    rnf07.push(
      check(
        'events in the metrics database',
        number(metricsRecord?.totalEvents),
        RNF_LIMITS.rnf07.metricsEvents,
        'min',
      ),
      check(
        'project metrics, cold p95 (ms)',
        number(record(results.projectCold)?.p95),
        RNF_LIMITS.rnf07.metricsMs,
        'max',
      ),
      check(
        'project metrics, warm p95 (ms)',
        number(record(results.projectWarm)?.p95),
        RNF_LIMITS.rnf07.metricsMs,
        'max',
      ),
    );
  }

  return {
    rnf05,
    rnf07,
    rnf03Ingest: rnf03,
    rnf05Pass: rnf05.length > 0 && rnf05.every((item) => item.pass),
    rnf07Pass: rnf07.length > 0 && rnf07.every((item) => item.pass),
    missing,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Verdict words

/** Turns a boolean pass into the verdict word. `indicative`: conditions are not the official ones. */
export function verdictOf(pass: boolean, indicative = false): Verdict {
  if (!pass) return 'NAO_ATENDIDO';
  return indicative ? 'ATENDIDO_INDICATIVO' : 'ATENDIDO';
}
