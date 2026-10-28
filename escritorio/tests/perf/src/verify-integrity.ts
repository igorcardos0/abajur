// RNF-03 (integrity): 0 events lost and 0 duplicated with the app open, closed and opened later, restarted in the middle
// (gracefully and killed) and with five sessions at the same time. The events of tests/fixtures/events/*.jsonl are
// written to the spool of a sandboxed app through the real pipeline, with lines repeated on purpose, at a peak of
// 200 events/s while the app runs. The database is read only after the app is closed (read-only, in a child process) and
// compared with the ids written and with the counts of the `.expected.json` of each fixture.
//
//   pnpm --filter @escritorio/perf verify:integrity            # full: 5 conditions, whole fixtures
//   pnpm --filter @escritorio/perf verify:integrity --smoke    # a slice of each fixture: proves it runs, no result
//
// Speed plays no part in the verdict, so the window is hidden by default (`--visible` to see it).
import { execFile } from 'node:child_process';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';

import type { ElectronApplication } from 'playwright-core';

import {
  ingestedCount,
  readDatabase,
  waitForIngested,
  waitForRuntimeLive,
  type DbReading,
  type IngestWait,
} from './app-scene.ts';
import { cliArgs, commandLine, log, numberOption, pause, reportFailure } from './cli-util.ts';
import {
  compareKinds,
  expectedHookCounts,
  planChunks,
  sumKinds,
  type KindDifference,
} from './integrity.ts';
import { launchApp, PERF_DIR, type LaunchedApp } from './launch.ts';
import { assembleEnvelope, listProcesses, writeResult, type ProcessInfo } from './results.ts';
import { evaluateIntegrity, verdictOf, type IntegrityVerdict } from './rnf.ts';
import { createSandbox, removeSandbox, stampRealSettings, type Sandbox } from './sandbox.ts';
import {
  appendSpoolLines,
  buildTeamScene,
  spoolFileFor as sceneSpoolFile,
  type SpoolLine,
} from './team-spool.ts';
import {
  loadFixture,
  spoolFileFor as fixtureSpoolFile,
  spoolLinesBetween,
  type EventFixtureName,
} from '../../fixtures/qa/to-spool.ts';

const execFileAsync = promisify(execFile);

/** Peak rate of the gate (G-QA-08): 200 events per second. */
const PEAK_EVENTS_PER_SECOND = 200;

interface Config {
  readonly smoke: boolean;
  /** Events of each fixture written in a smoke run (all of them in a full run). */
  readonly smokeEvents: number;
  readonly rate: number;
  readonly duplicateRatio: number;
  readonly hidden: boolean;
  readonly only: string | undefined;
  readonly readyTimeoutMs: number;
}

/** One session of a condition: its lines (originals only), where they go, and what the .expected.json says. */
interface SessionPlan {
  readonly label: string;
  readonly sessionId: string;
  readonly lines: readonly SpoolLine[];
  readonly spoolFile: string;
  /** Hook kinds the `.expected.json` demands; null when the session has no such file (a generated scene). */
  readonly expectedKinds: Readonly<Record<string, number>> | null;
  /** The whole fixture is written (not a smoke slice), so the `.expected.json` applies in full. */
  readonly complete: boolean;
}

function fixturePlan(
  sandbox: Sandbox,
  name: EventFixtureName,
  limit: number | undefined,
): SessionPlan {
  const fixture = loadFixture(name);
  const last =
    limit === undefined ? fixture.events.length - 1 : Math.min(limit, fixture.events.length) - 1;
  const lines = spoolLinesBetween(fixture, sandbox.claudeConfigDir, 0, last);
  const complete = last === fixture.events.length - 1;
  return {
    label: name,
    sessionId: fixture.sessionId,
    lines,
    spoolFile: fixtureSpoolFile(sandbox.dataDir, fixture),
    expectedKinds: complete ? expectedHookCounts(fixture.expected).byKind : null,
    complete,
  };
}

function scenePlan(sandbox: Sandbox, seed: number, swaps: number): SessionPlan {
  const now = Date.now();
  const scene = buildTeamScene({
    agents: 9,
    startMs: now - 120_000,
    claudeConfigDir: sandbox.claudeConfigDir,
    seed,
  });
  const churn = scene.createChurn();
  const lines: SpoolLine[] = [...scene.initialLines];
  for (let index = 0; index < swaps; index += 1)
    lines.push(...churn.next(now - 100_000 + index * 50));
  const first = lines[0];
  return {
    label: `team-scene-${String(seed)}`,
    sessionId: scene.sessionId,
    lines,
    spoolFile: sceneSpoolFile(sandbox.dataDir, scene.sessionId, Date.parse(first?.spool_ts ?? '')),
    expectedKinds: null,
    complete: true,
  };
}

