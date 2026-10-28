import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createUuidV7Generator,
  type JsonObject,
  type NormalizedEvent,
} from '@escritorio/contracts';
import type { RedactedPayload, RedactedState, RedactedString } from '@escritorio/core';
import { trustRedacted, trustRedactedState } from '@escritorio/core/trusted';
import { openDatabase, type EscritorioDb } from '../client.ts';
import { ingestBatch, type IngestOptions, type IngestResult } from './ingest-batch.ts';

/*
 * Test support for ingest/repos/reprocess (not exported by the package): event factories, a deterministic id
 * generator, a digest of the whole database and temp-file helpers.
 */

export const TABLES_DIGESTED = [
  'redact_versions',
  'projects',
  'sessions',
  'agents',
  'events',
  'event_payloads',
  'user_actions',
  'replay_snapshots',
] as const;

function hex(value: number, width: number): string {
  return value.toString(16).padStart(width, '0');
}

/** Valid UUIDv7 event id built from a counter (distinct counters give distinct ids). */
export function eventId(n: number): string {
  return `${hex(0x01900000 + Math.floor(n / 4096), 8)}-0000-7${hex(n % 4096, 3)}-8000-${hex(n, 12)}`;
}

export function sessionId(n: number): string {
  return `sess-${hex(n, 8)}-0000-4000-8000-${hex(n, 12)}`;
}

/** Deterministic `projects.project_id` generator. */
export function counterIds(): () => string {
  let n = 0;
  return createUuidV7Generator({
    now: () => 1_700_000_000_000 + n,
    random: (bytes) => {
      n += 1;
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = (n * 31 + i * 17) & 0xff;
    },
  });
}

export const BASE_TS = Date.parse('2026-10-20T10:00:00.000Z');
export const PROJECT_DIR = 'C:\\Users\\usuario\\projetos\\demo';

let counter = 0;

export interface EventSpec {
  readonly kind?: NormalizedEvent['kind'];
  readonly n?: number;
  readonly session?: number;
  readonly atMs?: number;
  readonly [key: string]: unknown;
}

/**
 * A valid event. `n` decides the event id (default: next counter value), `session` the session (default 1),
 * `atMs` the offset from {@link BASE_TS}. Any other field overrides the default.
 */
export function makeEvent(spec: EventSpec = {}): NormalizedEvent {
  counter += 1;
  const {
    n = 1_000_000 + counter,
    session = 1,
    atMs = counter * 10,
    kind = 'tool_end',
    ...rest
  } = spec;
  const isAction = kind === 'user_action';
  return {
    event_id: eventId(n),
    schema_version: 1,
    source: isAction ? 'app' : 'hook',
    session_id: sessionId(session),
    project_dir: PROJECT_DIR,
    ts: new Date(BASE_TS + atMs).toISOString(),
    redact_version: 'test-1',
    payload: { note: 'x' },
    kind,
    ...(isAction ? { action: 'message', outcome: 'queued', confirmation: 'none' } : {}),
    ...rest,
  } as unknown as NormalizedEvent;
}

/** SHA-256 over every row of every table the ingestion and the repos write (`created_ms` included). */
export function digestDb(db: EscritorioDb, tables: readonly string[] = TABLES_DIGESTED): string {
  const hash = createHash('sha256');
  for (const table of tables) {
    hash.update(`\n#${table}\n`);
    const stmt = db.sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).raw();
    for (const row of stmt.iterate() as IterableIterator<unknown[]>) {
      hash.update(
        JSON.stringify(row, (_k, v: unknown) => (Buffer.isBuffer(v) ? v.toString('hex') : v)),
      );
      hash.update('\n');
    }
  }
  return hash.digest('hex');
}

export function countRows(db: EscritorioDb, table: string): number {
  return db.sqlite.prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number;
}

export interface TempDb {
  readonly dir: string;
  readonly path: string;
  /** Opens (or reopens) the file. */
  open(): EscritorioDb;
  cleanup(): void;
}

/** A database file in a fresh temp directory; `cleanup()` closes nothing: close your handles first. */
export function tempDb(name = 'test.db'): TempDb {
  const dir = mkdtempSync(join(tmpdir(), 'escritorio-db-'));
  const path = join(dir, name);
  return {
    dir,
    path,
    open: () => openDatabase({ path }),
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

/** True when `marker` appears in the bytes of the file (the SQLite file or its -wal). */
export function fileContains(path: string, marker: string): boolean {
  if (!existsSync(path)) return false;
  return readFileSync(path).includes(Buffer.from(marker, 'utf8'));
}

/** Small deterministic PRNG (mulberry32) for shuffles in tests. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const random = mulberry32(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** Value of an indexed access that the test knows exists. */
export function must<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw new Error('expected a value, got undefined');
  return value;
}

/**
 * `ingestBatch` for tests and fixtures: events built by the factories above are marked as already masked
 * (`trustRedacted(..., 'fixture')`). Production code never does this; it gets `RedactedEvent` from `redact`.
 */
export function ingestTrusted(
  db: EscritorioDb,
  events: readonly NormalizedEvent[],
  options?: IngestOptions,
): IngestResult {
  return ingestBatch(
    db,
    events.map((e) => trustRedacted(e, 'fixture')),
    options,
  );
}

/** A snapshot state for tests: any JSON object marked as the `RedactedState` the repos require (SR-129). */
export function stateOf(state: Record<string, unknown>): RedactedState {
  return trustRedactedState(state, 'fixture');
}

/**
 * Test stand-ins for the core redact brands (SEC-054): the repository tests mask with their own small rules (or not at
 * all, to check storage), so they brand plain values here. Never used by production code.
 */
export function maskedText(text: string): RedactedString {
  return text as RedactedString;
}
export function maskedPayload(payload: JsonObject): RedactedPayload {
  return payload as RedactedPayload;
}
