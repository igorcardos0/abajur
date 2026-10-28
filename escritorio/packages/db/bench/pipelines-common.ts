import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import {
  NormalizedEventSchema,
  createUuidV7Generator,
  type NormalizedEvent,
} from '@escritorio/contracts';
import { currentVersion } from '../src/migrate.ts';
import type { EscritorioDb } from '../src/client.ts';

/*
 * Helpers shared by bench/load-db.ts, bench/ingest.ts and bench/replay.ts (dados-pipelines). Not a benchmark.
 * Node 24 with type stripping: erasable TypeScript only, relative imports with the .ts extension.
 */

export const BENCH_DIR = resolve(import.meta.dirname);
export const OUT_DIR = join(BENCH_DIR, 'out');
export const REPO_ROOT = resolve(BENCH_DIR, '..', '..', '..');
const GENERATOR = join(REPO_ROOT, 'tests', 'fixtures', 'generator', 'generate.ts');

export function stdout(text: string): void {
  process.stdout.write(`${text}\n`);
}

export function stderr(text: string): void {
  process.stderr.write(`${text}\n`);
}

// ------------------------------------------------------------------------------------------------ arguments

export type ArgValue = string | boolean;

/** `--flag value` and bare `--flag` (boolean). No positional arguments. */
export function parseArgs(argv: readonly string[]): Map<string, ArgValue> {
  const out = new Map<string, ArgValue>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token?.startsWith('--')) throw new Error(`unexpected argument "${token ?? ''}"`);
    const name = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      out.set(name, true);
    } else {
      out.set(name, next);
      i += 1;
    }
  }
  return out;
}

export function intArg(args: Map<string, ArgValue>, name: string, fallback: number): number {
  const value = args.get(name);
  if (value === undefined) return fallback;
  const n = typeof value === 'string' ? Number(value.replaceAll('_', '')) : Number.NaN;
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a non-negative integer`);
  return n;
}

export function strArg(args: Map<string, ArgValue>, name: string, fallback: string): string {
  const value = args.get(name);
  if (value === undefined) return fallback;
  if (typeof value !== 'string') throw new Error(`--${name} needs a value`);
  return value;
}

export function checkKnown(args: Map<string, ArgValue>, known: readonly string[]): void {
  for (const name of args.keys()) {
    if (!known.includes(name))
      throw new Error(`unknown option --${name}; known: ${known.map((k) => `--${k}`).join(' ')}`);
  }
}

// ------------------------------------------------------------------------------------------------- statistics

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank] ?? Number.NaN;
}

export interface Summary {
  readonly n: number;
  readonly min: number;
  readonly p5: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
  readonly mean: number;
}

export function summarize(values: readonly number[]): Summary {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((s, v) => s + v, 0);
  return {
    n: sorted.length,
    min: sorted[0] ?? Number.NaN,
    p5: percentile(sorted, 5),
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: sorted.at(-1) ?? Number.NaN,
    mean: sorted.length === 0 ? Number.NaN : sum / sorted.length,
  };
}

export function median(values: readonly number[]): number {
  return percentile(
    [...values].sort((a, b) => a - b),
    50,
  );
}

export function fmt(value: number, digits = 1): string {
  return Number.isFinite(value) ? value.toFixed(digits) : 'n/d';
}

export function mib(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

/** Plain-text table with a header row; columns are padded to the widest cell. */
export function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const all = [header, ...rows];
  const widths = header.map((_, c) => Math.max(...all.map((r) => (r[c] ?? '').length)));
  const line = (r: readonly string[]): string =>
    r
      .map((cell, c) => cell.padEnd(widths[c] ?? 0))
      .join('  ')
      .trimEnd();
  return [line(header), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

// -------------------------------------------------------------------------------------------------- machine

export interface MachineInfo {
  readonly cpu: string;
  readonly cores: number;
  readonly ramGiB: number;
  readonly os: string;
  readonly node: string;
  readonly sqlite: string;
  readonly betterSqlite3: string;
  readonly drizzle: string;
  readonly schemaVersion: number;
  readonly freeDiskGiB: number | null;
  readonly benchDir: string;
}

function packageVersion(name: string): string {
  try {
    const require = createRequire(import.meta.url);
    // `exports` maps may hide package.json: walk up from the entry point to the manifest that names the package.
    let dir = dirname(require.resolve(name));
    for (let depth = 0; depth < 8; depth += 1) {
      const manifest = join(dir, 'package.json');
      if (existsSync(manifest)) {
        const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as {
          name?: string;
          version?: string;
        };
        if (parsed.name === name && parsed.version !== undefined) return parsed.version;
      }
      dir = dirname(dir);
    }
  } catch {
    // fall through
  }
  return 'n/d';
}

export function machineInfo(db: EscritorioDb): MachineInfo {
  let freeDiskGiB: number | null = null;
  try {
    mkdirSync(OUT_DIR, { recursive: true });
    const fs = statfsSync(OUT_DIR);
    freeDiskGiB = (fs.bavail * fs.bsize) / 1024 ** 3;
  } catch {
    // statfs is not available everywhere
  }
  return {
    cpu: os.cpus()[0]?.model.trim() ?? 'n/d',
    cores: os.cpus().length,
    ramGiB: os.totalmem() / 1024 ** 3,
    os: `${os.type()} ${os.release()} ${os.arch()}`,
    node: process.version,
    sqlite: db.sqlite.prepare('SELECT sqlite_version()').pluck().get() as string,
    betterSqlite3: packageVersion('better-sqlite3'),
    drizzle: packageVersion('drizzle-orm'),
    schemaVersion: currentVersion(db.sqlite),
    freeDiskGiB,
    benchDir: BENCH_DIR,
  };
}

export function printMachine(m: MachineInfo): void {
  stdout(
    [
      `machine : ${m.cpu} (${String(m.cores)} threads), ${m.ramGiB.toFixed(1)} GiB RAM, ${m.os}`,
      `runtime : node ${m.node}, SQLite ${m.sqlite}, better-sqlite3 ${m.betterSqlite3}, drizzle-orm ${m.drizzle}, schema v${String(m.schemaVersion)}`,
      `disk    : ${m.freeDiskGiB === null ? 'free space n/d' : `${m.freeDiskGiB.toFixed(0)} GiB free`} at ${m.benchDir}`,
    ].join('\n'),
  );
}

// ---------------------------------------------------------------------------------------------- files

export function writeJson(name: string, data: unknown): string {
  mkdirSync(OUT_DIR, { recursive: true });
  const path = join(OUT_DIR, name);
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  return path;
}

export function fileBytes(path: string): number {
  return existsSync(path) ? statSync(path).size : 0;
}

/** Size of the database file and of its -wal. */
export function dbBytes(path: string): { db: number; wal: number } {
  return { db: fileBytes(path), wal: fileBytes(`${path}-wal`) };
}

export function removeDb(path: string): void {
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${path}${suffix}`, { force: true });
  mkdirSync(dirname(path), { recursive: true });
}

