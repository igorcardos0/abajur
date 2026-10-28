/**
 * Sustained ingestion (RNF-07: >= 500 events/s) and no loss / no duplicate (RNF-03), against a database FILE.
 *
 *   node bench/ingest.ts [--events 200000] [--reps 5] [--batches 100,500,1000] [--no-reader] [--json]
 *
 * Load: 5 sessions of one project, interleaved round-robin (the shape of the real peak: 5 sessions at once), made
 * from the fixture generator and copied with fresh ids. Each run starts from an empty file with the production
 * PRAGMAs (WAL, synchronous = NORMAL). For every batch size the run is repeated `--reps` times; the table gives the
 * median and the worst case across repetitions. A last phase repeats the 500-event batch with a READER on another
 * thread (its own connection) walking the timelines the whole time, to show that WAL does not block reads.
 *
 * Numbers come from `performance.now()`. "p5 by window" is the 5th percentile of the events stored in each 1 s window.
 */
import os from 'node:os';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { dedupKey, type NormalizedEvent } from '@escritorio/contracts';
import { openDatabase } from '../src/client.ts';
import { trustRedacted } from '@escritorio/core/trusted';
import { ingestBatch } from '../src/ingest/index.ts';
import { RepoError } from '../src/repos/errors.ts';
import { readTimelinePage } from '../src/repos/timeline.ts';
import {
  OUT_DIR,
  checkKnown,
  cloneRun,
  dbBytes,
  defined,
  ensureFixture,
  fmt,
  intArg,
  machineInfo,
  median,
  parseArgs,
  percentile,
  printMachine,
  removeDb,
  seededSessionId,
  seededUuids,
  stdout,
  summarize,
  table,
  uniquePrefixCounts,
  writeJson,
  type MachineInfo,
  type Summary,
} from './pipelines-common.ts';

const SESSIONS = 5;
const RNF07_EVENTS_PER_SECOND = 500;

interface ReaderData {
  readonly role: 'reader';
  readonly path: string;
  readonly sessionIds: readonly string[];
  readonly flag: SharedArrayBuffer;
}

interface ReaderResult {
  readonly pages: number;
  readonly events: number;
  readonly latencyMs: Summary;
  readonly errors: number;
  readonly errorCodes: string[];
}

interface RunResult {
  readonly batchSize: number;
  readonly reader: boolean;
  readonly offered: number;
  readonly inserted: number;
  readonly expected: number;
  readonly duplicatesDropped: number;
  readonly lost: number;
  readonly seconds: number;
  readonly avgEventsPerSecond: number;
  /** Events per second of CPU time of the ingesting thread: insensitive to other processes competing for the CPU. */
  readonly eventsPerCpuSecond: number;
  readonly p5EventsPerSecond: number;
  readonly minWindowEventsPerSecond: number;
  readonly batchLatencyMs: Summary;
  readonly walMaxMiB: number;
  readonly dbMiB: number;
  readonly integrity: string;
  readonly readerResult: ReaderResult | null;
}

// ------------------------------------------------------------------------------------------------------ reader

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Runs in a worker thread: its own read-only connection, walking the timelines until told to stop. */
function readerMain(data: ReaderData): void {
  const db = openDatabase({ path: data.path, readonly: true });
  const stop = new Int32Array(data.flag);
  const latencies: number[] = [];
  const cursors = new Map<string, string | undefined>();
  const errorCodes = new Set<string>();
  let errors = 0;
  let events = 0;
  let turn = 0;
  while (Atomics.load(stop, 0) === 0) {
    const sessionId = defined(data.sessionIds[turn % data.sessionIds.length]);
    turn += 1;
    const cursor = cursors.get(sessionId);
    try {
      const t = performance.now();
      const page = readTimelinePage(db, {
        sessionId,
        limit: 200,
        ...(cursor === undefined ? {} : { cursor }),
      });
      latencies.push(performance.now() - t);
      events += page.items.length;
      cursors.set(sessionId, page.nextCursor ?? undefined);
    } catch (error) {
      if (error instanceof RepoError && error.code === 'SESSION_NOT_FOUND') {
        sleepMs(2); // the writer has not created this session yet
        continue;
      }
      errors += 1;
      errorCodes.add(
        error instanceof Error
          ? `${error.name}:${(error as { code?: string }).code ?? ''}`
          : 'unknown',
      );
    }
  }
  db.close();
  const result: ReaderResult = {
    pages: latencies.length,
    events,
    latencyMs: summarize(latencies),
    errors,
    errorCodes: [...errorCodes],
  };
  parentPort?.postMessage(result);
}