/** Writes the plan of one session in chunks at `rate` events/s, replaying lines on purpose. Returns the replays. */
async function writeSession(
  plan: SessionPlan,
  portion: readonly SpoolLine[],
  rate: number,
  duplicateRatio: number,
  seed: number,
): Promise<number> {
  const chunkSize = Math.max(1, Math.round(rate / 10));
  const { chunks, duplicates } = planChunks(portion, chunkSize, duplicateRatio, seed);
  for (const chunk of chunks) {
    await appendSpoolLines(plan.spoolFile, chunk);
    await pause((chunk.length / rate) * 1000);
  }
  return duplicates;
}

/** Everything at once (the app is closed: nobody reads while it is written). */
async function writeAllAtOnce(
  plan: SessionPlan,
  portion: readonly SpoolLine[],
  duplicateRatio: number,
  seed: number,
): Promise<number> {
  const { chunks, duplicates } = planChunks(portion, 500, duplicateRatio, seed);
  for (const chunk of chunks) await appendSpoolLines(plan.spoolFile, chunk);
  return duplicates;
}

/** Processes of the app under test: whatever carries the sandbox folder in its command line (`--user-data-dir=...`). */
function appProcesses(sandbox: Sandbox, except: ReadonlySet<number> = new Set()): ProcessInfo[] {
  const marker = sandbox.root.toLowerCase();
  return listProcesses().filter(
    (proc) => !except.has(proc.pid) && proc.commandLine.toLowerCase().includes(marker),
  );
}

/**
 * The app dies without any chance to flush: `taskkill /F` on the main process (what a crash or a power cut does), then
 * on whatever of its children is still alive. `/T` is not used: Windows refuses to end some Chromium children that way.
 */
async function killHard(app: ElectronApplication, sandbox: Sandbox): Promise<number> {
  const pid = app.process().pid;
  if (pid === undefined) throw new Error('the app has no pid to kill');
  await execFileAsync('taskkill', ['/PID', String(pid), '/F'], { windowsHide: true });
  let killed = 1;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const left = appProcesses(sandbox);
    if (left.length === 0) return killed;
    for (const proc of left) {
      await execFileAsync('taskkill', ['/PID', String(proc.pid), '/F'], { windowsHide: true })
        .then(() => {
          killed += 1;
        })
        .catch(() => undefined);
    }
    await pause(250);
  }
  const survivors = appProcesses(sandbox);
  if (survivors.length > 0) {
    throw new Error(
      `could not end every process of the app: ${survivors.map((p) => String(p.pid)).join(', ')}`,
    );
  }
  return killed;
}

interface ConditionOutcome {
  readonly condition: string;
  readonly description: string;
  readonly appLaunches: number;
  readonly sessions: readonly string[];
  readonly linesWrittenOriginal: number;
  readonly duplicatesWrittenOnPurpose: number;
  readonly ingestWaits: readonly IngestWait[];
  /** Restart conditions only: was the app stopped while the ingestor still had lines to read? */
  readonly storedWhenStopped?: number;
  readonly writtenBeforeStop?: number;
  readonly stoppedMidIngestion?: boolean;
  readonly db: {
    readonly rows: number;
    readonly sessions: number;
    readonly integrityCheck: string;
  };
  readonly verdict: Pick<IntegrityVerdict, 'expected' | 'rows' | 'pass'> & {
    readonly missing: number;
    readonly missingSample: readonly string[];
    readonly unexpected: number;
    readonly unexpectedSample: readonly string[];
    readonly duplicated: number;
  };
  /** Differences between the kinds in the database and the `.expected.json` (only sessions with a complete fixture). */
  readonly kindDifferences: readonly KindDifference[];
  readonly kindsCompared: boolean;
  readonly pass: boolean;
}

