/**
 * Builds a reproducible database with N events (default 1,000,000) for the metrics and replay benchmarks.
 *
 *   node bench/load-db.ts --events 1000000 --out bench/out/bench-1m.db [--scenario produto-medio] [--seed N]
 *                         [--scale 5] [--force] [--json]
 *
 * The load comes from the fixture generator (`tests/fixtures/generator`, scenario at `--scale`, default 5 = ~21,700
 * events), copied into as many DISTINCT SESSIONS OF ONE PROJECT as needed: each copy gets a new `session_id` and
 * deterministic UUIDv7 `event_id`s, its `ts` is shifted by one run length plus an hour, and `tool_use_id`/`agent_id`
 * are kept (they are unique per session). Ingested with `ingestBatch`, batches of 500. The result has EXACTLY
 * `--events` events stored: the last copy is cut where the deduplicated count reaches the target.
 *
 * Deterministic: the same arguments give the same rows. A `<out>.meta.json` next to the database records the
 * parameters; a database whose meta matches is reused (`--force` rebuilds it). Sessions are left `dirty` on purpose:
 * whoever measures metrics refreshes them.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { dedupKey } from '@escritorio/contracts';
import { openDatabase } from '../src/client.ts';
import { trustRedacted } from '@escritorio/core/trusted';
import { ingestBatch } from '../src/ingest/index.ts';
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
  mib,
  parseArgs,
  printMachine,
  removeDb,
  seededSessionId,
  seededUuids,
  stderr,
  stdout,
  strArg,
  table,
  uniquePrefixCounts,
  type MachineInfo,
} from './pipelines-common.ts';

const BATCH = 500;
const GAP_MS = 3_600_000;
const META_VERSION = 1;

interface Meta {
  readonly metaVersion: number;
  readonly events: number;
  readonly scenario: string;
  readonly scale: number;
  readonly seed: number | null;
  readonly batch: number;
  readonly schemaVersion: number;
}

interface LoadResult {
  readonly meta: Meta;
  readonly reused: boolean;
  readonly out: string;
  readonly events: number;
  readonly sessions: number;
  readonly projects: number;
  readonly duplicatesDropped: number;
  readonly seconds: number;
  readonly eventsPerSecond: number;
  readonly dbMiB: number;
  readonly walMiB: number;
  readonly bytesPerEvent: number;
  readonly digest: string;
  readonly machine: MachineInfo;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  checkKnown(args, ['events', 'out', 'scenario', 'seed', 'scale', 'force', 'json']);
  const target = intArg(args, 'events', 1_000_000);
  const out = resolve(strArg(args, 'out', resolve(OUT_DIR, 'bench-1m.db')));
  const scenario = strArg(args, 'scenario', 'produto-medio');
  const scale = intArg(args, 'scale', 5);
  const seed = args.has('seed') ? intArg(args, 'seed', 0) : undefined;
  const force = args.get('force') === true;
  const asJson = args.get('json') === true;
  if (target < 1) throw new Error('--events must be at least 1');
  if (scale < 1) throw new Error('--scale must be at least 1');

  const probe = openDatabase({ path: ':memory:' });
  const machine = machineInfo(probe);
  const schemaVersion = machine.schemaVersion;
  probe.close();
  const meta: Meta = {
    metaVersion: META_VERSION,
    events: target,
    scenario,
    scale,
    seed: seed ?? null,
    batch: BATCH,
    schemaVersion,
  };
  const metaPath = `${out}.meta.json`;

  if (!force && existsSync(out) && existsSync(metaPath)) {
    const saved = JSON.parse(readFileSync(metaPath, 'utf8')) as { meta: Meta; result: LoadResult };
    if (JSON.stringify(saved.meta) === JSON.stringify(meta)) {
      report({ ...saved.result, reused: true, machine }, asJson);
      return;
    }
    stderr('the existing database was built with other parameters: rebuilding');
  }

  removeDb(out);
  removeDb(metaPath);
  stderr(`generating the base run (${scenario}, scale ${String(scale)})...`);
  const fixture = ensureFixture({ scenario, scale, seed });
  const base = fixture.events;
  const prefix = uniquePrefixCounts(base, dedupKey);
  const unique = prefix.at(-1) ?? 0;
  const first = Date.parse(defined(base[0]).ts);
  const last = Date.parse(defined(base.at(-1)).ts);
  const shift = last - first + GAP_MS;
  const fullCopies = Math.floor(target / unique);
  const rest = target - fullCopies * unique;
  // The last copy is cut at the first position where the number of distinct events reaches `rest`.
  const restLength = rest === 0 ? 0 : prefix.indexOf(rest) + 1;
  const copies = fullCopies + (rest > 0 ? 1 : 0);
  stderr(
    `base: ${String(base.length)} events, ${String(unique)} distinct; ${String(copies)} sessions for ${String(target)} events`,
  );

  const db = openDatabase({ path: out });
  const seedNumber = seed ?? 1;
  const projectIds = seededUuids(seedNumber);
  let projectCounter = 0;
  const options = {
    newId: () => projectIds.next(first + projectCounter++),
    now: () => first,
  };
  const t0 = performance.now();
  let stored = 0;
  let dropped = 0;
  for (let copy = 0; copy < copies; copy += 1) {
    const length = copy < fullCopies ? base.length : restLength;
    const uuids = seededUuids(seedNumber * 1000 + copy);
    const events = cloneRun(base, length, seededSessionId(seedNumber, copy), copy * shift, uuids);
    for (let i = 0; i < events.length; i += BATCH) {
      const batch = events.slice(i, i + BATCH).map((e) => trustRedacted(e, 'fixture'));
      const r = ingestBatch(db, batch, options);
      stored += r.inserted;
      dropped += r.duplicate_dedup_key + r.duplicate_event_id;
    }
    if ((copy + 1) % 10 === 0 || copy + 1 === copies) {
      const elapsed = (performance.now() - t0) / 1000;
      stderr(
        `  ${String(copy + 1)}/${String(copies)} sessions, ${String(stored)} events, ${fmt(stored / elapsed, 0)} events/s`,
      );
    }
  }
  const seconds = (performance.now() - t0) / 1000;
  if (stored !== target)
    throw new Error(`stored ${String(stored)} events, expected exactly ${String(target)}`);

  db.sqlite.pragma('wal_checkpoint(TRUNCATE)');
  const sessions = db.sqlite.prepare('SELECT count(*) FROM sessions').pluck().get() as number;
  const projectCount = db.sqlite.prepare('SELECT count(*) FROM projects').pluck().get() as number;
  const hash = createHash('sha256');
  for (const row of db.sqlite
    .prepare('SELECT event_id, ts_ms, seq, session_ref FROM events ORDER BY seq')
    .raw()
    .iterate()) {
    hash.update(JSON.stringify(row));
  }
  for (const row of db.sqlite
    .prepare('SELECT session_id, event_count, started_ms, last_event_ms FROM sessions ORDER BY id')
    .raw()
    .iterate()) {
    hash.update(JSON.stringify(row));
  }
  db.close();
  const size = dbBytes(out);
  const result: LoadResult = {
    meta,
    reused: false,
    out,
    events: stored,
    sessions,
    projects: projectCount,
    duplicatesDropped: dropped,
    seconds,
    eventsPerSecond: stored / seconds,
    dbMiB: size.db / 1024 / 1024,
    walMiB: size.wal / 1024 / 1024,
    bytesPerEvent: size.db / stored,
    digest: hash.digest('hex'),
    machine,
  };
  writeFileSync(metaPath, `${JSON.stringify({ meta, result }, null, 2)}\n`, 'utf8');
  report(result, asJson);
}

function report(r: LoadResult, asJson: boolean): void {
  if (asJson) {
    stdout(JSON.stringify(r, null, 2));
    return;
  }
  printMachine(r.machine);
  stdout('');
  stdout(
    table(
      [
        'events',
        'sessions',
        'projects',
        'time (s)',
        'events/s',
        'db size',
        'bytes/event',
        'dropped dup.',
        'content digest',
      ],
      [
        [
          String(r.events),
          String(r.sessions),
          String(r.projects),
          fmt(r.seconds, 1),
          fmt(r.eventsPerSecond, 0),
          mib(r.dbMiB * 1024 * 1024),
          fmt(r.bytesPerEvent, 0),
          String(r.duplicatesDropped),
          r.digest.slice(0, 16),
        ],
      ],
    ),
  );
  stdout(`\n${r.reused ? 'reused the existing file (same parameters)' : 'built'}: ${r.out}`);
  stdout(`parameters: ${JSON.stringify(r.meta)}`);
}

main();