// -------------------------------------------------------------------------------------------------------- runs

interface Dataset {
  readonly stream: NormalizedEvent[];
  readonly expected: number;
  readonly sessionIds: string[];
  readonly firstTs: number;
}

function buildDataset(events: number, scaleOverride: number): Dataset {
  const perSession = Math.ceil(events / SESSIONS);
  const scale = scaleOverride > 0 ? scaleOverride : Math.max(1, Math.ceil(perSession / 4290));
  const fixture = ensureFixture({ scenario: 'produto-medio', scale, seed: undefined });
  const base = fixture.events;
  const unique = uniquePrefixCounts(base, dedupKey).at(-1) ?? 0;
  if (unique * SESSIONS < events) {
    throw new Error(
      `the base run has ${String(unique)} distinct events per session: raise --scale (need ${String(events)} in total)`,
    );
  }
  const sessionIds: string[] = [];
  const perRun: NormalizedEvent[][] = [];
  for (let s = 0; s < SESSIONS; s += 1) {
    const id = seededSessionId(7, s);
    sessionIds.push(id);
    perRun.push(cloneRun(base, base.length, id, 0, seededUuids(700 + s)));
  }
  const stream: NormalizedEvent[] = [];
  for (let i = 0; i < base.length; i += 1) {
    for (const run of perRun) stream.push(defined(run[i]));
  }
  return {
    stream,
    expected: unique * SESSIONS,
    sessionIds,
    firstTs: Date.parse(defined(base[0]).ts),
  };
}

