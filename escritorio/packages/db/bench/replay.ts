/**
 * Replay (RNF-05): open a session of ~20,000 events in <= 2 s, seek in <= 200 ms.
 *
 *   node bench/replay.ts [--reps 5] [--seeks 1000] [--scale 5] [--json] [--force]
 *
 * The session comes from the fixture generator (`produto-medio --scale 5`, ~21,700 events, ~20,900 once repeated
 * usage lines are dropped), stored once in `bench/out/replay-20k.db` with a snapshot every 500 events whose opaque
 * state is ~50 KB of JSON (reused while its `.meta.json` matches). Each repetition measures, COLD (the connection is
 * reopened: empty SQLite page cache and statement cache; the OS file cache stays warm) and WARM (second pass on that
 * connection):
 *   (i)   loadReplay with payload          (ii)  loadReplay without payload (`withPayload: false`)
 *   (iii) iterateTimeline over the session (iv)  1,000 random seeks: getSnapshotAtOrBefore + readEventsAfter
 * The table reports median and worst case over the repetitions. Verdicts: open <= 2,000 ms, seek <= 200 ms (p99).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import type { JsonObject, NormalizedEvent } from '@escritorio/contracts';
import { openDatabase, type EscritorioDb } from '../src/client.ts';
import type { RedactedState } from '@escritorio/core';
import { trustRedacted } from '@escritorio/core/trusted';
import { ingestBatch } from '../src/ingest/index.ts';
import { loadReplay } from '../src/repos/replay.ts';
import { getSnapshotAtOrBefore, readEventsAfter, saveSnapshot } from '../src/repos/snapshots.ts';
import { iterateTimeline } from '../src/repos/timeline.ts';
import {
  OUT_DIR,
  checkKnown,
  dbBytes,
  defined,
  ensureFixture,
  fmt,
  intArg,
  machineInfo,
  median,
  parseArgs,
  printMachine,
  prng,
  removeDb,
  stderr,
  stdout,
  summarize,
  table,
  writeJson,
  type Summary,
} from './pipelines-common.ts';

const OPEN_BUDGET_MS = 2000;
const SEEK_BUDGET_MS = 200;
const SNAPSHOT_EVERY = 500;
const STATE_BYTES = 50_000;

interface Meta {
  readonly scale: number;
  readonly snapshotEvery: number;
  readonly stateBytes: number;
  readonly schemaVersion: number;
}

interface Dataset {
  readonly path: string;
  readonly sessionId: string;
  readonly events: number;
  readonly snapshots: number;
  readonly stateStoredBytes: number;
  readonly firstMs: number;
  readonly lastMs: number;
  readonly fileMiB: number;
}

/** ~`bytes` of JSON of words that repeat the way real state does (compressible, not trivial). */
function opaqueState(n: number, bytes: number): JsonObject {
  const random = prng(n * 7919 + 13);
  const words: string[] = [];
  let size = 0;
  while (size < bytes) {
    const word = `agent-${Math.floor(random() * 400).toString(36)}-${Math.floor(random() * 90).toString(10)}`;
    words.push(word);
    size += word.length + 3;
  }
  return { covered: n, entities: words };
}

function build(scale: number, force: boolean, schemaVersion: number): Dataset {
  const path = join(OUT_DIR, 'replay-20k.db');
  const metaPath = `${path}.meta.json`;
  const meta: Meta = {
    scale,
    snapshotEvery: SNAPSHOT_EVERY,
    stateBytes: STATE_BYTES,
    schemaVersion,
  };
  if (!force && existsSync(path) && existsSync(metaPath)) {
    const saved = JSON.parse(readFileSync(metaPath, 'utf8')) as { meta: Meta; dataset: Dataset };
    if (JSON.stringify(saved.meta) === JSON.stringify(meta)) return saved.dataset;
  }
  removeDb(path);
  removeDb(metaPath);
  stderr(`building the session of the benchmark (produto-medio, scale ${String(scale)})...`);
  const base: NormalizedEvent[] = ensureFixture({
    scenario: 'produto-medio',
    scale,
    seed: undefined,
  }).events;
  const db = openDatabase({ path });
  const first = Date.parse(defined(base[0]).ts);
  const options = { newId: () => '01900000-0000-7000-8000-000000000001', now: () => first };
  for (let i = 0; i < base.length; i += 500) {
    ingestBatch(
      db,
      base.slice(i, i + 500).map((e) => trustRedacted(e, 'fixture')),
      options,
    );
  }
  const sessionId = defined(base[0]).session_id;

  const rows = db.sqlite
    .prepare(
      `SELECT e.seq FROM events e JOIN sessions s ON s.id = e.session_ref WHERE s.session_id = ?
        ORDER BY e.ts_ms, e.seq`,
    )
    .pluck()
    .all(sessionId) as number[];
  let snapshots = 0;
  for (let i = SNAPSHOT_EVERY - 1; i < rows.length; i += SNAPSHOT_EVERY) {
    saveSnapshot(db, {
      sessionId,
      anchorSeq: defined(rows[i]),
      state: opaqueState(i + 1, STATE_BYTES) as unknown as RedactedState, // bench: opaque stand-in for createSnapshot
      stateVersion: 1,
      expectedPrefixCount: i + 1,
      nowMs: first,
    });
    snapshots += 1;
  }
  const stateStoredBytes = db.sqlite
    .prepare('SELECT sum(length(state)) FROM replay_snapshots')
    .pluck()
    .get() as number;
  const range = db.sqlite
    .prepare('SELECT min(ts_ms) AS lo, max(ts_ms) AS hi FROM events')
    .get() as { lo: number; hi: number };
  db.sqlite.pragma('wal_checkpoint(TRUNCATE)');
  db.close();
  const dataset: Dataset = {
    path,
    sessionId,
    events: rows.length,
    snapshots,
    stateStoredBytes,
    firstMs: range.lo,
    lastMs: range.hi,
    fileMiB: dbBytes(path).db / 1024 / 1024,
  };
  writeFileSync(metaPath, `${JSON.stringify({ meta, dataset }, null, 2)}\n`, 'utf8');
  return dataset;
}