function judge(
  condition: string,
  description: string,
  plans: readonly SessionPlan[],
  db: DbReading,
  extra: {
    readonly appLaunches: number;
    readonly duplicates: number;
    readonly waits: readonly IngestWait[];
    /** Restart conditions: events the app had stored when it was stopped, and events in the spool by then. */
    readonly storedWhenStopped?: number;
    readonly writtenBeforeStop?: number;
  },
): ConditionOutcome {
  const expectedIds = plans.flatMap((plan) => plan.lines.map((line) => line.event_id));
  const verdict = evaluateIntegrity(expectedIds, { rows: db.rows, eventIds: db.eventIds });
  // The kinds are compared when EVERY session has a complete fixture behind it (a scene has no .expected.json).
  const kindsCompared = plans.every((plan) => plan.expectedKinds !== null && plan.complete);
  const kindDifferences = kindsCompared
    ? compareKinds(sumKinds(plans.map((plan) => plan.expectedKinds ?? {})), db.byKind)
    : [];
  const dbOk = db.integrity === 'ok';
  return {
    condition,
    description,
    appLaunches: extra.appLaunches,
    sessions: plans.map((plan) => plan.label),
    linesWrittenOriginal: expectedIds.length,
    duplicatesWrittenOnPurpose: extra.duplicates,
    ingestWaits: extra.waits,
    ...(extra.storedWhenStopped === undefined
      ? {}
      : {
          storedWhenStopped: extra.storedWhenStopped,
          writtenBeforeStop: extra.writtenBeforeStop ?? 0,
          stoppedMidIngestion: extra.storedWhenStopped < (extra.writtenBeforeStop ?? 0),
        }),
    db: { rows: db.rows, sessions: db.sessions, integrityCheck: db.integrity },
    verdict: {
      expected: verdict.expected,
      rows: verdict.rows,
      pass: verdict.pass,
      missing: verdict.missing.length,
      missingSample: verdict.missing.slice(0, 10),
      unexpected: verdict.unexpected.length,
      unexpectedSample: verdict.unexpected.slice(0, 10),
      duplicated: verdict.duplicated.length,
    },
    kindDifferences,
    kindsCompared,
    pass: verdict.pass && kindDifferences.length === 0 && dbOk,
  };
}

type ConditionRunner = (config: Config) => Promise<ConditionOutcome>;

function waitOptions(config: Config): { timeoutMs: number; stallMs: number } {
  return { timeoutMs: config.smoke ? 60_000 : 240_000, stallMs: 30_000 };
}

async function open(sandbox: Sandbox, config: Config): Promise<LaunchedApp> {
  const app = await launchApp({ hidden: config.hidden, perfHook: false, sandbox });
  await waitForRuntimeLive(app.page, config.readyTimeoutMs);
  return app;
}

const limitOf = (config: Config): number | undefined =>
  config.smoke ? config.smokeEvents : undefined;

/** Condition 1: the app is open and running when the events arrive (at the peak rate), with replays. */
const appOpen: ConditionRunner = async (config) => {
  const sandbox = createSandbox();
  try {
    const plan = fixturePlan(sandbox, 'produto-medio', limitOf(config));
    const app = await open(sandbox, config);
    const duplicates = await writeSession(plan, plan.lines, config.rate, config.duplicateRatio, 1);
    const wait = await waitForIngested(
      app.page,
      [plan.sessionId],
      plan.lines.length,
      waitOptions(config),
    );
    await app.closeKeepingData();
    const db = await readDatabase(sandbox);
    return judge(
      'app-open',
      'app running while the events arrive, replays mixed in, 200 events/s',
      [plan],
      db,
      {
        appLaunches: 1,
        duplicates,
        waits: [wait],
      },
    );
  } finally {
    await removeSandbox(sandbox);
  }
};

/** Condition 2: the events pile up in the spool with the app closed; the app opens later and catches up. */
const closedThenOpen: ConditionRunner = async (config) => {
  const sandbox = createSandbox();
  try {
    const plan = fixturePlan(sandbox, 'produto-medio', limitOf(config));
    const duplicates = await writeAllAtOnce(plan, plan.lines, config.duplicateRatio, 2);
    const app = await open(sandbox, config);
    const wait = await waitForIngested(
      app.page,
      [plan.sessionId],
      plan.lines.length,
      waitOptions(config),
    );
    await app.closeKeepingData();
    const db = await readDatabase(sandbox);
    return judge(
      'closed-then-open',
      'app closed while the spool grows, opened afterwards (catch-up)',
      [plan],
      db,
      {
        appLaunches: 1,
        duplicates,
        waits: [wait],
      },
    );
  } finally {
    await removeSandbox(sandbox);
  }
};