// ----------------------------------------------------------------------------------------------- fixtures

export interface FixtureSpec {
  readonly scenario: string;
  readonly scale: number;
  readonly seed: number | undefined;
}

/**
 * The events of a synthetic run made by the generator of the fixtures (`tests/fixtures/generator`), generated into
 * `bench/out/fixtures/` once and reused afterwards.
 */
export function ensureFixture(spec: FixtureSpec): {
  path: string;
  events: NormalizedEvent[];
  generated: boolean;
} {
  const name = `${spec.scenario}-x${String(spec.scale)}-s${spec.seed === undefined ? 'default' : String(spec.seed)}`;
  const dir = join(OUT_DIR, 'fixtures', name);
  const existing = existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith('.jsonl')) : undefined;
  let generated = false;
  if (existing === undefined) {
    mkdirSync(dir, { recursive: true });
    const args = [
      GENERATOR,
      '--scenario',
      spec.scenario,
      '--scale',
      String(spec.scale),
      '--out',
      dir,
    ];
    if (spec.seed !== undefined) args.push('--seed', String(spec.seed));
    execFileSync(process.execPath, args, { stdio: ['ignore', 'ignore', 'inherit'] });
    generated = true;
  }
  const file = readdirSync(dir).find((f) => f.endsWith('.jsonl'));
  if (file === undefined) throw new Error(`the generator produced no .jsonl in ${dir}`);
  const path = join(dir, file);
  const events = readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => NormalizedEventSchema.parse(JSON.parse(line)));
  return { path, events, generated };
}

// ---------------------------------------------------------------------------------------------- determinism

/** mulberry32: small seeded PRNG. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A UUIDv7 generator whose clock is set by the caller and whose bytes come from a seeded PRNG. */
export function seededUuids(seed: number): { next: (nowMs: number) => string } {
  const random = prng(seed);
  let clock = 0;
  const generate = createUuidV7Generator({
    now: () => clock,
    random: (bytes) => {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(random() * 256);
    },
  });
  return {
    next(nowMs) {
      clock = nowMs;
      return generate();
    },
  };
}

/** A session id (36 characters) from a seeded PRNG: deterministic for the same seed and copy number. */
export function seededSessionId(seed: number, copy: number): string {
  const random = prng(seed ^ Math.imul(copy + 1, 0x9e3779b1));
  const hex = (n: number): string =>
    Array.from({ length: n }, () => Math.floor(random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`;
}

/** Events with the same dedup identity as an earlier one (what the database will drop) are not counted. */
export function uniquePrefixCounts(
  events: readonly NormalizedEvent[],
  keyOf: (e: NormalizedEvent) => string,
): number[] {
  const seen = new Set<string>();
  const out: number[] = [];
  for (const e of events) {
    seen.add(keyOf(e));
    out.push(seen.size);
  }
  return out;
}

/** A copy of a base run as another session: new session id, fresh deterministic event ids, `ts` shifted. */
export function cloneRun(
  base: readonly NormalizedEvent[],
  count: number,
  sessionId: string,
  shiftMs: number,
  uuids: { next: (nowMs: number) => string },
): NormalizedEvent[] {
  const out: NormalizedEvent[] = new Array<NormalizedEvent>(Math.min(count, base.length));
  for (let i = 0; i < out.length; i += 1) {
    const e = defined(base[i]);
    const ts = Date.parse(e.ts) + shiftMs;
    out[i] = {
      ...e,
      event_id: uuids.next(ts),
      session_id: sessionId,
      ts: new Date(ts).toISOString(),
    };
  }
  return out;
}

/** An indexed element the caller knows exists. */
export function defined<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a value, got undefined');
  return value;
}

export function nowIso(): string {
  return new Date().toISOString();
}