interface Repetition {
  readonly coldOpenMs: number;
  readonly warmOpenMs: number;
  readonly coldOpenNoPayloadMs: number;
  readonly warmOpenNoPayloadMs: number;
  readonly coldIterateMs: number;
  readonly warmIterateMs: number;
  readonly coldSeek: Summary;
  readonly warmSeek: Summary;
  readonly firstSeekMs: number;
  readonly seekDeltaEvents: Summary;
}

function timed<T>(fn: () => T): { ms: number; value: T } {
  const t = performance.now();
  const value = fn();
  return { ms: performance.now() - t, value };
}

function fresh(path: string): EscritorioDb {
  return openDatabase({ path, readonly: true });
}

function seeks(
  db: EscritorioDb,
  data: Dataset,
  instants: readonly number[],
): { times: number[]; deltas: number[] } {
  const times: number[] = [];
  const deltas: number[] = [];
  for (const t of instants) {
    const start = performance.now();
    const snap = getSnapshotAtOrBefore(db, data.sessionId, t);
    const delta = readEventsAfter(db, {
      sessionId: data.sessionId,
      afterTsMs: snap?.ts ?? -1,
      afterSeq: snap?.seq ?? 0,
      untilTsMs: t,
      limit: 100_000,
    });
    times.push(performance.now() - start);
    deltas.push(delta.events.length);
  }
  return { times, deltas };
}

function repetition(data: Dataset, instants: readonly number[]): Repetition {
  let db = fresh(data.path);
  const coldOpen = timed(() => loadReplay(db, data.sessionId));
  const warmOpen = timed(() => loadReplay(db, data.sessionId));
  if (coldOpen.value.events.length !== data.events)
    throw new Error('loadReplay returned a different number of events');
  db.close();

  db = fresh(data.path);
  const coldLight = timed(() => loadReplay(db, data.sessionId, { withPayload: false }));
  const warmLight = timed(() => loadReplay(db, data.sessionId, { withPayload: false }));
  if (coldLight.value.events.length !== data.events)
    throw new Error('light loadReplay returned a different number of events');
  db.close();

  db = fresh(data.path);
  const iterate = (): number => {
    let n = 0;
    for (const _event of iterateTimeline(db, { sessionId: data.sessionId })) n += 1;
    return n;
  };
  const coldIter = timed(iterate);
  const warmIter = timed(iterate);
  if (coldIter.value !== data.events)
    throw new Error('iterateTimeline returned a different number of events');
  db.close();

  db = fresh(data.path);
  const cold = seeks(db, data, instants);
  const warm = seeks(db, data, instants);
  db.close();
  return {
    coldOpenMs: coldOpen.ms,
    warmOpenMs: warmOpen.ms,
    coldOpenNoPayloadMs: coldLight.ms,
    warmOpenNoPayloadMs: warmLight.ms,
    coldIterateMs: coldIter.ms,
    warmIterateMs: warmIter.ms,
    coldSeek: summarize(cold.times),
    warmSeek: summarize(warm.times),
    firstSeekMs: defined(cold.times[0]),
    seekDeltaEvents: summarize(cold.deltas),
  };
}