/** Conditions 3 and 4: restart in the middle, closing the app normally or killing it. */
function restartInTheMiddle(mode: 'graceful' | 'kill'): ConditionRunner {
  return async (config) => {
    const sandbox = createSandbox();
    try {
      const plan = fixturePlan(sandbox, 'produto-medio', limitOf(config));
      // 70 % is in the spool in one go while the app runs: the ingestor is still busy with it when the app goes down.
      const cut = Math.floor(plan.lines.length * 0.7);
      const first = plan.lines.slice(0, cut);
      const rest = plan.lines.slice(cut);
      const waits: IngestWait[] = [];
      let duplicates = 0;

      const app = await open(sandbox, config);
      duplicates += await writeAllAtOnce(plan, first, config.duplicateRatio, 3);
      // Down as soon as the app has stored a few percent: polled every 20 ms, so most of `first` is still in the spool.
      const started = Math.max(1, Math.floor(first.length * 0.05));
      const first5 = await waitForIngested(app.page, [plan.sessionId], started, {
        timeoutMs: 60_000,
        stallMs: 15_000,
        pollMs: 20,
      });
      waits.push(first5);
      const atShutdown = await ingestedCount(app.page, [plan.sessionId]).catch(() => first5.count);
      if (mode === 'kill') {
        await killHard(app.app, sandbox);
        await app.closeKeepingData();
      } else {
        await app.closeKeepingData();
      }
      // While it is down the rest arrives, with replays of lines from both portions.
      duplicates += await writeAllAtOnce(plan, rest, config.duplicateRatio, 4);

      const reopened = await open(sandbox, config);
      waits.push(
        await waitForIngested(
          reopened.page,
          [plan.sessionId],
          plan.lines.length,
          waitOptions(config),
        ),
      );
      await reopened.closeKeepingData();
      const db = await readDatabase(sandbox);
      return judge(
        mode === 'kill' ? 'restart-killed' : 'restart-graceful',
        `app ${mode === 'kill' ? 'killed (taskkill /F)' : 'closed normally'} while ingesting (70 % of the events in the spool, ${String(Math.min(atShutdown, first.length))} stored at the moment it went down), the rest written while it is down, then reopened`,
        [plan],
        db,
        {
          appLaunches: 2,
          duplicates,
          waits,
          storedWhenStopped: atShutdown,
          writtenBeforeStop: first.length,
        },
      );
    } finally {
      await removeSandbox(sandbox);
    }
  };
}

/** Condition 5: five sessions written at the same time (three fixtures and two generated scenes), 200 events/s in all. */
const fiveSessions: ConditionRunner = async (config) => {
  const sandbox = createSandbox();
  try {
    const limit = limitOf(config);
    const plans = [
      fixturePlan(sandbox, 'produto-medio', limit),
      fixturePlan(sandbox, 'landing-pequena', limit),
      fixturePlan(sandbox, 'com-erro-e-correcao', limit),
      scenePlan(sandbox, 11, config.smoke ? 20 : 400),
      scenePlan(sandbox, 12, config.smoke ? 20 : 400),
    ];
    const app = await open(sandbox, config);
    const perSession = config.rate / plans.length;
    const replays = await Promise.all(
      plans.map((plan, index) =>
        writeSession(plan, plan.lines, perSession, config.duplicateRatio, 5 + index),
      ),
    );
    const total = plans.reduce((sum, plan) => sum + plan.lines.length, 0);
    const wait = await waitForIngested(
      app.page,
      plans.map((plan) => plan.sessionId),
      total,
      waitOptions(config),
    );
    await app.closeKeepingData();
    const db = await readDatabase(sandbox);
    return judge(
      'five-sessions',
      'five sessions (3 fixtures + 2 generated team scenes) written at the same time, 200 events/s in all, replays mixed in',
      plans,
      db,
      { appLaunches: 1, duplicates: replays.reduce((sum, value) => sum + value, 0), waits: [wait] },
    );
  } finally {
    await removeSandbox(sandbox);
  }
};

const CONDITIONS: readonly (readonly [string, ConditionRunner])[] = [
  ['app-open', appOpen],
  ['closed-then-open', closedThenOpen],
  ['restart-graceful', restartInTheMiddle('graceful')],
  ['restart-killed', restartInTheMiddle('kill')],
  ['five-sessions', fiveSessions],
];

const HELP = `Usage: verify:integrity [options]
  --smoke             a slice of each fixture (--smoke-events, default 150): proves the scenario runs; NOT a result
  --smoke-events <n>  events of each fixture in a smoke run
  --rate <ev/s>       write rate while the app runs (default ${String(PEAK_EVENTS_PER_SECOND)}, the peak of the gate)
  --duplicates <r>    share of lines replayed on purpose, 0..1 (default 0.15)
  --only <name>       one condition: ${CONDITIONS.map(([name]) => name).join(' | ')}
  --visible           show the window (hidden by default: speed does not matter here)
  --ready-timeout <s> (default 60)
Exit: 0 integrity kept in every condition | 1 an event was lost, duplicated or invented | 2 not measurable`;