async function runOnce(data: Dataset, batchSize: number, withReader: boolean): Promise<RunResult> {
  const path = join(OUT_DIR, 'ingest-run.db');
  removeDb(path);
  const db = openDatabase({ path });
  const ids = seededUuids(99);
  let projectCounter = 0;
  const options = {
    newId: () => ids.next(data.firstTs + projectCounter++),
    now: () => data.firstTs,
  };

  let worker: Worker | null = null;
  let readerDone: Promise<ReaderResult> | null = null;
  const flag = new SharedArrayBuffer(4);
  if (withReader) {
    const payload: ReaderData = { role: 'reader', path, sessionIds: data.sessionIds, flag };
    worker = new Worker(new URL(import.meta.url), { workerData: payload });
    readerDone = new Promise<ReaderResult>((resolve, reject) => {
      worker?.once('message', (m: ReaderResult) => {
        resolve(m);
      });
      worker?.once('error', reject);
    });
  }

  const latencies: number[] = [];
  const windows: number[] = [];
  let inserted = 0;
  let dropped = 0;
  let walMax = 0;
  const t0 = performance.now();
  const cpu0 = process.threadCpuUsage();
  let batches = 0;
  for (let i = 0; i < data.stream.length; i += batchSize) {
    const batch = data.stream.slice(i, i + batchSize).map((e) => trustRedacted(e, 'fixture'));
    const t = performance.now();
    const r = ingestBatch(db, batch, options);
    const end = performance.now();
    latencies.push(end - t);
    inserted += r.inserted;
    dropped += r.duplicate_dedup_key + r.duplicate_event_id;
    const bucket = Math.floor((end - t0) / 1000);
    while (windows.length <= bucket) windows.push(0);
    windows[bucket] = (windows[bucket] ?? 0) + r.inserted;
    batches += 1;
    if (batches % 5 === 0) {
      try {
        walMax = Math.max(walMax, statSync(`${path}-wal`).size);
      } catch {
        // no WAL file at the moment
      }
    }
  }
  const seconds = (performance.now() - t0) / 1000;
  const cpu = process.threadCpuUsage(cpu0);
  const cpuSeconds = (cpu.user + cpu.system) / 1e6;

  let readerResult: ReaderResult | null = null;
  if (worker !== null && readerDone !== null) {
    Atomics.store(new Int32Array(flag), 0, 1);
    readerResult = await readerDone;
    await worker.terminate();
  }

  const total = db.sqlite.prepare('SELECT count(*) FROM events').pluck().get() as number;
  const counted = db.sqlite
    .prepare('SELECT sum(event_count) FROM sessions')
    .pluck()
    .get() as number;
  const integrity = db.sqlite.pragma('quick_check', { simple: true }) as string;
  db.sqlite.pragma('wal_checkpoint(TRUNCATE)');
  db.close();
  // Full windows only: the last one is partial.
  const full = windows.slice(0, -1);
  const size = dbBytes(path);
  return {
    batchSize,
    reader: withReader,
    offered: data.stream.length,
    inserted: total,
    expected: data.expected,
    duplicatesDropped: dropped,
    // |stored - expected| + |sum(sessions.event_count) - stored|: zero only with nothing lost, nothing duplicated
    lost: Math.abs(data.expected - total) + Math.abs(counted - total) + Math.abs(inserted - total),
    seconds,
    avgEventsPerSecond: inserted / seconds,
    eventsPerCpuSecond: inserted / cpuSeconds,
    p5EventsPerSecond: percentile(
      [...full].sort((a, b) => a - b),
      5,
    ),
    minWindowEventsPerSecond: Math.min(...full),
    batchLatencyMs: summarize(latencies),
    walMaxMiB: walMax / 1024 / 1024,
    dbMiB: size.db / 1024 / 1024,
    integrity,
    readerResult,
  };
}

interface Row {
  readonly label: string;
  readonly runs: RunResult[];
}

function render(rows: readonly Row[]): string {
  return table(
    [
      'phase',
      'avg ev/s (median | worst)',
      'ev per CPU-s (median)',
      'p5 window ev/s (median | worst)',
      'batch p95 ms (median | worst)',
      'batch max ms (worst)',
      'WAL max MiB',
      'RNF-07',
      'RNF-03',
    ],
    rows.map(({ label, runs }) => {
      const avg = runs.map((r) => r.avgEventsPerSecond);
      const p5 = runs.map((r) => r.p5EventsPerSecond);
      const p95 = runs.map((r) => r.batchLatencyMs.p95);
      const max = runs.map((r) => r.batchLatencyMs.max);
      const wal = runs.map((r) => r.walMaxMiB);
      const rnf07 =
        Math.min(...avg) >= RNF07_EVENTS_PER_SECOND && Math.min(...p5) >= RNF07_EVENTS_PER_SECOND;
      const rnf03 = runs.every(
        (r) => r.lost === 0 && r.inserted === r.expected && r.integrity === 'ok',
      );
      return [
        label,
        `${fmt(median(avg), 0)} | ${fmt(Math.min(...avg), 0)}`,
        fmt(median(runs.map((r) => r.eventsPerCpuSecond)), 0),
        `${fmt(median(p5), 0)} | ${fmt(Math.min(...p5), 0)}`,
        `${fmt(median(p95), 1)} | ${fmt(Math.max(...p95), 1)}`,
        fmt(Math.max(...max), 1),
        fmt(Math.max(...wal), 1),
        rnf07 ? 'PASS' : 'FAIL',
        rnf03 ? 'PASS' : 'FAIL',
      ];
    }),
  );
}