function main(): void {
  try {
    os.setPriority(process.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL);
  } catch {
    // keep the default priority
  }
  const args = parseArgs(process.argv.slice(2));
  checkKnown(args, ['reps', 'seeks', 'scale', 'json', 'force']);
  const reps = Math.max(1, intArg(args, 'reps', 5));
  const seekCount = Math.max(1, intArg(args, 'seeks', 1000));
  const scale = intArg(args, 'scale', 5);
  const asJson = args.get('json') === true;

  const probe = openDatabase({ path: ':memory:' });
  const machine = machineInfo(probe);
  probe.close();
  const data = build(scale, args.get('force') === true, machine.schemaVersion);

  const random = prng(2026);
  const instants = Array.from({ length: seekCount }, () =>
    Math.floor(data.firstMs + random() * (data.lastMs - data.firstMs)),
  );
  const runs: Repetition[] = [];
  for (let rep = 0; rep < reps; rep += 1) runs.push(repetition(data, instants));

  const pick = (f: (r: Repetition) => number): { median: number; worst: number } => ({
    median: median(runs.map(f)),
    worst: Math.max(...runs.map(f)),
  });
  const open = pick((r) => r.coldOpenMs);
  const seekP99 = pick((r) => r.coldSeek.p99);
  const seekMax = pick((r) => r.coldSeek.max);
  const result = {
    machine,
    dataset: data,
    repetitions: reps,
    seeks: seekCount,
    runs,
    verdict: {
      openBudgetMs: OPEN_BUDGET_MS,
      openColdWorstMs: open.worst,
      openPass: open.worst <= OPEN_BUDGET_MS,
      seekBudgetMs: SEEK_BUDGET_MS,
      seekColdP99WorstMs: seekP99.worst,
      seekColdMaxWorstMs: seekMax.worst,
      seekPass: seekMax.worst <= SEEK_BUDGET_MS,
    },
  };
  const jsonPath = writeJson('replay.json', result);
  if (asJson) {
    stdout(JSON.stringify(result, null, 2));
    return;
  }

  printMachine(machine);
  stdout(
    `session : ${String(data.events)} events, ${String(data.snapshots)} snapshots (every ${String(SNAPSHOT_EVERY)} events, ~${String(STATE_BYTES / 1000)} KB of state each, ${(data.stateStoredBytes / 1024 / 1024).toFixed(1)} MiB stored deflated), file ${fmt(data.fileMiB)} MiB`,
  );
  stdout(
    `runs    : ${String(reps)} repetitions; seeks per repetition: ${String(seekCount)}; cold = connection reopened\n`,
  );
  const row = (label: string, f: (r: Repetition) => number): string[] => {
    const p = pick(f);
    return [label, fmt(p.median, 1), fmt(p.worst, 1)];
  };
  stdout(
    table(
      ['measure (ms)', 'median', 'worst'],
      [
        row('loadReplay, with payload, cold', (r) => r.coldOpenMs),
        row('loadReplay, with payload, warm', (r) => r.warmOpenMs),
        row('loadReplay, withPayload: false, cold', (r) => r.coldOpenNoPayloadMs),
        row('loadReplay, withPayload: false, warm', (r) => r.warmOpenNoPayloadMs),
        row('iterateTimeline (all events), cold', (r) => r.coldIterateMs),
        row('iterateTimeline (all events), warm', (r) => r.warmIterateMs),
        row('seek, first one on a cold connection', (r) => r.firstSeekMs),
        row('seek p50, cold', (r) => r.coldSeek.p50),
        row('seek p95, cold', (r) => r.coldSeek.p95),
        row('seek p99, cold', (r) => r.coldSeek.p99),
        row('seek max, cold', (r) => r.coldSeek.max),
        row('seek p50, warm', (r) => r.warmSeek.p50),
        row('seek p95, warm', (r) => r.warmSeek.p95),
        row('seek p99, warm', (r) => r.warmSeek.p99),
        row('seek max, warm', (r) => r.warmSeek.max),
      ],
    ),
  );
  const delta = summarize(runs.flatMap((r) => [r.seekDeltaEvents.p50, r.seekDeltaEvents.max]));
  stdout(
    `\nseek delta: median ${fmt(median(runs.map((r) => r.seekDeltaEvents.p50)), 0)} events, at most ${fmt(delta.max, 0)} (snapshots every ${String(SNAPSHOT_EVERY)})`,
  );
  stdout(
    `RNF-05 open  <= ${String(OPEN_BUDGET_MS)} ms : ${result.verdict.openPass ? 'PASS' : 'FAIL'} (cold, with payload: median ${fmt(open.median, 0)} ms, worst ${fmt(open.worst, 0)} ms)`,
  );
  stdout(
    `RNF-05 seek  <= ${String(SEEK_BUDGET_MS)} ms  : ${result.verdict.seekPass ? 'PASS' : 'FAIL'} (cold, worst single seek over ${String(reps)} x ${String(seekCount)}: ${fmt(seekMax.worst, 1)} ms; p99 worst ${fmt(seekP99.worst, 1)} ms)`,
  );
  stdout(`json: ${jsonPath}`);
  if (!result.verdict.openPass || !result.verdict.seekPass) process.exitCode = 1;
}

main();
