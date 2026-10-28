/**
 * bench:metrics (dados-warehouse-qualidade, O1-DA-01.3): RNF-07 for the metrics, i.e. `getProjectMetrics` <= 300 ms
 * on a project of 1 million events, plus the costs that the query does NOT include (the refresh).
 *
 *   pnpm --filter @escritorio/db bench:metrics [--db <file>] [--runs 30] [--fallback <file>] [--rebuild]
 *
 * Database: the one of `bench:load` (dados-pipelines), default `bench/out/bench-1m.db`. When it does not exist, the
 * script builds an equivalent one with the test loader of this package (src/test-support.ts: the 3 fixtures cloned
 * into ONE project + one generated session of ~22 thousand events, `produto-medio --scale 5`), at `--fallback`
 * (default `bench/out/metrics-fallback-1m.db`), and says so in the output. The official file is never modified
 * except for the aggregate tables (the bench refreshes them) and `sessions.agg_state`.
 *
 * Measured (each >= --runs executions, ms): cold refresh of every session (once, total); refresh of the largest
 * session (marked dirty each time); getProjectMetrics and getSessionMetrics with a warm handle and with a cold
 * handle (database closed and reopened before each run: empty page cache, OS cache warm); size of the aggregates.
 * Node 24 type stripping: erasable TypeScript only.
 */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { NormalizedEventSchema, type NormalizedEvent } from '@escritorio/contracts';
import { openDatabase, type EscritorioDb } from '../src/client.ts';
import { getProjectMetrics, getSessionMetrics } from '../src/metrics/queries.ts';
import {
  markSessionsDirty,
  refreshDirtyAggregates,
  refreshSessionAggregates,
} from '../src/metrics/refresh.ts';
import {
  cloneSession,
  ingestForTest,
  readFixtureEvents,
  FIXTURE_NAMES,
} from '../src/test-support.ts';

const BENCH_DIR = resolve(import.meta.dirname);
const OUT_DIR = join(BENCH_DIR, 'out');
const REPO_ROOT = resolve(BENCH_DIR, '..', '..', '..');
const GENERATOR = join(REPO_ROOT, 'tests', 'fixtures', 'generator', 'generate.ts');
const TARGET_EVENTS = 1_000_000;
const BUDGET_MS = 300;

function out(line: string): void {
  process.stdout.write(`${line}\n`);
}

function args(): { db: string; fallback: string; runs: number; rebuild: boolean } {
  const argv = process.argv.slice(2);
  const get = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    return i === -1 ? undefined : argv[i + 1];
  };
  const runs = Number(get('runs') ?? '30');
  if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs must be a positive integer');
  return {
    db: resolve(get('db') ?? join(OUT_DIR, 'bench-1m.db')),
    fallback: resolve(get('fallback') ?? join(OUT_DIR, 'metrics-fallback-1m.db')),
    runs,
    rebuild: argv.includes('--rebuild'),
  };
}

interface Stats {
  n: number;
  min: number;
  p50: number;
  p95: number;
  max: number;
  mean: number;
}

function stats(values: readonly number[]): Stats {
  const s = [...values].sort((a, b) => a - b);
  const at = (p: number): number =>
    s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)] ?? Number.NaN;
  return {
    n: s.length,
    min: s[0] ?? Number.NaN,
    p50: at(50),
    p95: at(95),
    max: s.at(-1) ?? Number.NaN,
    mean: s.reduce((a, b) => a + b, 0) / Math.max(1, s.length),
  };
}

const f1 = (v: number): string => v.toFixed(1);
const line = (label: string, s: Stats): string =>
  `${label.padEnd(54)} n=${String(s.n).padStart(3)}  p50=${f1(s.p50).padStart(8)}  p95=${f1(s.p95).padStart(8)}  max=${f1(s.max).padStart(8)}  min=${f1(s.min).padStart(8)}`;

function time(fn: () => unknown): number {
  const t = performance.now();
  fn();
  return performance.now() - t;
}

// ------------------------------------------------------------------------------------------- fallback build