async function main(): Promise<void> {
  try {
    // Less competition from other processes while measuring (not every account may raise priority).
    os.setPriority(process.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL);
  } catch {
    // keep the default priority
  }
  const args = parseArgs(process.argv.slice(2));
  checkKnown(args, ['events', 'reps', 'batches', 'no-reader', 'json', 'scale']);
  const events = intArg(args, 'events', 200_000);
  const reps = Math.max(1, intArg(args, 'reps', 5));
  const batchArg = args.get('batches');
  const batches = (typeof batchArg === 'string' ? batchArg : '100,500,1000')
    .split(',')
    .map((s) => Number(s));
  if (batches.some((b) => !Number.isInteger(b) || b < 1))
    throw new Error('--batches must be a comma list of positive integers');
  const asJson = args.get('json') === true;
  const withReaderPhase = args.get('no-reader') !== true;

  const probe = openDatabase({ path: ':memory:' });
  const machine: MachineInfo = machineInfo(probe);
  probe.close();
  const data = buildDataset(events, intArg(args, 'scale', 0));
  if (!asJson) {
    printMachine(machine);
    stdout(
      `load    : ${String(SESSIONS)} sessions interleaved, ${String(data.stream.length)} events offered, ${String(data.expected)} distinct expected, ${String(reps)} repetitions per row\n`,
    );
  }

  const rows: Row[] = [];
  for (const size of batches) {
    const runs: RunResult[] = [];
    for (let rep = 0; rep < reps; rep += 1) runs.push(await runOnce(data, size, false));
    rows.push({ label: `batch ${String(size)}`, runs });
  }
  if (withReaderPhase) {
    const runs: RunResult[] = [];
    for (let rep = 0; rep < reps; rep += 1) runs.push(await runOnce(data, 500, true));
    rows.push({ label: 'batch 500 + reader', runs });
  }

  const reader = rows.find((r) => r.label.endsWith('reader'));
  const summary = {
    machine,
    events: data.stream.length,
    expected: data.expected,
    repetitions: reps,
    rows: rows.map((r) => ({ label: r.label, runs: r.runs })),
  };
  const path = writeJson('ingest.json', summary);
  if (asJson) {
    stdout(JSON.stringify(summary, null, 2));
    return;
  }
  stdout(render(rows));
  if (reader !== undefined) {
    stdout(
      '\nreader on another thread (own connection, timelines of the 5 sessions, 200 events per page):',
    );
    stdout(
      table(
        ['rep', 'pages read', 'events read', 'page latency p50 ms', 'p95 ms', 'max ms', 'errors'],
        reader.runs.map((r, i) => [
          String(i + 1),
          String(r.readerResult?.pages ?? 0),
          String(r.readerResult?.events ?? 0),
          fmt(r.readerResult?.latencyMs.p50 ?? Number.NaN, 2),
          fmt(r.readerResult?.latencyMs.p95 ?? Number.NaN, 2),
          fmt(r.readerResult?.latencyMs.max ?? Number.NaN, 1),
          `${String(r.readerResult?.errors ?? 0)} ${(r.readerResult?.errorCodes ?? []).join(',')}`.trim(),
        ]),
      ),
    );
    const clean = reader.runs.every(
      (r) => (r.readerResult?.errors ?? 1) === 0 && (r.readerResult?.pages ?? 0) > 0,
    );
    stdout(
      `WAL does not block the reader: ${clean ? 'PASS (no SQLITE_BUSY, pages read during the whole ingestion)' : 'FAIL'}`,
    );
  }
  stdout(
    `\nlast run: ${rows.at(-1)?.runs.at(-1)?.inserted.toString() ?? '?'} events stored of ${String(data.expected)} expected; json: ${path}`,
  );
}

if (isMainThread) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exitCode = 1;
  });
} else {
  readerMain(workerData as ReaderData);
}