function parseConfig(): Config {
  const { values } = parseArgs({
    args: cliArgs(),
    allowPositionals: false,
    options: {
      smoke: { type: 'boolean' },
      'smoke-events': { type: 'string' },
      rate: { type: 'string' },
      duplicates: { type: 'string' },
      only: { type: 'string' },
      visible: { type: 'boolean' },
      'ready-timeout': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help === true) {
    log(HELP);
    process.exit(0);
  }
  if (values.only !== undefined && !CONDITIONS.some(([name]) => name === values.only)) {
    throw new Error(`--only must be one of ${CONDITIONS.map(([name]) => name).join(', ')}`);
  }
  return {
    smoke: values.smoke === true,
    smokeEvents: numberOption('smoke-events', values['smoke-events'], 150, {
      min: 10,
      integer: true,
    }),
    rate: numberOption('rate', values.rate, PEAK_EVENTS_PER_SECOND, { min: 1 }),
    duplicateRatio: numberOption('duplicates', values.duplicates, 0.15, { min: 0, max: 1 }),
    hidden: values.visible !== true,
    only: values.only,
    readyTimeoutMs: numberOption('ready-timeout', values['ready-timeout'], 60, { min: 1 }) * 1000,
  };
}

async function main(): Promise<number> {
  const config = parseConfig();
  const startedAt = new Date().toISOString();
  const realBefore = stampRealSettings();
  const outcomes: ConditionOutcome[] = [];
  for (const [name, runner] of CONDITIONS) {
    if (config.only !== undefined && config.only !== name) continue;
    log(`=== ${name} ===`);
    const outcome = await runner(config);
    outcomes.push(outcome);
    log(`  ${outcome.description}`);
    log(
      `  written ${String(outcome.linesWrittenOriginal)} events (+${String(outcome.duplicatesWrittenOnPurpose)} replays) | database ${String(outcome.db.rows)} rows | missing ${String(outcome.verdict.missing)} | duplicated ${String(outcome.verdict.duplicated)} | unexpected ${String(outcome.verdict.unexpected)} | kinds ${outcome.kindsCompared ? `${String(outcome.kindDifferences.length)} differences` : 'not compared (smoke slice or generated scene)'} | integrity_check ${outcome.db.integrityCheck}`,
    );
    if (outcome.stoppedMidIngestion !== undefined) {
      log(
        `  stopped mid-ingestion: ${outcome.stoppedMidIngestion ? 'yes' : 'NO'} (${String(outcome.storedWhenStopped)} of ${String(outcome.writtenBeforeStop)} written events were stored when the app went down)`,
      );
    }
    log(
      `  ${outcome.pass ? 'PASS' : 'FAIL'}   waits: ${outcome.ingestWaits.map((wait) => `${wait.reason}@${String(wait.count)}`).join(', ')}`,
    );
  }
  const pass = outcomes.length > 0 && outcomes.every((outcome) => outcome.pass);
  const reasons: string[] = [];
  if (config.only !== undefined) reasons.push(`only the condition ${config.only} was run`);
  const notMid = outcomes.filter((outcome) => outcome.stoppedMidIngestion === false);
  for (const outcome of notMid) {
    reasons.push(
      `${outcome.condition}: the ingestor had already stored everything written when the app went down, so the restart was not in the middle of an ingestion`,
    );
  }
  const envelope = assembleEnvelope({
    rnf: 'RNF-03',
    scenario: 'integrity',
    smoke: config.smoke,
    command: commandLine('pnpm --filter @escritorio/perf verify:integrity'),
    startedAt,
    realSettingsBefore: realBefore,
    preflight: null,
    verdict: config.only === undefined && notMid.length === 0 ? verdictOf(pass) : 'NAO_VERIFICADO',
    reasons,
    data: {
      method:
        'fixture events written to the spool of a sandboxed app (with replays on purpose); database read read-only after the app was closed; compared with the ids written and with the counts of the .expected.json',
      config: {
        rate: config.rate,
        duplicateRatio: config.duplicateRatio,
        hiddenWindow: config.hidden,
        only: config.only ?? null,
        smokeEvents: config.smoke ? config.smokeEvents : null,
      },
      conditions: outcomes,
    },
  });
  const file = await writeResult(envelope);
  log();
  log(`Verdict: ${envelope.verdict}${config.smoke ? ' (smoke: not a result)' : ''}`);
  log(`Saved: ${path.relative(PERF_DIR, file).replaceAll('\\', '/')}`);
  return pass ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  process.exitCode = reportFailure('verify:integrity', error);
}