function generatedBigSession(): NormalizedEvent[] {
  const dir = mkdtempSync(join(os.tmpdir(), 'escritorio-bench-metrics-'));
  try {
    execFileSync(
      process.execPath,
      [GENERATOR, '--scenario', 'produto-medio', '--scale', '5', '--out', dir],
      {
        stdio: ['ignore', 'ignore', 'inherit'],
      },
    );
    const file = readdirSync(dir).find((name) => name.endsWith('.jsonl'));
    if (file === undefined) throw new Error('the generator wrote no .jsonl');
    const text = readFileSync(join(dir, file), 'utf8');
    return text
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => NormalizedEventSchema.parse(JSON.parse(l)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function buildFallback(path: string): void {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${path}${suffix}`, { force: true });
  const db = openDatabase({ path });
  const t0 = performance.now();
  let stored = 0;
  let copy = 1;
  const big = cloneSession(generatedBigSession(), copy, 1);
  stored += ingestForTest(db, big).inserted;
  copy += 1;
  const fixtures = FIXTURE_NAMES.map((n) => readFixtureEvents(n));
  while (stored < TARGET_EVENTS) {
    for (const events of fixtures) {
      stored += ingestForTest(db, cloneSession(events, copy, 1)).inserted;
      copy += 1;
      if (stored >= TARGET_EVENTS) break;
    }
  }
  db.sqlite.pragma('wal_checkpoint(TRUNCATE)');
  db.close();
  out(
    `fallback built: ${String(stored)} events, ${String(copy - 1)} sessions, ${f1((performance.now() - t0) / 1000)} s -> ${path}`,
  );
}

/** Events stored in a database file (0 when it cannot be read: an interrupted build is rebuilt). */
function storedEvents(path: string): number {
  try {
    const db = openDatabase({ path });
    try {
      return db.sqlite.prepare('SELECT count(*) FROM events').pluck().get() as number;
    } finally {
      db.close();
    }
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------------------------------------- measurement

interface Target {
  projectId: string;
  projectEvents: number;
  sessions: number;
  bigSession: string;
  bigEvents: number;
}

function target(db: EscritorioDb): Target {
  const project = db.sqlite
    .prepare(
      `SELECT p.project_id, sum(s.event_count) AS events, count(*) AS sessions
         FROM projects p JOIN sessions s ON s.project_ref = p.id GROUP BY p.id ORDER BY events DESC LIMIT 1`,
    )
    .get() as { project_id: string; events: number; sessions: number } | undefined;
  if (project === undefined) throw new Error('the database has no project');
  const big = db.sqlite
    .prepare(
      `SELECT s.session_id, s.event_count FROM sessions s JOIN projects p ON p.id = s.project_ref
        WHERE p.project_id = ? ORDER BY s.event_count DESC LIMIT 1`,
    )
    .get(project.project_id) as { session_id: string; event_count: number };
  return {
    projectId: project.project_id,
    projectEvents: project.events,
    sessions: project.sessions,
    bigSession: big.session_id,
    bigEvents: big.event_count,
  };
}

function aggregateSize(db: EscritorioDb): Record<string, number> {
  const tables = [
    'session_aggregates',
    'agent_metrics',
    'agent_tool_stats',
    'agent_model_tokens',
    'agent_files',
    'tasks',
    'waves',
  ];
  const rows = db.sqlite
    .prepare(
      `SELECT m.tbl_name AS tbl, sum(d.pgsize) AS bytes FROM dbstat d JOIN sqlite_master m ON m.name = d.name
        GROUP BY m.tbl_name`,
    )
    .all() as { tbl: string; bytes: number }[];
  const sizes: Record<string, number> = {};
  for (const t of tables) sizes[t] = rows.find((r) => r.tbl === t)?.bytes ?? 0;
  sizes.events_and_payloads = rows
    .filter((r) => r.tbl === 'events' || r.tbl === 'event_payloads')
    .reduce((s, r) => s + r.bytes, 0);
  return sizes;
}

function main(): void {
  const a = args();
  let path = a.db;
  let source =
    path === resolve(join(OUT_DIR, 'bench-1m.db'))
      ? 'bench:load (dados-pipelines)'
      : 'file given by --db';
  if (!existsSync(path)) {
    path = a.fallback;
    source =
      'FALLBACK built by bench/metrics.ts with src/test-support.ts (official bench-1m.db not found)';
    if (a.rebuild || !existsSync(path) || storedEvents(path) < TARGET_EVENTS) buildFallback(path);
  }
  const require = createRequire(import.meta.url);
  const bsqlVersion = (require('better-sqlite3/package.json') as { version: string }).version;

  let db = openDatabase({ path });
  const sqliteVersion = db.sqlite.prepare('SELECT sqlite_version()').pluck().get() as string;
  const tgt = target(db);
  const totalEvents = db.sqlite.prepare('SELECT count(*) FROM events').pluck().get() as number;
  out('== bench:metrics (RNF-07, metrics part) ==');
  out(
    `machine: ${os.cpus()[0]?.model ?? '?'} x${String(os.cpus().length)}, ${f1(os.totalmem() / 2 ** 30)} GiB RAM, ${os.platform()} ${os.release()}`,
  );
  out(`versions: node ${process.version}, better-sqlite3 ${bsqlVersion}, SQLite ${sqliteVersion}`);
  out(`database: ${path} (${f1(statSync(path).size / 2 ** 20)} MiB) source: ${source}`);
  out(
    `project: ${String(tgt.projectEvents)} events in ${String(tgt.sessions)} sessions (database total ${String(totalEvents)}); largest session ${String(tgt.bigEvents)} events`,
  );

  // 1. Cold refresh of every session.
  markSessionsDirty(db, { all: true });
  let refreshed = 0;
  const coldRefreshMs = time(() => {
    refreshed = refreshDirtyAggregates(db).refreshed.length;
  });
  out(
    `cold refresh of all sessions: ${String(refreshed)} sessions, ${f1(coldRefreshMs / 1000)} s total, ${f1(totalEvents / (coldRefreshMs / 1000))} events/s, ${f1(coldRefreshMs / Math.max(1, refreshed))} ms/session`,
  );

  // 2. Refresh of the largest session (dirty each time).
  const refreshBig: number[] = [];
  for (let i = 0; i < a.runs; i += 1) {
    markSessionsDirty(db, { sessionIds: [tgt.bigSession] });
    refreshBig.push(time(() => refreshSessionAggregates(db, tgt.bigSession)));
  }

  // 3. Warm reads.
  const projectWarm: number[] = [];
  const projectWarmNone: number[] = [];
  const sessionWarm: number[] = [];
  getProjectMetrics(db, tgt.projectId);
  for (let i = 0; i < a.runs; i += 1) {
    projectWarm.push(time(() => getProjectMetrics(db, tgt.projectId)));
    projectWarmNone.push(time(() => getProjectMetrics(db, tgt.projectId, { refresh: 'none' })));
    sessionWarm.push(time(() => getSessionMetrics(db, tgt.bigSession)));
  }
  // 4. One dirty session in the project: refresh + read (what a live session costs the project screen).
  const projectOneDirty: number[] = [];
  for (let i = 0; i < a.runs; i += 1) {
    markSessionsDirty(db, { sessionIds: [tgt.bigSession] });
    projectOneDirty.push(time(() => getProjectMetrics(db, tgt.projectId)));
  }
  const sample = getProjectMetrics(db, tgt.projectId);
  const sizes = aggregateSize(db);
  db.close();

  // 5. Cold reads: a new handle (empty page cache) before each run.
  const projectCold: number[] = [];
  const sessionCold: number[] = [];
  const openMs: number[] = [];
  for (let i = 0; i < a.runs; i += 1) {
    const t = performance.now();
    db = openDatabase({ path });
    openMs.push(performance.now() - t);
    projectCold.push(time(() => getProjectMetrics(db, tgt.projectId)));
    db.close();
    db = openDatabase({ path });
    sessionCold.push(time(() => getSessionMetrics(db, tgt.bigSession)));
    db.close();
  }

  const results = {
    refreshBig: stats(refreshBig),
    projectWarm: stats(projectWarm),
    projectWarmNone: stats(projectWarmNone),
    projectCold: stats(projectCold),
    projectOneDirty: stats(projectOneDirty),
    sessionWarm: stats(sessionWarm),
    sessionCold: stats(sessionCold),
    open: stats(openMs),
  };
  out('');
  out(line('getProjectMetrics, warm handle (refresh dirty, all fresh)', results.projectWarm));
  out(line("getProjectMetrics, warm handle (refresh 'none')", results.projectWarmNone));
  out(line('getProjectMetrics, cold handle (reopened each run)', results.projectCold));
  out(line(`getSessionMetrics ${String(tgt.bigEvents)} ev, warm`, results.sessionWarm));
  out(line(`getSessionMetrics ${String(tgt.bigEvents)} ev, cold handle`, results.sessionCold));
  out(line(`refreshSessionAggregates ${String(tgt.bigEvents)} ev (dirty)`, results.refreshBig));
  out(line('getProjectMetrics with that session dirty (refresh+read)', results.projectOneDirty));
  out(line('openDatabase (not part of the query)', results.open));
  out('');
  out(`aggregate tables (bytes, with indexes): ${JSON.stringify(sizes)}`);
  const agg = Object.entries(sizes)
    .filter(([k]) => k !== 'events_and_payloads')
    .reduce((s, [, v]) => s + v, 0);
  out(
    `aggregates total ${f1(agg / 2 ** 20)} MiB = ${f1((agg / Math.max(1, sizes.events_and_payloads ?? 1)) * 100)} % of events+payloads`,
  );
  out(
    `project sample: sessions=${String(sample?.sessions)} agents=${String(sample?.totals.agents)} tool_calls=${String(sample?.totals.tool_calls)} waves=${String(sample?.waves.count)} tokens_total=${String(sample?.totals.tokens?.total)}`,
  );
  const worst = Math.max(results.projectWarm.p95, results.projectCold.p95);
  const verdict = worst <= BUDGET_MS ? 'PASS' : 'FAIL';
  out(
    `RNF-07 metrics: getProjectMetrics p95 ${f1(worst)} ms (worst of warm/cold) vs budget ${String(BUDGET_MS)} ms -> ${verdict}`,
  );
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(
    join(OUT_DIR, 'metrics-result.json'),
    `${JSON.stringify({ path, source, target: tgt, totalEvents, coldRefreshMs, refreshed, results, sizes, verdict }, null, 2)}\n`,
  );
  if (verdict === 'FAIL') process.exitCode = 1;
}

main();
